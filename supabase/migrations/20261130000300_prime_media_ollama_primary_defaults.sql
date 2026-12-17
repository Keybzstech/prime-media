-- Prime Media AI provider defaults: local Ollama/Qwen first, cloud providers as optional fallbacks.
-- Additive, idempotent and safe for existing newsroom settings. No API key is stored in the database.

begin;

alter table public.newsroom_automation_settings
  add column if not exists ai_primary_provider text not null default 'ollama',
  add column if not exists ai_primary_model text not null default 'qwen2.5:3b',
  add column if not exists ai_fallback_enabled boolean not null default true,
  add column if not exists ai_fallback_order jsonb not null default '["openai","gemini"]'::jsonb;

-- New columns receive these defaults for existing rows. If an administrator
-- already configured any of these fields, retain that explicit choice.
update public.newsroom_automation_settings
set ai_primary_provider = 'ollama'
where ai_primary_provider is null or pg_catalog.btrim(ai_primary_provider) = '';

update public.newsroom_automation_settings
set ai_primary_model = 'qwen2.5:3b'
where ai_primary_model is null or pg_catalog.btrim(ai_primary_model) = '';

update public.newsroom_automation_settings
set ai_fallback_enabled = true
where ai_fallback_enabled is null;

update public.newsroom_automation_settings
set ai_fallback_order = '["openai","gemini"]'::jsonb
where ai_fallback_order is null;

-- If the fallback-order field already exists, preserve its existing database type
-- and explicit administrator order. Newly created rows use the JSONB default above.

comment on column public.newsroom_automation_settings.ai_primary_provider is
  'Primary editorial AI provider. Default is local Ollama; hosted fallbacks are optional.';
comment on column public.newsroom_automation_settings.ai_primary_model is
  'Default local model is qwen2.5:3b; each registered worker must have its selected model installed.';
comment on column public.newsroom_automation_settings.ai_fallback_enabled is
  'Enables configured fallback providers after the primary provider fails.';
comment on column public.newsroom_automation_settings.ai_fallback_order is
  'Ordered JSON array of fallback providers. Default: OpenAI then Gemini.';

commit;
