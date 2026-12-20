# Prime Media — Production SQL update record

Supabase project: `lmvvilcrnbjezzltgegz`

Applied directly on 20 December 2026:

1. `20261220173432_prime_media_command_managed_publisher_rights_production`
2. `20261220173452_prime_media_enforce_command_rights_in_research_and_media_gates`

## Database capabilities now active

- `public.newsroom_publisher_rights_command(uuid,text,text,timestamptz)` — administrator command RPC. Requires an active authenticated account and `profiles.role = 'admin'`.
- `public.newsroom_publisher_rights_audit` — records administrator/system actor, publisher, command, permission, old/new state, optional licence label, expiry and timestamp.
- `public.expire_publisher_rights_permissions()` — expires command-managed permissions and linked image grants. Scheduled every minute by `pg_cron`.
- `newsroom_news_sources` — adds separate content reuse, rights management mode, optional licence label and expiry fields. Existing flags are preserved.
- `newsroom_verified_media` — supports optional licence fields, linked publisher source, admin-command image permission and expiry.
- `private.pm_auto_research_gate`, `private.pm_trusted_payload`, `private.pm_verified_media_metadata_ok` and `private.pm_article_row_publication_ready` — enforce active command permissions without requiring proof documents or fabricated rights references.

## Supported commands

`ENABLE_FEED_INTAKE`, `DISABLE_FEED_INTAKE`, `GRANT_CONTENT_REUSE`, `REVOKE_CONTENT_REUSE`, `GRANT_FULL_TEXT_RESEARCH`, `REVOKE_FULL_TEXT_RESEARCH`, `GRANT_IMAGE_REUSE`, `REVOKE_IMAGE_REUSE`, `GRANT_COMMERCIAL_REUSE`, `REVOKE_COMMERCIAL_REUSE`, `REVOKE_ALL`.

Example RPC call (not executed):

```sql
select public.newsroom_publisher_rights_command(
  '<publisher-source-uuid>',
  'GRANT_FULL_TEXT_RESEARCH',
  null,
  now() + interval '30 days'
);
```

Use `NULL` for the optional licence label. No document or licence URL is required. A command records internal operational permission, not independent legal verification.

## Live verification

- Both migrations are present in Supabase migration history.
- RPC is executable by `authenticated`, not `anon` or `PUBLIC`.
- Expiry worker cron is active every minute.
- Existing published article remains public and passes readiness.
- Two independent corroborating publishers and at least 300 qualifying evidence words remain required.
- Public RSS wire remains disabled.
- Zero publishers have been granted new command-managed permissions.
