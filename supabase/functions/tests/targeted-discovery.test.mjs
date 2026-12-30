import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {tavilySearchHosts,tavilySearchRequest,tavilyPublisherLeads,rssEvidenceReady} from '../_shared/freeResearch.mjs'
const title='Regional drought threatens harvest'
const original='https://original.example/news/1'
const event=Date.parse('2026-12-18T10:00:00Z')
const auth=(id,host,extra={})=>({id,source_homepage:'https://'+host,source_type:'rss',enabled:true,usage_permission:'approved',rights_status:'approved',rights_reference:'https://'+host+'/rights',full_text_research_allowed:true,...extra})
const sources=[auth('a','www.alpha.example'),auth('b','beta.example'),auth('same','news.original.example'),auth('no','restricted.example',{full_text_research_allowed:false}),auth('disabled','disabled.example',{enabled:false}),auth('revoked','revoked.example',{rights_status:'revoked'}),auth('missing','missing.example',{rights_reference:null})]
const hosts=['alpha.example','beta.example']
const lead=(host,path='1',extra={})=>({url:'https://'+host+'/news/'+path,title,published_date:'2026-12-18',content:'untrusted provider text',...extra})
test('enabled approved RSS publishers are metadata-only discovery hosts',()=>assert.deepEqual(tavilySearchHosts(sources,original,'original'),['alpha.example','beta.example','restricted.example','missing.example']))
test('covered publishers are excluded while restricted-text publishers remain metadata-only leads',()=>assert.deepEqual(tavilySearchHosts(sources,original,'original',[{evidence_type:'authorized_article_text',url:'https://www.alpha.example/news/1'},{evidence_type:'approved_rss_excerpt',url:'https://beta.example/news/2'}]),['restricted.example','missing.example']))
test('search is single basic request with targeted hosts and no raw content',()=>{const r=tavilySearchRequest(title,'Context from the original',hosts,event,event+86400000);assert.deepEqual(r.include_domains,hosts);assert.equal(r.search_depth,'basic');assert.equal(r.auto_parameters,false);assert.equal(r.include_raw_content,false);assert.equal(r.include_published_date,true)})
test('empty registry prevents a broad paid search',()=>assert.equal(tavilySearchRequest(title,'',[],event,event+86400000),null))
test('unregistered and subdomain matches are rejected',()=>assert.deepEqual(tavilyPublisherLeads([lead('third.example'),lead('news.alpha.example')],hosts,title,original,event),[]))
test('results are metadata only even if snippets are short or missing',()=>{const r=tavilyPublisherLeads([lead('alpha.example','1',{content:undefined,published_date:undefined})],hosts,title,original,event);assert.equal(r.length,1);assert.equal(r[0].kind,'discovery_only');assert.equal(r[0].published_at,'');assert.ok(!('text' in r[0])&&!('content' in r[0]));assert.equal(rssEvidenceReady(r,original),false)})
test('another publisher is tried before repeating the first; duplicates bounded',()=>{const r=tavilyPublisherLeads([lead('alpha.example','1'),lead('alpha.example','1'),lead('alpha.example','2'),lead('alpha.example','3'),lead('beta.example','1')],hosts,title,original,event);assert.deepEqual(r.map(x=>x.url),['https://alpha.example/news/1','https://beta.example/news/1','https://alpha.example/news/2'])})
test('old dates and mismatched headlines still rejected',()=>assert.deepEqual(tavilyPublisherLeads([lead('alpha.example','1',{published_date:'2025-01-01'}),lead('beta.example','1',{title:'Football match results'})],hosts,title,original,event),[]))
test('edge integration passes targeted metadata into publisher verification',()=>{const src=readFileSync(new URL('../news-article-research/index.ts',import.meta.url),'utf8');assert.match(src,/await discoveryEvidence\(db,item,targetedLeads,limitations\)/);assert.match(src,/body:JSON.stringify\(request\)/);assert.match(src,/payload.allow_paid_research === true/);assert.match(src,/payload.free_only !== true/)})
