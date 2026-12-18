-- Run only after news-article-research version 59+ with the SciDev article-specific gate is deployed.
-- Research-only source. No public wire, commercial republication, or image reuse permission.
INSERT INTO public.newsroom_news_sources
(name,feed_url,source_homepage,source_type,usage_permission,attribution_required,enabled,notes,public_wire_enabled,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,rights_reference,research_priority)
SELECT 'SciDev.Net - Research only','https://www.scidev.net/global/global_rss.xml','https://www.scidev.net','rss','approved',true,true,'Research references only. Official CC Attribution terms reviewed; article-level republication notice and author required by research function. News reports only; exclude opinion, sponsored content, and other kinds. Human editorial review required; no image permission.','false',true,false,false,'https://www.scidev.net/global/content/policies.html',20
WHERE NOT EXISTS (SELECT 1 FROM public.newsroom_news_sources WHERE feed_url='https://www.scidev.net/global/global_rss.xml' OR lower(name)='scidev.net - research only');

