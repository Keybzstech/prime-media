import {cleanFeedText} from '../_shared/feedText.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
const raw = readFileSync(new URL('../public-news-wire/index.ts',import.meta.url),'utf8')
const source=stripTypeScriptTypes(raw).replace(/^import .*$/gm,'')
const origin='https://prime-media-c8eefc.netlify.app'
const date=()=>new Date(Date.now()-3600000).toISOString()
const registered={id:'approved',name:'Approved publisher',source_homepage:'https://example.com/'}
const story={source_id:'approved',title:'A current story',original_url:'https://example.com/a',source_published_at:date(),fetched_at:date()}
function handler(sources=[registered],rows=[story]) {
 let fn; const db={from(table){ const q={select(){return q},eq(){return q},neq(){return q},in(){return q},gte(){return q},lte(){return q},order(){return q},limit(){return Promise.resolve({data:table==='newsroom_news_sources'?sources:rows,error:null})}};return q}}
 new Function('Deno','createClient','cleanFeedText',source)({env:{get:k=>k.startsWith('SUPABASE_')?'configured':undefined},serve:f=>{fn=f}},()=>db,cleanFeedText)
 return fn
}
test('production website CORS preflight and requests work',async()=>{
 const run=handler(); const pre=await run(new Request('https://edge.example/wire',{method:'OPTIONS',headers:{Origin:origin}}));assert.equal(pre.status,204);assert.equal(pre.headers.get('access-control-allow-origin'),origin)
 const res=await run(new Request('https://edge.example/wire',{headers:{Origin:origin}}));assert.equal(res.status,200);assert.equal((await res.json()).items.length,1)
})
test('unapproved origin rejected and no CORS wildcard',async()=>{
 const res=await handler()(new Request('https://edge.example/wire',{headers:{Origin:'https://other.example'}}));assert.equal(res.status,403);assert.equal(res.headers.get('access-control-allow-origin'),null)
})
test('disabled sources yield a successful empty response',async()=>{const res=await handler([],[])(new Request('https://edge.example/wire',{headers:{Origin:origin}}));assert.equal(res.status,200);assert.deepEqual((await res.json()).items,[])})
test('only fresh publisher-owned links, never excerpts, drafts or images',async()=>{
 const rows=[story,{...story,title:'Duplicate'},{...story,original_url:'https://unregistered.example/a'},{...story,original_url:'https://example.com/future',source_published_at:new Date(Date.now()+86400000).toISOString()},{...story,original_url:'https://example.com/old',source_published_at:'2020-01-01'},{...story,original_url:'https://example.com/undated',source_published_at:null}]
 const res=await handler([registered],rows)(new Request('https://edge.example/wire',{headers:{Origin:origin}}));const {items}=await res.json();assert.equal(items.length,1);assert.deepEqual(Object.keys(items[0]).sort(),['fetched_at','published_at','source','title','url'])
})

test('RSS entities normalize safely for both legacy and fresh headlines',async()=>{
 const res=await handler([registered],[{...story,title:'Kenya&#039;s news &amp; sport'}])(new Request('https://edge.example/wire',{headers:{Origin:'https://the-prime-media.netlify.app'}}));assert.equal(res.status,200);assert.equal((await res.json()).items[0].title,"Kenya's news & sport")
 assert.equal(cleanFeedText('&amp;#x2019; &lt;b&gt;news&lt;/b&gt;'), '’ news')
 assert.equal(cleanFeedText('A &#99999999; &lt;script&gt;alert(1)&lt;/script&gt; B'), 'A B')
 assert.equal(cleanFeedText({ '#text':'Kenya &quot;news&quot;' }), 'Kenya "news"')
})
