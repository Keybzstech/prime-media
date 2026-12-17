-- Prime Media: Editorial revision privilege hardening.
-- Preserve administrator read access and PostgreSQL ownership.
-- Prevent application roles from truncating or restructuring history.

BEGIN;

REVOKE TRUNCATE, TRIGGER, REFERENCES
ON TABLE public.newsroom_editorial_revisions
FROM authenticated, service_role;

COMMIT;