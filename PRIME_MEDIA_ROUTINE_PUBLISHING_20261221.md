# Prime Media routine publishing and reader presentation — 21 December 2026

## What changed
- Article photographs use a concise caption with explicit archival/illustrative labels, date where available, a single separately supplied creator credit, licence and original-source link. Long captions can be expanded. Original database captions and photo rights records are not modified.
- A literal CMS excerpt repeated in the leading article paragraph is no longer displayed twice; the full article, author and AI-assisted reporting disclosure remain visible.
- Routine publishing is the default automation monitor. Saved configuration, real published/scheduled records, actual editorial run results, held evidence, outstanding reviews in human mode and the latest published article are shown separately. Unavailable records are not shown as zero. Optional browser batch processing is confined to the Qwen Editor tab; necessary editorial warnings remain. Existing background refresh is throttled during event bursts.
- This overlay also contains the previously applied live publication handoff repair and its source migrations, so it reconciles source even if the preceding repair ZIP was not yet uploaded.

## Live backend
At verification on Dec 21, 2026 the Supabase scheduler was enabled, with RSS collection every 60 minutes, editorial preparation every 5 minutes, and due publication checked each minute. The latest automatically published article was recorded at 07:39:31 EAT and accessible under the public read policy. Current public count was two total, not two new automatic publications. The latest editorial run at 07:45:25 EAT reported two evidence holds and zero errors. Other queue items must meet the saved independent-evidence, original-writing and verified-photo requirements. Automatic publication is not a guarantee of a new story on every run. Local Qwen still requires its lightweight worker and Ollama to be available. No AI fallback, Netlify agent run, paid search, fresh migration or hosting deployment was requested by this update.

## Installation
This ZIP is a root-level overlay for the previously synchronized Prime Media final completion source, not a full repository. Keep a clean Git working tree or back up existing work first. Extract to the existing repository root, not into a nested prime-media folder. Refresh the running localhost application; if Vite is closed, run npm run dev using the existing installed dependencies. No dependency changes or repeated npm ci required.

The live database already has the two included migrations. Do not manually execute or redeploy them again just to synchronize the code. Keep the migrations in Git for future reproducible deployment.

## Validation
npm run check completed in the isolated workspace: audit passed (3 existing warnings), 176 tests passed, production client build passed. Prerender was skipped because deployment environment variables were not configured in the test workspace. No live visual browser or Netlify production build was performed. The UI will reflect the new code at localhost after extraction and refresh; the hosted bundle remains unchanged until a future permitted production deployment.
