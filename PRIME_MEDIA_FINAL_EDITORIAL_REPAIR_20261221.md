# Prime Media — final editorial repair, 21 December 2026

## Live Supabase
- newsroom-automation-worker V147 (exact live bundle verified)
- news-article-research V88 (recent source capture reuse verified in deployed source)
- Automatic publishing and approval modes remain enabled. No database migration, setting change, Netlify operation or new paid AI provider.

## Editorial behavior
- Preserve the complete visible publisher article as a private reference whenever the registered source permits research extraction. The existing 40,000-character resource limit, pagination detection and access restrictions remain; incomplete captures are explicitly marked, not falsely represented as complete.
- Whole-text copying into the private editor is permitted only for an expressly licensed source/item with active republication rights and a complete authorized source capture. Image reuse still requires separate permission. Otherwise prepare original attributed reporting from verified facts and use a rights-verified alternative image.
- New low-resource, resumable two-stage drafting: Qwen extracts compact notes with matching evidence anchors, then writes from those notes. Previous V3 fact jobs are reused rather than generated again; older eligible rejections get one bounded recovery attempt. Research notes can be saved privately even when the writer cannot meet quality requirements.
- User-selected minimum: 180 article words for a private original draft, including manually saved drafts. Source credit does not count. The draft is never padded with invented material. 180 is not a cap on full source capture. The previously approved automatic publication gate remains two independent corroborating publishers excluding origin, 300 qualifying evidence words, 300 original article words and rights-verified imagery. Manual mode stops at draft.
- The worker processes one background local AI job at a time. Browser-based manual AI generation remains optional, sequential, and should not be started while a background job is working; the simple desk disables it for a story already being prepared.
- Research reuse: exact URL, current authorization, complete dated capture, six-hour freshness window, current relevance and independence screening; article-specific-license-required sources still require fresh extraction.

## Verification
208 tests passed, Vite client build passed, both Edge Function syntax bundles passed. Production prerender was skipped in the isolated build because deployment environment variables were unavailable. At 16:39 EAT there were 67 complete private captures, one existing private preview, zero unpublished evidence-ready items and no registered blanket text reuse permission. The newly deployed V147 drafting cycle had not completed; no new automatic publication is claimed. No Netlify credits used.

## Synchronization
Apply this root-level overlay to the clean previously updated Windows GitHub repository. Stage only the listed overlay files, commit with [skip netlify], push the current branch. Supabase functions are already deployed. No npm install, migration replay, or Netlify deploy required.
