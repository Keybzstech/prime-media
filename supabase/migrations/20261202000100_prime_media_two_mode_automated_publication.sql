-- Prime Media: two-mode newsroom contract, atomic AI draft handoff,
-- and separate system-authorisation records for fully automated publication.
-- Human approval remains unchanged. Apply only after reviewing the live conversion
-- RPC contract and testing in a Supabase staging/branch database.

begin;

do $preflight$
begin
  if to_regclass('public.newsroom_automation_settings') is null
     or to_regclass('public.newsroom_ingestion_queue') is null
     or to_regclass('public.newsroom_news_sources') is null
     or to_regclass('public.newsroom_editorial_work') is null
     or to_regclass('public.article_editorial_workflow') is null
     or to_regclass('public.articles') is null then
    raise exception 'Prime Media preflight failed: one or more required newsroom tables are missing.';
  end if;
  if to_regprocedure('public.newsroom_article_content_hash(public.articles)') is null then
    raise exception 'Prime Media preflight failed: newsroom_article_content_hash(public.articles) is missing.';
  end if;
end
$preflight$;

-- 1. The product has exactly two modes. Legacy hybrid rows become Human Approval.
update public.newsroom_automation_settings
set publishing_mode = case
      when publishing_mode = 'automatic' then 'automatic'
      else 'manual'
    end,
    approval_mode = case
      when publishing_mode = 'automatic' then 'automatic'
      else 'manual'
    end,
    updated_at = now()
where id = 1;

alter table public.newsroom_automation_settings
  drop constraint if exists newsroom_automation_settings_publishing_mode_check;

alter table public.newsroom_automation_settings
  add constraint newsroom_automation_settings_publishing_mode_check
  check (publishing_mode in ('automatic','manual'));

create or replace function public.newsroom_sync_publishing_mode()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.publishing_mode not in ('automatic','manual') then
    raise exception 'Publishing mode must be automatic or manual.';
  end if;
  new.approval_mode := new.publishing_mode;
  new.updated_at := now();
  return new;
end;
$function$;

revoke all on function public.newsroom_sync_publishing_mode() from public, anon, authenticated;

drop trigger if exists newsroom_sync_publishing_mode on public.newsroom_automation_settings;
create trigger newsroom_sync_publishing_mode
before insert or update of publishing_mode, approval_mode
on public.newsroom_automation_settings
for each row execute function public.newsroom_sync_publishing_mode();

-- 2. Scheduled AI preparation is available in either mode. The selected mode
-- controls the approval route, not whether AI can prepare a private draft.
create or replace function public.newsroom_claim_scheduled_editorial_run()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_enabled boolean;
  v_mode text;
  v_interval integer;
  v_last_run timestamptz;
  v_lease_until timestamptz;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required for scheduled editorial preparation'
      using errcode = '42501';
  end if;

  select editorial_auto_enabled, publishing_mode,
         editorial_interval_minutes, last_editorial_run_at, editorial_lease_until
    into v_enabled, v_mode, v_interval, v_last_run, v_lease_until
  from public.newsroom_automation_settings
  where id = 1
  for update;

  if not found
     or not coalesce(v_enabled, false)
     or coalesce(v_mode, 'manual') not in ('automatic','manual') then
    return false;
  end if;

  if v_lease_until is not null and v_lease_until > now() then
    return false;
  end if;

  v_interval := greatest(15, least(1440, coalesce(v_interval, 60)));
  if v_last_run is not null
     and v_last_run > now() - make_interval(mins => v_interval) then
    return false;
  end if;

  update public.newsroom_automation_settings
  set editorial_lease_until = now() + interval '10 minutes',
      updated_at = now()
  where id = 1;

  return true;
end;
$function$;

revoke all on function public.newsroom_claim_scheduled_editorial_run() from public, anon, authenticated;
grant execute on function public.newsroom_claim_scheduled_editorial_run() to service_role;

-- 3. Atomic handoff: save AI article draft to the private queue AND create its
-- editable newsroom_editorial_work record in one transaction. All checks remain
-- false and status remains 'editing'; AI output is never treated as verified.
create or replace function public.newsroom_save_ai_editorial_draft(
  p_queue_id uuid,
  p_headline text,
  p_body text,
  p_summary text,
  p_category text,
  p_seo_title text,
  p_seo_description text,
  p_slug text,
  p_verification_notes text,
  p_source_citations jsonb,
  p_draft_text text,
  p_review_notes text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_queue public.newsroom_ingestion_queue%rowtype;
  v_source public.newsroom_news_sources%rowtype;
  v_work_id uuid;
  v_headline text := left(coalesce(nullif(btrim(p_headline), ''), 'Untitled newsroom draft'), 300);
  v_body text := coalesce(p_body, '');
  v_summary text := left(coalesce(p_summary, ''), 2000);
  v_seo_title text := left(coalesce(nullif(btrim(p_seo_title), ''), v_headline), 100);
  v_seo_description text := left(coalesce(nullif(btrim(p_seo_description), ''), v_summary), 200);
  v_slug text := left(coalesce(nullif(btrim(p_slug), ''), 'story-' || left(replace(p_queue_id::text, '-', ''), 12)), 180);
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required to save automated editorial drafts'
      using errcode = '42501';
  end if;

  if p_queue_id is null or length(btrim(coalesce(p_draft_text,''))) < 250 then
    raise exception 'A queue ID and a substantive draft are required.';
  end if;
  if jsonb_typeof(coalesce(p_source_citations, '[]'::jsonb)) <> 'array' then
    raise exception 'Source citations must be a JSON array.';
  end if;

  select * into v_queue
  from public.newsroom_ingestion_queue
  where id = p_queue_id
  for update;

  if not found then raise exception 'Incoming newsroom item was not found.'; end if;
  if v_queue.review_status <> 'pending' or v_queue.rewritten_draft is not null then
    raise exception 'Queue item is no longer eligible for a new draft.';
  end if;
  if v_queue.source_id is null then raise exception 'The queue item has no approved source.'; end if;

  select * into v_source
  from public.newsroom_news_sources
  where id = v_queue.source_id
  for share;

  if not found or v_source.enabled is distinct from true
     or v_source.usage_permission is distinct from 'approved' then
    raise exception 'The source is not currently enabled and approved for editorial processing.';
  end if;
  if v_queue.full_text_permission is distinct from 'approved'
     or length(btrim(coalesce(v_queue.source_full_text, ''))) < 600 then
    raise exception 'Explicit full-text permission and at least 600 characters of source text are required.';
  end if;

  if exists (
    select 1 from public.newsroom_editorial_work
    where queue_id = p_queue_id
  ) then
    raise exception 'An editorial work record already exists for this queue item.';
  end if;

  insert into public.newsroom_editorial_work (
    queue_id, headline, body, summary, category, seo_title, seo_description, slug,
    verification_notes, source_citations,
    facts_checked, rights_checked, attribution_checked, image_checked,
    editorial_status, revision
  ) values (
    p_queue_id, v_headline, v_body, v_summary,
    coalesce(nullif(btrim(p_category), ''), 'World'),
    v_seo_title, v_seo_description, v_slug,
    left(coalesce(nullif(btrim(p_verification_notes), ''), 'AI-generated draft. Independent verification is outstanding.'), 10000),
    coalesce(p_source_citations, '[]'::jsonb),
    false, false, false, false,
    'editing', 1
  )
  returning id into v_work_id;

  update public.newsroom_ingestion_queue
  set rewritten_draft = p_draft_text,
      review_notes = p_review_notes,
      updated_at = now()
  where id = p_queue_id
    and review_status = 'pending'
    and rewritten_draft is null;

  if not found then
    raise exception 'Queue item changed while the draft was being saved; transaction rolled back.';
  end if;

  return jsonb_build_object(
    'ok', true,
    'queue_id', p_queue_id,
    'editorial_work_id', v_work_id,
    'editorial_status', 'editing',
    'verified', false,
    'message', 'Private AI draft and editable editorial work record saved atomically. Verification and approval remain outstanding.'
  );
end;
$function$;

revoke all on function public.newsroom_save_ai_editorial_draft(uuid,text,text,text,text,text,text,text,text,jsonb,text,text)
  from public, anon, authenticated;
grant execute on function public.newsroom_save_ai_editorial_draft(uuid,text,text,text,text,text,text,text,text,jsonb,text,text)
  to service_role;

-- 4. Separate system authorisation ledger. It never fabricates reviewed_by or
-- reviewed_at. Browser roles cannot write to this table.
create table if not exists public.newsroom_system_publication_approvals (
  id uuid primary key default gen_random_uuid(),
  article_id text not null,
  source_queue_id uuid not null,
  content_hash text not null,
  policy_version text not null,
  evidence jsonb not null,
  authorised_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoke_reason text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  constraint newsroom_system_approval_evidence_object
    check (jsonb_typeof(evidence) = 'object'),
  constraint newsroom_system_approval_policy_version
    check (length(btrim(policy_version)) between 1 and 100)
);

create unique index if not exists newsroom_system_approval_active_article_hash_uq
  on public.newsroom_system_publication_approvals(article_id, content_hash)
  where revoked_at is null;

create index if not exists newsroom_system_approval_due_idx
  on public.newsroom_system_publication_approvals(article_id, authorised_at desc)
  where revoked_at is null;

alter table public.newsroom_system_publication_approvals enable row level security;
revoke all on public.newsroom_system_publication_approvals from public, anon, authenticated;
grant select on public.newsroom_system_publication_approvals to service_role;

-- 5. System authorisation is allowed only after a trusted verifier has moved
-- editorial work to ready_for_publication and persisted every required check.
-- The evidence payload must identify the verifier, method, at least two source
-- URLs, and the number of independent sources. This RPC is server-role only.
create or replace function public.newsroom_authorize_automated_publication(
  p_article_id text,
  p_queue_id uuid,
  p_policy_version text,
  p_evidence jsonb,
  p_schedule_at timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_settings public.newsroom_automation_settings%rowtype;
  v_queue public.newsroom_ingestion_queue%rowtype;
  v_source public.newsroom_news_sources%rowtype;
  v_work public.newsroom_editorial_work%rowtype;
  v_article public.articles%rowtype;
  v_workflow public.article_editorial_workflow%rowtype;
  v_hash text;
  v_approval_id uuid;
  v_source_count integer;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required for system publication authorisation'
      using errcode = '42501';
  end if;
  if p_article_id is null or btrim(p_article_id) = '' or p_queue_id is null then
    raise exception 'Article ID and source queue ID are required.';
  end if;
  if p_schedule_at is null or p_schedule_at < now() - interval '5 minutes' then
    raise exception 'Publication schedule must be current or in the future.';
  end if;
  if jsonb_typeof(p_evidence) is distinct from 'object'
     or nullif(btrim(p_evidence->>'verifier'), '') is null
     or nullif(btrim(p_evidence->>'method'), '') is null
     or jsonb_typeof(p_evidence->'source_urls') is distinct from 'array' then
    raise exception 'Structured verification evidence is incomplete.';
  end if;
  select count(distinct u.value)::integer into v_source_count
  from jsonb_array_elements_text(p_evidence->'source_urls') u(value);
  if v_source_count < 2
     or coalesce((p_evidence->>'independent_source_count')::integer, 0) < 2
     or p_evidence->>'facts_checked' is distinct from 'true'
     or p_evidence->>'rights_checked' is distinct from 'true'
     or p_evidence->>'attribution_checked' is distinct from 'true'
     or p_evidence->>'image_checked' is distinct from 'true' then
    raise exception 'At least two independent evidence sources are required.';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_evidence->'source_urls') u(value)
    where u.value !~ '^https://[^[:space:]]+$'
  ) then
    raise exception 'Every evidence source URL must use HTTPS.';
  end if;

  select * into v_settings
  from public.newsroom_automation_settings
  where id = 1
  for share;
  if not found or v_settings.publishing_mode <> 'automatic'
     or v_settings.approval_mode <> 'automatic'
     or v_settings.automation_enabled is distinct from true
     or v_settings.editorial_auto_enabled is distinct from true then
    raise exception 'Fully Automated publishing is not enabled consistently.';
  end if;

  select * into v_queue
  from public.newsroom_ingestion_queue
  where id = p_queue_id
  for update;
  if not found or v_queue.source_id is null
     or v_queue.full_text_permission is distinct from 'approved' then
    raise exception 'Source queue item or explicit full-text permission is missing.';
  end if;

  select * into v_source
  from public.newsroom_news_sources
  where id = v_queue.source_id
  for share;
  if not found or v_source.enabled is distinct from true
     or v_source.usage_permission is distinct from 'approved' then
    raise exception 'Source usage permission is no longer approved.';
  end if;

  select * into v_work
  from public.newsroom_editorial_work
  where queue_id = p_queue_id
  for update;
  if not found or v_work.editorial_status <> 'ready_for_publication'
     or v_work.revision < 2
     or not v_work.facts_checked
     or not v_work.rights_checked
     or not v_work.attribution_checked
     or not v_work.image_checked
     or length(btrim(v_work.headline)) < 12
     or length(btrim(v_work.body)) < 250
     or length(btrim(v_work.seo_title)) < 12
     or length(btrim(v_work.seo_description)) < 60
     or length(btrim(v_work.verification_notes)) < 20
     or jsonb_typeof(v_work.source_citations) is distinct from 'array'
     or jsonb_array_length(v_work.source_citations) < 2
     or (v_work.featured_image_url is not null and (
       nullif(btrim(v_work.featured_image_credit), '') is null
       or nullif(btrim(v_work.featured_image_license), '') is null
     )) then
    raise exception 'Editorial work has not passed every publication readiness requirement.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements_text(p_evidence->'source_urls') ev(url)
    where not exists (
      select 1
      from jsonb_array_elements(v_work.source_citations) citation(value)
      where citation.value->>'url' = ev.url
    )
  ) then
    raise exception 'Verification evidence URLs must be present in the editorial work source citations.';
  end if;

  select * into v_article
  from public.articles
  where id::text = p_article_id
  for update;
  if not found or v_article.status <> 'draft' then
    raise exception 'The converted website article must exist and remain an unpublished draft.';
  end if;

  select * into v_workflow
  from public.article_editorial_workflow
  where article_id = p_article_id
  for update;
  if found then
    if v_workflow.status not in ('draft','scheduled')
       or v_workflow.reviewed_by is not null
       or v_workflow.reviewed_at is not null then
      raise exception 'This article is already in a human editorial workflow; automated authorisation will not overwrite it.';
    end if;
  end if;

  v_hash := public.newsroom_article_content_hash(v_article);

  update public.newsroom_system_publication_approvals
  set revoked_at = now(),
      revoke_reason = 'Superseded by a new automated authorisation for current content.'
  where article_id = p_article_id
    and revoked_at is null
    and content_hash <> v_hash;

  select id into v_approval_id
  from public.newsroom_system_publication_approvals
  where article_id = p_article_id
    and content_hash = v_hash
    and revoked_at is null
  limit 1;

  if v_approval_id is null then
    insert into public.newsroom_system_publication_approvals (
      article_id, source_queue_id, content_hash, policy_version, evidence
    ) values (
      p_article_id, p_queue_id, v_hash, p_policy_version, p_evidence
    )
    returning id into v_approval_id;
  end if;

  insert into public.article_editorial_workflow (
    article_id, status, scheduled_at, approved_content_hash,
    reviewed_by, reviewed_at, review_note, updated_at
  ) values (
    p_article_id, 'scheduled', p_schedule_at, v_hash,
    null, null, 'System-authorised under policy ' || p_policy_version, now()
  )
  on conflict (article_id) do update
    set status = 'scheduled',
        scheduled_at = excluded.scheduled_at,
        approved_content_hash = excluded.approved_content_hash,
        reviewed_by = null,
        reviewed_at = null,
        review_note = excluded.review_note,
        updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'article_id', p_article_id,
    'approval_id', v_approval_id,
    'content_hash', v_hash,
    'scheduled_at', p_schedule_at,
    'authorization', 'system',
    'message', 'System authorization recorded. Publication remains subject to the due-time scheduler and current content fingerprint.'
  );
end;
$function$;

revoke all on function public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz)
  from public, anon, authenticated;
grant execute on function public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamptz)
  to service_role;

-- 6. Revoke automated authorization immediately when any hashed article content changes.
create or replace function public.newsroom_revoke_system_approval_on_article_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if public.newsroom_article_content_hash(old)
     is distinct from public.newsroom_article_content_hash(new) then
    update public.newsroom_system_publication_approvals
    set revoked_at = now(),
        revoke_reason = 'Article content changed after system authorisation.'
    where article_id = new.id::text
      and revoked_at is null;
  end if;
  return new;
end;
$function$;

revoke all on function public.newsroom_revoke_system_approval_on_article_change() from public, anon, authenticated;

drop trigger if exists newsroom_revoke_system_approval_on_article_change on public.articles;
create trigger newsroom_revoke_system_approval_on_article_change
after update on public.articles
for each row execute function public.newsroom_revoke_system_approval_on_article_change();

-- 7. Dual-path publisher. Human approval remains valid in either mode for already
-- reviewed stories; system approval is accepted only while Fully Automated is selected.
create or replace function public.newsroom_publish_due_editorial()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_count integer := 0;
  v_mode text;
begin
  select publishing_mode into v_mode
  from public.newsroom_automation_settings
  where id = 1;

  if v_mode not in ('automatic','manual') then
    return 0;
  end if;

  with due as (
    select w.article_id
    from public.article_editorial_workflow as w
    join public.articles as a
      on a.id::text = w.article_id
    left join public.newsroom_system_publication_approvals as sa
      on sa.article_id = w.article_id
     and sa.content_hash = public.newsroom_article_content_hash(a)
     and sa.revoked_at is null
    where w.status = 'scheduled'
      and w.scheduled_at is not null
      and w.scheduled_at <= now()
      and a.status = 'draft'
      and w.approved_content_hash is not null
      and w.approved_content_hash = public.newsroom_article_content_hash(a)
      and (
        (
          v_mode = 'automatic'
          and (
            sa.id is not null
            or (w.reviewed_by is not null and w.reviewed_at is not null)
          )
        )
        or (
          v_mode = 'manual'
          and w.reviewed_by is not null
          and w.reviewed_at is not null
        )
      )
    for update of w, a skip locked
  ), published as (
    update public.articles as a
       set status = 'published',
           published_at = now()
      from due as d
     where a.id::text = d.article_id
       and a.status = 'draft'
    returning a.id::text as article_id
  ), workflow_updated as (
    update public.article_editorial_workflow as w
       set status = 'published',
           scheduled_at = null,
           updated_at = now()
      from published as p
     where w.article_id = p.article_id
       and w.status = 'scheduled'
    returning w.article_id
  ), approvals_updated as (
    update public.newsroom_system_publication_approvals sa
       set published_at = now()
      from workflow_updated wu
     where sa.article_id = wu.article_id
       and sa.revoked_at is null
       and sa.published_at is null
    returning sa.id
  )
  select count(*) into v_count from workflow_updated;

  return v_count;
end;
$function$;

revoke all on function public.newsroom_publish_due_editorial() from public, anon, authenticated;
grant execute on function public.newsroom_publish_due_editorial() to postgres, service_role;

comment on function public.newsroom_publish_due_editorial() is
  'Publishes due articles only with a matching current-content human approval or, in automatic mode, an active system-approval record. Never fabricates human reviewer identity.';

commit;
