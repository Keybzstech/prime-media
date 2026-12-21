# Prime Media complete workflow repair (21 December 2026)

This is a source-only synchronization overlay for the previously verified backend repair. The two Supabase production functions have already been deployed, so do not deploy them again or replay any database migration. No Netlify Agent Runner or paid AI was used.

## Changes
- Local Qwen drafting uses two separate, resumable bounded jobs with unique request keys. A deterministic source-attributed evidence selection replaces the separate local fact-sheet generation job, which hit the token limit during live verification. Reject checklist output, metadata, repetitive prose and insufficient article length. The existing independent research and database originality/number checks remain authoritative.
- Photo search builds article-grounded person and location queries from research text; removes story-specific traffic-police/country scoring, prioritizes the shared independent image ranking, supports labelled illustrative portraits and retains licence, creator, dimension and actual media-download verification.
- Already discovered licensed leads can be attempted as soon as the corresponding draft exists. The import retry still uses the saved timestamp, existing photo import retry clock, and no unpublished row can be overwritten after another has attached a photo.
- Automatically try the existing trusted publication handoff once an image has been imported. Human approval mode is unchanged.
- Live Supabase functions: news-editorial-draft v100, newsroom-automation-worker v138.
- Full source tests: 165 passed and Vite production build succeeded. Isolated prerender skipped because HTTPS deployment environment variables were unavailable. The prior clean Windows backend overlay passed 156 tests; the clean synchronized release with this overlay passed all 163 tests and its build. Live run 7234 found six licensed-catalogue image leads, after the previous search had found none, and reported zero worker errors. Image import and automatic publication remain unverified until a valid article is drafted.

The model and catalogues may still be unable to provide a compliant article or image; never bypass the publication checks to force a pass. An end-to-end production article is not asserted as published until verified in Supabase.
