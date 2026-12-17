-- Prime Media: make the featured-image publication requirement an explicit policy.
-- Existing installations retain the current fail-closed behaviour (TRUE) until an
-- administrator deliberately changes the setting. Image editing/licence metadata
-- are not publication blockers; only the configured featured-image requirement is.
begin;

do $preflight$
begin
  if to_regclass('public.newsroom_automation_settings') is null then
    raise exception 'Required table public.newsroom_automation_settings is missing.';
  end if;
  if to_regclass('public.articles') is null then
    raise exception 'Required table public.articles is missing.';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'articles'
      and column_name = 'hero_image'
  ) then
    raise exception 'Required public.articles.hero_image column is missing.';
  end if;
end
$preflight$;

alter table public.newsroom_automation_settings
  add column if not exists require_featured_image boolean not null default true;

create or replace function public.newsroom_require_featured_image_before_publish()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_required boolean := true;
begin
  select coalesce(require_featured_image, true)
    into v_required
  from public.newsroom_automation_settings
  where id = 1;

  -- Missing settings row remains fail-closed. A configured FALSE explicitly
  -- permits publication without a featured image.
  if coalesce(v_required, true)
     and new.status = 'published'
     and (new.hero_image is null or length(btrim(new.hero_image)) = 0) then
    raise exception 'A featured image is required by the current publication policy.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

revoke all on function public.newsroom_require_featured_image_before_publish()
  from public, anon, authenticated;

comment on column public.newsroom_automation_settings.require_featured_image is
  'When true, publication requires articles.hero_image. Defaults true to preserve existing policy; admin-controlled configuration may explicitly set false.';

commit;
