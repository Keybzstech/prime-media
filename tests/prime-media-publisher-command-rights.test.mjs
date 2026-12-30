import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const migration = readFileSync(new URL('../supabase/migrations/20261220173432_prime_media_command_managed_publisher_rights_production.sql', import.meta.url), 'utf8')
const gates = readFileSync(new URL('../supabase/migrations/20261220173452_prime_media_enforce_command_rights_in_research_and_media_gates.sql', import.meta.url), 'utf8')
const desk = readFileSync(new URL('../src/admin/PublisherRightsCommandDesk.jsx', import.meta.url), 'utf8')
const manager = readFileSync(new URL('../src/admin/NewsAutomationManager.jsx', import.meta.url), 'utf8')
const homepage = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')

test('publisher permission commands are explicit, admin-only and audited', () => {
  for (const command of ['ENABLE_FEED_INTAKE','DISABLE_FEED_INTAKE','GRANT_CONTENT_REUSE','REVOKE_CONTENT_REUSE','GRANT_FULL_TEXT_RESEARCH','REVOKE_FULL_TEXT_RESEARCH','GRANT_IMAGE_REUSE','REVOKE_IMAGE_REUSE','GRANT_COMMERCIAL_REUSE','REVOKE_COMMERCIAL_REUSE','REVOKE_ALL']) {
    assert.ok(migration.includes(`'${command}'`), `missing ${command}`)
    assert.ok(desk.includes(`'${command}'`), `UI missing ${command}`)
  }
  assert.match(migration, /v_role IS DISTINCT FROM 'admin'/)
  assert.match(migration, /newsroom_publisher_rights_audit/)
  assert.match(migration, /actor_user_id,actor_type,source_id,source_name,command,permission_changed,old_state,new_state/)
  assert.match(migration, /newsroom_account_is_active\(\)/)
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.newsroom_publisher_rights_command\(uuid,text,text,timestamptz\) FROM PUBLIC,anon/)
})

test('rights commands require no proof document, licence URL or mandatory reference', () => {
  assert.match(migration, /rights_reference IS NULL OR rights_reference !~\*/)
  assert.doesNotMatch(migration, /NOT NULL.*rights_reference/i)
  assert.match(migration, /rights_license_label text/)
  assert.match(desk, /No contracts, evidence documents, proof uploads or licence URLs are requested/)
  assert.match(desk, /p_license_label: license === 'none' \? null : license/)
})

test('admin command mode is not recorded as independent legal verification', () => {
  assert.match(migration, /IF NEW\.rights_management_mode='independently_verified' AND/)
  assert.match(desk, /Admin-granted operational permission/)
  assert.match(desk, /does not certify a publisher's legal authority/)
})

test('production rights migrations enforce expiry and replace the superseded draft', () => {
  assert.equal(existsSync(new URL('../supabase/migrations/20261220040000_prime_media_command_based_publisher_rights.sql', import.meta.url)), false)
  assert.match(migration, /public\.expire_publisher_rights_permissions\(\)/)
  assert.match(gates, /s\.rights_expires_at IS NULL OR s\.rights_expires_at>now\(\)/)
  assert.match(gates, /m\.rights_expires_at IS NULL OR m\.rights_expires_at>now\(\)/)
  assert.match(gates, /cron\.schedule\('prime-media-expire-publisher-rights'/)
})

test('publisher permission changes in the manager go only through the RPC command desk', () => {
  assert.match(manager, /PublisherRightsCommandDesk source=\{source\}/)
  assert.match(manager, /Publisher permissions must be changed through the command desk/)
  assert.doesNotMatch(manager, /Rights reference \(HTTPS licence URL/)
})

test('public homepage does not mount external RSS headline links', () => {
  assert.doesNotMatch(homepage, /LiveNewsWire/)
  assert.match(manager, /Public external headline links are disabled/)
})
