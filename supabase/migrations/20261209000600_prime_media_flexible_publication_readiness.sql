BEGIN;

DO $patch$
DECLARE
    d text;
    anchor text;
    replacement text;
BEGIN

    SELECT pg_get_functiondef(
        'public.newsroom_block_direct_publication()'::regprocedure
    ) INTO d;

    IF d IS NULL THEN
        RAISE EXCEPTION 'Publication guard not found';
    END IF;

    IF strpos(d, 'v_trusted_automation') > 0 THEN
        RAISE EXCEPTION 'Trusted-source repair already installed';
    END IF;

    -- Add a dedicated trusted-source authorization flag.
    anchor := 'v_plain_body text;';

    IF (length(d) - length(replace(d, anchor, '')))
       / length(anchor) <> 1
    THEN
        RAISE EXCEPTION 'Unexpected publication guard declaration';
    END IF;

    d := replace(
        d,
        anchor,
        'v_plain_body text; v_trusted_automation boolean := false;'
    );

    -- Check system authorization before applying legacy content rules.
    anchor := 'IF v_word_count < 100 THEN';

    IF (length(d) - length(replace(d, anchor, '')))
       / length(anchor) <> 1
    THEN
        RAISE EXCEPTION 'Unexpected word-count guard';
    END IF;

    replacement := $branch$

    IF v_workflow_status = 'scheduled'
       AND v_scheduled_at IS NOT NULL
       AND v_scheduled_at <= now()
    THEN

        SELECT EXISTS (
            SELECT 1
            FROM public.newsroom_system_publication_approvals sa
            JOIN public.article_editorial_workflow w
                ON w.article_id = sa.article_id
            WHERE sa.article_id = NEW.id::text
              AND sa.policy_version = 'trusted-source-attribution-v1'
              AND sa.revoked_at IS NULL
              AND w.status = 'scheduled'
              AND w.reviewed_by IS NULL
              AND w.reviewed_at IS NULL
              AND w.approved_content_hash = sa.content_hash
              AND sa.content_hash =
                  public.newsroom_article_content_hash(NEW)
              AND private.pm_trusted_approval_current(
                  NEW,
                  sa.evidence,
                  sa.source_queue_id
              )
        ) INTO v_trusted_automation;

    END IF;

    -- Trusted-source briefs retain content integrity checks,
    -- but do not require artificial expansion to 100 words.
    IF v_word_count < 100
       AND NOT v_trusted_automation
    THEN
$branch$;

    d := replace(d, anchor, replacement);

    -- Independent editorial verification remains mandatory
    -- for imported articles outside the trusted-source route.
    anchor := 'IF v_imported THEN';

    IF (length(d) - length(replace(d, anchor, '')))
       / length(anchor) <> 1
    THEN
        RAISE EXCEPTION 'Unexpected imported article guard';
    END IF;

    d := replace(
        d,
        anchor,
        'IF v_imported AND NOT v_trusted_automation THEN'
    );

    EXECUTE d;

END;
$patch$;

NOTIFY pgrst, 'reload schema';

COMMIT;