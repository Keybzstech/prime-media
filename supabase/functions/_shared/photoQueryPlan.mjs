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
const geography = new Set(`kenya bungoma nairobi eldoret mombasa kisumu nakuru meru machakos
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
  return [...new Set(values.map(x => String(x || '').trim().toLowerCase()).filter(Boolean))].slice(0, limit)
}
export function newsPhotoQueries(item = {}, manual = '') {
  const headline = terms(item.title)
  const contextText = [
    item.category, item.location, item.tags, item.source_excerpt, item.sourceExcerpt,
    item.source_full_text, item.sourceFullText, item.body, item.summary, item.excerpt
  ].flatMap(v => Array.isArray(v) ? v : [v]).filter(Boolean).join(' ').slice(0, 12000)
  const context = terms(contextText.slice(0, 2400))
  const q = values => unique(values, 5).join(' ')
  const locations = headline.filter(x => geography.has(x.toLowerCase()))
  const contextLocations = context.filter(x => geography.has(x.toLowerCase()))
  const named = headline.filter(x => /^[\p{Lu}]/u.test(x) && !geography.has(x.toLowerCase()) && !visualTopics.has(x.toLowerCase()))
  const topics = headline.filter(x => !named.includes(x) && !locations.includes(x))
  const concrete = topics.filter(x => visualTopics.has(x.toLowerCase()))
  const contextConcrete = context.filter(x => visualTopics.has(x.toLowerCase()))
  const primaryTopics = concrete.length ? concrete : topics
  const storyWords = new Set([...headline, ...context].map(x => x.toLowerCase()))
  const pictured = terms(item.vision_description).filter(x =>
    storyWords.has(x.toLowerCase()) && visualTopics.has(x.toLowerCase()))

  // Extract article-grounded proper names from the complete source text. These
  // names are safe search hints because they occur in the article, not solely
  // in the photograph description.
  const rawNames = contextText.match(/\b[A-Z][a-z]{2,}(?:\s+[A-Z][a-z]{2,}){1,3}\b/g) || []
  const ignoredNames = new Set(['commission', 'report', 'survey', 'friday', 'saturday', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'officer commanding station'])
  const contextNames = [...new Set(rawNames.map(value =>
    value.replace(/^(?:The|A|An)\s+/,'').replace(/^(?:(?:EACC\s+)?CEO|Commission CEO|Manager)\s+/i,'').trim()
  ).filter(value => {
    const lower = value.toLowerCase()
    return value.split(/\s+/).length >= 2 && !ignoredNames.has(lower) &&
      !/^(audio by|join the|have your|no comments)/i.test(lower)
  }))]

  const personNames = contextNames.filter(value =>
    !/\b(service|county|survey|commission|national|police|department|authority|agency|forum|financial|gender)\b/i.test(value))
  const leadNames = named.slice(0, 2)
  const person = personNames[0] || ''
  const visualAllow = new Set([
    'man','woman','person','portrait','headshot','suit','tie','office','desk','chair',
    'window','bookshelf','meeting','microphone','press','conference','uniform',
    'vehicle','road','checkpoint','highway','police','officer','motorist','motorists'
  ])
  const visualWords = String(item.vision_description || '').toLowerCase()
    .match(/[\p{L}][\p{L}-]{2,}/gu) || []
  const visualDescriptors = [...new Set(visualWords.filter(word => visualAllow.has(word)))].slice(0, 3)

  const sourceContext = [item.title, contextText].join(' ').slice(0, 12000).toLowerCase()
  const mappedQueries = []
  if (/\b(paralegals?|legal aid|grassroots)\b/.test(sourceContext)) mappedQueries.push(/\bbrazil\b/.test(sourceContext) ? 'community legal aid Brazil' : 'community paralegal training', 'grassroots legal aid workers')
  if (/\b(food labels?|nutrition labels?|packaging)\b/.test(sourceContext)) mappedQueries.push('nutrition labels food packaging', 'front of package food labels', 'food warning labels supermarket')
  if (/\b(data cent(?:er|re)s?|server racks?)\b/.test(sourceContext)) {
    mappedQueries.push('data center server racks', 'data center cooling facility')
    if (/\b(protest|demonstration)\b/.test(sourceContext)) mappedQueries.push('community protest data center')
  }

  const visualQuery = visualDescriptors.length && (person || leadNames.length)
    ? q([person, ...leadNames.slice(0,1), ...visualDescriptors.slice(0,2)]) : ''
  const identityQuery = person || leadNames.length ? q([...leadNames, person]) : ''
  const topicQuery = q([...locations.slice(0,1), ...(!locations.length ? contextLocations.slice(0,1) : []), ...primaryTopics.slice(0,2), ...contextConcrete.slice(0,1)])
  const country = contextLocations.find(value => ['kenya','uganda','tanzania','rwanda','burundi','south sudan','somalia','ethiopia'].includes(value.toLowerCase())) || (/(?:\bkenya\b|\bkenyan\b)/i.test(contextText) ? 'kenya' : contextLocations[0] || '')
  const localityQuery = q([country, ...primaryTopics.slice(0,2), ...contextConcrete])
  const planned = concrete.length || locations.length
    ? [visualQuery, topicQuery, ...mappedQueries, localityQuery, identityQuery, q(headline)]
    : [visualQuery, identityQuery, ...mappedQueries, topicQuery, localityQuery, q(headline)]
  return [...new Set([manual ? q(terms(manual)) : '', ...planned].filter(x => x.length >= 3))].slice(0, 3)
}
