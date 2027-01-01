-- RELEASE SOURCE ONLY: reconcile against the live migration history before applying.
-- This schema is intentionally not deployed by the repair workflow.
create table if not exists public.advertisers (
  id uuid primary key default gen_random_uuid(),
  company_name text not null,
  contact_name text,
  contact_email text,
  contact_phone text,
  website_url text,
  notes text,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.ad_campaign_contracts (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete restrict,
  ad_id uuid references public.ads(id) on delete set null,
  contracted_amount numeric(14,2) not null check (contracted_amount > 0),
  currency text not null check (currency in ('KES', 'USD', 'GBP', 'EUR')),
  billing_status text not null default 'quoted' check (billing_status in ('quoted', 'invoiced', 'cancelled')),
  invoice_reference text,
  invoice_date date,
  due_date date,
  notes text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.ad_revenue_payments (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.ad_campaign_contracts(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  currency text not null check (currency in ('KES', 'USD', 'GBP', 'EUR')),
  payment_date date not null default current_date,
  payment_reference text,
  notes text,
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.sponsored_story_disclosures (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references public.articles(id) on delete restrict,
  advertiser_id uuid references public.advertisers(id) on delete restrict,
  sponsor_name text not null,
  disclosure_text text not null,
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint sponsored_story_disclosures_article_unique unique (article_id)
);

create index if not exists ad_campaign_contracts_advertiser_idx on public.ad_campaign_contracts(advertiser_id);
create index if not exists ad_revenue_payments_contract_idx on public.ad_revenue_payments(contract_id);
create index if not exists sponsored_story_disclosures_article_status_idx on public.sponsored_story_disclosures(article_id, status);

create or replace function public.prime_media_validate_ad_revenue_payment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  contract_currency text;
  contract_amount numeric(14,2);
  recorded_amount numeric(14,2);
begin
  select currency, contracted_amount
    into contract_currency, contract_amount
    from public.ad_campaign_contracts
    where id = new.contract_id
    for update;
  if not found then raise exception 'Advertising contract not found'; end if;
  if new.currency <> contract_currency then
    raise exception 'Payment currency must match the advertising contract currency';
  end if;
  select coalesce(sum(amount), 0)
    into recorded_amount
    from public.ad_revenue_payments
    where contract_id = new.contract_id and id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid);
  if recorded_amount + new.amount > contract_amount then
    raise exception 'Payment exceeds the remaining contract balance';
  end if;
  return new;
end;
$$;

create or replace function public.prime_media_validate_ad_contract_update()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if exists (select 1 from public.ad_revenue_payments where contract_id = old.id) then
    if new.billing_status = 'cancelled' and old.billing_status is distinct from 'cancelled' then
      raise exception 'A contract with recorded payments cannot be cancelled';
    end if;
    if new.currency is distinct from old.currency then
      raise exception 'Contract currency cannot change after a payment has been recorded';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists prime_media_validate_ad_revenue_payment on public.ad_revenue_payments;
create trigger prime_media_validate_ad_revenue_payment
before insert or update of contract_id, currency, amount on public.ad_revenue_payments
for each row execute function public.prime_media_validate_ad_revenue_payment();

drop trigger if exists prime_media_validate_ad_contract_update on public.ad_campaign_contracts;
create trigger prime_media_validate_ad_contract_update
before update of billing_status, currency on public.ad_campaign_contracts
for each row execute function public.prime_media_validate_ad_contract_update();

revoke all on function public.prime_media_validate_ad_revenue_payment() from public, anon, authenticated;
revoke all on function public.prime_media_validate_ad_contract_update() from public, anon, authenticated;

alter table public.advertisers enable row level security;
alter table public.ad_campaign_contracts enable row level security;
alter table public.ad_revenue_payments enable row level security;
alter table public.sponsored_story_disclosures enable row level security;

revoke all on table public.advertisers from public, anon, authenticated;
revoke all on table public.ad_campaign_contracts from public, anon, authenticated;
revoke all on table public.ad_revenue_payments from public, anon, authenticated;
revoke all on table public.sponsored_story_disclosures from public, anon, authenticated;

grant select, insert, update, delete on table public.advertisers to authenticated;
grant select, insert, update, delete on table public.ad_campaign_contracts to authenticated;
grant select, insert, update, delete on table public.ad_revenue_payments to authenticated;
grant select (article_id, sponsor_name, disclosure_text, status, published_at)
  on table public.sponsored_story_disclosures to anon, authenticated;
grant insert, update, delete on table public.sponsored_story_disclosures to authenticated;

drop policy if exists advertisers_admin_all on public.advertisers;
create policy advertisers_admin_all on public.advertisers for all to authenticated
  using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));
drop policy if exists ad_campaign_contracts_admin_all on public.ad_campaign_contracts;
create policy ad_campaign_contracts_admin_all on public.ad_campaign_contracts for all to authenticated
  using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));
drop policy if exists ad_revenue_payments_admin_all on public.ad_revenue_payments;
create policy ad_revenue_payments_admin_all on public.ad_revenue_payments for all to authenticated
  using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));
drop policy if exists sponsored_story_disclosures_admin_all on public.sponsored_story_disclosures;
create policy sponsored_story_disclosures_admin_all on public.sponsored_story_disclosures for all to authenticated
  using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));
drop policy if exists sponsored_story_disclosures_public_read on public.sponsored_story_disclosures;
create policy sponsored_story_disclosures_public_read on public.sponsored_story_disclosures
  for select to anon, authenticated using (status = 'published');
