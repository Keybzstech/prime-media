# Prime Media — final automated-publisher handover

**Snapshot date:** 20 December 2026 (final package refresh)  
**Existing production project:** `Keybzstech/prime-media`, `main`  
**Netlify site:** `prime-media-c8eefc`  
**Supabase project:** `lmvvilcrnbjezzltgegz`

## What was updated in this source bundle

1. Added an administrator-only publisher rights command desk with an explicit command preview, optional licence label, execution confirmation and recent audit history.
2. Added a migration defining the command RPC, permission audit table, optional licence metadata and a clear distinction between internal admin-granted operational permission and independently verified legal rights.
3. Removed the old publisher rights UI inputs that demanded documentary evidence URLs. Publisher permissions are now changed only through the audited command desk; notes and source metadata remain separately editable.
4. Removed the public external Live News Wire from the homepage. Public story links must lead to internal Prime Media article pages.
5. Added tests for all supported commands, administrator-only access, no-proof command grants, optional licence labels, audit logging, non-automatic grants and the no-external-wire homepage rule.
6. Updated the project README and added a read-only production verification SQL script.
7. Updated four stale regression assertions to match the current event-date research lanes, per-lane paid-search flag and retry intervals in the existing worker implementation.

## Publisher command set

- `ENABLE_FEED_INTAKE` / `DISABLE_FEED_INTAKE`
- `GRANT_CONTENT_REUSE` / `REVOKE_CONTENT_REUSE`
- `GRANT_FULL_TEXT_RESEARCH` / `REVOKE_FULL_TEXT_RESEARCH`
- `GRANT_IMAGE_REUSE` / `REVOKE_IMAGE_REUSE`
- `GRANT_COMMERCIAL_REUSE` / `REVOKE_COMMERCIAL_REUSE`
- `REVOKE_ALL`

No command is executed by default. The migration does not backfill grants to existing publishers. An administrator must explicitly issue each command. Optional licence labels are descriptive metadata, not evidence or proof.

## Production observations

- Automatic mode is enabled in Supabase (`approval_mode=automatic`, `publishing_mode=automatic`, `editorial_auto_enabled=true`).
- Ollama is the primary provider with `qwen2.5:3b`; paid AI fallback is disabled.
- RSS fetch, editorial preparation and due-publication cron jobs are active on one-minute schedules. RSS collection is configured at 60 minutes; the editorial preparation setting is 2 minutes.
- The production source registry currently has 16 enabled/approved RSS publishers; five have full-text research permission. Existing publisher flags were not changed by this local bundle.
- The latest inspected editorial run at 17:27 UTC attempted two research candidates, found zero research-ready candidates, saved zero drafts, scheduled zero publications and recorded no worker errors. Candidate research was held because the original publisher could not be extracted under its current permissions and approved independent matches were insufficient. Google News RSS returned HTTP 503, GDELT timed out, and targeted discovery returned no qualifying metadata leads. Search snippets do not count as evidence.
- One public Prime Media article exists: **“Kenya’s anti-doping bill awaits assent after Senate approval”**. It contains 327 words and passes the current publication-readiness function, including hero image and metadata checks. Its workflow record shows it was explicitly reviewed and manually authorized; it is not proof of an automatic publication success.
- Public external-wire sources are zero. The external headline widget has been removed from the homepage in this source bundle.

## Production SQL changes applied directly

The connected production Supabase project has now received two migrations:

- `20261220173432_prime_media_command_managed_publisher_rights_production`
- `20261220173452_prime_media_enforce_command_rights_in_research_and_media_gates`

These create the admin-only publisher command RPC, audit history, optional licence labels, optional expiry, an expiry worker scheduled every minute, and command-managed image/full-text permission checks. They do not require proof documents, licence URLs or documentary references for an admin command. They preserve the distinction between internal operational permission and independently verified legal rights.

The migration also leaves existing publisher flags unchanged. No new publisher permissions were granted. At verification, the database still had 22 sources, 16 enabled/approved sources, five pre-existing full-text flags, two pre-existing commercial-republication flags, zero command-managed grants, and zero public RSS-wire sources. The existing public article remained published and passed its publication-readiness check. The strict two-independent-publisher and 300-evidence-word gates were confirmed in the live database.

## Verification results

- `npm ci`: **passed** in the refreshed working copy.
- `npm run check`: **passed**: project audit with three environment-configuration warnings, **148 tests passed, 0 failed**, and Vite production client build succeeded. The added migration regression test checks the two real production migrations and the removal of the superseded active migration.
- Article prerendering: **not verified**; skipped because the local build did not have browser-safe Supabase and public-site URL configuration.
- Production SQL: **applied successfully** and verified through the connected Supabase project.
- Publisher command execution: **not invoked**; no new publisher permissions were granted. The RPC is restricted to authenticated active accounts whose `profiles.role` is exactly `admin`; anonymous and public execution are denied.
- Expiry worker: active on a one-minute cron schedule; a safe manual run processed zero expired records.
- No Netlify production deployment or GitHub push was made. The Netlify Agent Runner previously reported that the account had exhausted its AI credits.

## Release sequence

1. Extract the updated source bundle into the existing `Keybzstech/prime-media` checkout; do not recreate the project.
2. Do not reapply the superseded draft migration; it is archived outside `supabase/migrations/`. The two production migration records listed above have been exported byte-for-byte into the active source migration directory. Sync these into the Git repository, and reconcile the remaining local and remote migration history before any future schema deployment.
3. In the full repository checkout, install dependencies and run `npm run audit`, `npm test` and `npm run build`.
4. Deploy a Netlify preview and test the publisher command desk, admin-only RLS, audit history, RSS intake, full-text research, image reuse, expiry and revocation using a real administrator and a non-admin account.
5. Verify that revoked permissions stop future research/drafting while already published stories remain available for editorial review rather than being silently deleted.
6. Merge to the existing `main` branch and deploy only after preview and end-to-end tests pass.
7. Verify genuine automatic publication on the live site; a manually authorized article is not proof of automatic publication.

## Important status

The automated publisher is configured and its scheduled workers are running, but automatic publication is **not yet verified end-to-end**. The latest production research runs are correctly holding candidates that do not meet the independent evidence requirement. Do not bypass the two-independent-publisher / 300 qualifying evidence-word threshold, and do not report automatic publication success based on a manually published article.

No publisher permissions were granted automatically, no proof documents were requested, and the two production SQL migrations were applied directly without changing any existing publisher permission flags.

## Final live check and release blocker (20 December 2026, 22:15 EAT)

Netlify reports its current production deployment as ready, dated 17 December. The latest saved source has not been deployed. Supabase reports healthy status; automatic mode, mandatory featured images, 60-minute RSS collection, two-minute editorial preparation and Ollama Qwen 2.5:3b are active. Paid AI fallback is disabled. The latest checked editorial run (22:15 EAT) attempted two research candidates, held both, generated zero drafts and scheduled zero publications. The queue snapshot contained 404 held and 106 pending research records, and one publicly published, manually authorized article. No fresh production changes, publication, new publisher grants, Git push or Netlify deployment were made during this final refresh. The remaining release gates are Git integration, environment-configured preview, live end-to-end validation and genuine automatic publication of a qualifying story. See `PRIME_MEDIA_FINAL_RELEASE_PROMPT.md`.
