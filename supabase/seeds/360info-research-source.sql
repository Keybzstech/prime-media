-- Verified publisher source registration (article-specific approval remains required).
-- 360info's official publisher guidance: https://360info.org/about-us/what-we-do/
-- Research-only. No automatic republication, public headline wire, or image reuse.
INSERT INTO public.newsroom_news_sources
  (name,feed_url,source_homepage,source_type,usage_permission,attribution_required,enabled,notes,public_wire_enabled,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,rights_status,rights_reference,rights_verified_at,research_priority)
SELECT '360info - Research only','https://360info.org/feed/','https://360info.org/','rss','approved',true,true,
  'Publisher CC BY 4.0 policy verified; individual article canonical URL, visible named author and original CC BY 4.0 publisher notice required. Exclude recognizable third-party, restrictive or sponsored content. Internal research reference only; no automatic republication, public wire or image rights granted.',
  false,true,false,false,'partial','https://360info.org/about-us/what-we-do/',now(),45
WHERE NOT EXISTS (SELECT 1 FROM public.newsroom_news_sources WHERE lower(feed_url)='https://360info.org/feed/' OR lower(trim(trailing '/' from source_homepage))='https://360info.org')
RETURNING id,name,enabled,full_text_research_allowed,commercial_republication_allowed,image_reuse_allowed,public_wire_enabled;
