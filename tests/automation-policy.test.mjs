import test from 'node:test'
import assert from 'node:assert/strict'
import { scheduledResearchPayload } from '../supabase/functions/_shared/automationPolicy.mjs'

test('scheduled research enables paid web research only when the explicit feature flag is true', () => {
  assert.deepEqual(
    scheduledResearchPayload('queue-123', true),
    { item_id: 'queue-123', allow_paid_research: true, free_only: false }
  )

  for (const flag of [false, 'true', 'false', undefined, null, 1, 0]) {
    assert.deepEqual(
      scheduledResearchPayload('queue-123', flag),
      { item_id: 'queue-123', allow_paid_research: false, free_only: true }
    )
  }
})
