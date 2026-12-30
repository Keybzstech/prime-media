import { cleanFeedText } from '../_shared/feedText.mjs'
// THE PRIME MEDIA — Phase 18E: multi-source research + authorized extraction + Tavily fallback.
// Research-only. Does not write source text, change permissions, approve, or publish.
// Independent feed sources must be approved/enabled in newsroom_news_sources.
// Full page extraction requires structured publisher permission and documented rights.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'npm:@supabase/supabase-js@2'
import { parseHTML } from 'npm:linkedom@0.18.12'
import { XMLParser } from 'npm:fast-xml-parser@4.5.3'
import { discoveryQuery, filterDiscoveryLeads, tavilySearchHosts, tavilySearchRequest, tavilyPublisherLeads, rssEvidenceReady, rankResearchEvidence, selectResearchEvidence, authorizedDiscoveryTargets, mayExamineArticleCandidate, evidenceCandidatePriority, sourceResearchUrlAllowed, requiresArticleLicense, hasSciDevArticleLicense, structuredPublicationDate, isMongabayArticle, mongabayArticleAllowed, approvedFeedHost, independentPublisherKey, groupResearchMatches, is360InfoArticle, info360ArticleAllowed, retainedResearchEvidence, recentPrimaryResearchPage } from '../_shared/freeResearch.mjs'

import { approvedResearchPublisher, canExtractResearchText, assessPublisherEvidence, evidenceWordCount, isSubstantiveDuplicate } from '../_shared/researchEligibility.mjs'
import { publisherFeedExcerpt, feedPublicationTimestamp, resolveRegisteredArticle } from '../_shared/publishingFeedIntake.mjs'
import { selectArticleBody, accessRestricted, sameArticlePage, approvedRedirect, ARTICLE_BODY_LIMIT, primaryArticleReference } from '../_shared/fullArticleExtraction.mjs'

type Row = Record<string, unknown>
type NewsSource = {
  id: string; name: string; enabled: boolean; usage_permission: string;
  source_type: string; feed_url: string | null; source_homepage: string | null; notes: string | null; full_text_research_allowed: boolean; rights_reference: string | null; rights_status: string; research_priority: number; rights_management_mode?: string; rights_expires_at?: string | null
}
type FeedStory = { title: string; url: string; excerpt: string; published_at: string; image_candidate?: string }
type ResearchSource = {
  source_id?: string; publisher: string; domain: string; title: string; url: string; published_at: string; author?: string;
  evidence_type: 'authorized_article_text' | 'approved_rss_excerpt' | 'tavily_search_summary'; text: string; matching_terms: string[]; capture_status?: string; paragraph_count?: number; captured_paragraphs?: number
}

function allowedOrigins(): string[] {
  const local = [
    'https://the-prime-media.pages.dev',
    'https://98b5f7b5.the-prime-media.pages.dev','https://the-prime-media.netlify.app', 'https://prime-media-c8eefc.netlify.app', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5199', 'http://127.0.0.1:5199']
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
  return independentPublisherKey(host)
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
  return cleanFeedText(value, max)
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
function directPublisherLink(raw: string): string {
  const parsed = permittedUrl(raw)
  if (!parsed) return ''
  const host = hostKey(parsed)
  if (host === 'bing.com' || host.endsWith('.bing.com')) {
    for (const key of ['url','u','target']) {
      const target = permittedUrl(parsed.searchParams.get(key) || '')
      if (target) return target.toString()
    }
  }
  return parsed.toString()
}
function parseFeed(xml: string, homepage?: string): FeedStory[] {
  const parsed = new XMLParser({ ignoreAttributes: false, trimValues: true, processEntities: false }).parse(xml) as Row
  const rss = parsed?.rss as Row | undefined
  const channel = rss?.channel as Row | undefined
  const atom = parsed?.feed as Row | undefined
  const raw = channel?.item ?? atom?.entry ?? []
  return (Array.isArray(raw) ? raw : [raw]).filter(x => x && typeof x === 'object').map((x: Row) => {
    const published = feedPublicationTimestamp(x)
    const d = Number.isFinite(published) ? new Date(published).toISOString() : ''
    const link = feedLink(x)
    return { title: textOf(x.title, 350), url: homepage ? (resolveRegisteredArticle(link, homepage) || '') : link, excerpt: publisherFeedExcerpt(x), published_at: d }
  }).filter(x => x.title && x.url)
}
function words(value: string): string[] {
  return [...new Set((cleanFeedText(value, 10000).toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter(x => !STOP.has(x)))]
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
function cleanArticle(html: string, pageUrl: URL) {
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
  if (accessRestricted(document, pageUrl.href)) throw new Error('Publisher marks individual article as restricted; no body extracted')
  const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href')
  if (canonical && !sameArticlePage(canonical,pageUrl.href)) throw new Error('Publisher canonical URL does not match retrieved individual article')
  const isMongabay = isMongabayArticle(pageUrl.href)
  const is360 = is360InfoArticle(pageUrl.href)
  const isSciDev = requiresArticleLicense(pageUrl.href) && !isMongabay && !is360
  const mongabayAuthor = isMongabay ? Array.from(document.querySelectorAll('.single-article-meta .bylines a[href*="/by/"]')).map(el=>el.textContent?.trim()).filter(Boolean).join(', ') : ''
  const info360Author = is360 ? (document.querySelector('.post-meta-authors .post-authors')?.textContent || '').replace(/^\s*Authors?\s*/i,'').replace(/\s+/g,' ').trim() : ''
  if (is360) {
    const body = document.querySelector('article .copy.main-copy')
    const notice = body && Array.from(body.querySelectorAll('p')).find(el=>/originally published under\s+creative commons by\s+360info/i.test(String(el.textContent||'').replace(/\s+/g,' ')))
    const license = notice?.querySelector('a[href="https://creativecommons.org/licenses/by/4.0/"]')?.getAttribute('href')
    if (!body || !canonical || !notice || !info360ArticleAllowed({canonical,author:info360Author,notice:notice.textContent,license,bodyText:body.textContent})) throw new Error('360info article-specific rights or original byline not established')
    notice.remove()
  }
  if (isMongabay) {
    const article = document.querySelector('article.post.type-post.status-publish')
    const section = document.querySelector('meta[property="article:section"]')?.getAttribute('content')
    const license = document.querySelector('a[href="https://news.mongabay.com/copyright/creative-commons/"]')?.getAttribute('href')
    if (!article || !canonical || !mongabayArticleAllowed(section,mongabayAuthor,license,article.textContent,article.getAttribute('class'))) throw new Error('Mongabay individual news article rights or byline could not be established')
    for (const el of article.querySelectorAll('.bulletpoints-wrapper,#single-article-footer,#single-article-tags,#cite-article,.about-editor-translator,[data-spotim-module]')) el.remove()
  }
  if (isSciDev && (!sourceResearchUrlAllowed(pageUrl.href) || !Array.from(document.querySelectorAll('.republish-popup section.body')).some(el => hasSciDevArticleLicense(el.textContent)))) throw new Error('Article-specific text republication authorization could not be established')
  const structuredDate = structuredPublicationDate(Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map(el => el.textContent || ''), pageUrl.href)
  for (const el of document.querySelectorAll('script,style,noscript,nav,footer,aside,form,iframe,svg,button,figure,figcaption,[hidden],[aria-hidden="true"],[style*="display:none"],[style*="display: none"],[style*="visibility:hidden"],[style*="visibility: hidden"],[aria-label="advertisement"],.advertisement,.ads,.related,.related-posts,.share-buttons,.newsletter,.cookie-banner,.republish-popup,.comments,.comment-list,.author-bio,.social-share,.article-footer')) el.remove()
  const title = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.querySelector('h1')?.textContent?.trim() || ''
  const author = mongabayAuthor || info360Author || document.querySelector('meta[name="author"]')?.getAttribute('content') || (isSciDev ? Array.from(document.querySelectorAll('h4 a[href*="/author."]')).map(el=>el.textContent?.trim()).filter(Boolean).join(', ') : '') || Array.from(document.querySelectorAll('article [rel="author"], .byline [rel="author"], .author-name, .post-header-credit a[rel="author"]')).map(el=>el.textContent?.trim()).filter(Boolean).join(', ') || ''
  if (isSciDev && !author) throw new Error('Article author required for attribution')
  const published = document.querySelector('meta[property="article:published_time"]')?.getAttribute('content') || structuredDate || document.querySelector('time[datetime]')?.getAttribute('datetime') || ''
  const image = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || ''
  const body = selectArticleBody(document,isSciDev,ARTICLE_BODY_LIMIT,hostKey(pageUrl))
  if (!title.trim()) throw new Error('Publisher article title is missing')
  return {...body,title:String(title).slice(0,350),author:String(author).slice(0,160),published_at:String(published).slice(0,80),image_candidate:String(image).slice(0,2048)}
}
async function fetchPublicHtml(url: URL) {
  const signal = AbortSignal.timeout(12000)
  let target = url
  for (let hop=0; hop<=2; hop++) {
    if (!permittedUrl(target.href) || !sourceResearchUrlAllowed(target.href) || !await publiclyResolved(target.hostname)) throw new Error('Destination could not be validated as an approved public article')
    const res = await fetch(target.toString(), { method:'GET',redirect:'manual',signal,headers:{Accept:'text/html,application/xhtml+xml','User-Agent':'ThePrimeMediaResearchBot/1.0 (authorized editorial research)'} })
    if ([301,302,303,307,308].includes(res.status)) {
      const location = res.headers.get('Location')
      await res.body?.cancel().catch(()=>{})
      const next=location ? approvedRedirect(target.href,location) : null
      if (!next || hop===2) throw new Error('Publisher redirect rejected (cross-host or redirect limit)')
      target=next
      continue
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    if (!(res.headers.get('content-type') || '').toLowerCase().includes('text/html')) throw new Error('Response was not HTML')
    const len=Number(res.headers.get('content-length')||0)
    if(len>MAX_BYTES)throw new Error('Page exceeds size limit')
    return {html:await readLimited(res),url:target}
  }
  throw new Error('Publisher redirect limit reached')
}
// Central guard: all independent and primary page extraction must match the
// explicitly authorized publisher. Search URLs alone are not authorization.
async function fetchCleanArticle(url: URL, source: NewsSource | Row) {
  const homepage=permittedUrl(source.source_homepage)
  if(!canExtractResearchText(source) || !homepage || hostKey(homepage)!==hostKey(url) || !sourceResearchUrlAllowed(url.href))throw new Error('Individual article extraction not authorized')
  const page=await fetchPublicHtml(url)
  return cleanArticle(page.html,page.url)
}

function approvedPublisherFeedRedirect(current: string, location: string, homepage: URL): URL | null {
  try {
    const base = new URL(current)
    const next = new URL(location, base)
    if (next.protocol !== 'https:' || next.username || next.password || next.port) return null
    if (!approvedFeedHost(next.href,homepage.href)) return null
    next.hash = ''
    return next
  } catch {
    return null
  }
}

async function fetchApprovedFeed(feedUrl: URL, homepage: URL): Promise<Response> {
  let target = feedUrl
  for (let hop = 0; hop <= 2; hop++) {
    if (!approvedFeedHost(target.href,homepage.href) || !permittedUrl(target.href) || !await publiclyResolved(target.hostname)) {
      throw new Error('Feed redirect destination is not an approved public publisher host')
    }
    const response = await fetch(target.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml' }
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('Location')
      await response.body?.cancel().catch(() => {})
      const next = location ? approvedPublisherFeedRedirect(target.href, location, homepage) : null
      if (!next || !approvedFeedHost(next.href,homepage.href) || hop === 2) {
        throw new Error('Publisher feed redirect rejected (cross-publisher or redirect limit)')
      }
      target = next
      continue
    }
    return response
  }
  throw new Error('Publisher feed redirect limit reached')
}

async function independentResearch(db: ReturnType<typeof createClient<any>>, item: Row, originalHost: string, limitations: string[]): Promise<ResearchSource[]> {
  const { data, error } = await db.from('newsroom_news_sources')
    .select('id,name,enabled,usage_permission,source_type,feed_url,source_homepage,notes,full_text_research_allowed,rights_reference,rights_status,research_priority,rights_management_mode,rights_expires_at')
    .eq('enabled', true).eq('usage_permission', 'approved').eq('source_type', 'rss').order('research_priority', {ascending:true}).order('id').limit(30)
  if (error) throw new Error('Could not load approved independent RSS sources')
  const sources = (data || []) as NewsSource[]
  const storyTerms = words(`${String(item.title || '')} ${String(item.source_excerpt || '')}`).slice(0, 14)
  if (storyTerms.length < 2) return []
  const matchesBySource = await Promise.all(sources.map(async source => {
    if (source.id === item.source_id || !approvedResearchPublisher(source)) return [] as Array<{ source: NewsSource; story: FeedStory; matched: string[]; score: number; domain: string }>
    const feedUrl = permittedUrl(source.feed_url)
    const homepage = permittedUrl(source.source_homepage)
    if (!feedUrl || !homepage || !approvedFeedHost(feedUrl.href,homepage.href)) return []
    const domain = publisherKey(hostKey(homepage))
    if (domain === publisherKey(originalHost) || !await publiclyResolved(feedUrl.hostname)) return []
    try {
      const feedRes = await fetchApprovedFeed(feedUrl, homepage)
      if (!feedRes.ok || !(feedRes.headers.get('content-type') || '').toLowerCase().match(/xml|rss|atom|text\//)) return []
      const xml = await readLimited(feedRes, 700_000)
      const found: Array<{ source: NewsSource; story: FeedStory; matched: string[]; score: number; domain: string }> = []
      for (const story of parseFeed(xml, homepage.href).slice(0, 80)) {
        const articleUrl = permittedUrl(story.url)
        if (!articleUrl || hostKey(articleUrl) !== hostKey(homepage) || !sourceResearchUrlAllowed(articleUrl.href)) continue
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
    // Search both sides of the event, with dedicated lanes for high-priority approved
    // RSS publishers. RSS-only sources remain excerpt-only; full-text extraction is separately rights-gated.
    const pivot = new Date(eventTime).toISOString()
    const fields = 'id,source_id,title,source_excerpt,original_url,source_published_at'
    const lookup = async (ids: string[], before: boolean, limit: number) => {
      let q = db.from('newsroom_ingestion_queue').select(fields).in('source_id',ids).neq('id',String(item.id)).neq('review_status','rejected').gte('source_published_at',start).lte('source_published_at',end)
      q = before ? q.lte('source_published_at',pivot) : q.gt('source_published_at',pivot)
      return await q.order('source_published_at',{ascending:!before}).order('id').limit(limit)
    }
    const allIds=eligibleSources.map(source=>source.id)
    const laneSources=eligibleSources.slice(0,12)
    const lanes = await Promise.all([lookup(allIds,true,250),lookup(allIds,false,250),...laneSources.flatMap(source=>[lookup([source.id],true,40),lookup([source.id],false,40)])])
    const byRowId = new Map<string,Row>()
    for(const lane of lanes) {
      if(lane.error) continue
      for(const row of lane.data||[]) byRowId.set(String(row.id),row)
    }
    const history=[...byRowId.values()]
    if(lanes.some(lane=>lane.error)) limitations.push('Some historical RSS lookup lanes failed; successful results retained.')
    for (const row of history) {
      const source = byId.get(String(row.source_id))
      const homepage = permittedUrl(source?.source_homepage)
      const articleUrl = permittedUrl(row.original_url)
      if (!source || !homepage || !articleUrl) continue
      const domain = publisherKey(hostKey(homepage))
      if (domain === publisherKey(originalHost) || hostKey(articleUrl) !== hostKey(homepage) || !sourceResearchUrlAllowed(articleUrl.href)) continue
      const title = textOf(row.title, 350)
      const excerpt = textOf(row.source_excerpt, 1800)
      if (!mayExamineArticleCandidate(source, excerpt) || nearDuplicateEvidence(excerpt, String(item.source_excerpt || ''))) continue
      const fit = relevance(title, excerpt, storyTerms)
      const titleFit = relevance(title, '', titleTerms)
      if (fit.matched.length < 3 || fit.score < 0.45 || titleFit.matched.length < 2 || titleFit.score < 0.5) continue
      matches.push({ source, story: { title, excerpt, url: articleUrl.toString(), published_at: String(row.source_published_at) }, matched: fit.matched, score: fit.score, domain })
      historicalMatches++
    }
    limitations.push(`Historical RSS lookup: ${history.length} unique records examined across both event-date directions and ${laneSources.length} priority approved publisher lanes; ${historicalMatches} candidate matches before deduplication.`)
  } else limitations.push('Historical RSS lookup skipped: dated headline and approved alternative sources are required.')
  // A rights-authorized full article can supply far more usable evidence than a short RSS summary.
  // Prefer those candidates before filling the bounded per-publisher selection with excerpts.
  matches.sort((a, b) => evidenceCandidatePriority(b.source) - evidenceCandidatePriority(a.source) || b.score - a.score || evidenceWordCount(b.story.excerpt) - evidenceWordCount(a.story.excerpt))
  const eligible = matches.filter(candidate => {
    if (!mayExamineArticleCandidate(candidate.source, candidate.story.excerpt)) return false
    if (nearDuplicateEvidence(candidate.story.excerpt, String(item.source_excerpt || ''))) return false
    const storyDate = Date.parse(candidate.story.published_at)
    if (!Number.isFinite(eventTime) || !Number.isFinite(storyDate) || storyDate > Date.now() || Math.abs(storyDate-eventTime)>3*86400000) return false
    const titleFit = relevance(candidate.story.title, '', titleTerms)
    return titleFit.matched.length >= 2 && titleFit.score >= 0.5
  })
  const groups = groupResearchMatches(eligible,5)
  const picked = groups.flat() as typeof matches
  // Batch-load only the already selected exact URLs. Reuse recent complete
  // authorized primary captures rather than fetch a publisher repeatedly.
  const captureUrls = [...new Set(picked.filter(match=>canExtractResearchText(match.source) && !requiresArticleLicense(match.story.url)).map(match=>match.story.url))]
  const recentCaptures = captureUrls.length ? await db.from('newsroom_ingestion_queue')
    .select('source_id,original_url,review_status,source_published_at,research_evidence')
    .in('original_url',captureUrls).neq('review_status','rejected')
    .eq('research_evidence->primary_source->>capture_status','visible_body_captured')
    .order('research_attempted_at',{ascending:false,nullsFirst:false}).limit(20) : {data:[],error:null}
  const capturedRows=recentCaptures.error?[]:recentCaptures.data||[]
  let reusedCaptures=0
  // At most two links per authorized publisher; retain valid candidates for
  // final registry/independence assessment rather than dropping alternatives early.
  const results = await Promise.all(picked.map(async match => {
    let evidenceType: ResearchSource['evidence_type'] = 'approved_rss_excerpt'
    let evidenceText = match.story.excerpt || ''
    let evidencePublishedAt = match.story.published_at
    let evidenceTitle = match.story.title
    let evidenceAuthor = ''
    let bodyMetadata: {capture_status?:string,paragraph_count?:number,captured_paragraphs?:number} = {}
    // Full article text is fetched only where the source administrator has separately documented
    // ARTICLE_RESEARCH_APPROVED. This marker must reflect actual terms/licence review.
    if (canExtractResearchText(match.source)) {
      try {
        const pageUrl = permittedUrl(match.story.url)
        const homepage = permittedUrl(match.source.source_homepage)
        if (pageUrl && homepage && hostKey(pageUrl) === hostKey(homepage)) {
          const cached = capturedRows.map(row=>recentPrimaryResearchPage(row,match.source,pageUrl.href)).find(Boolean)
          const page = cached || await fetchCleanArticle(pageUrl,match.source)
          if(cached) reusedCaptures++
          const pageDate = Date.parse(page.published_at)
          const eventDate = Date.parse(String(item.source_published_at || ''))
          const fit = relevance(page.title, '', words(String(item.title || '')))
          if (page.words >= 95 && page.cleaned.length >= 500 && Number.isFinite(pageDate) && Number.isFinite(eventDate) && Math.abs(pageDate-eventDate) <= 3*86400000 && fit.matched.length >= 2 && fit.score >= 0.5 && !nearDuplicateEvidence(page.cleaned, String(item.source_excerpt || ''))) {
            evidenceType = 'authorized_article_text'; evidenceText = page.cleaned
            bodyMetadata = {capture_status:page.capture_status,paragraph_count:page.paragraph_count,captured_paragraphs:page.captured_paragraphs}
            evidencePublishedAt = new Date(pageDate).toISOString(); evidenceTitle = page.title; evidenceAuthor = page.author
          }
        }
      } catch (err) {
        console.warn('Authorized partner article extraction unavailable:', match.source.name, err instanceof Error ? err.message : 'extraction error')
      }
    }
    // Short lead summaries are not evidence unless the authorized article actually passed extraction.
    if (requiresArticleLicense(match.story.url) && evidenceType !== 'authorized_article_text') return null
    if (evidenceWordCount(evidenceText) < 25) return null
    return { source_id: match.source.id, publisher: match.source.name, domain: match.domain, title: evidenceTitle, url: match.story.url,
      published_at: evidencePublishedAt, author: evidenceAuthor || undefined, evidence_type: evidenceType, text: evidenceType === 'authorized_article_text' ? evidenceText : evidenceText.slice(0,1800), matching_terms: match.matched,...bodyMetadata }
  }))
  const usable = results.filter((result): result is NonNullable<typeof result> => result !== null)
  if(reusedCaptures) limitations.push(`Reused ${reusedCaptures} recent exact publisher capture(s); current registry, date, relevance and independence checks still apply.`)
  limitations.push(`Authorized extraction candidates: ${picked.filter(match => canExtractResearchText(match.source)).length}; accepted article references: ${usable.filter(result => result.evidence_type === 'authorized_article_text').length}.`)
  return usable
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
  const bing = new URL('https://www.bing.com/news/search')
  bing.search = new URLSearchParams({q:query,format:'rss',qft:`interval="${Math.max(1,Math.ceil((end.getTime()-start.getTime())/86400000))}d"`}).toString()
  const providers = await Promise.allSettled([
    (async () => {
      const res = await fetch(google, {redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/rss+xml,application/xml,text/xml'}})
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return parseFeed(await readLimited(res, 400000)).map(x => ({provider:'google_news_rss',title:x.title,url:x.url,published_at:x.published_at}))
    })(),
    (async () => {
      const res = await fetch(gdelt, {redirect:'error',signal:AbortSignal.timeout(10000),headers:{Accept:'application/json'}})
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = JSON.parse(await readLimited(res, 400000))
      return (Array.isArray(json.articles) ? json.articles : []).slice(0,25).map((x: Row) => ({provider:'gdelt',title:textOf(x.title,350),url:String(x.url || ''),published_at: typeof x.seendate === 'string' && /^\d{8}T\d{6}Z$/.test(x.seendate) ? x.seendate.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z') : ''}))
    })(),
    (async () => {
      const res = await fetch(bing, {redirect:'error',signal:AbortSignal.timeout(12000),headers:{Accept:'application/rss+xml,application/xml,text/xml'}})
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return parseFeed(await readLimited(res, 400000)).map(x => ({provider:'bing_news_rss',title:x.title,url:directPublisherLink(x.url),published_at:x.published_at})).filter(x => Boolean(x.url))
    })()
  ])
  const providerNames = ['Google News RSS','GDELT','Bing News RSS']
  const raw = providers.flatMap((p,i) => {
    if(p.status === 'fulfilled') return p.value
    limitations.push(`Free discovery ${providerNames[i]} unavailable (${p.reason instanceof Error ? p.reason.name + ': ' + p.reason.message.slice(0,120) : 'request failed'}).`)
    return []
  })
  const leads = filterDiscoveryLeads(raw, String(item.title || ''), String(item.original_url || ''), eventTime)
  limitations.push(`Free external discovery: ${leads.length} matching metadata leads; not counted as verified evidence.`)
  return leads
}
// Retrieve direct discovery links only from explicitly authorized source records.
async function discoveryEvidence(db: ReturnType<typeof createClient<any>>, item: Row, leads: ReturnType<typeof filterDiscoveryLeads>, limitations: string[]): Promise<ResearchSource[]> {
  if (!leads.length) return []
  const {data,error}=await db.from('newsroom_news_sources').select('id,name,enabled,usage_permission,source_type,feed_url,source_homepage,notes,full_text_research_allowed,rights_reference,rights_status,research_priority,rights_management_mode,rights_expires_at').eq('enabled',true).eq('usage_permission','approved').neq('rights_status','revoked').order('research_priority',{ascending:true}).order('id').limit(200)
  if(error) { limitations.push('Discovery source registry lookup failed.'); return [] }
  const titleTerms=words(String(item.title || ''))
  const event=Date.parse(String(item.source_published_at || ''))
  const original=permittedUrl(item.original_url)
  if(!original || !Number.isFinite(event)) return []
  const inWindow=(date: number)=>Number.isFinite(date) && Math.abs(date-event)<=3*86400000 && date<=Date.now()
  const sourceByHost=(data || []).filter((source: NewsSource)=>source.source_type==='rss' && approvedResearchPublisher(source) && source.source_homepage)
  const groups=new Map<string,{source:NewsSource,homepage:URL,urls:URL[]}>()
  for(const lead of leads) {
    const pageUrl=permittedUrl(lead.url)
    if(!pageUrl || !sourceResearchUrlAllowed(pageUrl.href)) continue
    const domain=publisherKey(hostKey(pageUrl))
    if(domain===publisherKey(hostKey(original))) continue
    // Exact registered host, not merely the parent domain; prefer authorized records.
    const source=sourceByHost.filter((candidate: NewsSource)=>{
      const homepage=permittedUrl(candidate.source_homepage)
      return candidate.id!==item.source_id && homepage && hostKey(homepage)===hostKey(pageUrl)
    }).sort((a:NewsSource,b:NewsSource)=>Number(canExtractResearchText(b))-Number(canExtractResearchText(a)))[0]
    if(!source) continue
    const homepage=permittedUrl(source.source_homepage)!
    const key=source.id
    if(!groups.has(key)) {
      if(groups.size>=6) continue
      groups.set(key,{source,homepage,urls:[]})
    }
    const group=groups.get(key)!
    if(group.urls.length<2 && !group.urls.some(url=>url.href===pageUrl.href)) group.urls.push(pageUrl)
  }
  const results=await Promise.all([...groups.values()].map(async ({source,homepage,urls})=>{
    const domain=publisherKey(hostKey(homepage))
    // Direct and feed requests are independent; a failed feed cannot discard a valid article.
    const direct=async(pageUrl:URL):Promise<ResearchSource|null>=>{
      if(!canExtractResearchText(source)) return null
      try {
        const page=await fetchCleanArticle(pageUrl,source)
        const published=Date.parse(page.published_at)
        const fit=relevance(page.title,'',titleTerms)
        if(!inWindow(published) || fit.matched.length<2 || fit.score<0.5 || page.words<95 || page.cleaned.length<500 || nearDuplicateEvidence(page.cleaned,String(item.source_excerpt||''))) return null
        return {source_id:source.id,publisher:source.name,domain,title:page.title,url:pageUrl.href,published_at:new Date(published).toISOString(),author:page.author || undefined,evidence_type:'authorized_article_text',text:page.cleaned,matching_terms:fit.matched,capture_status:page.capture_status,paragraph_count:page.paragraph_count,captured_paragraphs:page.captured_paragraphs}
      } catch(err) {
        limitations.push(`Discovery article unavailable for ${source.name}: ${err instanceof Error ? err.message.slice(0,140) : 'request failed'}.`)
        return null
      }
    }
    const feed=async():Promise<ResearchSource[]>=>{
      const feedUrl=permittedUrl(source.feed_url)
      if(!feedUrl || !approvedFeedHost(feedUrl.href,homepage.href)) return []
      try {
        const response=await fetchApprovedFeed(feedUrl,homepage)
        if(!response.ok || !(response.headers.get('content-type') || '').toLowerCase().match(/xml|rss|atom|text\//)) throw new Error(`HTTP ${response.status} or non-feed response`)
        const stories=parseFeed(await readLimited(response,500000),homepage.href)
        const candidates:ResearchSource[]=[]
        for(const story of stories) {
          const storyUrl=permittedUrl(story.url)
          if(!storyUrl || hostKey(storyUrl)!==hostKey(homepage) || !sourceResearchUrlAllowed(storyUrl.href) || requiresArticleLicense(storyUrl.href)) continue
          const excerpt=textOf(story.excerpt,1800)
          const fit=relevance(story.title,'',titleTerms)
          if(!inWindow(Date.parse(story.published_at)) || evidenceWordCount(excerpt)<25 || fit.matched.length<2 || fit.score<0.5 || nearDuplicateEvidence(excerpt,String(item.source_excerpt||''))) continue
          candidates.push({source_id:source.id,publisher:source.name,domain,title:story.title,url:storyUrl.href,published_at:story.published_at,evidence_type:'approved_rss_excerpt',text:excerpt,matching_terms:fit.matched})
        }
        return candidates.sort((a,b)=>evidenceWordCount(b.text)-evidenceWordCount(a.text)).slice(0,2)
      } catch(err) {
        limitations.push(`Discovery RSS unavailable for ${source.name}: ${err instanceof Error ? err.message.slice(0,140) : 'request failed'}.`)
        return []
      }
    }
    const [articles,excerpts]=await Promise.all([Promise.all(urls.map(direct)),feed()])
    return [...articles.filter((article):article is ResearchSource=>article!==null),...excerpts]
  }))
  const accepted=results.flat()
  limitations.push(`Discovery evidence: ${accepted.length} publisher-owned RSS excerpt/article reference(s) retrieved across ${groups.size} registered source(s); search-provider snippets remain metadata only.`)
  return accepted
}
// Search summaries are attributed leads, not verified facts or permission to reuse full text.
async function tavilyResearch(db: ReturnType<typeof createClient<any>>, item: Row, existing: ResearchSource[], limitations: string[]): Promise<ReturnType<typeof filterDiscoveryLeads>> {
  const key = Deno.env.get('TAVILY_API_KEY')?.trim()
  if (!key) { limitations.push('Tavily search unavailable: secret not configured.'); return [] }
  try {
    const {data,error}=await db.from('newsroom_news_sources').select('id,enabled,usage_permission,source_type,source_homepage,full_text_research_allowed,rights_reference,rights_status,research_priority,rights_management_mode,rights_expires_at').eq('enabled',true).eq('usage_permission','approved').eq('source_type','rss').neq('rights_status','revoked').order('research_priority',{ascending:true}).order('id').limit(200)
    if(error) { limitations.push('Tavily search skipped: approved publisher registry lookup failed.'); return [] }
    const original=String(item.original_url || '')
    const eventTime=Date.parse(String(item.source_published_at || ''))
    const hosts=tavilySearchHosts(data || [],original,item.source_id,existing)
    const request=tavilySearchRequest(item.title,item.source_excerpt,hosts,eventTime)
    if(!request || !Number.isFinite(eventTime)) {
      limitations.push('Tavily search skipped: dated headline and alternate authorized publisher are required.')
      return []
    }
    // One basic request only; no automatic upgrades, paid extraction, or search summaries in evidence.
    const res=await fetch('https://api.tavily.com/search',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},
      body:JSON.stringify(request)
    })
    if(!res.ok){ limitations.push(`Tavily search returned HTTP ${res.status}.`); return [] }
    const dataResult=JSON.parse(await readLimited(res,500000)) as Row
    if(!Array.isArray(dataResult.results))throw new Error('Invalid search response')
    const leads=tavilyPublisherLeads(dataResult.results,hosts,String(item.title || ''),original,eventTime)
    limitations.push(`Tavily targeted discovery: ${hosts.length} authorized alternate host(s), ${dataResult.results.length} search results, ${leads.length} matching metadata leads. Search snippets are not evidence.`)
    return leads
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
  if (primary?.cleaned) parts.push('', 'PRIMARY PUBLISHER REFERENCE', `Title: ${primary.title || headline}`, `Author: ${primary.author || 'Not supplied; verify'}`, `Article words: ${primary.words}`, `Text:\n${primary.cleaned}`)
  sources.forEach((s, i) => parts.push('', `INDEPENDENT SOURCE ${i + 1}`, `Publisher: ${s.publisher}`, `Domain: ${s.domain}`, `Headline: ${s.title}`, `Author: ${s.author || 'Not supplied; verify'}`, `Published: ${s.published_at || 'Not supplied by feed; verify'}`, `URL: ${s.url}`, `Evidence type: ${s.evidence_type}`, `Matched story terms: ${s.matching_terms.join(', ')}`, `Source material:\n${s.text}`))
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
      .select('id,source_id,source_name,original_url,title,source_excerpt,source_published_at,review_status,research_status,research_evidence')
      .eq('id', payload.item_id).maybeSingle()
    if (itemError) throw itemError
    if (!item || item.review_status !== 'pending') return reply(origin, 409, { error: 'Pending queue story required' })
    // Normalize legacy queued headlines for matching; do not mutate stored identifiers or evidence.
    item.title = cleanFeedText(item.title, 500)
    const original = permittedUrl(item.original_url)
    if (!original) return reply(origin, 400, { error: 'Original story URL must be a public HTTPS URL' })

    const limitations: string[] = []
    let primary: ReturnType<typeof cleanArticle> | null = null
    // Attempt original-source extraction first, but only with explicit per-source research authorization.
    const { data: source, error: sourceError } = item.source_id
      ? await db.from('newsroom_news_sources').select('id,enabled,usage_permission,source_homepage,notes,full_text_research_allowed,rights_reference,rights_status,research_priority,rights_management_mode,rights_expires_at').eq('id', item.source_id).maybeSingle()
      : { data: null, error: null }
    if (sourceError) throw sourceError
    if (!source || !approvedResearchPublisher(source)) return reply(origin, 403, { error: 'Source must remain approved and enabled' })
    if (!sourceResearchUrlAllowed(original.href)) return reply(origin,200,{ok:true,research_ready:false,function_version:'29-attributed-blog',mode:'source_policy_hold',research_summary:{gate:'held',independent_source_count:0,evidence_word_count:0},research_pack:'',cleaned:'',words:0,sources:[],discovery_leads:[],limitations:['This source item is commentary, sponsored content or another unsupported publication type; manual review required.'],original_url:original.href,evidence_count:0})
    const approvedPrimary = Boolean(source?.enabled && source.usage_permission === 'approved' && canExtractResearchText(source))
    const homepage = permittedUrl(source?.source_homepage)
    // Read-only editor photo preview. No independent research or publication handoff.
    if (payload.photo_reference_only === true) {
      if (scheduled) return reply(origin,403,{error:'Administrator session required for photo preview'})
      if (!approvedPrimary || !homepage || hostKey(original)!==hostKey(homepage)) return reply(origin,403,{error:'Current publisher research authorization required'})
      const page=await fetchPublicHtml(original)
      if (!sameArticlePage(page.url.href,original.href)) return reply(origin,422,{error:'Publisher returned a different story'})
      const {document}=parseHTML(page.html)
      if (accessRestricted(document,page.url.href)) return reply(origin,422,{error:'Publisher restricts this article'})
      const canonical=document.querySelector('link[rel="canonical"]')?.getAttribute('href')
      const ogUrl=document.querySelector('meta[property="og:url"]')?.getAttribute('content')
      if (!(canonical||ogUrl) || (canonical&&!sameArticlePage(canonical,page.url.href)) || (ogUrl&&!sameArticlePage(ogUrl,page.url.href))) return reply(origin,422,{error:'Article identity not confirmed'})
      const title=document.querySelector('meta[property="og:title"]')?.getAttribute('content')||''
      const fit=relevance(title,'',words(String(item.title||'')))
      if (!title || (title.trim().toLowerCase()!==String(item.title||'').trim().toLowerCase() && (fit.matched.length<2||fit.score<0.5))) return reply(origin,422,{error:'Publisher headline does not match this story'})
      const images:string[]=[]
      for (const node of Array.from(document.querySelectorAll('meta[property="og:image"],meta[property="og:image:url"],meta[property="og:image:secure_url"],meta[name="twitter:image"],meta[name="twitter:image:src"]')).slice(0,12)){
        try{
          const candidate=permittedUrl(new URL(node.getAttribute('content')||'',page.url.href).href)
          if(candidate && !sameArticlePage(candidate.href,page.url.href) && !/(?:logo|icon|sprite|pixel|avatar|favicon|placeholder|badge|spacer)/i.test(candidate.pathname) && !images.includes(candidate.href)) images.push(candidate.href)
        }catch{}
      }
      return reply(origin,200,{ok:true,photo_reference_only:true,item_id:item.id,source_images:images.slice(0,4),research_ready:false,rights_note:'Publisher photo reference only; no reuse permission granted.'})
    }
    if (approvedPrimary && homepage && hostKey(original) === hostKey(homepage)) {
      try {
        primary = await fetchCleanArticle(original,source)
        const fit = relevance(primary.title,'',words(String(item.title||'')))
        const pageDate=Date.parse(primary.published_at), feedDate=Date.parse(String(item.source_published_at||''))
        const sameHeadline = primary.title.trim().toLowerCase() === String(item.title||'').trim().toLowerCase()
        if (!sameHeadline && (fit.matched.length<2 || fit.score<0.5)) throw new Error('Retrieved article headline does not match the queue story')
        if (Number.isFinite(pageDate) && Number.isFinite(feedDate) && Math.abs(pageDate-feedDate)>3*86400000) throw new Error('Retrieved article date does not match the queue story')
        if (primary.capture_status !== 'visible_body_captured') limitations.push('Primary article body capture limited: '+primary.capture_status+'.')
        if (!Number.isFinite(pageDate)) limitations.push('Publisher publication date missing; verify date against the original article.')
        if (primary.words < 95 || primary.cleaned.length < 500) {
          limitations.push('The original publisher page did not provide at least 95 clean words and 500 characters; its extracted text is retained only as a limited reference.')
          primary = null
        }
      } catch (err) {
        primary = null
        limitations.push(`Original publisher extraction unavailable: ${err instanceof Error ? err.message : 'request failed'}. Independent research fallback was attempted.`)
      }
    } else {
      limitations.push('Original publisher extraction was not attempted because the source record lacks explicit full-text research authorization, an active research-only command or a documented rights reference, or a matching homepage hostname.')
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
    if (payload.allow_paid_research === true && payload.free_only !== true && (!scheduled || Deno.env.get('PRIME_MEDIA_SCHEDULED_WEB_RESEARCH') === 'true') && !rssEvidenceReady(independent, original.toString())) {
      const targetedLeads = await tavilyResearch(db,item,independent,limitations)
      webCount = targetedLeads.length
      // Provider leads are metadata only. A dated, relevant, independently owned publisher article must pass extraction.
      discoveryLeads = [...targetedLeads, ...discoveryLeads].slice(0,12)
      independent = [...independent, ...await discoveryEvidence(db,item,targetedLeads,limitations)]
    }
    // A transient publisher outage must not erase previously accepted same-story
    // evidence. Do not retain unqualified metadata, origin text or old policy
    // packets. Final current registry/rights/syndication checks below still apply.
    if (item.research_status === 'held') {
      const prior = retainedResearchEvidence(item.research_evidence, item)
        .filter((ref: any) => {
          const fit = relevance(ref.title, '', words(String(item.title || '')))
          return fit.matched.length >= 2 && fit.score >= 0.5 &&
            !nearDuplicateEvidence(ref.text, String(item.source_excerpt || ''))
        })
        .map((ref: any) => ({...ref, matching_terms: relevance(ref.title, '', words(String(item.title || ''))).matched}))
      if (prior.length) {
        // A newly captured full article replaces a prior copy. If a request now
        // only returns its short RSS excerpt, retain the longer previously
        // captured body for revalidation rather than discarding it.
        const fresh = new Map(independent.map(ref => [ref.url,ref]))
        independent = [...independent, ...prior.filter((ref: any) => {
          const current=fresh.get(ref.url)
          return !current || (current.evidence_type!=='authorized_article_text' &&
            evidenceWordCount(ref.text)>evidenceWordCount(current.text))
        })]
        limitations.push('Previously captured same-story references were considered alongside this attempt; current permissions, matching and independence checks still apply.')
      }
    }
    const ids = [...new Set(independent.map(x => x.source_id).filter(Boolean))]
    const registry = ids.length ? await db.from('newsroom_news_sources').select('id,enabled,usage_permission,source_type,source_homepage,full_text_research_allowed,rights_reference,rights_status,rights_management_mode,rights_expires_at').in('id', ids) : { data: [], error: null }
    if (registry.error) throw registry.error
    const registryChecked = assessPublisherEvidence(rankResearchEvidence(independent, original.toString()), registry.data || [], item.source_id, publisherKey)
    // Keep the original strict text-overlap filter as well as publisher-bound checks.
    const assessed = assessPublisherEvidence(selectResearchEvidence(registryChecked.accepted, original.toString()), registry.data || [], item.source_id, publisherKey)
    independent = assessed.accepted.filter((item: any) => !primary || !isSubstantiveDuplicate(item.text, primary.cleaned)) as ResearchSource[]
    for (const rejection of [...registryChecked.rejected, ...assessed.rejected]) limitations.push(`Evidence rejected: ${rejection.reason}`)
    // Count words in the source evidence itself, not the research-pack headings or checklist.
    const primaryEvidence = primaryArticleReference(primary,{sourceId:source.id,publisher:String(item.source_name),originalUrl:original.toString(),domain:hostKey(original),retrievedAt:new Date().toISOString(),imageCandidate:permittedUrl(primary?.image_candidate)?.href || null})
    const rssEvidence = evidenceWordCount(String(item.source_excerpt || '')) >= 25 && homepage && hostKey(homepage)===hostKey(original) && Number.isFinite(Date.parse(String(item.source_published_at))) ? {source_id:source.id,publisher:String(item.source_name),url:String(item.original_url),evidence_type:'approved_rss_excerpt',text:String(item.source_excerpt),title:String(item.title),published_at:String(item.source_published_at),domain:hostKey(original)} : null
    const originReference = primaryEvidence || rssEvidence
    const blogSources = [...(originReference ? [originReference] : []), ...independent].slice(0,20)
    // Qualifying evidence is counted ONLY from independent corroborating publishers.
    // The originating publisher is a primary reference and never satisfies either gate.
    const evidenceWords = independent.reduce((sum,s)=>sum+evidenceWordCount(s.text),0)
    const totalReferenceWords = blogSources.reduce((sum,s)=>sum+evidenceWordCount(s.text),0)
    const pack = buildPack(String(item.title || ''), original.toString(), primary, independent, limitations)
    const totalWords = pack.trim().split(/\s+/).filter(Boolean).length
    const evidenceCount = blogSources.length
    const publisherDomains = [...new Set(independent.map(source => publisherKey(source.domain)))]
    const researchReady = assessed.ready === true && independent.length >= 2 && publisherDomains.length >= 2 && evidenceWords >= 300
    if(!researchReady) limitations.push('Automatic publication requires at least two independent corroborating publishers and 300 qualifying evidence words, excluding the originating publisher.')
    const sourceSummary = {
      primary_authorized: Boolean(primary),
      primary_capture_status: primary?.capture_status || 'not_captured',
      primary_article_chars: primary?.cleaned.length || 0,
      primary_article_words: primary?.words || 0,
      independent_full_articles: independent.filter(s=>s.evidence_type==='authorized_article_text').length,
      independent_source_count: independent.length,
      distinct_publisher_domains: publisherDomains.length,
      publisher_domains: publisherDomains,
      evidence_word_count: evidenceWords,
      total_reference_word_count: totalReferenceWords,
      evidence_types: [...new Set(independent.map(source => source.evidence_type))],
      policy:'attributed_blog_v1',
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
      function_version: '35-strict-corroboration-retained-evidence',
      cleaned: pack,
      research_pack: pack,
      words: totalWords,
      original_url: original.toString(),
      original_source: primary ? { title: primary.title, words: primary.words, author: primary.author, published_at: primary.published_at, image_candidate: permittedUrl(primary.image_candidate)?.href || null } : null,
      sources: blogSources,
      primary_source: primaryEvidence,
      discovery_leads: discoveryLeads,
      evidence_count: evidenceCount,
      limitations,
      rights_note: 'Research reference only. Extraction authorization does not grant republication rights, quotation rights or image reuse rights. Publish only original attributed facts supported by approved material; do not claim independent verification.',
      message: evidenceCount ? 'Research pack assembled for editorial verification. Nothing was saved or published.' : 'No approved source facts available yet.',
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Research failed'
    console.error('news-article-research:', message)
    return reply(origin, 422, { ok: false, error: message })
  }
})





