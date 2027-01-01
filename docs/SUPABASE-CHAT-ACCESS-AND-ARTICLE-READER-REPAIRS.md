# Prime Media — Supabase Chat Access & Article Reader Repairs

**Date:** 27 December 2026  
**Target:** `my-news-website` (`lmvvilcrnbjezzltgegz`)  
**Work type:** Live Supabase inspection, one targeted tracked migration, plus local frontend fixes

## Supabase access repair

- Confirmed the screenshot is an account PAT quota error: the Supabase account already has 20 personal access tokens.
- Confirmed the ChatGPT Supabase integration is authenticated separately and can list the target project, inspect its database, retrieve migration history, list Edge Functions, and run read-only SQL.
- Verified project status `ACTIVE_HEALTHY`, region `eu-west-1`, PostgreSQL `17.12`.
- No new PAT was created, no PAT was revoked, and no CLI login was attempted.
- Updated `START-HERE.md` with optional local CLI setup using a saved scoped PAT or a newly created project-scoped PAT. CLI login is not required for further chat-based Supabase work.

## Live Supabase findings

- 0 critical advisor findings; 7 warning groups with 148 affected-object findings (not 148 unique confirmed vulnerabilities).
- All 47 public tables have RLS enabled.
- Four public SECURITY DEFINER functions are intentionally callable by `anon`; do not bulk-revoke them.
- Applied migration `20261227074938_prime_media_public_rpc_publication_guards` through ChatGPT. Gallery, official comment replies and article-view RPCs now enforce published/public status, a non-future publication timestamp and a non-empty body.
- Live data check: 12 complete published/public articles; 0 future/undated public rows; 0 empty-body public rows; 0 rows in `article_comments`; 0 rows in `article_views`.
- Comment moderation is Admin-only under the live `is_news_admin()` / `admin_users` policies. Restrictive active-account policies narrow access; they do not grant it.

## Local article-reader fixes

1. Reader reply UI now allows replies only to original comments. Supabase's insert policy requires the parent comment to have `parent_id IS NULL`; the previous UI incorrectly offered a nested reply form that the database would reject.
2. The maximum thread depth now matches the live two-level policy, and the message explains the actual rule.
3. Admin comment moderation navigation, queue loading, notification action, overview panel and render gate are Admin-only, matching live SELECT/UPDATE/DELETE RLS permissions.
4. Public readers can still submit pending comments and view approved comments. No public engagement capability was removed.
5. Removed unused `depth-2` comment styling.

## Production safety

One tracked migration was applied through the connected Supabase integration: `20261227074938_prime_media_public_rpc_publication_guards`. It used `CREATE OR REPLACE FUNCTION` for three existing public RPCs, preserving their SECURITY DEFINER mode and existing EXECUTE grants. No table rows, policies, indexes, Auth settings, PATs or Edge Functions were changed. Invalid-ID probes returned zero/empty results without writing rows. Migration history remains mismatched (19 production-only and 9 local-only versions), so further production DDL deployment remains blocked pending reconciliation.
