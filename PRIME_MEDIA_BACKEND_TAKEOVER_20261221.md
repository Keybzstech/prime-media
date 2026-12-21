# Prime Media backend recovery — 21 December 2026
This source-only overlay synchronizes the previously verified repair release with the updated Supabase production backend. It does not contain secrets, alter Netlify, or change your local frontend. The database migration and three functions have already been deployed; do not run an unconditional Supabase db push.

## Live changes
- Strict automatic publication: two independent permitted corroborating publishers excluding origin, at least 300 qualifying evidence words, at least 300 original article words. Invalid pending candidate returned to research without deleting evidence. No blanket republication permission.
- Existing primary text and source photo captured privately where authorized; reference image is not a public image license.
- Free discovery still runs even when an automatic drafting candidate exists. Paid fallback remains disabled. Image search uses relevant, trimmed, at-most-three queries; verified photo requirement retained.
- General fact-sheet and article writing instructions replace story-specific prompts. Human review retains a draft stop; automatic publication still requires the existing database, editorial and image checks.
- Production versions: news-article-research v85; news-editorial-draft v98; newsroom-automation-worker v137.
- Production migrations 20261220193631 and 20261221032257 reconciled into source. Older production history is not fully reconciled.
- All 158 tests and the Vite build passed on the complete repaired local source tree (including the separately delivered dashboard fix). Prerender requires configured HTTPS environment variables and was skipped in the isolated test environment. The clean prior verified release with this overlay passed 156 tests and its Vite build. Live run 7226 attempted two research items and held both for insufficient corroborating evidence, with zero worker errors. A successful live automatic publication has not yet been demonstrated.

## Windows
Back up your local changes before overlaying these files. Extract directly into the root of PrimeMedia-GitHub-Upload (no nested prime-media folder). Run npm run check. Inspect git diff --stat, then commit the changes to your repair branch after verifying. Do not merge to a deployment-connected branch while Netlify deployments are paused and you do not want to use credits. Do not redeploy the already updated Supabase functions or reapply already applied migrations.
