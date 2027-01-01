# Prime Media — Stage 8 Repair Report
**Date:** 1 January 2027  
**Source:** `PrimeMedia-Latest-Website-Repairs-Stage8.zip`

## Result

- **Automated tests:** 508 passed, 0 failed, 0 skipped.
- **Public/admin JavaScript and JSX syntax check:** passed.
- **Standalone Node syntax checks:** passed for the RSS endpoint, prerender script and public SEO/content helpers.
- **CSS structural check:** all 40 CSS files had balanced braces.
- **Production build:** not completed. `npm ci` could not download packages because npm registry DNS requests returned `EAI_AGAIN`; the partial install did not provide a working Vite executable.
- **Live deployment:** not performed.
- **Supabase database changes:** none.
- **Supabase Edge Function deployment:** none.

## Main repairs

### Public website
- Connected the reader personalisation and reader-trends panels to the public homepage.
- Added a unique editorial allocation plan for the lead story, latest feed, more-from sidebar and category desks.
- Added progressive homepage overflow that excludes stories already allocated to other homepage slots.
- Added resilient image rendering with accessible fallbacks for missing or broken photographs.
- Added reusable public summaries and explicit website-test-content disclosures.
- Added contributor directory and byline routes, plus author-aware public search.
- Added mobile quick navigation for Home, Live, Saved and Search.
- Added a live coverage panel using the existing `is_live` flag and local follow preferences.
- Added article reading progress, text-size controls, print, table of contents and compact share/save tools.
- Added internal-link filtering after sanitization and preserved normal modified-click behaviour.
- Removed public selection of original/private image-source URLs.
- Added a read-only RSS endpoint, homepage SEO schema, catalogue prerender support and installable web manifest.
- Added public privacy and feed links in the publication navigation/footer defaults.

### Administration and privacy
- Restricted comments, advertising, likes, staff profiles and readership analytics loaders/views to Admin accounts.
- Added admin-only Newsletter & audience and Revenue & advertisers workspaces.
- Added Website settings with Header & Footer controls.
- Added permission-aware newsroom stage inspection and visibility-aware polling.
- Changed public comments and ads to explicit field projections.
- Removed server-side enumeration of visitor IDs; reader like identity is created only when a reader explicitly likes a story.
- Added null-safe, allowlisted video URL handling to admin article saves.
- Added no-store/noindex headers for admin and staff routes.
- Added canonical red brand tokens to admin/editor styles.

### Deployment and documentation
- Added Cloudflare Pages `_headers` rules and release settings.
- Added a public-only `.env.example`; no `.env.local`, service-role key or Edge Function secret is included.
- Added a read-only Supabase migration preflight script.
- Preserved unused source modules under `legacy/` rather than deleting their contents.
- Updated the migration reconciliation manifest and release instructions.

## Database migration safety

The source currently contains 92 migration files. Version comparison reports:

| Category | Count |
|---|---:|
| Version identifiers present in both source and live history | 83 |
| Live-only version identifiers | 48 |
| Local-only version identifiers | 9 |
| Live-recorded versions with reconstructed, unverified source bodies | 4 |

The four reconstructed files are:
- `20261224044545_prime_public_site_navigation.sql`
- `20261221043519_repair_researched_draft_hostname_normalization.sql`
- `20261221043721_repair_automatic_verified_photo_handoff.sql`
- `20261221082404_clarify_actionable_newsroom_stage_counts.sql`

New local-only schema source is present for admin settings, newsletter audience, advertising revenue and verified article galleries.

**The manifest deliberately retains `safe_to_push: false`.** Version overlap does not prove that a reconstructed SQL body matches the SQL applied in production. Do not run `supabase db push`, migration repair, migration up or db reset until the exact live history and schema have been reconciled and reviewed.

## Release gate

1. Recover and compare the exact production-applied SQL for all four reconstructed versions.
2. Reconcile the 48 live-only and 9 local-only versions against the live project.
3. Install dependencies on a network-enabled machine with `npm ci`.
4. Run `npm test` and `npm run build`.
5. Apply only an approved migration plan to a staging project, then verify RLS, functions, storage and publication flows.
6. Configure Cloudflare Pages public environment variables and deploy a preview.
7. Complete public and Admin smoke tests before production promotion.

**Important:** this repair improves the source tree and passes the automated test suite, but the website has not been rebuilt or deployed in this environment because the package registry was unreachable.
