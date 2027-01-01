# Prime Media — Live Migration Reconciliation Status

**Checked:** 27 December 2026  
**Supabase project:** `lmvvilcrnbjezzltgegz`  
**Method:** Supabase project inspection, one tracked visibility-guard migration, migration-history and local source inventory checks.

See `docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md` for the live security, Edge Function, schema and deployment repair review.

## Current comparison

| Measure | Count |
|---|---:|
| Production-applied migration versions | 105 |
| Migration SQL files in current source | 95 |
| Versions present in both | 86 |
| Production versions missing from source | 19 |
| Local versions not applied in production | 9 |

## Production-applied versions whose SQL file is missing locally

- `20261216214801` — `prime_media_photo_provider_pause`
- `20261217053437` — `prime_media_article_completeness_repair`
- `20261217063935` — `prime_media_visible_text_publication_security_hardening`
- `20261217065916` — `validate_published_body_revisions_and_align_word_message`
- `20261217070944` — `hold_incomplete_archive_and_normalize_basketball_preview`
- `20261217073222` — `apply_revision_image_with_copy_and_check_restoration`
- `20261218080916` — `allow_automated_verified_media_imports`
- `20261218124029` — `prime_newsroom_geo_route_v1`
- `20261219101252` — `grant_service_role_read_for_manual_editorial_work`
- `20261219132556` — `prime_media_clean_article_archive_20261219_v3`
- `20261219132733` — `prime_media_clean_stale_ingestion_backlog_20261219`
- `20261219132850` — `prime_media_clear_legacy_article_engagement_20261219`
- `20261219133322` — `prime_media_enable_guarded_automatic_publishing_20261219_v2`
- `20261219134516` — `prime_media_hold_stale_rss_items_20261219`
- `20261219134532` — `prime_media_run_freshness_filtered_feed_20261219`
- `20261219134727` — `prime_media_align_editorial_scheduler_interval_20261219`
- `20261222120043` — `verified_article_gallery_production`
- `20261223030341` — `repair_automatic_publication_pipeline`
- `20261223154452` — `add_secure_newsroom_bulk_publish`

## Local migration files not present in production history

- `20261212000100_prime_media_image_management_authorization.sql`
- `20261214000100_prime_media_historical_published_image_recovery.sql`
- `20261214000200_prime_media_historical_image_recovery_bulk.sql`
- `20261214000400_prime_media_editorial_revisions_visibility_official_replies.sql`
- `20261222023800_allow_authorized_staff_private_draft_creation.sql`
- `20261222045456_verified_article_gallery.sql`
- `20261227000100_prime_media_admin_settings_access.sql`
- `20261227000200_prime_media_newsletter_audience.sql`
- `20261227000300_prime_media_advertising_revenue_management.sql`

## Required safeguards

- Do not run `supabase db push`, migration repair, database reset, or production migration deployment while these differences remain unresolved.
- Recover production-applied SQL from trusted Git history or backups; migration names alone are not sufficient to recreate a safe migration.
- Review every local-only migration against the current production schema. A version mismatch may represent a superseded migration, an unapplied change, or an equivalent migration under another version.
- Validate the reconciled history in a staging branch before production changes.

## Verification

- The live Supabase project is currently `ACTIVE_HEALTHY`.
- Supabase reported no critical issues in its current issue checks.
- The current Node test suite passes 477/477, including migration-manifest integrity, public RPC visibility and article-reader permission tests.
- The Vite audit/build could not be run because npm registry access failed with DNS `EAI_AGAIN`; Vite is not installed in this environment.
- One tracked migration was applied separately through ChatGPT; it replaced three public RPC definitions and changed no table rows or RLS policies.

## Additional source repair completed

The local advertising-revenue migration was hardened before it can be considered for deployment: payment validation now runs when `amount` changes as well as when the contract or currency changes, preventing an amount-only update from bypassing the contract-balance limit. The two `SECURITY DEFINER` trigger functions now explicitly revoke direct execution from `PUBLIC`, `anon`, and `authenticated`. Static regression assertions cover both protections. The migration SHA-256 in the source manifest was refreshed after the change.

## Live schema check

A read-only query confirmed that `newsroom_breaking_animation_settings` exists in production, but the following tables from the pending 27 December migrations are absent: `newsletter_subscribers`, `newsletter_campaigns`, `newsletter_signup_attempts`, `advertisers`, `ad_campaign_contracts`, `ad_revenue_payments`, and `sponsored_story_disclosures`. The settings table exists even though its migration version is not recorded as applied, which is another reason not to infer schema state from migration history alone.


New shared migration applied via ChatGPT Supabase integration: `20261227074938_prime_media_public_rpc_publication_guards`. Local and live counts are now 95 and 105; shared 86; production-only 19; local-only 9. `safe_to_push` remains false.


## Latest read-only verification

The connected Supabase integration returned 105 applied migration versions. The target version `20261227074938` (`prime_media_public_rpc_publication_guards`) is present in the live history. The three public RPC definitions were read back and confirmed to retain the published/public/future-date/non-empty-body checks and their existing `anon` and `authenticated` EXECUTE grants. The remaining 19 production-only and 9 local-only migration differences are still unresolved.
