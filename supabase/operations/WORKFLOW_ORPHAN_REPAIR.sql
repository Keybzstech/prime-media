-- The Prime Media — repair orphaned editorial-workflow rows WITHOUT losing history.
-- article_editorial_workflow.article_id is TEXT while articles.id is a uuid, so the
-- database cannot enforce a foreign key; deleted articles leave orphans behind.
--
-- Run STEP 1 alone first. Only if it lists the rows you expect, run STEP 2.

-- STEP 1 — read-only: list the orphans.
select w.*
from public.article_editorial_workflow w
left join public.articles a on a.id::text = w.article_id
where a.id is null;

-- STEP 2 — archive the orphans, then remove them from the live table.
-- Everything happens in one transaction and aborts if more than 10 rows match,
-- which would suggest the join is wrong rather than a handful of deleted articles.
begin;

create table if not exists public.article_editorial_workflow_orphan_archive (
  like public.article_editorial_workflow including defaults,
  archived_at timestamptz not null default now(),
  archive_reason text
);
alter table public.article_editorial_workflow_orphan_archive enable row level security;
revoke all on public.article_editorial_workflow_orphan_archive from anon, authenticated;

do $$
declare v_count integer;
begin
  select count(*) into v_count
  from public.article_editorial_workflow w
  where not exists (select 1 from public.articles a where a.id::text = w.article_id);
  if v_count > 10 then
    raise exception 'Refusing to archive % rows; inspect STEP 1 before continuing.', v_count;
  end if;
end $$;

insert into public.article_editorial_workflow_orphan_archive
select w.*, now(), 'orphan: article no longer exists in public.articles'
from public.article_editorial_workflow w
where not exists (select 1 from public.articles a where a.id::text = w.article_id);

delete from public.article_editorial_workflow w
where not exists (select 1 from public.articles a where a.id::text = w.article_id);

commit;

-- STEP 3 (optional, prevents new orphans): archive a workflow row automatically
-- when its article is deleted. This adds a trigger to public.articles, so review
-- it before enabling.
--
-- create or replace function public.archive_workflow_on_article_delete()
-- returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
-- begin
--   insert into public.article_editorial_workflow_orphan_archive
--     select w.*, now(), 'article deleted'
--     from public.article_editorial_workflow w where w.article_id = old.id::text;
--   delete from public.article_editorial_workflow where article_id = old.id::text;
--   return old;
-- end $$;
-- drop trigger if exists articles_archive_workflow_on_delete on public.articles;
-- create trigger articles_archive_workflow_on_delete
--   before delete on public.articles
--   for each row execute function public.archive_workflow_on_article_delete();
