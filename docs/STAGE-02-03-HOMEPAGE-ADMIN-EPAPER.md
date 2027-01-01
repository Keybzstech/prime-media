# Prime Media — Stage 2/3 Implementation Report

**Date:** 27 December 2026  
**Scope:** Homepage hierarchy, Admin permissions, Daily ePaper completion and code organization

## Completed changes

### Homepage structure and reader engagement

- Reordered the homepage so the featured editorial headline and lead story appear before secondary discovery widgets.
- Moved category discovery below the lead story.
- Moved reader personalization and actual engagement/trending panels below the initial latest-news feed.
- Preserved the existing category desks, contributor discovery, related stories and sidebar.
- Preserved the existing no-fabricated-metrics rule: trending and most-discussed panels still use real likes and approved comments.

### CSS and component organization

- Extracted static breaking-news animation CSS from `App.jsx` into `src/styles/primeMediaBreakingNews.css`.
- Added `src/styles/primeMediaDailyEdition.css` for the ePaper's responsive and print presentation.
- Moved unreferenced files into `legacy/` rather than deleting their code:
  - `LiveNewsWireSources.jsx`
  - `primeMediaLaunch.css`
  - `supabaseRestHeaders.mjs`
- Kept test-covered and potentially useful modules in place pending a fuller retirement review.

### Admin and permission alignment

- Advertising campaign management is now Admin-only in the navigation and component render gate. The live `newsroom_manage_ad_campaign` RPC checks the Admin role.
- Comment moderation is now Admin-only in navigation, data loading, notifications and rendering, matching the live `is_news_admin()` and Admin moderation RLS policies. Public readers can still submit pending comments and read approved comments. Active-account comment policies are restrictive (not broad staff grants).
- Existing delegated Subadmin permissions, Editor review access, Writer article access and media permissions were not broadened.

### Daily ePaper — completed existing feature

The source already had a Daily ePaper component, date helpers and a sitemap entry, but the page was not mounted. It is now integrated:

- `/edition/` opens the latest available edition.
- `/edition/YYYY-MM-DD/` opens a dated Nairobi-time edition.
- A Daily ePaper link is available in the public masthead.
- The archive excludes internal website-test articles.
- Headline display uses the same public headline helper as the main article reader.
- Selecting a story opens the existing article reader through SPA navigation.
- Invalid date paths fall back to the edition archive rather than rendering the homepage.
- SEO uses a canonical CollectionPage with a story ItemList.
- The sitemap includes dated edition URLs only for dates containing public, published, non-test stories.
- Responsive layout and A4 print/Save-as-PDF styling are included.

## Verification

| Check | Result |
|---|---|
| Node test suite | **477 passed, 0 failed** |
| JSX syntax parse | **45 files passed** |
| CSS syntax parse | **40 files passed** |
| Daily ePaper route and Nairobi date tests | Passed |
| Dated sitemap and website-test exclusion tests | Passed |
| Admin advertising/comment permission tests | Passed |
| Homepage hierarchy test | Passed |

## Build and production status

- The Vite production build and full `npm run check` remain unverified because npm package installation failed with DNS `EAI_AGAIN`.
- The initial Supabase review was read-only; a later Stage 4 update applied one targeted function-guard migration. No production rows, policies, indexes, Auth settings or Edge Functions were changed.
- Do not deploy the local-only migrations or new newsletter/revenue functions until the exact live/local migration history is reconciled.
- The live public-news-wire function received 8 requests in the last 24 hours, so it must not be retired merely because the current React component is unmounted.
- The two generic chat Edge Function stubs and older staff-status function had no logged requests in the last 24 hours, but remain retirement candidates pending a longer log and external-client review.

## Next section to polish

The next detailed review should cover article reader edge cases: social sharing destinations, embedded-video safety, table-of-contents behavior on malformed headings, advertisement placement, keyboard/screen-reader access, and error/loading states. The public gallery, official-reply and article-view RPC visibility predicates are now aligned in migration `20261227074938`.


## Stage 4 update — Supabase and article reader

- Supabase CLI sign-in is optional for ChatGPT work; the connected Supabase integration is authenticated separately.
- Applied migration `20261227074938_prime_media_public_rpc_publication_guards` to harden three public article RPC visibility predicates without changing grants or rows.
- Aligned reader reply depth and Admin-only comment moderation UI with live RLS.
- Current full Node test suite: **477 passed, 0 failed**.
