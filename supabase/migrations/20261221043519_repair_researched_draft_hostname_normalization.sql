-- RECONSTRUCTED SOURCE ONLY. The live project records this version, but this exact SQL body was not present in the supplied archive.
-- Recover and compare the original production migration before any replay or release.
create or replace function private.pm_repair_researched_draft_hostname_normalization(p_queue_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  q public.newsroom_ingestion_queue%rowtype;
  w public.newsroom_editorial_work%rowtype;
  normalized_url text;
begin
  if auth.role() IS DISTINCT FROM 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  select * into q from public.newsroom_ingestion_queue where id = p_queue_id for update;
  if not found or not private.pm_auto_research_gate(q.id, q.research_evidence) then
    return false;
  end if;
  select * into w from public.newsroom_editorial_work where queue_id = q.id;
  if not found or not private.pm_auto_research_draft_valid(w.headline, w.body, q.research_evidence) then
    return false;
  end if;

  normalized_url := regexp_replace(q.original_url, '^https?://', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  normalized_url := regexp_replace(normalized_url, '^www[.]', '', 'i');
  if normalized_url = '' then return false; end if;

  update public.newsroom_ingestion_queue
  set original_url = 'https://' || normalized_url, updated_at = now()
  where id = q.id;
  return true;
end;
$$;
revoke all on function private.pm_repair_researched_draft_hostname_normalization(uuid) from public, anon, authenticated;
grant execute on function private.pm_repair_researched_draft_hostname_normalization(uuid) to service_role;
