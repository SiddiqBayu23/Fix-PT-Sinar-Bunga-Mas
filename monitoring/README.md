# Sistem Monitoring — Presensi & HRIS PT Sinar Bunga Mas

Folder ini berisi arsitektur lengkap, skrip probe Lapis 1, migrasi SQL, template Edge Function, modul telemetry frontend, harness uji beban 50 user, serta dashboard statis.

## Cek Cepat Sekarang (Lapis 1 — Tanpa Kredensial, Tanpa Menyentuh Produksi)

Jalankan dari folder `monitoring/` (tersedia `npm run` tanpa perlu `npm install`, karena tanpa dependensi):

```bash
# 1. Jalankan seluruh 13 cek infrastruktur & catat ke data/heartbeat.jsonl
npm run probe

# 2. Uji apakah alert mendeteksi kegagalan secara nyata (simulasi CORS Android gagal)
npm run probe:simulate

# 3. Preview format pesan Telegram tanpa mengirim (dry-run)
npm run alert:dry-run

# 4. Ekspor metrik Prometheus untuk Grafana (tanpa kredensial = infra saja)
npm run metrics:offline

# 5. Uji beban aman 50 request serentak (A=Vercel, B=Supabase REST, C=R2 Preflight)
node scripts/loadtest-50users.mjs A 50
node scripts/loadtest-50users.mjs B 50
node scripts/loadtest-50users.mjs C 50
```

## Membuka Dashboard Monitoring

Buka `monitoring/dashboard.html` lewat server statis ringan agar file `data/heartbeat.jsonl` terbaca otomatis (karena browser memblokir `fetch()` pada protokol `file://`), atau klik tombol **"Muat heartbeat.jsonl Lokal"** bila dibuka langsung sebagai file:

```bash
npm run dev
```

Server tanpa dependensi ini melayani root `monitoring/` di `http://127.0.0.1:3000/dashboard.html` (ubah port lewat `PORT=3001 npm run dev`).

Tab pertama menampilkan Lapis 1 (publik, tanpa PII). Tab kedua khusus **Login Admin HRD** memakai Supabase JWT untuk melihat:

- error klien 24 jam, audit fallback `data:image/`, dan rekap presensi hari ini;
- **Akun Tidak Bisa Login** — rincian `unregistered`, `deactivated`, `banned`, `unverified`, `email_mismatch`, plus deteksi drift `is_active` vs `banned_until`;
- **Gagal Login 24 Jam** — percobaan gagal + akun unik + alasan (aktif setelah telemetry dipasang);
- **Penolakan 7 Hari** — absen, izin/cuti, lembur, tukar shift, dokumen KTP/KK, exit clearance, lengkap dengan backlog `Menunggu`.

Semua metrik tampil sebagai grafik tanpa dependensi (SVG/donut murni, warna dari CSS variable):

- Lapis 1: **time series latensi** dengan sumbu waktu WIB + pita merah/kuning saat non-OK, **timeline ketersediaan per cek** (matriks cek x snapshot; langsung terlihat mis. "02:00-02:30 vercel_prod_html FAIL"), **tabel insiden** (mulai, selesai, durasi, cek, status, detail; termasuk status "masih berlangsung"), donut distribusi status cek, dan batang latensi per cek terbaru.
- Lapis 2–4: batang jumlah event klien 24 jam, batang akun tidak bisa login per alasan, batang gagal login per alasan, **kolom gagal login per jam (24 jam terakhir, WIB)** untuk melihat lonjakan pada jam tertentu, batang penolakan per kategori, kolom bertumpuk tren penolakan harian (WIB), donut presensi hari ini, donut status akses akun.

Tabel di bawah setiap grafik tetap ada sebagai rincian per orang.

Metrik login & penolakan memakai `sql/02_monitoring_hr_metrics.sql` (RPC `monitoring_hr_summary`). Bila tab menampilkan pesan "belum tersedia", jalankan file SQL tersebut di Supabase SQL Editor.

Telemetry klien (gagal login) memakai Edge Function `telemetry` + `frontend/src/utils/telemetry.ts`. Opsional: set `VITE_TELEMETRY_SALT` (string acak) di environment frontend agar `email_hash` tidak bisa ditebak dari daftar email karyawan; tanpa salt metrik tetap jalan, hanya perlindungan tambahannya hilang.

## Grafana & Prometheus (rute hybrid)

Dashboard Grafana, alert rules, dan role read-only ada di `monitoring/grafana/` + `monitoring/sql/03_grafana_readonly_role.sql`.
Ringkasan alur:

1. `npm run metrics` (atau `--no-db` tanpa kredensial) menulis `data/metrics.prom`.
2. Workflow `.github/workflows/monitoring.yml` menjalankannya tiap 10 menit dan mempublikasikan
   `heartbeat.jsonl` + `metrics.prom` ke branch **`monitoring-data`** (satu commit yang di-amend,
   jadi riwayat git tidak tumbuh).
3. Grafana Cloud **Metrics Endpoint** mem-scrape:
   `https://raw.githubusercontent.com/SiddiqBayu23/Fix-PT-Sinar-Bunga-Mas/monitoring-data/monitoring/data/metrics.prom`
4. Datasource **PostgreSQL** (pooler) membaca view/fungsi agregat lewat role `grafana_ro`.

Panduan lengkap: `monitoring/grafana/README.md`.

## Struktur Folder

- `RENCANA_SISTEM_MONITORING.md` — Dokumen arsitektur lengkap (v2.0), evaluasi celah, hitungan kuota/overhead DB, dan runbook insiden.
- `scripts/probe.mjs` — Probe eksternal 13 titik (Vercel, bundle env, GoTrue Auth, JWKS ES256, 8 kontrak schema drift, kesiapan objek monitoring, guard RLS, Realtime WebSocket, 3 origin CORS R2, health Worker, status workflow backup GitHub).
- `scripts/telegram-alert.mjs` — Pengirim alert Telegram berbasis perubahan status (state-diff) + mode `--daily-digest`.
- `scripts/loadtest-50users.mjs` — Harness uji beban untuk skenario 50 user login + presensi bersamaan.
- `sql/01_monitoring_schema_and_rls.sql` — DDL tabel monitoring, view aman `security_invoker`, RLS ketat, dan fungsi maintenance `run_monitoring_maintenance()`.
- `sql/02_monitoring_hr_metrics.sql` — Metrik login (`monitoring_login_access`) dan penolakan (`v_monitoring_rejections_30d`, `monitoring_hr_summary`). Wajib dijalankan untuk KPI HRD di dashboard.
- `RENCANA_METRIK_LOGIN_DAN_PENOLAKAN.md` — Definisi metrik, batas sumber data login, dan urutan rollout.
- `scripts/export-metrics.mjs` — Ekspor `data/metrics.prom` (format Prometheus) dari heartbeat + RPC agregat HR; tanpa PII. Dipakai Grafana/Prometheus.
- `sql/03_grafana_readonly_role.sql` — Role `grafana_ro` + 4 fungsi agregat + 1 view snapshot untuk datasource Postgres Grafana.
- `grafana/` — Dashboard JSON (21 panel), 8 alert rule, contact point Telegram, datasource Postgres, dan panduan setup hybrid.
- `templates/` — Template siap pakai untuk `frontend/src/utils/telemetry.ts`, Edge Functions `telemetry` & `monitoring-cron`, patch `GET /health` Worker R2, serta perbaikan workflow GitHub Actions (`monitoring.yml` & `nightly-backup-gdrive-fixed.yml`).
- `dashboard.html` — Dashboard monitoring HTML statis mandiri.
- `data/heartbeat.jsonl` — Log snapshot hasil probe eksternal.
