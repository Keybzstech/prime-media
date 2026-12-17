begin;

-- Prime Media staff invitation lifecycle hardening.
-- Additive only: preserve existing invitation rows and all applied migrations.

alter table newsroom_security.staff_invitations
  add column if not exists expires_at timestamptz,
  add column if not exists account_was_existing boolean not null default false;

-- Preserve history. Existing pending invitations receive seven days from
-- deployment; terminal invitations retain a historical timestamp.
update newsroom_security.staff_invitations
set expires_at = case
  when status = 'pending' then now() + interval '7 days'
  else coalesce(accepted_at, revoked_at, updated_at, now())
end
where expires_at is null;

alter table newsroom_security.staff_invitations
  alter column expires_at set default (now() + interval '7 days'),
  alter column expires_at set not null;

-- Classify legacy pending invitations conservatively. Accounts created well
-- before their invitation, or with prior sign-in history, are existing users;
-- revoking their invitation must never suspend the underlying account.
update newsroom_security.staff_invitations i
set account_was_existing = true
from auth.users u
where i.user_id = u.id
  and i.status = 'pending'
  and (
    u.last_sign_in_at is not null
    or u.created_at < i.invited_at - interval '1 hour'
  );

-- Expire overdue records before reconciling duplicates. Duplicate pending
-- invitations are retained as expired history; no invitation row is deleted.
update newsroom_security.staff_invitations
set status = 'expired', updated_at = now()
where status = 'pending' and expires_at <= now();

with ranked as (
  select id,
         row_number() over (
           partition by lower(btrim(email))
           order by updated_at desc nulls last, id desc
         ) as position
  from newsroom_security.staff_invitations
  where status = 'pending'
),
expired_duplicates as (
  update newsroom_security.staff_invitations i
  set status = 'expired',
      expires_at = now(),
      updated_at = now()
  from ranked r
  where r.id = i.id and r.position > 1
  returning i.user_id, i.invited_by
)
insert into newsroom_security.staff_account_audit(
  user_id, action, previous_status, new_status, reason, performed_by
)
select d.user_id, 'duplicate_invitation_expired', 'pending', 'expired',
       'Duplicate pending invitation closed during migration', d.invited_by
from expired_duplicates d
where d.user_id is not null;

create unique index if not exists staff_invitations_one_pending_email_uidx
  on newsroom_security.staff_invitations (lower(btrim(email)))
  where status = 'pending';

create index if not exists staff_invitations_pending_user_expiry_idx
  on newsroom_security.staff_invitations (user_id, expires_at)
  where status = 'pending';

-- Extend the existing audit action constraint before lifecycle RPCs use
-- the new events. Keep every previously supported action.
alter table newsroom_security.staff_account_audit
  drop constraint if exists staff_account_audit_action_check;

alter table newsroom_security.staff_account_audit
  add constraint staff_account_audit_action_check
  check (action = any (array[
    'invited',
    'invitation_revoked',
    'invitation_resent',
    'paused',
    'reactivated',
    'banned',
    'unbanned',
    'deleted',
    'duplicate_invitation_expired',
    'invitation_expired',
    'invitation_accepted'
  ]::text[]));

-- New and existing accounts use one invitation record. Existing profile roles
-- are not changed until the invited user explicitly accepts the invitation.
create or replace function public.admin_record_staff_invitation_v2(
  p_user_id uuid,
  p_email text,
  p_role text,
  p_invited_by uuid,
  p_account_was_existing boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
  v_auth_email text;
  v_profile_role text;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = p_invited_by and p.role = 'admin'
  ) then
    raise exception 'Administrator verification failed' using errcode = '42501';
  end if;

  if p_user_id is null then
    raise exception 'A linked authentication account is required' using errcode = '22023';
  end if;

  if p_role is null or p_role not in ('writer','editor','subadmin') then
    raise exception 'Invalid invitation role' using errcode = '22023';
  end if;

  if p_email is null
     or length(btrim(p_email)) > 254
     or lower(btrim(p_email)) !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Invalid invitation email address' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(lower(btrim(p_email)), 0));

  select lower(u.email) into v_auth_email
  from auth.users u
  where u.id = p_user_id;

  if v_auth_email is null or v_auth_email is distinct from lower(btrim(p_email)) then
    raise exception 'Invited authentication account mismatch' using errcode = '22023';
  end if;

  select p.role into v_profile_role
  from public.profiles p
  where p.id = p_user_id;

  if v_profile_role = 'admin' then
    raise exception 'Administrator accounts cannot receive staff invitations' using errcode = '42501';
  end if;

  update newsroom_security.staff_invitations
  set status = 'expired', updated_at = now()
  where lower(btrim(email)) = lower(btrim(p_email))
    and status = 'pending'
    and expires_at <= now();

  if exists (
    select 1 from newsroom_security.staff_invitations i
    where lower(btrim(i.email)) = lower(btrim(p_email))
      and i.status = 'pending'
      and i.expires_at > now()
  ) then
    raise exception 'A pending staff invitation already exists for this email' using errcode = '23505';
  end if;

  insert into newsroom_security.staff_invitations(
    user_id, email, role, status, invited_by, expires_at, account_was_existing
  )
  values(
    p_user_id, lower(btrim(p_email)), p_role, 'pending', p_invited_by,
    now() + interval '7 days', coalesce(p_account_was_existing, false)
  )
  returning id into v_invitation_id;

  if not coalesce(p_account_was_existing, false) then
    insert into newsroom_security.staff_account_controls(
      user_id, status, reason, changed_by, changed_at
    )
    values(
      p_user_id, 'paused', 'Pending staff invitation', p_invited_by, now()
    )
    on conflict (user_id) do nothing;
  end if;

  insert into newsroom_security.staff_account_audit(
    user_id, action, previous_status, new_status, reason, performed_by
  )
  values(
    p_user_id, 'invited', null, 'pending',
    case when coalesce(p_account_was_existing, false)
      then 'Invitation sent to an existing account; existing access is unchanged'
      else 'New account held until invitation acceptance'
    end,
    p_invited_by
  );

  return jsonb_build_object(
    'ok', true,
    'invitation_id', v_invitation_id,
    'status', 'pending',
    'expires_at', now() + interval '7 days',
    'account_was_existing', coalesce(p_account_was_existing, false)
  );
end;
$$;

revoke all on function public.admin_record_staff_invitation_v2(uuid,text,text,uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.admin_record_staff_invitation_v2(uuid,text,text,uuid,boolean)
  to service_role;

-- Keep the original RPC signature available for older trusted callers.
create or replace function public.admin_record_staff_invitation(
  p_user_id uuid, p_email text, p_role text, p_invited_by uuid
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.admin_record_staff_invitation_v2(
    p_user_id, p_email, p_role, p_invited_by, false
  );
$$;
revoke all on function public.admin_record_staff_invitation(uuid,text,text,uuid)
  from public, anon, authenticated;
grant execute on function public.admin_record_staff_invitation(uuid,text,text,uuid)
  to service_role;

create or replace function public.admin_expire_staff_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with expired as (
    update newsroom_security.staff_invitations
    set status = 'expired', updated_at = now()
    where status = 'pending' and expires_at <= now()
    returning user_id, invited_by
  ),
  audited as (
    insert into newsroom_security.staff_account_audit(
      user_id, action, previous_status, new_status, reason, performed_by
    )
    select e.user_id, 'invitation_expired', 'pending', 'expired',
           'Invitation expired before acceptance', e.invited_by
    from expired e
    where e.user_id is not null
    returning 1
  )
  select count(*) into v_count from expired;

  return v_count;
end;
$$;
revoke all on function public.admin_expire_staff_invitations()
  from public, anon, authenticated;
grant execute on function public.admin_expire_staff_invitations()
  to service_role;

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
    join auth.users u on u.id = auth.uid()
    left join public.profiles p on p.id = auth.uid()
    where (i.user_id = auth.uid() or i.user_id is null)
      and lower(btrim(i.email)) = lower(btrim(u.email))
      and i.status = 'pending'
      and i.expires_at > now()
      and i.role in ('writer','editor','subadmin')
      and coalesce(p.role, '') <> 'admin'
  );
$$;
revoke all on function public.staff_check_pending_invitation() from public, anon;
grant execute on function public.staff_check_pending_invitation() to authenticated;

create or replace function public.staff_mark_invitation_accepted()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_email text;
  v_invitation newsroom_security.staff_invitations%rowtype;
  v_current_role text;
  v_original_subject text;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select lower(u.email) into v_email
  from auth.users u
  where u.id = v_user_id;

  if v_email is null then
    raise exception 'Authenticated account email could not be verified' using errcode = '42501';
  end if;

  update newsroom_security.staff_invitations
  set status = 'expired', updated_at = now()
  where lower(btrim(email)) = v_email
    and (user_id = v_user_id or user_id is null)
    and status = 'pending'
    and expires_at <= now();

  select i.* into v_invitation
  from newsroom_security.staff_invitations i
  where (i.user_id = v_user_id or i.user_id is null)
    and lower(btrim(i.email)) = v_email
    and i.status = 'pending'
    and i.expires_at > now()
    and i.role in ('writer','editor','subadmin')
  order by i.expires_at desc
  limit 1
  for update;

  if not found then
    raise exception 'No valid pending staff invitation was found' using errcode = '42501';
  end if;

  select p.role into v_current_role
  from public.profiles p
  where p.id = v_user_id
  for update;

  if v_current_role = 'admin' then
    raise exception 'Administrator accounts cannot accept staff invitations' using errcode = '42501';
  end if;

  -- The profile-role protection trigger permits changes only when the acting
  -- identity is an Admin. The invitation itself was created by that Admin;
  -- temporarily use that verified actor for the protected role update, then
  -- restore the recipient identity for the rest of this transaction.
  if not exists (
    select 1 from public.profiles p
    where p.id = v_invitation.invited_by and p.role = 'admin'
  ) then
    raise exception 'The administrator who issued this invitation is no longer authorised; request a new invitation' using errcode = '42501';
  end if;

  v_original_subject := current_setting('request.jwt.claim.sub', true);
  perform set_config('request.jwt.claim.sub', v_invitation.invited_by::text, true);

  insert into public.profiles(id, email, role)
  values(v_user_id, v_email, v_invitation.role)
  on conflict(id) do update
    set email = coalesce(public.profiles.email, excluded.email),
        role = excluded.role;

  perform set_config('request.jwt.claim.sub', coalesce(v_original_subject, ''), true);

  update newsroom_security.staff_invitations
  set user_id = v_user_id,
      status = 'accepted',
      accepted_at = now(),
      updated_at = now()
  where id = v_invitation.id
    and status = 'pending';

  if not found then
    raise exception 'Invitation changed before acceptance could be recorded' using errcode = '40001';
  end if;

  if not v_invitation.account_was_existing then
    update newsroom_security.staff_account_controls
    set status = 'active',
        reason = 'Staff invitation accepted',
        changed_by = v_user_id,
        changed_at = now()
    where user_id = v_user_id
      and status = 'paused'
      and reason = 'Pending staff invitation';
  end if;

  insert into newsroom_security.staff_account_audit(
    user_id, action, previous_status, new_status, reason, performed_by
  )
  values(
    v_user_id, 'invitation_accepted', 'pending', 'accepted',
    'Invitation accepted by the authenticated account owner',
    v_user_id
  );

  return jsonb_build_object(
    'ok', true,
    'invitation_id', v_invitation.id,
    'status', 'accepted',
    'role', v_invitation.role
  );
end;
$$;
revoke all on function public.staff_mark_invitation_accepted() from public, anon;
grant execute on function public.staff_mark_invitation_accepted() to authenticated;

create or replace function public.admin_revoke_staff_invitation_v2(
  p_invitation_id uuid, p_admin_id uuid, p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation newsroom_security.staff_invitations%rowtype;
  v_role text;
  v_reason text;
  v_last_sign_in timestamptz;
  v_existing boolean;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = p_admin_id and p.role = 'admin'
  ) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  v_reason := nullif(btrim(p_reason), '');
  if v_reason is null or length(v_reason) > 500 then
    raise exception 'Provide a revocation reason of 1 to 500 characters' using errcode = '22023';
  end if;

  select * into v_invitation
  from newsroom_security.staff_invitations
  where id = p_invitation_id
  for update;

  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002';
  end if;

  if v_invitation.status <> 'pending' then
    raise exception 'Only pending invitations can be revoked' using errcode = '22023';
  end if;

  if v_invitation.accepted_at is not null then
    raise exception 'An accepted invitation cannot be revoked' using errcode = '22023';
  end if;

  if v_invitation.expires_at <= now() then
    update newsroom_security.staff_invitations
    set status = 'expired', updated_at = now()
    where id = p_invitation_id
      and status = 'pending';

    return jsonb_build_object(
      'ok', true,
      'invitation_id', p_invitation_id,
      'user_id', v_invitation.user_id,
      'status', 'expired',
      'message', 'Invitation was already expired; no account was revoked'
    );
  end if;

  if v_invitation.user_id is not null then
    select p.role into v_role
    from public.profiles p
    where p.id = v_invitation.user_id;

    if v_role = 'admin' then
      raise exception 'Administrator accounts are protected' using errcode = '42501';
    end if;
    if v_role is not null and v_role not in ('writer','editor','subadmin') then
      raise exception 'Only Writer, Editor or Subadmin invitations can be revoked' using errcode = '42501';
    end if;

    select u.last_sign_in_at into v_last_sign_in
    from auth.users u
    where u.id = v_invitation.user_id;
  end if;

  v_existing := coalesce(v_invitation.account_was_existing, false)
    or v_last_sign_in is not null;

  update newsroom_security.staff_invitations
  set status = 'revoked',
      revoked_at = now(),
      revoked_by = p_admin_id,
      revoke_reason = v_reason,
      updated_at = now()
  where id = p_invitation_id
    and status = 'pending';

  if not v_existing and v_invitation.user_id is not null then
    insert into newsroom_security.staff_account_controls(
      user_id, status, reason, changed_by, changed_at
    )
    values(
      v_invitation.user_id, 'paused', 'Invitation revoked: ' || v_reason,
      p_admin_id, now()
    )
    on conflict(user_id) do update set
      status = 'paused',
      reason = excluded.reason,
      changed_by = excluded.changed_by,
      changed_at = now();
  end if;

  if v_invitation.user_id is not null then
    insert into newsroom_security.staff_account_audit(
      user_id, action, previous_status, new_status, reason, performed_by
    )
    values(
      v_invitation.user_id, 'invitation_revoked', 'pending', 'revoked',
      v_reason, p_admin_id
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'invitation_id', p_invitation_id,
    'user_id', v_invitation.user_id,
    'status', 'revoked',
    'account_was_existing', v_existing
  );
end;
$$;
revoke all on function public.admin_revoke_staff_invitation_v2(uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function public.admin_revoke_staff_invitation_v2(uuid,uuid,text)
  to service_role;

-- Preserve the original RPC signature for any already-deployed caller.
create or replace function public.admin_revoke_staff_invitation(
  p_invitation_id uuid, p_admin_id uuid, p_reason text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select public.admin_revoke_staff_invitation_v2(
    p_invitation_id, p_admin_id, p_reason
  );
$$;
revoke all on function public.admin_revoke_staff_invitation(uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function public.admin_revoke_staff_invitation(uuid,uuid,text)
  to service_role;


create or replace function public.admin_list_staff_invitations(p_admin_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_results jsonb;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = p_admin_id and p.role = 'admin'
  ) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', i.id,
        'user_id', i.user_id,
        'email', i.email,
        'role', i.role,
        'status', i.status,
        'invited_at', i.invited_at,
        'expires_at', i.expires_at,
        'accepted_at', i.accepted_at,
        'revoked_at', i.revoked_at,
        'revoke_reason', i.revoke_reason,
        'account_was_existing', i.account_was_existing
      )
      order by i.invited_at desc
    ),
    '[]'::jsonb
  ) into v_results
  from newsroom_security.staff_invitations i;

  return v_results;
end;
$$;
revoke all on function public.admin_list_staff_invitations(uuid)
  from public, anon, authenticated;
grant execute on function public.admin_list_staff_invitations(uuid)
  to service_role;

commit;
