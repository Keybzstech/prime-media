import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {sourceResearchUrlAllowed,requiresArticleLicense,mongabayArticleAllowed,rankResearchEvidence} from '../supabase/functions/_shared/freeResearch.mjs'
import {selectArticleBody,ARTICLE_BODY_LIMIT} from '../supabase/functions/_shared/fullArticleExtraction.mjs'
const url='https://news.mongabay.com/2026/12/example-public-environmental-story/'
const rights='https://news.mongabay.com/copyright/creative-commons/'
test('Mongabay only accepts individual article paths; no archive/search or license page',()=>{
 assert.ok(sourceResearchUrlAllowed(url));assert.ok(requiresArticleLicense(url))
 for(const x of ['https://news.mongabay.com/list/africa/','https://news.mongabay.com/copyright/creative-commons/','https://news.mongabay.com/2026/15/story/','https://news.mongabay.com/feed/'])assert.equal(sourceResearchUrlAllowed(x),false)
})
test('Mongabay original environmental news must have real visible byline and approved rights link',()=>{
 assert.ok(mongabayArticleAllowed('Environmental news','Example writer',rights,'Original story text','post type-post'))
 for(const args of [['Commentary','Example writer',rights,'Original story'],['Environmental news','',rights,'Original story'],['Environmental news','Example writer','https://mongabay.com/copyright/creative-commons-by-nc-nd/','Original story'],['Environmental news','Example writer',rights,'Republished with permission from another outlet'],['Environmental news','Example writer',rights,'Original story','category-sponsored']])assert.equal(mongabayArticleAllowed(...args),false)
})
test('Mongabay excerpt is not counted before article gate',()=>{
 const source={url,source_id:'example-id',evidence_type:'approved_rss_excerpt',text:'example '.repeat(100)}
 assert.equal(rankResearchEvidence([source],'https://other.example/report/').length,0)
 assert.equal(rankResearchEvidence([{...source,evidence_type:'authorized_article_text'}],'https://other.example/report/').length,1)
})
test('Mongabay selector cannot fall back to generic article wrappers',()=>{
 const p={textContent:'An example paragraph for a synthetic regression test about public environmental reporting. '.repeat(25),querySelector:()=>null}
 const root={querySelectorAll:()=>[p],querySelector:()=>null}
 const doc=selectors=>({querySelectorAll:s=>selectors[s]||[],querySelector:()=>null})
 assert.throws(()=>selectArticleBody(doc({article:[root]}),false,ARTICLE_BODY_LIMIT,'news.mongabay.com'))
 assert.equal(selectArticleBody(doc({'article.post.type-post.status-publish':[root]}),false,ARTICLE_BODY_LIMIT,'news.mongabay.com').capture_status,'visible_body_captured')
})
test('history lookup searches around event date with bounded lanes and deduplication',()=>{
 const s=readFileSync(new URL('../supabase/functions/news-article-research/index.ts',import.meta.url),'utf8')
 assert.match(s,/q\.lte\('source_published_at',pivot\) : q\.gt\('source_published_at',pivot\)/)
 assert.match(s,/lookup\(allIds,true,250\),lookup\(allIds,false,250\)/)
 assert.match(s,/laneSources\.flatMap\(source=>\[lookup\(\[source\.id\],true,40\),lookup\(\[source\.id\],false,40\)\]\)/)
 assert.match(s,/byRowId\.set\(String\(row\.id\),row\)/)
 assert.match(s,/mongabayAuthor \|\| info360Author \|\| document\.querySelector/)
 assert.match(s,/const researchReady = assessed\.ready === true && independent\.length >= 2 && publisherDomains\.length >= 2 && evidenceWords >= 300/)
})
