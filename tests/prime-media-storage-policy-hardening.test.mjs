import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sql = readFileSync(new URL('../supabase/migrations/20270102052128_prime_media_storage_role_guard_hardening.sql', import.meta.url), 'utf8')

test('news-images uploads require newsroom image-management permission', () => {
  assert.match(sql, /CREATE POLICY prime_active_media_insert[\s\S]*?WITH CHECK\s*\([\s\S]*?bucket_id <> 'news-images'::text[\s\S]*?public\.prime_media_can_manage_images\(\)/i)
})

test('news-images updates and deletes require newsroom image-management permission', () => {
  assert.match(sql, /CREATE POLICY prime_active_media_update[\s\S]*?USING\s*\([\s\S]*?public\.prime_media_can_manage_images\(\)[\s\S]*?WITH CHECK\s*\([\s\S]*?public\.prime_media_can_manage_images\(\)/i)
  assert.match(sql, /CREATE POLICY prime_active_media_delete[\s\S]*?USING\s*\([\s\S]*?public\.prime_media_can_manage_images\(\)/i)
})

test('non-news-images bucket access remains unchanged and no active-staff bypass remains', () => {
  assert.equal((sql.match(/bucket_id <> 'news-images'::text/g) || []).length, 4)
  assert.doesNotMatch(sql, /newsroom_account_is_active\(\)/i)
})

const legacyAdminSql = readFileSync(new URL('../supabase/migrations/20270102052434_prime_media_retire_legacy_admin_storage_policies.sql', import.meta.url), 'utf8')

test('legacy admin image policies are retired in favour of the active image-management gate', () => {
  assert.match(legacyAdminSql, /DROP POLICY IF EXISTS "Admins can upload news images"/)
  assert.match(legacyAdminSql, /DROP POLICY IF EXISTS "Admins can update news images"/)
  assert.match(legacyAdminSql, /DROP POLICY IF EXISTS "Admins can delete news images"/)
  assert.match(legacyAdminSql, /prime_media_authorized_storage_/i)
})
