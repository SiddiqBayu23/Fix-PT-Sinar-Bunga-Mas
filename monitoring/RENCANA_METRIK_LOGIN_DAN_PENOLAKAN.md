# Rencana Koding: Metrik Login & Penolakan (Dashboard Monitoring v3)

Status: **diimplementasikan 2026-12-08**. SQL `sql/02_monitoring_hr_metrics.sql` wajib dijalankan manual di Supabase SQL Editor.
Ruang lingkup: menjawab dua pertanyaan operasional HRD —
1. *Berapa user yang tidak bisa login, dan kenapa?*
2. *Berapa user yang ketolak (absen / izin-cuti / lembur / tukar shift / dokumen / keluar), per kategori dan per orang?*

---

## 1. Hasil investigasi (bukti, bukan asumsi)

### 1.1 Git & GitHub

| Temuan | Bukti |
|---|---|
| Root repo GitHub = folder `frontend/`, bukan root proyek | `git -C frontend rev-parse --show-toplevel` → `.../frontend`; `GET /repos/.../contents/` hanya berisi `src`, `supabase/functions` tidak ada, `layanan/`, `monitoring/` **tidak ada** |
| `monitoring/` (dan `layanan/`) belum masuk repo | `curl api.github.com/.../contents/monitoring` → 404; `git ls-files monitoring` → kosong |
| Fallback heartbeat di dashboard mati | `raw.githubusercontent.com/.../main/monitoring/data/heartbeat.jsonl` → **404** |
| Tidak ada laporan issue | `GET /issues?state=all` → `[]`; `open_issues_count: 0` |
| Workflow monitoring belum ada di repo | `.github/workflows/` hanya `nightly-backup-gdrive.yml` (template `monitoring.yml` masih di `monitoring/templates/`) |
| Commit terkait login terakhir | `d65fad7 fix: handle flow_state_already_used error and guard OAuth double-click`, `c3e52d2 feat: add admin cloud connection checks and fix OAuth redirect/profile init` |

Konsekuensi: "cari di GitHub untuk membenarkan masalah" tidak menghasilkan referensi bug — **masalahnya bukan di kode GitHub, tapi di objek monitoring yang belum pernah di-deploy**. Itu yang harus dibereskan lebih dulu.

### 1.2 Database produksi (dicek tanpa kredensial, via PostgREST anon)

| Objek | Hasil | Arti |
|---|---|---|
| `app_events` | `404 PGRST205` | **SQL `01_monitoring_schema_and_rls.sql` belum dijalankan** |
| `app_metrics_daily`, `monitoring_heartbeats`, `v_monitoring_admin_summary` | `404 PGRST205` | idem |
| `rpc/run_monitoring_maintenance` | `404 PGRST202` | idem |
| `rpc/is_admin`, `rpc/is_verified_user` | `200` (false untuk anon) | prasyarat RLS seed sudah ada |
| `attendance_records.admin_validation_status/…_notes/validated_at` | `200` | kolom penolakan absen tersedia |
| `leave_requests / overtime_requests / shift_swap_requests` (`status`, `supervisor_status`, `hrd_status`, `peer_status`) | `200` | tahap penolakan bisa dihitung |
| `employee_documents.validation_status` | `200` | penolakan KTP/KK tersedia |
| `exit_clearance_requests.status` | `200` | penolakan pengunduran diri tersedia |
| `employees.is_active` | `200` | status akun tersedia |

Artinya: **metrik penolakan bisa langsung jalan tanpa mengubah frontend**, karena datanya sudah ada di tabel. Yang belum ada hanya objek monitoring-nya.

### 1.3 Sumber data "gagal login" — batas keras

- GoTrue **tidak mencatat percobaan login gagal** ke `auth.audit_log_entries`. Daftar `AuditAction` tidak punya `login_failed`; `models.NewAuditLogEntry(..., models.LoginAction, ...)` hanya dipanggil pada jalur sukses (`internal/api/token.go` baris 238 & 334, tag `v2.199.0`).
  Sumber: `raw.githubusercontent.com/supabase/auth/v2.199.0/internal/models/audit_log_entry.go`, `.../internal/api/token.go`.
- Log percobaan gagal hanya tersedia di **Supabase Logs (ClickHouse) / Management API**, tidak bisa di-query lewat SQL/PostgREST.
- Maka: histori "salah password" **tidak bisa direkonstruksi**. Hitungan riil baru mulai ada setelah telemetry klien (`auth_login_failed`) terpasang.
- Yang **bisa** dihitung sekarang tanpa telemetry adalah *akun yang pasti tidak bisa masuk*, karena gate login aplikasi deterministik:

```ts
// frontend/src/utils/hrisLogic.ts:2981  evaluateEmployeeLoginAccess()
!emailVerified                      -> reason 'unverified'
employee.active === false           -> reason 'deactivated'
tidak ada baris employees           -> reason 'unregistered'
```

- Deaktivasi akun = `ban_duration '876000h'` + `employees.is_active=false` (`supabase/functions/set-employee-active/index.ts`), jadi ada dua sumber yang bisa **drift** (is_active true tapi auth banned, atau sebaliknya).
- Shim data layer memetakan `active: r.is_active !== false` (`frontend/src/utils/supabaseDb.ts:276`), jadi gate login membaca tabel `employees` Supabase, bukan Firestore.
- Implementasi final juga menghitung arah sebaliknya: auth user tanpa baris `employees` (`unregistered`, kecuali uid yang ada di `admin_grants`), karena user seperti itu lolos Auth tetapi ditolak aplikasi.

---

## 2. Definisi metrik

Huruf A = akses/login, B = penolakan. Semua "hari ini" memakai WIB (`Asia/Jakarta`).

| ID | Metrik | Definisi SQL | Sumber | Butuh telemetry? |
|---|---|---|---|---|
| A1 | Akun aktif yang tidak bisa login | `employees.is_active=true` AND (`email_confirmed_at IS NULL` OR `banned_until > now()` OR tidak ada `auth.users`) | `employees` × `auth.users` | tidak |
| A2 | Rincian per alasan | `missing_auth_user`, `unregistered`, `auth_deleted`, `deactivated`, `banned`, `unverified`, `email_mismatch`, `never_logged_in` | idem | tidak |
| A3 | Drift status akun | `is_active=true` tapi banned, atau `is_active=false` tapi tidak banned | idem | tidak |
| A4 | Percobaan login gagal 24 jam | `count(*)` `app_events.event='auth_login_failed'` + `payload->>'reason'` | `app_events` | **ya** |
| A5 | Akun unik yang gagal login 24 jam | `count(distinct payload->>'email_hash')` | `app_events` | **ya** |
| B1 | Absen ditolak HRD/supervisor | `attendance_records.admin_validation_status='Ditolak'` | tabel HR | tidak |
| B2 | Izin/cuti ditolak | `leave_requests.status='Ditolak'` (+ tahap `supervisor_status`/`hrd_status`) | tabel HR | tidak |
| B3 | Lembur ditolak | `overtime_requests.status='Ditolak'` | tabel HR | tidak |
| B4 | Tukar shift ditolak | `shift_swap_requests.status='Ditolak'` (+ `peer_status`) | tabel HR | tidak |
| B5 | Dokumen KTP/KK ditolak | `employee_documents.validation_status='Ditolak'` | tabel HR | tidak |
| B6 | Pengunduran diri ditolak | `exit_clearance_requests.status='Ditolak'` | tabel HR | tidak |
| B7 | Backlog menunggu | hitungan `Menunggu` pada 5 kategori di atas | tabel HR | tidak |

Catatan: "user ketolak" ambigu di aplikasi ini; rencana ini mencakup **keduanya** — ditolak masuk aplikasi (A1/A2) dan pengajuan/absen yang ditolak (B1–B7) — dengan label terpisah supaya tidak tertukar.

---

## 3. Arsitektur data (setelah perubahan)

```mermaid
flowchart LR
  subgraph Klien
    L[LoginView / HrisContext] -->|auth_login_failed + reason + email_hash| T[telemetry.ts]
  end
  T -->|Edge Function telemetry| E[(app_events)]
  subgraph DB
    E --> R1[v_monitoring_admin_summary]
    AU[(auth.users)] --> RPC[monitoring_hr_summary]
    HR[(attendance / leave / overtime / shift_swap / documents / exit_clearance)] --> RPC
    EMP[(employees)] --> RPC
  end
  RPC --> D[dashboard.html tab HRD]
  R1 --> D
  CRON[monitoring-cron] --> RPC
  RPC --> TG[telegram-alert]
```

Satu panggilan baru `rpc/monitoring_hr_summary` mengembalikan A1–B7 sekaligus (satu round trip, konsisten dengan pola `run_monitoring_maintenance` yang sudah ada).

---

## 4. Perubahan file

| # | File | Aksi | Isi |
|---|---|---|---|
| 1 | `monitoring/sql/02_monitoring_hr_metrics.sql` | **baru** | RPC `monitoring_hr_summary`, view `v_monitoring_rejections_30d`, grant/revoke |
| 2 | `monitoring/dashboard.html` | ubah | 3 KPI + 3 tabel di `#tab-hrd`, `loadHrdMetrics()` memanggil RPC baru |
| 3 | `monitoring/scripts/probe.mjs` | ubah | cek ke-13 `supabase_monitoring_ready` (deteksi migrasi belum jalan) |
| 4 | `monitoring/templates/frontend/telemetry.ts` → `frontend/src/utils/telemetry.ts` | salin | modul telemetry (sudah ada, tinggal dipasang) |
| 5 | `frontend/src/main.tsx` | ubah | `initTelemetry()` setelah `render` |
| 6 | `frontend/src/supabase.ts` | ubah | `classifySupabaseAuthError()` mengembalikan `{ code, message }`; `mapSupabaseAuthError` tetap ada (wrapper) |
| 7 | `frontend/src/context/HrisContext.tsx` | ubah | kirim `auth_login_failed` (reason + email_hash) & `auth_login_ok` |
| 8 | `supabase/functions/telemetry/index.ts` | **baru** | salin template, `verify_jwt=false`, allowlist sudah memuat `auth_login_failed` |
| 9 | `monitoring/README.md`, `RENCANA_SISTEM_MONITORING.md` | ubah | dokumentasi metrik baru + urutan aktivasi |
| 10 | `monitoring/templates/github-workflows/monitoring.yml` | aktifkan | butuh `monitoring/` masuk repo (lihat risiko R1) |

Tidak ada perubahan pada tabel HR yang sudah ada, tidak ada kolom baru di tabel bisnis.

---

## 5. SQL baru (`02_monitoring_hr_metrics.sql`) — inti

```sql
BEGIN;

-- 1) VIEW penolakan 30 hari, satu bentuk baris untuk semua kategori.
CREATE OR REPLACE VIEW public.v_monitoring_rejections_30d
WITH (security_invoker = true) AS
SELECT 'absen'::text AS kategori,
       (a.validated_at AT TIME ZONE 'Asia/Jakarta')::date AS decided_date_wib,
       a.employee_uid, e.nik, e.name,
       a.admin_validation_notes AS reason, a.validated_by AS decided_by, a.validated_at AS decided_at
FROM public.attendance_records a
JOIN public.employees e ON e.uid = a.employee_uid
WHERE a.admin_validation_status = 'Ditolak'
UNION ALL
SELECT 'izin_cuti', (l.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
       l.employee_uid, e.nik, e.name,
       left(l.reason, 120), l.reviewed_by, l.updated_at
FROM public.leave_requests l JOIN public.employees e ON e.uid = l.employee_uid
WHERE l.status = 'Ditolak'
UNION ALL
SELECT 'lembur', (o.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
       o.employee_uid, e.nik, e.name, left(o.reason, 120), o.reviewed_by, o.updated_at
FROM public.overtime_requests o JOIN public.employees e ON e.uid = o.employee_uid
WHERE o.status = 'Ditolak'
UNION ALL
SELECT 'tukar_shift', (s.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
       s.employee_uid, e.nik, e.name, left(s.reason, 120), s.reviewed_by, s.updated_at
FROM public.shift_swap_requests s JOIN public.employees e ON e.uid = s.employee_uid
WHERE s.status = 'Ditolak'
UNION ALL
SELECT 'dokumen', (d.validated_at AT TIME ZONE 'Asia/Jakarta')::date,
       d.employee_uid, e.nik, e.name, left(d.validation_notes, 120), d.validated_by, d.validated_at
FROM public.employee_documents d JOIN public.employees e ON e.uid = d.employee_uid
WHERE d.validation_status = 'Ditolak'
UNION ALL
SELECT 'exit_clearance', (x.updated_at AT TIME ZONE 'Asia/Jakarta')::date,
       x.employee_uid, e.nik, e.name, left(x.reason, 120), x.reviewed_by, x.updated_at
FROM public.exit_clearance_requests x JOIN public.employees e ON e.uid = x.employee_uid
WHERE x.status = 'Ditolak';

GRANT SELECT ON public.v_monitoring_rejections_30d TO authenticated;

-- 2) RPC ringkasan: akses login + penolakan + (opsional) gagal login telemetry.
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
    v_from  TIMESTAMPTZ := NOW() - make_interval(days => v_days);
    v_login JSONB;
    v_rej   JSONB;
    v_fail  JSONB := '{"available": false}'::jsonb;
BEGIN
    -- Gerbang: hanya HRD (is_admin) atau service_role (cron).
    IF NOT (public.is_admin() OR auth.role() = 'service_role') THEN
        RAISE EXCEPTION 'Akses ditolak: hanya Admin HRD.'
            USING ERRCODE = '42501';
    END IF;

    -- A) Akses login: hitung per alasan, cocok dengan evaluateEmployeeLoginAccess().
    WITH e AS (
        SELECT e.uid, e.nik, e.name, e.email, e.is_active,
               u.id            AS auth_id,
               u.email         AS auth_email,
               u.email_confirmed_at,
               u.banned_until,
               u.last_sign_in_at,
               u.deleted_at
        FROM public.employees e
        LEFT JOIN auth.users u ON u.id::text = e.uid
    ), flagged AS (
        SELECT *,
               CASE
                 WHEN auth_id IS NULL                       THEN 'missing_auth_user'
                 WHEN deleted_at IS NOT NULL                THEN 'auth_deleted'
                 WHEN NOT is_active                         THEN 'deactivated'
                 WHEN banned_until > NOW()                  THEN 'banned'
                 WHEN email_confirmed_at IS NULL            THEN 'unverified'
                 WHEN lower(coalesce(email,'')) <> lower(coalesce(auth_email,'')) THEN 'email_mismatch'
                 WHEN last_sign_in_at IS NULL               THEN 'never_logged_in'
               END AS issue
        FROM e
    )
    SELECT jsonb_build_object(
        'employees_total',  (SELECT count(*) FROM e),
        'employees_active', (SELECT count(*) FROM e WHERE is_active),
        'blocked_total',    (SELECT count(*) FROM flagged WHERE issue IS NOT NULL AND issue <> 'never_logged_in'),
        'by_reason', COALESCE((
            SELECT jsonb_object_agg(issue, cnt) FROM (
                SELECT issue, count(*) AS cnt FROM flagged
                WHERE issue IS NOT NULL GROUP BY issue
            ) s), '{}'::jsonb),
        'drift', jsonb_build_object(
            'active_but_banned', (SELECT count(*) FROM flagged WHERE is_active AND banned_until > NOW()),
            'inactive_but_not_banned', (SELECT count(*) FROM flagged
                WHERE NOT is_active AND auth_id IS NOT NULL
                  AND (banned_until IS NULL OR banned_until <= NOW()))
        ),
        'detail', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'nik', nik, 'name', name, 'email', email,
                'is_active', is_active, 'issue', issue,
                'banned_until', banned_until, 'last_sign_in_at', last_sign_in_at
            ) ORDER BY issue, nik)
            FROM (SELECT * FROM flagged WHERE issue IS NOT NULL LIMIT v_limit) d
        ), '[]'::jsonb)
    ) INTO v_login;

    -- B) Penolakan: agregat per kategori + tahap + backlog + rincian terbaru.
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
                'kategori', kategori, 'jumlah', cnt,
                'karyawan', emp_cnt
            ) ORDER BY cnt DESC)
            FROM (SELECT kategori, count(*) cnt, count(DISTINCT employee_uid) emp_cnt
                  FROM rej GROUP BY kategori) c), '[]'::jsonb),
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
            'izin_cuti', (SELECT count(*) FROM public.leave_requests WHERE status = 'Menunggu'),
            'lembur', (SELECT count(*) FROM public.overtime_requests WHERE status = 'Menunggu'),
            'tukar_shift', (SELECT count(*) FROM public.shift_swap_requests WHERE status = 'Menunggu'),
            'dokumen', (SELECT count(*) FROM public.employee_documents
                        WHERE validation_status = 'Menunggu')
        ),
        'detail', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'kategori', kategori, 'tanggal', decided_date_wib,
                'nik', nik, 'name', name, 'alasan', reason, 'oleh', decided_by
            ) ORDER BY decided_at DESC)
            FROM (SELECT * FROM rej ORDER BY decided_at DESC LIMIT v_limit) d
        ), '[]'::jsonb)
    ) INTO v_rej;

    -- C) Gagal login (hanya bila app_events sudah ada; SQL 01 bisa belum jalan).
    IF to_regclass('public.app_events') IS NOT NULL THEN
        EXECUTE $q$
            SELECT jsonb_build_object(
              'available', true,
              'window_hours', 24,
              'attempts', count(*),
              'accounts', count(DISTINCT payload->>'email_hash'),
              'by_reason', COALESCE(jsonb_object_agg(reason, cnt), '{}'::jsonb)
            )
            FROM (
              SELECT COALESCE(payload->>'reason','unknown') reason, count(*) cnt
              FROM public.app_events
              WHERE event IN ('auth_login_failed','auth_rate_limited')
                AND created_at >= NOW() - INTERVAL '24 hours'
              GROUP BY 1
            ) s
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
NOTIFY pgrst, 'reload schema';
```

Catatan implementasi SQL:
- `SECURITY DEFINER` + `SET search_path = public, auth` wajib, karena `auth.users` tidak diekspos PostgREST.
- Gerbang `is_admin()` menjaga agar anon/employee tidak bisa membaca email & status akun.
- `v_monitoring_rejections_30d` memakai `security_invoker=true` supaya RLS tabel sumber tetap berlaku saat HRD memanggilnya; akses lewat RPC memakai definer + gerbang eksplisit.
- Tidak ada `SELECT *` ke luar; hanya kolom yang dipakai.

---

## 6. Telemetry untuk A4/A5 (login gagal)

1. `frontend/src/supabase.ts` — tambah, tanpa mengubah 20+ pemanggil lama:

```ts
export type AuthErrorCode =
  | 'invalid_credentials' | 'email_not_confirmed' | 'banned'
  | 'rate_limited' | 'email_rate_limit' | 'otp_expired'
  | 'already_registered' | 'oauth_exchange' | 'flow_state_used'
  | 'network' | 'unknown';

export function classifySupabaseAuthError(err: unknown): { code: AuthErrorCode; message: string } {
  /* isi = rantai if yang sekarang ada di mapSupabaseAuthError */
}
export function mapSupabaseAuthError(err: unknown): string {
  return classifySupabaseAuthError(err).message;
}
```

2. `HrisContext.loginWithEmail` — tambah dua panggilan (fail-silent, tidak mengubah alur):

```ts
// sesudah signInWithPassword error:
trackTelemetry('auth_login_failed', 'warn', {
  reason: code,
  email_hash: hashEmail(cleanEmail),   // sha256(lowercase(email) + VITE_TELEMETRY_SALT) → 16 hex
});
// sesudah verifyInteractiveSignIn lolos:
trackTelemetry('auth_login_ok', 'info', { role: currentRole });
```

3. `hashEmail` di `telemetry.ts`: `crypto.subtle.digest('SHA-256', ...)` + salt dari `VITE_TELEMETRY_SALT`; bila salt kosong, kirim hanya `email_domain` (lebih lemah, tanpa identitas akun). Tidak pernah mengirim email mentah — Edge Function memang sudah menyaring pola email.
4. Edge Function `telemetry`: **tanpa perubahan allowlist** (`auth_login_failed`, `auth_rate_limited` sudah ada di `PRELOGIN_EVENTS`); sanitizer sudah membatasi 16 key/1800 byte.

---

## 7. Perubahan dashboard (`monitoring/dashboard.html`)

Visualisasi memakai grafik SVG/donut tanpa dependensi (warna dari CSS variable). Lapis 1 memakai **time series** berbasis timestamp snapshot: garis latensi + pita non-OK, matriks ketersediaan per cek, dan tabel insiden hasil deteksi transisi status (bukan sekadar hitungan agregat). Selain itu: batang jumlah event 24 jam, batang per alasan akun terhalang, batang gagal login per alasan, batang kategori penolakan, kolom bertumpuk tren penolakan harian, donut presensi hari ini, dan donut status akses akun (tab HRD). Tabel tetap tersedia sebagai rincian.

Tambahan di `#tab-hrd` (setelah KPI yang ada):

```html
<div class="card"><div class="kpi-label">Akun Tidak Bisa Login</div>
  <div class="kpi-val" id="hrdBlocked">-</div><div class="sub" id="hrdBlockedSub">-</div></div>
<div class="card"><div class="kpi-label">Gagal Login 24 Jam</div>
  <div class="kpi-val" id="hrdLoginFailed">-</div><div class="sub" id="hrdLoginFailedSub">-</div></div>
<div class="card"><div class="kpi-label">Penolakan 7 Hari</div>
  <div class="kpi-val" id="hrdRejected">-</div><div class="sub" id="hrdRejectedSub">-</div></div>
```

Tabel baru: `#blockedBody` (NIK, nama, alasan akses, banned sampai, login terakhir), `#rejCategoryBody` (kategori, jumlah, karyawan), `#rejRecentBody` (tanggal, kategori, NIK, nama, alasan, oleh).

`loadHrdMetrics()`: satu fetch tambahan

```js
fetch(`${SB_URL}/rest/v1/rpc/monitoring_hr_summary`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ p_days: 7, p_limit: 50 }),
})
```

Perilaku saat belum siap:
- RPC 404 → pesan "Jalankan `sql/02_monitoring_hr_metrics.sql`" (bukan crash).
- `login_failed_24h.available === false` → kartu menampilkan "telemetry belum aktif", bukan `0` (menghindari angka menyesatkan).

---

## 8. Probe: deteksi "monitoring belum di-deploy"

Cek ke-13 `supabase_monitoring_ready` (anon, tanpa kredensial):
- `GET /rest/v1/app_events?select=id&limit=0` dan `.../v_monitoring_admin_summary?...`
- `404/PGRST205` → **WARN**: "migrasi monitoring belum dijalankan"
- `401/403` atau `200` → **OK** (objek ada; anon memang tidak boleh membaca)

README "12 cek" diperbarui menjadi 13.

---

## 9. Urutan rollout & verifikasi

| Fase | Isi | Verifikasi (harus dijalankan) |
|---|---|---|
| **P0** | Jalankan `01` lalu `02` di Supabase SQL Editor | anon: `rpc/monitoring_hr_summary` → 401/403; HRD JWT: → JSON dengan key `login_access`, `rejections`, `login_failed_24h`; `available:false` sebelum telemetry |
| **P1** | Dashboard: 3 KPI + 3 tabel | `npm run dev`, login HRD, angka cocok dengan query manual `select count(*) from attendance_records where admin_validation_status='Ditolak'`; tanpa login → pesan error yang jelas |
| **P2** | Telemetry: salin `telemetry.ts`, `initTelemetry()`, `classifySupabaseAuthError`, event di `loginWithEmail`, deploy Edge Function | Login dengan password salah → baris `app_events(event='auth_login_failed', payload.reason='invalid_credentials')`; dashboard "Gagal Login 24 Jam" naik 1; tanpa email mentah di payload |
| **P3** | Probe + `monitoring.yml` + digest Telegram | `npm run probe` → 13 cek; `supabase_monitoring_ready` OK; digest memuat angka A1–B7 |
| **P4** (opsional) | Publikasikan `monitoring/` ke repo, perbaiki `GITHUB_RAW_HB` | raw URL 200; dashboard memuat heartbeat di `file://` |

Urutan ini sengaja: **P0+P1 memberi 100% metrik penolakan dan "akun tidak bisa login" tanpa menyentuh frontend sama sekali.**

---

## 10. Risiko & keputusan

| # | Risiko | Mitigasi |
|---|---|---|
| R1 | `monitoring/` tidak ada di GitHub → workflow & raw fallback tetap mati | P4 memindahkan `monitoring/` + `layanan/` ke repo (atau submodule); sementara dashboard pakai tombol muat lokal |
| R2 | `auth.users` dibaca lewat `SECURITY DEFINER` → permukaan eskalasi | hanya agregat + detail maks 50 baris, gerbang `is_admin()`, `REVOKE` anon, tidak pernah mengembalikan hash password/token |
| R3 | Email karyawan adalah PII | hanya HRD yang bisa memanggil; dashboard statis tidak menyimpan data (fetch per sesi) |
| R4 | `app_events` retensi 7 hari → tren panjang hilang | rollup `app_metrics_daily` (permanen) tetap dipakai untuk tren; angka A4/A5 berlabel "24 jam" |
| R5 | Under-count gagal login (tab ditutup sebelum flush 10 dtk) | batch kecil + flush saat `visibilitychange` (sudah ada di template); akui sebagai batas bawah, bukan angka absolut |
| R6 | Drift `is_active` vs `banned_until` | metrik `drift` ditampilkan; cron memperingatkan bila > 0 |
| R7 | Zona waktu: `attendance_date` DATE vs `validated_at` TIMESTAMPTZ | semua bucket "hari ini" pakai `AT TIME ZONE 'Asia/Jakarta'`, sama seperti fungsi maintenance yang ada |
| R8 | Penolakan lama tanpa `validated_at` (mis. data migrasi) | view tetap menyertakan baris; filter jendela memakai `decided_at`; baris NULL tidak masuk hitungan jendela (didokumentasikan) |

---

## 11. Di luar lingkup

- Menghitung percobaan login gagal historis sebelum telemetry aktif (tidak mungkin, lihat §1.3).
- Integrasi Supabase Management API / Logs (butuh personal access token, biaya & rahasia baru).
- Telemetry aplikasi Kotlin (platform `android_kotlin` sudah diizinkan; pemasangan di sisi Kotlin terpisah).
- Perubahan pada tabel bisnis HR (tidak ada DDL ke `attendance_records`, `leave_requests`, dst.).

---

## 12. Ringkasan keputusan

1. "Tidak bisa login" dihitung dari **status akun** (deterministik, tanpa telemetry) + **percobaan gagal** (telemetry, baru).
2. "Ketolak" dihitung per kategori pengajuan + absen, dengan tahap penolakan, backlog, dan rincian per karyawan.
3. Semua dijalankan lewat satu RPC `monitoring_hr_summary`, aman untuk anon (ditolak) dan cron (service_role).
4. Tidak ada perubahan skema tabel bisnis; hanya objek monitoring baru + dashboard + telemetry.