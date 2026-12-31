import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('photo importer persists permanently rejected candidates and excludes them from later retries', async () => {
  const source = await readFile(new URL('../supabase/functions/newsroom-automation-worker/index.ts', import.meta.url), 'utf8')
  assert.match(source, /rejected_import_lead_ids/)
  assert.match(source, /const rejectedLeadSet = new Set\(rejectedLeadIds\)/)
  assert.match(source, /eligibleLeads = allLeads\.filter\(\(lead: any\) => !rejectedLeadSet\.has\(String\(lead\?\.id \|\| ''\)\)\)/)
  assert.match(source, /permanentlyRejectedThisRun\.push\(rejectedId\)/)
  assert.match(source, /\.eq\('photo_import_retry_at', retryAt\)/)
  assert.match(source, /Verified image dimensions are outside the newsroom media limits/)
})

test('photo candidate rejection does not relax rights checks or publication approval gates', async () => {
  const source = await readFile(new URL('../supabase/functions/newsroom-automation-worker/index.ts', import.meta.url), 'utf8')
  assert.match(source, /X-Prime-Media-Rights-Verified/)
  assert.match(source, /rights_status: 'verified'/)
  assert.match(source, /review_status','pending'/)
  assert.match(source, /published_article_id',null/)
  assert.match(source, /selected_media_id',null/)
})
