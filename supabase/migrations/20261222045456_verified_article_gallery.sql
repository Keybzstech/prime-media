-- RELEASE SOURCE ONLY. This gallery schema is not applied by the repair workflow.
-- Verify newsroom_verified_media columns and the exact production migration history before deployment.
alter table public.articles
  add column if not exists gallery jsonb not null default '[]'::jsonb;

create or replace function private.pm_gallery_snapshot(mid uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', m.id,
    'object_path', m.object_path,
    'alt_text', m.alt_text,
    'caption', m.caption,
    'credit', m.credit,
    'licence', m.licence,
    'licence_url', m.licence_url,
    'source_page', m.source_page
  )
  from public.newsroom_verified_media m
  where m.id = mid
    and m.rights_status='verified'
    and m.rights_expires_at>now()
    and m.width between 800 and 1920
    and m.height between 400 and 1920
    and exists (
      select 1 from storage.objects o
      join storage.buckets b on b.id = o.bucket_id
      where o.bucket_id = 'news-images'
        and o.name = m.object_path
        and b.public is true
    );
$$;

create or replace function private.pm_validate_article_gallery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb;
  mid uuid;
  seen uuid[] := array[]::uuid[];
  snapshot jsonb;
begin
  if OLD.status='published' AND NEW.gallery IS DISTINCT FROM OLD.gallery then
    raise exception 'A published article gallery cannot be changed through this route';
  end if;
  if jsonb_typeof(coalesce(NEW.gallery, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(NEW.gallery, '[]'::jsonb)) > 3 then
    raise exception 'An article may contain at most three additional gallery photographs';
  end if;
  if jsonb_array_length(coalesce(NEW.gallery, '[]'::jsonb)) > 0 and NEW.hero_image_media_id is null then
    raise exception 'Select a verified hero photograph before adding gallery photographs';
  end if;

  for item in select value from jsonb_array_elements(coalesce(NEW.gallery, '[]'::jsonb)) loop
    mid := nullif(item->>'id','')::uuid;
    if mid is null or mid = any(seen) or mid = NEW.hero_image_media_id then
      raise exception 'Gallery photographs must be distinct and cannot repeat the hero';
    end if;
    seen := array_append(seen, mid);
    snapshot := private.pm_gallery_snapshot(mid);
    if snapshot IS NULL OR private.pm_gallery_snapshot(mid) IS DISTINCT FROM item then
      raise exception 'Gallery item does not match current verified media rights and storage metadata';
    end if;
    if private.pm_gallery_snapshot(mid)=item then
      continue;
    end if;
  end loop;
  return NEW;
end;
$$;

drop trigger if exists pm_validate_article_gallery on public.articles;
create trigger pm_validate_article_gallery
before insert or update of gallery on public.articles
for each row execute function private.pm_validate_article_gallery();

create or replace function public.prime_media_public_article_gallery(p_article_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(private.pm_gallery_snapshot((item->>'id')::uuid)), '[]'::jsonb)
  from (select * from public.articles where id = p_article_id) p_article
  cross join lateral jsonb_array_elements(coalesce(p_article.gallery, '[]'::jsonb)) item
  where p_article.id = p_article_id
    and status='published' AND is_public IS TRUE AND published_at<=now()
    and private.pm_gallery_snapshot((item->>'id')::uuid)=item;
$$;

revoke all on function private.pm_gallery_snapshot(uuid) from public, anon, authenticated;
revoke all on function private.pm_validate_article_gallery() from public, anon, authenticated;
revoke all on function public.prime_media_public_article_gallery(uuid) from public, anon, authenticated;
grant execute on function public.prime_media_public_article_gallery(uuid) to anon, authenticated;
