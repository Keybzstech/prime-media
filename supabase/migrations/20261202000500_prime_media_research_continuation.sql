BEGIN;
ALTER TABLE public.newsroom_ingestion_queue
 ADD COLUMN IF NOT EXISTS research_evidence jsonb,
 ADD COLUMN IF NOT EXISTS research_attempted_at timestamptz,
 ADD COLUMN IF NOT EXISTS research_status text NOT NULL DEFAULT 'pending';
-- Evidence is not approval; existing publication safeguards remain unchanged.
NOTIFY pgrst, 'reload schema';
COMMIT;
