BEGIN;

GRANT UPDATE
ON TABLE public.newsroom_ingestion_queue
TO service_role;

COMMIT;
