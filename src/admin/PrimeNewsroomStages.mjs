// Database-backed newsroom queue stages. A queue record is not a published article.
export const QUEUE_PAGE_SIZE = 20

export const QUEUE_STAGES = Object.freeze([
  ['all', 'All collected stories'],
  ['pending', 'Pending stories'],
  ['research_pending', '1 · Research pending'],
  ['research_held', 'Research held'],
  ['research_ready', 'Research evidence ready'],
  ['ready_to_draft', 'Ready for automated drafting'],
  ['saved_capture', 'Saved source article reference'],
  ['manual_pilot', 'Prepared manual editor draft'],
  ['preparation_retry', 'Draft preparation retry'],
  ['preparation_held', 'Draft preparation held'],
  ['needs_draft', '3 · Needs draft'],
  ['needs_image', '4 · Draft needs photograph'],
  ['image_selected', '5 · Draft with selected photograph'],
  ['needs_review', '6 · Editorial review'],
  ['ready_to_convert', '7 · Approved for conversion'],
  ['linked', '8 · Linked website article'],
  ['approved', 'All approved'],
  ['rejected', 'Rejected']
])

export function applyQueueStage(query, stage) {
  const pending = () => query.eq('review_status', 'pending')
  const prepared = () => pending().not('rewritten_draft', 'is', null)
  switch (stage) {
    case 'research_pending': return pending().eq('research_status', 'pending')
    case 'research_held': return pending().eq('research_status', 'held')
    case 'research_ready': return pending().eq('research_status', 'candidate_ready')
    case 'ready_to_draft': return pending().eq('research_status', 'candidate_ready').is('rewritten_draft', null).is('published_article_id', null)
    case 'saved_capture': return pending().is('published_article_id', null).not('research_evidence->primary_source->>text', 'is', null)
    case 'manual_pilot': return pending().is('published_article_id', null).eq('research_evidence->manual_editorial_context->>status', 'manual_context_draft_only')
    case 'preparation_retry': return pending().is('rewritten_draft', null).eq('editorial_auto_status','retry')
    case 'preparation_held': return pending().is('rewritten_draft', null).eq('editorial_auto_status','held')
    case 'needs_draft': return pending().is('rewritten_draft', null)
    case 'needs_review': return prepared()
    case 'needs_image': return prepared().is('selected_media_id', null).is('published_article_id', null)
    case 'image_selected': return prepared().not('selected_media_id', 'is', null)
    case 'ready_to_convert': return query.eq('review_status', 'approved').is('published_article_id', null)
    case 'linked': return query.not('published_article_id', 'is', null)
    case 'approved':
    case 'rejected':
    case 'pending': return query.eq('review_status', stage)
    default: return query
  }
}

// .or() takes raw PostgREST filter syntax. Quote its literal values and escape
// delimiters so a newsroom search cannot inject operators or malformed groups.
export function searchLiteral(value) {
  const text = String(value ?? '').trim().replace(/[%_*]/g, ' ').replace(/\s+/g, ' ').slice(0, 120)
  return text ? '"' + '*' + text.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '*' + '"' : ''
}
export function applyQueueSearch(query, search, location) {
  const term = searchLiteral(search)
  const place = searchLiteral(location)
  const filters = []
  if (term) filters.push(['title', 'source_name', 'original_url', 'source_excerpt'].map(key => key + '.ilike.' + term).join(','))
  if (place) filters.push(['title', 'source_excerpt'].map(key => key + '.ilike.' + place).join(','))
  if (!filters.length) return query
  return query.or(filters.length === 1 ? filters[0] : 'and(' + filters.map(group => 'or(' + group + ')').join(',') + ')')
}

export function storyStage(item) {
  if (item.review_status === 'rejected') return 'Rejected'
  if (item.published_article_id) return 'Website article linked'
  if (item.review_status === 'approved') return 'Approved for conversion'
  if (item.selected_media_id && item.rewritten_draft) return 'Draft with selected photo'
  if (item.rewritten_draft) return 'Draft needs photo'
  if (item.research_status === 'held') return 'Research held'
  if (item.research_status === 'candidate_ready') return 'Evidence ready'
  return 'Research / drafting pending'
}

// Location is an editorial routing suggestion based ONLY on explicit text, not
// a verified event location or a publisher's country. Keep geography separate
// from the existing subject taxonomy.
const kenya = 'Kenya|Nairobi|Mombasa|Kisumu|Nakuru|Meru|Eldoret|Kiambu|Garissa|Nyeri|Kakamega|Machakos|Kilifi|Kajiado|Bungoma|Turkana|Lamu|Kitui|Kericho|Embu|Laikipia|Nandi|Isiolo|Samburu|Marsabit|Wajir|Mandera|Migori|Homa Bay|Siaya|Vihiga|Busia|Bomet|Narok|Baringo|Trans Nzoia|Taita[- ]Taveta|Tharaka[- ]Nithi|Kirinyaga|Murang(?:’|\x27)?a|Nyandarua|Tana River|Kwale|West Pokot|Elgeyo Marakwet|Kisii|Nyamira|Makueni'
const eastAfrica = 'Uganda|Tanzania|Rwanda|Burundi|South Sudan|Somalia|Ethiopia|Eritrea|Djibouti|Kampala|Dar es Salaam|Dodoma|Kigali|Juba|Mogadishu|Addis Ababa|East Africa'
const africa = 'Nigeria|Ghana|South Africa|Egypt|(?<!South )Sudan|Morocco|Algeria|Tunisia|Senegal|Cameroon|Zimbabwe|Zambia|Mozambique|Angola|Malawi|Botswana|Namibia|Congo|Libya|Abuja|Lagos|Johannesburg|Cape Town|Cairo|Accra'
const international = 'United States|United Kingdom|Canada|Europe|Asia|China|India|Japan|Germany|France|Russia|Ukraine|Australia|Brazil|Mexico|Saudi Arabia|Israel|Palestine|Gaza|Iran|Iraq|United Nations|Washington|London|Paris|Beijing|New York|Middle East'
const desks = [['Kenya', kenya], ['East Africa', eastAfrica], ['Other Africa', africa], ['International', international]].map(([label, pattern]) => [label, new RegExp('(?:^|[^\\p{L}\\p{N}])(' + pattern + ')(?=$|[^\\p{L}\\p{N}])', 'giu')])
export function coverageDesk(item) {
  const headline = String(item.title || '')
  const excerpt = String(item.source_excerpt || '').slice(0, 1500)
  const hits = []
  for (const [desk, pattern] of desks) {
    const titles = [...headline.matchAll(pattern)]
    const summaries = [...excerpt.matchAll(pattern)]
    const found = titles.length ? titles : summaries
    if (found.length) hits.push({ desk, headline: titles.length > 0, mentions: [...new Set(found.map(x => x[1]))].slice(0, 5) })
  }
  const headlineHits = hits.filter(x => x.headline)
  const candidates = headlineHits.length ? headlineHits : hits
  if (candidates.length === 1) return { desk: candidates[0].desk, mentions: candidates[0].mentions }
  return { desk: candidates.length ? 'Multiple regions — review' : 'Location unconfirmed', mentions: candidates.flatMap(x => x.mentions).slice(0, 5) }
}
