-- The Prime Media: optional media-library descriptive/rights metadata.
-- The photograph title, storage object, hash, dimensions and creator remain required.
-- Publication readiness is enforced later by the editorial readiness workflow.

begin;

do $$
declare
  v_column text;
  v_optional_columns text[] := array[
    'original_url',
    'source_page',
    'credit',
    'licence',
    'licence_url',
    'alt_text',
    'caption'
  ];
begin
  if to_regclass('public.newsroom_verified_media') is null then
    raise exception 'public.newsroom_verified_media does not exist. Apply the original media-library schema before this migration.';
  end if;

  foreach v_column in array v_optional_columns loop
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'newsroom_verified_media'
        and column_name = v_column
    ) then
      execute format(
        'alter table public.newsroom_verified_media alter column %I drop not null',
        v_column
      );
    end if;
  end loop;
end
$$;

comment on table public.newsroom_verified_media is
  'Registered image objects. Descriptive and rights metadata may be null at upload; publication readiness must be checked before use.';

commit;
