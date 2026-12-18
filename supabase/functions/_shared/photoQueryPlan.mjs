const noise = new Set(
  `the and for from with into over after before says said
   plans planned plan end ends ending new latest still mind
   his her their its this that these those how why what when
   where who about report reports news bbc cnn reuters
   announces announced launches launched
   image images photo photograph photos picture pictures
   img screenshot shutterstock getty jpg jpeg png webp
   original large thumbnail small media width height file
   upload content assets static default`.split(/\s+/)
)

function terms(value) {
  return (String(value || '').normalize('NFKC')
    .match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || [])
    .map(x => x.replace(/[’']s$/i, ''))
    .filter(x =>
      !noise.has(x.toLowerCase()) &&
      (x.length >= 3 || /^[A-Z]{2}$/.test(x)) &&
      !/\d/.test(x) &&
      !/^[a-f0-9]{10,}$/i.test(x)
    )
}

function unique(values, limit = 4) {
  return [...new Set(values.map(x => x.toLowerCase()))]
    .slice(0, limit)
}

export function newsPhotoQueries(item = {}, manual = '') {

  const headline = terms(item.title)

  const named = headline.filter(x => /^[\p{Lu}]/u.test(x))

  const names = named.filter(x => x.length > 2)

  const topics = headline.filter(x => !named.includes(x))

  const hints = (
    Array.isArray(item.source_images)
      ? item.source_images : []
  ).slice(0, 3).flatMap(entry => {

    const source = typeof entry === 'string'
      ? { url: entry } : entry || {}

    let filename = ''

    try {
      filename = decodeURIComponent(
        new URL(source.url || source.src || source.image_url)
          .pathname.split('/').pop() || ''
      ).replace(/[-_.]+/g, ' ')
    } catch {}

    return terms([
      source.title,
      source.description,
      source.alt,
      filename
    ].filter(Boolean).join(' '))
  })

  const visionNoise = new Set([
    'shows','features','visible','people','group',
    'appears','standing','positioned','background',
    'foreground','wearing','picture','person','image'
  ])

  const visual = terms(item.vision_description)
    .filter(word => !visionNoise.has(word.toLowerCase()))

  const anchor = names.length
    ? names.slice(0, 2)
    : named.length
      ? named.slice(0, 2)
      : headline.slice(0, 2)

  const q = values => unique(values, 4).join(' ')

  return [...new Set([
    manual ? q(terms(manual)) : '',
    visual.length ? q([...anchor, ...visual, ...topics]) : '',
    q([...anchor, ...topics, ...named]),
    q([...anchor, ...hints, ...topics]),
    q([...anchor, ...topics.slice(0, 1)]),
    q(headline.slice(0, 3))
  ].filter(x => x.length >= 3))].slice(0, 3)
}