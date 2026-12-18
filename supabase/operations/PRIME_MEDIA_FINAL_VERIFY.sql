-- Read-only production check. Never returns secrets, source bodies or device tokens.
select automation_enabled,approval_mode,publishing_mode,editorial_auto_enabled,
  ai_primary_provider,ai_primary_model,ai_fallback_enabled,require_featured_image,
  last_editorial_run_at,last_editorial_run_status,last_scheduled_fetch_at
from public.newsroom_automation_settings;

select count(*) filter(where review_status='pending' and published_article_id is null) pending,
  count(*) filter(where review_status='pending' and published_article_id is null and research_status='candidate_ready') evidence_ready,
  count(*) filter(where review_status='pending' and published_article_id is null and rewritten_draft is not null) prepared,
  count(*) filter(where review_status='pending' and published_article_id is null and rewritten_draft is not null and selected_media_id is not null) prepared_with_image,
  count(*) filter(where review_status='pending' and published_article_id is null and research_evidence->'primary_source'->>'capture_status'='visible_body_captured') visible_body_captures
from public.newsroom_ingestion_queue;

select name,enabled,rights_status,full_text_research_allowed,
  commercial_republication_allowed,image_reuse_allowed,public_wire_enabled
from public.newsroom_news_sources where full_text_research_allowed;

select source_name,research_status,full_text_permission,image_permission,
  length(research_evidence->'primary_source'->>'text') captured_characters,
  research_evidence->'primary_source'->>'word_count' captured_words,
  research_evidence->'primary_source'->>'captured_paragraphs' captured_blocks,
  research_evidence->'primary_source'->>'capture_status' capture_status,
  research_attempted_at
from public.newsroom_ingestion_queue
where review_status='pending' and published_article_id is null
  and research_evidence->'primary_source'->>'capture_status'='visible_body_captured'
order by research_attempted_at desc;

select count(*) filter(where active) active_workers,
  count(*) filter(where active and last_seen_at>now()-interval '5 minutes') online_workers,
  max(last_seen_at) latest_contact
from private.local_ai_workers;
select model,status,count(*) jobs,max(completed_at) latest_completion from private.local_ai_jobs group by 1,2;
select created_at,run_type,status,attempted,drafted,held,error_count
from public.newsroom_automation_run_log order by created_at desc limit 8;
