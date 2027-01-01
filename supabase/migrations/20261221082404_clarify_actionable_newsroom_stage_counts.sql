-- RECONSTRUCTED SOURCE ONLY. The live project records this version, but this exact SQL body was not present in the supplied archive.
-- Recover and compare the original production migration before any replay or release.
create or replace function public.prime_newsroom_stage_counts()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.prime_newsroom_is_admin()
     and not public.prime_newsroom_has_delegation('can_view_all_tasks') then
    raise exception 'Newsroom dashboard permission required' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'discovered', count(*),
    'research_pending', count(*) filter(where research_status='pending'),
    'research_ready',count(*) filter(where research_status='candidate_ready' and published_article_id is null),
    'research_held', count(*) filter(where research_status='held'),
    'preparation_queued', count(*) filter(where editorial_auto_status='queued' and review_status='pending' and rewritten_draft is null and research_status='candidate_ready'),
    'preparation_waiting_research', count(*) filter(where editorial_auto_status='queued' and review_status='pending' and rewritten_draft is null and research_status <> 'candidate_ready'),
    'preparation_retry', count(*) filter(where editorial_auto_status='retry' and review_status='pending' and rewritten_draft is null),
    'preparation_held', count(*) filter(where editorial_auto_status='held' and review_status='pending' and rewritten_draft is null),
    'drafted', count(*) filter(where rewritten_draft is not null and published_article_id is null),
    'awaiting_review',count(*) filter(where review_status='pending' and rewritten_draft is not null and published_article_id is null),
    'approved_unconverted', count(*) filter(where review_status='approved' and published_article_id is null),
    'linked', count(*) filter(where published_article_id is not null),
    'rejected', count(*) filter(where review_status='rejected')
  ) into result from public.newsroom_ingestion_queue;

  return result
    || (select jsonb_build_object('website_drafts', count(*) filter(where status='draft'), 'published', count(*) filter(where status='published')) from public.articles)
    || (select jsonb_build_object('scheduled', count(*) filter(where status='scheduled'), 'website_review', count(*) filter(where status='pending_review'), 'website_approved', count(*) filter(where status='approved')) from public.article_editorial_workflow)
    || (select jsonb_build_object('qwen_queued', count(*) filter(where status='queued'), 'qwen_processing', count(*) filter(where status='processing'), 'qwen_failed', count(*) filter(where status='failed')) from private.local_ai_jobs);
end;
$$;
revoke all on function public.prime_newsroom_stage_counts() from public,anon;
grant execute on function public.prime_newsroom_stage_counts() to authenticated;
