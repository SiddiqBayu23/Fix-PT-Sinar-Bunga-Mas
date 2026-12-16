-- =============================================================================
-- MIGRASI SISTEM MONITORING — Presensi & HRIS PT Sinar Bunga Mas
--
-- Prasyarat:
--   1. layanan/database_schema.sql dan layanan/supabase_setup_rls_seed.sql
--      sudah dijalankan (memakai helper public.is_admin() & auth.uid()::text).
--   2. Aman dijalankan ulang (idempotent).
--   3. Jalankan di Supabase Dashboard -> SQL Editor.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. TABEL EVENT TELEMETRY KLIEN (RETENSI 7 HARI)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.app_events (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id     TEXT, -- auth.uid()::text bila login; NULL untuk event pra-login via Edge Function
    session_id  VARCHAR(64) NOT NULL,
    platform    VARCHAR(20) NOT NULL DEFAULT 'web'
                CHECK (platform IN ('web', 'android_webview', 'android_kotlin')),
    event       VARCHAR(48) NOT NULL,
    level       VARCHAR(10) NOT NULL DEFAULT 'info'
                CHECK (level IN ('info', 'warn', 'error')),
    duration_ms INTEGER CHECK (duration_ms IS NULL OR (duration_ms >= 0 AND duration_ms <= 600000)),
    app_version VARCHAR(24) NOT NULL DEFAULT '',
    payload     JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_app_events_payload_size CHECK (octet_length(payload::text) <= 2048),
    CONSTRAINT chk_app_events_event_name CHECK (
        event IN (
            'session_boot',
            'web_vital',
            'runtime_error',
            'unhandled_rejection',
            'react_boundary_error',
            'auth_login_ok',
            'auth_login_failed',
            'auth_rate_limited',
            'realtime_error',
            'realtime_too_many_joins',
            'attendance_clock_in',
            'attendance_clock_out',
            'r2_upload_ok',
            'r2_upload_failed',
            'r2_fallback_base64',
            'api_error'
        )
    )
);

CREATE INDEX IF NOT EXISTS idx_app_events_created_at
    ON public.app_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_events_event_created
    ON public.app_events (event, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_events_level_created
    ON public.app_events (level, created_at DESC)
    WHERE level IN ('warn', 'error');

-- =============================================================================
-- 2. TABEL ROLLUP METRIK HARIAN (PERMANEN, UKURAN KECIL)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.app_metrics_daily (
    metric_date  DATE NOT NULL,
    platform     VARCHAR(20) NOT NULL DEFAULT 'web',
    event        VARCHAR(48) NOT NULL,
    app_version  VARCHAR(24) NOT NULL DEFAULT '',
    total_count  INTEGER NOT NULL DEFAULT 0,
    error_count  INTEGER NOT NULL DEFAULT 0,
    warn_count   INTEGER NOT NULL DEFAULT 0,
    p50_ms       INTEGER,
    p95_ms       INTEGER,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (metric_date, platform, event, app_version)
);

-- =============================================================================
-- 3. TABEL RIWAYAT PROBE & STATE ALERT (ANTI-SPAM)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.monitoring_heartbeats (
    id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    overall     VARCHAR(8) NOT NULL CHECK (overall IN ('OK', 'WARN', 'FAIL')),
    wall_ms     INTEGER NOT NULL DEFAULT 0,
    ok_count    INTEGER NOT NULL DEFAULT 0,
    warn_count  INTEGER NOT NULL DEFAULT 0,
    fail_count  INTEGER NOT NULL DEFAULT 0,
    checks      JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_monitoring_heartbeats_created
    ON public.monitoring_heartbeats (created_at DESC);

-- Unik per waktu snapshot: retry workflow cron tidak boleh menduplikasi baris
-- yang sama (export-metrics.mjs memakai on_conflict=created_at).
CREATE UNIQUE INDEX IF NOT EXISTS uq_monitoring_heartbeats_created_at
    ON public.monitoring_heartbeats (created_at);

CREATE TABLE IF NOT EXISTS public.monitoring_alert_state (
    check_id         VARCHAR(64) PRIMARY KEY,
    last_status      VARCHAR(10) NOT NULL CHECK (last_status IN ('OK', 'WARN', 'FAIL', 'UNKNOWN')),
    last_detail      TEXT NOT NULL DEFAULT '',
    last_changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_alerted_at  TIMESTAMPTZ
);

-- =============================================================================
-- 4. KEAMANAN ROW LEVEL SECURITY (RLS)
--    - role anon: NOL akses sama sekali pada seluruh tabel monitoring.
--    - role authenticated biasa: hanya boleh INSERT event miliknya sendiri,
--      tidak boleh membaca event/ringkasan pengguna lain.
--    - role Admin HRD (public.is_admin()): boleh membaca seluruh metrik.
--    - Edge Function (service_role): bypass RLS untuk insert pra-login & cron.
-- =============================================================================
ALTER TABLE public.app_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_metrics_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_heartbeats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_alert_state ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.app_events FROM anon, public;
REVOKE ALL ON public.app_metrics_daily FROM anon, public;
REVOKE ALL ON public.monitoring_heartbeats FROM anon, public;
REVOKE ALL ON public.monitoring_alert_state FROM anon, public;

GRANT INSERT ON public.app_events TO authenticated;
GRANT SELECT ON public.app_events, public.app_metrics_daily, public.monitoring_heartbeats, public.monitoring_alert_state TO authenticated;

DROP POLICY IF EXISTS "app_events_insert_own" ON public.app_events;
CREATE POLICY "app_events_insert_own" ON public.app_events
    FOR INSERT TO authenticated
    WITH CHECK (
        public.is_verified_user()
        AND user_id = auth.uid()::text
    );

DROP POLICY IF EXISTS "app_events_admin_select" ON public.app_events;
CREATE POLICY "app_events_admin_select" ON public.app_events
    FOR SELECT TO authenticated
    USING (public.is_admin());

DROP POLICY IF EXISTS "app_metrics_daily_admin_select" ON public.app_metrics_daily;
CREATE POLICY "app_metrics_daily_admin_select" ON public.app_metrics_daily
    FOR SELECT TO authenticated
    USING (public.is_admin());

DROP POLICY IF EXISTS "monitoring_heartbeats_admin_select" ON public.monitoring_heartbeats;
CREATE POLICY "monitoring_heartbeats_admin_select" ON public.monitoring_heartbeats
    FOR SELECT TO authenticated
    USING (public.is_admin());

DROP POLICY IF EXISTS "monitoring_alert_state_admin_select" ON public.monitoring_alert_state;
CREATE POLICY "monitoring_alert_state_admin_select" ON public.monitoring_alert_state
    FOR SELECT TO authenticated
    USING (public.is_admin());

-- =============================================================================
-- 5. VIEW AMAN UNTUK DASHBOARD HRD (MENEGAKKAN RLS PEMANGGIL)
-- =============================================================================
CREATE OR REPLACE VIEW public.v_monitoring_admin_summary
WITH (security_invoker = true) AS
SELECT
    (created_at AT TIME ZONE 'Asia/Jakarta')::date AS metric_date_wib,
    platform,
    event,
    level,
    app_version,
    COUNT(*)::INTEGER AS total_count,
    ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY duration_ms))::INTEGER AS p50_ms,
    ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms))::INTEGER AS p95_ms,
    MAX(created_at) AS last_seen_at
FROM public.app_events
WHERE created_at >= NOW() - INTERVAL '24 hours'
GROUP BY 1, 2, 3, 4, 5
ORDER BY total_count DESC;

GRANT SELECT ON public.v_monitoring_admin_summary TO authenticated;

-- =============================================================================
-- 6. FUNGSI MAINTENANCE HARIAN: ROLLUP + PEMANGKASAN + AUDIT BASE64 + ABSENSI
--    Dipanggil oleh Edge Function `monitoring-cron` (dengan service_role),
--    atau langsung dari Dashboard Admin HRD via RPC jika perlu.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.run_monitoring_maintenance(p_keep_days INTEGER DEFAULT 7)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_today_wib DATE := (NOW() AT TIME ZONE 'Asia/Jakarta')::date;
    v_deleted_events INTEGER := 0;
    v_deleted_heartbeats INTEGER := 0;
    v_base64_attendance INTEGER := 0;
    v_base64_employees INTEGER := 0;
    v_base64_documents INTEGER := 0;
    v_base64_leaves INTEGER := 0;
    v_base64_todos INTEGER := 0;
    v_scheduled_today INTEGER := 0;
    v_clocked_in_today INTEGER := 0;
    v_missing_names JSONB := '[]'::jsonb;
    v_db_size_bytes BIGINT := 0;
    v_events_size_bytes BIGINT := 0;
BEGIN
    -- Hanya boleh dipanggil oleh service_role (cron) atau Admin HRD
    IF auth.role() <> 'service_role' AND NOT public.is_admin() THEN
        RAISE EXCEPTION 'Akses ditolak: hanya service_role atau Admin HRD.';
    END IF;

    -- 1) Rollup 2 hari terakhir (hari ini & kemarin WIB) ke app_metrics_daily
    INSERT INTO public.app_metrics_daily (
        metric_date, platform, event, app_version,
        total_count, error_count, warn_count, p50_ms, p95_ms, updated_at
    )
    SELECT
        (created_at AT TIME ZONE 'Asia/Jakarta')::date AS metric_date,
        platform,
        event,
        app_version,
        COUNT(*)::INTEGER,
        COUNT(*) FILTER (WHERE level = 'error')::INTEGER,
        COUNT(*) FILTER (WHERE level = 'warn')::INTEGER,
        ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY duration_ms))::INTEGER,
        ROUND(PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY duration_ms))::INTEGER,
        NOW()
    FROM public.app_events
    WHERE (created_at AT TIME ZONE 'Asia/Jakarta')::date >= (v_today_wib - 1)
    GROUP BY 1, 2, 3, 4
    ON CONFLICT (metric_date, platform, event, app_version) DO UPDATE SET
        total_count = EXCLUDED.total_count,
        error_count = EXCLUDED.error_count,
        warn_count  = EXCLUDED.warn_count,
        p50_ms      = EXCLUDED.p50_ms,
        p95_ms      = EXCLUDED.p95_ms,
        updated_at  = NOW();

    -- 2) Pangkas event mentah > p_keep_days (default 7 hari)
    WITH deleted AS (
        DELETE FROM public.app_events
        WHERE created_at < NOW() - make_interval(days => GREATEST(1, p_keep_days))
        RETURNING 1
    )
    SELECT COUNT(*) INTO v_deleted_events FROM deleted;

    -- Pangkas heartbeat DB > 30 hari (histori jangka panjang tetap ada di Git)
    WITH deleted_hb AS (
        DELETE FROM public.monitoring_heartbeats
        WHERE created_at < NOW() - INTERVAL '30 days'
        RETURNING 1
    )
    SELECT COUNT(*) INTO v_deleted_heartbeats FROM deleted_hb;

    -- 3) Audit fallback Base64 di DB (jika > 0 artinya upload R2 pernah gagal)
    SELECT COUNT(*) INTO v_base64_attendance
    FROM public.attendance_records
    WHERE clock_in_photo_url LIKE 'data:image/%' OR clock_out_photo_url LIKE 'data:image/%';

    SELECT COUNT(*) INTO v_base64_employees
    FROM public.employees
    WHERE photo_url LIKE 'data:image/%';

    SELECT COUNT(*) INTO v_base64_documents
    FROM public.employee_documents
    WHERE file_url LIKE 'data:image/%';

    SELECT COUNT(*) INTO v_base64_leaves
    FROM public.leave_requests
    WHERE attachment_url LIKE 'data:image/%';

    SELECT COUNT(*) INTO v_base64_todos
    FROM public.todo_tasks
    WHERE report_photo_url LIKE 'data:image/%' OR report_document_url LIKE 'data:%';

    -- 4) Ringkasan presensi hari ini (karyawan aktif wajib absen yg punya jadwal)
    SELECT
        COUNT(*),
        COUNT(*) FILTER (WHERE a.id IS NOT NULL)
    INTO v_scheduled_today, v_clocked_in_today
    FROM public.schedules s
    JOIN public.employees e ON e.uid = s.employee_uid
    LEFT JOIN public.attendance_records a
        ON a.employee_uid = s.employee_uid AND a.attendance_date = v_today_wib
    WHERE s.schedule_date = v_today_wib
      AND e.is_active = TRUE
      AND COALESCE(e.attendance_exempt, FALSE) = FALSE
      AND NOT EXISTS (
          SELECT 1 FROM public.leave_requests l
          WHERE l.employee_uid = e.uid
            AND l.status = 'Disetujui'
            AND v_today_wib BETWEEN l.start_date AND l.end_date
      );

    SELECT COALESCE(
        jsonb_agg(jsonb_build_object('nik', e.nik, 'name', e.name, 'shift', s.shift_code) ORDER BY e.nik),
        '[]'::jsonb
    )
    INTO v_missing_names
    FROM public.schedules s
    JOIN public.employees e ON e.uid = s.employee_uid
    LEFT JOIN public.attendance_records a
        ON a.employee_uid = s.employee_uid AND a.attendance_date = v_today_wib
    WHERE s.schedule_date = v_today_wib
      AND e.is_active = TRUE
      AND COALESCE(e.attendance_exempt, FALSE) = FALSE
      AND a.id IS NULL
      AND NOT EXISTS (
          SELECT 1 FROM public.leave_requests l
          WHERE l.employee_uid = e.uid
            AND l.status = 'Disetujui'
            AND v_today_wib BETWEEN l.start_date AND l.end_date
      );

    -- 5) Ukuran database & tabel monitoring
    SELECT pg_database_size(current_database()) INTO v_db_size_bytes;
    SELECT pg_total_relation_size('public.app_events') INTO v_events_size_bytes;

    RETURN jsonb_build_object(
        'date_wib', v_today_wib,
        'deleted_events', v_deleted_events,
        'deleted_heartbeats', v_deleted_heartbeats,
        'db_size_mb', ROUND(v_db_size_bytes / 1048576.0, 2),
        'app_events_size_mb', ROUND(v_events_size_bytes / 1048576.0, 2),
        'base64_fallback', jsonb_build_object(
            'attendance_records', v_base64_attendance,
            'employees', v_base64_employees,
            'employee_documents', v_base64_documents,
            'leave_requests', v_base64_leaves,
            'todo_tasks', v_base64_todos,
            'total', v_base64_attendance + v_base64_employees + v_base64_documents + v_base64_leaves + v_base64_todos
        ),
        'attendance_today', jsonb_build_object(
            'scheduled_required', v_scheduled_today,
            'clocked_in', v_clocked_in_today,
            'missing_count', jsonb_array_length(v_missing_names),
            'missing_sample', v_missing_names
        )
    );
END;
$$;

COMMIT;

-- Wajib agar PostgREST langsung mengenali tabel, view, dan fungsi baru
NOTIFY pgrst, 'reload schema';
