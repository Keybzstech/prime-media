import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const worker = readFileSync(new URL('../supabase/functions/newsroom-automation-worker/index.ts', import.meta.url), 'utf8')

test('due researched editorial continuations run before photo discovery can consume the run budget', () => {
  const continuation = worker.indexOf('// Continue a researched draft with its own bounded retry clock.')
  const sourceVision = worker.indexOf('await processSourceVision(')
  const photoDiscovery = worker.indexOf('// Bounded, multi-provider photo discovery for pending newsroom items.')
  assert.notEqual(continuation, -1)
  assert.notEqual(sourceVision, -1)
  assert.notEqual(photoDiscovery, -1)
  assert.ok(continuation < sourceVision, 'editorial continuation must precede source vision')
  assert.ok(continuation < photoDiscovery, 'editorial continuation must precede photo catalogue discovery')
  const lane = worker.slice(continuation, sourceVision)
  assert.match(lane, /research_status','candidate_ready'/)
  assert.match(lane, /research_editorial_due_at\.is\.null/)
  assert.match(lane, /hasRunBudget\(60_000\)/)
  assert.match(lane, /continue_researched_article/)
})

test('continuation dependencies are initialized before the relocated lane runs', () => {
  const continuation = worker.indexOf('// Continue a researched draft with its own bounded retry clock.')
  const declaration = worker.indexOf('let blogQueueAvailable = false')
  assert.notEqual(declaration, -1)
  assert.ok(declaration < continuation, 'blogQueueAvailable must be initialized before continuation')
  assert.equal(worker.indexOf('let blogQueueAvailable = false', declaration + 1), -1, 'blogQueueAvailable must not be redeclared later')
})
