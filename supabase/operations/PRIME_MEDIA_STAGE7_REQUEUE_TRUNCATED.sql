-- Already executed in production. Retains existing evidence and review state.
-- Only legacy 7,000-character captures on authorized, held, undrafted rows.
with eligible as (
 select q.id
 from public.newsroom_ingestion_queue q
 join public.newsroom_news_sources s on s.id=q.source_id
 where q.review_status='pending' and q.published_article_id is null
 and q.rewritten_draft is null and q.research_status='held'
 and q.research_editorial_done=false
 and length(q.research_evidence->'primary_source'->>'text')=7000
 and coalesce(q.research_evidence->'primary_source'->>'capture_status','')=''
 and s.enabled and s.usage_permission='approved'
 and s.rights_status in ('approved','partial')
 and s.full_text_research_allowed and length(trim(s.rights_reference))>0
)
update public.newsroom_ingestion_queue q
set research_next_attempt_at=now(),research_attempted_at=null
from eligible e where q.id=e.id and q.review_status='pending'
and q.published_article_id is null and q.rewritten_draft is null
and q.research_status='held' and q.research_editorial_done=false
returning q.id,q.source_name,length(q.research_evidence->'primary_source'->>'text') retained_chars,q.research_next_attempt_at;
