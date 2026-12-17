begin;

-- Central server-side permission for the newsroom media library and image
-- import/search Edge Functions. Admins retain full access. Editors need an
-- active editorial edit/review permission. Subadmins need BOTH an Admin-
-- granted staff-permission delegation and the specific edit-article grant.
create or replace function public.prime_media_can_manage_images()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text;
begin
  if auth.uid() is null or not coalesce(public.newsroom_account_is_active(), false) then
    return false;
  end if;

  select p.role::text into v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_role = 'admin' then
    return true;
  elsif v_role = 'editor' then
    return public.newsroom_has_permission('edit_articles')
      or public.newsroom_has_permission('review_articles');
  elsif v_role = 'subadmin' then
    return public.prime_newsroom_has_delegation('can_manage_staff_permissions')
      and public.prime_newsroom_has_delegation('can_grant_edit_articles');
  end if;

  return false;
end;
$function$;

revoke all on function public.prime_media_can_manage_images() from public, anon;
grant execute on function public.prime_media_can_manage_images() to authenticated, service_role;

-- The media table and bucket are existing production resources. These additive
-- policies preserve existing rows and storage paths while allowing only the
-- centrally authorised newsroom roles to manage records and objects.
alter table public.newsroom_verified_media enable row level security;
drop policy if exists prime_media_authorized_select on public.newsroom_verified_media;
drop policy if exists prime_media_authorized_insert on public.newsroom_verified_media;
drop policy if exists prime_media_authorized_update on public.newsroom_verified_media;
drop policy if exists prime_media_authorized_delete on public.newsroom_verified_media;

create policy prime_media_authorized_select
  on public.newsroom_verified_media for select to authenticated
  using (public.prime_media_can_manage_images());
create policy prime_media_authorized_insert
  on public.newsroom_verified_media for insert to authenticated
  with check (public.prime_media_can_manage_images());
create policy prime_media_authorized_update
  on public.newsroom_verified_media for update to authenticated
  using (public.prime_media_can_manage_images())
  with check (public.prime_media_can_manage_images());
create policy prime_media_authorized_delete
  on public.newsroom_verified_media for delete to authenticated
  using (public.prime_media_can_manage_images());

-- The bucket remains public for article delivery. These policies govern
-- authenticated object writes/deletes, not public article image reads.
drop policy if exists prime_media_authorized_storage_select on storage.objects;
drop policy if exists prime_media_authorized_storage_insert on storage.objects;
drop policy if exists prime_media_authorized_storage_update on storage.objects;
drop policy if exists prime_media_authorized_storage_delete on storage.objects;
create policy prime_media_authorized_storage_select
  on storage.objects for select to authenticated
  using (bucket_id = 'news-images' and public.prime_media_can_manage_images());
create policy prime_media_authorized_storage_insert
  on storage.objects for insert to authenticated
  with check (bucket_id = 'news-images' and public.prime_media_can_manage_images());
create policy prime_media_authorized_storage_update
  on storage.objects for update to authenticated
  using (bucket_id = 'news-images' and public.prime_media_can_manage_images())
  with check (bucket_id = 'news-images' and public.prime_media_can_manage_images());
create policy prime_media_authorized_storage_delete
  on storage.objects for delete to authenticated
  using (bucket_id = 'news-images' and public.prime_media_can_manage_images());

comment on function public.prime_media_can_manage_images() is
  'Authoritative permission check for Prime Media image discovery, media library and image import. Writers are excluded unless the permission model is explicitly extended.';

commit;
notify pgrst, 'reload schema';
