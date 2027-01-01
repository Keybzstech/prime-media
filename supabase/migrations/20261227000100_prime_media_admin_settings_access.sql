-- RELEASE SOURCE ONLY: reconcile against the live migration history before applying.
-- This migration is intentionally not executed by the repair workflow.
create table if not exists public.newsroom_breaking_animation_settings (
  id smallint primary key constraint newsroom_breaking_animation_settings_singleton_check check (id = 1),
  animation_enabled boolean not null default true,
  animation_style text not null default 'pulse' check (animation_style in ('pulse', 'flash', 'glow', 'none')),
  animation_speed integer not null default 5 check (animation_speed between 1 and 10),
  ticker_enabled boolean not null default true,
  sparks_enabled boolean not null default true,
  sound_enabled boolean not null default false,
  updated_at timestamptz not null default pg_catalog.now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.newsroom_breaking_animation_settings enable row level security;

revoke all on table public.newsroom_breaking_animation_settings from public, anon, authenticated;
grant select (id, animation_enabled, animation_style, animation_speed, ticker_enabled, sparks_enabled, sound_enabled) on table public.newsroom_breaking_animation_settings to anon, authenticated;
grant update (animation_enabled, animation_style, animation_speed, ticker_enabled, sparks_enabled, sound_enabled) on table public.newsroom_breaking_animation_settings to authenticated;

drop policy if exists newsroom_breaking_animation_settings_public_read on public.newsroom_breaking_animation_settings;
create policy newsroom_breaking_animation_settings_public_read
  on public.newsroom_breaking_animation_settings for select to anon, authenticated using (true);

drop policy if exists newsroom_breaking_animation_settings_admin_update on public.newsroom_breaking_animation_settings;
create policy newsroom_breaking_animation_settings_admin_update
  on public.newsroom_breaking_animation_settings for update to authenticated
  using (coalesce(public.prime_newsroom_is_admin(), false))
  with check (coalesce(public.prime_newsroom_is_admin(), false));

insert into public.newsroom_breaking_animation_settings
  (id, animation_enabled, animation_style, animation_speed, ticker_enabled, sparks_enabled, sound_enabled)
values (1, true, 'pulse', 5, true, true, false)
on conflict (id) do nothing;

create or replace function public.prime_media_touch_breaking_animation_settings()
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

drop trigger if exists prime_media_touch_breaking_animation_settings on public.newsroom_breaking_animation_settings;
create trigger prime_media_touch_breaking_animation_settings
before update on public.newsroom_breaking_animation_settings
for each row execute function public.prime_media_touch_breaking_animation_settings();

revoke all on function public.prime_media_touch_breaking_animation_settings() from public, anon, authenticated;
