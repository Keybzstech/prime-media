# Prime Media — Stage 4: Supabase & Article Reader Repair

**Date:** 27 December 2026  
**Scope:** ChatGPT Supabase connection, public RPC visibility, reader comments and Admin permissions

## Supabase access

The screenshot's error is a Supabase Personal Access Token quota limit (20 tokens). The connected Supabase integration in ChatGPT is authenticated independently and can continue managing the verified project without a CLI token. The local CLI is optional.

`START-HERE.md` now explains how to use a saved scoped PAT or create a project-scoped PAT with read-only Project settings, API keys and API key secrets permissions for `supabase link`. It avoids the browser CLI login flow, which creates a full-access token. The preflight script now accepts CLI v3 `config.jsonc`, `config.json`, and legacy `config.toml`.

## Production migration applied through ChatGPT

Applied and recorded migration:

`20261227074938_prime_media_public_rpc_publication_guards`

It replaces three public SECURITY DEFINER function bodies with the same full public-article predicate used by article RLS:

- `status = 'published'`
- `is_public IS TRUE`
- `published_at IS NOT NULL`
- `published_at <= now()`
- non-empty article body

Functions updated:

- `prime_media_public_article_gallery(uuid)`
- `prime_media_public_comment_replies(text)`
- `record_article_view(text,uuid,uuid)`

Existing `anon` and `authenticated` EXECUTE grants and SECURITY DEFINER/search_path settings were preserved. The ad-event RPC was left unchanged because its public campaign and event validation already matches its intended tracking role.

Post-migration SQL verification confirmed all three functions enforce all publication predicates and retain both existing execution grants. Invalid-ID probes returned empty/zero results without creating rows.

## Reader and Admin fixes

- Reader replies now follow the database's two-level thread rule; the UI no longer offers a nested reply that RLS rejects.
- Comment moderation is Admin-only in navigation, loading, notifications and rendering, matching `is_news_admin()` and the live Admin SELECT/UPDATE/DELETE policies.
- Public readers can still submit pending comments and view approved comments.
- Comment thread styling no longer includes an unused third depth.

## Current verification

| Check | Result |
|---|---:|
| Node tests | **477 passed, 0 failed** |
| JSX syntax | 45 files, 0 errors |
| CSS syntax | 40 files, 0 errors |
| JavaScript module syntax | 138 files, 0 errors |
| Relative source imports | 99 scanned, 0 unresolved |
| Live public RPC guard checks | 3 / 3 passed |
| Critical Supabase advisor findings | 0 |

Seven Supabase warning groups remain for review; these include intentionally public SECURITY DEFINER functions, policy overlap and performance advisories. They were not bulk-revoked or changed.

## Production safety and remaining hold

- One migration changed three function definitions only.
- No production table rows, RLS policies, indexes, Auth settings, PATs or Edge Functions were changed.
- Migration history remains mismatched: 105 production versions, 95 local files, 86 shared, 19 production-only and 9 local-only. `safe_to_push` remains false.
- Do not run `supabase db push`, `migration repair`, `db reset` or `migration up` until the 19 remote-only migrations and 9 local-only migrations are reconciled.
- The full Vite build remains unverified because this working environment does not have project dependencies installed; `vite` is missing.

## Next review

Continue with social-share destination correctness, safe video embed handling, table-of-contents edge cases, advertisement placement, accessibility/keyboard navigation and reader loading/error states.


## Stage 5 follow-up

Inline links in article copy and related-story cards now use the existing SPA article transition for ordinary clicks, avoiding a full page reload. See `docs/STAGE-05-ARTICLE-NAVIGATION-AND-READER-CONTINUITY.md`. The full Node suite now passes 479/479.
