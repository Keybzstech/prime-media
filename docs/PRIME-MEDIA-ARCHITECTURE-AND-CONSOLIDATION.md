# Prime Media — Architecture & Consolidation Baseline

**Source snapshot:** `PrimeMedia-Source-For-Consolidation.zip`  
**Review date:** 27 December 2026  
**Purpose:** preserve the current product direction while removing duplication safely.

## Product aim

Prime Media is a Kenya-rooted digital newsroom and public news platform. Its primary outcomes are:

1. Help readers discover trustworthy, clearly presented news quickly.
2. Make articles comfortable to read, watch, share and discuss without unnecessary page exits.
3. Give the newsroom a secure, auditable workflow from research through editorial review and publication.
4. Give administrators control over staff, public navigation, media, advertising and audience operations.
5. Keep editorial, reader, commercial and staff data governed by Supabase permissions and RLS.

## Current source inventory

| Area | Count |
|---|---:|
| Original uploaded source files | 416 |
| Current project files after consolidation | 431 |
| Frontend source files under `src` | 141 |
| Admin/newsroom files | 55 |
| Public components | 19 |
| Shared frontend helper files | 35 |
| CSS files under `src/styles` | 22 |
| Total CSS files under `src` | 40 |
| Local SQL migrations | 95 |
| Local deployable Edge Function directories | 13 |
| Test files | 67 |
| Current Node test suite | 477 passing |

## Application boundaries

### Public website

- `src/App.jsx` — public route state, homepage, article reader, navigation, discovery, comments and engagement composition.
- `src/data/articles.js` — public article catalogue and published-body retrieval from Supabase.
- `src/lib/publicRoutes.mjs`, `publicDiscovery.mjs`, `publicCatalogue.mjs` — URL, search, section, sitemap and feed logic.
- `src/lib/publicSeo.mjs` — canonical metadata and structured data.
- `src/components/PrimeMediaFooter.jsx` — configurable footer and newsletter placement.
- `src/components/TrackedAdvertisement.jsx` — public campaign display and event tracking.
- `src/components/PrivateReaderChat.jsx` — private reader-to-newsroom messaging.
- `src/components/RichTextEditor.jsx` — newsroom article composition with formatting controls.

### Newsroom and admin

- `src/admin/AdminDashboard.jsx` — authentication, role/permission checks, navigation and workspace composition.
- `src/admin/NewsAutomationManager.jsx` — source intake, research, editorial preparation and automation operations.
- `src/admin/AdvertisingManager.jsx` — existing campaign creative, placement, scheduling and performance.
- `src/admin/AdvertisingRevenueManager.jsx` — advertiser, booking, payment and sponsored disclosure workflow in source.
- `src/admin/NewsletterManager.jsx` — subscriber and newsletter campaign operations in source.
- `src/admin/StaffPermissions.jsx` and staff invitation components — staff capabilities and onboarding.
- `src/admin/PrimeMediaLibrary.jsx`, `HistoricalImageRecovery.jsx` — image and asset management.

### Supabase

- Browser client: `src/supabaseClient.js`; only publishable/anon credentials are accepted.
- SQL source: `supabase/migrations/`.
- Edge Function source: `supabase/functions/`.
- Security and schema review SQL: `supabase/operations/` and `operations/`.
- RLS is enabled on all 47 live public tables in the connected production project.

## Reader experience contracts

### Headline and title hierarchy

- Homepage featured story uses a semantic H1.
- Article page uses the selected story headline as its H1.
- Cards and secondary panels use lower heading levels.
- `getPublicArticleHeadline` removes the internal website-test prefix from public presentation while retaining the source record.
- `buildPublicSeo` builds article title, description, canonical URL and structured data from published article fields.

### Article text and bold formatting

- `RichTextEditor.jsx` uses Tiptap StarterKit plus underline and link support.
- Existing controls include Bold, Italic, Underline, H2, H3, lists, blockquote, link and image.
- `App.jsx` sanitizes article HTML with DOMPurify before rendering.
- The public article experience has dedicated heading, paragraph, quote, link and image typography.
- Bold/italic/underline output must remain supported in the public reader after every editor or CSS refactor.

### Reader engagement

- Active article comments: `article_comments`; public submissions are pending moderation and only approved comments are publicly displayed.
- Active likes: `article_likes`.
- Article views: `article_views` through the existing view-recording function.
- Official newsroom replies: `newsroom_official_comment_replies` through guarded database functions.
- Homepage trending and most-discussed sections use actual likes and approved comments, not fabricated counters.
- Local reading list, reading history, followed categories and followed live coverage are stored in browser storage.

### Administration

- Admin, Subadmin, Editor and Writer roles exist.
- Admin-only sections are gated in the dashboard.
- Subadmin and newsroom capabilities are permission-based.
- UI visibility is not the security boundary; RLS and database functions must remain authoritative.
- Never merge permission scopes simply to simplify the sidebar.

## Live Supabase comparison

The connected production project reports:

- 105 applied migration versions.
- 47 public tables; all 47 have RLS enabled.
- 14 active Edge Functions.
- 86 local/live migration versions in common.
- 19 production-applied versions absent from the uploaded source.
- 9 local migrations absent from production migration history.

The local `MIGRATION_RECONCILIATION_MANIFEST.json` correctly records `safe_to_push: false`. Do not run `db push`, `migration repair`, `db reset`, or apply any local-only migration until the 19 remote-only migrations and 9 local-only migrations have been resolved.

### Production feature gaps to resolve

The local source contains newsletter Edge Functions and newsletter/advertiser migrations, but the connected production project currently does not list the newsletter send/subscribe functions or the newsletter/advertiser revenue tables. Do not present those workflows as production-ready until migrations and function deployment are reconciled.

The production project also contains three active Edge Functions that are not present as local function directories: `admin_get_staff_statuses`, `newsroom_chat_conversations`, and `newsroom_chat_messages`. Recover and compare their deployed source before any function pruning or replacement.

### Legacy table candidates — do not delete yet

The public application source uses `article_comments` and `article_likes`. The live schema also contains `comments` and `article_reactions`; both legacy tables currently show zero estimated rows and have broad public policies. They should be reviewed for dependency, grants and retention before a controlled retirement.

The live schema also contains `news_sources` and `news_inbox`, while the current newsroom workflow uses `newsroom_news_sources` and `newsroom_ingestion_queue`. The older pair currently shows zero estimated rows; the active ingestion queue has approximately 1,563 estimated rows. Preserve the active queue and all evidence/history.

## Maintainability observations

- `src/App.jsx`, `src/admin/AdminDashboard.jsx` and `src/admin/NewsAutomationManager.jsx` are large composition files. Refactor by extracting one tested responsibility at a time; do not replace these files wholesale.
- The public site loads 21 stylesheet layers. Several are numbered historical refinements (`Homepage13/14/15/18`, `ReaderExperience11/12`). They should be consolidated only after selector ownership and responsive behavior are captured.
- The Admin dashboard and Rich Text Editor previously had a purple accent despite the shared red/navy Prime Media token system. This baseline pass aligns those controls with the existing red/navy brand.
- `src/components/DailyEdition.jsx` is now mounted at `/edition/` and `/edition/:date/`, with a header shortcut, Nairobi-date archive, SEO CollectionPage metadata, dated sitemap URLs and print styling.
- `src/components/ArticlePhoto.jsx` is now reachable through the Daily ePaper component.
- `src/components/LiveNewsWire.jsx` remains unmounted; keep it as a retirement candidate until its Edge Function logs and product decision are reviewed.
- `src/admin/PrimeRoutinePublishing.jsx` appears unmounted but has existing tests; retain until its intended workflow is reconciled with `NewsAutomationManager`.
- `src/lib/readerStatistics.mjs` has no runtime app import but has tests for an opt-in privacy preference; retain until integrated or formally retired.
- `legacy/admin/LiveNewsWireSources.jsx`, `legacy/styles/primeMediaLaunch.css` and `legacy/lib/supabaseRestHeaders.mjs` were moved out of the active source tree because they had no active imports. Daily ePaper styles now live in `src/styles/primeMediaDailyEdition.css`.
- `src/lib/publicCatalogue.mjs` is used by prerendering and must be retained.

A detailed production review, including the exact migration mismatch, deployed function differences, RLS/advisor findings and ordered repair plan, is in [`SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md`](SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md).

## Safe order of work

1. Fix the site shell, global brand tokens and accessibility baseline.
2. Review public homepage layout, headline hierarchy, cards, navigation and responsive density.
3. Review article reader, video, social sharing, typography, bold formatting and related-story flow.
4. Review comments, official replies, likes, view tracking and trend ranking.
5. Review Admin dashboard navigation, role gates and each workspace independently.
6. Reconcile Supabase migrations and deployed Edge Function source before backend changes.
7. Review RLS, SECURITY DEFINER grants, duplicate policies, indexes and legacy table retirement.
8. Consolidate CSS layers and split large React modules incrementally.
9. Run audit, tests, production build, preview and end-to-end checks before release.

## Baseline test and build status

- Node test suite: 454 passed, 0 failed before this consolidation pass.
- The production build has not yet been verified in this environment because `npm ci` could not reach `registry.npmjs.org` (DNS `EAI_AGAIN`).
- Live Supabase inspection was read-only except for the targeted tracked migration `20261227074938_prime_media_public_rpc_publication_guards`, which replaced three public RPC definitions without changing data, grants, policies or Edge Functions.


## Stage 1 update — 27 December 2026

The first in-place consolidation pass corrected the HTML shell's escaped newline text, aligned Admin and Rich Text Editor accents with the shared red/navy design tokens, polished bold/italic/underline article rendering and corrected the global error-boundary wording. Eight new regression tests were added.

Post-change verification: **462 Node tests passed**, all 46 JSX files parsed, and all 39 CSS files parsed. The full Vite build remains unverified because npm registry DNS prevented dependency installation in this environment. See [`STAGE-01-IMPLEMENTATION-AND-VERIFICATION.md`](STAGE-01-IMPLEMENTATION-AND-VERIFICATION.md).

No live Supabase writes were made.


## Stage 2/3 update — 27 December 2026

- Homepage order is now lead-first: featured editorial headline before secondary discovery and reader widgets; personalization and trending follow the initial latest-news feed.
- Breaking-news static CSS is maintained in `src/styles/primeMediaBreakingNews.css`, not inline in `App.jsx`.
- Advertising and comment moderation are Admin-only in navigation and render gates, matching live RPC/RLS permissions. Public approved comments and reader submissions remain available; staff moderation access is not broadened. Article reply UI matches the two-level RLS rule.
- The previously unmounted Daily ePaper route is now active, including date routing, public-only story filtering, SEO CollectionPage metadata, dated sitemap URLs, mobile layout and print/PDF styling.
- Three unused files were moved into `legacy/` without deleting their source: dormant public-wire controls, the old launch stylesheet and an unused REST-header helper.
- Current Node test suite: **477 passed, 0 failed**; all **45 JSX** and **40 CSS** files passed static parsing. See the Stage 2/3 report.
