# Prime Media — Administrator Settings Access Fix

## What was fixed

- Added the missing tracked Supabase migration for `newsroom_breaking_animation_settings`, which the public site and Admin Dashboard already read and update.
- Seeded the singleton settings row with the same defaults used by the UI: enabled, pulse animation, speed 5, ticker on, sparks on, sound off.
- Enabled Row Level Security.
- Public visitors and signed-in readers can read only the public Breaking News display preferences.
- Only an authenticated, active Prime Media Admin can update the settings, enforced by the existing `prime_newsroom_is_admin()` database function and RLS.
- Writers, Editors and Subadmins cannot update these administrator-only settings.
- Added safe animation-style, speed and singleton-row constraints.
- Added an update trigger to record `updated_at` and `updated_by`.
- Added the settings table to Supabase Realtime when the publication is available.
- Added a clear Administrator settings access note in the Admin Dashboard.
- Added seven regression tests covering Admin visibility, settings tabs, non-admin restrictions, row security, seed defaults and audit metadata.

## Admin settings available

The existing Admin-only Settings screen continues to provide:

1. Breaking News — animation, speed, ticker, sparks and sound.
2. Header & Footer — public navigation topics, links and footer presentation.
3. Staff Permissions — newsroom role capabilities and delegated access.

The Settings navigation item and Settings content remain hidden from non-admin roles. The database independently enforces write permissions; changing client-side UI does not grant access.

## Required Supabase step

The migration has been added to the project but has **not** been applied to the live Supabase database.

Apply `supabase/migrations/20261227000100_prime_media_admin_settings_access.sql` in the Supabase Dashboard SQL Editor, using the SQL file from this package. Run it as a database owner/admin. Do not run it using a browser anon/publishable key.

The migration assumes the existing `public.prime_newsroom_is_admin()` function from the Prime Media newsroom authorization migrations is already installed. That function checks the Admin profile role and active newsroom account status.

## Validation

- Full Node test suite: **430 passed, 0 failed**.
- New Admin Settings regression tests: **7 passed, 0 failed**.
- Existing admin-only UI gating retained.
- Production Vite audit/build was not run because `node_modules` is not installed in this packaging environment. Run `npm ci` and `npm run check` locally before deployment.
- No live database was changed and no production deployment was performed.

## Installation

Extract the complete ZIP over the existing project directory, preserve `.env.local`, install dependencies and run `npm run check`. Then apply the migration in Supabase before testing Settings saves.
