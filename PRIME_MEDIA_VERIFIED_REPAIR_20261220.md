# Prime Media — verified repair and manual deployment
**20 December 2026 · supersedes earlier dated handover and release prompt where they differ.**

This release combines the saved reconciled release, the supplied Queue Ranking Fix, production research and scheduler improvements, and a stricter publication policy approved by the owner. It does not initiate a Netlify Codex or AI-credit run.

## Live Supabase changes
- Project: `lmvvilcrnbjezzltgegz`.
- Applied migration: `20261220193425_restore_strict_publication_and_active_research_permissions.sql`. Earlier weaker primary-only rules are superseded.
- Production function versions deployed successfully: `news-article-research` v83, `news-editorial-draft` v93, `newsroom-automation-worker` v126. The source includes their dependencies.
- The two permissions concepts remain distinct: active research-only authorization and publication reuse licensing. A currently active admin-command grant permits public-page factual research without a mandatory proof URL; it does not independently grant text or image reuse rights. Disabled, revoked, or expired grants are rejected by the research helpers.
- Automatic mode remains enabled. Automatic publication requires at least two independent corroborating publishers (excluding the origin), 300 qualifying evidence words, 300 original article words, validated content, verified publication media and database system authorization. No publication is forced through the gate.
- Manual mode prepares private draft/editorial work and requires a human editor's approval; editors retain editing, rewriting, proofreading and media tools. Neither AI generation nor research establishes human approval.
- Live checks confirmed rejection at 299 article words and acceptance at 300 with qualifying evidence, rejection of held evidence, removal of primary-only eligibility, and existing manually published article remained eligible. The existing 16 full-text research permissions and two commercial-republication flags were preserved.
- Latest inspected production schedule before new function deployment: two research candidates attempted, both held, no errors and no publication. This is not a demonstrated genuine automatic publication.

## Source and website repair
- Queue ranking patch prefers a currently research-authorized originating publisher only after independent evidence-ranking hints; it does not grant publication eligibility.
- Original publisher page extraction and original RSS image reference are private research materials. Source preview thumbnail now appears beside the queue item's title and is explicitly not licensed for publication. Source-image metadata and a local vision description (Moondream when a local worker is available) assist discovery using relevant terms and verified catalogue alternatives; title/topic search provides a fallback. This is vision-assisted search, not a verified exact reverse-image matching service. A search result or source image must not be published without matching and rights verification.
- Added safe title normalization and corrected photo search context; unrelated geography inferred by vision is not treated as a story fact.
- Fixed the dead Live News link, category/search reset, duplicate lead-card display, clickable internal article images, responsive navigation and an informative empty state. The new public frontend is not yet deployed.
- Reconciled the 20 December migration history, retaining already-applied historical migrations and the final corrective migration. Older production migration history is not fully reconciled; do not replay migrations blindly.
- Other functions not named in the deployed list were not changed in production as part of this repair. Some remain different from the saved source snapshot.
- No net new publisher grants, paid AI fallback, paid ePaper checkout, or external publication of unlicensed photos was enabled. ePaper payment provider/prices still require separate setup.

## Testing
- `npm ci --offline --no-audit --no-fund`: passed.
- `npm run check`: audit passed (3 environment warnings), 152 tests passed / 0 failed, Vite production build passed.
- Local article prerendering skipped because browser-safe Supabase URL/key and public HTTPS URL configuration were not supplied. Verify the existing Netlify build environment and production preview.
- A local AI machine must be online with the configured Ollama editorial/vision models for the full live flow. The test suite and function deployments do not prove a new genuine automatic publication or an end-to-end browser visual test.

## Manual GitHub release
Use the smaller patch ZIP for a reviewed existing working tree, or the full source ZIP for a fresh clean checkout. Do not overwrite existing uncommitted changes or secrets. The patch is a delta against the previously saved reconciled source ZIP, **not** a verified diff against the current remote GitHub main. Inspect existing differences and resolve any conflicts before publishing.

**PowerShell example** (substitute the actual ZIP and local paths):
```powershell
Set-Location 'C:\Users\Coordination\Desktop\PrimeMedia-GitHub-Upload'
git status --short
# If any changes appear, commit/back them up before continuing.
git fetch origin
git switch -c prime-media/verified-repair-20261220
# Only after confirming the base matches the saved release:
Expand-Archive -Path 'C:\Downloads\PrimeMedia-Verified-Repair-Patch-20261220.zip' -DestinationPath . -Force
git status --short
git diff --stat
git diff
npm ci
npm run check
# Stage ONLY reviewed release changes; do not stage secrets or unrelated edits.
git add src supabase tests PRIME_MEDIA_VERIFIED_REPAIR_20261220.md README.md
git diff --cached --stat
git diff --cached
git commit -m 'Repair strict automatic publishing, queue ranking, photo references and navigation'
git push -u origin prime-media/verified-repair-20261220
```

Open the GitHub pull request to `main`, review the Netlify deploy preview, then merge when verified. Keep existing publishable client environment variables configured on Netlify. The existing production Netlify site was not touched. Supabase has already received the corrective production migration and three function deployments; do not run `supabase db push` against production indiscriminately. No service keys belong in source or frontend environment values.

## Acceptance checklist
1. In the Netlify preview, open the homepage on desktop and mobile, navigate categories, search, and open a card image and related article. Verify internal navigation and metadata.
2. In the saved-research desk, verify the originating source thumbnail is beside the title as a research reference. Check alternative photo search for an eligible story and title fallback.
3. In manual mode, a prepared article must remain a private draft pending editing/review/approval. Do not switch the production mode solely for a test while unattended.
4. In automatic mode, observe a genuine new candidate receiving two independent publishers, 300 evidence words, photo verification, original draft of 300 words, readiness, then system authorization and public internal article. A held candidate is expected if any gate fails.
5. Inspect the scheduler runs and local AI worker connectivity, and check the new public article's publication history. Do not represent a manually approved article as an automatic test success.
