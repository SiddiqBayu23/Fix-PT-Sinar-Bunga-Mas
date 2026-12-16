# Rencana Sistem Monitoring & Observabilitas Lengkap (v2.0) — Presensi & HRIS PT Sinar Bunga Mas

> **Status Dokumen:** Spesifikasi Lengkap + Implementasi Siap Pakai Lapis 1 (Terverifikasi Langsung terhadap Produksi).  
> **Lingkup:** Web (`frontend/` di Vercel), Android WebView (`android/`), Android Native (`kotlin/`), Supabase (`iabolqijqtqnzcvcwzlt`), dan Cloudflare R2 + Worker (`sbe-r2-gateway`).  
> **Diperbarui:** 8 Desember 2026.

---

## 0. Evaluasi Kritis terhadap Rancangan Sebelumnya (v1.0)

Rancangan v1.0 sudah tepat dari sisi arah ($0/bulan, 3 lapis, memanfaatkan insiden nyata proyek). Namun setelah diaudit silang terhadap **kode sumber nyata** dan **diuji langsung terhadap endpoint live**, ditemukan **9 celah teknis** yang wajib diperbaiki sebelum dipakai:

| # | Celah di Rancangan v1.0 | Bukti Nyata dari Kode / Probe | Perbaikan di Rancangan v2.0 |
|---|---|---|---|
| 1 | Mengklaim `probe.mjs` tanpa kredensial bisa menjalankan Cek #10 (kuota) & #11 (audit `data:image/` di DB) | Tabel `employees`, `employee_profiles`, `attendance_records`, `employee_documents` tertutup RLS bagi `anon` (`[]`). Probe tanpa token tidak bisa membaca satu baris pun | Dipisah tegas: **Lapis 1 (`probe.mjs`)** khusus cek eksternal bebas kredensial (termasuk cek RLS tidak bocor & schema drift); **Lapis 3 (`monitoring-cron`)** memakai `service_role` untuk audit `data:image/` & rekap HRD |
| 2 | Mengandalkan `sendBeacon` untuk mengirim ke Edge Function `telemetry` sekaligus mewajibkan auth user | API browser `navigator.sendBeacon()` **tidak bisa mengirim header `Authorization: Bearer <jwt>`** | Hybrid: user yang sudah login memakai `fetch(..., { keepalive: true })` dengan header JWT; `sendBeacon` hanya untuk event pra-login dengan allowlist ketat & rate limit IP |
| 3 | Mengira semua cek DB `schedules?select=id,date` sudah cukup | Saat diuji langsung, `schedules.date` membalas **HTTP 400 (`42703 column schedules.date does not exist`)** karena nama kolom PostgreSQL-nya adalah `schedule_date` (`attendance_date` di `attendance_records`) | Lapis 1 memakai **8 query schema-drift `?limit=0`** terhadap nama kolom asli di `database_schema.sql` (`attendance_exempt`, `tax_employment_status`, `ptkp_scheme`, `schedule_date`, `attendance_date`, `bos_addition`, `report_document_url`, dll.) |
| 4 | Mengasumsikan Worker R2 bisa dicek kesehatannya dengan `GET` biasa | `curl GET https://sbe-r2-gateway.faridev33.workers.dev/health` membalas **401 Unauthorized** karena verifikasi JWT berjalan sebelum routing pathname | Disiapkan patch `GET /health` publik ringan di `r2-gateway` (`env.HRIS_BUCKET.head(...)`) untuk membuktikan Worker + binding bucket R2 benar-benar hidup |
| 5 | Menghitung ukuran tabel `app_events`: ~130.000 baris × 250 B ≈ 33 MB/bulan | Mengabaikan overhead PostgreSQL (23 B heap header, alignment, JSONB TOAST, + 3 indeks B-tree) yang membuat 1 baris rata-rata **550–850 B (~75–110 MB/bln)** — boros untuk DB Free 500 MB. Di sisi lain, perubahan lokal `mediaCompression.ts` menaikkan batas kompresi dari 40 KB menjadi **250 KB** | Kurangi kebisingan event (3–5 event bermakna per sesi ≈ **20.000 baris/bln ≈ 12–16 MB/bln**, mengendap **< 4 MB** setelah pangkas 7 hari) dan prioritaskan deteksi fallback `data:image/` 250 KB |
| 6 | Menulis "rollup harian & pangkas otomatis 7 hari", tetapi tanpa scheduler | Supabase **Free** tidak menjamin ketersediaan `pg_cron`, jadi tidak ada penjalan fungsi cleanup | GitHub Actions cron (`monitoring.yml`) memanggil Edge Function `monitoring-cron` (diproteksi `x-cron-secret`) setiap pagi kerja 09:30 WIB |
| 7 | Mengabaikan klien Android (`android/` WebView + `kotlin/` Jetpack Compose) | Aplikasi `kotlin/` memakai Supabase & Worker R2 yang sama, punya risiko `too_many_joins` realtime (23 tabel), tetapi tidak dilacak platform-nya | Kolom `platform` wajib mendukung `'web' | 'android_webview' | 'android_kotlin'`, plus probe CORS eksplisit ke `https://appassets.androidplatform.net` |
| 8 | Menyarankan pemindahan langsung `.github/workflows/nightly-backup-gdrive.yml` | File lama memakai `rclone move r2:sbe-hris-media/attendance ...` tiap pukul 00:00 WIB **tanpa `--min-age`**. Shift `MALAM` (22:00–06:00) & validasi foto oleh HRD keesokan harinya akan kehilangan foto (**404**) sebelum sempat divalidasi! | Disediakan `nightly-backup-gdrive-fixed.yml`: `rclone copy --min-age 24h` untuk arsip aman harian, dan `rclone delete --min-age 30d` baru menghapus foto lama |
| 9 | Dashboard membaca `monitoring_summary` memakai `anon key` | Jika view dibuka untuk `anon`, data internal (error + nama karyawan belum absen) bocor ke internet; jika ditutup RLS, dashboard gagal memuat | Dashboard memakai **2 tab terpisah**: Tab Lapis 1 publik membaca `heartbeat.jsonl`, sedangkan Tab Lapis 2–4 mewajibkan **login Supabase Auth akun HRD** (`security_invoker = true` + `public.is_admin()`) |

---

## 1. Gambaran Arsitektur 4 Lapis ($0 / Bulan)

Seluruh komponen berjalan di atas paket gratis yang sudah ada (GitHub Actions publik tanpa kuota menit, Supabase Free, Cloudflare Workers/R2 Free, Vercel Hobby/Pro).

```
┌────────────────────────────────────────────────────────────────────────────┐
│ LAPIS 1 — PROBE SINTETIK EKSTERNAL (tanpa kredensial, tanpa tulis DB)      │
│   monitoring/scripts/probe.mjs  <-- dijalankan GitHub Actions (/15 mnt)    │
│   + UptimeRobot Free (5 monitor /5 mnt, independen dari GitHub)            │
│   Output: monitoring/data/heartbeat.jsonl  +  telegram-alert.mjs (state)   │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        │ (perubahan status / ringkasan 06:30 WIB)
                                        ▼
                                  Telegram Bot HRD/IT

┌────────────────────────────────────────────────────────────────────────────┐
│ LAPIS 2 — TELEMETRY KLIEN (Web React, Android WebView, Android Kotlin)     │
│   frontend/src/utils/telemetry.ts (< 2 KB gzip, fail-silent, nol PII)      │
│   Sumber sinyal: window.onerror, unhandledrejection, ErrorBoundary.tsx,    │
│   Navigation Timing, auth login/429, onSnapshot errors, clock-in/out, R2   │
│   -> POST /functions/v1/telemetry (fetch keepalive + JWT / sendBeacon)     │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        │ service_role
                                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ LAPIS 3 — DATABASE & AUDIT PERIODIK (Supabase Postgres + Edge Cron)        │
│   Tabel: app_events (7 hari) -> app_metrics_daily (permanen)               │
│          monitoring_heartbeats, monitoring_alert_state                     │
│   Edge Function `monitoring-cron` (09:30 WIB via GitHub Actions):          │
│     1. Rollup harian + pangkas app_events > 7 hari                         │
│     2. Audit baris `data:image/` (deteksi R2 fallback base64)              │
│     3. Hitung rasio hadir vs belum absen hari ini -> kirim Telegram        │
│   Backup R2 -> GDrive: `nightly-backup-gdrive-fixed.yml` (min-age 24h/30d) │
└───────────────────────────────────────┬────────────────────────────────────┘
                                        │
                                        ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ LAPIS 4 — DASHBOARD & UJI BEBAN 50 USER                                    │
│   monitoring/dashboard.html (statis: Tab Publik + Tab Login Admin HRD)     │
│   monitoring/scripts/loadtest-50users.mjs (uji 50 user simultan A/B/C/E2E) │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Katalog Lengkap 16 Objek Pantau, Ambang Batas, dan Sumber Bukti

### 2.1 Lapis 1 — Probe Sintetik Eksternal (`monitoring/scripts/probe.mjs`)

Sudah diuji langsung pada 8 Desember 2026 (`OK=10, WARN=1, FAIL=1` dalam 2,8 detik — membuktikan probe benar-benar menangkap masalah nyata, bukan sekadar hijau semua):

| ID Cek | Target | Kondisi OK | Kondisi WARN / FAIL | Status Live Saat Audit |
|---|---|---|---|---|
| `vercel_prod_html` | `https://fix-pt-sinar-bunga-mas.vercel.app/` | HTTP 200, asset JS/CSS ada, ≤ 3000 ms | Latency > 3000 ms (WARN), status ≠ 200 / JS hilang (FAIL) | **OK** (636 ms, cache=HIT) |
| `vercel_bundle_integrity` | Bundle `/assets/index-*.js` live | Memuat host Supabase + Worker R2 + `sb_publishable_`, tidak ada `sb_secret_[10+ char]`, versi cocok `1.0.0` | Versi beda (WARN); env hilang atau secret key bocor (FAIL) | **OK** (1559 KB raw) |
| `supabase_auth_health` | `/auth/v1/health` | HTTP 200, GoTrue aktif | ≠ 200 (FAIL — tanda proyek paused atau outage) | **OK** (508 ms, v2.199.0) |
| `supabase_jwks_es256` | `/auth/v1/.well-known/jwks.json` | HTTP 200, minimal 1 public key aktif | Kosong / ≠ 200 (FAIL — R2 Worker akan menolak JWT!) | **OK** (214 ms, ES256) |
| `supabase_schema_drift` | 8 query `?limit=0` ke kolom migrasi kritis | Semua 8 kontrak 200/206 | Ada kolom `400 PGRST204/42703` (FAIL — migrasi belum dijalankan) | **OK** (8/8 sinkron) |
| `supabase_rls_guard` | 4 query `anon` ke tabel PII (`employees`, `employee_profiles`, `employee_documents`, `attendance_records`) | Semuanya mengembalikan `[]` | Mengembalikan ≥ 1 baris tanpa token (FAIL — kebocoran RLS!) | **OK** (semua `[]`) |
| `supabase_realtime_ws` | `wss://.../realtime/v1/websocket?apikey=...&vsn=1.0.0` | WebSocket `open` dalam < 3000 ms | Timeout / error handshake (FAIL) | **OK** (368 ms) |
| `r2_cors_vercel_prod` | `OPTIONS /upload` Origin produksi | HTTP 204 + `ACAO` tepat sama | ACAO kosong / salah (FAIL — `NetworkError` saat upload) | **OK** (542 ms) |
| `r2_cors_vercel_preview` | `OPTIONS /upload` Origin preview wildcard | HTTP 204 + `ACAO` tepat sama | ACAO kosong / salah (FAIL) | **OK** (570 ms) |
| `r2_cors_android_webview` | `OPTIONS /upload` Origin `https://appassets.androidplatform.net` | HTTP 204 + `ACAO` tepat sama | ACAO kosong / salah (FAIL — APK WebView gagal absen!) | **OK** (566 ms) |
| `r2_gateway_health_endpoint` | `GET /health` di Worker R2 | HTTP 200 `{ok:true, bucket:'reachable'}` | HTTP 401 = patch `/health` belum dipasang (**WARN**); 5xx/unreachable (**FAIL**) | **WARN** (belum pasang patch `/health`) |
| `github_backup_workflow` | `raw.githubusercontent.com/.../nightly-backup-gdrive.yml` | HTTP 200 dan memakai `--min-age` | 404 di GitHub (**FAIL** — backup belum jalan); `rclone move` tanpa `--min-age` (**WARN**) | **FAIL** (404 di GitHub!) |

> **Catatan teknis penting saat kalibrasi:** Saat pengujian pertama probe, pengecekan sederhana `includes('sb_secret_')` sempat memicu *false positive* karena library resmi `@supabase/supabase-js` memuat helper internal `e.startsWith("sb_secret_")`. Regex diperbaiki menjadi `/sb_secret_[A-Za-z0-9_-]{10,}/` sehingga hanya menandai nilai key asli, bukan string library.

### 2.2 Lapis 2 & 3 — Sinyal Dalam Aplikasi & Audit Database

| # | Sinyal | Sumber | Ambang Alert | Tindakan Otomatis / Manual |
|---|---|---|---|---|
| 13 | Error runtime & crash UI | `window.onerror`, `unhandledrejection`, `ErrorBoundary.tsx` | Error signature baru atau > 5 error/jam | Alert Telegram + grup per `app_version` + `platform` |
| 14 | Auth rate limit (`429`) & gagal login | `HrisContext.tsx` (`signInWithPassword`) | ≥ 3 event `auth_rate_limited` dalam 5 menit atau rasio gagal > 25% | Naikkan batas token/IP di Dashboard Supabase Auth (default burst 30 / 150 req per 5 mnt) |
| 15 | Realtime `too_many_joins` / disconnect | `supabaseDb.ts` (`onSnapshot` channel status callback) | ≥ 1 kali `too_many_joins` / `CHANNEL_ERROR` | Pertimbangkan gabungkan channel `onSnapshot` (saat ini 26/klien) |
| 16 | Fallback Base64 ke Postgres (`data:image/`) | `r2_fallback_base64` event + SQL `run_monitoring_maintenance()` | Total baris `data:image/` > 0 atau bertambah | Cek Worker `sbe-r2-gateway`, kuota 100rb/hari, dan jalankan "Migrasi Media ke R2" di HRD |

---

## 3. Skema Database, Keamanan RLS, dan Kapasitas Riil

Berkas siap eksekusi: `monitoring/sql/01_monitoring_schema_and_rls.sql`.

### 3.1 Empat Objek + Satu View + Satu Fungsi RPC

1. `public.app_events`: menampung telemetry mentah selama **7 hari** (`BIGINT` identity PK, `user_id TEXT`, `session_id`, `platform`, `event` allowlist 16 nama, `level`, `duration_ms`, `app_version`, `payload JSONB <= 2048 bytes`, `created_at`).
2. `public.app_metrics_daily`: agregat permanen harian (`metric_date`, `platform`, `event`, `app_version`, `total_count`, `error_count`, `warn_count`, `p50_ms`, `p95_ms`).
3. `public.monitoring_heartbeats`: arsip snapshot probe Lapis 1 di DB (retensi 30 hari; arsip jangka panjang di Git `heartbeat.jsonl`).
4. `public.monitoring_alert_state`: status alert terakhir per cek agar tidak terjadi badai notifikasi.
5. `public.v_monitoring_admin_summary`: view agregasi 24 jam terakhir dengan `WITH (security_invoker = true)` sehingga hak baca tetap tunduk pada RLS pemanggil.
6. `public.run_monitoring_maintenance(p_keep_days INTEGER DEFAULT 7)`: fungsi `SECURITY DEFINER` (dibatasi `auth.role() = 'service_role' OR public.is_admin()`) yang melakukan rollup + pembersihan `app_events` + audit `data:image/` di 5 tabel media + hitungan absensi hari ini (`schedules` vs `attendance_records` yang tidak cuti & tidak `attendance_exempt`) + ukuran database.

### 3.2 Kebijakan Keamanan (Zero Anon Exposure)

- Role **`anon`**: `REVOKE ALL` pada keempat tabel dan view. Tidak ada policy `anon` sama sekali.
- Role **`authenticated` (karyawan/supervisor biasa)**: hanya boleh `INSERT` ke `app_events` dengan syarat `public.is_verified_user() AND user_id = auth.uid()::text`. Tidak bisa `SELECT` event milik siapa pun.
- Role **Admin HRD (`public.is_admin()`)**: boleh `SELECT` seluruh metrik dan memanggil `run_monitoring_maintenance`.
- **Event pra-login** (`auth_login_failed`, `auth_rate_limited`, error sebelum login): hanya masuk melalui Edge Function `telemetry` (`service_role`) yang dilengkapi allowlist event pra-login, rate limit 20 batch/menit per IP, serta redaksi otomatis JWT, email, dan angka 15–16 digit (KTP/KK/NPWP).

### 3.3 Hitungan Pemakaian Disk & Kuota Riil (50–100 User)

Agar tidak mengulang optimisme berlebih di v1.0, angka berikut memperhitungkan **overhead Postgres per baris (~650 B termasuk heap header 23 B, alignment, JSONB, dan 3 indeks)**:

- Target hemat (hanya event bernilai tinggi: `session_boot`, `attendance_clock_in/out`, error, rate-limit): **~4 event per sesi**.
- **50 user aktif** × 26 hari × 5 buka/hari = 6.500 sesi/bulan → ~26.000 event/bulan.
  - Volume bulanan masuk: 26.000 × 650 B ≈ **16,9 MB/bulan**.
  - Karena dipangkas setiap hari (retensi 7 hari), **ruang menetap `app_events` hanya ≈ 4 MB** (< 1% dari batas 500 MB Free).
  - Rollup permanen `app_metrics_daily`: ~16 baris/hari × 365 hari ≈ **< 1 MB/tahun**.
  - Pemanggilan Edge Function `telemetry`: ~6.500–13.000/bulan (**< 3%** dari batas 500.000/bulan).
  - Egress telemetry tambahan: ~10–15 MB/bulan (**< 0,3%** dari batas 5 GB/bulan).
- **100 user aktif**: angka tinggal dikali dua (~8 MB menetap di `app_events`, ~26.000 invocation Edge Function/bulan) — masih sangat aman di dalam Free tier.

---

## 4. Rencana Penanganan Backup R2 → Google Drive & Lifecycle R2

Investigasi langsung dengan `wrangler r2 bucket lifecycle list sbe-hris-media` membuktikan saat ini bucket `sbe-hris-media` **hanya memiliki rule default `Abort incomplete multipart uploads after 7 days`** — belum ada penghapusan objek lama untuk `attendance/`, `todos/`, maupun `leaves/`. Selain itu, workflow `.github/workflows/nightly-backup-gdrive.yml` ada di folder induk non-git sehingga **tidak pernah berjalan (404 di GitHub)**.

Langkah perbaikan aman yang sudah disiapkan di `monitoring/templates/github-workflows/nightly-backup-gdrive-fixed.yml`:
1. Salin file tersebut ke `frontend/.github/workflows/nightly-backup-gdrive.yml` (dan pastikan secret `RCLONE_CONFIG` terpasang di GitHub).
2. Pakai `rclone copy --min-age 24h` untuk membackup foto presensi kemarin tanpa langsung menghapus dari R2 (melindungi shift `MALAM` 22:00–06:00, `SECURITY24`, dan validasi HRD yang tertunda).
3. Pakai `rclone sync` untuk `profiles/` dan `documents/` (KTP/KK permanen).
4. Pakai `rclone delete r2:sbe-hris-media/attendance --min-age 30d` (atau set R2 Object Lifecycle Rule 30–90 hari di Dashboard Cloudflare R2).

---

## 5. Runbook Penanganan Insiden (Playbook 1-2-3)

Jika Telegram mengirim `[ALERT MERAH - MONITORING SBUM]`, ikuti panduan per ID cek:

| ID Cek yang FAIL | Dugaan Penyebab Paling Sering | Langkah Penanganan Cepat |
|---|---|---|
| `vercel_prod_html` | Deployment gagal / domain bermasalah / Vercel paused | 1. Buka Vercel Dashboard → Deployments. 2. Cek apakah kena limit Hobby (pause 30 hari) atau build error. 3. Rollback ke deployment hijau sebelumnya |
| `vercel_bundle_integrity` | Env `VITE_*` di Vercel belum diset atau salah salin label | 1. Cek Vercel Settings → Environment Variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_R2_GATEWAY_URL`). 2. Redeploy **tanpa build cache**. 3. Jika `sb_secret_` bocor: **segera rotate secret key Supabase!** |
| `supabase_auth_health` | Project Supabase Free terkena **auto-pause (7 hari idle)** | 1. Buka Supabase Dashboard → Restore Project (butuh ~2–5 menit). 2. Aktifkan cron Lapis 1/3 atau upgrade ke Pro ($25/bln) |
| `supabase_jwks_es256` | Gangguan sementara Auth atau rotasi key | 1. Cek `status.supabase.com`. 2. Worker R2 otomatis retry JWKS dan punya fallback Auth API (`verifyViaSupabaseAuthApi`) |
| `supabase_schema_drift` | Kode frontend/Android baru mencari kolom DB yang migrasinya belum dijalankan | 1. Lihat nama tabel pada pesan alert. 2. Jalankan SQL migrasi terkait di `layanan/supabase_migrasi_*.sql`. 3. Jalankan `NOTIFY pgrst, 'reload schema';` |
| `supabase_rls_guard` | Policy tabel terbuka ke `anon` setelah perubahan skema manual | **DARURAT:** 1. Jalankan `ALTER TABLE <nama> ENABLE ROW LEVEL SECURITY;` di SQL Editor. 2. Terapkan ulang `layanan/supabase_setup_rls_seed.sql` |
| `supabase_realtime_ws` | Koneksi melebihi 200 serentak (Free) atau cluster Realtime gangguan | 1. Jika user mendekati 200 serentak, upgrade Supabase Pro (500 koneksi). 2. Optimalkan `supabaseDb.ts` agar tidak membuka 26 channel terpisah per user |
| `r2_cors_*` | Deploy `wrangler.toml` menimpa `ALLOWED_ORIGINS` atau preview domain berubah | 1. Periksa `r2-gateway/wrangler.toml` (`ALLOWED_ORIGINS` harus memuat `https://fix-pt-sinar-bunga*.vercel.app` dan `https://appassets.androidplatform.net`). 2. Jalankan `cd r2-gateway && npx wrangler@3 deploy` |
| `r2_gateway_health_endpoint` | Patch `/health` belum dipasang (WARN) atau Worker error/limit 100rb/hari (FAIL) | 1. Cek Cloudflare Dashboard → Workers → Metrics. 2. Jika limit 100rb/hari tercapai: upgrade Workers Paid ($5/bln). 3. Waspada foto jatuh ke fallback `data:image/` di Postgres! |
| `github_backup_workflow` | File workflow tidak ada di `frontend/.github/workflows/` | Salin `monitoring/templates/github-workflows/nightly-backup-gdrive-fixed.yml` ke `frontend/.github/workflows/nightly-backup-gdrive.yml`, set `RCLONE_CONFIG` secret, lalu push |
| `base64_fallback.total > 0` | Upload R2 sempat gagal di perangkat user sehingga foto tersimpan di kolom teks Postgres | 1. Perbaiki Worker R2 terlebih dahulu. 2. Login sebagai Admin HRD → Pengaturan / Panel Data → jalankan migrasi media ke R2 (`migrateExistingMediaToStorage` di `HrisContext.tsx`) |

---

## 6. Observabilitas Khusus Uji Beban 50 User Simultan

Menjawab skenario **"50 user login bersama dan presensi bersama"**:

1. **Mengapa hanya mengecek REST `200 OK` tidak cukup?**
   Hasil ukur sebelumnya sudah membuktikan: Vercel tahan 300 req/s (p50 361 ms), REST tahan 300 query serentak tanpa error (p50 2.377 ms), Worker R2 preflight tahan 50 req serentak (p50 365 ms). Titik sempit sebenarnya ada di **3 titik aplikasi**:
   - **Auth Burst Limit (`30` per IP pada `/auth/v1/token`)**: jika 50 orang login dari 1 WiFi kantor pada detik yang sama, ~30 pertama sukses dan ~20 sisanya mendapat HTTP `429` dan tertahan ±40–60 detik (`0,5 req/dtk` refill).
   - **Realtime Channel Burst (`100 joins/dtk` Free)**: tiap klien membuka hingga **26 channel** (`HrisContext.tsx` memuat 26 `onSnapshot()`). 50 reload serentak dalam 1 detik = 1.300 channel join → sebagian memicu `too_many_joins`.
   - **O(N²) Full-Table Refetch (`supabaseDb.ts:1992-2015`)**: setiap perubahan pada `attendance_records` memicu `scheduleFetch()` yang memuat ulang tabel di klien-klien aktif yang berlangganan (untuk HRD berarti seluruh tabel; untuk karyawan/supervisor terbatas RLS masing-masing).

2. **Cara menguji dengan `monitoring/scripts/loadtest-50users.mjs`:**
   - **Tahap Aman (tanpa akun uji):** `node monitoring/scripts/loadtest-50users.mjs A 50`, `B 50`, `C 50`.
   - **Tahap Auth Burst (ukur 429 nyata dari WiFi target):** `node monitoring/scripts/loadtest-50users.mjs AUTH_BURST 50 --confirm-prod-impact`.
   - **Tahap Full E2E (butuh `service_role` sementara untuk menyemai 50 akun uji + `schedules` hari ini + validasi KTP/KK):** `node monitoring/scripts/loadtest-50users.mjs E2E 50 --users=<file.json> --confirm-prod-impact`, sambil memantau event `auth_rate_limited`, `realtime_too_many_joins`, `r2_upload_failed`, dan durasi `attendance_clock_in` di Lapis 2–4!

---

## 7. Daftar Artefak yang Tersedia di `monitoring/`

| Lokasi | Fungsi | Status |
|---|---|---|
| `monitoring/RENCANA_SISTEM_MONITORING.md` | Dokumen rancangan induk lengkap (dokumen ini) | Siap |
| `monitoring/README.md` | Panduan cepat aktivasi & struktur folder | Siap |
| `monitoring/scripts/probe.mjs` | Probe sintetik Lapis 1 (13 cek + `--append` + `--simulate-failure`) | **Teruji Live** |
| `monitoring/scripts/telegram-alert.mjs` | Pengirim alert Telegram state-diff + `--daily-digest` | **Teruji Dry-Run** |
| `monitoring/scripts/loadtest-50users.mjs` | Harness uji beban 50 user (A/B/C/AUTH_BURST/E2E) | **Teruji Live** |
| `monitoring/data/heartbeat.jsonl` | Riwayat snapshot probe Lapis 1 | **Terisi 1 Snapshot** |
| `monitoring/sql/01_monitoring_schema_and_rls.sql` | Migrasi SQL lengkap (4 tabel, view, RPC maintenance, RLS) | Siap dijalankan di SQL Editor |
| `monitoring/templates/supabase-edge-telemetry/index.ts` | Edge Function penerima telemetry klien + anti-spam + redaksi PII | Siap deploy (`esbuild` OK) |
| `monitoring/templates/supabase-edge-cron/index.ts` | Edge Function maintenance harian + laporan absensi HRD | Siap deploy (`esbuild` OK) |
| `monitoring/templates/frontend/telemetry.ts` | Modul telemetry browser fail-silent (Web & Android WebView) | Siap integrasi (`esbuild` OK) |
| `monitoring/templates/r2-gateway/health-endpoint.patch.txt` | Patch `GET /health` pada Worker R2 | Siap terapkan |
| `monitoring/templates/github-workflows/monitoring.yml` | Workflow cron probe tiap 15 menit + alert + cron DB 09:30 WIB | Siap salin ke `frontend/.github/workflows/` |
| `monitoring/templates/github-workflows/nightly-backup-gdrive-fixed.yml` | Perbaikan workflow backup R2 → Google Drive yang 404 & aman untuk shift malam | Siap salin ke `frontend/.github/workflows/` |
| `monitoring/dashboard.html` | Dashboard statis 2-tab (Publik Lapis 1 + Login HRD Lapis 2–4) | **Terverifikasi JS OK** |

---

## 8. Urutan Aktivasi yang Disarankan

1. **Sekarang (0 risiko ke produksi):**
   - Pasang workflow `monitoring.yml` & `nightly-backup-gdrive-fixed.yml` ke `frontend/.github/workflows/` dan set secret `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, dan `RCLONE_CONFIG` di GitHub.
   - Tambahkan 5 monitor di UptimeRobot Free sebagai cadangan independen (Vercel URL, Supabase `/auth/v1/health`, Worker R2 setelah patch `/health`).
2. **Tahap 2 (R2 Health Patch):**
   - Terapkan `health-endpoint.patch.txt` di `r2-gateway/src/index.ts` lalu `npx wrangler@3 deploy` agar status `r2_gateway_health_endpoint` berubah dari `WARN` menjadi `OK` dan binding `HRIS_BUCKET` ikut teruji.
3. **Tahap 3 (Lapis 2–3 — Butuh Izin Ubah `frontend/` & SQL Editor):**
   - Jalankan `monitoring/sql/01_monitoring_schema_and_rls.sql` di Supabase SQL Editor.
   - Deploy `telemetry` dan `monitoring-cron` ke `supabase/functions/`, set secret `MONITORING_CRON_SECRET`.
   - Salin `telemetry.ts` ke `frontend/src/utils/telemetry.ts`, panggil `initTelemetry()` di `main.tsx`, pasang hook di `ErrorBoundary.tsx` & `HrisContext.tsx`, uji lengkap (`tsc`, `eslint`, `npm test`, `npm run build`), lalu deploy ke Vercel.
   - Opsional untuk Android Kotlin: panggil endpoint `/functions/v1/telemetry` dengan `platform: "android_kotlin"` dari `AuthRepository.kt` / exception handler global.
