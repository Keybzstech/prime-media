import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {authorizedResearchSource,rankResearchQueueCandidates,researchHoldRetryMinutes,selectResearchBatch} from '../supabase/functions/_shared/automationPolicy.mjs'
import {canExtractResearchText} from '../supabase/functions/_shared/researchEligibility.mjs'
const now='2026-12-18T12:00:00Z'
const publisher=(id,host,overrides={})=>({id,source_homepage:'https://'+host,enabled:true,usage_permission:'approved',rights_status:'not_reviewed',...overrides})
const one=publisher('1','one.org')
const two=publisher('2','two.org')
const three=publisher('3','three.org',{rights_status:'partial',full_text_research_allowed:true,rights_reference:'https://three.org/rights'})
const four=publisher('4','four.org',{enabled:false})
const wordy='Independent news excerpt about an event with enough words to be considered for the preflight ranking only and never used to approve the factual assertions contained herein.'
const row=(id,source,host,title,props={})=>({id,source_id:source.id,original_url:'https://'+host+'/'+id,title,source_published_at:now,source_excerpt:wordy,...props})
const a=row('a',one,'one.org','Hospital nurses launch vaccination campaign')
const b=row('b',one,'one.org','Airport opens new runway terminal')
const m=row('m',two,'two.org','Hospital nurses launch vaccination campaign')
const n=row('n',three,'three.org','Hospital nurses vaccination campaign',{source_excerpt:'short'})
test('source authorization needs documented explicit active rights',()=>{
 assert.equal(authorizedResearchSource(three),true)
 for(const change of [{enabled:false},{usage_permission:'unverified'},{rights_status:'revoked'},{rights_reference:''},{rights_reference:'http://insecure.org'},{full_text_research_allowed:false}]) assert.equal(authorizedResearchSource({...three,...change}),false)
})
test('distinct plausible corroborating domains outrank a newer unmatched story',()=>{
 assert.deepEqual(rankResearchQueueCandidates([b,a],[m,n],[one,two,three]).map(x=>x.id),['a','b'])
})
test('same source, disabled source, off-domain URL and out-of-window items cannot boost priority',()=>{
 const bad=[row('same',one,'one.org',a.title),row('disabled',four,'four.org',a.title),row('wrong',two,'other.org',a.title),row('old',three,'three.org',a.title,{source_published_at:'2026-12-01T00:00:00Z'})]
 assert.deepEqual(rankResearchQueueCandidates([b,a],bad,[one,two,three,four]).map(x=>x.id),['b','a'])
})
test('unlicensed short snippets cannot boost ranking',()=>{
 assert.deepEqual(rankResearchQueueCandidates([b,a],[{...m,source_excerpt:'short story'}],[one,two,three]).map(x=>x.id),['b','a'])
})
test('authorized origin wins only a tie, never counts as independent evidence',()=>{
 const c=row('c',three,'three.org','Other unrelated headline')
 assert.deepEqual(rankResearchQueueCandidates([c,a],[m],[one,two,three]).map(x=>x.id),['a','c'])
 assert.deepEqual(rankResearchQueueCandidates([a,c],[],[one,two,three]).map(x=>x.id),['c','a'])
})
test('multiple rows from one publisher do not outweigh two distinct publishers',()=>{
 const c=row('c',one,'one.org','Airport opens new runway terminal')
 const matches=[m,{...m,id:'m2'}, {...m,id:'m3'},row('p',two,'two.org',c.title),row('q',three,'three.org',c.title)]
 assert.equal(rankResearchQueueCandidates([a,c],matches,[one,two,three])[0].id,'c')
})
test('exact same URL and same queue id are not scheduled twice; paid cap unchanged',()=>{
 const duplicate={...a,id:'duplicate'}
 assert.deepEqual(selectResearchBatch([a],[duplicate,b],false),[a,b])
 assert.deepEqual(selectResearchBatch([a],[b],true),[a])
})
test('historical hold retry is spaced but never permanent',()=>{
 const t=Date.parse(now)
 assert.equal(researchHoldRetryMinutes({source_published_at:now},t),60)
 assert.equal(researchHoldRetryMinutes({source_published_at:'2026-12-09T00:00:00Z'},t),4320)
 assert.equal(researchHoldRetryMinutes({source_published_at:'2026-11-22T00:00:00Z'},t),10080)
})
test('worker uses preview only for scheduling, sends existing research payload, restricts speculative photo traffic',()=>{
 const s=readFileSync(new URL('../supabase/functions/newsroom-automation-worker/index.ts',import.meta.url),'utf8')
 assert.match(s,/rankResearchQueueCandidates/)
 assert.match(s,/scheduledResearchPayload\(candidate\.id, paid\)/)
 assert.match(s,/result\.research_ready === true/)
 assert.match(s,/researchHoldRetryMinutes\(candidate\)/)
 assert.match(s,/eligible\(\)\.eq\('research_status','candidate_ready'\)/)
 assert.match(s,/candidates\(\)\.eq\('research_status','candidate_ready'\)/)
})

test('admin-command operational grants unlock only the explicitly granted full-text lane without a proof URL',()=>{
 const granted={...three,rights_management_mode:'admin_command',rights_reference:'admin-command 7d0d4f9a'}
 assert.equal(authorizedResearchSource(granted),true)
 assert.equal(canExtractResearchText(granted),true)
 assert.equal(canExtractResearchText({...granted,full_text_research_allowed:false}),false)
 assert.equal(canExtractResearchText({...granted,rights_status:'revoked'}),false)
})

test('permanently invalid image dimensions are skipped in the retry lane instead of failing the run',()=>{
 const s=readFileSync(new URL('../supabase/functions/newsroom-automation-worker/index.ts',import.meta.url),'utf8')
 const retryLane=s.slice(s.indexOf('for (const lead of batch)'))
 assert.match(retryLane,/catch \(error\)\s*\{[\s\S]*isPermanentPhotoCandidateFailure\(error\)[\s\S]*photo_discovery_import_skipped\+\+/)
})
