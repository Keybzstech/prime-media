-- Production operation record. Already applied to lmvvilcrnbjezzltgegz on 19 December 2026 EAT.
-- Requires news-article-research v62+ with the Mongabay page/rights gate.
INSERT INTO public.newsroom_news_sources
(name,feed_url,source_homepage,source_type,usage_permission,attribution_required,enabled,notes,public_wire_enabled,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,rights_status,rights_reference,research_priority)
SELECT 'Mongabay Africa - Research only','https://news.mongabay.com/feed/?location=africa&s=&type=post','https://news.mongabay.com','rss','approved',true,true,'Publisher CC BY-ND 4.0 policy verified. Research references only; individual environmental news path, canonical, visible original byline and policy link required; recognizable third-party or restricted license material excluded. Human rights and independence verification required. No republication, public wire or image rights granted.',false,true,false,false,'partial','https://news.mongabay.com/copyright/creative-commons/',15
WHERE NOT EXISTS (SELECT 1 FROM public.newsroom_news_sources WHERE feed_url='https://news.mongabay.com/feed/?location=africa&s=&type=post' OR lower(name)='mongabay africa - research only')
RETURNING id,name,enabled,rights_status,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed;
