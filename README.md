# THE PRIME MEDIA — newsroom platform

Existing React + Vite newsroom application with Supabase migrations, Edge Functions, scheduled workers, local AI integration and editorial administration. This is an incremental continuation of the existing Prime Media project, not a replacement website.

## Core publication contract

- Public news stories are Prime Media articles hosted internally. External RSS headlines are research/intake material only and must not be presented as public Prime Media articles.
- The public homepage no longer mounts the external Live News Wire.
- Automatic research-based publication requires at least two independent corroborating publisher domains and at least 300 qualifying source-evidence words. The originating publisher never counts as a corroborating publisher.
- Search snippets, discovery leads, duplicate/syndicated text and source headlines do not satisfy the evidence threshold.
- Automatic publication requires original article content, current source eligibility, a selected image, complete image attribution/metadata, and a locally stored image object.
- Manual and automatic publication routes are protected by database readiness checks. The publication trigger enforces the article and image requirements, not just the UI.
- Preparation and due-publication are separate scheduled processes. A successful drafting run is not proof that an article has been published.
- Ollama remains the local AI provider. Preserve `qwen2.5:3b` for editorial drafting and `moondream:v2` for image assistance. Paid generative-AI fallback remains disabled.

## Publisher permission commands

The new command-based rights feature is represented by:

- `src/admin/PublisherRightsCommandDesk.jsx`
- `supabase/migrations/20261220173432_prime_media_command_managed_publisher_rights_production.sql`
- `supabase/migrations/20261220173452_prime_media_enforce_command_rights_in_research_and_media_gates.sql`
- `tests/prime-media-publisher-command-rights.test.mjs`

It provides explicit administrator commands for feed intake, content reuse, full-text research, image reuse, commercial reuse and revocation. No proof documents, contracts, certificates, licence URLs or attachments are requested. A licence label is optional metadata. The audit record distinguishes an administrator's internal operational grant from legal rights independently verified; it must never describe a command as independent legal verification. The two active migration files are exact exports of the production migration records and must not be reapplied to that database. No source permissions are granted by default.

## Important files

- `src/admin/NewsAutomationManager.jsx` — newsroom operations and publisher administration.
- `src/admin/PublisherRightsCommandDesk.jsx` — administrator command interface and audit history.
- `supabase/functions/news-article-research/` — source research and independent evidence collection.
- `supabase/functions/news-editorial-draft/` — local AI editorial drafting.
- `supabase/functions/newsroom-automation-worker/` — scheduled preparation, research continuation, photo discovery and publication handoff.
- `supabase/functions/news-image-search/` and `news-image-download/` — image discovery and local media import.
- `supabase/functions/_shared/` — evidence, automation, image and publication policy helpers.
- `supabase/operations/PRIME_MEDIA_AUTOMATED_PUBLISHER_FINAL_VERIFY.sql` — read-only production verification.

## Local setup

1. Install Node.js 22 or a compatible supported release.
2. Run `npm ci` from the repository root.
3. Configure local browser-safe Supabase variables in `.env.local` using only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (or the supported anon-key fallback). Never commit `.env` files or service-role keys.
4. Run `npm run dev`.
5. Run `npm test`, `npm run audit`, and `npm run build` before deployment.

## Windows local AI workers

The distributed Ollama laptop worker installer, credential importer, health preflight and optional scheduled-task helper are in `scripts/local-ai/`. Follow [`docs/LOCAL_AI_WORKER_WINDOWS.md`](docs/LOCAL_AI_WORKER_WINDOWS.md). Each device uses its own revocable credential protected with Windows DPAPI. The worker only performs private AI preparation; editorial review and server-side publication gates remain in force.

## Release and deployment safety

- The publisher-rights migrations are already applied in production. The obsolete draft is retained for historical reference outside the active migration directory. Compare all local and remote migration histories before any future schema deployment.
- Do not grant any publisher permissions globally or by default.
- Do not expose third-party RSS intake headlines as Prime Media stories. The public `/rss.xml` feed contains only published Prime Media article metadata.
- Keep service-role credentials and provider secrets in Supabase/Netlify environment settings, never in source files.
- Verify the preparation cron and due-publication cron separately. Never infer successful publication from a draft count.
- Use `supabase/operations/PRIME_MEDIA_AUTOMATED_PUBLISHER_FINAL_VERIFY.sql` after deployment and inspect actual article rows, image objects, cron outcomes and run logs.
- Keep the production deployment on the existing `Keybzstech/prime-media` repository and `main` branch. This working source snapshot has no `.git` metadata, so it cannot push or create a GitHub commit by itself.

## Current source-bundle verification

- Automated tests: **508 passed, 0 failed, 0 skipped**. See `REPAIR-STATUS-2027-01-01.md`.
- JavaScript/JSX syntax, standalone Node syntax and CSS structural checks passed.
- `npm ci` could not complete because the npm registry returned DNS `EAI_AGAIN` errors. The Vite production build therefore could not be run in this environment.
- No Cloudflare Pages deployment, Supabase database mutation or Edge Function deployment was performed.
- The migration manifest intentionally retains `safe_to_push: false`: four live-version SQL sources are reconstructed and unverified, with 48 live-only and 9 local-only versions still requiring reconciliation.
- No `.env.local`, service-role key or Edge Function secret is included in this source bundle.

The remaining release gates are listed in `REPAIR-STATUS-2027-01-01.md`.


## Production database update — 20 December 2026

The command-driven publisher-rights SQL has been applied directly to the connected Supabase project. See `supabase/operations/PRIME_MEDIA_PRODUCTION_SQL_APPLIED_20261220.md` for the migration versions, RPC contract, commands and verification. No publisher permissions were granted automatically. Do not reapply the superseded draft migration retained in `supabase/operations/archived-migrations/`.

**Latest release note:** See [verified repair and manual deployment](PRIME_MEDIA_VERIFIED_REPAIR_20261220.md) for the 20 December corrective release and current production/test status. Earlier snapshots are historical.


## Cloudflare Pages — canonical production

The canonical public website is `https://the-prime-media.pages.dev`. Production frontend hosting is intended to run on Cloudflare Pages from the `main` branch, with `npm run build` and `dist` as the build output. Configure the required public environment variables and verified publisher contact details before deployment. Follow [CLOUDFLARE_PAGES_DEPLOYMENT.md](./CLOUDFLARE_PAGES_DEPLOYMENT.md) for the release checklist.

The existing `netlify.toml` is retained for compatibility and legacy preview use. Do not switch production traffic to Netlify or rename/delete the existing Netlify site as part of routine releases. Cloudflare account/dashboard controls are not connected here, so repository preparation does not claim a production Pages deployment or DNS change.

## Migration reconciliation warning

Production migration history contains versions whose original SQL sources are not present in this repository, as documented in `supabase/MIGRATION_RECONCILIATION_MANIFEST.json`. Do not replay the migration directory, run an unconditional `supabase db push`, or treat this branch as a complete production migration baseline. Recover the missing SQL from a trusted backup or prepare a separately reviewed schema baseline. The storage role-guard migration is review material until its policy effects are checked against live production.


## Cloudflare Pages production settings

- Build command: `npm run build`
- Build output directory: `dist`
- Canonical origin: `https://the-prime-media.pages.dev`
- Security and cache headers are served from `public/_headers`.
- Configure only the public browser values from `.env.example` as Pages environment variables. Never expose service-role keys or Edge Function secrets in `VITE_*` variables.
