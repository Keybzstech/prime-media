import { MIN_RELEVANCE_SCORE, scorePhotoRelevance, historicalImageQueries as buildHistoricalImageQueries } from '../../supabase/functions/_shared/scheduledPhotoDiscovery.mjs'
const stop = new Set('the a an of in on to for and or as at by from with is are was were after before over new latest news says said has have had'.split(' '))
export function imageQuery(title, context = '') {
  const decode = value => String(value || '')
    .replace(/&apos;|&#39;|&#x27;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/<[^>]*>/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
  const words = `${decode(title)} ${decode(context)}`
    .match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || []
  const seen = new Set()
  const unique = words.filter(word => {
    const key = word.toLocaleLowerCase()
    if (word.length < 3 || stop.has(key) || /^\d{5,}$/.test(word) || seen.has(key)) return false
    seen.add(key)
    return true
  })
  const strong = unique.filter(word =>
    (word.length > 1 && word === word.toLocaleUpperCase() && /[A-Z]/.test(word)) ||
    /\d/.test(word) || /^[\p{Lu}]/u.test(word)
  )
  // Prioritise named entities from the headline, then add location, event,
  // institution and subject context supplied by the newsroom record.
  const headlineWords = decode(title).match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || []
  const headlineSet = new Set(headlineWords.map(word => word.toLocaleLowerCase()))
  const ordered = [
    ...strong.filter(word => headlineSet.has(word.toLocaleLowerCase())),
    ...unique.filter(word => headlineSet.has(word.toLocaleLowerCase()) && !strong.includes(word)),
    ...strong.filter(word => !headlineSet.has(word.toLocaleLowerCase())),
    ...unique.filter(word => !headlineSet.has(word.toLocaleLowerCase()) && !strong.includes(word))
  ]
  return [...new Set(ordered.map(word => word.toLocaleLowerCase()))].slice(0, 14).join(' ').slice(0, 180)
}


// Use the same query builder as the scheduled Edge Function so browser and
// production recovery cannot drift into different search/relevance behaviour.
export function historicalImageQueries(article = {}) {
  return buildHistoricalImageQueries(article)
}

export async function discoverHistoricalImageCandidates(article, options = {}) {
  // Pass the complete article into each provider parser. The query is for
  // retrieval; relevance must be scored against the actual story, not against
  // the shortened search string.
  const searchCommons = options.searchCommons ||
    ((query, story) => searchImages(query, fetch, story))
  const searchOpen = options.searchOpenverse ||
    ((query, story) => searchOpenverse(query, fetch, story))
  const queries = historicalImageQueries(article)

  if (!queries.length) {
    return { queries: [], candidates: [], providerErrors: [] }
  }

  const collected = []
  const providerErrors = []

  for (const query of queries) {
    const results = await Promise.allSettled([
      searchCommons(query, article),
      searchOpen(query, article)
    ])

    const groups = []
    if (results[0].status === 'fulfilled') {
      groups.push(results[0].value.map(candidate => ({
        ...candidate,
        provider: 'Wikimedia Commons'
      })))
    } else {
      providerErrors.push(`Wikimedia Commons: ${results[0].reason?.message || 'search failed'}`)
    }

    if (results[1].status === 'fulfilled') {
      groups.push(results[1].value.map(candidate => ({
        ...candidate,
        provider: 'Openverse'
      })))
    } else {
      providerErrors.push(`Openverse: ${results[1].reason?.message || 'search failed'}`)
    }

    collected.push(...groups)
    const merged = combineCandidates(collected)
    const usableCount = merged.filter(candidate =>
      candidate.usable &&
      Number(candidate.score) >= MIN_RELEVANCE_SCORE &&
      publicHttps(candidate.url) &&
      publicHttps(candidate.page)
    ).length

    // Stop early when the first search has yielded a useful review set.
    if (usableCount >= 6) break
  }

  const candidates = combineCandidates(collected)
    .filter(candidate =>
      candidate.usable &&
      Number(candidate.score) >= MIN_RELEVANCE_SCORE &&
      publicHttps(candidate.url) &&
      publicHttps(candidate.page) &&
      verifiedLicense(candidate.licence, candidate.licenceUrl)
    )
    .slice(0, 12)

  return { queries, candidates, providerErrors }
}

function safe(value, host) { try { const u=new URL(value); return u.protocol==='https:' && u.hostname===host && !u.username && !u.password ? u.href : '' } catch { return '' } }
function plain(value) { return String(value||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim().slice(0,500) }
export function candidates(payload, query, article = { title: query }) {
 const tokens=String(query).toLowerCase().split(/\s+/).filter(x=>x.length>2&&!stop.has(x))
 return (payload?.query?.pages||[]).flatMap(p=>{
 const i=p.imageinfo?.[0], m=i?.extmetadata||{}; if(!i || !['image/jpeg','image/png','image/webp'].includes(i.mime)) return []
 const url=safe(i.url,'upload.wikimedia.org'), thumb=safe(i.thumburl,'upload.wikimedia.org'), page=safe(i.descriptionurl,'commons.wikimedia.org'); if(!url||!thumb||!page||!Number.isFinite(i.width)||!Number.isFinite(i.height))return []
 const title=plain(p.title?.replace(/^File:/,'')), description=plain(m.ImageDescription?.value), licence=plain(m.LicenseShortName?.value), author=plain(m.Artist?.value), licenceUrl=safe(m.LicenseUrl?.value,'creativecommons.org')
 const score=scorePhotoRelevance(article,title,description)
 if(score<MIN_RELEVANCE_SCORE)return []
 return [{id:p.pageid,title,description,url,thumb,page,width:i.width,height:i.height,licence,author,licenceUrl,score,date:plain(m.DateTimeOriginal?.value),usable:(licence==='Public domain'||licence==='CC0 1.0'||!!author) && verifiedLicense(licence,licenceUrl)}]
 }).sort((a,b)=>Number(b.width>=1200)-Number(a.width>=1200)||b.score-a.score||b.width-a.width).slice(0,24)
}
let nextManualProviderRequestAt = 0
let manualProviderQueue = Promise.resolve()
const MANUAL_PROVIDER_INTERVAL_MS = 1200
const MAX_MANUAL_RETRY_AFTER_MS = 60000

async function waitForManualProviderSlot() {
 let release = () => {}
 const previous = manualProviderQueue
 manualProviderQueue = new Promise(resolve => { release = resolve })
 await previous
 try {
  const wait = Math.max(0, nextManualProviderRequestAt - Date.now())
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait))
  nextManualProviderRequestAt = Date.now() + MANUAL_PROVIDER_INTERVAL_MS
 } finally {
  release()
 }
}

function retryAfterMilliseconds(value) {
 if (!value) return null
 const seconds = Number(String(value).trim())
 if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000)
 const date = Date.parse(value)
 return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

async function fetchProviderJson(url, provider, fetcher) {
 let lastError
 for (let attempt=1;attempt<=3;attempt++) {
  await waitForManualProviderSlot()
  let response
  try {
   response=await fetcher(url,{credentials:'omit',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Accept:'application/json'}})
  } catch(error) {
   lastError=error
   const message=String(error?.message||error)
   const retryable=/fetch failed|failed to fetch|network|timeout|timed out|connection|dns|temporarily unavailable/i.test(message)
   if(!retryable||attempt===3)throw Error(`${provider} unavailable after ${attempt} attempt(s): ${message}`)
   await new Promise(resolve=>setTimeout(resolve,Math.min(8000,attempt*attempt*1200)))
   continue
  }

  if(response.ok) {
   try { return await response.json() }
   catch(error) { throw Error(`${provider} returned invalid JSON: ${String(error?.message||error)}`) }
  }

  const retryable=[408,425,429].includes(response.status)||response.status>=500
  if(!retryable||attempt===3) {
   await response.body?.cancel?.().catch(()=>undefined)
   throw Error(`${provider} HTTP ${response.status}${response.status===429?' (rate limited)':''}`)
  }

  const retryAfter=retryAfterMilliseconds(response.headers.get('retry-after'))
  await response.body?.cancel?.().catch(()=>undefined)
  if(retryAfter!==null&&retryAfter>MAX_MANUAL_RETRY_AFTER_MS) {
   throw Error(`${provider} HTTP ${response.status}; retry deferred for ${Math.ceil(retryAfter/1000)} seconds by Retry-After.`)
  }
  await new Promise(resolve=>setTimeout(resolve,retryAfter??Math.min(8000,attempt*attempt*1200)))
 }
 throw lastError||Error(`${provider} request failed`)
}

export async function searchImages(query, fetcher=fetch, article={title:query}) {
 const q=String(query||'').trim().slice(0,180); if(q.length<3)throw new Error('Enter a subject or location to search.')
 const params=new URLSearchParams({action:'query',generator:'search',gsrsearch:q,gsrnamespace:'6',gsrlimit:'48',prop:'imageinfo',iiprop:'url|size|mime|extmetadata',iiurlwidth:'400',iiextmetadatafilter:'Artist|LicenseShortName|LicenseUrl|ImageDescription|DateTimeOriginal',format:'json',formatversion:'2',origin:'*'})
 const data=await fetchProviderJson('https://commons.wikimedia.org/w/api.php?'+params,'Commons',fetcher); if(data.error)throw new Error(data.error.info||'Commons search failed'); return candidates(data,q,article)
}
export function publicHttps(value) {
 try {const u=new URL(String(value||'').trim()); const h=u.hostname.toLowerCase(); if(u.protocol!=='https:'||u.username||u.password||u.port||!h.includes('.')||/^[\d.]+$/.test(h)||h.endsWith('.')||/\.(localhost|local|internal|test|invalid|lan|home|onion)$/.test(h)||u.href.length>2000)return '';return u.href}catch{return ''}
}
export function licenseLabel(kind,version='4.0') {
 const v=String(version); if(kind==='pdm')return ['Public domain','https://creativecommons.org/publicdomain/mark/1.0/']; if(kind==='cc0')return ['CC0 1.0','https://creativecommons.org/publicdomain/zero/1.0/']; if(!['by','by-sa'].includes(kind)||!['1.0','2.0','2.5','3.0','4.0'].includes(v))return ['',''];return [`CC ${kind.toUpperCase()} ${v}`,`https://creativecommons.org/licenses/${kind}/${v}/`]
}
export function verifiedLicense(label,url) {
 const raw=String(label||'').trim(); if(raw==='Public domain'&&!url)return true; const match=raw.match(/^CC (BY|BY-SA) (1\.0|2\.0|2\.5|3\.0|4\.0)$/i); const expected=match?licenseLabel(match[1].toLowerCase(),match[2]):raw==='CC0 1.0'?licenseLabel('cc0'):raw==='Public domain'?licenseLabel('pdm'):null; return !!expected && publicHttps(url)===expected[1]
}
export function openverseCandidates(payload,article={title:''}) {
 return (Array.isArray(payload?.results)?payload.results:[]).flatMap(x=>{
  if(x.mature===true||x.category!=='photograph')return []
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(x.id||'')))return []
  if(!['image/jpeg','image/png','image/webp'].includes(String(x.mimetype||'').toLowerCase()))return []
  const url=publicHttps(x.url),page=publicHttps(x.foreign_landing_url),thumb=publicHttps(x.thumbnail)
  const author=plain(x.creator),title=plain(x.title)||'Untitled photograph'
  const [licence,licenceUrl]=licenseLabel(String(x.license||'').toLowerCase(),x.license_version)
  const declaredLicence=publicHttps(x.license_url)
  const width=Number(x.width)||0,height=Number(x.height)||0
  const description=plain(x.description)
  const score=scorePhotoRelevance(article,title,description)
  if(!url||!page||!licence||declaredLicence!==licenceUrl||!verifiedLicense(licence,licenceUrl))return []
  if(score<MIN_RELEVANCE_SCORE||width<800||height<400||width*height>40000000)return []
  if(!['Public domain','CC0 1.0'].includes(licence)&&!author)return []
  return [{id:'ov-'+x.id,title,description,url,page,thumb:thumb&&new URL(thumb).hostname==='api.openverse.org'?thumb:'',author,licence,licenceUrl,width,height,provider:'Openverse',score,usable:true,kind:'licensed_candidate',requires_review:true}]
 })
}
export async function searchOpenverse(q,fetcher=fetch,article={title:q}){const params=new URLSearchParams({q:String(q).trim().slice(0,180),page_size:'20',category:'photograph',license:'by,by-sa,cc0,pdm',mature:'false'});return openverseCandidates(await fetchProviderJson('https://api.openverse.org/v1/images/?'+params,'Openverse',fetcher),article)}
export function combineCandidates(groups){const seen=new Set();return groups.flat().filter(c=>{if(!c?.usable||Number(c.score)<MIN_RELEVANCE_SCORE||!publicHttps(c.url)||!publicHttps(c.page)||seen.has(c.url))return false;seen.add(c.url);return true}).sort((a,b)=>Number(b.usable)-Number(a.usable)||Number(b.width>=1200)-Number(a.width>=1200)||Number(b.width>0&&b.width>=b.height)-Number(a.width>0&&a.width>=a.height)||(b.score||0)-(a.score||0)).slice(0,40)}
export function externalCandidate(form) {
  const title = plain(form.title || '')
  const author = plain(form.author || '')

  const rawUrl = String(form.url || '').trim()
  const rawPage = String(form.page || '').trim()

  const url = rawUrl ? publicHttps(rawUrl) : ''
  const page = rawPage ? publicHttps(rawPage) : ''

  const width = Number(form.width)
  const height = Number(form.height)

  const kind = String(form.kind || '').trim()

  const details = kind
    ? licenseLabel(kind, form.version)
    : ['', '']

  const licence = details[0]
  const licenceUrl = details[1]

  if (!title) {
    throw Error('Enter a photograph title.')
  }

  if (rawUrl && !url) {
    throw Error('Original image URL must be valid HTTPS.')
  }

  if (rawPage && !page) {
    throw Error('Source page must be valid HTTPS.')
  }

  if (kind && !verifiedLicense(licence, licenceUrl)) {
    throw Error('Unsupported photograph licence.')
  }

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 100000 ||
    height > 100000
  ) {
    throw Error('Valid image dimensions are required.')
  }

  if (
    page &&
    /(^|\.)(pinterest\.[a-z.]+|google\.[a-z.]+)$/.test(
      new URL(page).hostname
    )
  ) {
    throw Error('Use the original creator or publisher page.')
  }

  const usable = Boolean(
    url &&
    page &&
    (author || licence === 'Public domain' || licence === 'CC0 1.0') &&
    licence &&
    verifiedLicense(licence, licenceUrl)
  )

  return {
    id: 'manual-' + (url || title + '-' + width + 'x' + height),
    title,
    author,
    url,
    page,
    licence,
    licenceUrl,
    width,
    height,
    provider: 'External image',
    usable
  }
}export function imageNote(c,context){const noAttributionRequired=['Public domain','CC0 1.0'].includes(String(c?.licence||''));if(!c?.usable||!['Event photograph','File / illustrative photograph'].includes(context)||!publicHttps(c.url)||!publicHttps(c.page)||(!noAttributionRequired&&!c.author)||!verifiedLicense(c.licence,c.licenceUrl))throw Error('Select a candidate with compatible licence metadata and specify context.');const clean=v=>String(v||'').replace(/[\r\n]+/g,' ').trim();return ['[PHOTO PLAN — editor checked; not attached]',`Image context: ${context}`,`File: ${clean(c.title)}`,`Original image: ${c.url}`,`Source page: ${c.page}`,`Credit: ${clean(c.author)||'Creator not identified in source metadata'}`,`Licence: ${c.licence}${c.licenceUrl?' — '+c.licenceUrl:''}`,`Resolution: ${c.width} × ${c.height}`,'Editor must preserve any applicable attribution, check all restrictions and label file photos accurately when attaching in Articles.'].join('\n')}
export function searchLinks(q){const x=encodeURIComponent(String(q||'').trim());return [['Google Images','https://www.google.com/search?tbm=isch&q='+x],['Pinterest','https://www.pinterest.com/search/pins/?q='+x],['Wikimedia Commons','https://commons.wikimedia.org/w/index.php?title=Special:MediaSearch&type=image&search='+x],['Openverse','https://openverse.org/search/image?q='+x],['Pexels','https://www.pexels.com/search/'+x+'/'],['Unsplash','https://unsplash.com/s/photos/'+x]]}
