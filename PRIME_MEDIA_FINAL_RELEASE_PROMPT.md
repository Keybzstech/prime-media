# PRIME MEDIA — FINAL RELEASE, INTEGRATION AND PRODUCTION ACCEPTANCE

Act as the senior full-stack, Supabase, AI newsroom and Netlify release engineer responsible for completing the existing Prime Media application. This is the final execution phase, not a request for another plan, redesign-from-scratch, or unverified deployment.

## 1. Existing system and authoritative inputs

- Repository: `Keybzstech/prime-media`; production branch: `main`.
- Production website: https://prime-media-c8eefc.netlify.app/.
- Supabase project: `lmvvilcrnbjezzltgegz`.
- Frontend: React/Vite; backend: existing Supabase database, Edge Functions, and scheduled jobs; hosting: existing Netlify site.
- Use the accompanying reconciled source bundle and the existing Git checkout. Do not initialize a replacement repository, create a new Netlify site, discard unrelated local changes, or regenerate credentials.
- Preserve the current Qwen 2.5:3b local Ollama drafting provider, Moondream v2 image assistance, free research/image discovery services, 60-minute RSS intake, two-minute editorial preparation, and disabled paid AI fallback.

## 2. Verified baseline as of 20 December 2026

- The refreshed package passed dependency installation, the application audit (three local configuration warnings), 148 regression tests, and the Vite production client build. Article prerendering was skipped locally because browser-safe build configuration was absent.
- The current Netlify production deployment is ready but dates to 17 December; this refreshed source has not been deployed. The package has no `.git` metadata; integrate it into the user's real checkout and verify the actual branch, diff, remote and commit.
- The production database is healthy. It has automatic editorial/publishing mode enabled, a mandatory featured image, one public manually authorized article, 404 research-held records and 106 pending records at the latest snapshot. The last inspected editorial run attempted two research items, held both, drafted zero articles and scheduled zero publications. Genuine automatic publication remains unverified.
- Both live publisher-rights migrations have been exported exactly from production history: `20261220173432_prime_media_command_managed_publisher_rights_production.sql` and `20261220173452_prime_media_enforce_command_rights_in_research_and_media_gates.sql`. The obsolete `20261220040000_prime_media_command_based_publisher_rights.sql` is archived outside the active migrations folder. Never rerun the two applied migrations or automatically grant publisher permissions. Reconcile all remaining migration history before any schema deployment.

## 3. Integrate and verify the release first

1. In the actual Git checkout, inspect `git status`, branch, remote and local changes. Create or use the dedicated release branch only after preserving existing work. Compare the reconciled source against the checkout; merge changes deliberately rather than overwriting the entire working tree. Review deletion of the obsolete active migration and addition of its archive and exact production replacements.
2. Install dependencies from the lockfile and run `npm run check`. Confirm the full build and prerendering with the existing, correctly scoped browser-safe Netlify environment variables. Never place service-role credentials or paid-provider secrets in frontend code, committed `.env` files, logs or artifacts.
3. Inspect current database functions, triggers, migrations, RLS, role-specific permissions, scheduled jobs, Edge Function versions and run logs. Confirm the exact applied migration versions without reapplying them. Use read-only checks first; any necessary further schema changes must be reviewed, minimal and reversible.
4. Commit the reviewed change to the actual Git branch, push it and create a Netlify Deploy Preview. Do not publish the preview over production. Verify its actual URL, build logs, tested commit and public pages. If an Agent Runner is needed, obtain explicit fresh permission for any credit-consuming run; if credits are unavailable, use the authenticated existing Git/Netlify deployment workflow rather than evading the limit.

## 4. Complete the end-to-end newsroom workflows

### Automatic mode

Discover genuine current news → normalize and deduplicate → research the originating story → independently corroborate with at least two qualifying independent publisher domains and at least 300 qualifying evidence words → generate original Prime Media editorial content → locate, verify and internally store appropriate reusable imagery → validate caption, credit, source, alt text, article content, metadata and publication readiness → schedule and publish automatically → verify the internal article URL on the public website.

Prioritize the actual research bottleneck. Diagnose extraction eligibility, configured publisher permission, independent source matching, search-provider failures, retry state, and candidate scheduling. Improve discovery, lawful extraction and fallback strategies, not the integrity threshold. Public visibility is allowed only for genuine qualified internal articles. Never count snippets as evidence, fabricate source material, grant legal rights merely by administrative command, publish copied articles, or use test/dummy articles to simulate success. A research hold is the correct outcome if evidence or image rights are inadequate. Confirm an actual automatic authorisation trail, queue/article association, publication timestamp, internal route, image rendering and live public data before claiming success.

### Human mode

Human-created, submitted or uploaded content goes to Drafts and remains unpublished until an authorised editor edits, rewrites, proofreads, verifies images and approves it for manual publication or an explicitly editor-authorised schedule. Validate that the automatic worker cannot pick up or publish human drafts. Verify access as an administrator, editor and ordinary non-editor, with no unsafe test content published publicly.

## 5. Finish the premium public website

Preserve Prime Media's identity and improve the existing design, rather than replacing the application. Validate the masthead, category and region navigation, lead stories, responsive article cards, latest/trending news, related stories, article page readability, internally hosted images, comments/moderation, reader search, newsletter, advertising and ePaper access. The public homepage must not contain an external RSS headline wire; news cards link to internal Prime Media articles. Ensure original reporting, accurate bylines, suitable image credits, mobile accessibility, canonical URLs, unique metadata, structured article data, XML sitemaps, robots configuration, and meaningful article prerendering. Do not fabricate engagement metrics or promise Google indexing. Preserve existing authenticated editorial and reader features.

## 6. Final acceptance and release

Do not merge or deploy to production until the preview has passed the required checks and the user's release approval has been obtained. Then use the existing Git/Netlify production workflow and verify the live deployment, actual commit and data. Report the final branch, commit SHA, change list, migrations, deployed Edge Function versions, build and test results, preview URL, production URL, live internal article URLs, public image rendering, automatic and manual workflow records, remaining blockers and rollback-safe fix-forward instructions. Never mark the project fully complete when the build is successful but automatic publication or preview verification is still missing.

**Final goal:** a functioning and trustworthy Prime Media automated newsroom, with genuine automated publication and human-controlled drafts, backed by observable production evidence rather than claims or simulated examples.
