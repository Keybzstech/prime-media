begin;

-- ---------------------------------------------------------------------------
-- PRIME MEDIA: EDITORIAL AUDIT, STAFF ROLES, DELEGATION AND TASK COORDINATION
-- Forward migration replacing the previously dry-run-only integration file.
-- Existing production data and the profile role-protection trigger are kept.
-- ---------------------------------------------------------------------------

-- 1. Expand supported roles without changing any existing profile.
alter table public.profiles
  drop constraint if exists profiles_role_check;
alter table public.profiles
  add constraint profiles_role_check
  check (role = any (array['admin'::text, 'subadmin'::text, 'editor'::text, 'writer'::text]));

alter table newsroom_security.staff_invitations
  drop constraint if exists staff_invitations_role_check;
alter table newsroom_security.staff_invitations
  add constraint staff_invitations_role_check
  check (role = any (array['writer'::text, 'editor'::text, 'subadmin'::text]));

-- 2. Preserve the existing claim-review audit trigger.
create or replace function public.prime_capture_claim_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if (new.article_id,new.claim_id) is distinct from (old.article_id,old.claim_id) then
      raise exception 'Claim identity cannot change';
    end if;
    if (new.claim_text,new.status,new.evidence_matches) is not distinct from (old.claim_text,old.status,old.evidence_matches) then
      return new;
    end if;
  end if;
  insert into public.newsroom_editorial_claim_review_audit(
    article_id,claim_id,claim_text,new_status,evidence_matches,changed_by
  ) values (
    new.article_id,new.claim_id,new.claim_text,new.status,new.evidence_matches,new.updated_by
  );
  return new;
end;
$$;
revoke all on function public.prime_capture_claim_review() from public,anon,authenticated;
drop trigger if exists prime_claim_review_audit on public.newsroom_editorial_claim_reviews;
create trigger prime_claim_review_audit
after insert or update on public.newsroom_editorial_claim_reviews
for each row execute function public.prime_capture_claim_review();
revoke insert,update,delete,truncate,trigger,references
  on public.newsroom_editorial_claim_review_audit
  from public,anon,authenticated,service_role;

-- 3. Capture queue review decisions transactionally.
create or replace function public.prime_capture_queue_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event text;
  v_actor uuid := auth.uid();
begin
  if new.review_status is not distinct from old.review_status then return new; end if;
  v_event := case new.review_status
    when 'approved' then 'editorial_approved'
    when 'rejected' then 'editorial_changes_requested'
    when 'pending' then 'editorial_submitted'
    else null
  end;
  if v_event is not null then
    insert into public.newsroom_editorial_audit_events(
      article_id,queue_id,event_type,details,actor_id,actor_kind
    ) values (
      new.published_article_id::text,
      new.id::text,
      v_event,
      jsonb_build_object('capture','queue_status_trigger','old_status',old.review_status,'new_status',new.review_status),
      v_actor,
      case when v_actor is null then 'system' else 'user' end
    );
  end if;
  return new;
end;
$$;
revoke all on function public.prime_capture_queue_review() from public,anon,authenticated;
drop trigger if exists prime_queue_review_audit on public.newsroom_ingestion_queue;
create trigger prime_queue_review_audit
after update of review_status on public.newsroom_ingestion_queue
for each row execute function public.prime_capture_queue_review();

-- 4. Delegated subadmin capabilities. A role alone never grants these rights.
create table if not exists public.prime_newsroom_staff_delegations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  can_assign_tasks boolean not null default false,
  can_manage_staff_permissions boolean not null default false,
  can_view_all_tasks boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.prime_newsroom_staff_delegations enable row level security;
revoke all on public.prime_newsroom_staff_delegations from public,anon,authenticated,service_role;

create table if not exists public.prime_newsroom_staff_delegation_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  old_values jsonb,
  new_values jsonb,
  occurred_at timestamptz not null default now()
);
alter table public.prime_newsroom_staff_delegation_audit enable row level security;
revoke all on public.prime_newsroom_staff_delegation_audit from public,anon,authenticated,service_role;

create or replace function public.prime_newsroom_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  ) and coalesce(public.newsroom_account_is_active(), false);
$$;
revoke all on function public.prime_newsroom_is_admin() from public,anon;
grant execute on function public.prime_newsroom_is_admin() to authenticated;

create or replace function public.prime_newsroom_has_delegation(p_capability text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_allowed boolean := false;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(), false) then
    return false;
  end if;
  select p.role::text into v_role from public.profiles p where p.id = auth.uid();
  if v_role = 'admin' then return true; end if;
  if v_role <> 'subadmin' or p_capability not in (
    'can_assign_tasks','can_manage_staff_permissions','can_view_all_tasks'
  ) then return false; end if;
  select case p_capability
    when 'can_assign_tasks' then d.can_assign_tasks
    when 'can_manage_staff_permissions' then d.can_manage_staff_permissions
    when 'can_view_all_tasks' then d.can_view_all_tasks
    else false
  end into v_allowed
  from public.prime_newsroom_staff_delegations d
  where d.user_id = auth.uid();
  return coalesce(v_allowed,false);
end;
$$;
revoke all on function public.prime_newsroom_has_delegation(text) from public,anon;
grant execute on function public.prime_newsroom_has_delegation(text) to authenticated;

create or replace function public.prime_newsroom_my_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_active boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('authenticated',false);
  end if;
  select p.role::text into v_role from public.profiles p where p.id = auth.uid();
  v_active := coalesce(public.newsroom_account_is_active(),false);
  return jsonb_build_object(
    'authenticated',true,
    'role',v_role,
    'active',v_active,
    'can_assign_tasks',v_active and public.prime_newsroom_has_delegation('can_assign_tasks'),
    'can_manage_staff_permissions',v_active and public.prime_newsroom_has_delegation('can_manage_staff_permissions'),
    'can_view_all_tasks',v_active and public.prime_newsroom_has_delegation('can_view_all_tasks'),
    'can_review_articles',v_active and (v_role='admin' or public.newsroom_has_permission('review_articles'))
  );
end;
$$;
revoke all on function public.prime_newsroom_my_access() from public,anon;
grant execute on function public.prime_newsroom_my_access() to authenticated;

create or replace function public.prime_capture_staff_delegation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_old jsonb;
  v_new jsonb;
begin
  if tg_op='INSERT' then
    v_user_id := new.user_id;
    v_old := null;
    v_new := to_jsonb(new) - 'updated_at';
  elsif tg_op='UPDATE' then
    v_user_id := new.user_id;
    v_old := to_jsonb(old) - 'updated_at';
    v_new := to_jsonb(new) - 'updated_at';
  else
    v_user_id := old.user_id;
    v_old := to_jsonb(old) - 'updated_at';
    v_new := null;
  end if;
  insert into public.prime_newsroom_staff_delegation_audit(
    user_id,actor_id,old_values,new_values
  ) values (v_user_id,auth.uid(),v_old,v_new);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.prime_capture_staff_delegation() from public,anon,authenticated;
drop trigger if exists prime_staff_delegation_audit on public.prime_newsroom_staff_delegations;
create trigger prime_staff_delegation_audit
after insert or update or delete on public.prime_newsroom_staff_delegations
for each row execute function public.prime_capture_staff_delegation();

-- Remove delegated Subadmin capabilities when an Admin changes that account
-- to another role. The audit trigger records the revocation.
create or replace function public.prime_clear_delegation_after_role_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role is distinct from old.role and new.role is distinct from 'subadmin' then
    delete from public.prime_newsroom_staff_delegations where user_id=new.id;
  end if;
  return new;
end;
$$;
revoke all on function public.prime_clear_delegation_after_role_change() from public,anon,authenticated;
drop trigger if exists prime_clear_subadmin_delegation on public.profiles;
create trigger prime_clear_subadmin_delegation
after update of role on public.profiles
for each row execute function public.prime_clear_delegation_after_role_change();

create or replace function public.prime_newsroom_set_subadmin_delegation(
  p_user_id uuid,
  p_can_assign_tasks boolean,
  p_can_manage_staff_permissions boolean,
  p_can_view_all_tasks boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  if not public.prime_newsroom_is_admin() then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  if p_user_id is null or p_can_assign_tasks is null
     or p_can_manage_staff_permissions is null or p_can_view_all_tasks is null then
    raise exception 'A target account and all delegation values are required' using errcode='22023';
  end if;
  select p.role::text into v_role from public.profiles p where p.id=p_user_id for update;
  if v_role is distinct from 'subadmin' then
    raise exception 'Delegation can only be assigned to a Subadmin account' using errcode='22023';
  end if;
  insert into public.prime_newsroom_staff_delegations(
    user_id,can_assign_tasks,can_manage_staff_permissions,can_view_all_tasks,updated_by,updated_at
  ) values (
    p_user_id,p_can_assign_tasks,p_can_manage_staff_permissions,p_can_view_all_tasks,auth.uid(),now()
  ) on conflict(user_id) do update set
    can_assign_tasks=excluded.can_assign_tasks,
    can_manage_staff_permissions=excluded.can_manage_staff_permissions,
    can_view_all_tasks=excluded.can_view_all_tasks,
    updated_by=excluded.updated_by,
    updated_at=now();
  return jsonb_build_object(
    'ok',true,'user_id',p_user_id,
    'can_assign_tasks',p_can_assign_tasks,
    'can_manage_staff_permissions',p_can_manage_staff_permissions,
    'can_view_all_tasks',p_can_view_all_tasks
  );
end;
$$;
revoke all on function public.prime_newsroom_set_subadmin_delegation(uuid,boolean,boolean,boolean) from public,anon;
grant execute on function public.prime_newsroom_set_subadmin_delegation(uuid,boolean,boolean,boolean) to authenticated;

create or replace function public.prime_newsroom_staff_delegations_list()
returns table(user_id uuid,email text,can_assign_tasks boolean,can_manage_staff_permissions boolean,can_view_all_tasks boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.prime_newsroom_is_admin() then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  return query
  select p.id,p.email::text,
         coalesce(d.can_assign_tasks,false),
         coalesce(d.can_manage_staff_permissions,false),
         coalesce(d.can_view_all_tasks,false)
  from public.profiles p
  left join public.prime_newsroom_staff_delegations d on d.user_id=p.id
  where p.role='subadmin'
  order by p.email;
end;
$$;
revoke all on function public.prime_newsroom_staff_delegations_list() from public,anon;
grant execute on function public.prime_newsroom_staff_delegations_list() to authenticated;

-- 5. Resolve permissions consistently: explicit staff overrides first, then the
-- same role defaults that the existing permission-list UI already displays.
create or replace function public.newsroom_has_permission(p_permission text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_override boolean;
  v_default boolean;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(),false) then
    return false;
  end if;
  select p.role::text into v_role from public.profiles p where p.id=auth.uid();
  if v_role='admin' then return true; end if;
  if v_role not in ('subadmin','editor','writer') or p_permission is null
     or p_permission not in ('create_articles','edit_articles','review_articles','approve_articles','schedule_articles','publish_articles') then
    return false;
  end if;
  select case p_permission
    when 'create_articles' then sp.create_articles
    when 'edit_articles' then sp.edit_articles
    when 'review_articles' then sp.review_articles
    when 'approve_articles' then sp.approve_articles
    when 'schedule_articles' then sp.schedule_articles
    when 'publish_articles' then sp.publish_articles
    else null
  end into v_override
  from public.newsroom_staff_permissions sp
  where sp.user_id=auth.uid();
  v_default := case p_permission
    when 'create_articles' then v_role in ('writer','editor')
    when 'edit_articles' then v_role in ('writer','editor')
    when 'review_articles' then v_role='editor'
    when 'approve_articles' then v_role='editor'
    when 'schedule_articles' then v_role='editor'
    when 'publish_articles' then v_role='editor'
    else false
  end;
  return coalesce(v_override,v_default,false);
end;
$$;

create or replace function public.newsroom_staff_permissions_list()
returns table(
  user_id uuid,
  email text,
  role text,
  create_articles boolean,
  edit_articles boolean,
  review_articles boolean,
  approve_articles boolean,
  schedule_articles boolean,
  publish_articles boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(),false) then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  select p.role::text into v_role from public.profiles p where p.id=auth.uid();
  if v_role='admin' then
    null;
  elsif v_role='subadmin' and (
    public.prime_newsroom_has_delegation('can_assign_tasks')
    or public.prime_newsroom_has_delegation('can_manage_staff_permissions')
  ) then
    null;
  else
    raise exception 'Staff management permission required' using errcode='42501';
  end if;
  return query
  select p.id,p.email::text,p.role::text,
    coalesce(sp.create_articles,p.role::text in ('admin','editor','writer')),
    coalesce(sp.edit_articles,p.role::text in ('admin','editor','writer')),
    coalesce(sp.review_articles,p.role::text in ('admin','editor')),
    coalesce(sp.approve_articles,p.role::text in ('admin','editor')),
    coalesce(sp.schedule_articles,p.role::text in ('admin','editor')),
    coalesce(sp.publish_articles,p.role::text in ('admin','editor'))
  from public.profiles p
  left join public.newsroom_staff_permissions sp on sp.user_id=p.id
  where v_role='admin' or p.role in ('writer','editor')
  order by p.email;
end;
$$;

create or replace function public.newsroom_staff_permissions_set(
  p_user_id uuid,p_permission text,p_allowed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_role text;
  v_target_role text;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(),false) then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  select p.role::text into v_actor_role from public.profiles p where p.id=auth.uid();
  if v_actor_role='admin' then
    null;
  elsif v_actor_role='subadmin' and public.prime_newsroom_has_delegation('can_manage_staff_permissions') then
    null;
  else
    raise exception 'Staff permission management is not delegated' using errcode='42501';
  end if;
  if p_permission is null or p_permission not in (
    'create_articles','edit_articles','review_articles',
    'approve_articles','schedule_articles','publish_articles'
  ) or p_allowed is null then
    raise exception 'Invalid permission assignment' using errcode='22023';
  end if;
  select p.role::text into v_target_role from public.profiles p where p.id=p_user_id for update;
  if not found then raise exception 'Staff account not found'; end if;
  if v_target_role='admin' or p_user_id=auth.uid() then
    raise exception 'Administrator and self permissions cannot be changed here' using errcode='42501';
  end if;
  if v_actor_role='subadmin' and v_target_role not in ('writer','editor') then
    raise exception 'Subadmin delegation is limited to Writer and Editor accounts' using errcode='42501';
  end if;
  insert into public.newsroom_staff_permissions(user_id)
  values(p_user_id) on conflict(user_id) do nothing;
  update public.newsroom_staff_permissions sp set
    create_articles=case when p_permission='create_articles' then p_allowed else sp.create_articles end,
    edit_articles=case when p_permission='edit_articles' then p_allowed else sp.edit_articles end,
    review_articles=case when p_permission='review_articles' then p_allowed else sp.review_articles end,
    approve_articles=case when p_permission='approve_articles' then p_allowed else sp.approve_articles end,
    schedule_articles=case when p_permission='schedule_articles' then p_allowed else sp.schedule_articles end,
    publish_articles=case when p_permission='publish_articles' then p_allowed else sp.publish_articles end,
    updated_at=now()
  where sp.user_id=p_user_id;
  return jsonb_build_object('ok',true,'user_id',p_user_id,'permission',p_permission,'allowed',p_allowed);
end;
$$;

-- Permission changes are append-only audited, including who changed which
-- global article capability. The audit table is not directly writable/readable
-- by browser roles; Admins read it through the scoped RPC below.
create table if not exists public.prime_newsroom_permission_audit (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  actor_id uuid references auth.users(id) on delete set null,
  old_values jsonb,
  new_values jsonb,
  occurred_at timestamptz not null default now()
);
alter table public.prime_newsroom_permission_audit enable row level security;
revoke all on public.prime_newsroom_permission_audit from public,anon,authenticated,service_role;

create or replace function public.prime_capture_staff_permission_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.prime_newsroom_permission_audit(user_id,actor_id,old_values,new_values)
  values (
    new.user_id,
    auth.uid(),
    case when tg_op='INSERT' then null else to_jsonb(old) - 'updated_at' end,
    to_jsonb(new) - 'updated_at'
  );
  return new;
end;
$$;
revoke all on function public.prime_capture_staff_permission_change() from public,anon,authenticated;
drop trigger if exists prime_staff_permission_audit on public.newsroom_staff_permissions;
create trigger prime_staff_permission_audit
after insert or update on public.newsroom_staff_permissions
for each row execute function public.prime_capture_staff_permission_change();

create or replace function public.prime_newsroom_permission_audit_list()
returns table(id uuid,user_id uuid,email text,actor_id uuid,old_values jsonb,new_values jsonb,occurred_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.prime_newsroom_is_admin() then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  return query
  select a.id,a.user_id,p.email::text,a.actor_id,a.old_values,a.new_values,a.occurred_at
  from public.prime_newsroom_permission_audit a
  left join public.profiles p on p.id=a.user_id
  order by a.occurred_at desc
  limit 250;
end;
$$;
revoke all on function public.prime_newsroom_permission_audit_list() from public,anon;
grant execute on function public.prime_newsroom_permission_audit_list() to authenticated;

create or replace function public.prime_newsroom_delegation_audit_list()
returns table(id uuid,user_id uuid,email text,actor_id uuid,old_values jsonb,new_values jsonb,occurred_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.prime_newsroom_is_admin() then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
  return query
  select a.id,a.user_id,p.email::text,a.actor_id,a.old_values,a.new_values,a.occurred_at
  from public.prime_newsroom_staff_delegation_audit a
  left join public.profiles p on p.id=a.user_id
  order by a.occurred_at desc
  limit 250;
end;
$$;
revoke all on function public.prime_newsroom_delegation_audit_list() from public,anon;
grant execute on function public.prime_newsroom_delegation_audit_list() to authenticated;

-- 6. Invitation recording and acceptance now support Subadmin. Only Admins
-- can issue staff invitations; the service-role Edge Function supplies the
-- authenticated administrator ID after independently verifying its JWT.
create or replace function public.admin_record_staff_invitation(
  p_user_id uuid,p_email text,p_role text,p_invited_by uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
  v_auth_email text;
begin
  if not exists(select 1 from public.profiles p where p.id=p_invited_by and p.role='admin') then
    raise exception 'Administrator verification failed' using errcode='42501';
  end if;
  if p_role is null or p_role not in ('writer','editor','subadmin') then
    raise exception 'Invalid invitation role' using errcode='22023';
  end if;
  select lower(u.email) into v_auth_email from auth.users u where u.id=p_user_id;
  if v_auth_email is null or v_auth_email is distinct from lower(btrim(p_email)) then
    raise exception 'Invited authentication account mismatch' using errcode='22023';
  end if;
  insert into newsroom_security.staff_invitations(user_id,email,role,status,invited_by)
  values(p_user_id,lower(btrim(p_email)),p_role,'pending',p_invited_by)
  returning id into v_invitation_id;
  insert into newsroom_security.staff_account_audit(user_id,action,new_status,performed_by)
  values(p_user_id,'invited','pending',p_invited_by);
  return jsonb_build_object('ok',true,'invitation_id',v_invitation_id,'status','pending');
end;
$$;

create or replace function public.staff_check_pending_invitation()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1
    from newsroom_security.staff_invitations i
    join public.profiles p on p.id=i.user_id
    where i.user_id=auth.uid()
      and i.status='pending'
      and p.role=i.role
      and i.role in ('writer','editor','subadmin')
  );
$$;

create or replace function public.staff_mark_invitation_accepted()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_invitation_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  update newsroom_security.staff_invitations i
  set status='accepted',accepted_at=now(),updated_at=now()
  where i.user_id=v_user_id and i.status='pending'
    and exists(
      select 1 from public.profiles p
      where p.id=v_user_id and p.role=i.role
        and p.role in ('writer','editor','subadmin')
    )
  returning i.id into v_invitation_id;
  if v_invitation_id is null then
    raise exception 'No pending staff invitation is available' using errcode='42501';
  end if;
  return jsonb_build_object('ok',true,'invitation_id',v_invitation_id,'status','accepted');
end;
$$;

-- 7. Whole-database workflow counts require Admin or explicit Subadmin view grant.
create or replace function public.prime_newsroom_stage_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.prime_newsroom_is_admin()
     and not public.prime_newsroom_has_delegation('can_view_all_tasks') then
    raise exception 'Newsroom dashboard permission required' using errcode='42501';
  end if;
  select jsonb_build_object(
    'discovered',count(*),
    'research_pending',count(*) filter(where research_status='pending'),
    'research_ready',count(*) filter(where research_status='candidate_ready'),
    'research_held',count(*) filter(where research_status='held'),
    'preparation_queued',count(*) filter(where editorial_auto_status='queued' and review_status='pending' and rewritten_draft is null),
    'preparation_retry',count(*) filter(where editorial_auto_status='retry' and review_status='pending' and rewritten_draft is null),
    'preparation_held',count(*) filter(where editorial_auto_status='held' and review_status='pending' and rewritten_draft is null),
    'drafted',count(*) filter(where rewritten_draft is not null),
    'awaiting_review',count(*) filter(where review_status='pending' and rewritten_draft is not null),
    'approved_unconverted',count(*) filter(where review_status='approved' and published_article_id is null),
    'linked',count(*) filter(where published_article_id is not null),
    'rejected',count(*) filter(where review_status='rejected')
  ) into result from public.newsroom_ingestion_queue;
  return result
    || (select jsonb_build_object('website_drafts',count(*) filter(where status='draft'),'published',count(*) filter(where status='published')) from public.articles)
    || (select jsonb_build_object('scheduled',count(*) filter(where status='scheduled'),'website_review',count(*) filter(where status='pending_review'),'website_approved',count(*) filter(where status='approved')) from public.article_editorial_workflow)
    || (select jsonb_build_object('qwen_queued',count(*) filter(where status='queued'),'qwen_processing',count(*) filter(where status='processing'),'qwen_failed',count(*) filter(where status='failed')) from private.local_ai_jobs);
end;
$$;
revoke all on function public.prime_newsroom_stage_counts() from public,anon;
grant execute on function public.prime_newsroom_stage_counts() to authenticated;

-- 8. Scoped task coordination. Assignments never grant article, approval or
-- publication rights; those remain governed by existing RLS and permission RPCs.
create table if not exists public.prime_newsroom_tasks (
  id uuid primary key default gen_random_uuid(),
  article_id text not null,
  assignee uuid not null references auth.users(id),
  assigned_by uuid not null references auth.users(id),
  responsibility text not null check(responsibility in ('research','writing','editing','review','media','seo')),
  instruction text not null default '' check(length(instruction)<=4000),
  due_at timestamptz,
  can_update_progress boolean not null default true,
  status text not null default 'assigned' check(status in ('assigned','working','completed','cancelled')),
  progress_note text not null default '' check(length(progress_note)<=4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists prime_newsroom_tasks_assignee_idx on public.prime_newsroom_tasks(assignee,status);
create index if not exists prime_newsroom_tasks_assigner_idx on public.prime_newsroom_tasks(assigned_by,status);

create table if not exists public.prime_newsroom_task_history (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.prime_newsroom_tasks(id),
  actor uuid references auth.users(id),
  snapshot jsonb not null,
  occurred_at timestamptz not null default now()
);

alter table public.prime_newsroom_tasks enable row level security;
alter table public.prime_newsroom_task_history enable row level security;
revoke all on public.prime_newsroom_tasks,public.prime_newsroom_task_history from public,anon,authenticated,service_role;
grant select on public.prime_newsroom_tasks,public.prime_newsroom_task_history to authenticated;

drop policy if exists prime_tasks_read on public.prime_newsroom_tasks;
create policy prime_tasks_read on public.prime_newsroom_tasks
for select to authenticated
using (
  assignee=auth.uid()
  or assigned_by=auth.uid()
  or public.prime_newsroom_has_delegation('can_view_all_tasks')
);

drop policy if exists prime_task_history_read on public.prime_newsroom_task_history;
create policy prime_task_history_read on public.prime_newsroom_task_history
for select to authenticated
using (
  exists (
    select 1 from public.prime_newsroom_tasks t
    where t.id=prime_newsroom_task_history.task_id
      and (
        t.assignee=auth.uid()
        or t.assigned_by=auth.uid()
        or public.prime_newsroom_has_delegation('can_view_all_tasks')
      )
  )
);

create or replace function public.prime_assign_task(
  p_article_id text,p_assignee uuid,p_responsibility text,p_instruction text,p_due_at timestamptz,p_can_update boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_actor_role text;
  v_assignee_role text;
begin
  if auth.uid() is null or not public.prime_newsroom_has_delegation('can_assign_tasks') then
    raise exception 'Task assignment permission required' using errcode='42501';
  end if;
  select p.role::text into v_actor_role from public.profiles p where p.id=auth.uid();
  select p.role::text into v_assignee_role from public.profiles p where p.id=p_assignee;
  if v_assignee_role is null or v_assignee_role not in ('admin','subadmin','writer','editor') then
    raise exception 'A valid newsroom staff assignee is required' using errcode='22023';
  end if;
  if v_actor_role='subadmin' and v_assignee_role not in ('writer','editor') then
    raise exception 'Subadmin task assignment is limited to Writer and Editor accounts' using errcode='42501';
  end if;
  if p_article_id is null or length(btrim(p_article_id)) not between 1 and 160 then
    raise exception 'A valid article identifier is required' using errcode='22023';
  end if;
  if p_responsibility is null or p_responsibility not in ('research','writing','editing','review','media','seo') then
    raise exception 'Invalid task responsibility' using errcode='22023';
  end if;
  if length(coalesce(p_instruction,''))>4000 then
    raise exception 'Task instructions exceed 4000 characters' using errcode='22023';
  end if;
  if not exists(select 1 from public.articles a where a.id::text=p_article_id) then
    raise exception 'Article not found' using errcode='P0002';
  end if;
  insert into public.prime_newsroom_tasks(
    article_id,assignee,assigned_by,responsibility,instruction,due_at,can_update_progress
  ) values (
    btrim(p_article_id),p_assignee,auth.uid(),p_responsibility,coalesce(p_instruction,''),p_due_at,coalesce(p_can_update,false)
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.prime_update_task(p_id uuid,p_status text,p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.prime_newsroom_tasks%rowtype;
  v_is_admin boolean;
  v_is_manager boolean;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if p_status is null or p_status not in ('assigned','working','completed','cancelled') then
    raise exception 'Invalid task status' using errcode='22023';
  end if;
  if length(coalesce(p_note,''))>4000 then raise exception 'Progress note exceeds 4000 characters' using errcode='22023'; end if;
  select * into v_task from public.prime_newsroom_tasks where id=p_id for update;
  if not found then raise exception 'Task not found' using errcode='P0002'; end if;
  v_is_admin := public.prime_newsroom_is_admin();
  v_is_manager := v_is_admin or (
    v_task.assigned_by=auth.uid() and public.prime_newsroom_has_delegation('can_assign_tasks')
  );
  if not (
    v_is_manager
    or (v_task.assignee=auth.uid() and v_task.can_update_progress)
  ) then
    raise exception 'Task permission denied' using errcode='42501';
  end if;
  if v_task.status='cancelled' and not v_is_manager then
    raise exception 'Cancelled tasks cannot be reopened by an assignee' using errcode='42501';
  end if;
  if p_status='cancelled' and not v_is_manager then
    raise exception 'Only the task assigner or an administrator can cancel this task' using errcode='42501';
  end if;
  update public.prime_newsroom_tasks
  set status=p_status,progress_note=coalesce(p_note,''),updated_at=now()
  where id=p_id;
end;
$$;

create or replace function public.prime_capture_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.prime_newsroom_task_history(task_id,actor,snapshot)
  values(new.id,auth.uid(),to_jsonb(new));
  return new;
end;
$$;
revoke all on function public.prime_capture_task() from public,anon,authenticated;
drop trigger if exists prime_task_history on public.prime_newsroom_tasks;
create trigger prime_task_history
after insert or update on public.prime_newsroom_tasks
for each row execute function public.prime_capture_task();

revoke all on function public.prime_assign_task(text,uuid,text,text,timestamptz,boolean) from public,anon;
revoke all on function public.prime_update_task(uuid,text,text) from public,anon;
grant execute on function public.prime_assign_task(text,uuid,text,text,timestamptz,boolean) to authenticated;
grant execute on function public.prime_update_task(uuid,text,text) to authenticated;

notify pgrst,'reload schema';
commit;
