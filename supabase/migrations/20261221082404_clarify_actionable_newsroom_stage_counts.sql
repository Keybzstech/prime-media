-- Keep existing role guard and grants. Report actionable stages, not linked/published rows.
create or replace function public.prime_newsroom_stage_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
  mode text;
begin
  if not public.prime_newsroom_is_admin()
     and not public.prime_newsroom_has_delegation('can_view_all_tasks') then
    raise exception 'Newsroom dashboard permission required' using errcode='42501';
  end if;
  select publishing_mode into mode from public.newsroom_automation_settings where id=1;
  select jsonb_build_object(
    'discovered',count(*),
    'research_pending',count(*) filter(where research_status='pending' and published_article_id is null and review_status='pending'),
    'research_ready',count(*) filter(where research_status='candidate_ready' and published_article_id is null and review_status='pending'),
    'research_held',count(*) filter(where research_status='held' and published_article_id is null and review_status='pending'),
    'research_older',count(*) filter(where source_published_at<now()-interval '72 hours' and published_article_id is null and review_status='pending'),
    'preparation_queued',count(*) filter(where editorial_auto_status='queued' and review_status='pending' and rewritten_draft is null and published_article_id is null and
      (research_status='candidate_ready' or (mode='manual' and full_text_permission='approved' and length(trim(coalesce(source_full_text,'')))>=600))),
    'preparation_waiting_research',count(*) filter(where editorial_auto_status='queued' and review_status='pending' and rewritten_draft is null and published_article_id is null and
      not (research_status='candidate_ready' or (coalesce(mode,'')='manual' and full_text_permission='approved' and length(trim(coalesce(source_full_text,'')))>=600))),
    'preparation_retry',count(*) filter(where editorial_auto_status='retry' and review_status='pending' and rewritten_draft is null and published_article_id is null),
    'preparation_held',count(*) filter(where editorial_auto_status='held' and review_status='pending' and rewritten_draft is null and published_article_id is null),
    'drafted',count(*) filter(where rewritten_draft is not null and published_article_id is null and review_status='pending'),
    'awaiting_review',count(*) filter(where review_status='pending' and rewritten_draft is not null and published_article_id is null),
    'approved_unconverted',count(*) filter(where review_status='approved' and published_article_id is null),
    'linked',count(*) filter(where published_article_id is not null),
    'rejected',count(*) filter(where review_status='rejected')
  ) into result from public.newsroom_ingestion_queue;
  return result
    || (select jsonb_build_object('website_drafts',count(*) filter(where status='draft'),'published',count(*) filter(where status='published' and is_public is true)) from public.articles)
    || (select jsonb_build_object('scheduled',count(*) filter(where status='scheduled'),'website_review',count(*) filter(where status='pending_review'),'website_approved',count(*) filter(where status='approved')) from public.article_editorial_workflow)
    || (select jsonb_build_object('qwen_queued',count(*) filter(where status='queued'),'qwen_processing',count(*) filter(where status='processing'),'qwen_failed',count(*) filter(where status='failed')) from private.local_ai_jobs);
end;
$$;
revoke all on function public.prime_newsroom_stage_counts() from public,anon;
grant execute on function public.prime_newsroom_stage_counts() to authenticated;
