// Search terms are hints only: the independent relevance and licence gates
// decide whether a catalogue result is a usable editorial candidate.
const noise = new Set(`the and for from with into over after before says said
 plans planned plan end ends ending new latest still mind his her their its this that
 these those how why what when where who about report reports news bbc cnn reuters
 announces announced launches launched launch calls urges warns
 image images photo photograph photos picture pictures img screenshot shutterstock getty
 jpg jpeg png webp original large thumbnail small media width height file upload content assets static default
 analysis explained explainer inside behind live breaking today yesterday week month year amid following
 according reported or but while during against a an of in on to as at by is are was were be been resisting resist narrative shared project trains
 man woman people person group team earn earns earning monthly should would could take make makes
 breaks silence reveals speaks raises hopes boost boosts move moves pushes push unveils declares
 winner winners prize prizes organised organized organisers organizers all
 they them you your we our he she it can will has have had not more most first second
 shows features visible appears standing positioned background foreground wearing`.split(/\s+/))
const geography = new Set(`kenya nairobi eldoret mombasa kisumu nakuru meru machakos
 garissa busia kakamega kitale nyeri africa uganda kampala tanzania dar es salaam
 rwanda kigali ethiopia addis ababa somalia sudan egypt london paris washington
 international world county counties country brazil ecuador chile argentina colombia peru mexico`.split(/\s+/))
// These are literal topic words, not inferred identities, locations or events.
const visualTopics = new Set(`apartment apartments housing mortgage buildings market markets school schools
 university hospital clinic airport aviation aircraft railway train road bridge construction flood floods
 drought water wildlife elephant elephants livestock farming farm agriculture tea coffee maize marathon
 race runners running athletics football hockey rugby cricket basketball volleyball stadium election
 parliament police court hospital doctors nurses teachers students protest demonstration bus buses
 traffic port ship ships railway factory energy solar electricity wind turbines power bank banking data center centers centre centres server servers rack racks community communities organizer organizers organiser organisers activist activists campaigner campaigners paralegal paralegals legal aid lawyers law food label labels packaging nutrition
 money currency trade tourism hotel tourism forest trees fire firefighters rescue river lake ocean women grassroots legal legal-aid training
 beach mountain park conservation technology computer computers smartphone phones bicycle cycling
 medal medals graduation graduates mosque church cathedral ballot voting polling elections
 vaccine vaccination medicine health`.split(/\s+/))
function terms(value) {
  return (String(value || '').normalize('NFKC')
    .match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu) || [])
    .map(x => x.replace(/[’']s$/i, ''))
    .filter(x => !noise.has(x.toLowerCase()) && (x.length >= 3 || /^[A-Z]{2}$/.test(x)) && !/\d/.test(x))
}
function unique(values, limit = 4) {
  return [...new Set(values.map(x => x.toLowerCase()))].slice(0, limit)
}
export function newsPhotoQueries(item = {}, manual = '') {
  const headline = terms(item.title)
  const context = terms([item.category, item.location, item.tags, item.source_excerpt,
    item.sourceExcerpt, item.source_full_text, item.sourceFullText, item.body, item.summary, item.excerpt].flatMap(v => Array.isArray(v) ? v : [v]).filter(Boolean).join(' ').slice(0, 2400))
  const q = values => unique(values, 4).join(' ')
  const locations = headline.filter(x => geography.has(x.toLowerCase()))
  const named = headline.filter(x => /^[\p{Lu}]/u.test(x) && !geography.has(x.toLowerCase()) && !visualTopics.has(x.toLowerCase()))
  const topics = headline.filter(x => !named.includes(x) && !locations.includes(x))
  const concrete = topics.filter(x => visualTopics.has(x.toLowerCase()))
  const contextConcrete = context.filter(x => visualTopics.has(x.toLowerCase()))
  const primaryTopics = concrete.length ? concrete : topics
  // A vision result or filename may reorder corroborated story words. It may
  // not inject an identity, event or topic found only in the picture.
  const storyWords = new Set([...headline, ...context].map(x => x.toLowerCase()))
  const pictured = terms(item.vision_description).filter(x =>
    storyWords.has(x.toLowerCase()) && visualTopics.has(x.toLowerCase()))
  const leadNames = named.slice(0, 2)
  const specific = q([...leadNames, ...locations.slice(0,1), ...primaryTopics.slice(0,2)])
  const localityTopic = q([...locations.slice(0,1), ...primaryTopics.slice(0,2)])
  const thematic = q([...primaryTopics.slice(0,2), ...pictured, ...contextConcrete])
  const sourceContext = [item.title, item.source_full_text, item.sourceFullText, item.source_excerpt, item.sourceExcerpt].filter(Boolean).join(' ').slice(0,12000).toLowerCase()
  const mappedQueries = []
  if (/\b(paralegals?|legal aid|grassroots)\b/.test(sourceContext)) mappedQueries.push(/\bbrazil\b/.test(sourceContext) ? 'community legal aid Brazil' : 'community paralegal training', 'grassroots legal aid workers')
  if (/\b(food labels?|nutrition labels?|packaging)\b/.test(sourceContext)) mappedQueries.push('nutrition labels food packaging', 'front of package food labels', 'food warning labels supermarket')
  if (/\b(data cent(?:er|re)s?|server racks?)\b/.test(sourceContext)) mappedQueries.push('data center server racks', 'data center cooling facility', 'community protest data center')
  let planned
  if (leadNames.length >= 2) {
    planned = [q(leadNames), q([leadNames[0], ...primaryTopics.slice(0,1)]), thematic, specific]
  } else if (locations.length && concrete.length) {
    // A bare city is too broad. Search the actual article topic in that place.
    planned = [q([locations[0], ...concrete.slice(0,2)]), thematic, q([locations[0], ...contextConcrete.slice(0,3)]), specific, localityTopic]
  } else if (leadNames.length) {
    planned = [q([...leadNames, ...primaryTopics.slice(0,2)]), thematic, specific, q([...primaryTopics.slice(0,3), ...contextConcrete.slice(0,2)]), q(leadNames)]
  } else {
    planned = [thematic, q([...primaryTopics, ...pictured, ...contextConcrete]), q(headline), localityTopic]
  }
  return [...new Set([manual ? q(terms(manual)) : '', ...mappedQueries, ...planned].filter(x => x.length >= 3))].slice(0, 2)
}
