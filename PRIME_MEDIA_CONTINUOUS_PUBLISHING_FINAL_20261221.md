# Prime Media — final continuous-publishing repair, 21 December 2026

## Applied to Supabase
- news-article-research version 86: retains previously captured, same-story strict-policy independent evidence through temporary publisher failures. Rechecks the current registry, current rights, source URL, date, headline relevance, text overlap and independence. Provider snippets and originating publisher material still cannot satisfy the two-independent-publisher/300-evidence-word gate.
- newsroom-automation-worker version 140: combines fresh, backlog and authorized metadata shortlists once, promotes stories with sufficient previously captured evidence plus a distinct plausible publisher, and prefers a different story in the second research lane. Maintains the existing two-task and one-opt-in-search caps and the one-lane policy when editorial work is pending. Manual mode remains unchanged.
- Production migration 20261221082404: the existing authorized stage-count RPC excludes already linked stories from pending work, separates preparation awaiting evidence from work queued and eligible, and reports the older-than-72-hours inventory. Existing permission guard and grants are preserved.
- The updated stage monitor UI is included for local/GitHub source synchronization. No production hosting deployment was initiated.

## Verification
- 181 regression tests passed and Vite client build passed. Audit passed with three pre-existing missing-deployment-environment warnings; prerender skipped because live deployment variables are unavailable in the isolated build.
- Both live Edge Function bundles were downloaded after deployment and exactly match the updated source files. Existing JWT/custom-auth configuration was preserved.
- The database migration is applied and verified. Anonymous execution is denied; an authenticated request with no authorized newsroom user is denied by the existing guard. The admin-context verification returned 0 research-ready unpublished articles, 3 unlinked drafts, 2 published, and zero current Qwen jobs. The existing authenticated SECURITY DEFINER advisor warning remains; the existing internal admin/delegation authorization is intentionally retained.
- Supabase scheduler remained enabled in automatic mode, collection 60 minutes, editorial preparation 5 minutes, due publication checks every minute. At last direct publication check two public articles existed, latest 07:39 EAT. Source availability and insufficient corroboration continue to limit new automatic publications; do not treat a held article as a publication failure or guarantee a new article every cycle.
- No dependency changes, Netlify deployment, Netlify AI use, new AI providers or higher concurrency.

## Sync
Extract this root-level overlay into the clean previously synchronized Prime Media repository. Commit only its files and push the current branch with [skip netlify]. Do not replay or manually execute the included migration; it is already applied in production. Refresh localhost. No dependency installation, repeated local build or manual publication trigger required. Existing local Qwen worker and Ollama must remain available for writing.
