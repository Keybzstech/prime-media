# Prime Media — Advertising Revenue & Sponsored Stories Upgrade

## What has been added

### Existing advertising campaign workspace
The existing Advertising section remains in place for creative uploads, campaign creation, placements, scheduling, activation/pausing and impression/click analytics.

### New administrator-only commercial workspace
A new **Revenue & advertisers** navigation item is available to active Admin accounts only.

- **Advertiser directory:** company name, billing contact, email, phone, HTTPS website, notes and active/archived status.
- **Campaign bookings:** connect an existing `ads` campaign to an advertiser, record contracted value, currency, invoice reference, invoice date, due date and commercial notes.
- **Payment ledger:** record individual receipts, dates, payment references and notes. Payment history is retained and can be exported separately.
- **Revenue dashboard:** calculate contracted value, receipts and outstanding balances by currency (KES, USD, GBP and EUR). It does not combine different currencies into a misleading single total.
- **Invoice status:** quoted, invoiced, overdue, part-paid, part-paid overdue, paid and cancelled are presented using the contract details and payment ledger.
- **Exports:** download campaign revenue and payment ledger CSV files.

### Sponsored stories
- Admins can associate a published article with an advertiser and set the sponsor display name and disclosure text.
- Draft and paused disclosures are not public.
- Publishing the disclosure makes a clear **SPONSORED CONTENT** label visible on the article page.
- The public site reads only the sponsor name and disclosure text for published records.
- The UI prevents publishing a disclosure for an article that is not marked as published.

## Production database deployment hold

**Do not run `supabase db push`, `supabase migration repair`, `supabase migration up`, or `supabase db reset` against production from this source snapshot.** The live project has 19 applied migrations missing from this folder and 9 local-only migrations. Recover the exact missing SQL and reconcile the full history first. See `docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md`.

After reconciliation, validate against a production-equivalent database backup and use the Supabase CLI v3 remote target explicitly. A future hosted deployment command will be `npx supabase db push --yes --remote`, but it must not be run until the reconciliation is signed off.

## Database migration

Migration file:

`supabase/migrations/20261227000300_prime_media_advertising_revenue_management.sql`

Apply it to the linked Supabase project:

```powershell
# Production deployment is blocked until migration reconciliation is complete.
# See docs/SUPABASE-LIVE-AUDIT-AND-REPAIR-PLAN.md
```

Or run the migration in Supabase Dashboard → SQL Editor.

The migration creates:
- `advertisers`
- `ad_campaign_contracts`
- `ad_revenue_payments`
- `sponsored_story_disclosures`

It adds administrator-only row-level security policies for commercial records. Anonymous visitors can read only the published sponsored-story disclosure fields required by the public article component.

Where the existing `ads.id` and `articles.id` columns are UUIDs, optional foreign keys are added. The migration checks the existing table and ID type before creating those relationships.

## Billing safeguards

- Payment currency must match the contract currency.
- A payment cannot exceed the remaining contract balance.
- Concurrent payments serialize on the contract row before the balance is checked.
- A contract value cannot be reduced below payments already recorded.
- A contract currency cannot be changed after payments have been recorded.
- A contract with recorded payments cannot be cancelled.
- Contracts and sponsored disclosures prevent accidental deletion of linked campaigns/articles where the optional UUID foreign keys are available.
- Commercial records are restricted to Admin accounts by `prime_newsroom_is_admin()`.

## Install on Windows

1. Stop the Vite server with Ctrl+C.
2. Extract this ZIP over your existing Prime Media project folder.
3. Keep your existing `.env.local`; it is not included in the ZIP.
4. Run:

```powershell
npm ci
npm run check
npm run dev
```

5. Apply the Supabase migration.
6. Sign in to `/admin` with an active Admin account.
7. Open **Revenue & advertisers**.
8. Create an advertiser, select an existing advertising campaign and record its commercial booking.
9. Record payments only after verifying the funds have been received.
10. For a paid article, choose a published article, select the advertiser, enter the disclosure and publish it. Confirm the disclosure appears on the public article page.

No new Edge Function or third-party payment gateway is required for this release. Existing advertising creative delivery and performance tracking remain separate.

## Accounting and operational limitations

This is a commercial records and reporting workspace, not a full accounting system:
- It does not create or send tax invoices automatically.
- It does not connect to a bank, M-Pesa, card processor or payment gateway.
- It does not verify that a payment was actually received; an Admin must verify receipts before recording them.
- It does not calculate VAT, withholding tax, commissions or agency splits.
- It does not reconcile revenue to an external accounting ledger.
- It does not yet provide advertiser self-service logins or automated campaign billing.

Use the payment ledger as an internal record and reconcile it with the organisation's finance records.

## Validation

- Full Node test suite: **452 passed, 0 failed**.
- TypeScript/JSX syntax checks passed for the changed React components.
- Revenue helper module syntax check passed.
- New advertising-revenue and sponsored-disclosure CSS parsed without syntax errors.
- The Vite audit and production build were not run because `node_modules` (including Vite) is not installed in this packaging environment.
- The SQL migration was not applied to a live Supabase database in this session.
- No live campaign, advertiser, payment or sponsored-story records were created.
- No production deployment was performed.
