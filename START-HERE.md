# Prime Media — Advertising Revenue Edition

This package extends the existing Prime Media website with advertiser accounts, campaign commercial bookings, a payment ledger, currency-separated revenue reporting and sponsored-story disclosures. It retains the existing Admin Settings and newsletter upgrades.

## New Admin section
Sign in to `/admin` with an active Admin account and open **Revenue & advertisers**.

- Add or archive advertiser accounts.
- Link an existing banner/ad campaign to an advertiser.
- Record contract values, invoice references and due dates.
- Record individual payments and export the payment ledger.
- Review contracted, received and outstanding amounts separately for KES, USD, GBP and EUR.
- Add a sponsor disclosure to an already-published article. The public article page displays the disclosure only after an Admin publishes it.

The existing **Advertising** menu continues to manage creative, placements, schedules and ad performance analytics.

## Install on Windows

Stop Vite with Ctrl+C. Open PowerShell inside your existing Prime Media project folder, then run:

```powershell
$project = (Get-Location).Path
if (!(Test-Path (Join-Path $project "package.json"))) {
    throw "Open your existing Prime Media project folder first."
}

Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Select Prime Media Advertising Revenue Edition"
$dialog.Filter = "ZIP files (*.zip)|*.zip"
$dialog.InitialDirectory = "$env:USERPROFILE\Downloads"

if ($dialog.ShowDialog() -eq "OK") {
    Expand-Archive -LiteralPath $dialog.FileName -DestinationPath $project -Force
    Write-Host "Prime Media files extracted." -ForegroundColor Green
}
```

Keep your existing `.env.local`; it is not included in this ZIP.

Then run:

```powershell
npm ci
npm run check
npm run dev
```

## Safe local Supabase setup

The source ZIP intentionally does not contain `.env.local`, and this source snapshot does not yet contain `supabase/config.toml`.

From the project root in PowerShell, after `npm ci`:

```powershell
if (!(Test-Path ".env.local") -and (Test-Path ".env.example")) {
    Copy-Item ".env.example" ".env.local"
}
# Edit .env.local and enter only the public Supabase URL and publishable/anon key.
# Never place a service-role key in a VITE_ variable or browser environment.

if (!(Test-Path ".\supabase\config.toml") -and
    !(Test-Path ".\supabase\config.json") -and
    !(Test-Path ".\supabase\config.jsonc")) {
    npx supabase init
}

# ChatGPT is already connected directly to the verified Supabase project.
# You do NOT need CLI sign-in to continue Supabase inspection and repair in this chat.

# If local CLI access is needed, avoid the browser login flow when the account
# is already at the 20-PAT limit. Use a saved scoped token or revoke an unused
# PAT at https://supabase.com/dashboard/account/tokens before creating another.

# Optional: securely enter an existing scoped PAT for this PowerShell session.
$secureToken = Read-Host "Existing scoped Supabase PAT (leave blank to skip CLI)" -AsSecureString
if ($secureToken.Length -gt 0) {
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try {
        $env:SUPABASE_ACCESS_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
        npx supabase link --project-ref lmvvilcrnbjezzltgegz
        if ($LASTEXITCODE -ne 0) { throw "Supabase project linking failed." }
        .\scripts\prime-media-supabase-preflight.ps1
    } finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
        Remove-Item Env:SUPABASE_ACCESS_TOKEN -ErrorAction SilentlyContinue
        $secureToken.Dispose()
    }
} else {
    $secureToken.Dispose()
    Write-Host "Skipped local CLI setup. ChatGPT Supabase access remains available." -ForegroundColor Green
}
```

If a new token is necessary, create a **scoped** token from the Supabase Access Tokens page, limited to this project. For `supabase link`, grant read-only access to **Project settings**, **API keys**, and **API key secrets**. Do not create another legacy full-access token just to use the browser `supabase login` flow.

The preflight performs a read-only remote migration-history comparison. It does not apply migrations or deploy functions. The current production migration mismatch is unresolved, so do not run `supabase db push`, `supabase migration repair`, `supabase migration up` or `supabase db reset`.

CLI v3 runs database commands locally by default. Use `--remote` explicitly for read-only hosted migration comparison; hosted changes require explicit targeting and confirmation.

## Production database deployment hold

**Do not run `supabase db push`, `supabase migration repair`, `supabase migration up`, or `supabase db reset` against production from this source snapshot.** The current version comparison reports 48 live-only migration versions and 9 local-only versions. Four live-recorded migrations have reconstructed local source bodies whose exact production bodies are not verified. Recover the exact missing SQL and reconcile the full history first. See `docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md`.

After reconciliation, validate against a production-equivalent database backup and use the Supabase CLI v3 remote target explicitly. A future hosted deployment command will be `npx supabase db push --yes --remote`, but it must not be run until the reconciliation is signed off.

## Prepared database source — NOT DEPLOYED

The repair source includes new schema files for:

- `20261227000100_prime_media_admin_settings_access.sql`
- `20261227000200_prime_media_newsletter_audience.sql`
- `20261227000300_prime_media_advertising_revenue_management.sql`
- `20261222045456_verified_article_gallery.sql`

Four live-recorded migration versions have reconstructed source files because their exact original bodies were absent from the supplied archive:

- `20261224044545_prime_public_site_navigation.sql`
- `20261221043519_repair_researched_draft_hostname_normalization.sql`
- `20261221043721_repair_automatic_verified_photo_handoff.sql`
- `20261221082404_clarify_actionable_newsroom_stage_counts.sql`

Their version identifiers match the recorded history, but their reconstructed SQL bodies have not been verified against production.

**Do not apply any of these files through the CLI or SQL Editor yet.** The live migration history and exact source bodies must be reconciled first. No database mutation was performed as part of this repair.

No Edge Function deployment was performed. Review the existing newsletter and advertising Edge Function configuration separately before release.

## First-use checklist

1. Recover and compare the exact SQL bodies for the four reconstructed live-version migrations.
2. Reconcile the 48 live-only and 9 local-only migration versions; keep `safe_to_push` false until reviewed.
3. On a network-enabled machine, run `npm ci`, `npm test`, and `npm run build`.
4. Apply only the approved migration plan to a staging Supabase project and verify RLS, storage, RPCs and Edge Functions.
5. Configure the public Cloudflare Pages variables from `.env.example`; keep service-role keys and Edge Function secrets server-side.
6. Deploy a Cloudflare Pages preview and smoke-test public stories, reader tools, live coverage, newsletter actions and Admin permissions.
7. Promote to production only after the preview and database checks pass.

See `REPAIR-STATUS-2027-01-01.md` for the complete repair summary and remaining release gates.

## Important financial limitations
This workspace records commercial commitments and payments; it is not an accounting package or payment gateway. It does not generate tax invoices, calculate tax, initiate collections, connect to M-Pesa/banks or independently verify receipts. Admins must verify each payment and reconcile records with the organisation's finance system.

## Validation
- Full Node test suite: **508 passed, 0 failed, 0 skipped**.
- Changed JSX/TS syntax checks passed.
- New CSS syntax checks passed.
- The full Vite audit/production build was not run because dependencies are not installed in this packaging environment. Run `npm ci` and `npm run check` on your Windows development machine.
- The Supabase migration and production deployment have not been executed from this package build.
