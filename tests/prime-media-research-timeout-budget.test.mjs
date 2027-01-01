import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const workerSource = await readFile(path.join(root, 'supabase/functions/newsroom-automation-worker/index.ts'), 'utf8')

test('scheduled research timeout leaves time for queue updates and run logging', () => {
  assert.match(workerSource, /const RESEARCH_ENDPOINT_TIMEOUT_MS = 35_000/)
  assert.match(workerSource, /const RESEARCH_START_MIN_REMAINING_MS = 50_000/)
  assert.match(workerSource, /hasRunBudget\(RESEARCH_START_MIN_REMAINING_MS\)/)
  assert.match(workerSource, /AbortSignal\.timeout\(RESEARCH_ENDPOINT_TIMEOUT_MS\)/)
  assert.ok(50_000 > 35_000, 'the worker reserves at least 15 seconds after a research request')
})
