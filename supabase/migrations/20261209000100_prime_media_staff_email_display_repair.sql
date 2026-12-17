-- Prime Media: resolve staff display emails from the authenticated account record.
-- Profiles.email may be null for older accounts; auth.users.email is authoritative.
begin;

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
    coalesce(nullif(btrim(p.email::text), ''), nullif(btrim(u.email::text), '')) as email,
    p.role::text,
    coalesce(sp.create_articles, p.role::text in ('admin', 'editor', 'writer')),
    coalesce(sp.edit_articles, p.role::text in ('admin', 'editor', 'writer')),
    coalesce(sp.review_articles, p.role::text in ('admin', 'editor')),
    coalesce(sp.approve_articles, p.role::text in ('admin', 'editor')),
    coalesce(sp.schedule_articles, p.role::text in ('admin', 'editor')),
    coalesce(sp.publish_articles, p.role::text in ('admin', 'editor'))
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.newsroom_staff_permissions sp on sp.user_id = p.id
  where v_role = 'admin' or p.role in ('writer', 'editor')
  order by coalesce(nullif(btrim(p.email::text), ''), nullif(btrim(u.email::text), ''), p.id::text);
end;
$function$;

revoke all on function public.newsroom_staff_permissions_list() from public, anon;
grant execute on function public.newsroom_staff_permissions_list() to authenticated;

create or replace function public.prime_newsroom_staff_delegations_list()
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
    coalesce(nullif(btrim(p.email::text), ''), nullif(btrim(u.email::text), '')) as email,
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
  left join auth.users u on u.id = p.id
  left join public.prime_newsroom_staff_delegations d on d.user_id = p.id
  where p.role = 'subadmin'
  order by coalesce(nullif(btrim(p.email::text), ''), nullif(btrim(u.email::text), ''), p.id::text);
end;
$function$;

revoke all on function public.prime_newsroom_staff_delegations_list() from public, anon;
grant execute on function public.prime_newsroom_staff_delegations_list() to authenticated;

notify pgrst, 'reload schema';
commit;
