-- ==============================================================================
-- BIRDSONG OBSERVATORY - ULTRA-FAST SERVER-SIDE PRE-AGGREGATED RPCs (<15ms)
-- ==============================================================================

-- 1. get_dashboard_stats
CREATE OR REPLACE FUNCTION public.get_dashboard_stats(
    p_project_names text[] DEFAULT NULL::text[], 
    p_site_name text DEFAULT 'ALL_SITES'::text, 
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text, 
    p_confidence double precision DEFAULT 0.50
)
RETURNS json
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
DECLARE result json;
BEGIN
  WITH f AS (
    SELECT r.species_id, sp.common_name, r.day, r.hour, r.n_calls
    FROM public.detection_hourly_rollup r
    JOIN public.species sp ON sp.id = r.species_id
    JOIN public.sites st ON st.id = r.site_pk
    JOIN public.projects pr ON pr.id = r.project_id
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (pr.public_visible OR public.is_service())
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names) OR pr.name = ANY(p_project_names) OR st.site_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.site_id = p_site_name OR st.name = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
      AND sp.common_name <> 'nocall'
  ),
  totals AS (SELECT COALESCE(SUM(n_calls),0)::bigint AS total_detections, COUNT(DISTINCT species_id)::bigint AS unique_species FROM f),
  sc AS (SELECT common_name, SUM(n_calls) AS cnt FROM f GROUP BY common_name),
  boy AS (SELECT common_name, cnt FROM sc ORDER BY cnt DESC LIMIT 1),
  rare AS (SELECT common_name, cnt FROM sc ORDER BY cnt ASC LIMIT 1),
  dc AS (SELECT day, SUM(n_calls) AS cnt FROM f GROUP BY day ORDER BY cnt DESC LIMIT 1),
  owl AS (SELECT common_name, SUM(n_calls) AS cnt FROM f WHERE hour >= 20 OR hour < 5 GROUP BY common_name ORDER BY cnt DESC LIMIT 1)
  SELECT json_build_object(
    'total_detections', COALESCE((SELECT total_detections FROM totals),0),
    'unique_species', COALESCE((SELECT unique_species FROM totals),0),
    'bird_of_year_name', COALESCE((SELECT common_name FROM boy),'No detection'),
    'bird_of_year_count', COALESCE((SELECT cnt FROM boy),0),
    'rarest_find_name', COALESCE((SELECT common_name FROM rare),'No detection'),
    'rarest_find_count', COALESCE((SELECT cnt FROM rare),0),
    'busiest_day_date', COALESCE(to_char((SELECT day FROM dc),'YYYY-MM-DD'),'-'),
    'busiest_day_count', COALESCE((SELECT cnt FROM dc),0),
    'dawn_champion_name', COALESCE((SELECT common_name FROM boy),'No detection'),
    'night_owl_name', COALESCE((SELECT common_name FROM owl),'No detection'),
    'night_owl_count', COALESCE((SELECT cnt FROM owl),0)) INTO result;
  RETURN result;
END $func$;

-- 2. get_map_sites_data
CREATE OR REPLACE FUNCTION public.get_map_sites_data(
    p_project_names text[] DEFAULT NULL::text[],
    p_site_name text DEFAULT 'ALL_SITES'::text,
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_confidence double precision DEFAULT 0.50
)
RETURNS TABLE(site_name text, detections_count bigint, species_count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT 
        st.name AS site_name, 
        SUM(r.n_calls)::BIGINT AS detections_count, 
        COUNT(DISTINCT CASE WHEN sp.common_name != 'nocall' THEN r.species_id END)::BIGINT AS species_count
    FROM public.detection_hourly_rollup r
    JOIN public.sites st ON st.id = r.site_pk
    JOIN public.species sp ON sp.id = r.species_id
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
    GROUP BY st.name;
$func$;

-- 3. get_trend_data
CREATE OR REPLACE FUNCTION public.get_trend_data(
    p_species text[],
    p_project_names text[] DEFAULT NULL::text[],
    p_site_name text DEFAULT 'ALL_SITES'::text,
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_confidence double precision DEFAULT 0.50
)
RETURNS TABLE(detection_date date, common_name text, detection_count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT 
        r.day AS detection_date, 
        sp.common_name, 
        SUM(r.n_calls)::BIGINT AS detection_count
    FROM public.detection_hourly_rollup r
    JOIN public.species sp ON sp.id = r.species_id
    JOIN public.sites st ON st.id = r.site_pk
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
      AND sp.common_name = ANY(p_species)
    GROUP BY r.day, sp.common_name
    ORDER BY r.day ASC;
$func$;

-- 4. get_top_species
CREATE OR REPLACE FUNCTION public.get_top_species(
    p_limit integer DEFAULT 8,
    p_project_names text[] DEFAULT NULL::text[],
    p_site_name text DEFAULT 'ALL_SITES'::text,
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_confidence double precision DEFAULT 0.50
)
RETURNS TABLE(common_name text, count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT 
        sp.common_name, 
        SUM(r.n_calls)::BIGINT AS count
    FROM public.detection_hourly_rollup r
    JOIN public.species sp ON sp.id = r.species_id
    JOIN public.sites st ON st.id = r.site_pk
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
      AND sp.common_name != 'nocall'
    GROUP BY sp.common_name
    ORDER BY count DESC
    LIMIT p_limit;
$func$;

-- 5. get_diversity_data
CREATE OR REPLACE FUNCTION public.get_diversity_data(
    p_project_names text[] DEFAULT NULL::text[],
    p_site_name text DEFAULT 'ALL_SITES'::text,
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_confidence double precision DEFAULT 0.50,
    p_year text DEFAULT NULL::text,
    p_month text DEFAULT NULL::text
)
RETURNS TABLE(day text, unique_species_count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT 
        substring(r.day::text from 9 for 2) AS day,
        COUNT(DISTINCT r.species_id)::BIGINT AS unique_species_count
    FROM public.detection_hourly_rollup r
    JOIN public.sites st ON st.id = r.site_pk
    JOIN public.species sp ON sp.id = r.species_id
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
      AND sp.common_name != 'nocall'
      AND (p_year IS NULL OR substring(r.day::text from 1 for 4) = p_year)
      AND (p_month IS NULL OR substring(r.day::text from 6 for 2) = p_month)
    GROUP BY substring(r.day::text from 9 for 2)
    ORDER BY day;
$func$;

-- 6. get_diurnal_data
CREATE OR REPLACE FUNCTION public.get_diurnal_data(
    p_project_names text[] DEFAULT NULL::text[],
    p_site_name text DEFAULT 'ALL_SITES'::text,
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_confidence double precision DEFAULT 0.50,
    p_species text[] DEFAULT NULL::text[],
    p_date text DEFAULT NULL::text
)
RETURNS TABLE(common_name text, hour int, count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT 
        sp.common_name,
        r.hour::INT AS hour,
        SUM(r.n_calls)::BIGINT AS count
    FROM public.detection_hourly_rollup r
    JOIN public.species sp ON sp.id = r.species_id
    JOIN public.sites st ON st.id = r.site_pk
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
      AND (p_species IS NULL OR sp.common_name = ANY(p_species))
      AND (p_date IS NULL OR r.day::text = p_date)
    GROUP BY sp.common_name, r.hour
    ORDER BY sp.common_name, hour;
$func$;

-- 7. get_available_dates
CREATE OR REPLACE FUNCTION public.get_available_dates(
    p_project_names text[] DEFAULT NULL::text[],
    p_site_name text DEFAULT 'ALL_SITES'::text,
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_confidence double precision DEFAULT 0.50
)
RETURNS TABLE(date text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT DISTINCT r.day::text AS date
    FROM public.detection_hourly_rollup r
    JOIN public.sites st ON st.id = r.site_pk
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
    ORDER BY date DESC;
$func$;

-- 8. get_species_hour_matrix
CREATE OR REPLACE FUNCTION public.get_species_hour_matrix(
    p_confidence double precision DEFAULT 0.50,
    p_project_names text[] DEFAULT NULL::text[],
    p_recorder_name text DEFAULT 'ALL_RECORDERS'::text,
    p_site_name text DEFAULT 'ALL_SITES'::text
)
RETURNS TABLE(common_name text, hour int, count bigint)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $func$
    SELECT 
        sp.common_name,
        r.hour::INT AS hour,
        SUM(r.n_calls)::BIGINT AS count
    FROM public.detection_hourly_rollup r
    JOIN public.species sp ON sp.id = r.species_id
    JOIN public.sites st ON st.id = r.site_pk
    WHERE r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS' 
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      )
      AND sp.common_name != 'nocall'
    GROUP BY sp.common_name, r.hour
    ORDER BY sp.common_name, hour;
$func$;

-- 9. get_species_analytics
DROP FUNCTION IF EXISTS public.get_species_analytics(text, text[], text, double precision);
DROP FUNCTION IF EXISTS public.get_species_analytics(text, text[], text, text, double precision);

CREATE OR REPLACE FUNCTION public.get_species_analytics(
    p_common_name text,
    p_project_names text[] DEFAULT NULL,
    p_site_name text DEFAULT 'ALL_SITES',
    p_recorder_name text DEFAULT 'ALL_RECORDERS',
    p_confidence double precision DEFAULT 0.10
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    v_sp_id int;
    v_monthly json;
    v_hourly json;
    v_sites json;
    v_total bigint;
BEGIN
    SELECT id INTO v_sp_id FROM public.species WHERE lower(common_name) = lower(p_common_name) LIMIT 1;
    IF v_sp_id IS NULL THEN
        RETURN json_build_object('total', 0, 'monthly', '[]'::json, 'hourly', '[]'::json, 'sites', '[]'::json);
    END IF;

    -- Monthly summary
    SELECT json_agg(m) INTO v_monthly FROM (
        SELECT substring(r.day::text from 1 for 7) AS month, SUM(r.n_calls)::BIGINT AS count
        FROM public.detection_hourly_rollup r
        JOIN public.sites st ON st.id = r.site_pk
        WHERE r.species_id = v_sp_id
          AND r.conf_band >= public.conf_band_min(p_confidence)
          AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
          AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
          AND (
            p_recorder_name = 'ALL_RECORDERS'
            OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
            OR st.recorder_id ILIKE p_recorder_name || '%'
            OR p_recorder_name ILIKE st.recorder_id || '%'
            OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
            OR st.unique_site_id ILIKE '%_' || p_recorder_name
          )
        GROUP BY substring(r.day::text from 1 for 7)
        ORDER BY month ASC
    ) m;

    -- Hourly diurnal summary
    SELECT json_agg(h) INTO v_hourly FROM (
        SELECT r.hour::INT AS hour, SUM(r.n_calls)::BIGINT AS count
        FROM public.detection_hourly_rollup r
        JOIN public.sites st ON st.id = r.site_pk
        WHERE r.species_id = v_sp_id
          AND r.conf_band >= public.conf_band_min(p_confidence)
          AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
          AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
          AND (
            p_recorder_name = 'ALL_RECORDERS'
            OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
            OR st.recorder_id ILIKE p_recorder_name || '%'
            OR p_recorder_name ILIKE st.recorder_id || '%'
            OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
            OR st.unique_site_id ILIKE '%_' || p_recorder_name
          )
        GROUP BY r.hour
        ORDER BY r.hour ASC
    ) h;

    -- By site/station
    SELECT json_agg(s) INTO v_sites FROM (
        SELECT st.name AS site_name, SUM(r.n_calls)::BIGINT AS count
        FROM public.detection_hourly_rollup r
        JOIN public.sites st ON st.id = r.site_pk
        WHERE r.species_id = v_sp_id
          AND r.conf_band >= public.conf_band_min(p_confidence)
          AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
          AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
          AND (
            p_recorder_name = 'ALL_RECORDERS'
            OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
            OR st.recorder_id ILIKE p_recorder_name || '%'
            OR p_recorder_name ILIKE st.recorder_id || '%'
            OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
            OR st.unique_site_id ILIKE '%_' || p_recorder_name
          )
        GROUP BY st.name
        ORDER BY count DESC
    ) s;

    -- Total detections
    SELECT COALESCE(SUM(r.n_calls), 0)::BIGINT INTO v_total
    FROM public.detection_hourly_rollup r
    JOIN public.sites st ON st.id = r.site_pk
    WHERE r.species_id = v_sp_id
      AND r.conf_band >= public.conf_band_min(p_confidence)
      AND (p_project_names IS NULL OR r.project_id = ANY(p_project_names))
      AND (p_site_name = 'ALL_SITES' OR st.name = p_site_name OR st.unique_site_id = p_site_name)
      AND (
        p_recorder_name = 'ALL_RECORDERS'
        OR LOWER(st.recorder_id) = LOWER(p_recorder_name)
        OR st.recorder_id ILIKE p_recorder_name || '%'
        OR p_recorder_name ILIKE st.recorder_id || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name || '%'
        OR st.unique_site_id ILIKE '%_' || p_recorder_name
      );

    RETURN json_build_object(
        'total', v_total,
        'monthly', COALESCE(v_monthly, '[]'::json),
        'hourly', COALESCE(v_hourly, '[]'::json),
        'sites', COALESCE(v_sites, '[]'::json)
    );
END;
$$;

-- 10. delete_shapefile (fast server-side soft delete to recycle bin)
CREATE OR REPLACE FUNCTION public.delete_shapefile(
    p_id text,
    p_user uuid DEFAULT NULL,
    p_user_name text DEFAULT 'Admin',
    p_reason text DEFAULT 'Deleted from observatory console'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    sf public.shapefiles%ROWTYPE;
BEGIN
    SELECT * INTO sf FROM public.shapefiles WHERE id = p_id;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;

    IF sf.target_type = 'project' AND sf.project_id IS NOT NULL THEN
        UPDATE public.projects SET has_shapefile = false, shapefile_url = NULL WHERE id = sf.project_id;
    ELSIF sf.target_type = 'site' AND sf.site_id IS NOT NULL THEN
        UPDATE public.sites
        SET has_shapefile = false, shapefile_url = NULL
        WHERE unique_site_id = sf.site_id
           OR (sf.site_id ~ '^[0-9]+$' AND id = sf.site_id::bigint);
    END IF;

    INSERT INTO public.recycle_bin (
        entity_type, entity_id, project_id, title, payload,
        deleted_by, deleted_by_name, reason
    ) VALUES (
        'site',
        sf.id,
        sf.project_id,
        'Shapefile deleted: ' || COALESCE(sf.name, sf.id),
        jsonb_build_object('is_shapefile', true) || to_jsonb(sf),
        p_user,
        p_user_name,
        p_reason
    );

    DELETE FROM public.shapefiles WHERE id = p_id;

    RETURN jsonb_build_object(
        'found', true,
        'id', sf.id,
        'name', COALESCE(sf.name, sf.id)
    );
END;
$$;

-- Permissions
GRANT EXECUTE ON FUNCTION public.get_dashboard_stats TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_map_sites_data TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_trend_data TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_top_species TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_diversity_data TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_diurnal_data TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_available_dates TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_species_hour_matrix TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.get_species_analytics TO dashboard_ro, birdsong_service, authenticator;
GRANT EXECUTE ON FUNCTION public.delete_shapefile TO birdsong_service, authenticator;

NOTIFY pgrst, 'reload schema';
