import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = relative => readFile(new URL(relative, import.meta.url), 'utf8')

test('local worker retries transient bridge and Ollama startup outages but stops on revoked credentials', async () => {
  const worker = await read('../scripts/local-ai/prime-media-local-worker.mjs')
  assert.match(worker, /async function waitForServices\(\)/)
  assert.match(worker, /Startup services unavailable; retry/)
  assert.match(worker, /Math\.min\(60000/)
  assert.match(worker, /error\.status === 401 \|\| error\.status === 403/)
})

test('local worker uses the model requested by each claimed queue job', async () => {
  const worker = await read('../scripts/local-ai/prime-media-local-worker.mjs')
  assert.match(worker, /const jobModel = String\(job\.model \|\| model\)/)
  assert.match(worker, /model: jobModel/)
  assert.match(worker, /Required model for job is not installed/)
})

test('Windows scheduled task has a persistent restart safety net and prevents duplicate instances', async () => {
  const task = await read('../scripts/local-ai/Install-PrimeMediaWorkerTask.ps1')
  assert.match(task, /-RestartCount 999/)
  assert.match(task, /-MultipleInstances IgnoreNew/)
  assert.match(task, /-ExecutionTimeLimit \(\[TimeSpan\]::Zero\)/)
})

test('worker credential import validates the official bridge and local Ollama endpoint before storing the token', async () => {
  const registration = await read('../scripts/local-ai/Register-PrimeMediaLocalWorker.ps1')
  assert.match(registration, /ExpectedBridge/)
  assert.match(registration, /OllamaUri\.IsLoopback/)
  assert.match(registration, /OllamaUri\.Port -ne 11434/)
  assert.match(registration, /Export-Clixml/)
  assert.match(registration, /ConvertTo-SecureString/)
  assert.doesNotMatch(registration, /Read-Host.*password|grant_type=password/i)
})

test('worker-reported failures requeue until the fifth attempt and retain server-only completion RPC access', async () => {
  const sql = await read('../supabase/migrations/20261211000100_prime_media_local_ai_retry_and_worker_reliability.sql')
  assert.match(sql, /p_status = 'failed' AND q\.attempts < 5 THEN 'queued'/i)
  assert.match(sql, /completed_at = CASE[\s\S]*?q\.attempts < 5 THEN NULL/i)
  assert.match(sql, /q\.claim_token = p_claim_token[\s\S]*?q\.worker_id = p_worker_id/i)
  assert.match(sql, /w\.active = true[\s\S]*?w\.revoked_at IS NULL/i)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.prime_media_complete_local_ai_job[\s\S]*?FROM PUBLIC, anon, authenticated/i)
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.prime_media_complete_local_ai_job[\s\S]*?TO service_role/i)
})

test('local worker checks Ollama availability before claiming queue work', async () => {
  const worker = await read('../scripts/local-ai/prime-media-local-worker.mjs')
  assert.match(worker, /async function ensureOllamaAvailable\(\)/)
  assert.match(worker, /await ensureOllamaAvailable\(\)[\s\S]*?bridge\('claim'\)/)
})

test('worker installation copies its startup script into the durable per-user directory', async () => {
  const installer = await read('../scripts/local-ai/Install-PrimeMediaLocalQwen.ps1')
  const task = await read('../scripts/local-ai/Install-PrimeMediaWorkerTask.ps1')
  assert.match(installer, /Copy-Item \$StartSource \(Join-Path \$InstallDir 'Start-PrimeMediaLocalWorker\.ps1'\)/)
  assert.match(task, /Join-Path \$InstallDir 'Start-PrimeMediaLocalWorker\.ps1'/)
})

test('Windows worker installer adds a five-minute watchdog and wakes after sleep', async () => {
  const task = await read('../scripts/local-ai/Install-PrimeMediaWorkerTask.ps1')
  const watchdog = await read('../scripts/local-ai/Watch-PrimeMediaLocalWorker.ps1')
  const installer = await read('../scripts/local-ai/Install-PrimeMediaLocalQwen.ps1')
  const registration = await read('../scripts/local-ai/Register-PrimeMediaLocalWorker.ps1')
  assert.match(task, /RepetitionInterval \(New-TimeSpan -Minutes 5\)/)
  assert.match(task, /-WakeToRun/)
  assert.match(task, /PrimeMedia-Local-Qwen-Worker-Watchdog/)
  assert.match(task, /Start-ScheduledTask -TaskName \$TaskName/)
  assert.match(watchdog, /Win32_Process/)
  assert.match(watchdog, /prime-media-local-worker\.mjs/)
  assert.match(installer, /Copy-Item \$WatchdogSource/)
  assert.match(registration, /Install-PrimeMediaWorkerTask\.ps1/)
})
