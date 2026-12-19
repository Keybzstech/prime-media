import test from 'node:test'
import assert from 'node:assert/strict'
import { savedResearchView } from '../src/admin/primeSavedResearch.mjs'
import { applyQueueStage, QUEUE_STAGES } from '../src/admin/PrimeNewsroomStages.mjs'

const source = { id: 'publisher', name: 'Publisher', enabled: true, usage_permission: 'approved', full_text_research_allowed: true, rights_status: 'partial', rights_reference: 'https://example.org/terms' }
const body = Array.from({length:310},(_,i)=>'original'+i).join(' ')
const row = {
  id: 'story', source_id: 'publisher', original_url: 'https://example.org/story',
  review_status: 'pending', published_article_id: null, research_status: 'held',
  research_evidence: {
    primary_source: { source_id:'publisher', url:'https://example.org/story', text:'Reference text, not a public article.', evidence_type:'authorized_primary_article_text', capture_status:'visible_body_captured' },
    manual_editorial_context: { status:'manual_context_draft_only', review_required:true, auto_gate_unchanged:true, body, headline:'Original headline' }
  }
}
test('valid saved capture is available privately, including a separately prepared draft',()=>{
  const view=savedResearchView(row,source)
  assert.equal(view.capture.text,'Reference text, not a public article.')
  assert.equal(view.pilot.body,body)
  assert.equal(view.pilot.words,310)
  assert.match(view.reason,/does not qualify/)
  assert.equal('ready' in view,false)
})
test('rights or exact story identity mismatch denies cached source display',()=>{
  for(const changed of [{...source,enabled:false},{...source,rights_status:'revoked'},{...source,full_text_research_allowed:false},{...source,rights_reference:''},{...source,id:'wrong'}]) assert.equal(savedResearchView(row,changed).capture,null)
  assert.equal(savedResearchView({...row,original_url:'https://example.org/different'},source).capture,null)
  assert.equal(savedResearchView({...row,review_status:'approved'},source).capture,null)
  assert.equal(savedResearchView({...row,published_article_id:'linked'},source).capture,null)
})
test('unmarked or too-short work and copied source text cannot be loaded as a pilot',()=>{
  for(const changed of [{...row.research_evidence.manual_editorial_context,review_required:false},{...row.research_evidence.manual_editorial_context,auto_gate_unchanged:false},{...row.research_evidence.manual_editorial_context,body:'short'}]) {
    assert.equal(savedResearchView({...row,research_evidence:{...row.research_evidence,manual_editorial_context:changed}},source).pilot,null)
  }
  assert.equal(savedResearchView({...row,research_evidence:{...row.research_evidence,primary_source:{...row.research_evidence.primary_source,text:body}}},source).pilot,null)
})
function q(){const calls=[];const result={calls};for(const method of ['is','eq','not','or'])result[method]=(...args)=>{calls.push([method,...args]);return result};return result}
test('new stage filters are database-backed and exclude linked/publication workflow items',()=>{
  for(const stage of ['ready_to_draft','saved_capture','manual_pilot']){
    assert(QUEUE_STAGES.some(([key])=>key===stage))
    const query=q();applyQueueStage(query,stage)
    assert.deepEqual(query.calls[0],['eq','review_status','pending'])
    assert(query.calls.some(call=>call.join('|')==='is|published_article_id|'))
    assert(query.calls.length>=3)
  }
  const query=q();applyQueueStage(query,'ready_to_draft');assert(query.calls.some(call=>call[1]==='rewritten_draft' && call[0]==='is'))
})
