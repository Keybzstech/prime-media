import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {collectArticleBody,selectArticleBody,accessRestricted,sameArticlePage,approvedRedirect,ARTICLE_BODY_LIMIT,primaryArticleReference} from '../supabase/functions/_shared/fullArticleExtraction.mjs'
const paragraph=(text,nested=false)=>({textContent:text,querySelector:()=>nested?{}:null})
const root=(paragraphs,paged=false)=>({querySelectorAll:()=>paragraphs,querySelector:()=>paged?{}:null})
const doc=(selectors={},scripts=[],restricted=false)=>({querySelectorAll:s=>s==='script[type="application/ld+json"]'?scripts:selectors[s]||[],querySelector:()=>restricted?{}:null})
const paragraphs=Array.from({length:40},(_,i)=>paragraph('Paragraph '+i+' '+('Original editorial reporting describes public policy, local communities, infrastructure and the consequences of the new programme for residents. ').repeat(3)))
test('long article captured beyond both legacy caps, including final paragraph',()=>{
 const body=collectArticleBody(root(paragraphs))
 assert.ok(body.cleaned.length>7000)
 assert.equal(body.paragraph_count,40);assert.equal(body.captured_paragraphs,40)
 assert.ok(body.cleaned.includes('Paragraph 39'));assert.equal(body.truncated,false)
})
test('bounded safety limit only cuts between whole paragraphs',()=>{
 const body=collectArticleBody(root(paragraphs),1000)
 assert.equal(body.truncated,true);assert.ok(body.cleaned.length<=1000)
 assert.ok(body.cleaned.endsWith('residents.'));assert.ok(body.captured_paragraphs<body.paragraph_count)
 assert.equal(ARTICLE_BODY_LIMIT,40000)
})
test('boilerplate, duplicate and nested containers excluded; short sentences retained',()=>{
 const result=collectArticleBody(root([paragraph('Also read more about something else'),paragraph('A short sentence.'),paragraph('A short sentence.'),paragraph('Nested quote',true),paragraph('Independent quotation.')]))
 assert.equal(result.cleaned,'A short sentence.\n\nIndependent quotation.')
})
test('specific article selector wins over outer wrapper',()=>{
 const correct=root(paragraphs),bad=root([paragraph('Unrelated footer '+('noise '.repeat(300)))])
 const result=selectArticleBody(doc({'[itemprop="articleBody"]':[correct],article:[bad]}))
 assert.equal(result.selector,'[itemprop="articleBody"]');assert.ok(!result.cleaned.includes('Unrelated footer'))
 assert.equal(result.capture_status,'visible_body_captured')
})
test('generic homepage main is never treated as article and SciDev selector remains strict',()=>{
 assert.throws(()=>selectArticleBody(doc({main:[root(paragraphs)]})),/article body/)
 assert.throws(()=>selectArticleBody(doc({article:[root(paragraphs)]}),true),/article body/)
 assert.equal(selectArticleBody(doc({'.fl-module-fl-post-content .fl-module-content':[root(paragraphs)]}),true).capture_status,'visible_body_captured')
})
test('pagination and cap explicitly flagged',()=>{
 assert.equal(selectArticleBody(doc({article:[root(paragraphs,true)]})).capture_status,'pagination_detected')
 assert.equal(selectArticleBody(doc({article:[root(paragraphs)]}),false,2000).capture_status,'character_limit')
})
const url='https://publisher.example/stories/123'
test('canonical matching allows same path and normal www/relative form, rejects other article',()=>{
 assert.ok(sameArticlePage('/stories/123/',url));assert.ok(sameArticlePage('https://www.publisher.example/stories/123',url))
 assert.equal(sameArticlePage('https://publisher.example/stories/456',url),false)
 assert.equal(sameArticlePage('https://other.example/stories/123',url),false)
})
test('paywall metadata attached to current article is blocked, unrelated metadata does not block',()=>{
 const script=x=>({textContent:JSON.stringify(x)})
 assert.ok(accessRestricted(doc({},[script({'@type':'NewsArticle',url,isAccessibleForFree:false,articleBody:'not to be read'})]),url))
 assert.equal(accessRestricted(doc({},[script({url:'https://publisher.example/stories/other',isAccessibleForFree:false})]),url),false)
 assert.ok(accessRestricted(doc({},[],true),url))
})
test('redirects remain same approved publisher, HTTPS only and no credentials/port',()=>{
 assert.equal(approvedRedirect(url,'/stories/123/').href,'https://publisher.example/stories/123/')
 assert.ok(approvedRedirect(url,'https://www.publisher.example/stories/123'))
 for(const dest of ['https://other.example/stories/123','http://publisher.example/story','https://user@publisher.example/story','https://publisher.example:8443/story','https://127.0.0.1/story']) assert.equal(approvedRedirect(url,dest),null)
})
test('all fetch routes enforce publisher authorization, no short cap, primary and independent full capture stay separate',()=>{
 const s=readFileSync(new URL('../supabase/functions/news-article-research/index.ts',import.meta.url),'utf8')
 assert.match(s,/async function fetchCleanArticle/)
 assert.match(s,/!canExtractResearchText\(source\)/)
 assert.match(s,/await fetchCleanArticle\(original,source\)/)
 assert.match(s,/await fetchCleanArticle\(pageUrl,match.source\)/)
 assert.match(s,/await fetchCleanArticle\(pageUrl,source\)/)
 assert.doesNotMatch(s,/page\.cleaned\.slice\(0,\s*5000\)/)
 assert.doesNotMatch(s,/join\('\\n\\n'\)\.slice\(0,\s*7000\)/)
 assert.match(s,/primary_capture_status/)
 assert.match(s,/const researchReady = assessed.ready === true && independent.length >= 2 && publisherDomains.length >= 2 && evidenceWords >= 300/)
 assert.match(s,/primary = null/)
})

test('verified Global Voices entry template works only for that publisher',()=>{
 const page=doc({'.full-article .entry':[root(paragraphs)]})
 assert.equal(selectArticleBody(page,false,ARTICLE_BODY_LIMIT,'globalvoices.org').selector,'.full-article .entry')
 assert.throws(()=>selectArticleBody(page,false,ARTICLE_BODY_LIMIT,'other.example'),/article body/)
})

test('primary source handoff preserves exact capture metadata and does not invent a byline or date',()=>{
 const base={sourceId:'source-a',publisher:'Publisher A',originalUrl:url,domain:'publisher.example',retrievedAt:'2026-12-21T10:20:00Z',imageCandidate:'https://publisher.example/image.jpg'}
 const primary={cleaned:'A verified body.',title:'Story title',author:'Named Reporter',published_at:'2026-12-21T08:00:00Z',capture_status:'visible_body_captured',paragraph_count:9,captured_paragraphs:9}
 const ref=primaryArticleReference(primary,base)
 assert.equal(ref.author,'Named Reporter')
 assert.equal(ref.author_status,'captured')
 assert.equal(ref.capture_status,'visible_body_captured')
 assert.equal(ref.captured_paragraphs,9)
 assert.equal(ref.paragraph_count,9)
 assert.equal(ref.metadata_version,1)
 assert.equal(ref.evidence_type,'authorized_primary_article_text')
 assert.equal(ref.url,url)
 const missing=primaryArticleReference({...primary,author:'',published_at:'',capture_status:'pagination_detected'},base)
 assert.equal(missing.author,null)
 assert.equal(missing.author_status,'unrecorded')
 assert.equal(missing.published_at,null)
 assert.equal(missing.capture_status,'pagination_detected')
 assert.equal(primaryArticleReference(null,base),null)
})
