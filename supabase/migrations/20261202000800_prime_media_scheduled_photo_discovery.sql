begin;
alter table public.newsroom_ingestion_queue
 add column if not exists photo_discovery jsonb,
 add column if not exists photo_discovery_attempted_at timestamptz;
comment on column public.newsroom_ingestion_queue.photo_discovery is 'Unverified scheduled photograph metadata leads; not rights clearance, attachment or publication authorization.';
notify pgrst, 'reload schema';
commit;
