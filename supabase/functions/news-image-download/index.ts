import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

function allowedOrigins(): string[] {
  const local = [
    'https://the-prime-media.pages.dev',
    'https://98b5f7b5.the-prime-media.pages.dev','https://the-prime-media.netlify.app', 'https://prime-media-c8eefc.netlify.app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5199', 'http://127.0.0.1:5199']
  const configured = (Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '').split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  return [...new Set([...local, ...configured])]
}

function corsHeaders(origin: string): HeadersInit {
  return {
    ...(origin && allowedOrigins().includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Original-Content-Type, X-Prime-Media-Rights-Verified, X-Prime-Media-Verified-Creator, Content-Length',
    'Access-Control-Max-Age': '300',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  }
}

function reply(origin: string, status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8' }
  })
}

function isPrivateV4(ip: string) {
  const a = ip.split('.').map(Number)
  if (a.length !== 4 || a.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  return a[0] === 0 || a[0] === 10 || a[0] === 127 || a[0] >= 224 ||
    (a[0] === 100 && a[1] >= 64 && a[1] <= 127) ||
    (a[0] === 169 && a[1] === 254) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) ||
    (a[0] === 192 && a[1] === 0) || (a[0] === 192 && a[1] === 168) ||
    (a[0] === 192 && a[1] === 88 && a[2] === 99) ||
    (a[0] === 198 && (a[1] === 18 || a[1] === 19 || a[1] === 51 && a[2] === 100)) ||
    (a[0] === 203 && a[1] === 0 && a[2] === 113)
}

function isPublicV6(ip: string) {
  const value = ip.toLowerCase().split('%')[0]
  // Only global-unicast 2000::/3 addresses are eligible. This excludes
  // unspecified, loopback, link-local, ULA, multicast and IPv4-mapped ranges.
  const first = Number.parseInt(value.split(':')[0] || '0', 16)
  if (!Number.isFinite(first) || first < 0x2000 || first > 0x3fff) return false
  if (value.startsWith('2001:db8:') || value.startsWith('2001:10:') ||
      value.startsWith('2001:20:') || value.startsWith('2002:') ||
      value.startsWith('3fff:')) return false
  return true
}

async function publiclyResolved(host: string) {
  try {
    const [v4, v6] = await Promise.all([
      Deno.resolveDns(host, 'A').catch(() => [] as string[]),
      Deno.resolveDns(host, 'AAAA').catch(() => [] as string[])
    ])
    if (!v4.length && !v6.length) return false
    if (v4.some(isPrivateV4)) return false
    if (v6.some(ip => !isPublicV6(ip))) return false
    return true
  } catch { return false }
}

function safeHttps(raw: unknown) {
  try {
    if (typeof raw !== 'string' || raw.length > 2000) return ''
    const value = new URL(raw)
    const host = value.hostname.toLowerCase()
    if (
      value.protocol !== 'https:' ||
      value.username ||
      value.password ||
      value.port ||
      !host.includes('.') ||
      /^[\d.]+$/.test(host) ||
      host.endsWith('.') ||
      /\.(localhost|local|internal|test|invalid|lan|home|onion)$/.test(host)
    ) return ''
    return value.href
  } catch {
    return ''
  }
}

function recordedSourceImageUrl(entry: unknown) {
  if (typeof entry === 'string') return safeHttps(entry)
  if (!entry || typeof entry !== 'object') return ''
  const value = entry as Record<string, unknown>
  return safeHttps(value.url || value.src || value.image_url)
}

function plainMetadata(value: unknown): string {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

const VERIFIED_LICENSE_URLS: Record<string, string> = {
  'public domain': 'https://creativecommons.org/publicdomain/mark/1.0/',
  'cc0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'cc by 1.0': 'https://creativecommons.org/licenses/by/1.0/',
  'cc by 2.0': 'https://creativecommons.org/licenses/by/2.0/',
  'cc by 2.5': 'https://creativecommons.org/licenses/by/2.5/',
  'cc by 3.0': 'https://creativecommons.org/licenses/by/3.0/',
  'cc by 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'cc by-sa 1.0': 'https://creativecommons.org/licenses/by-sa/1.0/',
  'cc by-sa 2.0': 'https://creativecommons.org/licenses/by-sa/2.0/',
  'cc by-sa 2.5': 'https://creativecommons.org/licenses/by-sa/2.5/',
  'cc by-sa 3.0': 'https://creativecommons.org/licenses/by-sa/3.0/',
  'cc by-sa 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/'
}

function normaliseVerifiedLicence(label: string, rawUrl: unknown): { label: string; url: string } {
  const raw = String(label || '').trim().toLowerCase()
  const match = raw.match(/^cc (by|by-sa) (1\.0|2\.0|2\.5|3\.0|4\.0)$/i)
  const normalized = raw === 'cc0' || raw === 'cc0 1.0' ? 'CC0 1.0'
    : raw === 'pdm' || raw === 'public domain' ? 'Public domain'
    : match ? 'CC ' + match[1].toUpperCase() + ' ' + match[2] : ''
  if (!normalized) return { label: '', url: '' }
  const expected = VERIFIED_LICENSE_URLS[normalized.toLowerCase()]
  if (!expected) return { label: normalized, url: '' }
  if (!rawUrl && normalized === 'Public domain') return { label: normalized, url: expected }
  try {
    const source = new URL(String(rawUrl || ''))
    const expectedUrl = new URL(expected)
    if (!['http:', 'https:'].includes(source.protocol) || source.hostname.toLowerCase() !== 'creativecommons.org') return { label: normalized, url: '' }
    const actualPath = source.pathname.replace(/\/+$/, '').toLowerCase()
    const expectedPath = expectedUrl.pathname.replace(/\/+$/, '').toLowerCase()
    const cc0Deed = normalized === 'CC0 1.0' && actualPath === expectedPath + '/deed.en'
    return actualPath === expectedPath || cc0Deed ? { label: normalized, url: expected } : { label: normalized, url: '' }
  } catch { return { label: normalized, url: '' } }
}

async function verifyProviderRights(provider: string, providerId: string, imageUrl: string, sourcePage: string, claimedLicence: string, claimedLicenceUrl: string, sourceImageUrl: string): Promise<{ verified: boolean; creator: string; thumbnailUrl: string; thumbnailWidth: number; thumbnailHeight: number }> {
  if (provider === 'wikimedia commons') {
    providerId = providerId.replace(/^commons-/, '')
    if (!/^\d{1,16}$/.test(providerId)) return { verified: false, creator: '', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0 }
    const params = new URLSearchParams({
      action: 'query', pageids: providerId, prop: 'imageinfo',
      iiprop: 'url|thumburl|mime|extmetadata', iiurlwidth: '1200',
      format: 'json', formatversion: '2'
    })
    const response = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, {
      redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json', 'User-Agent': 'PrimeMediaNewsroom/1.0 (rights verification)' }
    })
    if (!response.ok) return { verified: false, creator: '', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0 }
    const payload = await response.json()
    const page = payload?.query?.pages?.[0]
    const info = page?.imageinfo?.[0]
    const metadata = info?.extmetadata || {}
    const actualUrl = safeHttps(info?.url)
    const actualThumbUrl = safeHttps(info?.thumburl)
    const actualPage = safeHttps(info?.descriptionurl)
    const imageUrlValid = sourceImageUrl === actualUrl
      ? (imageUrl === actualUrl || imageUrl === actualThumbUrl)
      : sourceImageUrl === actualUrl && Boolean(actualThumbUrl) && imageUrl === actualThumbUrl
    const actualLicence = normaliseVerifiedLicence(metadata.LicenseShortName?.value, metadata.LicenseUrl?.value)
    const claimed = normaliseVerifiedLicence(claimedLicence, claimedLicenceUrl)
    const creator = plainMetadata(metadata.Artist?.value).slice(0, 450)
    const noAttribution = ['public domain', 'cc0 1.0'].includes(actualLicence.label.toLowerCase())
    const expectedUrl = VERIFIED_LICENSE_URLS[actualLicence.label.toLowerCase()]
    const licenceUrlValid = Boolean(expectedUrl && actualLicence.url === expectedUrl &&
      claimed.label.toLowerCase() === actualLicence.label.toLowerCase() &&
      claimed.url === expectedUrl && claimedLicenceUrl === expectedUrl)
    const verified = Boolean(actualUrl && imageUrlValid && actualPage === sourcePage &&
      actualLicence.label.toLowerCase() === claimedLicence.toLowerCase() && licenceUrlValid &&
      expectedUrl && (noAttribution || creator.length > 0))
    return { verified, creator: verified ? creator : '', thumbnailUrl: verified ? actualThumbUrl : '', thumbnailWidth: verified ? Number(info?.thumbwidth) || 0 : 0, thumbnailHeight: verified ? Number(info?.thumbheight) || 0 : 0 }
  }

  if (provider === 'openverse') {
    const id = providerId.replace(/^(?:ov-|openverse-)/, '')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return { verified: false, creator: '', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0 }
    const response = await fetch(`https://api.openverse.org/v1/images/${id}/`, {
      redirect: 'error', signal: AbortSignal.timeout(12000),
      headers: { Accept: 'application/json', 'User-Agent': 'PrimeMediaNewsroom/1.0 (rights verification)' }
    })
    if (!response.ok) return { verified: false, creator: '', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0 }
    const item = await response.json()
    const actualUrl = safeHttps(item?.url)
    const actualThumbUrl = safeHttps(item?.thumbnail)
    const actualPage = safeHttps(item?.foreign_landing_url)
    const imageUrlValid = sourceImageUrl === actualUrl
      ? (imageUrl === actualUrl || imageUrl === actualThumbUrl)
      : sourceImageUrl === actualUrl && Boolean(actualThumbUrl) && imageUrl === actualThumbUrl
    const kind = String(item?.license || '').toLowerCase()
    const version = String(item?.license_version || '')
    const actualLicence = kind === 'pdm' ? 'Public domain' : kind === 'cc0' ? 'CC0 1.0' :
      ['by', 'by-sa'].includes(kind) ? `CC ${kind.toUpperCase()} ${version}` : ''
    const actualLicenceUrl = safeHttps(item?.license_url)
    const noAttribution = ['Public domain', 'CC0 1.0'].includes(actualLicence)
    const creator = plainMetadata(item?.creator).slice(0, 450)
    const verified = Boolean(item?.category === 'photograph' && item?.mature !== true &&
      imageUrlValid && actualPage === sourcePage &&
      actualLicence.toLowerCase() === claimedLicence.toLowerCase() &&
      actualLicenceUrl === claimedLicenceUrl &&
      VERIFIED_LICENSE_URLS[actualLicence.toLowerCase()] === actualLicenceUrl &&
      (noAttribution || creator.length > 0))
    return { verified, creator: verified ? creator : '', thumbnailUrl: verified ? actualThumbUrl : '', thumbnailWidth: verified ? Number(item?.thumbnail_width) || Number(item?.width) || 0 : 0, thumbnailHeight: verified ? Number(item?.thumbnail_height) || Number(item?.height) || 0 : 0 }
  }

  return { verified: false, creator: '', thumbnailUrl: '', thumbnailWidth: 0, thumbnailHeight: 0 }
}

async function fetchImageWithValidatedRedirects(initialUrl: string) {
  let currentUrl = safeHttps(initialUrl)
  if (!currentUrl) throw new Error('The image URL is not a valid public HTTPS address.')

  for (let hop = 0; hop <= 3; hop++) {
    const host = new URL(currentUrl).hostname
    if (!await publiclyResolved(host)) {
      throw new Error('Image host did not resolve exclusively to public addresses.')
    }

    const response = await fetch(currentUrl, {
      method: 'GET',
      headers: { Accept: '*/*', 'User-Agent': 'Mozilla/5.0 (compatible; PrimeMediaNewsroom/1.0)' },
      redirect: 'manual',
      signal: AbortSignal.timeout(20000)
    })

    if (![301, 302, 303, 307, 308].includes(response.status)) {
      return response
    }
    // Redirect responses carry no useful image payload. Release the stream
    // before validating and requesting the next destination.
    await response.body?.cancel().catch(() => undefined)

    if (hop === 3) {
      throw new Error('Image provider exceeded the maximum of three safe redirects.')
    }

    const location = response.headers.get('location')
    if (!location) throw new Error('Image provider returned a redirect without a destination.')

    let nextUrl = ''
    try {
      nextUrl = safeHttps(new URL(location, currentUrl).href)
    } catch {
      nextUrl = ''
    }
    if (!nextUrl) throw new Error('Image provider redirected to an invalid or non-HTTPS destination.')

    currentUrl = nextUrl
  }

  throw new Error('Image provider redirect could not be completed safely.')
}

function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  return ''
}

async function readImageLimited(response: Response, maximumBytes: number) {
  if (!response.body) throw new Error('Image provider returned an empty response body.')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maximumBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error('The verified image exceeds the 5 MB newsroom storage limit.')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total < 1) throw new Error('The downloaded photograph is empty.')
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function constantTimeEquals(left: string, right: string): boolean {
  let difference = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i++) {
    difference |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0)
  }
  return difference === 0
}

Deno.serve(async (request) => {
  const origin = request.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) return reply(origin, 403, { error: 'Browser origin not allowed. Configure NEWSROOM_ADMIN_ORIGIN for the deployed website.' })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (request.method !== 'POST') return reply(origin, 405, { error: 'POST required.' })

  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
    if (!token) return reply(origin, 401, { error: 'Sign in again.' })

    const root = Deno.env.get('SUPABASE_URL')
    const anon = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
    const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const expectedCron = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
    const suppliedCron = request.headers.get('x-newsroom-cron-secret') || ''
    if (!root || !service) {
      return reply(origin, 503, { error: 'Secure image download is not configured.' })
    }

    const isTrustedAutomation = Boolean(
      expectedCron.length >= 32 &&
      constantTimeEquals(token, service) &&
      constantTimeEquals(suppliedCron, expectedCron)
    )

    const db = createClient(root, service, {
      auth: { persistSession: false, autoRefreshToken: false }
    })

    if (!isTrustedAutomation) {
      if (!anon) return reply(origin, 503, { error: 'Newsroom authentication is not configured.' })
      const userClient = createClient(root, anon, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false }
      })
      const { data: auth, error: authError } = await userClient.auth.getUser(token)
      if (authError || !auth.user || auth.user.is_anonymous === true || auth.user.app_metadata?.provider === 'anonymous') {
        return reply(origin, 401, { error: 'Session expired or reader-only sessions cannot import newsroom images.' })
      }
      const { data: canManageImages, error: accessError } = await userClient.rpc('prime_media_can_manage_images')
      if (accessError || canManageImages !== true) {
        return reply(origin, 403, { error: 'Image importing is not included in this newsroom account’s permissions.' })
      }
    }

    const body = await request.json().catch(() => ({}))
    const queueId = typeof body.queue_id === 'string' ? body.queue_id.trim() : ''
    const imageUrl = safeHttps(body.image_url)
    const sourceImageUrl = safeHttps(body.source_image_url) || imageUrl
    const sourcePage = safeHttps(body.source_page)
    const provider = String(body.provider || '').trim().toLowerCase()
    const licence = String(body.licence || '').trim()
    const licenceUrl = safeHttps(body.licence_url)
    const rightsBasis = String(body.rights_basis || '').trim()

    if (!imageUrl) return reply(origin, 400, { error: 'A valid HTTPS image URL is required.' })

    const expectedLicenceUrl = VERIFIED_LICENSE_URLS[licence.toLowerCase()]
    const licenceUrlMatches = licence.toLowerCase() === 'public domain'
      ? (!licenceUrl || licenceUrl === expectedLicenceUrl)
      : licenceUrl === expectedLicenceUrl
    const licensedImport = ['wikimedia commons', 'openverse'].includes(provider) &&
      Boolean(sourcePage) && Boolean(expectedLicenceUrl) && licenceUrlMatches && rightsBasis === 'licensed_provider'

    const publisherImport = ['publisher_source_unverified', 'publisher_permission'].includes(rightsBasis) && Boolean(queueId)
    if (isTrustedAutomation && !licensedImport) {
      return reply(origin, 403, { error: 'Automated imports are restricted to independently verified Openverse or Wikimedia licences.' })
    }
    let rightsCheck: { verified: boolean; creator: string } = { verified: false, creator: '' }
    if (!licensedImport && !publisherImport) {
      return reply(origin, 403, { error: 'Image import requires a supported public-domain/open licence candidate or a separately authorised publisher image.' })
    }

    if (publisherImport) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(queueId)) {
        return reply(origin, 400, { error: 'A valid newsroom queue ID is required for publisher images.' })
      }
      const { data: item, error: queueError } = await db
        .from('newsroom_ingestion_queue')
        .select('id,source_id,source_images,image_permission,original_url,review_status,published_article_id')
        .eq('id', queueId)
        .maybeSingle()
      if (queueError) return reply(origin, 500, { error: 'Could not verify the newsroom image record.' })
      if (!item) return reply(origin, 404, { error: 'Newsroom queue item not found.' })
      if (String(item.image_permission || '').trim().toLowerCase() !== 'approved') {
        return reply(origin, 403, { error: 'Publisher image reuse has not been authorised. Public accessibility alone does not grant reuse rights.' })
      }
      if (!['pending', 'approved'].includes(item.review_status)) {
        return reply(origin, 409, { error: 'The newsroom item is no longer available for image import.' })
      }
      const sourceImages = Array.isArray(item.source_images) ? item.source_images : []
      if (!sourceImages.some((entry: unknown) => recordedSourceImageUrl(entry) === imageUrl)) {
        return reply(origin, 403, { error: 'The image URL is not one of the photographs fetched for this newsroom item.' })
      }
      const articleUrl = safeHttps(item.original_url)
      if (!articleUrl) {
        return reply(origin, 403, { error: 'The linked article URL is invalid.' })
      }
      // Recheck the current publisher grant; old item-level approval is not
      // sufficient after a grant expires, is revoked, or the source is changed.
      const { data: publisher, error: publisherError } = await db
        .from('newsroom_news_sources')
        .select('id,enabled,usage_permission,rights_status,rights_reference,rights_expires_at,source_homepage,image_reuse_allowed')
        .eq('id', item.source_id)
        .maybeSingle()
      if (publisherError) return reply(origin, 500, { error: 'Could not verify current publisher image rights.' })
      const homepage = safeHttps(publisher?.source_homepage)
      const host = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, '')
      const activeExpiry = publisher?.rights_expires_at == null ||
        (Number.isFinite(Date.parse(publisher.rights_expires_at)) && Date.parse(publisher.rights_expires_at) > Date.now())
      if (!publisher || item.published_article_id || publisher.enabled !== true ||
          publisher.usage_permission !== 'approved' || !['approved', 'partial'].includes(publisher.rights_status) ||
          publisher.image_reuse_allowed !== true || !String(publisher.rights_reference || '').trim() ||
          !activeExpiry || !homepage || host(homepage) !== host(articleUrl)) {
        return reply(origin, 403, { error: 'Current publisher image reuse rights are not confirmed. Select a licensed replacement instead.' })
      }
    } else {
      const imageHost = new URL(imageUrl).hostname.toLowerCase()
      const pageHost = new URL(sourcePage).hostname.toLowerCase()
      const originalImageHost = new URL(sourceImageUrl).hostname.toLowerCase()
      if (provider === 'wikimedia commons' &&
          (!['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(imageHost) ||
           originalImageHost !== 'upload.wikimedia.org' || pageHost !== 'commons.wikimedia.org')) {
        return reply(origin, 403, { error: 'Wikimedia candidate host does not match the expected Commons image and source domains.' })
      }
      if (provider === 'openverse' && pageHost === 'api.openverse.org') {
        return reply(origin, 403, { error: 'Openverse source page must be the original creator or publisher landing page.' })
      }
      const providerId = String(body.provider_id || '').trim()
      rightsCheck = await verifyProviderRights(provider, providerId, imageUrl, sourcePage, licence, licenceUrl, sourceImageUrl)
      if (!rightsCheck.verified) {
        return reply(origin, 403, { error: 'The image provider could not confirm this exact image URL, source page and reuse licence. Refresh discovery and inspect the original source.' })
      }
    }

    const maximumBytes = 5 * 1024 * 1024
    const verifiedThumbnail = licensedImport && rightsCheck.verified
      ? safeHttps(rightsCheck.thumbnailUrl)
      : ''
    // Prefer the provider-confirmed thumbnail for automated imports. It has
    // already been tied to the exact original file and licence above, and it
    // keeps image conversion/storage within the newsroom's 5 MB limits.
    const downloadUrl = verifiedThumbnail || imageUrl
    const upstream = await fetchImageWithValidatedRedirects(downloadUrl)
    if (!upstream.ok) {
      return reply(origin, 502, { error: `Image provider returned HTTP ${upstream.status}.` })
    }

    const mime = String(upstream.headers.get('content-type') || '')
      .split(';')[0].trim().toLowerCase()
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      await upstream.body?.cancel().catch(() => undefined)
      return reply(origin, 415, { error: 'The image provider did not return a supported JPEG, PNG or WebP photograph.' })
    }

    const declaredLength = Number(upstream.headers.get('content-length') || 0)
    if (declaredLength > maximumBytes) {
      await upstream.body?.cancel().catch(() => undefined)
      return reply(origin, 413, { error: 'The verified image exceeds the 5 MB newsroom storage limit.' })
    }

    const bytes = await readImageLimited(upstream, maximumBytes)

    const detectedMime = sniffImageMime(bytes)
    if (!detectedMime || detectedMime !== mime) {
      return reply(origin, 415, { error: 'The downloaded file content does not match its declared image type.' })
    }

    return new Response(bytes, {
      status: 200,
      headers: {
        ...corsHeaders(origin),
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(bytes.byteLength),
        'X-Original-Content-Type': mime,
        'X-Prime-Media-Image-Width': String(licensedImport && rightsCheck.verified ? rightsCheck.thumbnailWidth : 0),
        'X-Prime-Media-Image-Height': String(licensedImport && rightsCheck.verified ? rightsCheck.thumbnailHeight : 0),
        'X-Prime-Media-Rights-Verified': licensedImport && rightsCheck.verified ? 'true' : 'false',
        'X-Prime-Media-Verified-Creator': licensedImport && rightsCheck.verified ? encodeURIComponent(rightsCheck.creator) : ''
      }
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Secure image download failed.'
    return reply(origin, 502, { error: message })
  }
})

