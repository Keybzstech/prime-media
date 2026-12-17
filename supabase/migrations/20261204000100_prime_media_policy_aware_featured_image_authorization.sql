-- Prime Media: align automated authorization with configurable featured-image policy.
-- Forward-only and fail-closed: the current policy defaults to requiring an image.
-- Image editing, licence metadata and a featured image are not universal requirements.
-- A verified image URL, when supplied, must be HTTPS. Source/content rights remain separate.
begin;

do $repair$
declare
  v_def text;
  v_new text;
  v_old_trigger text := $old$
     OR w.image_checked IS DISTINCT FROM TRUE
     OR w.revision < 2
     OR nullif(btrim(w.featured_image_url), '') IS NULL
     OR w.featured_image_url NOT LIKE 'https://%'
     OR nullif(btrim(w.featured_image_alt), '') IS NULL
     OR nullif(btrim(w.featured_image_credit), '') IS NULL
     OR nullif(btrim(w.featured_image_license), '') IS NULL THEN
    RAISE EXCEPTION 'System publication requires fully verified editorial and featured-image readiness';
$old$;
  v_new_trigger text := $new$
     OR w.image_checked IS DISTINCT FROM TRUE
     OR w.revision < 2
     OR (
       coalesce((select require_featured_image
                 from public.newsroom_automation_settings
                 where id = 1), true)
       AND (
         nullif(btrim(w.featured_image_url), '') IS NULL
         OR w.featured_image_url NOT LIKE 'https://%'
       )
     )
     OR (
       nullif(btrim(w.featured_image_url), '') IS NOT NULL
       AND w.featured_image_url NOT LIKE 'https://%'
     ) THEN
    RAISE EXCEPTION 'System publication does not satisfy the configured featured-image policy';
$new$;
  v_old_authorizer text := $old$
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
$old$;
  v_new_authorizer text := $new$
     or not v_work.image_checked
     or length(btrim(v_work.headline)) < 12
     or length(btrim(v_work.body)) < 250
     or length(btrim(v_work.seo_title)) < 12
     or length(btrim(v_work.seo_description)) < 60
     or length(btrim(v_work.verification_notes)) < 20
     or jsonb_typeof(v_work.source_citations) is distinct from 'array'
     or jsonb_array_length(v_work.source_citations) < 2
     or (
       coalesce((select require_featured_image
                 from public.newsroom_automation_settings
                 where id = 1), true)
       and (
         nullif(btrim(v_work.featured_image_url), '') is null
         or v_work.featured_image_url not like 'https://%'
       )
     )
     or (
       nullif(btrim(v_work.featured_image_url), '') is not null
       and v_work.featured_image_url not like 'https://%'
     ) then
    raise exception 'Editorial work has not passed the configured publication readiness requirements.';
$new$;
begin
  -- Patch the active system-approval trigger function only if its known source
  -- definition is present. Abort rather than silently applying a partial repair.
  select pg_get_functiondef('public.newsroom_validate_system_publication_approval_rights()'::regprocedure)
    into v_def;
  if position(v_old_trigger in v_def) = 0 then
    raise exception 'Expected system-approval trigger definition not found; inspect deployed function before applying this migration.';
  end if;
  v_new := replace(v_def, v_old_trigger, v_new_trigger);
  if v_new = v_def then
    raise exception 'System-approval trigger policy replacement produced no change.';
  end if;
  execute v_new;

  -- Patch the service-role-only automated authorizer. Preserve all other
  -- evidence, source-rights, workflow, hash and authorization checks.
  select pg_get_functiondef(
    'public.newsroom_authorize_automated_publication(text,uuid,text,jsonb,timestamp with time zone)'::regprocedure
  ) into v_def;
  if position(v_old_authorizer in v_def) = 0 then
    raise exception 'Expected automated authorizer definition not found; inspect deployed function before applying this migration.';
  end if;
  v_new := replace(v_def, v_old_authorizer, v_new_authorizer);
  if v_new = v_def then
    raise exception 'Automated authorizer policy replacement produced no change.';
  end if;
  execute v_new;
end
$repair$;

comment on column public.newsroom_automation_settings.require_featured_image is
  'When true, a secure HTTPS featured image is required for publication. When false, missing featured image is allowed. Image editing and licence metadata are not universal blockers; source rights and editorial evidence checks remain mandatory.';

notify pgrst, 'reload schema';
commit;
