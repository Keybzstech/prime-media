# Prime Media final completion overlay — 21 December 2026

## What this release changes
- Supabase production versions: news-editorial-draft v101 and newsroom-automation-worker v139, deployed before this overlay.
- Qwen 2.5:3b uses three short, resumable prose requests, with a fourth only if necessary. A legitimate short section no longer fails solely because the model omitted its own verification checklist. A deterministic private review note does not replace independent verification.
- The final article still requires two independent permitted corroborating publishers (excluding the origin), 300 evidence words, 300 original article words, factual/originality checks and a verified licensed image. No gate is bypassed.
- Automatic candidates with ready evidence can attempt licensed photo import before the draft is finished. One saved image lead is attempted per run with the existing backoff. Manual workflow continues to await editing/approval.
- Public reader navigation: reading list stored on the visitor's device, clickable feature photos, native modified-click article navigation, useful footer, and linked editorial standards. No new background calls.
- No dependency changes, new migrations, paid AI fallback or Netlify actions.

## Verification and remaining steps
- Full repaired source: 169 automated tests passed including the separate dashboard repair; 167 passed on the clean prior release overlay without that dashboard repair. Both Vite production builds succeeded. Isolated prerender skipped because HTTPS deployment environment configuration was unavailable.
- Browser smoke test could not start because the installed Chromium launcher had no browser binary. Confirm visual desktop/mobile appearance on localhost.
- Production local AI jobs had returned a 108-word section; the latest worker/draft repair addresses that failure. One researched candidate was safely made due again with its evidence and six photo candidates preserved. A successful live automatic publication is not yet proven; the system must complete its independent checks.
- Keep the lightweight existing Qwen runner and Ollama active as background services while the PC is on. Supabase schedules remote orchestration; it cannot run a local model when the PC is shut down. Do not start a second runner or use Netlify AI.
- Use the source-only overlay on the current GitHub repair branch. Test, commit and push a separate branch, then run localhost. No Supabase migrations/functions need redeployment for this overlay. Do not merge into the Netlify-connected branch while deployments are paused and credits are unwanted.
- Before a live release, confirm real publication in both the automation approvals and public article records, verify image attribution and reader navigation, and supply publisher company/ownership/contact details. Do not claim Google approval or permission to republish unlicensed source text/images. ePaper payment pricing and checkout remain outside this overlay.
