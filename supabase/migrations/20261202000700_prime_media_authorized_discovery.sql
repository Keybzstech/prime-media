begin;
alter table public.newsroom_ingestion_queue
 add column if not exists research_editorial_done boolean not null default false,
 add column if not exists research_editorial_due_at timestamptz,
 add column if not exists research_editorial_error text;
create or replace function public.newsroom_save_researched_editorial_candidate(p_queue_id uuid,p_evidence jsonb,p_headline text,p_body text,p_notes text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare q public.newsroom_ingestion_queue%rowtype; v_id uuid; v_citations jsonb;
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
 select * into q from public.newsroom_ingestion_queue where id=p_queue_id for update;
 if not found or q.review_status <> 'pending' or q.published_article_id is not null or q.rewritten_draft is null or q.research_status <> 'candidate_ready' or q.research_evidence is distinct from p_evidence then raise exception 'Research candidate changed or unavailable'; end if;
 if not exists(select 1 from public.newsroom_news_sources s where s.id=q.source_id and s.enabled and s.usage_permission='approved') then raise exception 'Source no longer approved'; end if;
 select id into v_id from public.newsroom_editorial_work where queue_id=q.id limit 1;
 if found then update public.newsroom_ingestion_queue set research_editorial_done=true where id=q.id; return v_id; end if;
 if p_evidence->'research_summary'->>'gate' is distinct from 'ready' or jsonb_typeof(p_evidence->'sources') is distinct from 'array' then raise exception 'Invalid research evidence'; end if;
 if length(btrim(coalesce(p_headline,''))) < 12 or (select count(*) from regexp_matches(coalesce(p_body,''),'\S+','g')) < 100 then raise exception 'Draft incomplete'; end if;
 select jsonb_agg(jsonb_build_object('publisher',x->>'publisher','url',x->>'url','evidence_type',x->>'evidence_type')) into v_citations from jsonb_array_elements(p_evidence->'sources') x where x->>'url' like 'https://%' and (
   x->>'evidence_type'='approved_rss_excerpt' or (
     x->>'evidence_type'='authorized_article_text' and exists (
       select 1 from public.newsroom_news_sources s where s.id::text=x->>'source_id' and s.enabled and s.usage_permission='approved'
       and upper(coalesce(s.notes,'')) ~ '(^|[^A-Z0-9_])ARTICLE_RESEARCH_APPROVED([^A-Z0-9_]|$)'
       and coalesce(s.notes,'') ~* 'Rights evidence URL:[[:blank:]]*https://[^[:space:]]+'
       and regexp_replace(lower(split_part(s.source_homepage,'/',3)),'^www\.','')=regexp_replace(lower(split_part(x->>'url','/',3)),'^www\.','')
     )
   ));
 if exists (select 1 from jsonb_array_elements(p_evidence->'sources') x where x->>'evidence_type'='authorized_article_text' and not exists (
   select 1 from public.newsroom_news_sources s where s.id::text=x->>'source_id' and s.enabled and s.usage_permission='approved'
   and upper(coalesce(s.notes,'')) ~ '(^|[^A-Z0-9_])ARTICLE_RESEARCH_APPROVED([^A-Z0-9_]|$)'
   and coalesce(s.notes,'') ~* 'Rights evidence URL:[[:blank:]]*https://[^[:space:]]+'
   and regexp_replace(lower(split_part(s.source_homepage,'/',3)),'^www\.','')=regexp_replace(lower(split_part(x->>'url','/',3)),'^www\.','')
 )) then raise exception 'Research extraction authorization changed'; end if;
 if coalesce(jsonb_array_length(v_citations),0)<2 then raise exception 'Independent research citations required'; end if;
 insert into public.newsroom_editorial_work(queue_id,headline,body,summary,category,seo_title,seo_description,slug,verification_notes,source_citations,facts_checked,rights_checked,attribution_checked,image_checked,editorial_status)
 values(q.id,left(p_headline,180),p_body,left(p_body,500),'World',left(p_headline,100),left(p_body,200),'story-'||q.id::text,'Unverified research-based draft. Check all claims and assign correct category. '||coalesce(p_notes,''),v_citations,false,false,false,false,'editing') returning id into v_id;
 update public.newsroom_ingestion_queue set research_editorial_done=true,research_editorial_error=null,research_editorial_due_at=null where id=q.id;
 return v_id;
end; $$;
revoke all on function public.newsroom_save_researched_editorial_candidate(uuid,jsonb,text,text,text) from public,anon,authenticated;
grant execute on function public.newsroom_save_researched_editorial_candidate(uuid,jsonb,text,text,text) to service_role;
notify pgrst,'reload schema';
commit;
