# Prime Media — Mobile-First Reader & App Navigation Upgrade

## What changed

### Responsive navigation
- Desktop publication categories retain the established text-only hover menus. No arrow or chevron was added to category labels.
- Touch layouts use the existing native Sections menu with tap-to-open category/topic submenus.
- The mobile menu is available through tablet and phone widths, so tablet layouts no longer depend on a clipped horizontal category strip.
- Selecting a category closes both the nested category menu and the outer Sections menu.
- The menu panel has a bounded height, internal scrolling and safe focus styling.

### App-like mobile quick navigation
A fixed, safe-area-aware mobile dock now provides:
- Home — returns to the public homepage.
- Live — appears when the newsroom has active LIVE coverage and scrolls to Live Now.
- Saved — opens the existing local reading list.
- Search — brings the reader to the public search field and focuses it.

The dock is hidden on desktop and in print. It does not introduce a new reader account, profile, analytics event or push-notification subscription.

### Mobile layout improvements
- Compact publication strip and masthead to reduce the first-screen header height.
- Responsive Sections and utility controls.
- Tablet layouts use a single main reading column rather than squeezing the desktop sidebars.
- Featured story images and article videos retain their 16:9 presentation.
- Article text uses a readable mobile line-height and wraps long words safely.
- Existing compact mobile news-card and category-card layouts are retained.
- Bottom navigation respects iPhone safe-area insets and reserves space so it does not cover page content.

### Accessibility and motion
- Visible keyboard focus indicators.
- Native details/summary controls remain keyboard-operable.
- Bottom navigation controls have accessible labels and active-page state.
- Reduced-motion preferences are respected.
- The dock is omitted from print.

## Existing work retained
- Prime Media Live Now and Watch-and-Read experience.
- Newsroom LIVE status and breaking-news integration.
- Existing desktop hover navigation behaviour.
- Reader trends based on actual likes and approved comments.
- Followed newsroom sections, recently read history and saved articles.
- Social-first sharing, article videos, comments and moderation.
- Existing newsroom/admin tools, Supabase configuration contract, tests and scripts.

## Data and security
- No Supabase schema migration, table, RLS policy or RPC was added or changed.
- No service-role key or private environment file is included.
- Live navigation is shown only when an article is already returned by the public published-article feed and marked `is_live`.
- Followed live coverage remains local to the browser/device.

## Validation
- Full Node test suite: **419 passed, 0 failed**.
- Node syntax checks passed for `src/lib/liveCoverage.mjs`, `src/data/articles.js` and `src/lib/publicRoutes.mjs`.
- The Vite audit/production build could not be run in this packaging environment because project dependencies (`vite` and `node_modules`) are not installed. Run `npm ci` and `npm run check` on the Windows development machine before deployment.
- No production deployment was made.

## Install on Windows
1. Stop the Vite server with Ctrl+C.
2. Extract this ZIP over your existing Prime Media project folder.
3. Keep your existing `.env.local` file. It is not included in this ZIP.
4. Run:

```powershell
npm ci
npm run check
npm run dev
```

5. Open the local URL printed by Vite, normally `http://localhost:5173`.
6. Test the desktop category hover menus, then use a phone-sized browser viewport to test Sections, Home, Live (when active), Saved and Search.
