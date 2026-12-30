-- Public news navigation must contain exclusively Prime Media articles.
-- Private RSS collection and research permissions remain unchanged.
UPDATE public.newsroom_news_sources SET public_wire_enabled=false WHERE public_wire_enabled IS TRUE;
ALTER TABLE public.newsroom_news_sources ADD CONSTRAINT prime_media_internal_public_news_only CHECK (public_wire_enabled IS NOT TRUE);
