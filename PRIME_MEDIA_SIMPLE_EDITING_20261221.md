# Prime Media: simple editing desk and low-load automation
Release 2026-12-21. Apply this patch at the existing repository root, after the Public Launch upgrade.

## User-approved workflow
- Every pending story is available in a lightweight editing desk (20 rows per page). Select it to retrieve its authorized article reference, see its image beside its title, write/edit a draft, and select a verified photo.
- Research permission is not text or image republication permission. The registered publisher AND individual article must explicitly allow reuse before the editor can load a licensed source body or reuse the source photograph. Otherwise Qwen prepares original attributed prose and the photo tools find licensed alternatives. Original-source images in the private desk are references only until rights are verified. Original publisher image imports still require human verification; only independently verified provider photographs are automatically imported.
- Manual mode stops at a private draft; the editor retains the existing edit/review/approve/publish tools. Automatic mode retains the strict independent evidence, original word count and verified image gates for publishing eligible articles, without intervention.
- Captured but uncorroborated text can generate a private original preview. In automatic mode this does not fill rewritten_draft or bypass independent research. When no eligible strict candidate is being processed, one such local Qwen job may be submitted/collected when the local queue is idle. Editing without complete source text is possible but does not imply a full article was acquired.
- No dependency, schema, scheduler frequency, source-rights, Netlify, or billing changes. Restart or refresh the local frontend if needed. Keep the normal local Qwen worker available if AI generation is desired; Supabase automatic scheduling is not dependent on the browser being open.

## Live backend verification
Supabase newsroom-automation-worker v141 and news-image-download v49 deployed ACTIVE; retrieved deployed sources exactly match submitted bundles. Existing verification settings retained. Image import now correctly calls its URL parser rather than the shadowing URL variable, and rechecks active publisher image rights, expiry and publisher host. Automatic mode and editorial automation remain enabled, both relevant cron jobs active. Recent worker run has one private preview job pending and zero reported errors. A preexisting private preview also exists; no newly completed publication was verified as part of this patch.

## Test results
npm run check: 196 tests passed and production Vite build succeeded. Both edited backend entrypoints passed esbuild syntax bundling and Node syntax checks. Prerender skipped without configured production environment variables in the build workspace. No signed-in browser end-to-end check was performed. No production frontend deploy was made (Netlify credits remain limited).
