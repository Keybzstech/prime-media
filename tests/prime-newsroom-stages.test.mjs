import test from 'node:test'
import assert from 'node:assert/strict'
import { applyQueueStage, applyQueueSearch, searchLiteral, storyStage, coverageDesk, QUEUE_PAGE_SIZE, QUEUE_STAGES } from '../src/admin/PrimeNewsroomStages.mjs'

function mockQuery() {
  const calls = []
  const q = { calls }
  for (const key of ['eq', 'is', 'not', 'or']) q[key] = (...args) => { calls.push([key, ...args]); return q }
  return q
}

test('photo backlog only queries pending unpublished drafted stories without a media link', () => {
  const q = mockQuery()
  assert.equal(applyQueueStage(q, 'needs_image'), q)
  assert.deepEqual(q.calls, [
    ['eq','review_status','pending'],
    ['not','rewritten_draft','is',null],
    ['is','selected_media_id',null],
    ['is','published_article_id',null]
  ])
})
test('each stage uses database predicates, and all uses no predicate', () => {
  for (const [stage] of QUEUE_STAGES) {
    const q = mockQuery()
    assert.equal(applyQueueStage(q, stage), q)
    assert.equal(q.calls.length === 0, stage === 'all')
  }
  assert.equal(QUEUE_PAGE_SIZE,20)
})
test('search and location are ANDed and user text is quoted in each OR group', () => {
  const q=mockQuery()
  applyQueueSearch(q, 'election', 'Meru')
  assert.match(q.calls[0][1], /^and\(or\(title\.ilike\."\*election\*"/)
  assert.match(q.calls[0][1], /or\(title\.ilike\."\*Meru\*",source_excerpt\.ilike\."\*Meru\*"\)\)$/)
  assert.equal(searchLiteral('  '),'')
  assert.equal(searchLiteral('A_%*B'),'"*A B*"')
  assert.equal(searchLiteral('a",b'),'"*a\\",b*"')
})
test('clear distinction between selected photo, review, and linked website article', () => {
  assert.equal(storyStage({rewritten_draft:'draft'}), 'Draft needs photo')
  assert.equal(storyStage({rewritten_draft:'draft',selected_media_id:'photo'}), 'Draft with selected photo')
  assert.equal(storyStage({published_article_id:'article'}), 'Website article linked')
  assert.equal(storyStage({review_status:'approved'}), 'Approved for conversion')
})
test('route explicitly mentioned Kenyan and East African locations without fabricated geography', () => {
  assert.equal(coverageDesk({title:'Meru leaders meet in Nairobi'}).desk, 'Kenya')
  assert.equal(coverageDesk({title:'Kenya and Uganda sign trade agreement'}).desk, 'Multiple regions — review')
  assert.equal(coverageDesk({title:'Kampala city meeting'}).desk, 'East Africa')
  assert.equal(coverageDesk({title:'South Sudan peace talks'}).desk, 'East Africa')
  assert.equal(coverageDesk({title:'London markets open'}).desk, 'International')
  assert.equal(coverageDesk({title:'Ghana announces policy'}).desk, 'Other Africa')
  assert.equal(coverageDesk({title:'Summer updates',source_name:'Kenya Daily'}).desk, 'Location unconfirmed')
  assert.equal(coverageDesk({title:'An update from Murang’a'}).desk, 'Kenya')
})
