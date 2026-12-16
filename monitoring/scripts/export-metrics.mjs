#!/usr/bin/env node
/**
 * Ekspor metrik Prometheus/OpenMetrics untuk Grafana Cloud.
 *
 * Sumber:
 *   1. monitoring/data/heartbeat.jsonl  -> metrik infra (Lapis 1), selalu ada.
 *   2. RPC public.monitoring_hr_summary -> metrik agregat HR (tanpa NIK/nama),
 *      hanya bila SUPABASE_SERVICE_ROLE_KEY tersedia.
 *
 * Keluaran:
 *   monitoring/data/metrics.prom  (format teks Prometheus 0.0.4)
 *   + opsional INSERT snapshot ke public.monitoring_heartbeats (bila kunci ada).
 *
 * Pemakaian:
 *   node monitoring/scripts/export-metrics.mjs
 *   node monitoring/scripts/export-metrics.mjs --no-db     (lewati Supabase)
 *   node monitoring/scripts/export-metrics.mjs --print     (tulis ke stdout juga)
 *
 * Keamanan: tidak pernah menulis nama, NIK, email, atau isi pengajuan.
 * Hanya angka agregat + id cek + kategori.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONITORING_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(MONITORING_DIR, '..');
const HEARTBEAT_FILE = path.join(MONITORING_DIR, 'data', 'heartbeat.jsonl');
const METRICS_FILE = path.join(MONITORING_DIR, 'data', 'metrics.prom');
const DEFAULT_ENV_PATH = [
  path.join(REPO_ROOT, '.env'),
  path.join(REPO_ROOT, 'frontend', '.env'),
].find((p) => fs.existsSync(p)) || path.join(REPO_ROOT, '.env');
const MAX_HISTORY = 144; // ~24 jam pada interval 10 menit

const args = new Set(process.argv.slice(2));
const SKIP_DB = args.has('--no-db');
const PRINT = args.has('--print');

/** OK=0, WARN=1, FAIL=2 — urutan naik supaya alert bisa pakai `> 0` / `>= 2`. */
const STATUS_VALUE = { OK: 0, WARN: 1, FAIL: 2, MISSING: -1 };
const STATE_LABEL = { OK: 'OK', WARN: 'WARN', FAIL: 'FAIL' };

function readEnvFile() {
  const env = {};
  if (!fs.existsSync(DEFAULT_ENV_PATH)) return env;
  for (const rawLine of fs.readFileSync(DEFAULT_ENV_PATH, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const idx = line.indexOf('=');
    env[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
  }
  return env;
}

function config() {
  const fileEnv = readEnvFile();
  const pick = (key, fallback = '') =>
    (process.env[key] || fileEnv[key] || fallback).trim().replace(/\/+$/, '');
  return {
    supabaseUrl: pick('VITE_SUPABASE_URL', 'https://iabolqijqtqnzcvcwzlt.supabase.co'),
    serviceKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
    timeoutMs: Number(process.env.SBM_PROBE_TIMEOUT_MS || 15000),
  };
}

function readSnapshots() {
  if (!fs.existsSync(HEARTBEAT_FILE)) return [];
  return fs
    .readFileSync(HEARTBEAT_FILE, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** Escape nilai label sesuai spesifikasi teks Prometheus. */
function labelValue(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
}

function labels(pairs) {
  const entries = Object.entries(pairs).filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (entries.length === 0) return '';
  return `{${entries.map(([k, v]) => `${k}="${labelValue(v)}"`).join(',')}}`;
}

function metric(lines, name, help, type, samples) {
  if (samples.length === 0) return;
  lines.push(`# HELP ${name} ${help}`);
  lines.push(`# TYPE ${name} ${type}`);
  for (const s of samples) {
    lines.push(`${name}${labels(s.labels || {})} ${s.value}`);
  }
}

function numberOrNull(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// Metrik infra dari heartbeat
// ---------------------------------------------------------------------------
function buildInfraMetrics(snapshots, lines) {
  const latest = snapshots[snapshots.length - 1];
  if (!latest) {
    metric(lines, 'sbm_probe_up', 'Heartbeat terbaca (1) atau tidak (0).', 'gauge', [
      { labels: {}, value: 0 },
    ]);
    return { latest: null, failing: [] };
  }

  const ageSeconds = Math.max(0, Math.round((Date.now() - new Date(latest.ts).getTime()) / 1000));
  const counts = latest.counts || {};

  metric(lines, 'sbm_probe_up', 'Heartbeat terbaca (1) atau tidak (0).', 'gauge', [
    { labels: {}, value: 1 },
  ]);
  metric(lines, 'sbm_probe_snapshot_age_seconds', 'Usia snapshot heartbeat terakhir.', 'gauge', [
    { labels: {}, value: ageSeconds },
  ]);
  metric(
    lines,
    'sbm_probe_overall',
    'Status keseluruhan snapshot terakhir (OK=0, WARN=1, FAIL=2).',
    'gauge',
    [{ labels: { state: STATE_LABEL[latest.overall] || 'UNKNOWN' }, value: STATUS_VALUE[latest.overall] ?? -1 }]
  );
  metric(lines, 'sbm_probe_counts', 'Jumlah cek per status pada snapshot terakhir.', 'gauge', [
    { labels: { status: 'OK' }, value: numberOrNull(counts.OK) ?? 0 },
    { labels: { status: 'WARN' }, value: numberOrNull(counts.WARN) ?? 0 },
    { labels: { status: 'FAIL' }, value: numberOrNull(counts.FAIL) ?? 0 },
  ]);
  metric(lines, 'sbm_probe_wall_ms', 'Total waktu eksekusi probe (ms).', 'gauge', [
    { labels: {}, value: numberOrNull(latest.wallMs) ?? 0 },
  ]);

  const checks = latest.checks || [];
  metric(
    lines,
    'sbm_probe_check_status',
    'Status per cek (OK=0, WARN=1, FAIL=2).',
    'gauge',
    checks.map((c) => ({
      labels: { check: c.id, category: c.category },
      value: STATUS_VALUE[c.status] ?? -1,
    }))
  );
  metric(
    lines,
    'sbm_probe_check_latency_ms',
    'Latensi per cek pada snapshot terakhir (ms).',
    'gauge',
    checks
      .map((c) => ({ labels: { check: c.id, category: c.category }, value: numberOrNull(c.latencyMs) }))
      .filter((s) => s.value !== null)
  );

  // Uptime & insiden dari riwayat yang dimuat (maks MAX_HISTORY snapshot).
  const history = snapshots.slice(-MAX_HISTORY);
  const dayAgo = Date.now() - 86400000;
  const window = history.filter((s) => new Date(s.ts).getTime() >= dayAgo);
  const usable = window.length > 0 ? window : history;
  const okCount = usable.filter((s) => s.overall === 'OK').length;
  metric(
    lines,
    'sbm_probe_uptime_ratio',
    'Rasio snapshot berstatus OK dalam jendela 24 jam terakhir (0..1).',
    'gauge',
    [{ labels: {}, value: usable.length ? Number((okCount / usable.length).toFixed(4)) : 0 }]
  );

  const failing = checks.filter((c) => c.status !== 'OK');
  metric(
    lines,
    'sbm_probe_check_failing',
    'Cek yang tidak OK pada snapshot terakhir.',
    'gauge',
    [{ labels: {}, value: failing.length }]
  );

  return { latest, failing };
}

// ---------------------------------------------------------------------------
// Metrik agregat HR dari RPC (tanpa PII)
// ---------------------------------------------------------------------------
async function fetchHrSummary(cfg) {
  if (!cfg.serviceKey) return { ok: false, reason: 'SUPABASE_SERVICE_ROLE_KEY tidak diset' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/monitoring_hr_summary`, {
      method: 'POST',
      headers: {
        apikey: cfg.serviceKey,
        Authorization: `Bearer ${cfg.serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_days: 7, p_limit: 1 }),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}: ${text.slice(0, 160)}` };
    }
    return { ok: true, data: JSON.parse(text) };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function buildHrMetrics(summary, lines) {
  const la = summary.login_access || {};
  const rej = summary.rejections || {};
  const fail = summary.login_failed_24h || {};

  metric(lines, 'sbm_hr_export_ok', 'Ekspor metrik HR berhasil (1) atau gagal (0).', 'gauge', [
    { labels: {}, value: 1 },
  ]);
  metric(lines, 'sbm_hr_login_accounts', 'Jumlah akun karyawan per status akses.', 'gauge', [
    { labels: { status: 'total' }, value: numberOrNull(la.employees_total) ?? 0 },
    { labels: { status: 'active' }, value: numberOrNull(la.employees_active) ?? 0 },
    { labels: { status: 'can_login' }, value: numberOrNull(la.can_login) ?? 0 },
    { labels: { status: 'blocked' }, value: numberOrNull(la.blocked_total) ?? 0 },
    { labels: { status: 'never_logged_in' }, value: numberOrNull(la.never_logged_in) ?? 0 },
    { labels: { status: 'orphan_auth' }, value: numberOrNull(la.orphan_auth_users) ?? 0 },
  ]);

  metric(
    lines,
    'sbm_hr_login_blocked_by_reason',
    'Akun terhalang login per alasan (tanpa identitas).',
    'gauge',
    Object.entries(la.by_reason || {}).map(([reason, value]) => ({
      labels: { reason },
      value: numberOrNull(value) ?? 0,
    }))
  );

  const drift = la.drift || {};
  metric(lines, 'sbm_hr_account_drift', 'Ketidakcocokan status akun antara employees dan auth.', 'gauge', [
    { labels: { kind: 'active_but_banned' }, value: numberOrNull(drift.active_but_banned) ?? 0 },
    { labels: { kind: 'inactive_but_not_banned' }, value: numberOrNull(drift.inactive_but_not_banned) ?? 0 },
  ]);

  if (fail.available === true) {
    metric(lines, 'sbm_hr_login_failed_24h', 'Percobaan gagal login 24 jam terakhir.', 'gauge', [
      { labels: { unit: 'attempts' }, value: numberOrNull(fail.attempts) ?? 0 },
      { labels: { unit: 'accounts' }, value: numberOrNull(fail.accounts) ?? 0 },
    ]);
    metric(
      lines,
      'sbm_hr_login_failed_by_reason_24h',
      'Percobaan gagal login per alasan dalam 24 jam.',
      'gauge',
      Object.entries(fail.by_reason || {}).map(([reason, value]) => ({
        labels: { reason },
        value: numberOrNull(value) ?? 0,
      }))
    );
  } else {
    metric(lines, 'sbm_hr_telemetry_available', 'Telemetry klien aktif (1) atau belum (0).', 'gauge', [
      { labels: {}, value: 0 },
    ]);
  }

  metric(lines, 'sbm_hr_rejections_total', 'Penolakan dalam jendela 7 hari per kategori.', 'gauge', [
    ...(rej.by_category || []).map((c) => ({
      labels: { category: c.kategori },
      value: numberOrNull(c.jumlah) ?? 0,
    })),
    { labels: { category: '__all__' }, value: numberOrNull(rej.total) ?? 0 },
  ]);
  metric(lines, 'sbm_hr_rejections_employees_affected', 'Jumlah karyawan terdampak penolakan.', 'gauge', [
    { labels: {}, value: numberOrNull(rej.employees_affected) ?? 0 },
  ]);
  metric(
    lines,
    'sbm_hr_pending_total',
    'Pengajuan berstatus Menunggu per kategori.',
    'gauge',
    Object.entries(rej.pending || {}).map(([category, value]) => ({
      labels: { category },
      value: numberOrNull(value) ?? 0,
    }))
  );
}

function buildAttendanceMetrics(attendance, lines) {
  if (!attendance) return;
  metric(lines, 'sbm_hr_attendance_today', 'Presensi hari ini (WIB).', 'gauge', [
    { labels: { kind: 'scheduled' }, value: numberOrNull(attendance.scheduled_required) ?? 0 },
    { labels: { kind: 'clocked_in' }, value: numberOrNull(attendance.clocked_in) ?? 0 },
    { labels: { kind: 'missing' }, value: numberOrNull(attendance.missing_count) ?? 0 },
  ]);
}

// ---------------------------------------------------------------------------
// Opsional: simpan snapshot ke DB agar Grafana Postgres punya riwayat
// ---------------------------------------------------------------------------
async function pushHeartbeat(cfg, latest) {
  if (!cfg.serviceKey || !latest) return { ok: false, reason: 'kunci atau snapshot tidak ada' };
  const overall = ['OK', 'WARN', 'FAIL'].includes(latest.overall) ? latest.overall : 'FAIL';
  const createdAt = Number.isFinite(new Date(latest.ts).getTime())
    ? new Date(latest.ts).toISOString()
    : new Date().toISOString();
  const row = {
    created_at: createdAt,
    overall,
    wall_ms: Math.max(0, Math.min(2_147_483_647, Math.round(numberOrNull(latest.wallMs) ?? 0))),
    ok_count: Math.max(0, Math.round(numberOrNull(latest.counts?.OK) ?? 0)),
    warn_count: Math.max(0, Math.round(numberOrNull(latest.counts?.WARN) ?? 0)),
    fail_count: Math.max(0, Math.round(numberOrNull(latest.counts?.FAIL) ?? 0)),
    checks: Array.isArray(latest.checks) ? latest.checks : [],
  };
  try {
    // on_conflict=created_at + unique index (SQL 01) membuat retry workflow tidak
    // menduplikasi snapshot yang sama.
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/monitoring_heartbeats?on_conflict=created_at`,
      {
        method: 'POST',
        headers: {
          apikey: cfg.serviceKey,
          Authorization: `Bearer ${cfg.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal,resolution=merge-duplicates',
        },
        body: JSON.stringify(row),
      }
    );
    if (!res.ok) {
      return { ok: false, reason: `HTTP ${res.status}: ${(await res.text()).slice(0, 160)}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

async function main() {
  const cfg = config();
  const snapshots = readSnapshots();
  const lines = [];
  const { latest } = buildInfraMetrics(snapshots, lines);

  let hrResult = { ok: false, reason: 'dilewati (--no-db)' };
  let pushResult = { ok: false, reason: 'dilewati (--no-db)' };
  let attendance = null;

  if (!SKIP_DB) {
    hrResult = await fetchHrSummary(cfg);
    if (hrResult.ok) {
      buildHrMetrics(hrResult.data, lines);
      attendance = hrResult.data?.attendance_today || null;
    } else {
      metric(lines, 'sbm_hr_export_ok', 'Ekspor metrik HR berhasil (1) atau gagal (0).', 'gauge', [
        { labels: { reason: hrResult.reason.slice(0, 60) }, value: 0 },
      ]);
    }
    pushResult = await pushHeartbeat(cfg, latest);
  }

  // Presensi diambil dari RPC maintenance (SQL 01) bila tersedia.
  if (!attendance && latest) {
    const att = latest.attendance_today;
    if (att) attendance = att;
  }
  buildAttendanceMetrics(attendance, lines);

  metric(lines, 'sbm_metrics_export_timestamp_seconds', 'Waktu ekspor metrik terakhir.', 'gauge', [
    { labels: {}, value: Math.floor(Date.now() / 1000) },
  ]);

  const body = `${lines.join('\n')}\n`;
  fs.mkdirSync(path.dirname(METRICS_FILE), { recursive: true });
  fs.writeFileSync(METRICS_FILE, body, 'utf8');

  const out = {
    file: METRICS_FILE,
    snapshots: snapshots.length,
    lines: lines.length,
    db: SKIP_DB ? 'skipped' : pushResult.ok ? 'ok' : `gagal: ${pushResult.reason}`,
    hr: SKIP_DB ? 'skipped' : hrResult.ok ? 'ok' : `gagal: ${hrResult.reason}`,
  };
  console.log(JSON.stringify(out, null, 2));
  if (PRINT) process.stdout.write(body);
  if (!SKIP_DB && !hrResult.ok) {
    // Bukan kegagalan keras: metrik infra tetap valid & bisa dipakai Grafana.
    console.error('Peringatan: metrik HR tidak diekspor —', hrResult.reason);
  }
}

main().catch((err) => {
  console.error('Ekspor metrik gagal:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
