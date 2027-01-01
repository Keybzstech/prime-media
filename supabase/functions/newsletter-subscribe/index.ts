import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'

function allowedOrigins(): string[] {
  const local = [
    'https://the-prime-media.pages.dev',
    'https://the-prime-media.netlify.app',
    'https://prime-media-c8eefc.netlify.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5199',
    'http://127.0.0.1:5199'
  ]
  const configured = (Deno.env.get('NEWSLETTER_ALLOWED_ORIGINS') || '')
    .split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  return [...new Set([...local, ...configured])]
}

function headers(origin: string): HeadersInit {
  return {
    ...(origin && allowedOrigins().includes(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-supabase-client-version',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '300',
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin'
  }
}

function reply(origin: string, status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: headers(origin) })
}

const encoder = new TextEncoder()

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

async function unsubscribeSignature(id: string): Promise<string> {
  const secret = Deno.env.get('NEWSLETTER_UNSUBSCRIBE_SECRET') || ''
  if (secret.length < 32) throw new Error('Newsletter unsubscribe signing is not configured.')
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`prime-media-newsletter:${id}`))
  return [...new Uint8Array(signature)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function safeOrigin(raw: string): string {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password) return ''
    return url.origin
  } catch { return '' }
}

function validEmail(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const email = raw.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? email : ''
}

async function sendResendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  const apiKey = Deno.env.get('RESEND_API_KEY') || ''
  const from = Deno.env.get('NEWSLETTER_FROM_EMAIL') || ''
  if (!apiKey || !from) throw new Error('Newsletter email delivery is not configured. Set RESEND_API_KEY and NEWSLETTER_FROM_EMAIL in Supabase Edge Function secrets.')
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: [to], subject, html, text })
  })
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500)
    throw new Error(`Email provider rejected the message (${response.status}): ${detail}`)
  }
}

Deno.serve(async request => {
  const origin = request.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) return reply(origin, 403, { error: 'This website origin is not approved for newsletter signups.' })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: headers(origin) })
  if (request.method !== 'POST') return reply(origin, 405, { error: 'POST required.' })

  try {
    const root = Deno.env.get('SUPABASE_URL') || ''
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || ''
    if (!root || !serviceKey) return reply(origin, 503, { error: 'Newsletter service is not configured.' })

    const db = createClient(root, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const payload = await request.json()
    const action = String(payload?.action || '')

    if (action === 'subscribe') {
      const email = validEmail(payload?.email)
      if (!email) return reply(origin, 400, { error: 'Enter a valid email address.' })
      if (payload?.newsletter_consent !== true) return reply(origin, 400, { error: 'Newsletter consent is required.' })
      const consentVersion = String(payload?.consent_version || '')
      if (!/^20\d{2}-\d{2}-\d{2}-v\d{1,3}$/.test(consentVersion)) return reply(origin, 400, { error: 'Please refresh the page and review the current consent notice.' })

      const publicOrigin = safeOrigin(Deno.env.get('NEWSLETTER_PUBLIC_ORIGIN') || origin)
      if (!publicOrigin || !allowedOrigins().includes(publicOrigin)) return reply(origin, 503, { error: 'Newsletter public website URL is not configured.' })
      const from = Deno.env.get('NEWSLETTER_FROM_EMAIL') || ''
      if (!Deno.env.get('RESEND_API_KEY') || !from) return reply(origin, 503, { error: 'Newsletter email delivery is being configured. Please try again later.' })

      const ip = request.headers.get('cf-connecting-ip') ||
        (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown'
      const ipHash = await sha256(ip)
      const since = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      const { count, error: countError } = await db.from('newsletter_signup_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('ip_hash', ipHash)
        .gte('created_at', since)
      if (countError) throw countError
      if ((count || 0) >= 5) return reply(origin, 429, { error: 'Too many signup attempts. Please try again in an hour.' })
      const { error: attemptError } = await db.from('newsletter_signup_attempts').insert({ ip_hash: ipHash })
      if (attemptError) throw attemptError

      const { data: existing, error: existingError } = await db.from('newsletter_subscribers')
        .select('id,status')
        .eq('email', email)
        .maybeSingle()
      if (existingError) throw existingError
      if (existing?.status === 'active') {
        return reply(origin, 200, { ok: true, message: 'If this address needs confirmation, an email will arrive shortly.' })
      }

      const token = crypto.randomUUID() + crypto.randomUUID().replaceAll('-', '')
      const tokenHash = await sha256(token)
      const record = {
        email,
        status: 'pending',
        newsletter_consent: true,
        breaking_alerts_consent: payload?.breaking_alerts_consent === true,
        consent_version: consentVersion,
        consented_at: new Date().toISOString(),
        confirmed_at: null,
        confirmation_token_hash: tokenHash,
        confirmation_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        source: String(payload?.source || 'public-website').slice(0, 80),
        updated_at: new Date().toISOString(),
        unsubscribed_at: null
      }
      const write = existing
        ? await db.from('newsletter_subscribers').update(record).eq('id', existing.id).select('id').single()
        : await db.from('newsletter_subscribers').insert(record).select('id').single()
      if (write.error) throw write.error

      const confirmUrl = `${publicOrigin}/newsletter/confirm?token=${encodeURIComponent(token)}`
      const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;color:#172b40"><h1 style="color:#c91f32">THE PRIME MEDIA</h1><h2>Confirm your newsletter subscription</h2><p>We received a request to send you The Prime Media newsletter${record.breaking_alerts_consent ? ' and occasional breaking-news alerts' : ''}.</p><p><a href="${confirmUrl}" style="display:inline-block;background:#c91f32;color:#fff;padding:12px 18px;text-decoration:none;border-radius:4px">Confirm my subscription</a></p><p>This confirmation link expires in 24 hours. If you did not request these updates, you can ignore this email.</p><p><a href="${publicOrigin}/privacy/">Privacy and email preferences</a></p></div>`
      await sendResendEmail(email, 'Confirm your THE PRIME MEDIA newsletter subscription', html,
        `Confirm your THE PRIME MEDIA newsletter subscription: ${confirmUrl}\nThis link expires in 24 hours. If you did not request this, ignore this email.`)
      return reply(origin, 200, { ok: true, message: 'Check your inbox for a confirmation link. Your subscription starts after you confirm.' })
    }

    if (action === 'confirm') {
      const token = typeof payload?.token === 'string' ? payload.token : ''
      if (token.length < 30 || token.length > 160) return reply(origin, 400, { error: 'This confirmation link is invalid or expired.' })
      const tokenHash = await sha256(token)
      const { data, error } = await db.from('newsletter_subscribers')
        .update({
          status: 'active',
          confirmed_at: new Date().toISOString(),
          confirmation_token_hash: null,
          confirmation_expires_at: null,
          updated_at: new Date().toISOString()
        })
        .eq('confirmation_token_hash', tokenHash)
        .eq('status', 'pending')
        .gt('confirmation_expires_at', new Date().toISOString())
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) return reply(origin, 400, { error: 'This confirmation link is invalid or expired. Please subscribe again.' })
      return reply(origin, 200, { ok: true, message: 'Your newsletter subscription is confirmed. Thank you for joining The Prime Media.' })
    }

    if (action === 'unsubscribe') {
      const id = typeof payload?.id === 'string' ? payload.id : ''
      const token = typeof payload?.token === 'string' ? payload.token : ''
      if (!id || id.length > 80 || !token) return reply(origin, 400, { error: 'This unsubscribe link is invalid.' })
      const expected = await unsubscribeSignature(id)
      if (token !== expected) return reply(origin, 400, { error: 'This unsubscribe link is invalid.' })
      const preference = payload?.preference === 'newsletter' || payload?.preference === 'breaking'
        ? payload.preference : 'all'
      const { data: current, error: currentError } = await db.from('newsletter_subscribers')
        .select('newsletter_consent,breaking_alerts_consent')
        .eq('id', id)
        .maybeSingle()
      if (currentError) throw currentError
      if (!current) return reply(origin, 404, { error: 'We could not find this subscription.' })

      const newsletterConsent = preference === 'newsletter' || preference === 'all'
        ? false : current.newsletter_consent
      const breakingConsent = preference === 'breaking' || preference === 'all'
        ? false : current.breaking_alerts_consent
      const stillSubscribed = newsletterConsent || breakingConsent
      const { data, error } = await db.from('newsletter_subscribers')
        .update({
          status: stillSubscribed ? 'active' : 'unsubscribed',
          newsletter_consent: newsletterConsent,
          breaking_alerts_consent: breakingConsent,
          unsubscribed_at: stillSubscribed ? null : new Date().toISOString(),
          confirmation_token_hash: null,
          confirmation_expires_at: null,
          updated_at: new Date().toISOString()
        })
        .eq('id', id)
        .select('id')
        .maybeSingle()
      if (error) throw error
      if (!data) return reply(origin, 404, { error: 'We could not find this subscription.' })
      const message = preference === 'newsletter'
        ? (stillSubscribed ? 'You have been removed from the newsletter. Your separately selected breaking-news alerts remain active.' : 'You have been unsubscribed from The Prime Media email updates.')
        : preference === 'breaking'
          ? (stillSubscribed ? 'Breaking-news email alerts have been turned off. Your newsletter subscription remains active.' : 'You have been unsubscribed from The Prime Media email updates.')
          : 'You have been unsubscribed from The Prime Media email updates.'
      return reply(origin, 200, { ok: true, message })
    }

    return reply(origin, 400, { error: 'Unknown newsletter action.' })
  } catch (error) {
    console.error('[newsletter-subscribe]', error)
    return reply(origin, 500, { error: 'We could not process this request. Please try again later.' })
  }
})
