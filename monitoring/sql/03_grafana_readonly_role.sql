-- =============================================================================
-- MIGRASI 03 — ROLE READ-ONLY UNTUK GRAFANA
--
-- Tujuan: Grafana Cloud (atau Grafana self-host) bisa membaca metrik monitoring
-- TANPA akses ke tabel PII (employees, employee_profiles, attendance_records,
-- employee_documents, leave_requests, dst.).
--
-- Prasyarat:
--   1. sql/01_monitoring_schema_and_rls.sql sudah dijalankan.
--   2. sql/02_monitoring_hr_metrics.sql sudah dijalankan.
--
-- Cara pakai:
--   1. Ganti '<GANTI_PASSWORD_KUAT>' dengan password acak (min. 24 karakter).
--   2. Jalankan file ini di Supabase SQL Editor.
--   3. Di Grafana, buat datasource PostgreSQL:
--        Host     : <region>.pooler.supabase.com   (shared pooler / Supavisor)
--        Port     : 5432                           (session mode; wajib, bukan direct db.<ref>.supabase.co yang IPv6-only)
--        Database : postgres
--        User     : grafana_ro.<project_ref>
--        Password : sama dengan yang diisi di bawah
--        TLS      : require
--      Catatan Supavisor: username HARUS berformat `role.project_ref`.
--
-- Keamanan:
--   - Role hanya bisa SELECT 2 view agregat + EXECUTE 1 fungsi agregat.
--   - Tidak ada akses ke nama, NIK, email, foto, atau isi pengajuan.
--   - Aman dijalankan ulang (idempotent).
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. ROLE
-- =============================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grafana_ro') THEN
        CREATE ROLE grafana_ro LOGIN PASSWORD '<GANTI_PASSWORD_KUAT>';
    ELSE
        ALTER ROLE grafana_ro LOGIN PASSWORD '<GANTI_PASSWORD_KUAT>';
    END IF;
END;
$$;

GRANT CONNECT ON DATABASE postgres TO grafana_ro;
GRANT USAGE ON SCHEMA public TO grafana_ro;

-- Bersihkan sisa grant lama agar tidak ada tabel bisnis yang ikut terbaca.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM grafana_ro;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM grafana_ro;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM grafana_ro;

-- =============================================================================
-- 2. VIEW AGREGAT: SNAPSHOT PROBE (TIME SERIES)
--    Hanya angka; kolom `checks` (jsonb detail) TIDAK diekspos.
-- =============================================================================
CREATE OR REPLACE VIEW public.v_grafana_probe_snapshots AS
SELECT
    created_at,
    (created_at AT TIME ZONE 'Asia/Jakarta')::date AS tanggal_wib,
    overall,
    wall_ms,
    ok_count,
    warn_count,
    fail_count
FROM public.monitoring_heartbeats;

-- =============================================================================
-- 3. FUNGSI AGREGAT: PENOLAKAN HARIAN PER KATEGORI (TANPA IDENTITAS)
--    Memakai SECURITY DEFINER karena v_monitoring_rejections_30d bersifat
--    security_invoker: role grafana_ro tidak punya grant ke tabel sumbernya.
--    Yang dikembalikan hanya tanggal, kategori, dan jumlah.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.grafana_rejections_daily(p_days INTEGER DEFAULT 30)
RETURNS TABLE (tanggal_wib DATE, kategori TEXT, jumlah BIGINT, karyawan BIGINT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_days INTEGER := GREATEST(1, LEAST(COALESCE(p_days, 30), 90));
BEGIN
    IF NOT (session_user = 'grafana_ro' OR public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya role grafana_ro atau Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT r.decided_date_wib,
           r.kategori,
           count(*)::BIGINT,
           count(DISTINCT r.employee_uid)::BIGINT
    FROM public.v_monitoring_rejections_30d r
    WHERE r.decided_date_wib IS NOT NULL
      AND r.decided_at >= NOW() - make_interval(days => v_days)
    GROUP BY r.decided_date_wib, r.kategori
    ORDER BY r.decided_date_wib, r.kategori;
END;
$$;

REVOKE ALL ON FUNCTION public.grafana_rejections_daily(INTEGER) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.grafana_rejections_daily(INTEGER) TO grafana_ro, authenticated;

-- =============================================================================
-- 3b. FUNGSI DETAIL CEK TERAKHIR (untuk panel tabel)
--     Mengembalikan id/kategori/status/latensi/detail/saran dari snapshot
--     terbaru. Kolom `checks` mentah tidak pernah diekspos sebagai tabel.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.grafana_last_checks()
RETURNS TABLE (
    cek        TEXT,
    kategori   TEXT,
    status     TEXT,
    latensi_ms INTEGER,
    detail     TEXT,
    saran      TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
    IF NOT (session_user = 'grafana_ro' OR public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya role grafana_ro atau Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT c->>'id',
           COALESCE(c->>'category', ''),
           COALESCE(c->>'status', ''),
           (c->>'latencyMs')::INTEGER,
           COALESCE(c->>'detail', ''),
           COALESCE(c->>'hint', '')
    FROM public.monitoring_heartbeats h,
         jsonb_array_elements(h.checks) AS c
    WHERE h.created_at = (SELECT max(created_at) FROM public.monitoring_heartbeats)
    ORDER BY (c->>'status') DESC, 1;
END;
$$;

REVOKE ALL ON FUNCTION public.grafana_last_checks() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.grafana_last_checks() TO grafana_ro, authenticated;

-- =============================================================================
-- 3c. FUNGSI TIMELINE STATUS PER CEK (untuk panel state-timeline)
--     Mengubah jsonb `checks` menjadi baris (waktu, cek, status) sehingga
--     Grafana bisa menggambar riwayat ketersediaan per cek dari DB.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.grafana_check_timeline(p_hours INTEGER DEFAULT 24)
RETURNS TABLE (waktu TIMESTAMPTZ, cek TEXT, status TEXT, latensi_ms INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_hours INTEGER := GREATEST(1, LEAST(COALESCE(p_hours, 24), 720));
BEGIN
    IF NOT (session_user = 'grafana_ro' OR public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya role grafana_ro atau Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT h.created_at,
           c->>'id',
           COALESCE(c->>'status', 'UNKNOWN'),
           (c->>'latencyMs')::INTEGER
    FROM public.monitoring_heartbeats h,
         jsonb_array_elements(h.checks) AS c
    WHERE h.created_at >= NOW() - make_interval(hours => v_hours)
    ORDER BY h.created_at, 2;
END;
$$;

REVOKE ALL ON FUNCTION public.grafana_check_timeline(INTEGER) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.grafana_check_timeline(INTEGER) TO grafana_ro, authenticated;

-- =============================================================================
-- 4. FUNGSI AGREGAT HR UNTUK GRAFANA
--    Mengembalikan angka saja (tanpa NIK/nama/email). Gerbang: role grafana_ro,
--    Admin HRD, atau service_role.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.grafana_hr_metrics()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_login JSONB;
    v_rej   JSONB;
    v_fail  JSONB := '{"available": false}'::jsonb;
BEGIN
    IF NOT (session_user = 'grafana_ro' OR public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya role grafana_ro atau Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    -- A) Status akses akun: angka saja, tanpa NIK/nama/email.
    WITH base AS (
        SELECT e.uid, e.is_active,
               u.id                AS auth_id,
               u.email_confirmed_at,
               u.banned_until,
               u.last_sign_in_at,
               u.deleted_at
        FROM public.employees e
        LEFT JOIN auth.users u ON u.id::text = e.uid
    ), flagged AS (
        SELECT base.*,
               CASE
                 WHEN auth_id IS NULL               THEN 'missing_auth_user'
                 WHEN deleted_at IS NOT NULL        THEN 'auth_deleted'
                 WHEN NOT is_active                 THEN 'deactivated'
                 WHEN banned_until > NOW()          THEN 'banned'
                 WHEN email_confirmed_at IS NULL    THEN 'unverified'
                 WHEN last_sign_in_at IS NULL       THEN 'never_logged_in'
               END AS issue
        FROM base
    ), orphans AS (
        SELECT u.id::text AS uid,
               CASE
                 WHEN u.deleted_at IS NOT NULL     THEN 'auth_deleted'
                 WHEN u.banned_until > NOW()       THEN 'banned'
                 WHEN u.email_confirmed_at IS NULL THEN 'unverified'
                 ELSE 'unregistered'
               END AS issue
        FROM auth.users u
        LEFT JOIN public.employees e ON e.uid = u.id::text
        LEFT JOIN public.admin_grants g ON g.uid = u.id::text
        WHERE e.uid IS NULL AND g.uid IS NULL
    )
    SELECT jsonb_build_object(
        'employees_total',  (SELECT count(*) FROM base),
        'employees_active', (SELECT count(*) FROM base WHERE is_active),
        'orphan_auth_users', (SELECT count(*) FROM orphans),
        'can_login', GREATEST(0,
            (SELECT count(*) FROM base WHERE is_active)
          - (SELECT count(*) FROM flagged
             WHERE is_active AND issue IS NOT NULL AND issue <> 'never_logged_in')),
        'never_logged_in', (SELECT count(*) FROM flagged WHERE issue = 'never_logged_in'),
        'blocked_total',
            (SELECT count(*) FROM flagged
             WHERE issue IS NOT NULL AND issue <> 'never_logged_in')
          + (SELECT count(*) FROM orphans),
        'by_reason', COALESCE((
            SELECT jsonb_object_agg(issue, cnt)
            FROM (
                SELECT issue, sum(cnt)::integer AS cnt
                FROM (
                    SELECT issue, count(*) AS cnt FROM flagged
                    WHERE issue IS NOT NULL GROUP BY issue
                    UNION ALL
                    SELECT issue, count(*) FROM orphans GROUP BY issue
                ) u
                GROUP BY issue
            ) s
        ), '{}'::jsonb),
        'drift', jsonb_build_object(
            'active_but_banned', (SELECT count(*) FROM flagged
                                  WHERE is_active AND banned_until > NOW()),
            'inactive_but_not_banned', (SELECT count(*) FROM flagged
                WHERE NOT is_active
                  AND auth_id IS NOT NULL
                  AND (banned_until IS NULL OR banned_until <= NOW()))
        )
    ) INTO v_login;

    -- B) Penolakan 7 hari terakhir: agregat per kategori + backlog.
    WITH rej AS (
        SELECT * FROM public.v_monitoring_rejections_30d
        WHERE decided_at >= NOW() - INTERVAL '7 days'
    )
    SELECT jsonb_build_object(
        'total', (SELECT count(*) FROM rej),
        'employees_affected', (SELECT count(DISTINCT employee_uid) FROM rej),
        'by_category', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'kategori', kategori,
                       'jumlah', cnt,
                       'karyawan', emp_cnt
                   ) ORDER BY cnt DESC)
            FROM (
                SELECT kategori, count(*) AS cnt, count(DISTINCT employee_uid) AS emp_cnt
                FROM rej GROUP BY kategori
            ) c
        ), '[]'::jsonb),
        'pending', jsonb_build_object(
            'absen', (SELECT count(*) FROM public.attendance_records
                      WHERE admin_validation_status = 'Menunggu'),
            'izin_cuti', (SELECT count(*) FROM public.leave_requests
                          WHERE status = 'Menunggu'),
            'lembur', (SELECT count(*) FROM public.overtime_requests
                       WHERE status = 'Menunggu'),
            'tukar_shift', (SELECT count(*) FROM public.shift_swap_requests
                            WHERE status = 'Menunggu'),
            'dokumen', (SELECT count(*) FROM public.employee_documents
                        WHERE validation_status = 'Menunggu')
        )
    ) INTO v_rej;

    -- C) Gagal login 24 jam dari telemetry (bila SQL 01 sudah dijalankan).
    IF to_regclass('public.app_events') IS NOT NULL THEN
        EXECUTE $q$
            SELECT jsonb_build_object(
                'available', true,
                'window_hours', 24,
                'attempts', (
                    SELECT count(*) FROM public.app_events
                    WHERE event IN ('auth_login_failed', 'auth_rate_limited')
                      AND created_at >= NOW() - INTERVAL '24 hours'
                ),
                'accounts', (
                    SELECT count(DISTINCT NULLIF(payload->>'email_hash', ''))
                    FROM public.app_events
                    WHERE event IN ('auth_login_failed', 'auth_rate_limited')
                      AND created_at >= NOW() - INTERVAL '24 hours'
                ),
                'by_reason', COALESCE((
                    SELECT jsonb_object_agg(reason, cnt)
                    FROM (
                        SELECT COALESCE(payload->>'reason', 'unknown') AS reason, count(*) AS cnt
                        FROM public.app_events
                        WHERE event IN ('auth_login_failed', 'auth_rate_limited')
                          AND created_at >= NOW() - INTERVAL '24 hours'
                        GROUP BY 1
                    ) r
                ), '{}'::jsonb)
            )
        $q$ INTO v_fail;
    END IF;

    RETURN jsonb_build_object(
        'generated_at', NOW(),
        'login_access', v_login,
        'rejections',   v_rej,
        'login_failed_24h', v_fail
    );
END;
$$;

REVOKE ALL ON FUNCTION public.grafana_hr_metrics() FROM anon, public;
GRANT EXECUTE ON FUNCTION public.grafana_hr_metrics() TO grafana_ro, authenticated;

-- =============================================================================
-- 5. GRANT MINIMAL
-- =============================================================================
GRANT SELECT ON public.v_grafana_probe_snapshots TO grafana_ro;

COMMIT;

NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- VERIFIKASI (jalankan setelah COMMIT)
-- =============================================================================
-- 1) Role hanya melihat 1 view + 2 fungsi agregat:
--    SELECT table_name FROM information_schema.table_privileges
--    WHERE grantee = 'grafana_ro';
--
-- 2) Tidak ada akses tabel PII (harus 0 baris):
--    SELECT table_name FROM information_schema.table_privileges
--    WHERE grantee = 'grafana_ro'
--      AND table_name IN ('employees','employee_profiles','attendance_records',
--                         'employee_documents','leave_requests','todo_tasks');
--
-- 3) Uji sebagai role tersebut. WAJIB `SET SESSION AUTHORIZATION` (bukan `SET ROLE`):
--    gerbang fungsi memeriksa `session_user`, dan `SET ROLE` tidak mengubahnya.
--    SET SESSION AUTHORIZATION grafana_ro;
--    SELECT count(*) FROM public.v_grafana_probe_snapshots;      -- boleh
--    SELECT public.grafana_hr_metrics();                        -- boleh
--    SELECT * FROM public.grafana_rejections_daily(7);          -- boleh
--    SELECT public.monitoring_hr_summary(7,1);                  -- harus permission denied
--    SELECT count(*) FROM public.employees;                     -- harus permission denied
--    SELECT count(*) FROM public.monitoring_heartbeats;         -- harus permission denied
--    RESET SESSION AUTHORIZATION;
