import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {chooseAutomatedDraftAction,rankResearchQueueCandidates,selectResearchBatch} from '../_shared/automationPolicy.mjs'
import {tavilySearchRequest,tavilySearchHosts,approvedFeedHost,independentPublisherKey,rssEvidenceReady} from '../_shared/freeResearch.mjs'
import {resolveRegisteredArticle,publisherFeedExcerpt,feedPublicationTimestamp} from '../_shared/publishingFeedIntake.mjs'
import {calculateAutomationRunStatus} from '../_shared/automationRunStatus.mjs'
const root='https://example.com'
const source=(id,host,authorized=false)=>({id,source_homepage:'https://'+host,enabled:true,usage_permission:'approved',source_type:'rss',rights_status:authorized?'approved':'not_reviewed',full_text_research_allowed:authorized,rights_reference:authorized?'https://'+host+'/rights':null})
const now=Date.parse('2026-12-20T02:00:00Z'),event=now-86400000
const title='Regional drought threatens harvest'
test('run-budget deferrals are partial work, not failed runs',()=>{
 assert.equal(calculateAutomationRunStatus({run_budget_deferred:1}), 'partial')
 assert.equal(calculateAutomationRunStatus({errors:['unexpected failure']}), 'failed')
 assert.equal(calculateAutomationRunStatus({run_budget_deferred:1,research_ready:1}), 'partial')
})

test('automatic mode cannot generate a one-source draft, manual mode can',()=>{
 const item={full_text_permission:'approved',source_full_text:'a'.repeat(800)}
 assert.equal(chooseAutomatedDraftAction('automatic',item),null)
 assert.equal(chooseAutomatedDraftAction('manual',item),'generate_article_draft')
})
test('search has a bounded event-date window and remains one basic request',()=>{
 const r=tavilySearchRequest(title,'',['other.example'],event,now)
 assert.equal(r.start_date,'2026-12-16');assert.equal(r.end_date,'2026-12-21')
 assert.equal(r.topic,'news');assert.equal(r.search_depth,'basic');assert.equal(r.include_raw_content,false)
 assert.equal(tavilySearchRequest(title,'',['other.example'],NaN,now),null)
 assert.equal(tavilySearchRequest(title,'',['other.example'],now+3600000,now),null)
})
test('approved RSS-only publishers remain metadata discovery hosts without authorizing extraction',()=>{
 const sources=[source('a','a.example',true),source('b','b.example',false),source('c','c.example',true),{...source('d','d.example',true),rights_status:'revoked'}]
 assert.deepEqual(tavilySearchHosts(sources,root,'original'),['a.example','b.example','c.example'])
 const existing=[{url:'https://a.example/news/1',evidence_type:'authorized_article_text',text:Array(280).fill('evidence').join(' ')}]
 assert.deepEqual(tavilySearchHosts(sources,root,'original',existing),['b.example','c.example'])
})
test('BBC exact public feed alias is accepted but unrelated article hosts stay rejected',()=>{
 assert.equal(approvedFeedHost('https://feeds.bbci.co.uk/news/world/africa/rss.xml','https://www.bbc.co.uk/news/world/africa'),true)
 assert.equal(approvedFeedHost('https://evil.bbci.co.uk/news/world/africa/rss.xml','https://www.bbc.co.uk'),false)
 assert.equal(approvedFeedHost('https://feeds.bbci.co.uk/unrelated','https://www.bbc.co.uk'),false)
 assert.equal(resolveRegisteredArticle('https://feeds.bbci.co.uk/news/world/africa/rss.xml','https://www.bbc.co.uk'),null)
})
test('media group siblings cannot satisfy the two-publisher independent gate',()=>{
 assert.equal(independentPublisherKey('www.rfi.fr'),independentPublisherKey('www.france24.com'))
 assert.equal(independentPublisherKey('bbc.co.uk'),independentPublisherKey('bbc.com'))
 const entries=['rfi.fr','france24.com'].map((h,i)=>({url:'https://www.'+h+'/news',source_id:String(i),evidence_type:'approved_rss_excerpt',text:Array.from({length:160},(_,j)=>'evidence'+i+'word'+j).join(' ')}))
 assert.equal(rssEvidenceReady(entries,root),false)
})
test('RSS intake preserves an explicit longer excerpt but never uses content:encoded as unrestricted evidence',()=>{
 const summary='evidence '.repeat(150)
 assert.ok(publisherFeedExcerpt({description:summary}).length>600)
 assert.equal(publisherFeedExcerpt({'content:encoded':'private full article text'}),'')
 assert.equal(publisherFeedExcerpt({description:'<script>untrusted()</script><p>news</p>'}),'news')
})
test('relative article URLs resolve only to the exact registered publisher',()=>{
 assert.equal(resolveRegisteredArticle('/news/1','https://www.example.com'), 'https://www.example.com/news/1')
 assert.equal(resolveRegisteredArticle('https://another.example/news/1','https://www.example.com'),null)
 assert.equal(resolveRegisteredArticle('//news.example.com/news/1','https://www.example.com'),null)
})
test('modified or future-date metadata cannot masquerade as a published timestamp',()=>{
 assert.ok(Number.isNaN(feedPublicationTimestamp({updated:'2026-12-20T12:00:00Z'})))
 assert.equal(feedPublicationTimestamp({pubDate:'2026-12-19T00:00:00Z'}),Date.parse('2026-12-19T00:00:00Z'))
})
test('queue ranking prefers a story with two independent potential corroborating publishers',()=>{
 const sources=[source('origin','origin.example'),source('x','x.example',true),source('y','y.example'),source('z','z.example',true)]
 const row=(id,source_id,title,source_excerpt)=>({id,source_id,title,source_excerpt,original_url:'https://'+source_id+'.example/news/'+id,source_published_at:new Date(event).toISOString()})
 const drought=row('1','origin',title,'a')
 const other=row('2','z','Different sporting fixture result','b')
 const history=[row('3','x',title,'short'),row('4','y',title,'independent '.repeat(40))]
 const ranked=rankResearchQueueCandidates([other,drought],history,sources,{automatic:true})
 assert.equal(ranked[0].id,'1')
 assert.equal(selectResearchBatch(ranked,[],true).length,1)
})
test('continuation and photo desk execute before new research; automatic photo lanes filter by evidence',()=>{
 const worker=readFileSync(new URL('../newsroom-automation-worker/index.ts',import.meta.url),'utf8')
 assert.ok(worker.indexOf('// Continue one researched brief')<worker.indexOf('// Research one fresh and one older'))
 assert.ok(worker.indexOf('// Retry imports for previously discovered leads')<worker.indexOf('// Research one fresh and one older'))
 assert.match(worker,/settings.publishing_mode\s*===\s*'automatic'\s*\?\s*photoBase\(\)\.eq\('research_status',\s*'candidate_ready'\)/)
 assert.match(worker,/if \(settings.publishing_mode === 'manual'\) \{/)
 assert.match(worker,/mergedLeads\.slice\(0,1\)/)
 assert.match(worker,/maxQueries:\s*1/)
 assert.match(worker,/maxAttempts:\s*1/)
 assert.match(worker,/timeoutMs:\s*8000/)
 assert.match(worker,/AbortSignal\.timeout\(12000\)/)
 assert.match(worker,/const RESEARCH_ENDPOINT_TIMEOUT_MS = 35_000/)
  assert.match(worker,/const RESEARCH_START_MIN_REMAINING_MS = 50_000/)
  assert.match(worker,/AbortSignal\.timeout\(RESEARCH_ENDPOINT_TIMEOUT_MS\)/)
 assert.match(worker,/AbortSignal\.timeout\(45_000\)/)
 assert.match(worker,/isPermanentPhotoCandidateFailure/)
 assert.match(worker,/report\.photo_discovery_import_skipped\+\+/)
 assert.match(worker,/The retry cursor has already advanced/)
 assert.match(worker,/const runBudgetMs = 70_000/)
 assert.match(worker,/hasRunBudget\(60_000\)/)
 assert.match(worker,/hasRunBudget\(RESEARCH_START_MIN_REMAINING_MS\)/)
 assert.match(worker,/run_budget_deferred/)
 const draft=readFileSync(new URL('../news-editorial-draft/index.ts',import.meta.url),'utf8')
 assert.match(draft,/prime_media_validate_auto_research/)
 assert.match(draft,/prime_media_researched_article_v17_/)
})
test('all six core Edge Function entrypoints parse as TypeScript',()=>{
 for(const path of ['news-automation','news-article-research','news-editorial-draft','newsroom-automation-worker','news-image-search','news-image-download']) {
  const source=readFileSync(new URL('../'+path+'/index.ts',import.meta.url),'utf8')
  assert.doesNotThrow(()=>stripTypeScriptTypes(source,{mode:'strip'}),path)
 }
})
