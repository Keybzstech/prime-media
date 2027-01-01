# Prime Media — Stage 5: Article Navigation & Reader Continuity

**Date:** 27 December 2026  
**Source baseline:** Stage 4 Supabase & Article Reader Repair  
**Scope:** Keep readers inside the Prime Media article experience when they follow links to another Prime Media story.

## What the source already had

The existing reader already includes:

- Canonical social sharing for WhatsApp, Facebook, X, Telegram and LinkedIn, plus copy-preview and native share controls.
- Social crawler metadata and prerendered Open Graph / X card tags.
- Validated YouTube and Vimeo embeds normalized through `safeVideoEmbedUrl`.
- Article hero images, captions, optional gallery, summary, table of contents and reading progress.
- Font-size controls, print, comments, approved replies, official newsroom replies and recommendations.
- DOMPurify sanitization and an allowlist for internal article links.

Those features were retained rather than duplicated or replaced.

## Changes in this stage

### 1. Internal links inside article copy now use SPA navigation

The article-body click handler now:

- Handles only ordinary left-clicks; Ctrl/Cmd-click, Shift-click, middle-click and modified clicks retain normal browser behavior.
- Targets only sanitized links inside `.article-rich-text`.
- Requires the same site origin and a valid `/news/:slug` route.
- Resolves the destination against the currently loaded published article list.
- Opens a known article with the existing `open()` route transition, updates browser history and scrolls to the top without reloading the full page.
- Leaves unknown or non-article destinations to the browser's normal handling.

### 2. Related story cards now use the same SPA route transition

Related story cards retain real `href` destinations for copy-link, open-in-new-tab and accessibility. Ordinary clicks are intercepted and passed to the existing article `open()` function, avoiding a full page reload.

### 3. Regression coverage

Two tests were added for inline-article navigation and related-story navigation. The existing social, video, article content, comments and SEO tests remain intact.

## Verification

| Check | Result |
|---|---:|
| Node test suite | **479 passed, 0 failed** |
| JSX syntax parse | 45 files, 0 errors |
| CSS syntax parse | 40 files, 0 errors |
| JavaScript module syntax | 138 files, 0 errors |
| Supabase live migration history | 105 versions; target RPC guard migration present |
| Live RPC verification | 3 functions retain publication predicates and `anon` / `authenticated` execute grants |

The Supabase migration `20261227074938_prime_media_public_rpc_publication_guards` is confirmed in the live project's migration history. Its three functions were also read back from PostgreSQL and checked. This verification is separate from the local frontend tests.

## Build limitation

`npm run audit` and the Vite production build could not run in this working environment because project dependencies are not installed (`vite` is missing). The full Node test suite and independent JSX/CSS/JavaScript syntax checks pass. Run `npm ci` and `npm run check` on the Windows development machine before deploying.

## Production safety

No production database changes were made during Stage 5. The only production migration currently confirmed for this reader work is the previously tracked `20261227074938` RPC visibility guard. The broader migration mismatch remains unresolved: 105 production versions, 95 local migration files, 19 production-only versions and 9 local-only versions. Do not run `supabase db push`, migration repair, reset or migration up until the reconciliation plan is completed.

## Next pass

Continue with article reader usability and ad quality: verify placement density and avoid back-to-back ad blocks, ensure share-preview copy is consistent across channels, review comment loading/error states and verify touch/keyboard operation on a real mobile browser. Do not recreate features already present in the current reader.
