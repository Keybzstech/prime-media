# THE PRIME MEDIA

Existing React + Vite newsroom application with Supabase backend assets, migrations, and Edge Functions.

## Repository safety

- Do not commit `.env` files, service-role keys, database passwords, or provider secrets.
- Browser configuration must use only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (or the supported anon-key fallback).
- Supabase Edge Function secrets must be configured in the Supabase project, not stored in this repository.
- Files in `supabase/migration-review-candidates/` are review material, not deployable migrations. Only reviewed files in `supabase/migrations/` are migration candidates.

## Current build blockers found in the supplied source archive

The source archive did not include a root `index.html`, `scripts/prerender-articles.mjs`, or `scripts/audit.mjs`. A Vite `index.html` entry point has been added for the project structure. The existing `package.json` still invokes the missing prerender and audit scripts. Do not configure a production deployment until those scripts have been restored or the build pipeline has been deliberately repaired and tested.

## Upload to GitHub on Windows

After downloading and extracting this ZIP, you can run `UPLOAD-TO-GITHUB.ps1` from PowerShell. The script clones the private `Keybzstech/prime-media` repository, copies the project, commits, and pushes it. It stops rather than overwrite an existing local target folder. GitHub may open a browser authentication prompt.

## Local setup

1. Install Node.js 22 or a compatible supported release.
2. Run `npm ci`.
3. Configure local browser-safe Supabase variables in `.env.local` (never commit this file).
4. Run `npm run dev`.

## Cloudflare Pages — canonical production

The canonical public website is `https://the-prime-media.pages.dev`. Production frontend hosting is intended to run on Cloudflare Pages from the `main` branch, with `npm run build` and `dist` as the build output. Configure the required public environment variables and verified publisher contact details before deployment. Follow [CLOUDFLARE_PAGES_DEPLOYMENT.md](./CLOUDFLARE_PAGES_DEPLOYMENT.md) for the release checklist.

## Legacy Netlify configuration

The existing `netlify.toml` is retained for compatibility and any legacy preview use. Netlify is not the canonical production frontend. Do not switch production traffic to Netlify or rename/delete the existing Netlify site as part of routine releases.
