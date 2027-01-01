# Prime Media — Live Supabase Audit & Safe Repair Plan

**Review date:** 27 December 2026  
**Target:** Connected production Supabase project `my-news-website`  
**Database:** PostgreSQL 17.12  
**Project status:** Active and healthy  
**Review type:** Read-only inspection plus one targeted, non-destructive function migration applied through the connected Supabase integration.

## 0. ChatGPT connection and current token error

The Supabase integration connected to ChatGPT is authenticated independently of the local Supabase CLI. It successfully listed and inspected the target project `lmvvilcrnbjezzltgegz`, which is `ACTIVE_HEALTHY`. The CLI error in the user's screenshot does not block this chat connection.

The screenshot reports that the account already has 20 personal access tokens and cannot create another CLI sign-in token. Supabase's current documentation confirms that the browser `supabase login` flow creates a full-access token. Recommended CLI recovery:

1. Review existing PATs at `https://supabase.com/dashboard/account/tokens`.
2. Revoke only a token confirmed unused by any application, CI job, or teammate.
3. If the token value for an existing scoped PAT was saved, pass it through `SUPABASE_ACCESS_TOKEN` for the current shell session.
4. If a new PAT is required, create a scoped token for this project with read-only **Project settings**, **API keys**, and **API key secrets** permissions for `supabase link`.
5. Avoid creating another legacy full-access PAT via the browser login flow.

The user can continue Supabase work in this chat without completing CLI sign-in. Supabase CLI v3 also targets the local stack by default for database commands; use explicit `--remote` for hosted reads and never run a hosted mutation without reviewing its target and confirmation prompt.

Current live advisor snapshot: **0 critical findings** and **7 warning groups** (148 affected-object findings as reported by the advisor; these are not 148 unique confirmed vulnerabilities). Warning groups: 4 anonymous SECURITY DEFINER functions, 33 anonymous-access policy objects, leaked-password protection disabled, 30 RLS initplan findings, 57 authenticated SECURITY DEFINER functions, 2 duplicate-index findings, and 21 multiple-permissive-policy groups. Preserve intentionally public functions and policies; review exact function bodies and role predicates rather than bulk-revoking privileges.

## 1. Live platform facts

| Item | Live state |
|---|---:|
| Applied migration versions | 105 |
| Public tables | 47 |
| Public tables with RLS enabled | 47 |
| Public tables without RLS | 0 |
| Active Edge Functions | 14 |
| PostgreSQL engine | 17.12 |

All public tables returned by the live schema inventory have RLS enabled. That is a good baseline, but individual policies and privileged functions still require review.

## 2. Migration history is not safe to deploy

The current project has 95 migration files and production has 105 applied versions. The reconciliation manifest reports:

- 86 versions shared between local source and production.
- 48 live-only version identifiers, plus four reconstructed source bodies that are not verified against production.
- 9 local-only versions not recorded as applied in production.
- `safe_to_push: false`.

### Live-only versions — 48 by current version comparison

The following names are the initial recovered subset from the earlier audit. The current complete version list is in `supabase/MIGRATION_RECONCILIATION_MANIFEST.json`; do not treat this older subset as exhaustive.

| Version | Live migration name |
|---|---|
| 20261216214801 | prime_media_photo_provider_pause |
| 20261217053437 | prime_media_article_completeness_repair |
| 20261217063935 | prime_media_visible_text_publication_security_hardening |
| 20261217065916 | validate_published_body_revisions_and_align_word_message |
| 20261217070944 | hold_incomplete_archive_and_normalize_basketball_preview |
| 20261217073222 | apply_revision_image_with_copy_and_check_restoration |
| 20261218080916 | allow_automated_verified_media_imports |
| 20261218124029 | prime_newsroom_geo_route_v1 |
| 20261219101252 | grant_service_role_read_for_manual_editorial_work |
| 20261219132556 | prime_media_clean_article_archive_20261219_v3 |
| 20261219132733 | prime_media_clean_stale_ingestion_backlog_20261219 |
| 20261219132850 | prime_media_clear_legacy_article_engagement_20261219 |
| 20261219133322 | prime_media_enable_guarded_automatic_publishing_20261219_v2 |
| 20261219134516 | prime_media_hold_stale_rss_items_20261219 |
| 20261219134532 | prime_media_run_freshness_filtered_feed_20261219 |
| 20261219134727 | prime_media_align_editorial_scheduler_interval_20261219 |
| 20261222120043 | verified_article_gallery_production |
| 20261223030341 | repair_automatic_publication_pipeline |
| 20261223154452 | add_secure_newsroom_bulk_publish |

### Local-only versions — 9 by current version comparison

- `20261212000100_prime_media_image_management_authorization.sql`
- `20261214000100_prime_media_historical_published_image_recovery.sql`
- `20261214000200_prime_media_historical_image_recovery_bulk.sql`
- `20261214000400_prime_media_editorial_revisions_visibility_official_replies.sql`
- `20261222023800_allow_authorized_staff_private_draft_creation.sql`
- `20261222045456_verified_article_gallery.sql`
- `20261227000100_prime_media_admin_settings_access.sql`
- `20261227000200_prime_media_newsletter_audience.sql`
- `20261227000300_prime_media_advertising_revenue_management.sql`

The candidate migration folder contains competing historical files for versions `20261202000900` and `20261202001000`. The candidate README says some earlier migration recovery work is incomplete. Those hash-prefixed candidate files must stay outside the deployable migrations directory until their exact contents and dependencies are verified.

**Action:** recover the exact 48 live-only production-applied SQL files and exact bodies for all four reconstructed live-version migrations from trusted Git history, release archives or backups; compare all 140 distinct version identifiers; resolve the 9 local-only versions; regenerate the manifest. Never reconstruct SQL from migration names alone.

**Do not run `supabase db push`, `supabase migration repair`, `supabase db reset`, or `supabase migration up` against production during this mismatch.**

## 3. Edge Function source mismatch

### Present in local source but not listed as deployed

- `newsletter-send`
- `newsletter-subscribe`

The public newsletter component and Admin newsletter manager call these functions. The connected production project currently does not list them as active deployments. The newsletter flow therefore needs deployment and table readiness verification before being treated as live.

### Active in production but missing from local function source

- `admin_get_staff_statuses`
- `newsroom_chat_conversations`
- `newsroom_chat_messages`

The deployed source was retrieved for inspection:

- `admin_get_staff_statuses` is an older Step 12G staff-status function. The current local `admin-manage-staff` Step 13H function already implements `list_statuses` and `set_status`, plus newer staff-directory and invitation operations. The older function is not called by the current React source scan. Its CORS allowlist contains only local development origins, not the production Pages origin. In the last 24 hours, `admin_get_staff_statuses` had no logged requests while `admin-manage-staff` had 74. Treat the old endpoint as a retirement candidate after a longer log window and external-client check.
- `newsroom_chat_conversations` and `newsroom_chat_messages` are generic Supabase Hello-world `withSupabase` templates; their deployed source does not implement chat behavior. Neither had logged requests in the last 24 hours. They are retirement candidates, but do not delete them until external clients and deployment history are checked.
- `public-news-wire` is present in local source and production and received 8 requests in the last 24 hours, even though the current React public-wire component is not mounted. Preserve it and identify the caller before changing the public-wire integration.
- `news-automation` and `newsroom-automation-worker` are actively called by the scheduled worker path and return successful responses in the recent logs. Preserve their current behavior.

The three extra function sources were retrieved through the Supabase project and inspected; no function was redeployed or deleted.

## 4. Live feature schema gaps

The current production public schema does not list these tables that exist in local migrations/source:

- Newsletter subscriber and campaign records.
- `advertisers`.
- `ad_campaign_contracts`.
- `ad_revenue_payments`.
- `sponsored_story_disclosures`.

This means the newsletter and commercial revenue source features are not fully installed in the connected production database. The revenue manager and public sponsored disclosure must not be described as production-ready until the migration history is reconciled and the tables are installed and verified.

## 5. Security and performance advisor findings

The live Supabase advisor returned completed security, performance and health checks with the following warning groups:

| Finding | Count |
|---|---:|
| Public can execute SECURITY DEFINER functions | 4 |
| Authenticated can execute SECURITY DEFINER functions | 57 |
| RLS auth initialization-plan findings | 30 |
| Multiple permissive policy groups | 21 |
| Duplicate indexes | 2 |
| Leaked-password protection disabled | 1 |
| Anonymous-access policy advisory | 33 affected objects |

### 4 public SECURITY DEFINER functions

| Function | Intended public purpose | Review note |
|---|---|---|
| `newsroom_record_ad_event(uuid,text,uuid)` | Record eligible ad impressions/clicks | Checks campaign active window, media and event type; deduplicates per view |
| `prime_media_public_article_gallery(uuid)` | Return approved public gallery metadata | Now checks published/public status, publication timestamp and non-empty body |
| `prime_media_public_comment_replies(text)` | Return published newsroom replies | Now checks published/public status, publication timestamp and non-empty body |
| `record_article_view(text,uuid,uuid)` | Record a public article view | Now checks published/public status, publication timestamp and non-empty body |

These functions are public-facing endpoints by design, so blindly revoking all anonymous execution would break public ad tracking, gallery, reply or view features. The three article RPC publication predicates were hardened in migration `20261227074938_prime_media_public_rpc_publication_guards`; their existing anonymous/authenticated EXECUTE grants were preserved. `newsroom_record_ad_event` remains unchanged because it validates the active campaign window, available media and allowed event type, then deduplicates by view ID.

A live read-only data check found 12 published/public article rows, all 12 with a non-empty body and a publication timestamp that is not in the future; there were 0 future/undated and 0 empty-body rows. `article_comments` and `article_views` currently contain 0 rows. Thus the predicate gaps were a consistency/security-hardening issue, not evidence that hidden rows were exposed. Migration `20261227074938_prime_media_public_rpc_publication_guards` now aligns all three article RPC predicates with the exact public-article visibility rule.

### 57 authenticated SECURITY DEFINER functions

The review found 57 functions executable by `authenticated`. Most inspect `auth.uid()` or call a permission helper. Three helper functions without a direct `auth.uid()` token delegate to guarded helpers:

- `newsroom_chat_is_staff()` delegates to `is_newsroom_chat_staff()`.
- `newsroom_chat_set_status(uuid,text)` checks `is_newsroom_chat_staff()`.
- `staff_check_pending_invitation()` delegates to `staff_pending_invitation_kind()`, which resolves the invitation against `auth.uid()`.

The warning does not prove these functions are exploitable. Review each function's authorization contract and grants; do not revoke required newsroom functions or change them to SECURITY INVOKER without checking their RLS and ownership requirements.

### Comment moderation permission scope

The live `article_comments` table has useful protections: public readers can see only approved comments on complete published articles; new public submissions must be pending, include a 2–60 character author name and 3–2,000 character comment, and reply only to an approved top-level comment on the same article. Database triggers also prevent cross-article replies and limit thread depth.

The effective moderation permission is Admin-only:

- `Admins view all comments` grants the pending/approved/rejected moderation queue through `is_news_admin()`.
- `is_news_admin()` checks `public.admin_users`; the live join currently shows one matching account and its profile role is `admin`.
- `Admins update comments` and `Admins delete comments` also use `is_news_admin()`.
- `Admins can manage all comments` checks `profiles.role = 'admin'`.
- `newsroom_active_comments_update` and `newsroom_active_comments_delete` are **RESTRICTIVE** policies. They narrow an already-permitted operation to active accounts; they do not independently grant staff access. They are not a broad active-staff grant.
- Non-Admin readers/staff may see only approved comments through the public read policy and cannot see the pending moderation queue.

The Admin UI previously exposed the moderation workspace and attempted to load all comments for every newsroom role. This caused non-Admin staff to see an empty/partial queue and controls that Supabase RLS would reject. The local UI is now aligned: comment moderation navigation, data loading, notification action and moderation page are Admin-only. Public approved-comment display and public pending-comment submission remain available.

If the product later requires Editors or Subadmins to moderate comments, introduce an explicit `moderate_comments` capability and update SELECT/UPDATE/DELETE RLS policies together, with role-by-role tests. Do not broaden the current RLS rules by hiding or showing UI alone.

### Multiple permissive policies

The 21 groups include overlapping policies on:

- `ads`
- `article_comments`
- `articles`
- `newsroom_staff_permissions`
- `newsroom_verified_media`
- `profiles`

Examples include multiple admin/comment policies and duplicate/overlapping verified-media read/insert policies. Some policies encode backward compatibility or distinct permission scopes. Consolidate only after comparing the exact `USING` and `WITH CHECK` expressions and preserving every intended role.

### Duplicate indexes

Two exact duplicate index pairs exist:

- `article_reactions`: `reactions_article_id_idx` and `reactions_article_idx`, both on `(article_id)`.
- `comments`: `comments_parent_id_idx` and `comments_parent_idx`, both on `(parent_comment_id)`.

These are candidates for one-index retention after verifying constraints, query plans and dependencies. The tables currently appear to be legacy and show zero estimated rows.

### RLS initialization-plan findings

Thirty policies can likely be optimized by wrapping stable auth expressions such as `auth.uid()` in scalar subqueries, as recommended by Supabase. This is a performance-only refactor: preserve exact row access semantics and test all roles.

### Leaked-password protection

Supabase Auth reports leaked-password protection as disabled. This is an Auth project setting, not a SQL migration. Enable it in Supabase Dashboard → Authentication → Security and Protection → Leaked Password Protection, then test sign-in, signup and password reset. The connected toolset did not expose an Auth settings mutation, so no setting was changed.

### `cron` policies

The `cron.job` and `cron.job_run_details` policies target `public` but use `username = CURRENT_USER`. Review whether the `cron` schema is exposed through the Data API and whether those policies are needed. Do not remove scheduler policies without verifying active jobs and the scheduler's owner role.

## 6. Legacy duplicate data models

The current React public experience uses:

- `article_comments` for reader discussion.
- `article_likes` for likes.
- `article_views` for readership.
- `newsroom_official_comment_replies` for official newsroom responses.
- `newsroom_news_sources` and `newsroom_ingestion_queue` for source intake.

The live database also has legacy alternatives:

- `comments`
- `article_reactions`
- `news_sources`
- `news_inbox`

Estimated row counts at the time of review:

| Legacy/current table | Estimated rows |
|---|---:|
| `comments` | 0 |
| `article_reactions` | 0 |
| `article_comments` | 0 |
| `article_likes` | 0 |
| `news_sources` | 0 |
| `news_inbox` | 0 |
| `newsroom_news_sources` | 23 |
| `newsroom_ingestion_queue` | 1,563 |

Estimated row counts are planner statistics, not an exact count. The modern source-ingestion queue is active and must be preserved. Legacy tables should be retired only after checking all SQL functions, triggers, cron jobs, storage flows, API clients and historical retention requirements.

## 7. Additional configuration issue

The uploaded source contains `.env.example` and a browser-safe Supabase client, but no `supabase/config.toml` or `supabase/config.jsonc`. The Supabase CLI project configuration is therefore incomplete. After source reconciliation, initialize the CLI configuration with `npx supabase init`, inspect the generated file and link only the verified project.

The package uses Supabase CLI v3.6.0. CLI v3 database commands target the local stack by default; remote operations must explicitly target the linked project using the current CLI's `--remote` syntax and hosted mutations require confirmation. Do not copy old v2 command recipes blindly.
The ChatGPT Supabase integration is already connected and can inspect/manage this project without the local CLI PAT. CLI setup is optional for chat-based work; see `START-HERE.md` for scoped-token recovery if local terminal access is needed.

## 8. Repair order

1. Recover and reconcile migration history.
2. Recover missing deployed Edge Function source.
3. Create a staging/backup-equivalent validation target.
4. Align public RPC visibility predicates with the published-article RLS predicate (completed for gallery, official replies and article views in `20261227074938`).
5. Enable leaked-password protection in Auth settings and test login/reset.
6. Consolidate legacy and duplicate policies after role-by-role tests.
7. Remove duplicate indexes through a tracked migration.
8. Optimize RLS initplans without changing row visibility.
9. Deploy newsletter functions and apply newsletter schema only after reconciliation.
10. Deploy advertiser/revenue schema and validate the public sponsored disclosure.

## 9. Verification record

- Live project status: Active/Healthy.
- Database version: PostgreSQL 17.12.
- Public tables: 47.
- RLS enabled: 47/47.
- Applied migrations: 105.
- Active Edge Functions: 14.
- One migration (`20261227074938_prime_media_public_rpc_publication_guards`) was applied through the connected Supabase integration. It replaced three function definitions only; it did not change table rows, policies, function grants, indexes, Auth settings or Edge Functions.
- All verification SQL queries were SELECT-only or invalid-ID no-op probes.
- Migration history remains blocked: 48 live-only and 9 local-only versions, plus four reconstructed live-version source bodies.
