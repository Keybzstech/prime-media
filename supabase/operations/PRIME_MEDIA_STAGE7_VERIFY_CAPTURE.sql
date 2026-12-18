-- Read-only audit; safe to run. Does not reveal article text or secrets.
select q.source_name,q.research_status,q.full_text_permission,
 length(q.research_evidence->'primary_source'->>'text') as captured_characters,
 q.research_evidence->'primary_source'->>'capture_status' as capture_status,
 q.research_evidence->'primary_source'->>'word_count' as captured_words,
 q.research_evidence->'primary_source'->>'captured_paragraphs' as captured_paragraphs,
 q.research_attempted_at,q.research_next_attempt_at
from public.newsroom_ingestion_queue q
where q.id in ('5f04a4c0-bd47-4242-9b4e-96acb157cbf5','54b96484-aead-4eb4-bd24-aeb7fe7c2e8d','700729c3-d1ff-45e6-b998-2e71cf743c6c')
order by captured_characters desc;
