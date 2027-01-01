import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { rankResearchQueueCandidates, planResearchLanes, scheduledResearchPayload } from '../_shared/automationPolicy.mjs'
const date='2026-12-20T11:00:00Z'
const source=(id,auth=false)=>({id,enabled:true,usage_permission:'approved',rights_status:auth?'approved':'not_reviewed',full_text_research_allowed:auth,rights_reference:auth?'https://'+id+'.example/license':null,source_homepage:'https://'+id+'.example/'})
const row=(id,source_id,title,extra={})=>({id,source_id,title,original_url:'https://'+source_id+'.example/'+id,source_published_at:date,source_excerpt:'evidence '.repeat(34),...extra})
test('a previously corroborated story outranks a sole licensed primary, without changing the gate',()=>{
 const ordinary=row('ordinary','a','Kenya regional education update',{research_summary:{independent_source_count:2,evidence_word_count:66}})
 const sole=row('sole','b','Other unrelated story with licensed primary')
 assert.deepEqual(rankResearchQueueCandidates([sole,ordinary],[],[source('a'),source('b',true)],{automatic:true}).map(x=>x.id),['ordinary','sole'])
 assert.equal(planResearchLanes([ordinary,sole],[],true).filter(x=>x.paid).length,1)
 assert.equal(scheduledResearchPayload(ordinary.id,false).free_only,true)
})
test('decoded legacy RSS headlines match a second publisher before unrelated candidates',()=>{
 const fresh=row('fresh','a','Kenya&#039;s education funding update')
 const other=row('other','a','Unrelated unrelated travel transport')
 const corroborator=row('cor','b',"Kenya's education funding update")
 assert.equal(rankResearchQueueCandidates([other,fresh],[corroborator],[source('a'),source('b')],{automatic:true})[0].id,'fresh')
})
test('worker preserves private evidence and the bounded two-lane policy',()=>{
 const source=readFileSync(new URL('../newsroom-automation-worker/index.ts', import.meta.url),'utf8')
 assert.match(source,/research_summary:research_evidence->research_summary/)
 assert.match(source,/\.filter\('research_evidence->research_summary->>independent_source_count','gt','0'\)/)
 assert.match(source,/scheduledResearchPayload\(candidate.id, paid\)/)
 assert.doesNotThrow(()=>stripTypeScriptTypes(source))
})
