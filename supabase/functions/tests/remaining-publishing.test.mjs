import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {planResearchLanes,scheduledResearchPayload} from '../_shared/automationPolicy.mjs'
import {groupResearchMatches} from '../_shared/freeResearch.mjs'
import {shouldRefreshFeedExcerpt} from '../_shared/publishingFeedIntake.mjs'
const source=(id,auth)=>({id,enabled:true,usage_permission:'approved',rights_status:auth?'approved':'not_reviewed',full_text_research_allowed:auth,rights_reference:auth?'https://example.com/rights':null})
const article=(domain,n,auth=true)=>({domain,source:source(domain,auth),story:{url:'https://'+domain+'/'+n}})
test('paid research keeps one Tavily candidate and adds a distinct free-only candidate',()=>{
 const a={id:'a',original_url:'https://a.example/a'},b={id:'b',original_url:'https://b.example/b'},dupe={id:'c',original_url:a.original_url}
 const lanes=planResearchLanes([a,dupe,b],[],true)
 assert.deepEqual(lanes,[{candidate:a,paid:true},{candidate:b,paid:false}])
 assert.deepEqual(lanes.map(x=>scheduledResearchPayload(x.candidate.id,x.paid)),[{item_id:'a',allow_paid_research:true,free_only:false},{item_id:'b',allow_paid_research:false,free_only:true}])
 assert.equal(planResearchLanes([a,b],[],false).some(x=>x.paid),false)
})
test('alternate distinct article links retained for authorized publisher, RSS-only remains single',()=>{
 const a=article('a.example',1),b=article('a.example',2),c=article('a.example',3),d=article('b.example',1,false),e=article('b.example',2,false),f=article('c.example',1)
 assert.deepEqual(groupResearchMatches([a,a,b,c,d,e,f],2),[[a,b],[d]])
})
test('same truncated original RSS excerpt can grow but edited or different text cannot',()=>{
 const old='Independent publisher supplied context for a news report'
 const extra=old+' with new details in the same explicitly provided publisher description.'
 assert.equal(shouldRefreshFeedExcerpt(old,extra),true)
 assert.equal(shouldRefreshFeedExcerpt(old,'Unrelated story with completely different text even though the new paragraph is longer.'),false)
 assert.equal(shouldRefreshFeedExcerpt(old,old),false)
 assert.equal(shouldRefreshFeedExcerpt(null,extra),true)
})
test('worker sends distinct per-lane paid flags, rejected rows never seed historical research, refreshed excerpts cannot replace edited work',()=>{
 const read=name=>readFileSync(new URL('../'+name+'/index.ts',import.meta.url),'utf8')
 const worker=read('newsroom-automation-worker'),research=read('news-article-research'),intake=read('news-automation')
 assert.match(worker,/scheduledResearchPayload\(candidate.id, paid\)/)
 assert.match(research,/const groups = groupResearchMatches\(eligible,5\)/)
 assert.match(research,/\.neq\('review_status','rejected'\)/)
 assert.match(intake,/shouldRefreshFeedExcerpt\(previous.source_excerpt,sourceExcerpt\)/)
 assert.match(intake,/\.is\('reviewed_by',null\)\.is\('reviewed_at',null\)/)
 assert.match(intake,/\.eq\('research_editorial_done',false\)\.in\('research_status',\['pending','held'\]\)/)
 for(const src of [worker,research,intake,read('public-news-wire')])assert.doesNotThrow(()=>stripTypeScriptTypes(src))
})

test('new 360info research is gated on named author, canonical article and explicit article-level CC BY 4.0, never RSS-only',async()=>{
 const {info360ArticleAllowed,sourceResearchUrlAllowed,requiresArticleLicense,rankResearchEvidence}=await import('../_shared/freeResearch.mjs')
 const url='https://360info.org/example-research-article/'
 const valid={canonical:url,author:'Named researcher',notice:'Originally published under Creative Commons by 360info™.',license:'https://creativecommons.org/licenses/by/4.0/',bodyText:'A substantive original reference.'}
 assert.equal(sourceResearchUrlAllowed(url),true); assert.equal(requiresArticleLicense(url),true)
 assert.equal(info360ArticleAllowed(valid),true)
 for(const patch of [{author:''},{license:'https://creativecommons.org/licenses/by-nc/4.0/'},{notice:'Creative Commons'},{canonical:'https://wrong.example/a'},{bodyText:'Originally published by another outlet'}])assert.equal(info360ArticleAllowed({...valid,...patch}),false)
 assert.deepEqual(rankResearchEvidence([{source_id:'x',evidence_type:'approved_rss_excerpt',url,text:'word '.repeat(100)}],'https://original.example/story'),[])
})

test('all five browser publishing endpoints include the exact production origin, not a wildcard',()=>{
 const names=['news-automation','news-article-research','news-editorial-draft','news-image-search','news-image-download']
 for(const name of names){
  const src=readFileSync(new URL('../'+name+'/index.ts',import.meta.url),'utf8')
  assert.match(src,/https:\/\/prime-media-c8eefc\.netlify\.app/)
  assert.doesNotMatch(src,/'Access-Control-Allow-Origin'\s*:\s*['"]\*['"]/)
  assert.match(src,/allowedOrigins\(\)\.includes\(origin\)|const allowed = allowedOrigins\(\)/)
  assert.doesNotThrow(()=>stripTypeScriptTypes(src))
 }
})

test('research feed intake uses the same explicit summary, publication date and registered URL policy as ingestion',()=>{
 const src=readFileSync(new URL('../news-article-research/index.ts',import.meta.url),'utf8')
 assert.match(src,/excerpt: publisherFeedExcerpt\(x\)/)
 assert.match(src,/const published = feedPublicationTimestamp\(x\)/)
 assert.match(src,/resolveRegisteredArticle\(link, homepage\)/)
 assert.match(src,/parseFeed\(xml, homepage.href\)/)
})
test('targeted search uses compact headline terms rather than a long original excerpt',async()=>{
 const {tavilySearchRequest}=await import('../_shared/freeResearch.mjs')
 const event=Date.parse('2026-12-19T00:00:00Z')
 const r=tavilySearchRequest('Regional drought threatens harvest','Regional drought threatens harvest. Farmers report severe losses in several counties.',['other.example'],event,event)
 assert.equal(r.query,'regional drought threatens harvest farmers report severe')
 assert.equal(r.include_raw_content,false)
})
