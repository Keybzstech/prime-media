# Cloudflare Pages production deployment — THE PRIME MEDIA

## Canonical origin

`https://the-prime-media.pages.dev`

This is the canonical public website. Public article canonical links, sitemap entries, robots.txt and social metadata must all use this exact origin.

## Cloudflare Pages build settings

- Framework preset: **Vite** (or None with the same explicit values)
- Production branch: **main**
- Build command: `npm run build`
- Build output directory: `dist`
- Root directory: repository root
- Node.js: **22**

The repository includes `public/_headers` for Cloudflare Pages response security/cache headers. The Vite build copies it to `dist/_headers`. Cloudflare Pages provides the SPA fallback when no top-level `404.html` exists; keep prerendered `/news/<slug>/index.html` pages intact.

## Required Production environment variables

Set these in Cloudflare Pages → Settings → Environment variables → Production:

| Variable | Value |
|---|---|
| `VITE_PUBLIC_SITE_URL` | `https://the-prime-media.pages.dev` |
| `VITE_SUPABASE_URL` | Existing Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Existing browser-safe publishable key (or supported anon key) |
| `REQUIRE_ARTICLE_PRERENDER` | `true` |
| `REQUIRE_PUBLIC_CONTACT` | `true` |
| `VITE_PUBLIC_PUBLISHER_NAME` | `THE PRIME MEDIA` |
| `VITE_PUBLIC_COMPANY_NAME` | Verified publisher/company legal name |
| `VITE_PUBLIC_CONTACT_EMAIL` | Verified public newsroom contact email |
| `VITE_PUBLIC_CONTACT_PHONE` | Verified public phone, if published |
| `VITE_PUBLIC_HEADQUARTERS` | Verified public headquarters, if published |

Do not invent publisher contact details. The production build intentionally fails while mandatory public contact information is missing.

For Preview builds, either provide the same safe public variables and keep prerender/contact enforcement enabled, or explicitly set the two `REQUIRE_*` flags to `false` for previews only. Never put a Supabase service-role key, database password, AI provider secret or other server secret in a `VITE_*` variable.

## Before switching production traffic

1. Confirm the Cloudflare Pages project is connected to `Keybzstech/prime-media` and production branch `main`.
2. Confirm the project is named `the-prime-media`, or otherwise verify that the `pages.dev` hostname is attached to the correct project.
3. Verify the Production environment variables above without exposing secret values.
4. Deploy a reviewed commit only after the GitHub PRs are merged and the migration baseline has been reconciled.
5. Check the homepage, a prerendered article, `/robots.txt`, `/sitemap.xml`, `/admin`, response headers and browser console.
6. Confirm the live canonical and Open Graph URLs use `https://the-prime-media.pages.dev`.

## Deployment ownership

Cloudflare Pages is the only intended production frontend. Netlify is not the canonical production target. Do not rename or delete the existing Netlify site until its role, DNS and any remaining links have been verified.
