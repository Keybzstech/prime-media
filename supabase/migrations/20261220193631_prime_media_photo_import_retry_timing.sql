ALTER TABLE public.newsroom_ingestion_queue
  ADD COLUMN IF NOT EXISTS photo_import_retry_at timestamptz;

CREATE INDEX IF NOT EXISTS newsroom_ingestion_photo_import_retry_idx
  ON public.newsroom_ingestion_queue (photo_import_retry_at)
  WHERE selected_media_id IS NULL
    AND published_article_id IS NULL
    AND rewritten_draft IS NOT NULL;