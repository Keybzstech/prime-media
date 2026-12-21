import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { canExtractResearchText, assessPublisherEvidence } from '../supabase/functions/_shared/researchEligibility.mjs'
import { authorizedResearchSource, rankResearchQueueCandidates } from '../supabase/functions/_shared/automationPolicy.mjs'
import { independentPublisherKey } from '../supabase/functions/_shared/freeResearch.mjs'
const granted = {id:'a',enabled:true,usage_permission:'approved',rights_status:'partial',source_type:'rss',full_text_research_allowed:true,rights_management_mode:'admin_command',rights_reference:'',rights_expires_at:null,source_homepage:'https://a.example.com'}
test('admin research-only permission works without a rights-reference URL and grants no other permissions',()=>{
  assert.equal(canExtractResearchText(granted),true)
  assert.equal(authorizedResearchSource(granted),true)
  assert.notEqual(granted.commercial_republication_allowed,true)
  for(const override of [{enabled:false},{usage_permission:'pending'},{rights_status:'revoked'},{full_text_research_allowed:false},{rights_expires_at:'2020-01-01'},{rights_expires_at:'invalid'},{rights_management_mode:'documented'}]) {
    assert.equal(canExtractResearchText({...granted,...override}),false)
  }
})
test('primary authorization breaks otherwise equal queue ranks without creating research evidence',()=>{
  const b={...granted,id:'b',source_homepage:'https://b.example.net',full_text_research_allowed:false}
  const candidates=[{id:'b1',source_id:'b',original_url:'https://b.example.net/story'},{id:'a1',source_id:'a',original_url:'https://a.example.com/story'}]
  assert.deepEqual(rankResearchQueueCandidates(candidates,[],[granted,b],{automatic:true}).map(x=>x.id),['a1','b1'])
})
test('strict qualifying evidence counts two independent publishers apart from original and rejects 299 words',()=>{
  const a=granted, b={...granted,id:'b',source_homepage:'https://b.example.net'}, c={...granted,id:'c',source_homepage:'https://c.example.org'}
  const evidence=(p,n,word)=>({source_id:p.id,url:p.source_homepage+'/story',evidence_type:'authorized_article_text',text:Array.from({length:n},(_,i)=>word+i).join(' ')})
  assert.equal(assessPublisherEvidence([evidence(a,500,'origin'),evidence(b,150,'news'),evidence(c,149,'event')],[a,b,c],'a',independentPublisherKey).ready,false)
  const result=assessPublisherEvidence([evidence(a,500,'origin'),evidence(b,150,'news'),evidence(c,150,'event')],[a,b,c],'a',independentPublisherKey)
  assert.equal(result.ready,true)
  assert.equal(result.words,300)
  assert.equal(result.accepted.length,2)
})
test('source image is labelled as a reference and latest-news navigation does not target deleted live wire',()=>{
  const manager=readFileSync(new URL('../src/admin/NewsAutomationManager.jsx',import.meta.url),'utf8')
  const app=readFileSync(new URL('../src/App.jsx',import.meta.url),'utf8')
  assert.match(manager,/Source image reference · not licensed for publication/)
  assert.doesNotMatch(app,/href=["']#live-news["']/)
  assert.match(app,/href=\{sectionPath\(item\)\}/)
  assert.match(app,/item === 'All News' \? 'Home'/)
})
