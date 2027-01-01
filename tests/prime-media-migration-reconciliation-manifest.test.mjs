import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const migrationsDir = path.join(root, 'supabase', 'migrations')
const manifestPath = path.join(root, 'supabase', 'MIGRATION_RECONCILIATION_MANIFEST.json')

const sha256 = value => createHash('sha256')
  .update(value.toString('utf8').replace(/\r\n?/g, '\n'), 'utf8')
  .digest('hex')

test('migration manifest matches every local migration filename and checksum', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const filenames = (await readdir(migrationsDir)).filter(name => name.endsWith('.sql')).sort()
  const entries = [...manifest.migrations].sort((a, b) => a.filename.localeCompare(b.filename))

  assert.equal(manifest.migration_count, filenames.length)
  assert.equal(manifest.local_migration_count, filenames.length)
  assert.deepEqual(entries.map(entry => entry.filename), filenames)

  for (const entry of entries) {
    const bytes = await readFile(path.join(migrationsDir, entry.filename))
    assert.equal(entry.version, entry.filename.slice(0, 14), `${entry.filename} version`)
    assert.equal(entry.sha256, sha256(bytes), `${entry.filename} checksum`)
  }
})

test('migration manifest accurately records source/production drift and blocks unsafe pushes', async () => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const localVersions = new Set(manifest.migrations.map(entry => entry.version))
  const liveVersions = new Set(manifest.live_migrations.map(entry => entry.version))
  const expectedLiveOnly = [...liveVersions].filter(version => !localVersions.has(version)).sort()
  const expectedLocalOnly = [...localVersions].filter(version => !liveVersions.has(version)).sort()
  const recordedLiveOnly = manifest.live_only_migrations.map(entry => entry.version).sort()
  const recordedLocalOnly = manifest.local_only_migrations.map(entry => entry.version).sort()

  assert.equal(manifest.live_applied_migration_count, liveVersions.size)
  assert.equal(manifest.shared_migration_count, [...localVersions].filter(version => liveVersions.has(version)).length)
  assert.equal(manifest.live_only_migration_count, expectedLiveOnly.length)
  assert.equal(manifest.local_only_migration_count, expectedLocalOnly.length)
  assert.deepEqual(recordedLiveOnly, expectedLiveOnly)
  assert.deepEqual(recordedLocalOnly, expectedLocalOnly)

  if (expectedLiveOnly.length || expectedLocalOnly.length) {
    assert.equal(manifest.safe_to_push, false)
    assert.match(manifest.status, /BLOCKED/)
  }
})

test('migration checksum normalization is stable across Windows and Unix line endings', () => {
  const source = 'create table checksum_probe (id integer);\n'
  const windowsBytes = Buffer.from(source.replace(/\n/g, '\r\n'), 'utf8')
  const unixBytes = Buffer.from(source, 'utf8')

  assert.equal(sha256(windowsBytes), sha256(unixBytes))
})
