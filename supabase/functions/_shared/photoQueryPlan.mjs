// Search terms are hints only: the independent relevance and licence gates
// decide whether a catalogue result is a usable editorial candidate.
const noise = new Set(`the and for from with into over after before says said
 plans planned plan end ends ending new latest still mind his her their its this that
 these those how why what when where who about report reports news bbc cnn reuters
 announces announced launches launched launch calls urges warns
 image images photo photograph photos picture pictures img screenshot shutterstock getty
 jpg jpeg png webp original large thumbnail small media width height file upload content assets static default
 analysis explained explainer inside behind live breaking today yesterday week month year amid following
 according reported or but while during against a an of in on to as at by is are was were be been
 man woman people person group team earn earns earning monthly should would could take make makes
 breaks silence reveals speaks raises hopes boost boosts move moves pushes push unveils declares
 winner winners prize prizes organised organized organisers organizers all
 they them you your we our he she it can will has have had not more most first second
 shows features visible appears standing positioned background foreground wearing`.split(/\s+/))
const geography = new Set(`kenya nairobi eldoret mombasa kisumu nakuru meru machakos
 garissa busia kakamega kitale nyeri africa uganda kampala tanzania dar es salaam
 rwanda kigali ethiopia addis ababa somalia sudan egypt london paris washington
 international world county counties country`.split(/\s+/))
// These are literal topic words, not inferred identities, locations or events.
const visualTopics = new Set(`apartment apartments housing mortgage buildings market markets school schools
 university hospital clinic airport aviation aircraft railway train road bridge construction flood floods
 drought water wildlife elephant elephants livestock farming farm agriculture tea coffee maize marathon
 race runners running athletics football hockey rugby cricket basketball volleyball stadium election
 parliament police court hospital doctors nurses teachers students protest demonstration bus buses
 traffic port ship ships railway factory energy solar electricity wind turbines power bank banking
 money currency trade tourism hotel tourism forest trees fire firefighters rescue river lake ocean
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
    item.sourceExcerpt, item.summary, item.excerpt].flatMap(v => Array.isArray(v) ? v : [v]).filter(Boolean).join(' ').slice(0, 2400))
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
  let planned
  if (leadNames.length >= 2) {
    planned = [q(leadNames), q([leadNames[0], ...primaryTopics.slice(0,1)]), thematic, specific]
  } else if (locations.length && concrete.length) {
    // A bare city is too broad. Search the actual article topic in that place.
    planned = [q([locations[0], concrete[0]]), q([...leadNames, ...concrete.slice(0,2)]), localityTopic, thematic, specific]
  } else if (leadNames.length) {
    planned = [q([...leadNames, ...primaryTopics.slice(0,1)]), specific, q(leadNames), thematic]
  } else {
    planned = [localityTopic, thematic, q([...primaryTopics, ...pictured]), q(headline)]
  }
  return [...new Set([manual ? q(terms(manual)) : '', ...planned].filter(x => x.length >= 3))].slice(0, 3)
}
