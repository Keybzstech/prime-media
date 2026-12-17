// Phase 18B: advanced duplicate candidates and related-story grouping.
// Deterministic local analysis only. No database writes, deletion, merging or approval.
// A matching group is an editorial review aid, not proof that reports are duplicates
// or that the earliest timestamp identifies the original publisher.
import { ARTICLE_CATEGORIES } from '../lib/primeCategories.mjs'

export const STORY_CATEGORIES = ARTICLE_CATEGORIES

const rules = {
  Sports: [
    'football','soccer','bayern','musiala','marathon','runners','athletics','olympics','champions league',
    'premier league','world cup','rugby','cricket','tennis','basketball','match','tournament','coach',
    'stadium','striker','goal','goals','real madrid','psg','formula one','f1','golf','swimming','boxing',
    'volleyball','cycling','transfer window','fixture','league title','nba','nfl','uefa','fifa'
  ],
  Technology: [
    'artificial intelligence','ai','nvidia','technology','tech','software','cybersecurity','cyber','robot',
    'robots','chip','chips','semiconductor','smartphone','digital','internet','data centre','cloud computing',
    'machine learning','social media platform','app launch','quantum computing','electric vehicle technology',
    'openai','chatgpt','generative ai','large language model','microsoft','google cloud','apple silicon','meta ai'
  ],
  Health: [
    'health','healthcare','hospital','hospitals','medical','medicine','disease','outbreak','vaccine',
    'vaccination','patients','doctor','doctors','malaria','hiv','cancer','health insurance','sha','clinical trial',
    'public health','mental health','epidemic','pandemic','maternal health','medical research'
  ],
  Politics: [
    'election','elections','parliament','senate','minister','president','governor','governors','political',
    'politics','ballot','legislation','diplomatic','diplomacy','cabinet','mp','mps','opposition','eacc',
    'candidates','vote','voting','prime minister','political party','constitutional court','foreign policy',
    'government policy','campaign rally','referendum','lawmakers'
  ],
  Business: [
    'economy','economic','inflation','investment','investors','bank','banking','stocks','shares','market',
    'markets','trade','business','revenue','profit','tax','taxes','currency','fuel prices','jobs','earnings',
    'central bank','interest rates','stock exchange','company results','merger','acquisition','startup funding',
    'retail sales','exports','imports','budget deficit','gross domestic product','gdp'
  ],
  Entertainment: [
    'film','films','movie','movies','cinema','music','musician','concert','festival','actor','actress',
    'celebrity','celebrities','album','singer','entertainment','theatre','theater','lifestyle','fashion',
    'influencer','influencers','red carpet','television','tv show','streaming series','reality tv','comedian',
    'comedy','afrobeats','hip hop','artist','artists','beauty','relationships','wedding','food culture',
    'travel lifestyle','fashion week','award ceremony','box office','hollywood','bollywood','nollywood',
    'k pop','kpop','netflix','disney plus','streaming platform'
  ]
}

const stop = new Set((
  'a an the and or to of in on at by for from with as is are was were be been has have had will would could ' +
  'should can after before over into about amid says said say new latest news update report reports its their ' +
  'his her it this that these those more up out how why what when who which where not no denies deny denied ' +
  'against amid during while according via says told announces announced says that than then them they we ' +
  'you your our their he she his her its been being may might must also still only just now today yesterday'
).split(/\s+/))

export function normalize(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
}

const contains = (text, phrase) => (` ${text} `).includes(` ${phrase} `)

export function classifyStory(item) {
  const title = normalize(item.title)
  const excerpt = normalize(String(item.source_excerpt || '').slice(0, 1000))
  const scored = STORY_CATEGORIES.filter(category => category !== 'News').map(category => {
    const hits = rules[category].filter(term => contains(title, term))
    const context = rules[category].filter(term => !hits.includes(term) && contains(excerpt, term))
    return {
      category,
      score: hits.reduce((n, term) => n + (term.includes(' ') ? 5 : 3), 0) + Math.min(3, context.length),
      signals: hits.length ? hits : context
    }
  })
  // Geographic scope is metadata, never a subject category.
  scored.sort((a, b) => b.score - a.score)
  const [best, second] = scored
  if (!best || best.score === 0) return { category: 'News', score: 0, confidence: 'Review', signals: [] }
  return { ...best, confidence: best.score >= 6 && best.score - second.score >= 3 ? 'Stronger signal' : 'Review' }
}

function stemToken(token) {
  if (token.length > 6 && token.endsWith('ies')) return `${token.slice(0, -3)}y`
  if (token.length > 6 && token.endsWith('ing')) return token.slice(0, -3)
  if (token.length > 5 && token.endsWith('ed')) return token.slice(0, -2)
  if (token.length > 4 && token.endsWith('es')) return token.slice(0, -2)
  if (token.length > 4 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1)
  return token
}

function tokenSet(value, limit = 120) {
  return new Set(normalize(value).split(' ').filter(token => token.length >= 3 && !stop.has(token))
    .map(stemToken).filter(Boolean).slice(0, limit))
}

function tokenMetrics(a, b) {
  const left = a instanceof Set ? a : tokenSet(a)
  const right = b instanceof Set ? b : tokenSet(b)
  if (!left.size || !right.size) return { jaccard: 0, containment: 0, common: 0 }
  let common = 0
  for (const token of left) if (right.has(token)) common++
  return {
    jaccard: common / (left.size + right.size - common),
    containment: common / Math.min(left.size, right.size),
    common
  }
}

function canonical(raw) {
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return ''
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (/^utm_/i.test(key) || /^(fbclid|gclid|mc_cid|mc_eid)$/i.test(key)) url.searchParams.delete(key)
    }
    url.searchParams.sort()
    const host = url.hostname.toLowerCase().replace(/^www\./, '')
    const path = url.pathname.replace(/\/+$/, '') || '/'
    return `${host}${path}${url.search}`
  } catch {
    return ''
  }
}

function sourceHost(item) {
  try { return new URL(item.original_url).hostname.toLowerCase().replace(/^www\./, '') }
  catch { return normalize(item.source_name) }
}

function publishedTime(item) {
  for (const candidate of [item.source_published_at, item.published_at, item.fetched_at]) {
    if (!candidate) continue
    const value = Date.parse(candidate)
    if (Number.isFinite(value)) return value
  }
  return null
}

function timeWindow(a, b) {
  const ta = publishedTime(a)
  const tb = publishedTime(b)
  if (ta === null || tb === null) return { hours: null, allowed: true, known: false }
  const hours = Math.abs(ta - tb) / 3600000
  return { hours, allowed: hours <= 96, known: true }
}

function excerptText(item) {
  return String(item.source_excerpt || item.summary || item.description || '').slice(0, 1800)
}

function numericAnchors(item) {
  const text = `${item.title || ''} ${excerptText(item)}`
  return new Set((text.match(/\b\d+(?:[.,]\d+)*(?:%|st|nd|rd|th)?\b/gi) || [])
    .map(value => value.toLowerCase().replace(/,/g, '')))
}

function entityTokens(item) {
  const text = `${String(item.title || '')}. ${excerptText(item)}`
  const matches = text.match(/\b[A-Z][\p{L}\p{N}&.'’-]{2,}\b/gu) || []
  return new Set(matches.map(normalize).filter(token => token.length >= 3 && !stop.has(token)))
}

function overlapRatio(left, right) {
  if (!left.size || !right.size) return 0
  let common = 0
  for (const value of left) if (right.has(value)) common++
  return common / Math.min(left.size, right.size)
}

function rounded(value) {
  return Math.round(value * 100)
}

export function compareStories(a, b) {
  const urlA = canonical(a.original_url)
  const urlB = canonical(b.original_url)
  if (urlA && urlA === urlB) {
    return {
      kind: 'Same source URL', score: 1, confidence: 'High',
      reasons: ['The canonical source URLs match.'], titleSimilarity: 1, excerptSimilarity: 1
    }
  }

  const titleA = normalize(a.title)
  const titleB = normalize(b.title)
  if (!titleA || !titleB) return null

  const titleMetrics = tokenMetrics(titleA, titleB)
  if (titleMetrics.common < 3) return null

  const timing = timeWindow(a, b)
  if (!timing.allowed) return null

  const excerptMetrics = tokenMetrics(excerptText(a), excerptText(b))
  const entities = overlapRatio(entityTokens(a), entityTokens(b))
  const anchors = overlapRatio(numericAnchors(a), numericAnchors(b))

  // Headline similarity carries the most weight. Excerpt, entity and numeric
  // overlap add context but cannot independently establish that stories are duplicates.
  const availableWeights = [
    [0.62, titleMetrics.jaccard, true],
    [0.23, excerptMetrics.jaccard, Boolean(excerptText(a).trim() && excerptText(b).trim())],
    [0.10, entities, entityTokens(a).size > 0 && entityTokens(b).size > 0],
    [0.05, anchors, numericAnchors(a).size > 0 && numericAnchors(b).size > 0]
  ].filter(([, , available]) => available)
  const weightTotal = availableWeights.reduce((sum, [weight]) => sum + weight, 0) || 1
  const composite = availableWeights.reduce((sum, [weight, score]) => sum + weight * score, 0) / weightTotal

  const exactHeadline = titleA === titleB
  const duplicate =
    exactHeadline ||
    (titleMetrics.jaccard >= 0.76 && titleMetrics.containment >= 0.82 && titleMetrics.common >= 4) ||
    (titleMetrics.jaccard >= 0.58 && titleMetrics.containment >= 0.70 &&
      excerptMetrics.jaccard >= 0.16 && (entities >= 0.20 || anchors >= 0.25))

  if (duplicate) {
    // When dates are unavailable, only a very close title match is retained.
    if (!timing.known && !exactHeadline && titleMetrics.jaccard < 0.88) return null
    const reasons = [
      `Headline token overlap: ${rounded(titleMetrics.jaccard)}%.`,
      ...(excerptMetrics.jaccard ? [`Excerpt overlap: ${rounded(excerptMetrics.jaccard)}%.`] : []),
      ...(entities ? [`Shared named-term signal: ${rounded(entities)}%.`] : []),
      ...(anchors ? [`Shared numeric anchors: ${rounded(anchors)}%.`] : []),
      ...(timing.known ? [`Source timestamps are ${timing.hours.toFixed(1)} hours apart.`] : ['A comparable publication timestamp is unavailable.'])
    ]
    return {
      kind: exactHeadline ? 'Matching headline' : 'Possible duplicate',
      score: Number(composite.toFixed(3)),
      confidence: exactHeadline || titleMetrics.jaccard >= 0.88 ? 'High candidate' : 'Review',
      reasons, titleSimilarity: Number(titleMetrics.jaccard.toFixed(3)),
      excerptSimilarity: Number(excerptMetrics.jaccard.toFixed(3))
    }
  }

  const related =
    (titleMetrics.jaccard >= 0.28 && titleMetrics.common >= 3 &&
      (excerptMetrics.jaccard >= 0.10 || entities >= 0.25)) ||
    (titleMetrics.jaccard >= 0.40 && titleMetrics.common >= 4 && timing.known && timing.hours <= 48)

  if (!related) return null
  return {
    kind: 'Related coverage',
    score: Number(composite.toFixed(3)),
    confidence: 'Review',
    reasons: [
      `Headline token overlap: ${rounded(titleMetrics.jaccard)}%.`,
      ...(excerptMetrics.jaccard ? [`Excerpt overlap: ${rounded(excerptMetrics.jaccard)}%.`] : []),
      ...(entities ? [`Shared named-term signal: ${rounded(entities)}%.`] : []),
      ...(timing.known ? [`Source timestamps are ${timing.hours.toFixed(1)} hours apart.`] : ['Publication chronology is incomplete.'])
    ],
    titleSimilarity: Number(titleMetrics.jaccard.toFixed(3)),
    excerptSimilarity: Number(excerptMetrics.jaccard.toFixed(3))
  }
}

function pairKey(a, b) {
  return [String(a), String(b)].sort().join('::')
}

export function analyzeStories(items, now = Date.now()) {
  const map = new Map(items.map(item => [item.id, {
    ...classifyStory(item),
    related: [],
    group: null,
    sourceCount: 1,
    priority: 0,
    priorityLabel: 'Routine',
    reason: ''
  }]))
  const sourceSets = new Map(items.map(item => [item.id, new Set([sourceHost(item)].filter(Boolean))]))
  const parent = new Map(items.map(item => [String(item.id), String(item.id)]))
  const find = id => {
    const key = String(id)
    const root = parent.get(key)
    if (!root) return key
    if (root === key) return key
    const resolved = find(root)
    parent.set(key, resolved)
    return resolved
  }
  const union = (a, b) => {
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) parent.set(rootB, rootA)
  }
  const pairMatches = []

  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]
      const b = items[j]
      const match = compareStories(a, b)
      if (!match) continue
      const relatedRecord = item => ({
        id: item.id,
        title: String(item.title || ''),
        sourceName: String(item.source_name || ''),
        originalUrl: String(item.original_url || ''),
        sourcePublishedAt: item.source_published_at || item.published_at || item.fetched_at || null
      })
      const left = relatedRecord(a)
      const right = relatedRecord(b)
      map.get(a.id).related.push({ ...right, ...match })
      map.get(b.id).related.push({ ...left, ...match })
      if (sourceHost(b)) sourceSets.get(a.id).add(sourceHost(b))
      if (sourceHost(a)) sourceSets.get(b.id).add(sourceHost(a))
      union(a.id, b.id)
      pairMatches.push({ a, b, match })
    }
  }

  const groupedItems = new Map()
  for (const item of items) {
    const root = find(item.id)
    if (!groupedItems.has(root)) groupedItems.set(root, [])
    groupedItems.get(root).push(item)
  }

  for (const members of groupedItems.values()) {
    if (members.length < 2) continue
    const memberIds = members.map(item => String(item.id)).sort()
    const groupId = `match-${memberIds.join('-')}`
    const dated = members.map(item => ({ item, time: publishedTime(item) }))
      .filter(entry => entry.time !== null).sort((a, b) => a.time - b.time)
    const earliest = dated.length ? dated[0] : null
    const duplicatePairs = pairMatches.filter(({ a, b, match }) =>
      members.includes(a) && members.includes(b) && match.kind !== 'Related coverage').length
    const group = {
      id: groupId,
      size: members.length,
      duplicatePairCount: duplicatePairs,
      memberIds,
      chronology: earliest
        ? `Earliest dated item in this group: ${String(earliest.item.title || '').slice(0, 180)}. This is not proof of the original report.`
        : 'Publication timestamps are unavailable; source chronology needs manual review.',
      members: members.map(item => ({
        id: item.id,
        title: String(item.title || ''),
        sourceName: String(item.source_name || ''),
        originalUrl: String(item.original_url || ''),
        sourcePublishedAt: item.source_published_at || item.published_at || item.fetched_at || null,
        isEarliestDated: Boolean(earliest && earliest.item.id === item.id)
      }))
    }
    for (const item of members) map.get(item.id).group = group
  }

  for (const item of items) {
    const meta = map.get(item.id)
    const timestamp = publishedTime(item)
    const hours = timestamp === null ? Infinity : (now - timestamp) / 3600000
    const recency = hours >= -1 && hours <= 6 ? 40 : hours >= -1 && hours <= 24 ? 30 : hours >= -1 && hours <= 72 ? 15 : 0
    const count = sourceSets.get(item.id).size
    meta.sourceCount = count
    const coverage = Math.min(30, Math.max(0, count - 1) * 15)
    meta.priority = recency + coverage
    meta.priorityLabel = meta.priority >= 55 ? 'High' : meta.priority >= 30 ? 'Elevated' : 'Routine'
    meta.reason = `${recency ? 'Recent source timestamp' : 'Older, missing or future timestamp'}; ${count} matching or related source host(s). Coverage is not corroboration.`
    meta.related.sort((a, b) => b.score - a.score)
  }
  return map
}

export function suggestedCategory(meta) {
  return STORY_CATEGORIES.includes(meta?.category) ? meta.category : 'News'
}
