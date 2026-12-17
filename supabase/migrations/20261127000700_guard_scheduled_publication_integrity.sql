-- The Prime Media: fail-closed scheduled publication integrity guard.
-- The existing pg_cron job may continue to call this function, but only rows
-- with a live, reviewed approval fingerprint matching the current article can publish.
-- Historical published/orphaned rows are deliberately not modified here.
begin;

do $$
begin
  if to_regclass('public.article_editorial_workflow') is null then
    raise exception 'Required table public.article_editorial_workflow is missing.';
  end if;
  if to_regclass('public.articles') is null then
    raise exception 'Required table public.articles is missing.';
  end if;
  if to_regprocedure('public.newsroom_article_content_hash(public.articles)') is null then
    raise exception 'Required function public.newsroom_article_content_hash(public.articles) is missing.';
  end if;
end
$$;

create or replace function public.newsroom_publish_due_editorial()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer := 0;
begin
  with due as (
    select w.article_id
    from public.article_editorial_workflow as w
    join public.articles as a
      on a.id::text = w.article_id
    where w.status = 'scheduled'
      and w.scheduled_at is not null
      and w.scheduled_at <= now()
      and w.reviewed_by is not null
      and w.reviewed_at is not null
      and w.approved_content_hash is not null
      and a.status = 'draft'
      and w.approved_content_hash = public.newsroom_article_content_hash(a)
    for update of w, a skip locked
  ), published as (
    update public.articles as a
       set status = 'published',
           published_at = now()
      from due as d
     where a.id::text = d.article_id
       and a.status = 'draft'
    returning a.id::text as article_id
  )
  update public.article_editorial_workflow as w
     set status = 'published',
         scheduled_at = null,
         updated_at = now()
    from published as p
   where w.article_id = p.article_id
     and w.status = 'scheduled';

  get diagnostics v_count = row_count;
  return v_count;
end;
$function$;

revoke all on function public.newsroom_publish_due_editorial() from public, anon, authenticated;
grant execute on function public.newsroom_publish_due_editorial() to postgres, service_role;

comment on function public.newsroom_publish_due_editorial() is
  'Publishes only due articles with reviewed_by/reviewed_at and a non-null approval hash matching the current article content. Invalid and orphaned workflow rows remain untouched.';

commit;
