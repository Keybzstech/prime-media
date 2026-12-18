// THE PRIME MEDIA — Phase 18E: multi-source research + authorized extraction + Tavily fallback.
// Research-only. Does not write source text, change permissions, approve, or publish.
// Independent feed sources must be approved/enabled in newsroom_news_sources.
// Full page extraction requires structured publisher permission and documented rights.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { parseHTML } from 'npm:linkedom@0.18.12'
import { XMLParser } from 'npm:fast-xml-parser@4.5.3'
import { discoveryQuery, filterDiscoveryLeads, rssEvidenceReady, selectResearchEvidence, authorizedDiscoveryTargets } from '../_shared/freeResearch.mjs'

import { approvedResearchPublisher, canExtractResearchText, assessPublisherEvidence } from '../_shared/researchEligibility.mjs'

type Row = Record<string, unknown>
type NewsSource = {
  id: string; name: string; enabled: boolean; usage_permission: string;
  source_type: string; feed_url: string | null; source_homepage: string | null; notes: string | null; full_text_research_allowed: boolean; rights_reference: string | null; rights_status: string; research_priority: number
}
type FeedStory = { title: string; url: string; excerpt: string; published_at: string; image_candidate?: string }
type ResearchSource = {
  source_id?: string; publisher: string; domain: string; title: string; url: string; published_at: string;
  evidence_type: 'authorized_article_text' | 'approved_rss_excerpt' | 'tavily_search_summary'; text: string; matching_terms: string[]
}

function allowedOrigins(): string[] {
  const local = ['https://the-prime-media.netlify.app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5199', 'http://127.0.0.1:5199']
  const configured = (Deno.env.get('NEWSROOM_ADMIN_ORIGIN') || '').split(',').map(value => value.trim().replace(/\/$/, '')).filter(Boolean)
  return [...new Set([...local, ...configured])]
}
function corsHeaders(origin: string) {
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
const reply = (origin: string, status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) })
const MAX_BYTES = 1_500_000
const STOP = new Set(('about after again against all also among and any are because been before being between both but can could did does doing down during each few for from further had has have having her here hers herself him himself his how into its itself just more most other our ours ourselves out over own same she should some such than that the their theirs them themselves then there these they this those through too under until very was were what when where which while who whom why will with would you your yours yourself yourselves said says says has have court police officer officers county country kenya kenya\'s').split(/\s+/))

function permittedUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  try {
    const u = new URL(raw.trim())
    const host = u.hostname.toLowerCase().replace(/\.$/, '')
    if (u.protocol !== 'https:' || u.port || u.username || u.password) return null
    if (!host.includes('.') || host === 'localhost' || /\.(local|localhost|internal)$/.test(host)) return null
    if (/^[0-9.]+$/.test(host) || host.startsWith('[')) return null
    u.hash = ''
    return u
  } catch { return null }
}
const hostKey = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, '')

// Collapse common subdomains to a publisher-level key so one publisher cannot
// satisfy the two-source gate merely by exposing several hostnames. This is a
// conservative heuristic, not proof that two publishers are editorially independent.
const MULTI_LABEL_SUFFIXES = new Set(['co.uk','org.uk','ac.uk','gov.uk','com.au','net.au','org.au','co.nz','org.nz','co.ke','or.ke','go.ke','ac.ke','com.ug','co.ug','go.ug','co.tz','or.tz','co.za','org.za','com.ng','com.gh','com.in','co.in'])
function publisherKey(host: string): string {
  const labels = String(host || '').toLowerCase().replace(/^www\./, '').split('.').filter(Boolean)
  if (labels.length <= 2) return labels.join('.')
  const suffix2 = labels.slice(-2).join('.')
  return MULTI_LABEL_SUFFIXES.has(suffix2) ? labels.slice(-3).join('.') : labels.slice(-2).join('.')
}
function isPrivateV4(ip: string): boolean {
  const a = ip.split('.').map(Number)
  if (a.length !== 4 || a.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true
  return a[0] === 0 || a[0] === 10 || a[0] === 127 || a[0] >= 224 ||
    (a[0] === 169 && a[1] === 254) || (a[0] === 172 && a[1] >= 16 && a[1] <= 31) ||
    (a[0] === 192 && a[1] === 168) || (a[0] === 100 && a[1] >= 64 && a[1] <= 127) ||
    (a[0] === 192 && a[1] === 0) || (a[0] === 198 && a[1] >= 18 && a[1] <= 19)
}
async function publiclyResolved(host: string): Promise<boolean> {
  try {
    const [v4, v6] = await Promise.all([
      Deno.resolveDns(host, 'A').catch(() => [] as string[]),
      Deno.resolveDns(host, 'AAAA').catch(() => [] as string[]),
    ])
    if (!v4.length && !v6.length) return false
    if (v4.some(isPrivateV4)) return false
    if (v6.some(ip => {
      const x = ip.toLowerCase()
      return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || /^fe[89ab]/.test(x) || x.startsWith('::ffff:')
    })) return false
    return true
  } catch { return false }
}
function textOf(value: unknown, max = 5000): string {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? (value as Row)['#text'] ?? '' : value
  return String(v ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'").replace(/\s+/g, ' ').trim().slice(0, max)
}
function feedLink(item: Row): string {
  if (typeof item.link === 'string') return item.link
  const list = Array.isArray(item.link) ? item.link : item.link ? [item.link] : []
  for (const value of list) {
    if (value && typeof value === 'object') {
      const l = value as Row
      if ((!l['@_rel'] || l['@_rel'] === 'alternate') && typeof l['@_href'] === 'string') return l['@_href']
    }
  }
  return ''
}
function parseFeed(xml: string): FeedStory[] {
  const parsed = new XMLParser({ ignoreAttributes: false, trimValues: true, processEntities: false }).parse(xml) as Row
  const rss = parsed?.rss as Row | undefined
  const channel = rss?.channel as Row | undefined
  const atom = parsed?.feed as Row | undefined
  const raw = channel?.item ?? atom?.entry ?? []
  return (Array.isArray(raw) ? raw : [raw]).filter(x => x && typeof x === 'object').map((x: Row) => {
    const published = textOf(x.pubDate ?? x.published ?? x.updated, 120)
    const d = published && Number.isFinite(Date.parse(published)) ? new Date(Date.parse(published)).toISOString() : ''
    const rawDesc = x.description ?? x.summary ?? x['content:encoded'] ?? x.content
    const html = textOf(rawDesc, 3000)
    return { title: textOf(x.title, 350), url: feedLink(x), excerpt: html.slice(0, 1800), published_at: d }
  }).filter(x => x.title && x.url)
}
function words(value: string): string[] {
  return [...new Set((value.toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(x => !STOP.has(x)))]
}
function relevance(title: string, excerpt: string, storyTerms: string[]) {
  const haystack = new Set(words(`${title} ${excerpt}`))
  const matched = storyTerms.filter(term => haystack.has(term))
  const score = matched.length / Math.max(1, Math.min(storyTerms.length, 8))
  return { score, matched }
}
function nearDuplicateEvidence(left: string, right: string, threshold = 0.82): boolean {
  const a = new Set(words(left))
  const b = new Set(words(right))
  if (a.size < 8 || b.size < 8) return false
  let common = 0
  for (const token of a) if (b.has(token)) common++
  return common / Math.max(1, Math.min(a.size, b.size)) >= threshold
}
async function readLimited(res: Response, limitBytes = MAX_BYTES): Promise<string> {
  const reader = res.body?.getReader()
  if (!reader) throw new Error('Publisher response has no body')
  const chunks: Uint8Array[] = []; let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break
      size += value.byteLength
      if (size > limitBytes) throw new Error('Publisher response exceeded the 1.5 MB research limit')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  const all = new Uint8Array(size); let p = 0
  for (const part of chunks) { all.set(part, p); p += part.length }
  return new TextDecoder().decode(all)
}
function cleanArticle(html: string) {
  type ResearchDomNode = {
    querySelector(selector: string): ResearchDomNode | null
    querySelectorAll(selector: string): Iterable<ResearchDomNode>
    getAttribute(name: string): string | null
    textContent: string | null
    remove(): void
  }

  const { document } = parseHTML(html) as unknown as {
    document: ResearchDomNode
  }
  for (const el of document.querySelectorAll('script,style,noscript,nav,footer,aside,form,iframe,svg,button,figure,figcaption,[aria-label="advertisement"],.advertisement,.ads,.related,.related-posts,.share-buttons,.newsletter,.cookie-banner')) el.remove()
  const title = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.querySelector('h1')?.textContent?.trim() || ''
  const author = document.querySelector('meta[name="author"]')?.getAttribute('content') || ''
  const published = document.querySelector('meta[property="article:published_time"]')?.getAttribute('content') || document.querySelector('time[datetime]')?.getAttribute('datetime') || ''
  const image = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || ''
  const main = document.querySelector('article [itemprop="articleBody"], [itemprop="articleBody"], article, main article, main, .article-body, .story-body, .entry-content')
  if (!main) throw new Error('Publisher article body was not identified')
  const paragraphs: string[] = []
  for (const el of main.querySelectorAll('p,h2,h3,blockquote')) {
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim()
    if (t.length < 35 || /^(also read|read more|related stories|advertisement|subscribe|share this)/i.test(t)) continue
    paragraphs.push(t)
  }
  const cleaned = [...new Set(paragraphs)].join('\n\n').slice(0, 7000)
  const count = cleaned.trim() ? cleaned.trim().split(/\s+/).length : 0
  return { cleaned, words: count, title: String(title).slice(0, 350), author: String(author).slice(0, 160), published_at: String(published).slice(0, 80), image_candidate: String(image).slice(0, 2048) }
}
async function fetchPublicHtml(url: URL): Promise<string> {
  if (!await publiclyResolved(url.hostname)) throw new Error('Destination could not be validated as public')
  const res = await fetch(url.toString(), { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': 'ThePrimeMediaResearchBot/1.0 (authorized editorial research)' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  if (!(res.headers.get('content-type') || '').toLowerCase().includes('text/html')) throw new Error('Response was not HTML')
  const len = Number(res.headers.get('content-length') || 0)
  if (len > MAX_BYTES) throw new Error('Page exceeds size limit')
  return await readLimited(res)
}

async function independentResearch(db: ReturnType<typeof createClient<any>>, item: Row, originalHost: string, limitations: string[]): Promise<ResearchSource[]> {
  const { data, error } = await db.from('newsroom_news_sources')
    .select('id,name,enabled,usage_permission,source_type,feed_url,source_homepage,notes,full_text_research_allowed,rights_reference,rights_status,research_priority')
    .eq('enabled', true).eq('usage_permission', 'approved').eq('source_type', 'rss').order('research_priority', {ascending:true}).order('id').limit(30)
  if (error) throw new Error('Could not load approved independent RSS sources')
  const sources = (data || []) as NewsSource[]
  const storyTerms = words(`${String(item.title || '')} ${String(item.source_excerpt || '')}`).slice(0, 14)
  if (storyTerms.length < 2) return []
  const matchesBySource = await Promise.all(sources.map(async source => {
    if (source.id === item.source_id || !approvedResearchPublisher(source)) return [] as Array<{ source: NewsSource; story: FeedStory; matched: string[]; score: number; domain: string }>
    const feedUrl = permittedUrl(source.feed_url)
    const homepage = permittedUrl(source.source_homepage)
    if (!feedUrl || !homepage || publisherKey(hostKey(feedUrl)) !== publisherKey(hostKey(homepage))) return []
    const domain = publisherKey(hostKey(homepage))
    if (domain === publisherKey(originalHost) || !await publiclyResolved(feedUrl.hostname)) return []
    try {
      const feedRes = await fetch(feedUrl.toString(), { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' } })
      if (!feedRes.ok || !(feedRes.headers.get('content-type') || '').toLowerCase().match(/xml|rss|atom|text\//)) return []
      const xml = await readLimited(feedRes, 700_000)
      const found: Array<{ source: NewsSource; story: FeedStory; matched: string[]; score: number; domain: string }> = []
      for (const story of parseFeed(xml).slice(0, 80)) {
        const articleUrl = permittedUrl(story.url)
        if (!articleUrl || hostKey(articleUrl) !== hostKey(homepage)) continue
        const fit = relevance(story.title, story.excerpt, storyTerms)
        const minMatches = storyTerms.length <= 3 ? 1 : 2
        if (fit.matched.length >= minMatches && fit.score >= 0.25) found.push({ source, story: { ...story, url: articleUrl.toString() }, matched: fit.matched, score: fit.score, domain })
      }
      return found
    } catch (err) {
      console.warn('Independent RSS source unavailable:', source.name, err instanceof Error ? err.message : 'feed error')
      return []
    }
  }))
  const matches = matchesBySource.flat()
  // Reuse only original RSS excerpts from currently approved sources, never AI drafts.
  const eventTime = Date.parse(String(item.source_published_at || ''))
  const titleTerms = words(String(item.title || ''))
  const eligibleSources = sources.filter(source => source.id !== item.source_id && approvedResearchPublisher(source))
  const byId = new Map(eligibleSources.map(source => [source.id, source]))
  let historicalMatches = 0
  if (Number.isFinite(eventTime) && titleTerms.length >= 3 && eligibleSources.length) {
    const start = new Date(eventTime - 3 * 86400000).toISOString()
    const end = new Date(Math.min(Date.now(), eventTime + 3 * 86400000)).toISOString()
    const { data: history, error: historyError } = await db.from('newsroom_ingestion_queue')
      .select('id,source_id,title,source_excerpt,original_url,source_published_at')
      .in('source_id', eligibleSources.map(source => source.id))
      .neq('id', String(item.id))
      .gte('source_published_at', start).lte('source_published_at', end)
      .order('source_published_at', { ascending: false }).limit(500)
    if (historyError) limitations.push('Historical RSS lookup failed; live feed results retained.')
    else for (const row of history || []) {
      const source = byId.get(String(row.source_id))
      const homepage = permittedUrl(source?.source_homepage)
      const articleUrl = permittedUrl(row.original_url)
      if (!source || !homepage || !articleUrl) continue
      const domain = publisherKey(hostKey(homepage))
      if (domain === publisherKey(originalHost) || hostKey(articleUrl) !== hostKey(homepage)) continue
      const title = textOf(row.title, 350)
      const excerpt = textOf(row.source_excerpt, 1800)
      if (excerpt.split(/\s+/).length < 25 || nearDuplicateEvidence(excerpt, String(item.source_excerpt || ''))) continue
      const fit = relevance(title, excerpt, storyTerms)
      const titleFit = relevance(title, '', titleTerms)
      if (fit.matched.length < 3 || fit.score < 0.45 || titleFit.matched.length < 2 || titleFit.score < 0.5) continue
      matches.push({ source, story: { title, excerpt, url: articleUrl.toString(), published_at: String(row.source_published_at) }, matched: fit.matched, score: fit.score, domain })
      historicalMatches++
    }
    limitations.push(`Historical RSS lookup: ${history?.length || 0} records examined, ${historicalMatches} candidate matches before deduplication.`)
  } else limitations.push('Historical RSS lookup skipped: dated headline and approved alternative sources are required.')
  matches.sort((a, b) => b.score - a.score)
  const picked: typeof matches = []; const domains = new Set<string>()
  let possibleSyndicationCount = 0
  for (const candidate of matches) {
    if (domains.has(candidate.domain)) continue
    if (candidate.story.excerpt.trim().split(/\s+/).length < 25) continue
    if (nearDuplicateEvidence(candidate.story.excerpt, String(item.source_excerpt || ''))) continue
    const storyDate = Date.parse(candidate.story.published_at)
    if (Number.isFinite(eventTime) && (!Number.isFinite(storyDate) || Math.abs(storyDate - eventTime) > 3 * 86400000)) continue
    const titleFit = relevance(candidate.story.title, '', titleTerms)
    if (titleFit.matched.length < 2 || titleFit.score < 0.5) continue
    if (picked.some(existing => nearDuplicateEvidence(candidate.story.excerpt, existing.story.excerpt))) {
      possibleSyndicationCount++
      continue
    }
    domains.add(candidate.domain); picked.push(candidate)
    if (picked.length >= 5) break
  }
  if (possibleSyndicationCount) limitations.push(`${possibleSyndicationCount} near-duplicate RSS report(s) were excluded as possible syndicated coverage. Editors must still verify source independence.`)
  const results = await Promise.all(picked.map(async match => {
    let evidenceType: ResearchSource['evidence_type'] = 'approved_rss_excerpt'
    let evidenceText = match.story.excerpt || ''
    // Full article text is fetched only where the source administrator has separately documented
    // ARTICLE_RESEARCH_APPROVED. This marker must reflect actual terms/licence review.
    if (canExtractResearchText(match.source)) {
      try {
        const pageUrl = permittedUrl(match.story.url)
        const homepage = permittedUrl(match.source.source_homepage)
        if (pageUrl && homepage && hostKey(pageUrl) === hostKey(homepage)) {
          const page = cleanArticle(await fetchPublicHtml(pageUrl))
          const pageDate = Date.parse(page.published_at)
          const eventDate = Date.parse(String(item.source_published_at || ''))
          const fit = relevance(page.title, '', words(String(item.title || '')))
          if (page.words >= 95 && page.cleaned.length >= 500 && Number.isFinite(pageDate) && Number.isFinite(eventDate) && Math.abs(pageDate-eventDate) <= 3*86400000 && fit.matched.length >= 2 && fit.score >= 0.5) {
            evidenceType = 'authorized_article_text'; evidenceText = page.cleaned.slice(0, 5000)
          }
        }
      } catch (err) {
        console.warn('Authorized partner article extraction unavailable:', match.source.name, err instanceof Error ? err.message : 'extraction error')
      }
    }
    return { source_id: match.source.id, publisher: match.source.name, domain: match.domain, title: match.story.title, url: match.story.url,
      published_at: match.story.published_at, evidence_type: evidenceType, text: evidenceText.slice(0, evidenceType === 'authorized_article_text' ? 5000 : 1800), matching_terms: match.matched }
  }))
  return results
}
// Free discovery is metadata-only. Never follow aggregator redirects or fetch
// unapproved publisher text. The returned leads are excluded from evidence gates.
async function freeDiscovery(item: Row, limitations: string[]) {
  const query = discoveryQuery(String(item.title || ''))
  if (!query) return []
  const eventTime = Date.parse(String(item.source_published_at || ''))
  if (!Number.isFinite(eventTime)) {
    limitations.push('Free discovery skipped: source publication date missing.')
    return []
  }
  const start = new Date(eventTime - 3 * 86400000)
  const end = new Date(Math.min(Date.now(), eventTime + 3 * 86400000))
  if (end <= start) return []
  const compact = (d: Date) => d.toISOString().replace(/[-:T]/g, '').slice(0,14)
  const google = new URL('https://news.google.com/rss/search')
  google.search = new URLSearchParams({q: `${query} after:${start.toISOString().slice(0,10)} before:${new Date(end.getTime()+86400000).toISOString().slice(0,10)}`, hl:'en-KE',gl:'KE',ceid:'KE:en'}).toString()
  const gdelt = new URL('https://api.gdeltproject.org/api/v2/doc/doc')
  gdelt.search = new URLSearchParams({query,mode:'ArtList',format:'json',maxrecords:'25',startdatetime:compact(start),enddatetime:compact(end),sort:'HybridRel'}).toString()
  const providers = await Promise.allSettled([
    (async () => {
      const res = await fetch(google, {redirect:'error',signal:AbortSignal.timeout(7000)})
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return parseFeed(await readLimited(res, 400000)).map(x => ({provider:'google_news_rss',title:x.title,url:x.url,published_at:x.published_at}))
    })(),
    (async () => {
      const res = await fetch(gdelt, {redirect:'error',signal:AbortSignal.timeout(7000)})
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = JSON.parse(await readLimited(res, 400000))
      return (Array.isArray(json.articles) ? json.articles : []).slice(0,25).map((x: Row) => ({provider:'gdelt',title:textOf(x.title,350),url:String(x.url || ''),published_at: typeof x.seendate === 'string' && /^\d{8}T\d{6}Z$/.test(x.seendate) ? x.seendate.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z') : ''}))
    })()
  ])
  const raw = providers.flatMap((p,i) => {
    if(p.status === 'fulfilled') return p.value
    limitations.push(`Free discovery ${i === 0 ? 'Google News RSS' : 'GDELT'} unavailable (${p.reason instanceof Error ? p.reason.name + ': ' + p.reason.message.slice(0,120) : 'request failed'}).`)
    return []
  })
  const leads = filterDiscoveryLeads(raw, String(item.title || ''), String(item.original_url || ''), eventTime)
  limitations.push(`Free external discovery: ${leads.length} matching metadata leads; not counted as verified evidence.`)
  return leads
}
// Retrieve direct discovery links only from explicitly authorized source records.
async function discoveryEvidence(db: ReturnType<typeof createClient<any>>, item: Row, leads: ReturnType<typeof filterDiscoveryLeads>, limitations: string[]): Promise<ResearchSource[]> {
  if (!leads.length) return []
  const {data,error}=await db.from('newsroom_news_sources').select('id,name,enabled,usage_permission,source_type,source_homepage,notes,full_text_research_allowed,rights_reference,rights_status,research_priority').eq('enabled',true).eq('usage_permission','approved').limit(200)
  if(error) { limitations.push('Discovery source registry lookup failed.'); return [] }
  const targets=authorizedDiscoveryTargets(leads,data || [],String(item.original_url))
  limitations.push(`Discovery evidence: ${targets.length} direct links matched documented extraction authorization; aggregator links remain metadata only.`)
  const titleTerms=words(String(item.title || ''))
  const results=await Promise.all(targets.map(async ({lead,source,url})=>{
    try {
      const pageUrl=permittedUrl(url)
      if(!pageUrl || !canExtractResearchText(source))return null
      const page=cleanArticle(await fetchPublicHtml(pageUrl))
      const fit=relevance(page.title,'',titleTerms)
      const published=Date.parse(page.published_at), event=Date.parse(String(item.source_published_at || ''))
      if(!Number.isFinite(published) || !Number.isFinite(event) || Math.abs(published-event)>3*86400000)return null
      if(page.words<95 || page.cleaned.length<500 || fit.matched.length<2 || fit.score<0.5 || nearDuplicateEvidence(page.cleaned,String(item.source_excerpt||'')))return null
      return {source_id:source.id,publisher:source.name,domain:publisherKey(hostKey(pageUrl)),title:page.title,url:pageUrl.toString(),published_at:new Date(published).toISOString(),evidence_type:'authorized_article_text' as const,text:page.cleaned.slice(0,5000),matching_terms:fit.matched}
    }catch {return null}
  }))
  const accepted=results.filter((x): x is NonNullable<typeof x> => x!==null)
  limitations.push(`Discovery evidence: ${accepted.length} authorized article reference(s) retrieved; editorial verification still required.`)
  return accepted
}
// Search summaries are attributed leads, not verified facts or permission to reuse full text.
async function tavilyResearch(item: Row, originalHost: string, existing: ResearchSource[], limitations: string[]): Promise<ResearchSource[]> {
  const key = Deno.env.get('TAVILY_API_KEY')?.trim()
  if (!key) { limitations.push('Tavily search unavailable: secret not configured.'); return [] }
  const headline = textOf(item.title, 350)
  const excerpt = textOf(item.source_excerpt, 220)
  // Add a short excerpt fragment to distinguish stories sharing broad headlines.
  const query = [headline, excerpt].filter(Boolean).join(' ').slice(0, 520)
  const terms = words(`${headline} ${excerpt}`).slice(0, 18)
  if (terms.length < 3) return []
  const seen = new Set([publisherKey(originalHost), ...existing.map(x => publisherKey(x.domain))])
  const accepted: ResearchSource[] = []
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, search_depth: 'basic', topic: 'general', max_results: 10,
        include_answer: false, include_raw_content: false, include_images: false, auto_parameters: false,
        exclude_domains: [originalHost] })
    })
    if (!res.ok) { limitations.push(`Tavily search returned HTTP ${res.status}.`); return [] }
    const data = JSON.parse(await readLimited(res, 500000)) as Row
    if (!Array.isArray(data.results)) throw new Error('Invalid search response')
    for (const raw of data.results.slice(0, 10)) {
      if (!raw || typeof raw !== 'object') continue
      const url = permittedUrl(raw.url)
      if (!url) continue
      const domain = publisherKey(hostKey(url))
      if ([...seen].some(d => domain === d || domain.endsWith('.' + d) || d.endsWith('.' + domain))) continue
      const title = textOf(raw.title, 350)
      const text = textOf(raw.content, 1500)
      const fit = relevance(title, text, terms)
      const titleFit = relevance(title, '', terms)
      if (typeof raw.score !== 'number' || raw.score < 0.55 || fit.matched.length < 3 || titleFit.matched.length < 2 || fit.score < 0.45 || text.split(/\s+/).length < 25) continue
      // Exclude near-duplicate summaries; domain diversity alone is not independence.
      const tokens = new Set(words(text))
      if ([...existing, ...accepted].some(other => {
        const prior = new Set(words(other.text)); const overlap = [...tokens].filter(x => prior.has(x)).length
        return overlap / Math.max(1, Math.min(tokens.size, prior.size)) > 0.85
      })) continue
      const published = textOf(raw.published_date, 80)
      const storyDate = Date.parse(String(item.source_published_at || ''))
      const resultDate = Date.parse(published)
      if (Number.isFinite(storyDate) && Number.isFinite(resultDate) && Math.abs(storyDate - resultDate) > 14 * 86400000) continue
      seen.add(domain)
      accepted.push({ publisher: domain, domain, title, url: url.toString(), published_at: published,
        evidence_type: 'tavily_search_summary', text, matching_terms: fit.matched })
      if (accepted.length >= 5) break
    }
    limitations.push(`Tavily: ${data.results.length} search results, ${accepted.length} matching new domains. Search summaries and event dates require manual source verification.`)
    return accepted
  } catch {
    limitations.push('Tavily search unavailable: request or response processing failed. RSS results retained.')
    return []
  }
}

function buildPack(headline: string, originalUrl: string, primary: ReturnType<typeof cleanArticle> | null, sources: ResearchSource[], limitations: string[]) {
  const parts = [
    'THE PRIME MEDIA — EDITORIAL RESEARCH PACK (NOT A PUBLISHABLE ARTICLE)',
    `Working headline: ${headline}`,
    `Original story URL: ${originalUrl}`,
    '',
    'IMPORTANT: Treat the following as attributed source evidence, not verified truth. Do not merge allegations into facts. Compare dates, names, figures and event details. If sources conflict or evidence is thin, state the uncertainty and hold the story for an editor.',
  ]
  if (primary?.cleaned) parts.push('', 'PRIMARY PUBLISHER REFERENCE', `Title: ${primary.title || headline}`, `Article words: ${primary.words}`, `Text:\n${primary.cleaned}`)
  sources.forEach((s, i) => parts.push('', `INDEPENDENT SOURCE ${i + 1}`, `Publisher: ${s.publisher}`, `Domain: ${s.domain}`, `Headline: ${s.title}`, `Published: ${s.published_at || 'Not supplied by feed; verify'}`, `URL: ${s.url}`, `Evidence type: ${s.evidence_type}`, `Matched story terms: ${s.matching_terms.join(', ')}`, `Source material:\n${s.text}`))
  parts.push('', 'EDITORIAL CHECKS', ...limitations.map(x => `- ${x}`), '- Confirm each material claim against a primary document or direct authority where possible.', '- Do not describe outlets as independent corroboration if the reports appear syndicated or derive from the same source.', '- Do not reproduce source wording; write original copy based on verified facts and attribute the reporting.', '- Image URLs and image candidates are not proof of permission to reuse photographs.')
  return parts.join('\n')
}

Deno.serve(async req => {
  const origin = req.headers.get('Origin') || ''
  if (origin && !allowedOrigins().includes(origin)) return reply(origin, 403, { error: 'Browser origin not allowed. Configure NEWSROOM_ADMIN_ORIGIN for the deployed website.' })
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (req.method !== 'POST') return reply(origin, 405, { error: 'POST required' })
  const dbUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!dbUrl || !anonKey || !serviceKey) return reply(origin, 503, { error: 'Supabase environment incomplete' })
  const expected = Deno.env.get('NEWSROOM_CRON_SECRET') || ''
  const supplied = req.headers.get('x-newsroom-cron-secret') || ''
  let difference = expected.length ^ supplied.length
  for (let i = 0; i < Math.max(expected.length, supplied.length); i++) {
    difference |= (expected.charCodeAt(i) || 0) ^ (supplied.charCodeAt(i) || 0)
  }
  const scheduled = !origin && expected.length >= 32 && difference === 0
  const token = req.headers.get('Authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!scheduled && !token) return reply(origin, 401, { error: 'Administrator sign-in required' })
  try {
    const db = createClient(dbUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    if (!scheduled) {
      const userDb = createClient(dbUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
      const { data: auth, error: authError } = await userDb.auth.getUser(token!)
      if (authError || !auth.user || auth.user.is_anonymous === true || auth.user.app_metadata?.provider === 'anonymous') return reply(origin, 401, { error: 'Session expired or anonymous reader sessions cannot access editorial research' })
      const { data: profile, error: profileError } = await db.from('profiles').select('role').eq('id', auth.user.id).maybeSingle()
      if (profileError) throw profileError
      if (profile?.role !== 'admin') return reply(origin, 403, { error: 'Administrator access required' })
    }
    const payload = await req.json().catch(() => ({})) as Row
    if (typeof payload.item_id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.item_id)) return reply(origin, 400, { error: 'Valid queue item ID required' })
    const { data: item, error: itemError } = await db.from('newsroom_ingestion_queue')
      .select('id,source_id,source_name,original_url,title,source_excerpt,source_published_at,review_status')
      .eq('id', payload.item_id).maybeSingle()
    if (itemError) throw itemError
    if (!item || item.review_status !== 'pending') return reply(origin, 409, { error: 'Pending queue story required' })
    const original = permittedUrl(item.original_url)
    if (!original) return reply(origin, 400, { error: 'Original story URL must be a public HTTPS URL' })

    const limitations: string[] = []
    let primary: ReturnType<typeof cleanArticle> | null = null
    // Attempt original-source extraction first, but only with explicit per-source research authorization.
    const { data: source, error: sourceError } = item.source_id
      ? await db.from('newsroom_news_sources').select('id,enabled,usage_permission,source_homepage,notes,full_text_research_allowed,rights_reference,rights_status,research_priority').eq('id', item.source_id).maybeSingle()
      : { data: null, error: null }
    if (sourceError) throw sourceError
    if (!source || !approvedResearchPublisher(source)) return reply(origin, 403, { error: 'Source must remain approved and enabled' })
    const approvedPrimary = Boolean(source?.enabled && source.usage_permission === 'approved' && canExtractResearchText(source))
    const homepage = permittedUrl(source?.source_homepage)
    if (approvedPrimary && homepage && hostKey(original) === hostKey(homepage)) {
      try {
        primary = cleanArticle(await fetchPublicHtml(original))
        if (primary.words < 95 || primary.cleaned.length < 500) {
          limitations.push('The original publisher page did not provide at least 95 clean words and 500 characters; its extracted text is retained only as a limited reference.')
          primary = null
        }
      } catch (err) {
        limitations.push(`Original publisher extraction unavailable: ${err instanceof Error ? err.message : 'request failed'}. Independent research fallback was attempted.`)
      }
    } else {
      limitations.push('Original publisher extraction was not attempted because the source record lacks explicit full-text research authorization, a documented rights reference, or a matching homepage hostname.')
    }

    let independent: ResearchSource[] = []
    {
      independent = await independentResearch(db, item, hostKey(original), limitations)
      if (!independent.length) limitations.push('No sufficiently matched reports were found in approved live or historical RSS sources.')
      if (independent.length === 1) limitations.push('Only one distinct publisher match was found; independent corroboration is not established.')
      if (independent.length > 1) limitations.push(`${independent.length} distinct publisher domains matched. Check whether reports are independently sourced rather than syndicated.`)
    }
    if (scheduled && Deno.env.get('PRIME_MEDIA_SCHEDULED_WEB_RESEARCH') !== 'true' && !primary) limitations.push('Optional Tavily search is disabled; approved RSS evidence and separate free discovery leads are used.')
    let discoveryLeads: ReturnType<typeof filterDiscoveryLeads> = []
    if (!rssEvidenceReady(independent, original.toString()) && Deno.env.get('PRIME_MEDIA_FREE_DISCOVERY') !== 'false') {
      discoveryLeads = await freeDiscovery(item, limitations)
      independent = [...independent, ...await discoveryEvidence(db,item,discoveryLeads,limitations)]
    }
    let webCount = 0
    let web: ResearchSource[] = []
    if (payload.allow_paid_research === true && payload.free_only !== true && (!scheduled || Deno.env.get('PRIME_MEDIA_SCHEDULED_WEB_RESEARCH') === 'true') && (independent.length < 2 || independent.reduce((sum, x) => sum + (x.text.trim() ? x.text.trim().split(/\s+/).length : 0), 0) < 180)) {
      web = await tavilyResearch(item, hostKey(original), independent, limitations)
      webCount = web.length
      // Search summaries remain discovery leads. Only dated, direct, authorized links may be extracted.
      const datedLeads = filterDiscoveryLeads(web.map(x => ({...x, provider: 'tavily'})), String(item.title || ''), original.toString(), Date.parse(String(item.source_published_at || '')))
      discoveryLeads = [...discoveryLeads, ...datedLeads].slice(0,12)
      independent = [...independent, ...await discoveryEvidence(db, item, datedLeads, limitations)]
    }
    const ids = [...new Set(independent.map(x => x.source_id).filter(Boolean))]
    const registry = ids.length ? await db.from('newsroom_news_sources').select('id,enabled,usage_permission,source_type,source_homepage,full_text_research_allowed,rights_reference,rights_status').in('id', ids) : { data: [], error: null }
    if (registry.error) throw registry.error
    const assessed = assessPublisherEvidence(selectResearchEvidence(independent, original.toString()), registry.data || [], item.source_id, publisherKey)
    independent = assessed.accepted as ResearchSource[]
    for (const rejection of assessed.rejected) limitations.push(`Evidence rejected: ${rejection.reason}`)
    // Count words in the source evidence itself, not the research-pack headings or checklist.
    const evidenceWords = independent.reduce((sum, source) =>
      sum + (source.text.trim() ? source.text.trim().split(/\s+/).filter(Boolean).length : 0), 0)
    const fallbackReady = assessed.ready
    if (!fallbackReady) {
      limitations.push(`Independent research matches contain only ${evidenceWords} evidence words. At least 300 source-evidence words are required before Qwen can draft.`)
    }
    // Pack boilerplate never counts toward evidence sufficiency.
    const pack = buildPack(String(item.title || ''), original.toString(), primary, independent, limitations)
    const totalWords = pack.trim().split(/\s+/).filter(Boolean).length
    const evidenceCount = (primary ? 1 : 0) + independent.length
    const researchReady = fallbackReady
    const publisherDomains = [...new Set(independent.map(source => publisherKey(source.domain))) ]
    const sourceSummary = {
      primary_authorized: Boolean(primary),
      independent_source_count: independent.length,
      distinct_publisher_domains: publisherDomains.length,
      publisher_domains: publisherDomains,
      evidence_word_count: evidenceWords,
      evidence_types: [...new Set(independent.map(source => source.evidence_type))],
      gate: researchReady ? 'ready' : 'held'
    }
    return reply(origin, 200, {
      ok: true,
      research_ready: researchReady,
      research_summary: sourceSummary,
      evidence_word_count: evidenceWords,
      independent_source_count: independent.length,
      distinct_publisher_domains: publisherDomains.length,
      publisher_domains: publisherDomains,
      mode: primary ? 'authorized_original_article' : webCount ? 'tavily_web_research' : independent.length ? 'independent_rss_research' : 'insufficient_research',
      web_match_count: webCount,
      function_version: '19-publisher-bound-research',
      cleaned: pack,
      research_pack: pack,
      words: totalWords,
      original_url: original.toString(),
      original_source: primary ? { title: primary.title, words: primary.words, author: primary.author, published_at: primary.published_at } : null,
      sources: independent,
      primary_source: primary ? { source_id: source.id, publisher: String(item.source_name), url: original.toString(), evidence_type: 'authorized_primary_article_text', text: primary.cleaned, title: primary.title, published_at: primary.published_at } : null,
      discovery_leads: discoveryLeads,
      evidence_count: evidenceCount,
      limitations,
      rights_note: 'Research reference only. Extraction authorization does not grant republication rights, quotation rights or image reuse rights. All claims require independent verification before publication.',
      message: evidenceCount ? 'Research pack assembled for editorial verification. Nothing was saved or published.' : 'No usable publisher text or independent research evidence was found. Manual research is required.',
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Research failed'
    console.error('news-article-research:', message)
    return reply(origin, 422, { ok: false, error: message })
  }
})
