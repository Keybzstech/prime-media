
CREATE OR REPLACE FUNCTION public.newsroom_set_article_owner()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF current_user = 'authenticated' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Sign in to create an article' USING ERRCODE = '42501';
    END IF;

    NEW.author_id := coalesce(NEW.author_id, auth.uid());

    -- Human-authored submissions always enter the editorial Drafts workflow.
    -- They cannot be directly published or pre-scheduled at creation time.
    NEW.status := 'draft';
    NEW.is_public := false;
    NEW.published_at := NULL;
    NEW.scheduled_at := NULL;
  END IF;

  RETURN NEW;
END;
$function$;

-- Keep the automated newsroom enabled, with scheduled publication enabled.
UPDATE public.newsroom_automation_settings
SET automation_enabled = true,
    editorial_auto_enabled = true,
    approval_mode = 'automatic',
    publishing_mode = 'automatic',
    ai_fallback_enabled = false,
    ai_primary_provider = 'ollama',
    ai_primary_model = 'qwen2.5:3b',
    updated_at = now()
WHERE id = 1;

-- The existing every-minute due-publication scheduler is retained.
SELECT public.newsroom_publish_due_editorial() AS due_articles_published_now;
