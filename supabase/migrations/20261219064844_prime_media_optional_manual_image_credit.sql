-- Photographer credit is optional only when the editor confirms that it is not required.
-- Existing and automated records keep their previous mandatory-credit behavior.
ALTER TABLE public.newsroom_editorial_work
  ADD COLUMN featured_image_credit_required boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.newsroom_editorial_work.featured_image_credit_required IS
  'False only after an authorized editor confirms ownership/permission allows publication without separate credit. Image-use verification and licence/permission documentation remain required.';

ALTER TABLE public.newsroom_editorial_work DROP CONSTRAINT newsroom_work_ready_requirements;
ALTER TABLE public.newsroom_editorial_work ADD CONSTRAINT newsroom_work_ready_requirements CHECK (((editorial_status <> ALL (ARRAY['ready_for_review'::text, 'ready_for_publication'::text])) OR ((revision >= 2) AND (char_length(btrim(headline)) >= 12) AND (char_length(btrim(body)) >= 250) AND (char_length(btrim(seo_title)) >= 12) AND (char_length(btrim(seo_description)) >= 60) AND (char_length(btrim(verification_notes)) >= 20) AND facts_checked AND rights_checked AND attribution_checked AND image_checked AND ((featured_image_url IS NULL) OR (((NOT featured_image_credit_required) OR (NULLIF(btrim(featured_image_credit), ''::text) IS NOT NULL)) AND (NULLIF(btrim(featured_image_license), ''::text) IS NOT NULL))))));

CREATE OR REPLACE FUNCTION public.newsroom_check_editorial_readiness(p_work_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_work public.newsroom_editorial_work%ROWTYPE;

    v_source_url text;

    v_issues jsonb := '[]'::jsonb;

    v_word_count integer := 0;

    v_ready boolean := false;

BEGIN

    -- 1. Retrieve existing editorial work.

    SELECT *
    INTO v_work
    FROM public.newsroom_editorial_work
    WHERE id = p_work_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'ready', false,
            'work_id', p_work_id,
            'error', 'Editorial work not found'
        );
    END IF;


    -- 2. Check the source record.

    IF v_work.queue_id IS NOT NULL THEN

        SELECT q.original_url
        INTO v_source_url
        FROM public.newsroom_ingestion_queue q
        WHERE q.id = v_work.queue_id;

    END IF;

    IF v_work.queue_id IS NULL
       OR NULLIF(btrim(COALESCE(v_source_url, '')), '')
          IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'source',
                'severity', 'blocking',
                'message',
                'A valid linked original source is required.'
            )
        );

    END IF;


    -- 3. Headline quality.

    IF length(btrim(COALESCE(v_work.headline, ''))) < 12
       OR length(btrim(COALESCE(v_work.headline, ''))) > 180
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'headline',
                'severity', 'blocking',
                'message',
                'Headline must contain 12 to 180 characters.'
            )
        );

    END IF;


    -- 4. Article body completeness.

    SELECT count(*)
    INTO v_word_count
    FROM regexp_matches(
        private.pm_plain_text(COALESCE(v_work.body, '')),
        '\S+',
        'g'
    );

    IF v_word_count < 300 THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'body',
                'severity', 'blocking',
                'message',
                'Article must contain at least 300 words of substantive reporting.',
                'current_words', v_word_count
            )
        );

    END IF;


    -- 5. Summary.

    IF length(btrim(COALESCE(v_work.summary, ''))) < 40
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'summary',
                'severity', 'blocking',
                'message',
                'Provide a meaningful article summary.'
            )
        );

    END IF;


    -- 6. Category.

    IF NULLIF(
        btrim(COALESCE(v_work.category, '')),
        ''
    ) IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'category',
                'severity', 'blocking',
                'message',
                'Select an appropriate news category.'
            )
        );

    END IF;


    -- 7. SEO title.

    IF length(
        btrim(COALESCE(v_work.seo_title, ''))
    ) < 15
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'seo_title',
                'severity', 'blocking',
                'message',
                'Provide a descriptive SEO title.'
            )
        );

    END IF;


    -- 8. SEO description.

    IF length(
        btrim(COALESCE(v_work.seo_description, ''))
    ) < 70
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'seo_description',
                'severity', 'blocking',
                'message',
                'Provide an SEO description of at least 70 characters.'
            )
        );

    END IF;


    -- 9. URL slug.

    IF NULLIF(
        btrim(COALESCE(v_work.slug, '')),
        ''
    ) IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'slug',
                'severity', 'blocking',
                'message',
                'An article URL slug is required.'
            )
        );

    END IF;


    -- 10. Original source citations.

    IF v_work.source_citations IS NULL
       OR v_work.source_citations = '[]'::jsonb
       OR v_work.source_citations = '{}'::jsonb
       OR v_work.source_citations = 'null'::jsonb
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'source_citations',
                'severity', 'blocking',
                'message',
                'At least one documented source citation is required.'
            )
        );

    END IF;


    -- 11. Editorial verification notes.

    IF NULLIF(
        btrim(COALESCE(v_work.verification_notes, '')),
        ''
    ) IS NULL
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'verification_notes',
                'severity', 'blocking',
                'message',
                'Record how the reported facts were verified.'
            )
        );

    END IF;


    -- 12. Required verification confirmations.

    IF v_work.facts_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'facts_checked',
                'severity', 'blocking',
                'message',
                'Fact verification must be completed.'
            )
        );

    END IF;


    IF v_work.rights_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'rights_checked',
                'severity', 'blocking',
                'message',
                'Content usage rights must be checked.'
            )
        );

    END IF;


    IF v_work.attribution_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'attribution_checked',
                'severity', 'blocking',
                'message',
                'Source attribution must be verified.'
            )
        );

    END IF;


    IF v_work.image_checked IS DISTINCT FROM true
    THEN

        v_issues := v_issues || jsonb_build_array(
            jsonb_build_object(
                'field', 'image_checked',
                'severity', 'blocking',
                'message',
                'Image usage must be reviewed.'
            )
        );

    END IF;


    -- 13. Featured image documentation.
    -- Text-only articles can be valid.
    -- An image requires its own rights metadata.

    IF NULLIF(
        btrim(COALESCE(v_work.featured_image_url, '')),
        ''
    ) IS NOT NULL
    THEN

        IF NULLIF(
            btrim(COALESCE(v_work.featured_image_alt, '')),
            ''
        ) IS NULL
        THEN

            v_issues := v_issues || jsonb_build_array(
                jsonb_build_object(
                    'field', 'featured_image_alt',
                    'severity', 'blocking',
                    'message',
                    'Featured image needs alternative text.'
                )
            );

        END IF;


        IF v_work.featured_image_credit_required AND NULLIF(
            btrim(COALESCE(v_work.featured_image_credit, '')),
            ''
        ) IS NULL
        THEN

            v_issues := v_issues || jsonb_build_array(
                jsonb_build_object(
                    'field', 'featured_image_credit',
                    'severity', 'blocking',
                    'message',
                    'Featured image requires source or creator credit.'
                )
            );

        END IF;


        IF NULLIF(
            btrim(COALESCE(v_work.featured_image_license, '')),
            ''
        ) IS NULL
        THEN

            v_issues := v_issues || jsonb_build_array(
                jsonb_build_object(
                    'field', 'featured_image_license',
                    'severity', 'blocking',
                    'message',
                    'Document the featured image usage license.'
                )
            );

        END IF;

    END IF;


    -- 14. Final readiness result.

    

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

            

    RETURN jsonb_build_object(
        'ok', true,
        'work_id', p_work_id,
        'ready', v_ready,
        'word_count', v_word_count,
        'blocking_issue_count',
        jsonb_array_length(v_issues),
        'issues', v_issues,
        'editorial_status', v_work.editorial_status,
        'checked_at', now()
    );

END;
$function$;

CREATE OR REPLACE FUNCTION public.newsroom_editorial_version_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  -- The client may not supply revision, editor identity or timestamps.
  NEW.revision := OLD.revision;
  NEW.edited_by := OLD.edited_by;
  NEW.updated_at := OLD.updated_at;
  IF (NEW.headline, NEW.body, NEW.summary, NEW.category, NEW.seo_title,
      NEW.seo_description, NEW.slug, NEW.featured_image_url,
      NEW.featured_image_alt, NEW.featured_image_credit, NEW.featured_image_credit_required,
      NEW.featured_image_license, NEW.supporting_images,
      NEW.verification_notes, NEW.source_citations, NEW.facts_checked,
      NEW.rights_checked, NEW.attribution_checked, NEW.image_checked,
      NEW.editorial_status, NEW.submitted_at)
     IS NOT DISTINCT FROM
     (OLD.headline, OLD.body, OLD.summary, OLD.category, OLD.seo_title,
      OLD.seo_description, OLD.slug, OLD.featured_image_url,
      OLD.featured_image_alt, OLD.featured_image_credit, OLD.featured_image_credit_required,
      OLD.featured_image_license, OLD.supporting_images,
      OLD.verification_notes, OLD.source_citations, OLD.facts_checked,
      OLD.rights_checked, OLD.attribution_checked, OLD.image_checked,
      OLD.editorial_status, OLD.submitted_at) THEN
    RETURN NEW;
  END IF;

  INSERT INTO public.newsroom_editorial_revisions(work_id, revision, snapshot, changed_by)
  VALUES (OLD.id, OLD.revision, to_jsonb(OLD), auth.uid());

  NEW.revision := OLD.revision + 1;
  NEW.updated_at := now();
  NEW.edited_by := auth.uid();
  IF NEW.editorial_status = 'ready_for_review' AND OLD.editorial_status <> 'ready_for_review' THEN
    NEW.submitted_at := now();
  END IF;
  RETURN NEW;
END;
$function$;
