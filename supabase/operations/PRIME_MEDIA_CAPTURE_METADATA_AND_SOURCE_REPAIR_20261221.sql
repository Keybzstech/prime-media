-- Repair only metadata from a matching, already saved research response.
-- Preserve old evidence and leave every research/publication/rights field unchanged.
with eligible as materialized (
 select q.id,q.source_id,q.research_status,q.research_evidence,q.updated_at,
        (q.research_evidence->'primary_source') || jsonb_build_object(
          'capture_status',q.research_evidence->'research_summary'->>'primary_capture_status',
          'author',nullif(btrim(q.research_evidence->'original_source'->>'author'),''),
          'author_status',case when nullif(btrim(q.research_evidence->'original_source'->>'author'),'') is null then 'unrecorded' else 'captured' end,
          'published_at',q.research_evidence->'original_source'->>'published_at',
          'metadata_version',1,'metadata_provenance','stored original_source and research_summary',
          'retrieved_at',q.research_attempted_at
        ) as primary_repaired
 from public.newsroom_ingestion_queue q join public.newsroom_news_sources s on s.id=q.source_id
 where q.review_status='pending' and q.research_status='held' and q.full_text_permission='not_approved'
   and q.published_article_id is null and q.rewritten_draft is null
   and q.research_evidence->>'function_version' in ('34-strict-corroboration-source-photo-reference','35-strict-corroboration-retained-evidence')
   and q.research_evidence->'research_summary'->>'gate'='held'
   and q.research_evidence->'research_summary'->>'primary_authorized'='true'
   and q.research_evidence->'research_summary'->>'primary_capture_status'='visible_body_captured'
   and q.research_evidence->'primary_source'->>'evidence_type'='authorized_primary_article_text'
   and q.research_evidence->'primary_source'->>'capture_status' is null
   and q.research_evidence->'primary_source'->>'source_id'=q.source_id::text
   and q.research_evidence->'primary_source'->>'url'=q.original_url
   and q.research_evidence->>'original_url'=q.original_url
   and q.research_evidence->'primary_source'->>'title'=q.research_evidence->'original_source'->>'title'
   and q.research_evidence->'primary_source'->>'published_at'=q.research_evidence->'original_source'->>'published_at'
   and nullif(btrim(q.research_evidence->'original_source'->>'published_at'),'') is not null
   and nullif(btrim(q.research_evidence->'primary_source'->>'text'),'') is not null
   and q.research_evidence->'sources'->0=q.research_evidence->'primary_source'
   and q.research_attempted_at is not null
   and s.enabled and s.usage_permission='approved' and s.full_text_research_allowed
   and s.rights_status in ('approved','partial')
   and (s.rights_expires_at is null or s.rights_expires_at>now())
   and (s.rights_management_mode='admin_command' or nullif(btrim(s.rights_reference),'') is not null)
   and regexp_replace(lower(split_part(q.original_url,'/',3)),'^www\.','')=regexp_replace(lower(split_part(s.source_homepage,'/',3)),'^www\.','')
 for update of q skip locked
), archived as (
 insert into public.newsroom_research_evidence_archive(queue_id,source_id,prior_research_status,research_evidence,archive_reason)
 select id,source_id,research_status,research_evidence,'Preserved before exact captured-primary metadata repair on 2026-12-21.'
 from eligible returning queue_id
), repaired as (
 update public.newsroom_ingestion_queue q
 set research_evidence=jsonb_set(jsonb_set(q.research_evidence,'{primary_source}',e.primary_repaired),'{sources,0}',e.primary_repaired),updated_at=now()
 from eligible e join archived a on a.queue_id=e.id
 where q.id=e.id and q.updated_at is not distinct from e.updated_at
 returning q.id
)
select (select count(*) from eligible) eligible,(select count(*) from archived) archived,(select count(*) from repaired) repaired;

-- Register independently documented additional research-only source. Safe to rerun.
insert into public.newsroom_news_sources(name,feed_url,source_homepage,source_type,usage_permission,attribution_required,enabled,notes,public_wire_enabled,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,rights_status,rights_reference,rights_verified_at,research_priority,content_reuse_allowed,rights_management_mode,rights_license_label)
values ('GroundUp South Africa - Research only','https://groundup.org.za/sitenews/rss/','https://groundup.org.za/','rss','approved',true,true,'Official news RSS: https://groundup.org.za/feeds/. Research and factual corroboration only. Publisher policy permits specified original articles to be republished unmodified with author and publisher credit; individual terms must be checked. No blanket text, derivative or photo reuse is granted.','false',true,false,false,'partial','https://groundup.org.za/publish/',now(),65,false,'legacy','none')
on conflict(feed_url) do nothing returning name,enabled,full_text_research_allowed,content_reuse_allowed,image_reuse_allowed;
