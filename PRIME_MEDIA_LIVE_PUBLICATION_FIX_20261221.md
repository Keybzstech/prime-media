# Prime Media live publication repair — 21 December 2026

These source files synchronize the fixes already applied to Supabase. They do not require a local rebuild, dependency reinstall, database push, function redeploy, Netlify deployment, or new AI credits.

## Root causes corrected
1. Edge function version 102 attempts the complete two-section article using the original strict database transaction before requesting a third section. A quality rejection can continue with the next bounded section.
2. Production migration 20261221043519 fixes an incorrectly escaped www prefix in the researched-draft save function. The authorization, independent source, originality and factual-number checks remain unchanged.
3. Production migration 20261221043721 resolves the automatic image handoff. Untouched research drafts use the attached automation-created rights-verified media ledger when the human image-edit fields are blank. The image must have creator credit, caption, alt text, source and licence URLs, licence, 800×400 or greater dimensions within 1920×1920, and an actual public-storage object. The human workflow and final publication checks remain unchanged.

## Source synchronization
Extract the ZIP directly into the existing clean Prime Media project root, review the changed files and commit/push with [skip netlify]. The two new migrations are already applied on production. Never replay the historical migration directory. Do not reinstall packages or rebuild solely to apply this backend source overlay.

Full source validation: 171 tests passed and Vite built successfully. Isolated prerender skipped due to unavailable HTTPS deployment environment configuration. The first researched candidate's 442-word draft and verified stored image passed the database trusted-payload readiness function.
