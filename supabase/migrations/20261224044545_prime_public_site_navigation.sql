-- RELEASE SOURCE ONLY: reconcile against the live migration history before applying.
create table if not exists public.prime_public_site_navigation (
  id smallint primary key default 1 check (id = 1),
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.prime_public_site_navigation enable row level security;
revoke all on table public.prime_public_site_navigation from public, anon, authenticated;
grant select (id, config) on table public.prime_public_site_navigation to anon, authenticated;
grant update (config) on table public.prime_public_site_navigation to authenticated;

drop policy if exists prime_public_site_navigation_public_read on public.prime_public_site_navigation;
create policy prime_public_site_navigation_public_read on public.prime_public_site_navigation
  for select to anon, authenticated using (true);
drop policy if exists prime_public_site_navigation_admin_update on public.prime_public_site_navigation;
create policy prime_public_site_navigation_admin_update on public.prime_public_site_navigation
  for update to authenticated using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));

insert into public.prime_public_site_navigation (id, config)
values (1, '{}'::jsonb)
on conflict (id) do nothing;

create or replace function public.prime_media_touch_public_site_navigation()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  new.updated_at := pg_catalog.now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists prime_media_touch_public_site_navigation on public.prime_public_site_navigation;
create trigger prime_media_touch_public_site_navigation
before update on public.prime_public_site_navigation
for each row execute function public.prime_media_touch_public_site_navigation();
revoke all on function public.prime_media_touch_public_site_navigation() from public, anon, authenticated;

do $$
begin
  alter publication supabase_realtime add table public.prime_public_site_navigation;
exception when duplicate_object then
  null;
end;
$$;
