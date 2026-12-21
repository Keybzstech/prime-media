import { cleanFeedText } from './feedText.mjs'
import { canExtractResearchText } from './researchEligibility.mjs'
// Deterministic policy for scheduled editorial preparation.
// This controls draft preparation only; it never grants approval or publication.
export function isEligibleForAutomatedPreparation(settings) {
  return Boolean(
    settings &&
    settings.editorial_auto_enabled === true &&
    ['automatic', 'manual'].includes(settings.publishing_mode)
  )
}

// Both newsroom modes can use AI to prepare private editorial work.
// The publishing mode determines who authorises publication, never whether
// generated text is considered verified.
export function chooseAutomatedDraftAction(mode, item) {
  // Automatic stories must first pass independent research; private one-source drafts
  // are an explicitly manual-mode convenience, never an automatic publishing lane.
  if (mode !== 'manual') return null

  const approvedFullText = item?.full_text_permission === 'approved'
  const fullText = typeof item?.source_full_text === 'string' ? item.source_full_text.trim() : ''
  // RSS-only items must enter research first. Never create a summary-only
  // briefing that can be mistaken for a complete article.
  return approvedFullText && fullText.length >= 600
    ? 'generate_article_draft'
    : null
}

// A paid search is never implicitly enabled by the scheduled worker.
export function scheduledResearchPayload(itemId, paidEnabled) {
  return { item_id: itemId, allow_paid_research: paidEnabled === true, free_only: paidEnabled !== true }
}

// Keep a fresh-news lane and an old-backlog lane; do not process the same ID twice.
// Paid-enabled runs retain the existing maximum of one candidate.
export function selectResearchBatch(newest, oldest, paidEnabled) {
  const limit = paidEnabled === true ? 1 : 2
  const picked = []
  const seen = new Set(), urls = new Set()
  for (const candidate of [...newest, ...oldest]) {
    if (!candidate?.id || seen.has(candidate.id)) continue
    const url = String(candidate.original_url || "").trim()
    if (url && urls.has(url)) continue
    seen.add(candidate.id)
    if (url) urls.add(url)
    picked.push(candidate)
    if (picked.length === limit) break
  }
  return picked
}


// One paid request maximum, with a second distinct RSS/free-only job.
// Preserve the existing two-task concurrency budget and URL deduplication.
export function planResearchLanes(ranked, backlog, paidEnabled) {
  const candidates = selectResearchBatch(ranked, backlog, false)
  return candidates.map((candidate,index)=>({candidate,paid:paidEnabled===true && index===0}))
}

// Scheduling hints, never evidence or publication authorization. Restrict
// previews to metadata from the currently approved source registry.
const RESEARCH_STOP = new Set('the a an and for from with into over after before says said about news this that these those has have had will was were are is be been of in on at to as by it its his her their our your amid latest today kenya kenyans'.split(' '))
function previewWords(value) {
  return new Set((cleanFeedText(value, 10000).normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(x => !RESEARCH_STOP.has(x)))
}
function previewHost(value) {
  try {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return ''
    return u.hostname.toLowerCase().replace(/^www\./, '')
  } catch { return '' }
}
function publisherDomain(host) {
  const labels = host.split('.')
  const multi = new Set(['co.ke','or.ke','go.ke','co.uk','org.uk','gov.uk','com.au','co.za','co.ug','co.tz','com.ng','co.in','com.gh','org.au','co.nz'])
  const root=labels.slice(multi.has(labels.slice(-2).join('.')) ? -3 : -2).join('.')
  if(['rfi.fr','france24.com','francemediasmonde.com'].includes(root))return 'francemediasmonde.com'
  if(['bbc.co.uk','bbc.com','bbci.co.uk'].includes(root))return 'bbc.com'
  return root
}
export function authorizedResearchSource(source, now = Date.now()) {
  return canExtractResearchText(source, now)
}
function previewPublisher(source, url) {
  if (!source?.id || source.enabled !== true || source.usage_permission !== 'approved' || source.rights_status === 'revoked') return ''
  const host = previewHost(url)
  return host && host === previewHost(source.source_homepage) ? publisherDomain(host) : ''
}
export function rankResearchQueueCandidates(candidates, history, sources, options = {}) {
  const registry = new Map((sources || []).map(source => [source.id, source]))
  const previews = (history || []).map(row => {
    const source = registry.get(row.source_id)
    const domain = previewPublisher(source, row.original_url)
    const time = Date.parse(row.source_published_at || '')
    const excerpt = String(row.source_excerpt || '').replace(/<[^>]*>/g, ' ').trim()
    const titleTerms = previewWords(row.title)
    const words = excerpt ? excerpt.split(/\s+/).length : 0
    return { row, domain, time, words, titleTerms, authorized: authorizedResearchSource(source) }
  }).filter(x => x.domain && Number.isFinite(x.time))
  const seen = new Set()
  return (candidates || []).filter(item => item?.id && !seen.has(item.id) && seen.add(item.id)).map((item, index) => {
    const source = registry.get(item.source_id)
    const domain = previewPublisher(source, item.original_url)
    const time = Date.parse(item.source_published_at || '')
    const terms = previewWords(item.title)
    const matches = new Map()
    if (domain && Number.isFinite(time) && terms.size >= 3) {
      for (const entry of previews) {
        if (entry.row.id === item.id || entry.domain === domain || Math.abs(entry.time-time)>3*86400000 ||
            (!entry.authorized && entry.words<25)) continue
        let overlap = 0
        for (const term of terms) if (entry.titleTerms.has(term)) overlap++
        if (overlap<2 || overlap/terms.size<0.5) continue
        const previous=matches.get(entry.domain);
        const candidate={authorized:entry.authorized,words:entry.words,weight:entry.authorized?2:1};
        if(!previous || candidate.weight>previous.weight || (candidate.weight===previous.weight && candidate.words>previous.words)) matches.set(entry.domain,candidate)
      }
    }
    // Distinct plausible publishers outrank sole-source prospects. A primary
    // extraction authorization is only a tie-break; it adds no evidence.
    const values=[...matches.values()];
    const weight=values.reduce((sum,row)=>sum+row.weight,0);
    const evidenceWords=values.reduce((sum,row)=>sum+row.words,0);
    const possibleReady=matches.size>=2 && (values.some(row=>row.authorized) || evidenceWords>=300);
    // Persisted summary values are ranking hints ONLY; never evidence authorization.
    // Include a previously corroborated story when fresh metadata has not yet caught up.
    const prior = item.research_summary || item.research_evidence?.research_summary || {}
    const priorDomains = Math.min(3, Math.max(0, Number(prior.independent_source_count) || 0))
    const priorWords = Math.min(300, Math.max(0, Number(prior.evidence_word_count) || 0))
    const oldDomains = new Set(Array.isArray(prior.publisher_domains) ? prior.publisher_domains.map(String) : [])
    const newMatches = [...matches].filter(([domain])=>!oldDomains.has(domain)).map(([,value])=>value)
    // Prior source counts are only a ranking signal. Advance the closest
    // prospective two-publisher report when a new distinct lead is present.
    const progress = priorDomains>=1 && priorWords>=300 && oldDomains.size>=1 && newMatches.length>0
    return { item,index,domains:matches.size,weight,evidenceWords,possibleReady:possibleReady||progress,progress,priorDomains,priorWords,authorized:authorizedResearchSource(source) }
  }).sort((a,b)=>(options.automatic ? Number(b.possibleReady)-Number(a.possibleReady) || Number(b.progress)-Number(a.progress) : 0) ||
    (options.automatic ? Math.max(Math.min(b.domains,3),b.priorDomains)-Math.max(Math.min(a.domains,3),a.priorDomains) : Math.min(b.domains,3)-Math.min(a.domains,3)) ||
    Math.min(b.weight,6)-Math.min(a.weight,6) ||
    (options.automatic ? Math.max(Math.min(b.evidenceWords,300),b.priorWords)-Math.max(Math.min(a.evidenceWords,300),a.priorWords) : 0) ||
    Number(b.authorized)-Number(a.authorized) || a.index-b.index).map(x=>x.item)
}
// Old, uncorroborated reports remain visible, but no longer crowd out new
// stories by repeatedly retrying each day. No permanent hold or deletion.
export function researchHoldRetryMinutes(item, now = Date.now()) {
  const event = Date.parse(item?.source_published_at || item?.fetched_at || '')
  if (!Number.isFinite(event) || now-event < 7*86400000) return 60
  return now-event >= 21*86400000 ? 10080 : 4320
}

// Two candidate lanes should normally explore different stories, not repeat
// one event with near-identical headlines. This is transient scheduling only:
// no queue record is rejected or deleted, and missing dates fall back to FIFO.
export function planRoutineResearchLanes(ranked, paidEnabled) {
 const pool=selectResearchBatch(ranked,[],false);
 if(pool.length<2)return pool.map((candidate,index)=>({candidate,paid:paidEnabled===true&&index===0}));
 const first=pool[0], terms=previewWords(first.title);
 const firstTime=Date.parse(first.source_published_at || '');
 const sameEvent=other=>{
   const otherTerms=previewWords(other.title), date=Date.parse(other.source_published_at || '');
   if(!Number.isFinite(date)||!Number.isFinite(firstTime)||Math.abs(date-firstTime)>3*86400000||Math.min(terms.size,otherTerms.size)<4)return false;
   const overlap=[...terms].filter(term=>otherTerms.has(term)).length;
   return overlap>=4 && overlap/Math.min(terms.size,otherTerms.size)>=0.75;
 };
 const second=ranked.find(candidate=>candidate?.id && candidate.id!==first.id &&
   (!first.original_url || first.original_url!==candidate.original_url) && !sameEvent(candidate)) || pool[1];
 return [{candidate:first,paid:paidEnabled===true},{candidate:second,paid:false}];
}
