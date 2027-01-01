# Prime Media public homepage — reader engagement update

## What changed

This is a targeted improvement to the existing public homepage, not a rebuild.

- Added a compact **Explore the newsroom** strip with direct links to the seven existing public news sections.
- Reworked the featured story into a clearer editorial lead panel with category, byline, summary, publication date, estimated reading time and a prominent read-story action.
- Added a clearer **Latest News** heading and visual hierarchy.
- Refined latest-story cards, editor's picks/sidebar, section cards and spacing.
- Added responsive layouts for tablet and mobile, visible keyboard focus, and reduced-motion handling.
- Kept the existing story data, search logic, article routes, section routing, Supabase access and newsroom features unchanged.
- Did not add fabricated popularity metrics or any new database writes.

## Validation

- Full Node test suite: **361 passed, 0 failed**.
- New homepage reader-engagement regression tests: **4 passed, 0 failed**.
- Vite audit/build could not run in this environment because project dependencies (including `vite`) are not installed. Run `npm ci` followed by `npm run check` in the Windows project before deploying.
- No production deployment or Supabase database changes were made.

## Apply the small patch

Extract `PrimeMedia-Homepage-Reader-Engagement-Patch.zip` into the existing project folder, merging files and replacing `src/App.jsx` when prompted. This patch does not contain or overwrite `.env.local`.
