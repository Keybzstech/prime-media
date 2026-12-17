-- Prime Media: every newly published article must carry a featured image.
-- Fail closed at database level so manual, scheduled and automatic routes agree.
begin;

do $preflight$
begin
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

create or replace function public.newsroom_require_featured_image_before_publish()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.status = 'published'
     and (new.hero_image is null or length(btrim(new.hero_image)) = 0) then
    raise exception 'A featured image is required before an article can be published.'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

revoke all on function public.newsroom_require_featured_image_before_publish()
  from public, anon, authenticated;

drop trigger if exists newsroom_require_featured_image_before_publish on public.articles;
create trigger newsroom_require_featured_image_before_publish
before insert or update of status, hero_image
on public.articles
for each row
execute function public.newsroom_require_featured_image_before_publish();

comment on function public.newsroom_require_featured_image_before_publish() is
  'Prevents publication of any article without a non-empty featured image URL, regardless of publication route.';

commit;
