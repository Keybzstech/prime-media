import { groundedPersonNames, newsPhotoQueries } from './photoQueryPlan.mjs'
export const MIN_RELEVANCE_SCORE = 2

const stop = new Set(`the a an of in on to for and or as at by from with is are was were after before over new latest news says said has have had who what when where why how its their his her this that these those about into amid during against from report reports according alleged accused former official officials president governor minister say live update updates today yesterday announced announces hopes calls bid appeal visit visits visiting workers state go-slow looks set survive risks mount but however expected remain position company's company companies following moving align following will would could should been being it its they them their he she we our you your`.toLowerCase().split(/\s+/))

function decodeEntities(value) {
  return String(value || '')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}

function words(value) {
  return decodeEntities(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[’‘]/g, "'")
    .match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu)
    ?.map(term => term.replace(/^'+|'+$/g, '')) || []
}

function plain(value) {
  return decodeEntities(String(value || '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500)
}

function safe(value, host) {
  const url = publicHttps(value)
  if (!url) return ''
  try {
    const parsed = new URL(url)
    return parsed.hostname === host && !parsed.port ? parsed.href : ''
  } catch {
    return ''
  }
}

function normalizeToken(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/'s$/u, '')
    .replace(/'$/u, '')
}

function expandedTokens(value) {
  return words(value).flatMap(term => term.split(/[-‐‑‒–—]/u))
    .map(normalizeToken)
    .filter(Boolean)
}

function tokenSet(value) {
  return new Set(expandedTokens(value)
    .filter(term => term.length > 2 && !stop.has(term) && !/^\d{5,}$/.test(term)))
}

function slugTerms(articleOrUrl = {}) {
  const article = typeof articleOrUrl === 'string'
    ? { original_url: articleOrUrl }
    : (articleOrUrl || {})
  const explicit = String(article.slug || '').trim()
  if (explicit) {
    return words(explicit.replace(/[-_]+/g, ' '))
      .filter(term => term.length > 2 && !/^\d{5,}$/.test(term) && !stop.has(normalizeToken(term)))
  }
  try {
    const url = new URL(String(article.original_url || article.originalUrl || ''))
    const last = url.pathname.split('/').filter(Boolean).pop() || ''
    return words(decodeURIComponent(last.replace(/[-_]+/g, ' ')))
      .filter(term => term.length > 2 && !/^\d{5,}$/.test(term) && !stop.has(normalizeToken(term)))
  } catch {
    return []
  }
}

function isAcronym(word) {
  return word.length > 1 && word === word.toLocaleUpperCase() && /[A-Z]/.test(word)
}


// Retained for the existing automated photo-lead workflow. Historical recovery
// uses the richer shared historicalImageQueries() builder below.
export function imageQuery(title, originalUrl = '', context = '') {
  const titleWords = words(title)
  const contextWords = words(context).filter(term => term.length > 2 && !stop.has(normalizeToken(term)))
  const meaningful = titleWords
    .map((term, index) => ({ term, index }))
    .filter(({ term }) =>
      (term.length > 2 || (term.length > 1 && term === term.toUpperCase() && /[A-Z]/.test(term))) &&
      !/^\d{5,}$/.test(term) &&
      !stop.has(normalizeToken(term))
    )
  const seen = new Set()
  const unique = meaningful.filter(({ term }) => {
    const key = normalizeToken(term)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const slug = slugTerms(originalUrl).filter(term => {
    const key = normalizeToken(term)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const firstMeaningful = unique[0]
  const secondMeaningful = unique[1]
  const leadingNamePair = firstMeaningful && secondMeaningful &&
    firstMeaningful.index === 0 && secondMeaningful.index === 1 &&
    /^\p{Lu}/u.test(firstMeaningful.term) && /^\p{Lu}/u.test(secondMeaningful.term)
  const strongEntries = unique.filter(({ term, index }) =>
    (term.length > 1 && term === term.toUpperCase() && /[A-Z]/.test(term)) ||
    /\d/.test(term) ||
    (index > 0 && /^\p{Lu}/u.test(term)) ||
    (leadingNamePair && index === 0)
  )
  const strong = strongEntries.map(entry => entry.term)
  const contextUnique = contextWords.filter(term => {
    const key = normalizeToken(term)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const ordered = [
    ...strong,
    ...unique.map(entry => entry.term).filter(term => !strong.includes(term)),
    ...slug,
    ...contextUnique
  ]
  return ordered.slice(0, 14).join(' ').slice(0, 180)
}

function queryVariants(title, originalUrl, context = '') {
  const primary = imageQuery(title, originalUrl, context)
  const titleWords = words(title).map((term, index) => ({ term, index }))
    .filter(({ term }) =>
      (term.length > 2 || (term.length > 1 && term === term.toUpperCase() && /[A-Z]/.test(term))) &&
      !stop.has(normalizeToken(term))
    )
  const seen = new Set()
  const strong = titleWords.filter(({ term, index }) => {
    const key = normalizeToken(term)
    if (seen.has(key)) return false
    seen.add(key)
    return (term.length > 1 && term === term.toUpperCase() && /[A-Z]/.test(term)) ||
      /\d/.test(term) || (index > 0 && /^\p{Lu}/u.test(term))
  }).map(({ term }) => term)
  const contextTerms = words(context)
    .filter(term => term.length > 2 && !stop.has(normalizeToken(term)))
    .slice(0, 4)
  const fallback = [
    ...(strong.length >= 2 ? strong : titleWords.slice(0, 5).map(({ term }) => term)),
    ...contextTerms
  ].slice(0, 9).join(' ').slice(0, 180)
  return [...new Set([primary, fallback].filter(query => query.length >= 3))]
}

const genericHeadline = new Set([
  ...stop, 'police', 'court', 'congress', 'president', 'governor', 'minister', 'official',
  'officials', 'getaway', 'bookings', 'scam', 'caution', 'kenyans', 'questions', 'question', 'another', 'analysis', 'explained', 'explainer', 'inside', 'behind', 'live', 'us', 'uk', 'uae', 'eu', 'un',
  'holidaymakers', 'lose', 'thousands', 'announces', 'announced', 'urges',
  'warns', 'warning', 'calls', 'faces', 'face', 'wins', 'winner', 'prize',
  'startup', 'year', 'clash', 'ahead', 'reveals', 'launches', 'introduces',
  'sets', 'plans', 'backs', 'pips', 'appoints', 'names', 'named', 'breaking',
  'basketball', 'league', 'quest', 'place', 'team', 'players', 'player',
  'match', 'matches', 'man', 'woman', 'people', 'family', 'dies', 'die',
  'killed', 'injured', 'found', 'raises', 'alarm', 'plan', 'report', 'reports',
  'update', 'updates', 'murder', 'verdict', 'grade', 'nine', 'placement',
  'format', 'changes', 'school', 'education', 'students', 'student', 'exam',
  'exams', 'results', 'arena', 'road', 'ring', 'roast', 'food', 'selfie',
  'construction', 'workers', 'hospital', 'launch', 'development', 'commuters',
  'route', 'routes', 'transport', 'increases', 'flights', 'festive', 'season',
  'trial', 'hearing', 'ruling', 'case', 'budget', 'policy', 'proposal', 'bill',
  'law', 'election', 'elections', 'campaign', 'crash', 'accident', 'fire',
  'flood', 'drought', 'weather', 'storm', 'football', 'soccer', 'archive',
  'image', 'photograph', 'photo', 'file', 'story', 'headline', 'redundant',
  'demeans', 'rule', 'learners', 'senior', 'schools', 'overhaul'
])

function headlineEntityGroups(value) {
  const list = words(value)
  const groups = []
  let current = []
  const flush = () => {
    if (current.length) groups.push(current)
    current = []
  }

  for (const word of list) {
    const key = normalizeToken(word)
    const acronym = isAcronym(word)
    const majorLeagueContinuation =
      (key === 'league' && current.join(' ') === 'major') ||
      (key === 'soccer' && current.join(' ') === 'major league')
    const proper = /^\p{Lu}/u.test(word) &&
      (!genericHeadline.has(key) || majorLeagueContinuation)

    if (acronym) {
      flush()
      if (key.length > 2 && !genericHeadline.has(key)) groups.push([key])
      continue
    }

    if (proper) {
      // Split possessive constructions such as "Nvidia's Huang" into two
      // independently matchable subjects, while keeping "Hong Kong" together.
      if (/['’]s$/iu.test(word)) {
        if (current.length) {
          current.push(key)
          flush()
        } else if (key.length > 2 && !genericHeadline.has(key)) {
          groups.push([key])
        }
      } else {
        current.push(key)
      }
    } else {
      flush()
    }
  }
  flush()

  const seen = new Set()
  return groups.filter(group => {
    const phrase = group.join(' ')
    const knownOrganisation = phrase === 'major league soccer'
    if (!phrase || seen.has(phrase) ||
      (!knownOrganisation && group.some(term => term.length <= 2 || genericHeadline.has(term)))) return false
    seen.add(phrase)
    return true
  })
}

function containsPhrase(text, phrase) {
  const haystack = expandedTokens(text)
  const phraseTokens = Array.isArray(phrase) ? phrase : expandedTokens(phrase)
  if (!phraseTokens.length || phraseTokens.length > haystack.length) return false
  for (let index = 0; index <= haystack.length - phraseTokens.length; index += 1) {
    if (phraseTokens.every((term, offset) => haystack[index + offset] === term)) return true
  }
  return false
}

const queryStop = new Set([
  ...stop, 'announces', 'announced', 'announcement', 'looks', 'set', 'survive',
  'risks', 'mount', 'moving', 'align', 'following', 'company', 'companies',
  'expected', 'remain', 'position', 'however', 'despite', 'coming', 'month', 'about',
  'million', 'according', 'ruled', 'lowers', 'lowering', 'acted', 'unlawfully', 'setting', 'without',
  'reducing', 'them', 'that', 'which', 'while', 'after', 'before', 'finds',
  'found', 'guilty', 'murdering', 'ex', 'husband', 'in-laws', 'story',
  'headline', 'redundant', 'demeans', 'rule', 'law', 'format', 'overhaul',
  'change', 'announces', 'season', 'raises', 'alarm', 'shocks'
])

function uniqueTerms(values, limit = 14) {
  const seen = new Set()
  const result = []
  for (const value of values) {
    const token = normalizeToken(value)
    if (!token || token.length < 2 || /^\d+pc$/i.test(token) || queryStop.has(token) || seen.has(token)) continue
    seen.add(token)
    result.push(token)
    if (result.length >= limit) break
  }
  return result
}

/**
 * Build concise, article-specific searches shared by the browser recovery
 * tool and the scheduled Edge Function. Named subjects are retained; generic
 * headline verbs and unrelated sentence fragments are deprioritised.
 */
export function historicalImageQueries(article = {}) {
  const title = String(article.title || '').trim()
  const slug = slugTerms(article).join(' ')
  const context = [
    article.summary, article.excerpt, article.sourceExcerpt, article.source_excerpt,
    article.category, article.location, article.tags,
    article.sourceName, article.source_name, slug,
    // The body is optional: the recovery claim RPC may not return it.
    String(article.body || '').slice(0, 1800)
  ].flatMap(value => Array.isArray(value) ? value : [value])
    .filter(Boolean).join(' ')

  if (!title) return []

  const titleGroups = headlineEntityGroups(title)
  const contextGroups = headlineEntityGroups(context)
  const titleEntityTokens = new Set(titleGroups.flat())
  const relevantContextGroups = titleEntityTokens.size
    ? contextGroups.filter(group => group.some(term => titleEntityTokens.has(term)))
    : contextGroups.slice(0, 2)

  const entityTerms = [
    ...titleGroups.flat(),
    ...relevantContextGroups.flat()
  ]

  const acronyms = words(context)
    .filter(isAcronym)
    .filter(word => !genericHeadline.has(normalizeToken(word)))
    .slice(0, 3)

  const titleTerms = words(title)
    .map(normalizeToken)
    .filter(term => term.length > 2 && !queryStop.has(term))

  const contextTerms = words(context)
    .map(normalizeToken)
    .filter(term => term.length > 2 && !queryStop.has(term) &&
      !/^\d{4}$/.test(term) &&
      !titleTerms.includes(term) && !titleEntityTokens.has(term))

  // Preserve the headline as a contiguous search phrase.
  // Explicit article-slug terms preserve locations and other story-specific subjects.
  const slugWords = slugTerms(article).map(normalizeToken)
  const clinicalText = `${title} ${context}`.toLowerCase()
  const clinicalVisualTerms = /\b(fetus|foetus|fetal|foetal|prenatal|antenatal|gestation|embryo|ultrasound|womb|prenatal care|antenatal care|pregnancy development)\b/.test(clinicalText)
    ? ['fetus', 'fetal development', 'prenatal ultrasound', 'medical illustration']
    : []

  const primary = uniqueTerms([
    ...titleTerms,
    ...slugWords,
    ...clinicalVisualTerms,
    ...entityTerms,
    ...acronyms,
    ...contextTerms
  ], 12).join(' ')

  // A true fallback must change the search composition, not merely repeat
  // the primary query with terms that are already present in the headline.
  // Keep named subjects first, then use concise context and remaining topic terms.
  const secondary = uniqueTerms([
    ...entityTerms,
    ...clinicalVisualTerms,
    ...acronyms,
    ...contextTerms.slice(0, 5),
    ...titleTerms.filter(term => !titleEntityTokens.has(term)).slice(0, 4),
    ...slugWords
  ], 12).join(' ')

  // Third fallback searches only named entities and explicit visual-topic terms.
  // This avoids repeating a long headline that image catalogues cannot match.
  const entityOnly = uniqueTerms([
    ...entityTerms,
    ...clinicalVisualTerms,
    ...acronyms
  ], 8).join(' ')
  return [...new Set([primary, secondary, entityOnly].filter(query => query.length >= 3))].slice(0, 3)
}

const locationContextNouns = new Set([
  'commuters', 'residents', 'motorists', 'drivers', 'farmers', 'traders',
  'workers', 'students', 'businesses', 'roads', 'traffic', 'transport',
  'city', 'county', 'town', 'region', 'province', 'district', 'area',
  'airport', 'port', 'highway', 'river', 'coast', 'valley', 'border',
  'public', 'infrastructure', 'weather', 'flooding', 'drought'
])
const locationPrepositions = new Set([
  'in', 'at', 'from', 'to', 'near', 'around', 'across', 'within',
  'outside', 'through', 'into', 'along', 'between', 'inside'
])

function isLocationEntityGroup(group, title, context, article) {
  const phrase = group.join(' ')
  if (!phrase) return false

  const explicitLocation = [article?.location, article?.city, article?.county, article?.region]
    .flatMap(value => Array.isArray(value) ? value : [value])
    .filter(Boolean)
    .some(value => containsPhrase(String(value), phrase))
  if (explicitLocation) return true

  const titleTokens = expandedTokens(title)
  const phraseTokens = expandedTokens(phrase)
  const contextTokens = expandedTokens(context)
  const hasLocationSyntax = tokens => {
    for (let index = 0; index <= tokens.length - phraseTokens.length; index += 1) {
      if (!phraseTokens.every((term, offset) => tokens[index + offset] === term)) continue
      const previous = tokens[index - 1] || ''
      const following = tokens.slice(index + phraseTokens.length, index + phraseTokens.length + 3)
      if (locationPrepositions.has(previous) || following.some(term => locationContextNouns.has(term))) {
        return true
      }
    }
    return false
  }

  return hasLocationSyntax(titleTokens) || hasLocationSyntax(contextTokens)
}

/**
 * Strict article-to-photo relevance gate. Search query overlap alone is not
 * enough. A direct match to multiple separately named subjects is sufficient
 * for editorial review; geographical matches cannot count as a second subject.
 */
export function scorePhotoRelevance(article, candidateTitle, candidateDescription = '') {
  const title = typeof article === 'string' ? article : String(article?.title || '')
  const context = typeof article === 'string' ? '' : [
    article?.summary, article?.excerpt, article?.sourceExcerpt, article?.source_excerpt,
    article?.category, article?.location, article?.tags, article?.body, article?.source_full_text, article?.research_context
  ].flatMap(value => Array.isArray(value) ? value : [value]).filter(Boolean).join(' ')

  const headline = tokenSet(title)
  const contextual = tokenSet(context)
  const candidateTitleTokens = tokenSet(candidateTitle)
  const candidateDescriptionTokens = tokenSet(candidateDescription)
  const candidateAll = new Set([...candidateTitleTokens, ...candidateDescriptionTokens])
  const headlineMatches = [...headline].filter(token => candidateAll.has(token))
  const titleMatches = [...headline].filter(token => candidateTitleTokens.has(token))
  const entityGroups = headlineEntityGroups(title)
  const locationGroups = entityGroups.filter(group => isLocationEntityGroup(group, title, context, article))
  const subjectGroups = entityGroups.filter(group => !locationGroups.includes(group))
  const entityTokens = new Set(entityGroups.flat())
  const topicHeadline = [...headline].filter(token => !entityTokens.has(token))
  const topicMatches = topicHeadline.filter(token => candidateAll.has(token))
  const titleTopicMatches = topicHeadline.filter(token => candidateTitleTokens.has(token))
  const contextMatches = [...contextual].filter(token =>
    !entityTokens.has(token) && candidateAll.has(token)
  )
  const clinicalText = `${title} ${context}`.toLowerCase()
  const requestedClinicalVisual = /\b(fetus|foetus|fetal|foetal|prenatal|antenatal|gestation|embryo|ultrasound|womb|prenatal care|antenatal care|pregnancy development)\b/.test(clinicalText)
  const candidateClinicalVisual = /\b(fetus|foetus|fetal|foetal|embryo|ultrasound|prenatal|womb|gestation)\b/i.test(`${candidateTitle} ${candidateDescription}`)

  const subjectMatchesInTitle = subjectGroups.filter(group =>
    containsPhrase(candidateTitle, group.join(' '))
  ).length
  const subjectMatchesAnywhere = subjectGroups.filter(group =>
    containsPhrase(candidateTitle, group.join(' ')) ||
    containsPhrase(candidateDescription, group.join(' '))
  ).length

  if (!headline.size) return 0

  let relevant = false
  if (subjectGroups.length >= 2) {
    // e.g. "Nvidia's Huang": both separately named non-geographical
    // subjects must appear in the candidate title for a direct portrait match.
    relevant = subjectMatchesInTitle >= 2 ||
      (subjectMatchesAnywhere >= 2 && topicMatches.length >= 1) ||
      (subjectMatchesAnywhere >= 1 && topicMatches.length >= 2 && titleTopicMatches.length >= 1)
  } else if (subjectGroups.length === 1) {
    // A person or organisation plus a matching city is not a second subject.
    // A location-only match still needs a story-topic match.
    relevant = subjectMatchesAnywhere >= 1 &&
      (topicMatches.length >= 1 || contextMatches.length >= 2)
  } else {
    const minimum = headline.size <= 3 ? 2 : 3
    relevant = headlineMatches.length >= minimum &&
      titleMatches.length >= Math.min(2, minimum)
  }

  if (requestedClinicalVisual && candidateClinicalVisual && (headlineMatches.length >= 1 || contextMatches.length >= 1)) relevant = true
  if (!relevant) return 0

  const score = (requestedClinicalVisual && candidateClinicalVisual ? 12 : 0) + titleMatches.length * 4 +
    headlineMatches.length * 2 +
    contextMatches.length +
    subjectMatchesInTitle * 6 +
    subjectMatchesAnywhere * 3

  return Math.max(MIN_RELEVANCE_SCORE, score)
}

/**
 * Topic-only fallback for clearly labelled illustrative photography.
 * It deliberately requires two distinct article-topic matches, including
 * at least one match in the candidate's title, so broad keyword overlap
 * cannot turn an unrelated image into a recommendation.
 */
export function scoreIllustrativePhotoRelevance(article, candidateTitle, candidateDescription = '') {
  const title = typeof article === 'string' ? article : String(article?.title || '')
  const context = typeof article === 'string' ? '' : [
    article?.summary, article?.excerpt, article?.sourceExcerpt,
    article?.source_excerpt, article?.category, article?.tags, article?.research_context
  ].flatMap(value => Array.isArray(value) ? value : [value]).filter(Boolean).join(' ')

  const entities = new Set(headlineEntityGroups(title).flat())
  const topicTerms = [...tokenSet(title), ...tokenSet(context)]
    .filter(term => !entities.has(term) && !genericHeadline.has(term) && !queryStop.has(term))
  const uniqueTopics = [...new Set(topicTerms)]
  const candidateTitleTokens = tokenSet(candidateTitle)
  const candidateAll = new Set([...candidateTitleTokens, ...tokenSet(candidateDescription)])
  const matches = uniqueTopics.filter(term => candidateAll.has(term))
  const titleMatches = uniqueTopics.filter(term => candidateTitleTokens.has(term))

  if (matches.length < 2 || titleMatches.length < 1) return 0
  return 2 + titleMatches.length * 3 + matches.length
}

export function publicHttps(value) {
  try {
    const u = new URL(String(value || '').trim())
    const h = u.hostname.toLowerCase()
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !h.includes('.') || /^[\d.]+$/.test(h) || h.endsWith('.') || /\.(localhost|local|internal|test|invalid|lan|home|onion)$/.test(h) || u.href.length > 2000) return ''
    return u.href
  } catch { return '' }
}

export function licenseLabel(kind, version = '4.0') {
  const v = String(version)
  if (kind === 'pdm') return ['Public domain', 'https://creativecommons.org/publicdomain/mark/1.0/']
  if (kind === 'cc0') return ['CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/']
  if (!['by', 'by-sa'].includes(kind) || !['1.0', '2.0', '2.5', '3.0', '4.0'].includes(v)) return ['', '']
  return [`CC ${kind.toUpperCase()} ${v}`, `https://creativecommons.org/licenses/${kind}/${v}/`]
}

function normaliseCommonsLicence(rawLabel, rawUrl) {
  const raw = String(rawLabel || '').trim().toLowerCase()
  const match = raw.match(/^cc (by|by-sa) (1\.0|2\.0|2\.5|3\.0|4\.0)$/i)
  const label = raw === 'cc0' || raw === 'cc0 1.0' ? 'CC0 1.0'
    : raw === 'public domain' || raw === 'pdm' ? 'Public domain'
    : match ? 'CC ' + match[1].toUpperCase() + ' ' + match[2] : ''
  if (!label) return { label: '', url: '' }
  const expected = label === 'Public domain' ? licenseLabel('pdm')[1]
    : label === 'CC0 1.0' ? licenseLabel('cc0')[1]
    : licenseLabel(label.match(/^CC (BY|BY-SA)/i)[1].toLowerCase(), label.match(/(1\.0|2\.0|2\.5|3\.0|4\.0)$/)[1])[1]
  if (!rawUrl && label === 'Public domain') return { label, url: expected }
  try {
    const source = new URL(String(rawUrl || ''))
    const expectedUrl = new URL(expected)
    if (!['http:', 'https:'].includes(source.protocol) || source.hostname.toLowerCase() !== 'creativecommons.org') return { label, url: '' }
    const actualPath = source.pathname.replace(/\/+$/, '').toLowerCase()
    const expectedPath = expectedUrl.pathname.replace(/\/+$/, '').toLowerCase()
    const cc0Deed = label === 'CC0 1.0' && actualPath === expectedPath + '/deed.en'
    return actualPath === expectedPath || cc0Deed ? { label, url: expected } : { label, url: '' }
  } catch { return { label, url: '' } }
}

export function verifiedLicense(label, url) {
  const raw = String(label || '').trim()
  if (raw === 'Public domain' && !url) return true
  const match = raw.match(/^CC (BY|BY-SA) (1\.0|2\.0|2\.5|3\.0|4\.0)$/i)
  const expected = match ? licenseLabel(match[1].toLowerCase(), match[2]) : raw === 'CC0 1.0' ? licenseLabel('cc0') : raw === 'Public domain' ? licenseLabel('pdm') : null
  return !!expected && publicHttps(url) === expected[1]
}

function primarySubjectPhotoScore(article, candidateTitle) {
  const title = typeof article === 'string' ? article : String(article?.title || '')
  const names = typeof article === 'object' ? groundedPersonNames(article) : []
  // A catalogued portrait of a named participant can illustrate the article,
  // but is not evidence that the photograph depicts the reported event.
  if (names.some(name => containsPhrase(candidateTitle,name))) return 9
  const groups = headlineEntityGroups(title)
  const locationContext = typeof article === 'object' ? [article.source_excerpt,article.research_context,article.location].filter(Boolean).join(' ') : ''
  if (groups.length < 2 || !groups[0]?.length || isLocationEntityGroup(groups[0],title,locationContext,article)) return 0
  return containsPhrase(candidateTitle, groups[0].join(' '))
    ? 5 + groups[0].length * 2
    : 0
}

export function candidates(payload, query, article = { title: query }) {
  const tokens = String(query).toLowerCase().split(/\s+/).filter(x => x.length > 2 && !stop.has(x))
  return (payload?.query?.pages || []).flatMap(p => {
    const i = p.imageinfo?.[0], m = i?.extmetadata || {}
    if (!i || !['image/jpeg', 'image/png', 'image/webp'].includes(i.mime)) return []
    const url = safe(i.url, 'upload.wikimedia.org'), thumb = safe(i.thumburl, 'thumb.wikimedia.org') || safe(i.thumburl, 'upload.wikimedia.org'), page = safe(i.descriptionurl, 'commons.wikimedia.org')
    if (!url || !thumb || !page || !Number.isFinite(i.width) || !Number.isFinite(i.height)) return []
    const title = plain(p.title?.replace(/^File:/, '')), description = plain(m.ImageDescription?.value)
    const commonsLicence = normaliseCommonsLicence(m.LicenseShortName?.value, m.LicenseUrl?.value)
    const licence = commonsLicence.label, author = plain(m.Artist?.value), licenceUrl = commonsLicence.url
    const directScore = scorePhotoRelevance(article, title, description)
    // When a headline names several subjects, a photograph of its lead subject
    // can still be useful as a clearly labelled illustrative image. Require an
    // exact full-phrase match in the candidate title; never accept loose token overlap.
    const primarySubjectScore = directScore ? 0 : primarySubjectPhotoScore(article, title)
    const illustrativeScore = directScore || primarySubjectScore
      ? 0
      : scoreIllustrativePhotoRelevance(article, title, description)
    const score = directScore || primarySubjectScore || illustrativeScore
    if (score < MIN_RELEVANCE_SCORE) return []
    return [{ id: `commons-${p.pageid}`, title, description, url, thumb, page, width: i.width, height: i.height, licence, author, licenceUrl, score, match_type: directScore ? 'direct' : 'illustrative', date: plain(m.DateTimeOriginal?.value), provider: 'Wikimedia Commons', usable: verifiedLicense(licence, licenceUrl) && (licence === 'Public domain' || licence === 'CC0 1.0' || !!author), kind: 'licensed_candidate', requires_review: true }]
  }).filter(c => c.width >= 800 && c.height >= 400 && c.width * c.height <= 40000000)
}

export function openverseCandidates(payload, query = '', article = { title: query }) {
  const tokens = String(query).toLowerCase().split(/\s+/).filter(x => x.length > 2 && !stop.has(x))
  return (Array.isArray(payload?.results) ? payload.results : []).flatMap(x => {
    if (x.mature === true || x.category !== 'photograph') return []
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(x.id || ''))) return []
    const url = publicHttps(x.url), page = publicHttps(x.foreign_landing_url), thumb = publicHttps(x.thumbnail)
    const author = plain(x.creator)
    const kind = String(x.license || '').toLowerCase()
    const [licence, licenceUrl] = licenseLabel(kind, x.license_version)
    const title = plain(x.title) || 'Untitled photograph'
    const description = plain(x.description)
    const width = Number(x.width) || 0, height = Number(x.height) || 0
    const directScore = scorePhotoRelevance(article, title, description)
    const illustrativeScore = directScore ? 0 : primarySubjectPhotoScore(article,title) || scoreIllustrativePhotoRelevance(article, title, description)
    const score = directScore || illustrativeScore
    if (score < MIN_RELEVANCE_SCORE) return []
    const declaredLicence = publicHttps(x.license_url)
    const fileType = String(x.filetype || '').toLowerCase()
    const mimeType = String(x.mimetype || '').toLowerCase()
    const supportedImage = fileType
      ? ['jpg', 'jpeg', 'png', 'webp'].includes(fileType)
      : ['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)

    if (!url || !page || !supportedImage || width < 800 || height < 400 || width * height > 40000000) return []
    if (!licence || declaredLicence !== licenceUrl || !verifiedLicense(licence, licenceUrl)) return []
    return [{ id: `openverse-${x.id}`, title, description, url, page, thumb, author, licence, licenceUrl, width, height, score, match_type: directScore ? 'direct' : 'illustrative', provider: 'Openverse', usable: licence === 'Public domain' || licence === 'CC0 1.0' || !!author, kind: 'licensed_candidate', requires_review: true }]
  })
}

export function rankPhotoLeads(groups) {
  const seen = new Set()
  return groups.flat().filter(c => c?.usable && c.url && c.page && Number(c.score) >= MIN_RELEVANCE_SCORE)
    .sort((a, b) => Number(b.match_type === 'direct') - Number(a.match_type === 'direct') || (b.score || 0) - (a.score || 0) || Number(b.width >= 1200) - Number(a.width >= 1200) || b.width - a.width)
    .filter(c => { if (seen.has(c.url)) return false; seen.add(c.url); return true }).slice(0, 24)
}

let nextProviderRequestAt = 0
let providerPacingQueue = Promise.resolve()
const PROVIDER_REQUEST_INTERVAL_MS = 15000
// Per warm worker and transport. Separate catalogues never block one another.
const pauses = new WeakMap()
export function providerReady(provider, transport = fetch, now = Date.now()) {
  return (pauses.get(transport)?.get(provider) || 0) <= now
}
export function deferProvider(provider, transport = fetch, delay = 60000, now = Date.now()) {
  if (!pauses.has(transport)) pauses.set(transport, new Map())
  const deadlines = pauses.get(transport)
  deadlines.set(provider, Math.max(deadlines.get(provider) || 0, now + Math.max(delay || 0, 60000)))
  throw Error(provider + ' overloaded or rate limited. Retry after ' + Math.ceil((deadlines.get(provider) - now)/1000) + ' seconds.')
}
export function checkProvider(provider, transport = fetch) {
  if (!providerReady(provider, transport)) throw Error(provider + ' cooling down after overload')
}
// Covers both Action API errors and REST problem details (including HTTP 500
// cirrussearch-too-busy-error), not just status 429/503.
export function cataloguePayloadError(payload) {
  if (!payload || typeof payload !== 'object') return ''
  const errors = payload.error || payload.detail || payload.message ||
    (payload.errorKey || payload['error-keys'] ? {
      errorKey: payload.errorKey, errorKeys: payload['error-keys'],
      translations: payload.messageTranslations
    } : '')
  return typeof errors === 'string' ? errors.slice(0, 1000)
    : errors ? JSON.stringify(errors).slice(0, 1000) : ''
}
export function isCatalogueOverload(message) {
  return /overloaded|rate.?limit|too many requests|429|quota|maxlag|too[ ._-]*busy|temporarily unavailable/i.test(String(message || ''))
}
export function checkCatalogue(payload, provider, transport = fetch, retryAfter = null) {
  const error = cataloguePayloadError(payload)
  if (error) {
    const delay = retryAfterMs(retryAfter) ?? (isCatalogueOverload(error) ? 60000 : 30000)
    deferProvider(provider, transport, delay)
  }
  if (!payload || (provider === 'Openverse' ? !Array.isArray(payload.results) :
    !(Array.isArray(payload.pages) || Array.isArray(payload.query?.pages) || (payload.batchcomplete === true && !payload.query)))) {
    throw Error(provider + ' invalid search response')
  }
}

async function waitForProviderSlot() {
  let release = () => {}
  const previous = providerPacingQueue
  providerPacingQueue = new Promise(resolve => { release = resolve })
  await previous
  try {
    const wait = Math.max(0, nextProviderRequestAt - Date.now())
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
    nextProviderRequestAt = Date.now() + PROVIDER_REQUEST_INTERVAL_MS
  } finally {
    release()
  }
}

function retryAfterMs(value) {
  if (!value) return null
  const seconds = Number(String(value).trim())
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

async function fetchProviderJson(url, provider, fetcher, options = {}) {
  const maxAttempts = Math.max(1, Math.min(3, Math.trunc(Number(options.maxAttempts) || 3)))
  const timeoutMs = Math.max(3000, Math.min(20000, Math.trunc(Number(options.timeoutMs) || 20000)))
  let lastError
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    checkProvider(provider, fetcher)
    await waitForProviderSlot()
    checkProvider(provider, fetcher)
    let res
    try {
      res = await fetcher(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json', 'User-Agent': 'PrimeMediaNewsroom/2.2 (https://the-prime-media.netlify.app; Prime Media newsroom photo discovery)' }
      })
    } catch (error) {
      lastError = error
      const message = String(error?.message || error)
      const retryable = /fetch failed|failed to fetch|network|timeout|timed out|connection|dns|temporarily unavailable/i.test(message)
      if (!retryable || attempt === maxAttempts) throw Error(`${provider} unavailable after ${attempt} attempt(s): ${message}`)
      await new Promise(resolve => setTimeout(resolve, Math.min(8000, attempt * attempt * 1200)))
      continue
    }
    if (res.ok) {
      const payload = await res.json()
      checkCatalogue(payload, provider, fetcher, res.headers.get('retry-after'))
      return payload
    }
    const wait = retryAfterMs(res.headers.get('retry-after'))
    const overloadPayload = res.status >= 500
      ? await res.clone().json().catch(() => null) : null
    if (res.status === 429 || res.status === 503 || wait !== null ||
        isCatalogueOverload(cataloguePayloadError(overloadPayload))) {
      await res.body?.cancel?.().catch(() => undefined)
      deferProvider(provider, fetcher, wait)
    }
    const retryable = [408, 425, 429].includes(res.status) || res.status >= 500
    if (!retryable || attempt === maxAttempts) {
      await res.body?.cancel?.().catch(() => undefined)
      throw Error(`${provider} HTTP ${res.status}${res.status === 429 ? ' (rate limited)' : ''}`)
    }
    await res.body?.cancel?.().catch(() => undefined)
    await new Promise(resolve => setTimeout(resolve, wait ?? Math.min(8000, attempt * attempt * 1200)))
  }
  throw lastError || Error(`${provider} request failed`)
}

export function commonsSearchPageIds(searchPayload) {
  return (Array.isArray(searchPayload?.pages) ? searchPayload?.pages : [])
    .filter(page => Number.isInteger(Number(page?.id)) &&
      String(page?.title || '').startsWith('File:') &&
      // Thumbnail MIME is optional on REST search results. The file extension
      // restricts the metadata request; authoritative imageinfo.mime validates it.
      /\.(?:jpe?g|png|webp)$/i.test(String(page?.title || '')) &&
      (!page.thumbnail?.mimetype || String(page.thumbnail.mimetype).toLowerCase().startsWith('image/')))
    .map(page => String(page.id))
    .slice(0, 25)
}

// Provider wrapper retains the searchCommons(value, fetcher) and searchOpenverse(value, fetcher) call contracts; article context is an additive third argument.
async function searchCommons(query, fetcher, article, options = {}) {
  // Use Commons' REST search endpoint for candidate discovery. The Action API
  // generator=search endpoint can return cirrussearch-too-busy-error during
  // load; REST search/page has been tested as a lighter alternative. Fetch
  // authoritative file URLs, dimensions and licence metadata by page ID next.
  const searchParams = new URLSearchParams({ q: query, limit: '32' })
  const searchPayload = await fetchProviderJson(
    'https://commons.wikimedia.org/w/rest.php/v1/search/page?' + searchParams,
    'Wikimedia Commons', fetcher, options
  )
  const pageIds = commonsSearchPageIds(searchPayload)
  if (!pageIds.length) return []

  const infoParams = new URLSearchParams({
    action: 'query',
    pageids: pageIds.join('|'),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata',
    iiurlwidth: '1200',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|ImageDescription|DateTimeOriginal',
    maxlag: '5',
    format: 'json',
    formatversion: '2'
  })
  const payload = await fetchProviderJson(
    'https://commons.wikimedia.org/w/api.php?' + infoParams,
    'Wikimedia Commons', fetcher, options
  )
  return candidates(payload, query, article || { title: query })
}

async function searchOpenverse(query, fetcher, article, options = {}) {
  const params = new URLSearchParams({ q: query, page_size: '20', category: 'photograph', license: 'by,by-sa,cc0,pdm', mature: 'false' })
  const payload = await fetchProviderJson('https://api.openverse.org/v1/images/?' + params, 'Openverse', fetcher, options)
  return openverseCandidates(payload, query, article || { title: query })
}

// Discovery returns licensed candidates; the worker independently verifies, imports and attaches one to an unpublished draft. Editors retain final approval.
async function searchWithFallback(search, queries) {
  const attempts = []
  let rows = []
  for (const query of queries) {
    try {
      const candidates = await search(query)
      rows = Array.isArray(candidates) ? candidates.filter(candidate => candidate?.usable === true) : []
      attempts.push({
        query,
        status: rows.length ? 'matches' : candidates?.length ? 'no_usable_matches' : 'no_matches',
        count: rows.length,
        rejected: Math.max(0, (candidates?.length || 0) - rows.length)
      })
      if (rows.length) break
    } catch (error) {
      attempts.push({ query, status: 'unavailable', error: String(error?.message || 'Provider unavailable').slice(0, 160) })
      break
    }
  }
  if (!rows.length && attempts.some(item => item.status === 'unavailable')) {
    // A mixture of successful empty searches and failed requests is not a
    // genuine no-match. Preserve the provider failure for the caller.
    throw new Error(attempts.map(item => item.error).filter(Boolean).join('; ').slice(0, 300) || 'Provider coverage incomplete')
  }
  return { rows, attempts }
}


export function photoDiscoveryStatus(leads, providerStatus) {
  if (Array.isArray(leads) && leads.length > 0) return 'leads_found'
  const providers = Object.values(providerStatus || {})
  return providers.length > 0 && providers.every(provider => provider?.status === 'success')
    ? 'no_matches'
    : 'unavailable'
}

export const PHOTO_PROVIDERS = Object.freeze(['Wikimedia Commons', 'Openverse'])
export const PHOTO_DISCOVERY_RETRY_MS = 30 * 60 * 1000
export const PHOTO_NO_MATCH_RETRY_MS = 60 * 60 * 1000

// Database state is authoritative; an absent row means no recorded cooldown.
// Do not send any catalogue requests for a provider with an active cooldown.
export function availablePhotoProviders(states, now = Date.now()) {
  const byName = new Map((states || []).map(row => [row.provider, row]))
  return PHOTO_PROVIDERS.filter(name => {
    const until = byName.get(name)?.cooldown_until
    if (!until) return true
    const timestamp = Date.parse(until)
    return Number.isFinite(timestamp) && timestamp <= now
  })
}

// A provider failure can be retried sooner than a successful no-match search.
// On a short recovery retry, don't re-query the catalogue that already worked.
export function photoRecoveryProviders(ready, discovery, attemptedAt, now = Date.now()) {
  const previous = Date.parse(attemptedAt || '')
  const unavailableReady = ready.filter(name => discovery?.providers?.[name]?.status === 'unavailable')
  if (!Number.isFinite(previous) || now - previous >= PHOTO_NO_MATCH_RETRY_MS) return [...ready]
  // Retry providers that previously timed out as soon as their provider cooldown has expired.
  if (unavailableReady.length && now - previous >= 60_000) return unavailableReady
  if (now - previous < PHOTO_DISCOVERY_RETRY_MS || discovery?.status !== 'unavailable') return []
  return unavailableReady
}

export function oldestPhotoRow(rows) {
  return [...new Map((rows || []).map(row => [row.id, row])).values()].sort((a, b) => {
    const timestamp = row => Date.parse(row.photo_discovery_attempted_at || '') || 0
    return timestamp(a) - timestamp(b) || String(a.id).localeCompare(String(b.id))
  })[0] || null
}

export async function discoverPhotoLeads(input, fetcher = fetch, options = {}) {
  const item = typeof input === 'string' ? { title: input } : (input || {})
  const title = String(item.title || '')
  const originalUrl = String(item.originalUrl || item.original_url || '')
  const context = [item.sourceName, item.source_name, item.sourceExcerpt, item.source_excerpt, item.source_full_text, item.sourceFullText, item.body, item.vision_description, item.category, item.location, item.tags]
    .flatMap(value => Array.isArray(value) ? value : [value])
    .filter(Boolean).join(' ').slice(0, 1200)
  const maxQueries = Math.max(1, Math.min(3, Math.trunc(Number(options.maxQueries) || 3)))
  const queries = newsPhotoQueries(item).slice(0, maxQueries)
  const query = queries[0] || ''
  if (query.length < 3) return { status: 'no_query', query, queries, leads: [], providers: {}, requires_editor_selection: true }

  const groups = [], providerStatus = {}
  const providerTasks = [
    {
      name: 'Wikimedia Commons',
      search: () => searchWithFallback(value => searchCommons(value, fetcher, item, options), queries)
    },
    {
      name: 'Openverse',
      search: () => searchWithFallback(value => searchOpenverse(value, fetcher, item, options), queries)
    }
  ]

  // Isolate provider failures so one unavailable catalogue never prevents the
  // other from returning usable candidates. fetchProviderJson uses a shared
  // request pacer, so Promise.allSettled does not create an outbound burst.
  const providerResults = await Promise.allSettled(
    providerTasks.map(provider =>
      !Array.isArray(options.providerNames) || options.providerNames.includes(provider.name)
        ? provider.search()
        : Promise.resolve({ skipped: true }))
  )

  for (let index = 0; index < providerTasks.length; index += 1) {
    const name = providerTasks[index].name
    const outcome = providerResults[index]
    if (outcome.status === 'fulfilled' && outcome.value.skipped) {
      const previous = options.previousProviders?.[name]
      // Preserve a recent successful no-match when only a failed provider is
      // recovering. Never mark a skipped, unavailable provider as successful.
      providerStatus[name] = previous?.status === 'success'
        ? previous
        : { status: 'unavailable', error: 'Provider cooldown or recovery deferred by scheduler.' }
    } else if (outcome.status === 'fulfilled') {
      groups.push(outcome.value.rows)
      providerStatus[name] = {
        status: 'success',
        count: outcome.value.rows.length,
        attempts: outcome.value.attempts
      }
    } else {
      providerStatus[name] = {
        status: 'unavailable',
        error: String(outcome.reason?.message || 'Provider unavailable').slice(0, 240)
      }
    }
  }
  const leads = rankPhotoLeads(groups)
  return {
    status: photoDiscoveryStatus(leads, providerStatus),
    query,
    queries,
    leads,
    providers: providerStatus,
    requires_editor_selection: true
  }
}


