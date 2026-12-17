BEGIN;

DO $patch$
DECLARE
    v_definition text;

    v_anchor text := 'IF TG_OP = ''INSERT'' THEN';

    v_replacement text := $branch$

    -- Permit only explicitly authorized trusted-source scheduling.
    IF NEW.status = 'scheduled'
       AND auth.role() = 'service_role'
       AND NEW.reviewed_by IS NULL
       AND NEW.reviewed_at IS NULL
       AND NEW.scheduled_at IS NOT NULL
       AND NEW.approved_content_hash IS NOT NULL
    THEN
        IF TG_OP = 'UPDATE' THEN
            v_previous_status := OLD.status;
        ELSE
            v_previous_status := NULL;
        END IF;

        IF (v_previous_status IS NULL
            OR v_previous_status = 'draft')
           AND EXISTS (
               SELECT 1
               FROM public.articles a
               JOIN public.newsroom_system_publication_approvals sa
                   ON sa.article_id = a.id::text
               WHERE a.id::text = NEW.article_id
                 AND a.status = 'draft'
                 AND sa.policy_version =
                     'trusted-source-attribution-v1'
                 AND sa.revoked_at IS NULL
                 AND sa.content_hash =
                     NEW.approved_content_hash
                 AND sa.content_hash =
                     public.newsroom_article_content_hash(a)
                 AND private.pm_trusted_approval_current(
                     a,
                     sa.evidence,
                     sa.source_queue_id
                 )
           )
        THEN
            RETURN NEW;
        END IF;
    END IF;

    IF TG_OP = 'INSERT' THEN
$branch$;

BEGIN

    SELECT pg_get_functiondef(
        'public.newsroom_stamp_editorial_approval()'::regprocedure
    )
    INTO v_definition;

    IF v_definition IS NULL
       OR strpos(
           v_definition,
           'Create a draft and use editorial approval first'
       ) = 0
    THEN
        RAISE EXCEPTION
            'Unexpected editorial approval function definition';
    END IF;

    IF (
        length(v_definition) -
        length(replace(v_definition, v_anchor, ''))
    ) / length(v_anchor) <> 1
    THEN
        RAISE EXCEPTION
            'Unexpected editorial approval trigger structure';
    END IF;

    EXECUTE replace(
        v_definition,
        v_anchor,
        v_replacement
    );

END;
$patch$;

NOTIFY pgrst, 'reload schema';

COMMIT;