-- Prime Media Stage 15: append-only article-level editorial production audit.
-- Additive migration. This does not grant publication authority or alter article state.
begin;

create table if not exists public.newsroom_editorial_audit_events (
  id uuid primary key default gen_random_uuid(),
  article_id text check (article_id is null or length(btrim(article_id)) between 1 and 160),
  queue_id text check (queue_id is null or length(btrim(queue_id)) between 1 and 160),
  constraint newsroom_editorial_audit_subject_check check (article_id is not null or queue_id is not null),
  event_type text not null check (event_type in (
    'production_assessment_completed',
    'senior_editor_review_completed',
    'ai_draft_saved_pending_review',
    'editorial_submitted',
    'editorial_approved',
    'editorial_changes_requested',
    'editorial_cancelled',
    'article_scheduled',
    'article_published',
    'article_unpublished'
  )),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  content_fingerprint text check (content_fingerprint is null or length(content_fingerprint) <= 64),
  actor_id uuid references auth.users(id) on delete restrict,
  actor_kind text not null default 'user' check (actor_kind in ('user','system')),
  occurred_at timestamptz not null default now()
);

create index if not exists newsroom_editorial_audit_article_time_idx
  on public.newsroom_editorial_audit_events(article_id, occurred_at desc);
create index if not exists newsroom_editorial_audit_queue_time_idx
  on public.newsroom_editorial_audit_events(queue_id, occurred_at desc);
create index if not exists newsroom_editorial_audit_actor_time_idx
  on public.newsroom_editorial_audit_events(actor_id, occurred_at desc);

alter table public.newsroom_editorial_audit_events enable row level security;
revoke all on public.newsroom_editorial_audit_events from anon, authenticated;
grant select on public.newsroom_editorial_audit_events to authenticated;

drop policy if exists newsroom_editorial_audit_staff_select
  on public.newsroom_editorial_audit_events;
create policy newsroom_editorial_audit_staff_select
on public.newsroom_editorial_audit_events
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = (select auth.uid())
    and p.role in ('admin','subadmin')
));

create or replace function public.newsroom_record_editorial_audit_event(
  p_article_id text default null,
  p_queue_id text default null,
  p_event_type text default null,
  p_details jsonb default '{}'::jsonb,
  p_content_fingerprint text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_id uuid;
begin
  if v_actor is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.profiles p
    where p.id = v_actor and p.role in ('admin','subadmin')
  ) then
    raise exception 'Admin or Subadmin role required' using errcode = '42501';
  end if;

  if (p_article_id is null or length(btrim(p_article_id)) not between 1 and 160)
     and (p_queue_id is null or length(btrim(p_queue_id)) not between 1 and 160) then
    raise exception 'A valid article or queue identifier is required' using errcode = '22023';
  end if;

  if p_event_type is null or p_event_type not in (
    'production_assessment_completed', 'senior_editor_review_completed',
    'ai_draft_saved_pending_review', 'editorial_submitted', 'editorial_approved',
    'editorial_changes_requested', 'editorial_cancelled', 'article_scheduled',
    'article_published', 'article_unpublished'
  ) then
    raise exception 'Unsupported editorial audit event' using errcode = '22023';
  end if;

  if p_details is null or jsonb_typeof(p_details) <> 'object'
     or pg_catalog.octet_length(p_details::text) > 4096 then
    raise exception 'Audit details must be a JSON object no larger than 4 KB' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_object_keys(p_details) as keys(key_name)
    where lower(keys.key_name) ~ '(token|secret|password|api.?key|authorization|body|content|source.?text)'
  ) then
    raise exception 'Audit details cannot contain credentials or article/source content' using errcode = '22023';
  end if;

  if p_content_fingerprint is not null and length(p_content_fingerprint) > 64 then
    raise exception 'Invalid content fingerprint' using errcode = '22023';
  end if;

  insert into public.newsroom_editorial_audit_events(
    article_id, queue_id, event_type, details, content_fingerprint, actor_id, actor_kind
  ) values (
    nullif(btrim(p_article_id), ''), nullif(btrim(p_queue_id), ''), p_event_type, p_details, p_content_fingerprint, v_actor, 'user'
  ) returning id into v_id;

  return v_id;
end;
$function$;

revoke all on function public.newsroom_record_editorial_audit_event(text,text,text,jsonb,text) from public, anon;
grant execute on function public.newsroom_record_editorial_audit_event(text,text,text,jsonb,text) to authenticated;

comment on table public.newsroom_editorial_audit_events is
  'Append-only article-level editorial production and workflow event history. Events do not authorize publication.';
comment on function public.newsroom_record_editorial_audit_event(text,text,text,jsonb,text) is
  'Records a bounded audit event for authenticated Admin/Subadmin users; does not mutate article or publication state.';



-- Capture direct article publication transitions as well, including server-side
-- scheduled/automatic publication where auth.uid() may be null.
create or replace function public.capture_newsroom_article_publication_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_old_status text;
  v_new_status text;
  v_article_id text;
  v_event_type text;
  v_actor uuid := auth.uid();
begin
  v_old_status := to_jsonb(old)->>'status';
  v_new_status := to_jsonb(new)->>'status';
  v_article_id := to_jsonb(new)->>'id';

  if v_article_id is null or v_old_status is not distinct from v_new_status then
    return new;
  end if;

  if v_new_status = 'published' and v_old_status is distinct from 'published' then
    v_event_type := 'article_published';
  elsif v_old_status = 'published' and v_new_status = 'draft' then
    v_event_type := 'article_unpublished';
  else
    return new;
  end if;

  insert into public.newsroom_editorial_audit_events(
    article_id, queue_id, event_type, details, actor_id, actor_kind
  ) values (
    v_article_id, null, v_event_type,
    jsonb_build_object('old_status', v_old_status, 'new_status', v_new_status, 'capture', 'articles_status_trigger'),
    v_actor, case when v_actor is null then 'system' else 'user' end
  );
  return new;
end;
$function$;

-- The trigger is safe when the article table uses its existing status column;
-- JSON extraction avoids hard-coding the article ID's underlying SQL type.
drop trigger if exists newsroom_article_publication_audit on public.articles;
create trigger newsroom_article_publication_audit
after update on public.articles
for each row execute function public.capture_newsroom_article_publication_audit();

revoke all on function public.capture_newsroom_article_publication_audit() from public, anon, authenticated;

notify pgrst, 'reload schema';
commit;
