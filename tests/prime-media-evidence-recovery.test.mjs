import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {mayExamineArticleCandidate,evidenceCandidatePriority,rankResearchEvidence,selectResearchEvidence,rssEvidenceReady,authorizedDiscoveryTargets} from '../supabase/functions/_shared/freeResearch.mjs'
import {assessPublisherEvidence} from '../supabase/functions/_shared/researchEligibility.mjs'
const original='https://original.example/story'
const publisher=(id,host,approvedText=true)=>({id,enabled:true,usage_permission:'approved',source_type:'rss',source_homepage:'https://'+host,full_text_research_allowed:approvedText,rights_status:approvedText?'partial':'not_reviewed',rights_reference:approvedText?'https://'+host+'/rights':null})
const a=publisher('a','alpha.example'),b=publisher('b','beta.example',false)
const text=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+i).join(' ')
const evidence=(source,type,n,prefix)=>({source_id:source.id,url:source.source_homepage+'/story',evidence_type:type,text:text(prefix,n)})
const short=evidence(a,'approved_rss_excerpt',30,'alpha'),rich=evidence(a,'authorized_article_text',260,'alpha'),other=evidence(b,'approved_rss_excerpt',60,'beta')
test('authorized short summaries can be leads',()=>assert.equal(mayExamineArticleCandidate(a,'five short words right here'),true))
test('unapproved full-text short summaries cannot be leads',()=>assert.equal(mayExamineArticleCandidate(b,'five short words right here'),false))
test('revoked sources excluded even for long RSS',()=>assert.equal(mayExamineArticleCandidate({...a,rights_status:'revoked'},text('long',100)),false))
test('disabled sources excluded',()=>assert.equal(mayExamineArticleCandidate({...a,enabled:false},text('long',100)),false))
test('missing rights reference blocks short summary route',()=>assert.equal(mayExamineArticleCandidate({...a,rights_reference:null},'short'),false))
test('approved RSS-only publisher can supply a sufficient excerpt',()=>assert.equal(mayExamineArticleCandidate(b,text('source',25)),true))
test('authorized publishers prioritized for candidate selection',()=>assert.equal(evidenceCandidatePriority(a)>evidenceCandidatePriority(b),true))
test('rich article survives an earlier short RSS excerpt from same publisher',()=>assert.equal(selectResearchEvidence([short,other,rich],original)[0].evidence_type,'authorized_article_text'))
test('same publisher counted once; 320 distinct words meet threshold',()=>{const selected=selectResearchEvidence([short,other,rich],original);assert.equal(selected.length,2);assert.equal(rssEvidenceReady([short,rich,other],original),true)})
test('two publishers with less than 300 words remain held',()=>assert.equal(rssEvidenceReady([short,other],original),false))
test('one publisher with enough words remains held',()=>assert.equal(rssEvidenceReady([rich,evidence(a,'authorized_article_text',300,'alpha')],original),false))
test('short lead does not become evidence if extraction failed',()=>assert.deepEqual(rankResearchEvidence([evidence(a,'approved_rss_excerpt',8,'tiny')],original),[]))
test('paid summaries remain discovery-only',()=>assert.deepEqual(rankResearchEvidence([evidence(a,'tavily_search_summary',500,'paid')],original),[]))
test('original publisher excluded even for rich evidence',()=>assert.deepEqual(rankResearchEvidence([{...rich,url:original}],original),[]))
test('registry checks richer but unauthorized alternative before deduplication',()=>{const result=assessPublisherEvidence(rankResearchEvidence([evidence(b,'authorized_article_text',400,'beta'),other,rich],original),[a,b],'original');assert.equal(result.ready,true);assert.equal(result.accepted.find(x=>x.source_id==='b').evidence_type,'approved_rss_excerpt');assert.ok(result.rejected.some(x=>x.reason==='extraction_not_authorized'))})
test('discovery cannot retrieve unapproved publisher fulltext',()=>{assert.equal(authorizedDiscoveryTargets([{url:'https://beta.example/story'}],[b],original).length,0);assert.equal(authorizedDiscoveryTargets([{url:'https://alpha.example/story'}],[a],original).length,1)})
test('worker uses authorized lead eligibility and final registry plus prior deduplication',()=>{const s=readFileSync(new URL('../supabase/functions/news-article-research/index.ts',import.meta.url),'utf8');assert.match(s,/mayExamineArticleCandidate\(source, excerpt\)/);assert.match(s,/mayExamineArticleCandidate\(candidate.source, candidate.story.excerpt\)/);assert.match(s,/assessPublisherEvidence\(rankResearchEvidence/);assert.match(s,/selectResearchEvidence\(registryChecked.accepted/);assert.match(s,/payload.allow_paid_research === true && payload.free_only !== true/);assert.match(s,/if \(evidenceWordCount\(evidenceText\) < 25\) return null/)})

