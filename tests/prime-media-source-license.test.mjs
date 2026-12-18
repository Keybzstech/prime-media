import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {sourceResearchUrlAllowed,requiresArticleLicense,hasSciDevArticleLicense,structuredPublicationDate,rankResearchEvidence,authorizedDiscoveryTargets} from '../supabase/functions/_shared/freeResearch.mjs'
const news='https://www.scidev.net/global/news/one-story/'
const region='https://www.scidev.net/sub-saharan-africa/news/another-story/'
const opinion='https://www.scidev.net/global/opinions/one-story/'
const sponsored='https://www.scidev.net/sub-saharan-africa/supported-content/one-story/'
const license='You may republish this article under a Creative Commons Attribution license. Please credit our authors and credit SciDev.Net.'
const dt='2026-12-09T16:41:34+00:00'
const structured=(node)=>JSON.stringify({'@graph':[node]})
test('SciDev news paths allowed in global and Africa editions',()=>{assert.ok(sourceResearchUrlAllowed(news));assert.ok(sourceResearchUrlAllowed(region))})
test('Opinion and supported content excluded',()=>{assert.equal(sourceResearchUrlAllowed(opinion),false);assert.equal(sourceResearchUrlAllowed(sponsored),false)})
test('existing unrelated publisher rule unchanged',()=>assert.ok(sourceResearchUrlAllowed('https://citizen.digital/news/item')))
test('license required only for exact SciDev hostname',()=>{assert.ok(requiresArticleLicense(news));assert.equal(requiresArticleLicense('https://scidev.net.evil.example/news/1'),false)})
test('positive article-specific license text accepted',()=>assert.ok(hasSciDevArticleLicense(license)))
test('generic footer does not grant article permission',()=>assert.equal(hasSciDevArticleLicense('Creative Commons Attribution license'),false))
test('restriction overrides an otherwise positive marker',()=>assert.equal(hasSciDevArticleLicense(license+' Non-commercial use only.'),false))
test('article metadata publication date matched to real page',()=>assert.equal(structuredPublicationDate([structured({'@type':'Article','mainEntityOfPage':{'@id':news},datePublished:dt,dateModified:'2026-12-17T12:44:11Z'})],news),'2026-12-09T16:41:34.000Z'))
test('same-page WebPage fallback supports publisher JSON-LD',()=>assert.equal(structuredPublicationDate([structured({'@type':'WebPage',url:news,datePublished:dt})],news),'2026-12-09T16:41:34.000Z'))
test('other article URL and modified-only date rejected',()=>{assert.equal(structuredPublicationDate([structured({'@type':'Article',url:region,datePublished:dt})],news),'');assert.equal(structuredPublicationDate([structured({'@type':'Article',url:news,dateModified:dt})],news),'')})
test('invalid JSON does not produce publication date',()=>assert.equal(structuredPublicationDate(['not json'],news),''))
test('SciDev RSS-only excerpt cannot count as evidence',()=>{const text=Array.from({length:40},(_,i)=>'example'+i).join(' ');assert.deepEqual(rankResearchEvidence([{source_id:'s',url:news,evidence_type:'approved_rss_excerpt',text}],'https://other.example/story'),[]);assert.equal(rankResearchEvidence([{source_id:'s',url:news,evidence_type:'authorized_article_text',text}],'https://other.example/story').length,1)})
test('SciDev opinion cannot enter discovery extraction',()=>{const source={id:'s',source_type:'rss',enabled:true,usage_permission:'approved',rights_status:'partial',full_text_research_allowed:true,rights_reference:'https://www.scidev.net/global/content/policies.html',source_homepage:'https://www.scidev.net'};assert.equal(authorizedDiscoveryTargets([{url:opinion}],[source],'https://other.example/story').length,0);assert.equal(authorizedDiscoveryTargets([{url:news}],[source],'https://other.example/story').length,1)})
test('entrypoint checks article notice and author, and prevents fallback to unlicensed RSS text',()=>{const src=readFileSync(new URL('../supabase/functions/news-article-research/index.ts',import.meta.url),'utf8');assert.match(src,/\.republish-popup section\.body/);assert.match(src,/Article author required for attribution/);assert.match(src,/requiresArticleLicense\(match.story.url\) && evidenceType !== 'authorized_article_text'/);assert.match(src,/sourceResearchUrlAllowed\(original.href\)/)})

