BEGIN;

DO $repair$
DECLARE
    v_definition text;
    v_updated text;
BEGIN

    -- Repair UUID aggregate compatibility.
    SELECT pg_get_functiondef(
        'public.newsroom_assess_article_readiness(uuid)'::regprocedure
    )
    INTO v_definition;

    v_updated := replace(
        v_definition,
        'min(q.id)',
        'min(q.id::text)::uuid'
    );

    v_updated := replace(
        v_updated,
        'min(w.id)',
        'min(w.id::text)::uuid'
    );

    IF v_updated IS DISTINCT FROM v_definition THEN
        EXECUTE v_updated;
    END IF;

    -- Require a featured photograph for editorial readiness.
    SELECT pg_get_functiondef(
        'public.newsroom_check_editorial_readiness(uuid)'::regprocedure
    )
    INTO v_definition;

    IF strpos(v_definition, 'PM_REQUIRED_FEATURED_IMAGE') = 0 THEN

        IF strpos(
            v_definition,
            'v_ready := jsonb_array_length(v_issues) = 0;'
        ) = 0 THEN
            RAISE EXCEPTION
                'Unexpected readiness function definition';
        END IF;

        v_updated := replace(
            v_definition,
            'v_ready := jsonb_array_length(v_issues) = 0;',
            $patch$

    -- PM_REQUIRED_FEATURED_IMAGE

    IF COALESCE(
        btrim(v_work.featured_image_url), ''
    ) NOT LIKE 'https://%' THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'featured_image_url',
                'severity', 'blocking',
                'message',
                'A verified HTTPS featured photograph is required.'
            )
        );

    END IF;

    v_ready := jsonb_array_length(v_issues) = 0;

            $patch$
        );

        EXECUTE v_updated;

    END IF;

END;
$repair$;

NOTIFY pgrst, 'reload schema';

COMMIT;