import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {filterDiscoveryLeads,sourceResearchUrlAllowed,requiresArticleLicense,approvedFeedHost} from '../_shared/freeResearch.mjs'
import {approvedResearchPublisher,canExtractResearchText,evidenceWordCount,assessPublisherEvidence} from '../_shared/researchEligibility.mjs'
const src=readFileSync(new URL('../news-article-research/index.ts',import.meta.url),'utf8')
const raw=src.slice(src.indexOf('async function discoveryEvidence('),src.indexOf('// Search summaries are attributed leads'))
const fn=stripTypeScriptTypes(raw)
const event='2026-12-18T10:00:00Z'
const item={title:'Regional drought threatens harvest',source_id:'original',original_url:'https://original.example/news/1',source_published_at:event,source_excerpt:'Initial brief'}
const source={id:'alt',name:'Alternative',enabled:true,usage_permission:'approved',full_text_research_allowed:true,rights_reference:'https://alternative.example/rights',rights_status:'approved',source_type:'rss',source_homepage:'https://alternative.example',feed_url:'https://alternative.example/rss'}
const lead={provider:'tavily',url:'https://alternative.example/story',title:item.title,published_at:''}
const body=Array.from({length:150},(_,i)=>'detail'+i).join(' ')
const goodPage={title:item.title,published_at:event,words:150,cleaned:body}
const words=s=>String(s).toLowerCase().split(/\W+/).filter(Boolean)
const relevance=(s,e,t)=>{const found=words(s+' '+e),matched=t.filter(x=>found.includes(x));return {matched,score:matched.length/t.length}}
const permittedUrl=s=>{try{const u=new URL(s);return u.protocol==='https:'?u:null}catch{return null}}
const hostKey=u=>u.hostname.replace(/^www\./,'')
const publisherKey=h=>h.split('.').slice(-2).join('.')
function build({registry=[source],fetchCleanArticle=async()=>goodPage,fetchApprovedFeed=async()=>{throw new Error('feed outage')},parseFeed=()=>[]}={}){
 const deps={permittedUrl,hostKey,publisherKey,approvedFeedHost,sourceResearchUrlAllowed,requiresArticleLicense,approvedResearchPublisher,canExtractResearchText,evidenceWordCount,words,relevance,nearDuplicateEvidence:()=>false,fetchCleanArticle,fetchApprovedFeed,parseFeed,readLimited:async()=>'',textOf:String}
 const run=new Function(...Object.keys(deps),fn+';return discoveryEvidence')(...Object.values(deps))
 const q={select(){return this},eq(){return this},neq(){return this},order(){return this},limit(){return Promise.resolve({data:registry,error:null})}}
 return (leads=[lead])=>run({from:()=>q},item,leads,[])
}
test('undated candidate is metadata only and dated mismatch is excluded',()=>{
 const result=filterDiscoveryLeads([lead,{...lead,url:'https://other.example/age',published_at:'2020-01-01'}],item.title,item.original_url,Date.parse(event))
 assert.equal(result.length,1); assert.equal(result[0].published_at,''); assert.equal(result[0].kind,'discovery_only')
 assert.equal(assessPublisherEvidence(result,[source],item.source_id).ready,false)
})
test('direct article succeeds despite feed outage',async()=>{const r=await build()();assert.equal(r.length,1);assert.equal(r[0].evidence_type,'authorized_article_text')})
test('unmatched actual page title is rejected',async()=>assert.deepEqual(await build({fetchCleanArticle:async()=>({...goodPage,title:'Sports results'})})(),[]))
test('undated or out of window publisher page is rejected',async()=>{for(const date of ['', '2020-01-01']) assert.deepEqual(await build({fetchCleanArticle:async()=>({...goodPage,published_at:date})})(),[])})
test('unauthorized source is never extracted',async()=>{let count=0;const r=await build({registry:[{...source,full_text_research_allowed:false}],fetchCleanArticle:async()=>{count++;return goodPage}})();assert.equal(count,0);assert.deepEqual(r,[])})
test('exact hostname required',async()=>assert.deepEqual(await build()([{...lead,url:'https://other.alternative.example/story'}]),[]))
test('second candidate is checked when first fails',async()=>{const r=await build({fetchCleanArticle:async u=>{if(u.pathname==='/story')throw Error('bad URL');return goodPage}})([lead,{...lead,url:'https://alternative.example/second'}]);assert.equal(r[0].url,'https://alternative.example/second')})
test('feed evidence survives failed direct fetch',async()=>{const r=await build({fetchCleanArticle:async()=>{throw Error('bad article')},fetchApprovedFeed:async()=>({ok:true,headers:new Headers({'content-type':'application/rss+xml'})}),parseFeed:()=>[{url:lead.url,title:item.title,excerpt:body,published_at:event}]})();assert.equal(r[0].evidence_type,'approved_rss_excerpt')})
test('one publisher never satisfies readiness',async()=>{const r=await build()();assert.equal(assessPublisherEvidence(r,[source],item.source_id).ready,false)})
test('whole edge function TypeScript syntax can be stripped',()=>assert.ok(stripTypeScriptTypes(src).includes('Deno.serve')))
