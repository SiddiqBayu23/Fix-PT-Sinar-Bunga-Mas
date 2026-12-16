# Grafana + Prometheus untuk Presensi & HRIS PT Sinar Bunga Mas

Rute terpilih: **D — hybrid**.

| Sumber | Datasource Grafana | Isi | PII |
|---|---|---|---|
| `monitoring/data/metrics.prom` (GitHub raw, dipublikasikan tiap 15 menit) | Prometheus (Grafana Cloud **Metrics Endpoint** integration) | 13 cek, latensi, uptime, jumlah gagal login, agregat penolakan | tidak ada |
| `public.monitoring_heartbeats` + RPC agregat di Supabase | PostgreSQL (shared pooler) | snapshot probe historis, penolakan harian, backlog | tidak ada |

Keduanya gratis: Grafana Cloud free tier = 10.000 series metrik, 3 user, retensi metrik 14 hari.

---

## 1. Aktifkan ekspor metrik

```bash
cd monitoring
npm run metrics:offline   # hanya infra, tanpa kredensial Supabase
npm run metrics           # infra + agregat HR + insert snapshot ke DB
```

Keluaran: `monitoring/data/metrics.prom` (format Prometheus 0.0.4).

Metrik yang diekspor:

| Metrik | Label | Arti |
|---|---|---|
| `sbm_probe_up` | — | heartbeat terbaca (1/0) |
| `sbm_probe_overall` | `state` | status keseluruhan: 0=OK, 1=WARN, 2=FAIL |
| `sbm_probe_counts` | `status` | jumlah cek per status |
| `sbm_probe_check_status` | `check`, `category` | status per cek (skala sama) |
| `sbm_probe_check_latency_ms` | `check`, `category` | latensi per cek |
| `sbm_probe_check_failing` | — | jumlah cek tidak OK |
| `sbm_probe_uptime_ratio` | — | rasio OK dalam 24 jam (0..1) |
| `sbm_probe_snapshot_age_seconds` | — | usia snapshot terakhir |
| `sbm_probe_wall_ms` | — | durasi total probe |
| `sbm_hr_login_accounts` | `status` | total/active/can_login/blocked/never_logged_in/orphan_auth |
| `sbm_hr_login_blocked_by_reason` | `reason` | akun terhalang per alasan |
| `sbm_hr_account_drift` | `kind` | drift `is_active` vs ban |
| `sbm_hr_login_failed_24h` | `unit` | percobaan & akun unik gagal login |
| `sbm_hr_login_failed_by_reason_24h` | `reason` | rincian alasan gagal login |
| `sbm_hr_rejections_total` | `category` | penolakan 7 hari (`__all__` = total) |
| `sbm_hr_rejections_employees_affected` | — | karyawan terdampak |
| `sbm_hr_pending_total` | `category` | backlog menunggu |
| `sbm_hr_attendance_today` | `kind` | scheduled/clocked_in/missing |
| `sbm_metrics_export_timestamp_seconds` | — | waktu ekspor |

Semua label hanya berisi **id teknis** (nama cek, kategori, alasan). Tidak ada nama karyawan, NIK, email, atau isi pengajuan — diverifikasi otomatis saat pengujian.

---

## 2. Publikasikan `metrics.prom` (GitHub raw)

Workflow `monitoring/templates/github-workflows/monitoring.yml` menjalankan probe → ekspor → commit `monitoring/data/metrics.prom`. Salin workflow itu ke `frontend/.github/workflows/monitoring.yml`.

URL publik yang dipakai Grafana:

```
https://raw.githubusercontent.com/SiddiqBayu23/Fix-PT-Sinar-Bunga-Mas/monitoring-data/monitoring/data/metrics.prom
```

`monitoring-data` adalah branch khusus data: workflow menulis **satu commit yang di-amend**
setiap 10 menit, sehingga branch itu selalu berisi snapshot terbaru tanpa menambah riwayat.
`monitoring/data/heartbeat.jsonl` dan `metrics.prom` di `main` di-ignore (lihat `.gitignore`).

---

## 3. Grafana Cloud: Metrics Endpoint

1. Grafana Cloud → **Connections → Add new connection → Metrics Endpoint**.
2. Isi URL mentah `metrics.prom` di atas, scrape interval **60s**, lalu **Test** (harus muncul daftar metrik `sbm_*`).
3. Simpan; Grafana membuat Prometheus datasource otomatis. Catat UID datasource-nya.

Alternatif self-host: Prometheus biasa.

```yaml
scrape_configs:
  - job_name: sbum
    scrape_interval: 60s
    metrics_path: /SiddiqBayu23/Fix-PT-Sinar-Bunga-Mas/main/monitoring/data/metrics.prom
    static_configs:
      - targets: ['raw.githubusercontent.com']
    scheme: https
```

---

## 4. Datasource Postgres (agregat HR + riwayat snapshot)

1. Jalankan `sql/03_grafana_readonly_role.sql` di Supabase SQL Editor (ganti `<GANTI_PASSWORD_KUAT>` lebih dulu).
2. Buat datasource PostgreSQL di Grafana:

| Field | Nilai |
|---|---|
| Host | `<region>.pooler.supabase.com` (shared pooler) |
| Port | `5432` (session mode) |
| Database | `postgres` |
| User | `grafana_ro.<project_ref>` — format wajib untuk Supavisor |
| Password | sama dengan di SQL 03 |
| TLS/SSL Mode | `require` |

**Jangan** pakai `db.<ref>.supabase.co` (IPv6-only → gagal dari Grafana Cloud).

Self-host bisa memakai `grafana/datasources/sbum-postgres.yml` dengan env `SBUM_PG_HOST`, `SBUM_PG_PORT`, `SBUM_PG_USER`, `SBUM_PG_PASSWORD`.

Objek yang boleh dibaca role `grafana_ro`:

- `public.v_grafana_probe_snapshots` (view, tanpa kolom `checks` jsonb)
- `public.grafana_hr_metrics()` (fungsi, angka agregat)
- `public.grafana_rejections_daily(p_days)` (fungsi, tren harian per kategori)
- `public.grafana_last_checks()` (fungsi, detail cek pada snapshot terakhir)
- `public.grafana_check_timeline(p_hours)` (fungsi, riwayat status per cek untuk state-timeline)

Tidak ada grant ke `employees`, `employee_profiles`, `attendance_records`, `employee_documents`, `leave_requests`, `todo_tasks`.

---

## 5. Impor dashboard

`grafana/dashboards/sbum-monitoring.json` — uid `sbum-monitoring`, 17 panel:

- Baris **Lapis 1**: status keseluruhan, uptime 24 jam, cek gagal, usia snapshot, status per cek (step chart), latensi per cek, durasi probe.
- Baris **Lapis 2–4**: donut status akses akun, batang akun terhalang per alasan, batang penolakan per kategori, tren penolakan harian (stacked), uptime & status dari DB, tabel detail cek terakhir + saran.

Impor: Grafana → Dashboards → **New → Import** → unggah JSON → pilih datasource Prometheus saat diminta (`DS_PROMETHEUS`) dan pastikan uid Postgres `sbum-pg` cocok (atau ubah panel).

Self-host: salin ke `/var/lib/grafana/dashboards/` dan tambahkan provider provisioning.

---

## 6. Alerting

- `grafana/alerting/sbum-rules.yml` — 8 aturan: probe FAIL, snapshot basi (>30 mnt), cek kritis gagal, cek WARN berkelanjutan, uptime <99%, lonjakan gagal login >20/24 jam, drift akun, backlog pengajuan >15.
- `grafana/alerting/sbum-contact-points.yml` — contact point Telegram + routing per severity (critical 10s, warning 5m, info 24h).

Grafana Cloud: buat contact point Telegram lewat UI (bot token + chat id, tersimpan terenkripsi), lalu buat alert rule dengan ekspresi dari file YAML. Token **tidak** disimpan di repo.

Kalau `telegram-alert.mjs` masih dipakai, keduanya bisa hidup bersama — Grafana menangani alert berbasis deret waktu, skrip lama menangani state-diff antar snapshot.

---

## 7. Prasyarat

1. `monitoring/` sudah berada di dalam repo (root repo = `frontend/`), jadi workflow bisa menemukannya.
2. `monitoring_heartbeats` baru terisi setelah `export-metrics.mjs` dijalankan dengan `SUPABASE_SERVICE_ROLE_KEY` (secret GitHub). Tanpa secret itu, hanya metrik infra yang diekspor.
3. `sql/01`, `02`, `03` harus dijalankan di Supabase sebelum panel Postgres berisi.
4. Branch `monitoring-data` dibuat otomatis oleh workflow pada run pertama.

Urutan aktivasi yang disarankan:

```bash
# 1) Supabase: SQL 01 -> 02 -> 03
# 2) Repo: commit folder monitoring/ ke GitHub, salin workflow cron
# 3) Lokal: npm run metrics  (pastikan metrics.prom terisi)
# 4) Grafana Cloud: Metrics Endpoint + datasource Postgres + impor dashboard + contact point
```

---

## 8. Verifikasi cepat

```bash
cd monitoring
npm run probe            # 13 cek
npm run metrics:offline  # metrik infra saja
grep -c '^sbm_' data/metrics.prom
```

Di Grafana, query uji:

```promql
max(sbm_probe_overall)
max by (check) (sbm_probe_check_status)
sum(sbm_hr_pending_total)
```

```sql
SELECT * FROM public.grafana_rejections_daily(7);
SELECT public.grafana_hr_metrics();
```

Uji batas role (di SQL Editor). Pakai `SET SESSION AUTHORIZATION`, bukan `SET ROLE` — gerbang fungsi memeriksa `session_user`:

```sql
SET SESSION AUTHORIZATION grafana_ro;
SELECT count(*) FROM public.v_grafana_probe_snapshots;  -- boleh
SELECT public.grafana_hr_metrics();                     -- boleh
SELECT public.monitoring_hr_summary(7,1);               -- harus permission denied
SELECT * FROM public.grafana_last_checks();             -- boleh
SELECT count(*) FROM public.employees;                  -- harus permission denied
RESET SESSION AUTHORIZATION;
```
