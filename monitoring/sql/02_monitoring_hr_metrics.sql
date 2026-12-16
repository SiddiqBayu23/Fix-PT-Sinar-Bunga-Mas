-- =============================================================================
-- MIGRASI 02 — METRIK LOGIN & PENOLAKAN (Dashboard Monitoring)
--
-- Prasyarat:
--   1. layanan/setup schema + RLS (public.is_admin(), public.is_verified_user()).
--   2. monitoring/sql/01_monitoring_schema_and_rls.sql (untuk metrik gagal login
--      dari app_events; bagian itu otomatis nonaktif bila tabel belum ada).
--   3. Aman dijalankan ulang (idempotent).
--
-- Isi:
--   - v_monitoring_rejections_30d : penolakan absen/izin/lembur/shift/dokumen/exit
--   - monitoring_login_access()   : akun yang tidak bisa login (employees x auth.users)
--   - monitoring_hr_summary()     : satu RPC untuk semua metrik HR di dashboard
--
-- Keamanan:
--   - anon: NOL akses (view di-revoke, RPC tanpa grant).
--   - authenticated: view boleh dibaca (security_invoker -> RLS tabel sumber),
--     RPC hanya mengembalikan data bila public.is_admin() true.
--   - service_role (cron): bypass guard untuk digest/alert.
-- =============================================================================

BEGIN;

-- =============================================================================
-- 1. VIEW PENOLAKAN 30 HARI (satu bentuk baris untuk 6 kategori)
--    security_invoker = RLS tabel sumber tetap berlaku bagi pemanggil.
-- =============================================================================
CREATE OR REPLACE VIEW public.v_monitoring_rejections_30d
WITH (security_invoker = true) AS
SELECT * FROM (
    SELECT 'absen'::text AS kategori,
           (a.validated_at AT TIME ZONE 'Asia/Jakarta')::date AS decided_date_wib,
           a.employee_uid,
           e.nik,
           e.name,
           a.admin_validation_notes::text AS reason,
           a.validated_by::text AS decided_by,
           a.validated_at AS decided_at
    FROM public.attendance_records a
    JOIN public.employees e ON e.uid = a.employee_uid
    WHERE a.admin_validation_status = 'Ditolak'

    UNION ALL

    SELECT 'izin_cuti',
           (l.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
           l.employee_uid,
           e.nik,
           e.name,
           left(l.reason::text, 120),
           l.reviewed_by::text,
           l.updated_at
    FROM public.leave_requests l
    JOIN public.employees e ON e.uid = l.employee_uid
    WHERE l.status = 'Ditolak'

    UNION ALL

    SELECT 'lembur',
           (o.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
           o.employee_uid,
           e.nik,
           e.name,
           left(o.reason::text, 120),
           o.reviewed_by::text,
           o.updated_at
    FROM public.overtime_requests o
    JOIN public.employees e ON e.uid = o.employee_uid
    WHERE o.status = 'Ditolak'

    UNION ALL

    SELECT 'tukar_shift',
           (s.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
           s.employee_uid,
           e.nik,
           e.name,
           left(s.reason::text, 120),
           s.reviewed_by::text,
           s.updated_at
    FROM public.shift_swap_requests s
    JOIN public.employees e ON e.uid = s.employee_uid
    WHERE s.status = 'Ditolak'

    UNION ALL

    SELECT 'dokumen',
           (d.validated_at AT TIME ZONE 'Asia/Jakarta')::date,
           d.employee_uid,
           e.nik,
           e.name,
           left(d.validation_notes::text, 120),
           d.validated_by::text,
           d.validated_at
    FROM public.employee_documents d
    JOIN public.employees e ON e.uid = d.employee_uid
    WHERE d.validation_status = 'Ditolak'

    UNION ALL

    SELECT 'exit_clearance',
           (x.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
           x.employee_uid,
           e.nik,
           e.name,
           left(x.reason::text, 120),
           x.reviewed_by::text,
           x.updated_at
    FROM public.exit_clearance_requests x
    JOIN public.employees e ON e.uid = x.employee_uid
    WHERE x.status = 'Ditolak'
) v
WHERE v.decided_at >= NOW() - INTERVAL '30 days';

REVOKE ALL ON public.v_monitoring_rejections_30d FROM anon, public;
GRANT SELECT ON public.v_monitoring_rejections_30d TO authenticated;

-- =============================================================================
-- 2. RPC: AKUN YANG TIDAK BISA LOGIN
--    Alasan mengikuti gate aplikasi (evaluateEmployeeLoginAccess):
--      unregistered  -> tidak ada baris employees untuk auth user ini
--      auth_deleted  -> auth user sudah dihapus, baris employees masih ada
--      deactivated   -> employees.is_active = false
--      banned        -> auth.users.banned_until > now()
--      unverified    -> email belum dikonfirmasi
--      email_mismatch-> employees.email beda dengan auth.users.email
--      never_logged_in -> akun valid tetapi belum pernah login (bukan blocked)
-- =============================================================================
CREATE OR REPLACE FUNCTION public.monitoring_login_access(
    p_limit INTEGER DEFAULT 50
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_limit   INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
    v_payload JSONB;
BEGIN
    IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    WITH base AS (
        SELECT e.uid, e.nik, e.name, e.email, e.is_active,
               u.id                AS auth_id,
               u.email             AS auth_email,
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
                 WHEN lower(coalesce(email, '')) <> lower(coalesce(auth_email, ''))
                                                    THEN 'email_mismatch'
                 WHEN last_sign_in_at IS NULL       THEN 'never_logged_in'
               END AS issue
        FROM base
    ), orphans AS (
        -- Auth user yang login-nya ditolak aplikasi karena tidak punya baris employees
        -- (evaluateEmployeeLoginAccess -> 'unregistered'). admin_grants dikecualikan
        -- agar akun admin hasil grant tidak dihitung sesat.
        SELECT u.id::text AS uid,
               u.email,
               u.email_confirmed_at,
               u.banned_until,
               u.last_sign_in_at,
               u.deleted_at
        FROM auth.users u
        LEFT JOIN public.employees e ON e.uid = u.id::text
        LEFT JOIN public.admin_grants g ON g.uid = u.id::text
        WHERE e.uid IS NULL AND g.uid IS NULL
    ), orphan_flagged AS (
        SELECT orphans.*,
               CASE
                 WHEN deleted_at IS NOT NULL     THEN 'auth_deleted'
                 WHEN banned_until > NOW()       THEN 'banned'
                 WHEN email_confirmed_at IS NULL THEN 'unverified'
                 ELSE 'unregistered'
               END AS issue
        FROM orphans
    )
    SELECT jsonb_build_object(
        'employees_total',   (SELECT count(*) FROM base),
        'employees_active',  (SELECT count(*) FROM base WHERE is_active),
        'orphan_auth_users', (SELECT count(*) FROM orphan_flagged),
        'can_login', GREATEST(0,
            (SELECT count(*) FROM base WHERE is_active)
          - (SELECT count(*) FROM flagged
             WHERE is_active AND issue IS NOT NULL AND issue <> 'never_logged_in')),
        'never_logged_in', (SELECT count(*) FROM flagged WHERE issue = 'never_logged_in'),
        'blocked_total',
            (SELECT count(*) FROM flagged
             WHERE issue IS NOT NULL AND issue <> 'never_logged_in')
          + (SELECT count(*) FROM orphan_flagged),
        'by_reason', COALESCE((
            SELECT jsonb_object_agg(issue, cnt)
            FROM (
                SELECT issue, sum(cnt)::integer AS cnt
                FROM (
                    SELECT issue, count(*) AS cnt
                    FROM flagged
                    WHERE issue IS NOT NULL
                    GROUP BY issue
                    UNION ALL
                    SELECT issue, count(*)
                    FROM orphan_flagged
                    GROUP BY issue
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
        ),
        'detail', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'nik', nik,
                       'name', name,
                       'email', email,
                       'is_active', is_active,
                       'issue', issue,
                       'banned_until', banned_until,
                       'last_sign_in_at', last_sign_in_at
                   ) ORDER BY issue, nik)
            FROM (
                SELECT nik, name, email, is_active, issue, banned_until, last_sign_in_at
                FROM flagged
                WHERE issue IS NOT NULL
                UNION ALL
                SELECT '-'::varchar AS nik, ''::varchar AS name, email, TRUE AS is_active,
                       issue, banned_until, last_sign_in_at
                FROM orphan_flagged
                ORDER BY issue, nik
                LIMIT v_limit
            ) d
        ), '[]'::jsonb)
    ) INTO v_payload;

    RETURN v_payload;
END;
$$;

REVOKE ALL ON FUNCTION public.monitoring_login_access(INTEGER) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.monitoring_login_access(INTEGER) TO authenticated;

-- =============================================================================
-- 3. RPC: RINGKASAN HR (AKSES LOGIN + PENOLAKAN + GAGAL LOGIN TELEMETRY)
--    Dipanggil dashboard HRD dan Edge Function cron. Satu round trip.
-- =============================================================================
CREATE OR REPLACE FUNCTION public.monitoring_hr_summary(
    p_days  INTEGER DEFAULT 7,
    p_limit INTEGER DEFAULT 50
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_days  INTEGER := GREATEST(1, LEAST(COALESCE(p_days, 7), 30));
    v_limit INTEGER := GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
    v_from  TIMESTAMPTZ := NOW() - make_interval(days => GREATEST(1, LEAST(COALESCE(p_days, 7), 30)));
    v_login JSONB;
    v_rej   JSONB;
    v_fail  JSONB := '{"available": false}'::jsonb;
BEGIN
    IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    v_login := public.monitoring_login_access(v_limit);

    WITH rej AS (
        SELECT * FROM public.v_monitoring_rejections_30d
        WHERE decided_at >= v_from
    )
    SELECT jsonb_build_object(
        'window_days', v_days,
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
                FROM rej
                GROUP BY kategori
            ) c
        ), '[]'::jsonb),
        'daily', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'tanggal', d,
                       'kategori', kategori,
                       'jumlah', cnt
                   ) ORDER BY d, kategori)
            FROM (
                SELECT decided_date_wib AS d, kategori, count(*) AS cnt
                FROM rej
                WHERE decided_date_wib IS NOT NULL
                GROUP BY 1, 2
            ) x
        ), '[]'::jsonb),
        'by_stage', jsonb_build_object(
            'izin_cuti_supervisor', (SELECT count(*) FROM public.leave_requests
                WHERE supervisor_status = 'Ditolak' AND updated_at >= v_from),
            'izin_cuti_hrd', (SELECT count(*) FROM public.leave_requests
                WHERE hrd_status = 'Ditolak' AND updated_at >= v_from),
            'lembur_supervisor', (SELECT count(*) FROM public.overtime_requests
                WHERE supervisor_status = 'Ditolak' AND updated_at >= v_from),
            'lembur_hrd', (SELECT count(*) FROM public.overtime_requests
                WHERE hrd_status = 'Ditolak' AND updated_at >= v_from),
            'tukar_shift_peer', (SELECT count(*) FROM public.shift_swap_requests
                WHERE peer_status = 'Ditolak' AND updated_at >= v_from),
            'tukar_shift_hrd', (SELECT count(*) FROM public.shift_swap_requests
                WHERE hrd_status = 'Ditolak' AND updated_at >= v_from)
        ),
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
        ),
        'detail', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'kategori', kategori,
                       'tanggal', decided_date_wib,
                       'nik', nik,
                       'name', name,
                       'alasan', reason,
                       'oleh', decided_by
                   ) ORDER BY decided_at DESC)
            FROM (
                SELECT * FROM rej
                ORDER BY decided_at DESC
                LIMIT v_limit
            ) d
        ), '[]'::jsonb)
    ) INTO v_rej;

    -- Metrik percobaan gagal login hanya ada bila SQL 01 sudah dijalankan.
    -- GoTrue tidak mencatat login gagal di auth.audit_log_entries, jadi satu-satunya
    -- sumber adalah telemetry klien (event auth_login_failed / auth_rate_limited).
    IF to_regclass('public.app_events') IS NOT NULL THEN
        -- Setiap agregat memakai subquery sendiri: `payload` hanya ada di dalam
        -- app_events, bukan di level query luar.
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
                ), '{}'::jsonb),
                'hourly', COALESCE((
                    SELECT jsonb_agg(jsonb_build_object(
                               'jam_wib', jam,
                               'attempts', attempts,
                               'accounts', accounts
                           ) ORDER BY jam)
                    FROM (
                        SELECT to_char(
                                   date_trunc('hour', created_at AT TIME ZONE 'Asia/Jakarta'),
                                   'YYYY-MM-DD"T"HH24:00'
                               ) AS jam,
                               count(*) AS attempts,
                               count(DISTINCT NULLIF(payload->>'email_hash', '')) AS accounts
                        FROM public.app_events
                        WHERE event IN ('auth_login_failed', 'auth_rate_limited')
                          AND created_at >= NOW() - INTERVAL '24 hours'
                        GROUP BY 1
                    ) h
                ), '[]'::jsonb)
            )
        $q$ INTO v_fail;
    END IF;

    RETURN jsonb_build_object(
        'generated_at', NOW(),
        'window_days', v_days,
        'login_access', v_login,
        'rejections', v_rej,
        'login_failed_24h', v_fail
    );
END;
$$;

REVOKE ALL ON FUNCTION public.monitoring_hr_summary(INTEGER, INTEGER) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.monitoring_hr_summary(INTEGER, INTEGER) TO authenticated;

COMMIT;

-- Wajib agar PostgREST langsung mengenali view & fungsi baru
NOTIFY pgrst, 'reload schema';