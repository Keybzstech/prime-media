begin;

-- Prime Media: granular Admin-controlled Subadmin permission ceilings.
-- Forward-only repair: 20261207000100 is already applied in production.

alter table public.prime_newsroom_staff_delegations
  add column if not exists can_grant_create_articles boolean not null default false,
  add column if not exists can_grant_edit_articles boolean not null default false,
  add column if not exists can_grant_review_articles boolean not null default false,
  add column if not exists can_grant_approve_articles boolean not null default false,
  add column if not exists can_grant_schedule_articles boolean not null default false,
  add column if not exists can_grant_publish_articles boolean not null default false;

comment on column public.prime_newsroom_staff_delegations.can_grant_create_articles is
  'Admin-controlled ceiling allowing this Subadmin to grant or revoke create_articles for Writer/Editor accounts.';
comment on column public.prime_newsroom_staff_delegations.can_grant_edit_articles is
  'Admin-controlled ceiling allowing this Subadmin to grant or revoke edit_articles for Writer/Editor accounts.';
comment on column public.prime_newsroom_staff_delegations.can_grant_review_articles is
  'Admin-controlled ceiling allowing this Subadmin to grant or revoke review_articles for Writer/Editor accounts.';
comment on column public.prime_newsroom_staff_delegations.can_grant_approve_articles is
  'Admin-controlled ceiling allowing this Subadmin to grant or revoke approve_articles for Writer/Editor accounts.';
comment on column public.prime_newsroom_staff_delegations.can_grant_schedule_articles is
  'Admin-controlled ceiling allowing this Subadmin to grant or revoke schedule_articles for Writer/Editor accounts.';
comment on column public.prime_newsroom_staff_delegations.can_grant_publish_articles is
  'Admin-controlled ceiling allowing this Subadmin to grant or revoke publish_articles for Writer/Editor accounts.';

create or replace function public.prime_newsroom_has_delegation(p_capability text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_allowed boolean := false;
begin
  if auth.uid() is null
     or p_capability is null
     or not coalesce(public.newsroom_account_is_active(), false) then
    return false;
  end if;

  select p.role::text into v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_role = 'admin' then
    return true;
  end if;

  if v_role <> 'subadmin' or p_capability not in (
    'can_assign_tasks',
    'can_manage_staff_permissions',
    'can_view_all_tasks',
    'can_grant_create_articles',
    'can_grant_edit_articles',
    'can_grant_review_articles',
    'can_grant_approve_articles',
    'can_grant_schedule_articles',
    'can_grant_publish_articles'
  ) then
    return false;
  end if;

  select case p_capability
    when 'can_assign_tasks' then d.can_assign_tasks
    when 'can_manage_staff_permissions' then d.can_manage_staff_permissions
    when 'can_view_all_tasks' then d.can_view_all_tasks
    when 'can_grant_create_articles' then d.can_grant_create_articles
    when 'can_grant_edit_articles' then d.can_grant_edit_articles
    when 'can_grant_review_articles' then d.can_grant_review_articles
    when 'can_grant_approve_articles' then d.can_grant_approve_articles
    when 'can_grant_schedule_articles' then d.can_grant_schedule_articles
    when 'can_grant_publish_articles' then d.can_grant_publish_articles
    else false
  end into v_allowed
  from public.prime_newsroom_staff_delegations d
  where d.user_id = auth.uid();

  return coalesce(v_allowed, false);
end;
$function$;

revoke all on function public.prime_newsroom_has_delegation(text) from public, anon;
grant execute on function public.prime_newsroom_has_delegation(text) to authenticated;

create or replace function public.prime_newsroom_my_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_active boolean;
begin
  if auth.uid() is null then
    return jsonb_build_object('authenticated', false);
  end if;

  select p.role::text into v_role
  from public.profiles p
  where p.id = auth.uid();

  v_active := coalesce(public.newsroom_account_is_active(), false);

  return jsonb_build_object(
    'authenticated', true,
    'role', v_role,
    'active', v_active,
    'can_assign_tasks', v_active and public.prime_newsroom_has_delegation('can_assign_tasks'),
    'can_manage_staff_permissions', v_active and public.prime_newsroom_has_delegation('can_manage_staff_permissions'),
    'can_view_all_tasks', v_active and public.prime_newsroom_has_delegation('can_view_all_tasks'),
    'can_grant_create_articles', v_active and public.prime_newsroom_has_delegation('can_grant_create_articles'),
    'can_grant_edit_articles', v_active and public.prime_newsroom_has_delegation('can_grant_edit_articles'),
    'can_grant_review_articles', v_active and public.prime_newsroom_has_delegation('can_grant_review_articles'),
    'can_grant_approve_articles', v_active and public.prime_newsroom_has_delegation('can_grant_approve_articles'),
    'can_grant_schedule_articles', v_active and public.prime_newsroom_has_delegation('can_grant_schedule_articles'),
    'can_grant_publish_articles', v_active and public.prime_newsroom_has_delegation('can_grant_publish_articles'),
    'can_review_articles', v_active and (v_role = 'admin' or public.newsroom_has_permission('review_articles'))
  );
end;
$function$;

revoke all on function public.prime_newsroom_my_access() from public, anon;
grant execute on function public.prime_newsroom_my_access() to authenticated;

-- Only permission managers may view the permission matrix. Task assignment
-- authority is deliberately not sufficient to enumerate staff permissions.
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
as $function$
declare
  v_role text;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(), false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select p.role::text into v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_role = 'admin' then
    null;
  elsif v_role = 'subadmin'
        and public.prime_newsroom_has_delegation('can_manage_staff_permissions') then
    null;
  else
    raise exception 'Staff permission management is not delegated' using errcode = '42501';
  end if;

  return query
  select
    p.id,
    p.email::text,
    p.role::text,
    coalesce(sp.create_articles, p.role::text in ('admin', 'editor', 'writer')),
    coalesce(sp.edit_articles, p.role::text in ('admin', 'editor', 'writer')),
    coalesce(sp.review_articles, p.role::text in ('admin', 'editor')),
    coalesce(sp.approve_articles, p.role::text in ('admin', 'editor')),
    coalesce(sp.schedule_articles, p.role::text in ('admin', 'editor')),
    coalesce(sp.publish_articles, p.role::text in ('admin', 'editor'))
  from public.profiles p
  left join public.newsroom_staff_permissions sp on sp.user_id = p.id
  where v_role = 'admin' or p.role in ('writer', 'editor')
  order by p.email;
end;
$function$;

-- Task assigners receive a minimal assignable-staff directory rather than
-- the staff permission matrix.
create or replace function public.prime_newsroom_assignable_staff_list()
returns table(user_id uuid, email text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(), false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select p.role::text into v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_role = 'admin' then
    null;
  elsif v_role = 'subadmin'
        and public.prime_newsroom_has_delegation('can_assign_tasks') then
    null;
  else
    raise exception 'Task assignment permission required' using errcode = '42501';
  end if;

  return query
  select p.id, p.email::text, p.role::text
  from public.profiles p
  where (
      (v_role = 'admin' and p.role in ('subadmin', 'editor', 'writer'))
      or
      (v_role = 'subadmin' and p.role in ('editor', 'writer'))
    )
    and not exists (
      select 1
      from newsroom_security.staff_account_controls c
      where c.user_id = p.id
        and c.status in ('paused', 'banned')
    )
  order by p.email;
end;
$function$;

revoke all on function public.prime_newsroom_assignable_staff_list() from public, anon;
grant execute on function public.prime_newsroom_assignable_staff_list() to authenticated;

-- Return type is extended, so recreate this RPC.
drop function if exists public.prime_newsroom_staff_delegations_list();

create function public.prime_newsroom_staff_delegations_list()
returns table(
  user_id uuid,
  email text,
  can_assign_tasks boolean,
  can_manage_staff_permissions boolean,
  can_view_all_tasks boolean,
  can_grant_create_articles boolean,
  can_grant_edit_articles boolean,
  can_grant_review_articles boolean,
  can_grant_approve_articles boolean,
  can_grant_schedule_articles boolean,
  can_grant_publish_articles boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not public.prime_newsroom_is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  return query
  select
    p.id,
    p.email::text,
    coalesce(d.can_assign_tasks, false),
    coalesce(d.can_manage_staff_permissions, false),
    coalesce(d.can_view_all_tasks, false),
    coalesce(d.can_grant_create_articles, false),
    coalesce(d.can_grant_edit_articles, false),
    coalesce(d.can_grant_review_articles, false),
    coalesce(d.can_grant_approve_articles, false),
    coalesce(d.can_grant_schedule_articles, false),
    coalesce(d.can_grant_publish_articles, false)
  from public.profiles p
  left join public.prime_newsroom_staff_delegations d on d.user_id = p.id
  where p.role = 'subadmin'
  order by p.email;
end;
$function$;

revoke all on function public.prime_newsroom_staff_delegations_list() from public, anon;
grant execute on function public.prime_newsroom_staff_delegations_list() to authenticated;

-- Admin-only setter for all Subadmin capabilities. Actor identity always
-- comes from auth.uid(); the browser cannot nominate an administrator.
create or replace function public.prime_newsroom_set_subadmin_delegation_v2(
  p_user_id uuid,
  p_can_assign_tasks boolean,
  p_can_manage_staff_permissions boolean,
  p_can_view_all_tasks boolean,
  p_can_grant_create_articles boolean,
  p_can_grant_edit_articles boolean,
  p_can_grant_review_articles boolean,
  p_can_grant_approve_articles boolean,
  p_can_grant_schedule_articles boolean,
  p_can_grant_publish_articles boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
begin
  if not public.prime_newsroom_is_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if p_user_id is null
     or p_can_assign_tasks is null
     or p_can_manage_staff_permissions is null
     or p_can_view_all_tasks is null
     or p_can_grant_create_articles is null
     or p_can_grant_edit_articles is null
     or p_can_grant_review_articles is null
     or p_can_grant_approve_articles is null
     or p_can_grant_schedule_articles is null
     or p_can_grant_publish_articles is null then
    raise exception 'A target account and every delegation value are required' using errcode = '22023';
  end if;

  select p.role::text into v_role
  from public.profiles p
  where p.id = p_user_id
  for update;

  if v_role is distinct from 'subadmin' then
    raise exception 'Delegation can only be assigned to a Subadmin account' using errcode = '22023';
  end if;

  insert into public.prime_newsroom_staff_delegations(
    user_id,
    can_assign_tasks,
    can_manage_staff_permissions,
    can_view_all_tasks,
    can_grant_create_articles,
    can_grant_edit_articles,
    can_grant_review_articles,
    can_grant_approve_articles,
    can_grant_schedule_articles,
    can_grant_publish_articles,
    updated_by,
    updated_at
  ) values (
    p_user_id,
    p_can_assign_tasks,
    p_can_manage_staff_permissions,
    p_can_view_all_tasks,
    p_can_grant_create_articles,
    p_can_grant_edit_articles,
    p_can_grant_review_articles,
    p_can_grant_approve_articles,
    p_can_grant_schedule_articles,
    p_can_grant_publish_articles,
    auth.uid(),
    now()
  )
  on conflict (user_id) do update set
    can_assign_tasks = excluded.can_assign_tasks,
    can_manage_staff_permissions = excluded.can_manage_staff_permissions,
    can_view_all_tasks = excluded.can_view_all_tasks,
    can_grant_create_articles = excluded.can_grant_create_articles,
    can_grant_edit_articles = excluded.can_grant_edit_articles,
    can_grant_review_articles = excluded.can_grant_review_articles,
    can_grant_approve_articles = excluded.can_grant_approve_articles,
    can_grant_schedule_articles = excluded.can_grant_schedule_articles,
    can_grant_publish_articles = excluded.can_grant_publish_articles,
    updated_by = excluded.updated_by,
    updated_at = now();

  return jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'can_assign_tasks', p_can_assign_tasks,
    'can_manage_staff_permissions', p_can_manage_staff_permissions,
    'can_view_all_tasks', p_can_view_all_tasks,
    'can_grant_create_articles', p_can_grant_create_articles,
    'can_grant_edit_articles', p_can_grant_edit_articles,
    'can_grant_review_articles', p_can_grant_review_articles,
    'can_grant_approve_articles', p_can_grant_approve_articles,
    'can_grant_schedule_articles', p_can_grant_schedule_articles,
    'can_grant_publish_articles', p_can_grant_publish_articles
  );
end;
$function$;

revoke all on function public.prime_newsroom_set_subadmin_delegation_v2(
  uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean
) from public, anon;
grant execute on function public.prime_newsroom_set_subadmin_delegation_v2(
  uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean
) to authenticated;

-- A Subadmin needs both staff-management authority and the specific grant
-- ceiling for the permission being changed. Admins retain full authority.
create or replace function public.newsroom_staff_permissions_set(
  p_user_id uuid,
  p_permission text,
  p_allowed boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor_role text;
  v_target_role text;
  v_required_delegation text;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(), false) then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_permission is null or p_permission not in (
    'create_articles', 'edit_articles', 'review_articles',
    'approve_articles', 'schedule_articles', 'publish_articles'
  ) or p_allowed is null then
    raise exception 'Invalid permission assignment' using errcode = '22023';
  end if;

  select p.role::text into v_actor_role
  from public.profiles p
  where p.id = auth.uid();

  if v_actor_role = 'admin' then
    null;
  elsif v_actor_role = 'subadmin' then
    if not public.prime_newsroom_has_delegation('can_manage_staff_permissions') then
      raise exception 'Staff permission management is not delegated' using errcode = '42501';
    end if;

    v_required_delegation := 'can_grant_' || p_permission;
    if not public.prime_newsroom_has_delegation(v_required_delegation) then
      raise exception 'This specific permission is outside your Admin-approved delegation' using errcode = '42501';
    end if;
  else
    raise exception 'Staff permission management is not delegated' using errcode = '42501';
  end if;

  select p.role::text into v_target_role
  from public.profiles p
  where p.id = p_user_id
  for update;

  if not found then
    raise exception 'Staff account not found' using errcode = 'P0002';
  end if;

  if v_target_role = 'admin' or p_user_id = auth.uid() then
    raise exception 'Administrator and self permissions cannot be changed here' using errcode = '42501';
  end if;

  if v_actor_role = 'subadmin' and v_target_role not in ('writer', 'editor') then
    raise exception 'Subadmin delegation is limited to Writer and Editor accounts' using errcode = '42501';
  end if;

  insert into public.newsroom_staff_permissions(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  update public.newsroom_staff_permissions sp
  set
    create_articles = case when p_permission = 'create_articles' then p_allowed else sp.create_articles end,
    edit_articles = case when p_permission = 'edit_articles' then p_allowed else sp.edit_articles end,
    review_articles = case when p_permission = 'review_articles' then p_allowed else sp.review_articles end,
    approve_articles = case when p_permission = 'approve_articles' then p_allowed else sp.approve_articles end,
    schedule_articles = case when p_permission = 'schedule_articles' then p_allowed else sp.schedule_articles end,
    publish_articles = case when p_permission = 'publish_articles' then p_allowed else sp.publish_articles end,
    updated_at = now()
  where sp.user_id = p_user_id;

  return jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'permission', p_permission,
    'allowed', p_allowed
  );
end;
$function$;

revoke all on function public.newsroom_staff_permissions_set(uuid, text, boolean) from public, anon;
grant execute on function public.newsroom_staff_permissions_set(uuid, text, boolean) to authenticated;

commit;
notify pgrst, 'reload schema';
