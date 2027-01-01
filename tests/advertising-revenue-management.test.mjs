import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  AD_REVENUE_CURRENCIES,
  isArticlePublished,
  sumContractPayments,
  getContractStatus,
  calculateRevenueByCurrency
} from '../src/lib/advertisingRevenue.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')

test('supported reporting currencies are explicit and include Kenya shillings', () => {
  assert.deepEqual(AD_REVENUE_CURRENCIES, ['KES', 'USD', 'GBP', 'EUR'])
})

test('sponsored story publishing requires a published article record', () => {
  assert.equal(isArticlePublished({ status: 'published' }), true)
  assert.equal(isArticlePublished({ is_published: true }), true)
  assert.equal(isArticlePublished({ published_at: '2026-12-27T10:00:00Z' }), true)
  assert.equal(isArticlePublished({ status: 'draft' }), false)
  assert.equal(isArticlePublished({}), false)
})

test('payment ledger sums only payments linked to the selected contract', () => {
  const payments = [
    { contract_id: 'one', amount: 1200 },
    { contract_id: 'one', amount: 800 },
    { contract_id: 'two', amount: 400 }
  ]
  assert.equal(sumContractPayments('one', payments), 2000)
  assert.equal(sumContractPayments('missing', payments), 0)
})

test('contract status distinguishes quoted, invoiced, overdue, part-paid, paid and cancelled', () => {
  assert.equal(getContractStatus({ billing_status: 'quoted' }, 0, '2026-12-27'), 'quoted')
  assert.equal(getContractStatus({ billing_status: 'invoiced' }, 0, '2026-12-27'), 'invoiced')
  assert.equal(getContractStatus({ billing_status: 'invoiced', due_date: '2026-12-01' }, 0, '2026-12-27'), 'overdue')
  assert.equal(getContractStatus({ billing_status: 'invoiced', contracted_amount: 1000 }, 250), 'part-paid')
  assert.equal(getContractStatus({ billing_status: 'invoiced', contracted_amount: 1000, due_date: '2026-12-01' }, 250, '2026-12-27'), 'part-paid-overdue')
  assert.equal(getContractStatus({ billing_status: 'invoiced', contracted_amount: 1000 }, 1000), 'paid')
  assert.equal(getContractStatus({ billing_status: 'cancelled', contracted_amount: 1000 }, 0), 'cancelled')
})

test('revenue summaries calculate contracted, received and outstanding totals by currency', () => {
  const contracts = [
    { id: 'one', currency: 'KES', contracted_amount: 10000, billing_status: 'invoiced' },
    { id: 'two', currency: 'KES', contracted_amount: 5000, billing_status: 'invoiced' },
    { id: 'three', currency: 'USD', contracted_amount: 100, billing_status: 'quoted' },
    { id: 'four', currency: 'KES', contracted_amount: 8000, billing_status: 'cancelled' }
  ]
  const payments = [
    { contract_id: 'one', amount: 4000 },
    { contract_id: 'two', amount: 5000 },
    { contract_id: 'three', amount: 25 }
  ]
  const totals = calculateRevenueByCurrency(contracts, payments)
  assert.deepEqual(totals.KES, { contracted: 15000, received: 9000, outstanding: 6000 })
  assert.deepEqual(totals.USD, { contracted: 100, received: 25, outstanding: 75 })
  assert.deepEqual(totals.GBP, { contracted: 0, received: 0, outstanding: 0 })
})

test('AdminDashboard exposes Revenue & advertisers to Admin only', async () => {
  const dashboard = await read('../src/admin/AdminDashboard.jsx')
  assert.match(dashboard, /AdvertisingRevenueManager/)
  assert.match(dashboard, /\['revenue', 'Revenue & advertisers'/)
  assert.match(dashboard, /\(!\['users', 'settings', 'automation', 'comments', 'ads', 'newsletter', 'revenue'\]\.includes\(id\) \|\| isAdmin\)/)
  assert.match(dashboard, /view === 'revenue' && isAdmin/)
})

test('advertising revenue workspace manages advertisers, bookings, payments and disclosures', async () => {
  const manager = await read('../src/admin/AdvertisingRevenueManager.jsx')
  assert.match(manager, /from\('advertisers'\)/)
  assert.match(manager, /from\('ad_campaign_contracts'\)/)
  assert.match(manager, /from\('ad_revenue_payments'\)/)
  assert.match(manager, /from\('sponsored_story_disclosures'\)/)
  assert.match(manager, /Record advertiser payment/)
  assert.match(manager, /Export revenue CSV/)
  assert.match(manager, /Publish the article in the newsroom/)
  assert.match(manager, /calculateRevenueByCurrency/)
})

test('public article displays published sponsored-story disclosure', async () => {
  const app = await read('../src/App.jsx')
  const disclosure = await read('../src/components/SponsoredStoryDisclosure.jsx')
  assert.match(app, /SponsoredStoryDisclosure articleId=\{selected\.id\}/)
  assert.match(disclosure, /from\('sponsored_story_disclosures'\)/)
  assert.match(disclosure, /eq\('status', 'published'\)/)
  assert.match(disclosure, /SPONSORED CONTENT/)
  assert.match(disclosure, /disclosure_text/)
})

test('advertising revenue migration stores billing ledger and disclosure records', async () => {
  const sql = await read('../supabase/migrations/20261227000300_prime_media_advertising_revenue_management.sql')
  assert.match(sql, /create table if not exists public\.advertisers/)
  assert.match(sql, /create table if not exists public\.ad_campaign_contracts/)
  assert.match(sql, /create table if not exists public\.ad_revenue_payments/)
  assert.match(sql, /create table if not exists public\.sponsored_story_disclosures/)
  assert.match(sql, /prime_media_validate_ad_revenue_payment/)
  assert.match(sql, /before insert or update of contract_id, currency, amount on public\.ad_revenue_payments/i)
  assert.match(sql, /revoke all on function public\.prime_media_validate_ad_revenue_payment\(\)[\s\S]*?from public, anon, authenticated/i)
  assert.match(sql, /revoke all on function public\.prime_media_validate_ad_contract_update\(\)[\s\S]*?from public, anon, authenticated/i)
  assert.match(sql, /Payment exceeds the remaining contract balance/)
  assert.match(sql, /A contract with recorded payments cannot be cancelled/)
  assert.match(sql, /Contract currency cannot change after a payment has been recorded/)
  assert.match(sql, /Payment currency must match the advertising contract currency/)
  assert.match(sql, /references public\.ad_campaign_contracts\(id\) on delete restrict/)
  assert.match(sql, /references public\.articles\(id\) on delete restrict/)
  assert.match(sql, /enable row level security/)
})

test('advertiser and revenue data are administrator-only; public can read only published disclosure fields', async () => {
  const sql = await read('../supabase/migrations/20261227000300_prime_media_advertising_revenue_management.sql')
  assert.match(sql, /advertisers_admin_all[\s\S]*?prime_newsroom_is_admin\(\)/)
  assert.match(sql, /ad_campaign_contracts_admin_all[\s\S]*?prime_newsroom_is_admin\(\)/)
  assert.match(sql, /ad_revenue_payments_admin_all[\s\S]*?prime_newsroom_is_admin\(\)/)
  assert.match(sql, /sponsored_story_disclosures_admin_all[\s\S]*?prime_newsroom_is_admin\(\)/)
  assert.match(sql, /grant select \(article_id, sponsor_name, disclosure_text, status, published_at\)[\s\S]*?to anon/)
  assert.match(sql, /sponsored_story_disclosures_public_read[\s\S]*?using \(status = 'published'\)/)
  assert.doesNotMatch(sql, /create policy[^;]+to anon[\s\S]*?using \(true\)/i)
})

test('public sponsored disclosure requests only the fields granted to anonymous readers', async () => {
  const disclosure = await read('../src/components/SponsoredStoryDisclosure.jsx')
  assert.match(disclosure, /select\('sponsor_name,disclosure_text'\)/)
  assert.doesNotMatch(disclosure, /select\('\*'\)/)
})
