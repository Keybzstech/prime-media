import { test } from 'node:test'
import assert from 'node:assert/strict'
import { newsPhotoQueries } from '../supabase/functions/_shared/photoQueryPlan.mjs'
import { cataloguePayloadError,isCatalogueOverload,commonsSearchPageIds,rankPhotoLeads,discoverPhotoLeads,candidates,photoRecoveryProviders } from '../supabase/functions/_shared/scheduledPhotoDiscovery.mjs'
const query = (title, extra={}) => newsPhotoQueries({title,...extra})
test('city and concrete subject outrank generic question wording',()=>{
  const result=query('I earn Sh140,000 monthly; should I take an apartment mortgage in Nairobi?')
  assert.equal(result[0],'nairobi apartment mortgage')
  assert.ok(result.some(x=>x.includes('mortgage')))
  assert.ok(!result.some(x=>/earn|monthly|should|take/.test(x)))
})
test('Eldoret marathon chooses place plus sport instead of obscure name alone',()=>{
  assert.equal(query('Sisibo marathon launched in Eldoret as organisers announce prizes')[0],'eldoret marathon')
})
test('hyphenated names become distinct search terms',()=>{
  assert.equal(query('Inside Ruto-Oburu push for joint manifesto')[0],'ruto oburu')
})
test('query cap and deduplication preserved',()=>{
  const result=query('Kenya school healthcare students Nairobi hospital')
  assert.ok(result.length<=3); assert.equal(result.length,new Set(result).size)
})
test('vision cannot introduce a name or topic missing from story',()=>{
  const result=query('Nairobi apartment mortgage',{vision_description:'John Smith standing beside a football stadium'})
  assert.ok(!result.join(' ').match(/smith|football|stadium/))
})
test('manual search retains first position',()=>{
  assert.equal(newsPhotoQueries({title:'Eldoret marathon'},'Kenya athletics')[0],'kenya athletics')
})
const busy={'error-keys':['cirrussearch-too-busy-error'],errorKey:'rest-search-error',messageTranslations:{en:'Search is currently too busy. Please try again later.'}}
test('REST HTTP 500 overload recognised and correctly distinguished from unrelated errors',()=>{
  assert.equal(isCatalogueOverload(cataloguePayloadError(busy)),true)
  assert.equal(isCatalogueOverload(cataloguePayloadError({error:{code:'maxlag'}})),true)
  assert.equal(isCatalogueOverload(cataloguePayloadError({error:{code:'badvalue'}})),false)
  assert.equal(cataloguePayloadError({pages:[]}), '')
})
test('missing thumbnail MIME does not drop valid file ids; only supported raster file titles accepted',()=>{
  assert.deepEqual(commonsSearchPageIds({pages:[{id:1,title:'File:Nairobi.jpg',thumbnail:null},
    {id:2,title:'File:School.png',thumbnail:{mimetype:'image/png'}},
    {id:3,title:'Category:Kenya'}, {id:4,title:'File:Diagram.svg'}, {id:5,title:'File:Video.webm'},
    {id:6,title:'File:Bad.jpeg',thumbnail:{mimetype:'video/mp4'}}]}),['1','2'])
})
test('direct metadata candidates rank ahead of illustrative while invalid licences remain excluded',()=>{
  const base={url:'https://example.org/a.jpg',page:'https://example.org/a',usable:true,width:1200}
  const rows=rankPhotoLeads([[{...base,id:'i',score:99,match_type:'illustrative'},
    {...base,id:'d',url:'https://example.org/b.jpg',score:15,match_type:'direct'},
    {...base,id:'x',url:'https://example.org/c.jpg',score:100,usable:false,match_type:'direct'}]])
  assert.deepEqual(rows.map(x=>x.id),['d','i'])
})
test('unsupported licences and low resolution are still not usable',()=>{
  const row={pageid:7,title:'File:Nairobi apartment mortgage.jpg',imageinfo:[{mime:'image/jpeg',width:1200,height:800,url:'https://upload.wikimedia.org/a.jpg',thumburl:'https://upload.wikimedia.org/thumb/a.jpg',descriptionurl:'https://commons.wikimedia.org/wiki/File:A.jpg',extmetadata:{LicenseShortName:{value:'CC BY-NC 4.0'},LicenseUrl:{value:'https://creativecommons.org/licenses/by-nc/4.0/'},Artist:{value:'Author'}}}]}
  assert.ok(candidates({query:{pages:[row]}},'nairobi apartment',{title:'Nairobi apartment mortgage'}).every(c=>!c.usable))
  row.imageinfo[0].width=100
  assert.equal(candidates({query:{pages:[row]}},'nairobi apartment',{title:'Nairobi apartment mortgage'}).length,0)
})
test('a busy provider stops after one HTTP 500, not three retries',async()=>{
  let calls=0
  const transport=async()=>{calls++;return new Response(JSON.stringify(busy),{status:500,headers:{'Content-Type':'application/json'}})}
  const result=await discoverPhotoLeads({title:'Nairobi apartment mortgage'},transport,{providerNames:['Wikimedia Commons']})
  assert.equal(calls,1); assert.equal(result.status,'unavailable')
  assert.match(result.providers['Wikimedia Commons'].error,/overloaded|rate limited/i)
})
test('scheduled photo discovery runs only one focused query per provider',async()=>{
  const calls=[]
  const transport=async(url,init={})=>{
    calls.push(String(url))
    if(String(url).includes('/w/rest.php/v1/search/page')) return new Response(JSON.stringify({pages:[]}),{status:200,headers:{'Content-Type':'application/json'}})
    if(String(url).includes('api.openverse.org')) return new Response(JSON.stringify({results:[]}),{status:200,headers:{'Content-Type':'application/json'}})
    throw new Error('Unexpected photo provider request')
  }
  const result=await discoverPhotoLeads({title:'Nairobi apartment mortgage'},transport,{maxQueries:1,maxAttempts:1,timeoutMs:8000})
  assert.equal(result.queries.length,1)
  assert.equal(calls.length,2)
})
test('scheduled photo discovery caps provider queries, retries and timeouts',async()=>{
  const calls=[]
  const transport=async(url,init={})=>{
    const value=String(url)
    calls.push({url:value,signal:init.signal})
    if(value.includes('/w/rest.php/v1/search/page')) return new Response(JSON.stringify({pages:[{id:1,title:'File:Nairobi.jpg',thumbnail:{mimetype:'image/jpeg'}}]}),{status:200,headers:{'Content-Type':'application/json'}})
    if(value.includes('/w/api.php?') || value.includes('api.openverse.org')) throw new Error('network timeout')
    throw new Error('Unexpected photo provider request')
  }
  const result=await discoverPhotoLeads({title:'Nairobi apartment mortgage'},transport,{maxQueries:1,maxAttempts:1,timeoutMs:12000})
  assert.equal(result.queries.length,1)
  assert.equal(calls.length,3)
  assert.ok(calls.every(call=>call.signal))
  assert.equal(result.providers['Wikimedia Commons'].status,'unavailable')
  assert.equal(result.providers.Openverse.status,'unavailable')
})
test('recovery does not re-query a successful provider during unavailable-provider window',()=>{
  const now=Date.now()
  assert.deepEqual(photoRecoveryProviders(['Wikimedia Commons','Openverse'],{status:'unavailable',providers:{'Wikimedia Commons':{status:'success'},Openverse:{status:'unavailable'}}},new Date(now-31*60_000).toISOString(),now),['Openverse'])
})
