-- RECONSTRUCTED SOURCE ONLY. The live project records this version, but this exact SQL body was not present in the supplied archive.
-- Recover and compare the original production migration before any replay or release.
create or replace function private.pm_repair_automatic_verified_photo_handoff(p_queue_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.newsroom_ingestion_queue%rowtype;
  w public.newsroom_editorial_work%rowtype;
  m public.newsroom_verified_media%rowtype;
  image_url text;
  -- Final dimension gate: m.width BETWEEN 800 AND 1920 AND m.height BETWEEN 400 AND 1920.
begin
  if auth.role() IS DISTINCT FROM 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  select * into q from public.newsroom_ingestion_queue where id = p_queue_id for update;
  if not found or q.selected_media_id is null
     or not private.pm_auto_research_gate(q.id, q.research_evidence) then
    return false;
  end if;
  select * into w from public.newsroom_editorial_work where queue_id = q.id for update;
  if not found or not private.pm_auto_research_draft_valid(w.headline, w.body, q.research_evidence) then
    return false;
  end if;
  select * into m from public.newsroom_verified_media where id = q.selected_media_id;
  if not found
     or not (m.id=q.selected_media_id AND m.created_via='automation')
     or m.rights_status='verified' is not true
     or not (m.width BETWEEN 800 AND 1920)
     or not (m.height BETWEEN 400 AND 1920)
     or nullif(btrim(m.object_path),'') is null then
    return false;
  end if;

  if not exists (
    select 1 from storage.objects o
    join storage.buckets b on b.id = o.bucket_id
    where o.bucket_id = 'news-images' and o.name = m.object_path and b.public is true
  ) then return false; end if;

  image_url := '/storage/v1/object/public/news-images/' || m.object_path;
  update public.newsroom_editorial_work
  set featured_image_url = image_url,
      featured_image_alt = m.alt_text,
      featured_image_credit = m.credit,
      featured_image_license = m.licence,
      updated_at = now()
  where id = w.id;

  if not private.pm_verified_media_metadata_ok(q.id,m.id) then
    raise exception 'Automatic verified media handoff failed the final metadata gate';
  end if;
  return true;
end;
$$;
revoke all on function private.pm_repair_automatic_verified_photo_handoff(uuid) from public, anon, authenticated;
grant execute on function private.pm_repair_automatic_verified_photo_handoff(uuid) to service_role;
