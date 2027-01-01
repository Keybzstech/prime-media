-- RELEASE SOURCE ONLY: reconcile against the live migration history before applying.
-- Newsletter delivery and token confirmation are performed by server-side Edge Functions.
create table if not exists public.newsletter_subscribers (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  status text not null default 'pending' check (status in ('pending', 'active', 'unsubscribed')),
  newsletter_consent boolean not null default false,
  breaking_alerts_consent boolean not null default false,
  consent_version text not null,
  source text,
  confirmation_token_hash text,
  confirmation_expires_at timestamptz,
  consented_at timestamptz,
  confirmed_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table if not exists public.newsletter_campaigns (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  preview_text text,
  content_text text not null,
  audience text not null default 'newsletter',
  status text not null default 'draft' check (status in ('draft', 'sending', 'sent', 'failed')),
  recipient_count integer not null default 0 check (recipient_count >= 0),
  created_by uuid references auth.users(id) on delete set null,
  sent_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  constraint newsletter_campaigns_audience_check check (audience in ('newsletter', 'breaking'))
);

create table if not exists public.newsletter_signup_attempts (
  id bigint generated always as identity primary key,
  email_hash text not null,
  attempted_at timestamptz not null default pg_catalog.now()
);

create index if not exists newsletter_subscribers_status_idx on public.newsletter_subscribers(status);
create index if not exists newsletter_signup_attempts_email_time_idx on public.newsletter_signup_attempts(email_hash, attempted_at desc);

alter table public.newsletter_subscribers enable row level security;
alter table public.newsletter_campaigns enable row level security;
alter table public.newsletter_signup_attempts enable row level security;

revoke all on table public.newsletter_subscribers from public, anon, authenticated;
revoke all on table public.newsletter_campaigns from public, anon, authenticated;
revoke all on table public.newsletter_signup_attempts from public, anon, authenticated;
grant select, insert, update, delete on table public.newsletter_subscribers to authenticated;
grant select, insert, update, delete on table public.newsletter_campaigns to authenticated;
grant usage, select on sequence public.newsletter_signup_attempts_id_seq to service_role;
grant select, insert, update, delete on table public.newsletter_signup_attempts to service_role;

drop policy if exists newsletter_subscribers_admin_read on public.newsletter_subscribers;
create policy newsletter_subscribers_admin_read on public.newsletter_subscribers
  for select to authenticated using (coalesce(public.prime_newsroom_is_admin(), false));
drop policy if exists newsletter_subscribers_admin_write on public.newsletter_subscribers;
create policy newsletter_subscribers_admin_write on public.newsletter_subscribers
  for all to authenticated using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));

drop policy if exists newsletter_campaigns_admin_all on public.newsletter_campaigns;
create policy newsletter_campaigns_admin_all on public.newsletter_campaigns
  for all to authenticated using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));

create or replace function public.prime_media_touch_newsletter_record()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

drop trigger if exists prime_media_touch_newsletter_subscriber on public.newsletter_subscribers;
create trigger prime_media_touch_newsletter_subscriber
before update on public.newsletter_subscribers
for each row execute function public.prime_media_touch_newsletter_record();
drop trigger if exists prime_media_touch_newsletter_campaign on public.newsletter_campaigns;
create trigger prime_media_touch_newsletter_campaign
before update on public.newsletter_campaigns
for each row execute function public.prime_media_touch_newsletter_record();

revoke all on function public.prime_media_touch_newsletter_record() from public, anon, authenticated;
