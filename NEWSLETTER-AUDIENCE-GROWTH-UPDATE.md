## Production database deployment hold

**Do not run `supabase db push`, `supabase migration repair`, `supabase migration up`, or `supabase db reset` against production from this source snapshot.** The live project has 19 applied migrations missing from this folder and 9 local-only migrations. Recover the exact missing SQL and reconcile the full history first. See `docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md`.

After reconciliation, validate against a production-equivalent database backup and use the Supabase CLI v3 remote target explicitly. A future hosted deployment command will be `npx supabase db push --yes --remote`, but it must not be run until the reconciliation is signed off.

# Prime Media — Newsletter & Audience Growth Upgrade

## Public reader experience
- A Prime Media-branded newsletter signup module appears in the public footer.
- Readers enter an email address and explicitly consent to the newsletter.
- Breaking-news email alerts are a separate, optional preference.
- Signup uses a 24-hour double opt-in confirmation link.
- A dedicated confirmation route reports success or failure.
- Every delivered campaign includes a signed, one-click preference-specific unsubscribe link. A reader can leave the newsletter while retaining separately opted-in breaking alerts, or turn off breaking alerts while keeping the newsletter.
- A public privacy page explains newsletter data use, consent, unsubscribe and retention.
- The module uses the existing red/orange Prime Media visual identity.

## Administrator workspace
- A new **Newsletter & audience** section appears in the newsroom navigation for active Admin accounts only.
- Admins can review audience totals, filter subscriber statuses and export the latest 1,000 subscriber records as CSV.
- Admins can prepare plain-text newsletter drafts with a subject and inbox preview.
- Admins can target a saved campaign either to confirmed newsletter subscribers or to readers who separately opted into breaking-news email alerts.
- Campaign history records draft/sending/sent/failed status, recipient count, sent count and delivery errors.
- Campaigns cannot be sent again after leaving draft status.

## Security and privacy
- Subscriber email addresses are not readable by anonymous or ordinary authenticated readers.
- Subscriber writes are performed only by the newsletter Edge Functions using the server-side service-role credential.
- RLS permits subscriber directory reads only when `prime_newsroom_is_admin()` confirms an active administrator.
- Campaign management is also restricted by administrator-only RLS.
- Public signup validates the address and explicit consent, and applies a per-IP signup attempt limit.
- Confirmation tokens are stored as SHA-256 hashes and expire after 24 hours.
- Unsubscribe links use an HMAC signature; raw unsubscribe secrets are never stored in the browser.
- Newsletter content is plain text and HTML-escaped before email rendering.
- Campaign sending independently verifies the signed-in user and their active `profiles.role = 'admin'`.
- The service-role key, Resend API key and unsubscribe signing secret are not included in the ZIP and must never be placed in `VITE_` variables.

## Required deployment configuration
The signup and sending functions require a Resend account with a verified sender domain.

Configure these Supabase Edge Function secrets:
- `RESEND_API_KEY` — private Resend API key.
- `NEWSLETTER_FROM_EMAIL` — sender identity on the verified domain, for example `The Prime Media <newsletter@your-verified-domain>`.
- `NEWSLETTER_PUBLIC_ORIGIN` — `https://the-prime-media.pages.dev` (or the confirmed canonical production domain).
- `NEWSLETTER_ALLOWED_ORIGINS` — comma-separated allowed origins, including the production origin and any local development origin needed.
- `NEWSLETTER_UNSUBSCRIBE_SECRET` — at least 32 random bytes represented as a hex string.

Supabase supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to Edge Functions. Do not expose the service-role key in frontend configuration.

## Production deployment status

The newsletter tables and `newsletter-subscribe` / `newsletter-send` Edge Functions are present in this local source snapshot but are not currently listed in the connected production project. Do not run database pushes or function deployments from this source until the 19 remote-only and 9 local-only migrations are reconciled and the deployed function source is recovered. See `docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md`.

After reconciliation, test the newsletter migration and functions in a staging project first. Only then should an administrator approve a production deployment using the current Supabase CLI v3 remote-target syntax.

Secret-management instructions are retained below for reference only. **Do not execute `supabase secrets set` yet.** The newsletter functions are not currently deployed to the connected production project; wait until the migration/function reconciliation is complete and the staging deployment is approved.

PowerShell example for generating a strong unsubscribe secret (generation only):

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$unsubscribeSecret = [Convert]::ToHexString($bytes)

# Keep this value private. Do not send it to the production project yet.
Write-Host "A new private unsubscribe secret has been generated."
```

Replace the sender placeholder with an address on the domain verified in Resend. Never paste the private API key into source code, `.env` files committed to Git, or a browser-facing `VITE_` variable.

## Validation
- Full Node test suite: **441 passed, 0 failed**.
- Pure newsletter helper syntax check passed.
- The Vite audit and production build were not run in this packaging environment because `node_modules` (including Vite) is not installed.
- Deno is not installed in this environment, so Edge Function deployment/type-check remains a required local Supabase CLI step.
- No live database migration, Edge Function deployment, Resend email or production change was performed.

## Install on Windows
1. Stop the local Vite server with Ctrl+C.
2. Extract this ZIP over the existing Prime Media project folder.
3. Keep your existing `.env.local`; it is not included in the ZIP.
4. Run `npm ci`, then `npm run check`, then `npm run dev`.
5. Apply the database migration and deploy/configure the two Edge Functions before inviting public signups.
