> Initial source-only inventory. This report predates the live Supabase inspection and Stage 1 code changes. The current authoritative architecture and Supabase audit are in `docs/PRIME-MEDIA-ARCHITECTURE-AND-CONSOLIDATION.md` and `docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md`.

# THE PRIME MEDIA — Existing Website Structure & Duplication Audit

**Review date:** 27 December 2026  
**Source reviewed:** Current project snapshot in `PrimeMedia-Newsletter-Development`  
**Production URL documented in the project:** https://the-prime-media.pages.dev/

## 1. Executive conclusion

Prime Media already has a substantial publishing platform. The next development phase should be maintenance-led and integration-led, not another round of standalone feature creation.

The current source contains public reader features, a multi-role newsroom, automated editorial/research pipelines, advertising management, newsletter operations, staff permissions, analytics, navigation settings, SEO and deployment configuration.

Before adding anything, a request should be mapped to the existing page, component, Supabase table/RPC, Edge Function and permission. Existing functionality should be extended rather than rebuilt.

**No website code, production data or database migration was changed as part of this structure audit.**

## 2. Source inventory

| Area | Current source inventory |
|---|---:|
| Total project files | 413 |
| Frontend source files | 142 |
| Admin/newsroom files | 56 |
| Public components | 19 |
| Shared frontend helpers | 36 |
| CSS design/style sheets | 21 |
| Supabase migration files | 94 |
| Deployable Supabase Edge Functions | 13 |
| Test files | 63 |
| Supabase table/view identifiers referenced by code | 33 |
| Supabase RPC names referenced by code | 73 |
| Storage buckets referenced | `news-images` |

**Stack:** React 19, Vite 7, Supabase Auth/Postgres/Storage/Realtime/Edge Functions, Cloudflare Pages.

The project README identifies Cloudflare Pages as the production frontend host. The production website itself and the live Supabase database were not fully inspected during this source-only audit.

## 3. Public website — existing routes and features

### Routes

- `/` — homepage.
- `/section/:category/` — category pages.
- `/?q=...` — public search.
- `/news/:slug` — article reader; legacy article hash links are also supported.
- `/reading-list` — locally saved stories.
- `/author/:slug/` — contributor/byline pages.
- `/about/`, `/editorial-standards/`, `/corrections/`, `/contact/`, `/privacy/` — publication information and policy pages.
- `/newsletter/confirm` and `/newsletter/unsubscribe` — newsletter lifecycle pages.
- `/admin/` and `/admin/reset-password` — newsroom access and password recovery.
- `/staff/accept` — staff invitation acceptance.
- `/preview/features` — local-development-only preview.

### Homepage and discovery

Already present:
- Featured story and latest-news feed.
- Category navigation across Sports, Technology, Health, Politics, Business, News and Entertainment.
- Category-specific homepage story sections and overflow stories.
- Search and category filtering.
- Live coverage panel for articles explicitly marked live by the newsroom.
- Reader discovery shortcuts.
- Followed-category and recently-read recommendations.
- Trending and most-discussed story panels based on real reader engagement.
- Contributor/byline discovery.
- Editor's picks and related story discovery.

### Article reader

Already present:
- Headline, category, byline, publication date and reading-time presentation.
- Hero image, captions, credits, gallery and validated video embeds.
- Reading progress and table of contents.
- Reader font-size controls.
- Save, share, copy, print and article navigation features.
- Related stories and topic tags.
- Reader recommendations/likes.
- Moderated threaded comments and replies.
- Official newsroom replies.
- In-article advertising positions.
- Sponsored-content disclosure component in the current source snapshot.

### Reader relationship and communication

Already present:
- Local reading list and reading history.
- Followed news categories.
- Followed live coverage on the current device.
- Public newsletter signup with separate newsletter and breaking-alert consent.
- Private reader-to-newsroom chat for authenticated readers.
- Public comments are submitted pending moderation rather than published immediately.

### Publisher information, SEO and installability

Already present:
- About, editorial standards, corrections, contact and privacy pages.
- Shared public footer and configurable public navigation.
- Article metadata, canonical links, Open Graph and X/Twitter previews.
- NewsArticle and publisher structured data.
- Sitemap, Google News sitemap, RSS feed and robots generation.
- Web app manifest, icons and Cloudflare security/cache headers.

The mobile-app work in this source is a responsive/PWA-style website experience; it should not be described as an already-published native Android or iOS app without separate evidence.

## 4. Newsroom/admin — existing workspaces

The Admin Dashboard already exposes these workspaces:

| Workspace | Existing responsibility |
|---|---|
| Overview | Quick publish, newsroom stage overview and task visibility |
| Articles | Create, edit, search and manage article records |
| Review & publish | Editorial review and publication workflow |
| Published revisions | Private revisions of already-published stories and review/approval |
| Assignments | Staff task assignment and tracking |
| AI newsroom | Source intake, research, drafting, editorial queue, image discovery and automation |
| Comments & replies | Reader comment moderation and official responses |
| Reader messages | Private reader-to-newsroom inbox |
| Media library | Newsroom image/media assets |
| Photo recovery | Historical article image recovery |
| Advertising | Campaign creative, placement, schedule, activation and analytics |
| Newsletter & audience | Subscribers, consent status, campaign drafts and sending |
| Revenue & advertisers | Advertiser accounts, commercial bookings, receipts and sponsored disclosures |
| Website settings | Breaking-news presentation and public header/footer/navigation settings |
| Staff & users | Staff accounts, invitations and account lifecycle |
| Staff permissions | Granular capabilities and delegated Subadmin access |

### Existing staff roles

The source and migrations support `admin`, `subadmin`, `editor` and `writer` roles. Article capabilities and Subadmin delegation are granular. Admin-only screens are separately gated in the dashboard; some review, media, task and support workspaces have their own permission conditions.

## 5. Existing commercial features — avoid rebuilding these

### Advertising

`src/admin/AdvertisingManager.jsx` already manages:
- Campaign creation and editing.
- Image/video creative and upload preparation.
- Destination links.
- Placements including sidebar, header and article positions.
- Start/end scheduling.
- Active, paused, scheduled and expired status.
- Impression and click tracking.
- CTR/performance reporting and CSV exports.

The public renderer is `src/components/TrackedAdvertisement.jsx`; it uses the existing `newsroom_record_ad_event` RPC. The Admin manager uses `newsroom_manage_ad_campaign` and `newsroom_ad_performance`.

**Do not build a second advertising campaign manager.**

### Advertisers and revenue

The current source snapshot also includes the recently added `AdvertisingRevenueManager`:
- Advertiser directory.
- Campaign-to-advertiser commercial bookings.
- Contract values and invoice references/dates.
- Payment ledger.
- Currency-separated totals for KES, USD, GBP and EUR.
- Revenue and payment CSV exports.
- Sponsored-story disclosures.

This is a commercial/billing layer alongside the existing campaign manager, not a replacement for it. The advertiser self-service portal previously suggested is not present and should not be started until its exact need and integration with the existing account/permission model are reviewed.

### Newsletter

`NewsletterManager` and the newsletter Edge Functions already cover:
- Subscriber records and consent choices.
- Confirmation and unsubscribe flows.
- Audience management and CSV export.
- Campaign drafts and delivery to eligible consented audiences.

**Do not create another subscriber manager or newsletter sender.**

## 6. Editorial automation and backend capabilities

The existing AI newsroom is already a substantial system. Its source includes:
- Registered publisher/news-source management.
- RSS intake and ingestion queues.
- Article research and source verification.
- Multi-source corroboration and editorial evidence.
- Claim-review records and audit history.
- Draft preparation and editorial handoff.
- Featured-image discovery and download.
- Verified-media and publisher-rights controls.
- Historical-image recovery.
- Local AI worker registration, job claiming, heartbeat and completion.
- Scheduled automation and publication readiness checks.
- Human editorial review and separate automated/human publication paths.

The 13 deployable Edge Functions are:

1. `admin-create-user`
2. `admin-manage-staff`
3. `news-article-research`
4. `news-automation`
5. `news-editorial-draft`
6. `news-image-download`
7. `news-image-search`
8. `newsletter-send`
9. `newsletter-subscribe`
10. `newsroom-automation-worker`
11. `newsroom-historical-image-recovery`
12. `prime-media-local-ai-bridge`
13. `public-news-wire`

Shared backend logic is in `supabase/functions/_shared/`.

**Do not build a second AI newsroom, source-ingestion queue, editorial task system, media library, image-recovery workflow or staff-permissions manager.**

## 7. Database and integration map

The browser and Edge Function source references 33 table/view identifiers and 73 RPC names. The `news-images` storage bucket is used by article and media workflows.

Core records referenced include:
- `articles`, `profiles`, `ads`
- `article_comments`, `article_likes`
- `newsroom_ingestion_queue`, `newsroom_news_sources`
- `newsroom_editorial_work`, `newsroom_automation_settings`
- `newsroom_verified_media`, `newsroom_image_provider_state`
- `prime_newsroom_tasks`
- `prime_public_site_navigation`
- newsletter subscriber/campaign tables
- advertiser, contract, payment and sponsored-disclosure tables

Important distinction: several core application tables are referenced by the code but their original `CREATE TABLE` definitions are not present in the 94 migration files in this project folder. They appear to be pre-existing or managed outside this migration set. The live schema must be inspected before designing further database work.

## 8. Important database deployment warning

The current folder contains **94 migration files**, but `supabase/MIGRATION_RECONCILIATION_MANIFEST.json` still reports only **54** migrations. That manifest is stale.

The repository also contains a previous read-only production database audit dated 24 December 2026. At that time it reported:
- 104 migration versions in live Supabase history versus 91 files in the source archive then reviewed.
- 19 live-applied versions absent from that earlier source archive.
- 6 local migrations not recorded as applied remotely.
- Public column-access and legacy-policy concerns.
- Public `SECURITY DEFINER` endpoints requiring publication-predicate review.
- Supabase Auth leaked-password protection reported as disabled.

Those are historical findings, not a verified statement of today's live database state. The source has since changed. A fresh read-only comparison of current migration history, live schema, grants, RLS policies and function definitions is required.

**Do not run `supabase db push`, migration repair, reset or deploy the new revenue migration until the current source and live migration history have been reconciled.** Do not assume the new advertiser/revenue migration is installed in production.

## 9. Maintainability and possible orphaned modules

Some important files are unusually large:

| File | Approximate size |
|---|---:|
| `src/admin/AdminDashboard.jsx` | 220 KB |
| `src/admin/NewsAutomationManager.jsx` | 212 KB |
| `src/App.jsx` | 116 KB |
| `src/admin/AdvertisingManager.jsx` | 73 KB |

There are 21 stylesheets, including successive homepage and article-experience layers. Existing styling should be inspected before adding more global overrides.

The following files look potentially unmounted or legacy in this source snapshot and should be verified before being reused or removed:
- `src/components/DailyEdition.jsx` — not imported by the current app; the route helper recognises `/edition/:date`, but the current route sync does not appear to mount this page.
- `src/components/LiveNewsWire.jsx` — the external-source public wire component exists and calls the public wire Edge Function, but is not mounted by the current app.
- `src/admin/LiveNewsWireSources.jsx` — source-control component exists, but the current `NewsAutomationManager` does not import it despite the component comment saying it is embedded there.
- `src/admin/PrimeRoutinePublishing.jsx` — appears to be a legacy/unmounted publishing component.
- `src/lib/readerStatistics.mjs` and `src/lib/supabaseRestHeaders.mjs` — no active application import was found in the current source scan.

These are **review candidates**, not instructions to delete files. `src/lib/publicCatalogue.mjs` is used by the article prerender script and must not be mistaken for dead code.

## 10. Validation performed

- `npm test`: **454 passed, 0 failed**.
- The full test suite completed successfully in this project copy.
- `node scripts/audit.mjs` could not run because project dependencies are not installed; it failed when it attempted to import Vite.
- `node_modules` is absent, so the Vite production build and full `npm run check` have not been verified in this environment.
- No live Supabase migration-history comparison was run during this audit.
- No production deployment or live record changes were made.

## 11. Development rules for the next phase

1. Treat this inventory as the baseline and update it whenever a feature is added, moved or retired.
2. Before implementing a request, locate its existing public route, Admin view, component, table, RPC, Edge Function and permission.
3. Extend existing modules; do not introduce parallel managers for advertising, newsletters, analytics, staff, navigation, media, comments, tasks or editorial automation.
4. Keep public reader features separate from private newsroom and commercial data.
5. Preserve current role checks and database RLS; UI-only hiding is not a security boundary.
6. Reconcile database migrations and inspect current live grants/RLS before applying any new SQL.
7. Split large React modules incrementally when needed, preserving their current behavior and tests.
8. Verify potentially unmounted routes/components before presenting them as live functionality.
9. Run `npm ci`, `npm run check`, inspect the production build and test a Cloudflare preview before deployment.

## 12. Recommended next action

Do not start another feature yet. First reconcile the current source copy with the live Supabase schema/migration history, then perform a route-by-route functional review of the public site and Admin dashboard. After that, any requested improvement can be attached to the correct existing module without duplication.


## 13. Follow-up repair and live verification — 27 December 2026

A read-only connection to the linked Supabase project confirmed it is `ACTIVE_HEALTHY`. The live migration history contains 104 versions; the current source has 94 migration SQL files. Version comparison shows 85 shared versions, 19 production-applied versions with missing local SQL, and 9 local-only versions. The 54-entry manifest was replaced with a 94-file SHA-256 inventory plus the 104-version live snapshot and explicit drift lists. A regression test now prevents the manifest from silently becoming stale.

A live read-only schema query found `newsroom_breaking_animation_settings`, but not the newsletter subscriber/campaign tables or advertiser/contract/payment/disclosure tables introduced by the pending 27 December local migrations. Do not release those dependent features until schema history and the live schema are reconciled.

The advertising revenue migration was corrected locally: the payment guard now runs on amount-only updates, and its two `SECURITY DEFINER` trigger functions explicitly revoke direct execution from public client roles. Regression assertions were added. The full Node test suite passes **454/454**.

The production build remains unverified: `npm ci` timed out, leaving Vite unavailable. No production SQL, schema, data, Edge Function, or deployment was changed.
