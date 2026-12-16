#!/usr/bin/env node
/**
 * Lapis 1 — Synthetic Probe Eksternal (Zero-Dependency, Node 22+)
 * Memeriksa kesehatan infrastruktur Presensi & HRIS PT Sinar Bunga Mas:
 *   1. Halaman produksi Vercel (HTML, status, x-vercel-cache, deteksi asset JS/CSS)
 *   2. Integritas bundle produksi (env VITE_* ter-bake, tidak bocor sb_secret_, versi)
 *   3. Supabase Auth (/auth/v1/health + versi GoTrue)
 *   4. Supabase JWKS ES256 (kunci verifikasi JWT untuk Worker R2)
 *   5. Supabase Schema Drift (cek kolom migrasi kritis via PostgREST ?limit=0)
 *   6. Supabase RLS Guard (pastikan tabel sensitif tertutup untuk anon)
 *   7. Supabase Realtime WebSocket handshake (wss://.../realtime/v1/websocket)
 *   8. Cloudflare R2 CORS — Origin Vercel Production
 *   9. Cloudflare R2 CORS — Origin Vercel Preview/Alias Branch
 *  10. Cloudflare R2 CORS — Origin Android WebView (appassets.androidplatform.net)
 *  11. Cloudflare R2 Worker Reachability (/health)
 *  12. GitHub Actions Backup Workflow (cek eksistensi nightly-backup-gdrive.yml di repo)
 *  13. Kesiapan Objek Monitoring (app_events, rollup, heartbeat, view admin)
 *
 * Pemakaian:
 *   node monitoring/scripts/probe.mjs
 *   node monitoring/scripts/probe.mjs --append
 *   node monitoring/scripts/probe.mjs --json
 *   node monitoring/scripts/probe.mjs --simulate-failure=r2_cors_android_webview
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MONITORING_DIR = path.resolve(__dirname, '..');
// Repo root = induk folder monitoring/ (root repo GitHub saat ini berisi frontend).
const REPO_ROOT = path.resolve(MONITORING_DIR, '..');
// Layout lama menaruh monitoring/ di luar repo (REPO_ROOT/frontend/.env);
// layout sekarang menaruh .env langsung di root repo.
const DEFAULT_ENV_PATH = [
  path.join(REPO_ROOT, '.env'),
  path.join(REPO_ROOT, 'frontend', '.env'),
].find((p) => fs.existsSync(p)) || path.join(REPO_ROOT, '.env');
const HEARTBEAT_FILE = path.join(MONITORING_DIR, 'data', 'heartbeat.jsonl');
const MAX_HEARTBEAT_LINES = 4500; // ~31 hari pada interval 10 menit

const args = new Set(process.argv.slice(2));
const simArg = process.argv.find((a) => a.startsWith('--simulate-failure='));
const SIMULATE_FAILURE_ID = simArg ? simArg.split('=')[1].trim() : '';
const SHOULD_APPEND = args.has('--append');
const JSON_ONLY = args.has('--json');

function loadConfig() {
  let fileEnv = {};
  if (fs.existsSync(DEFAULT_ENV_PATH)) {
    for (const rawLine of fs.readFileSync(DEFAULT_ENV_PATH, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const idx = line.indexOf('=');
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      fileEnv[k] = v;
    }
  }
  const pick = (k, fallback = '') =>
    (process.env[k] || fileEnv[k] || fallback).trim().replace(/\/+$/, '');

  return {
    siteUrl: pick('SBM_SITE_URL', 'https://fix-pt-sinar-bunga-mas.vercel.app'),
    supabaseUrl: pick('VITE_SUPABASE_URL', 'https://iabolqijqtqnzcvcwzlt.supabase.co'),
    supabaseAnonKey: pick(
      'VITE_SUPABASE_ANON_KEY',
      'sb_publishable_o9ZsLmFLDqfmvG1OODBaLg_ILqVzc01'
    ),
    r2GatewayUrl: pick('VITE_R2_GATEWAY_URL', 'https://sbe-r2-gateway.faridev33.workers.dev'),
    githubRepo: pick('SBM_GITHUB_REPO', 'SiddiqBayu23/Fix-PT-Sinar-Bunga-Mas'),
    expectedVersion: pick('SBM_EXPECTED_VERSION', '1.0.0'),
    timeoutMs: Number(process.env.SBM_PROBE_TIMEOUT_MS || 10000),
  };
}

async function fetchTimed(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    const ms = Math.max(1, Math.round(performance.now() - t0));
    return { ok: true, status: res.status, headers: res.headers, text, ms };
  } catch (err) {
    const ms = Math.max(1, Math.round(performance.now() - t0));
    return {
      ok: false,
      status: 0,
      headers: new Headers(),
      text: '',
      ms,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function makeCheck(id, category, fn) {
  return async (ctx) => {
    if (SIMULATE_FAILURE_ID && SIMULATE_FAILURE_ID === id) {
      return {
        id,
        category,
        status: 'FAIL',
        latencyMs: 1,
        detail: `SIMULASI KEGAGALAN aktif untuk ${id}`,
        hint: 'Flag --simulate-failure dipakai untuk memverifikasi jalur deteksi & alert.',
      };
    }
    try {
      const result = await fn(ctx);
      return { id, category, ...result };
    } catch (err) {
      return {
        id,
        category,
        status: 'FAIL',
        latencyMs: 0,
        detail: err instanceof Error ? err.message : String(err),
        hint: 'Exception tak terduga di dalam probe.',
      };
    }
  };
}

const checks = [
  makeCheck('vercel_prod_html', 'frontend', async (ctx) => {
    const r = await fetchTimed(ctx.cfg.siteUrl + '/', {}, ctx.cfg.timeoutMs);
    if (!r.ok) {
      return { status: 'FAIL', latencyMs: r.ms, detail: `Koneksi gagal: ${r.error}` };
    }
    const jsMatch = r.text.match(/\/assets\/[^"']+\.js/);
    const cssMatch = r.text.match(/\/assets\/[^"']+\.css/);
    ctx.shared.jsPath = jsMatch ? jsMatch[0] : '';
    ctx.shared.cssPath = cssMatch ? cssMatch[0] : '';
    const cache = r.headers.get('x-vercel-cache') || 'none';
    if (r.status !== 200 || !jsMatch) {
      return {
        status: 'FAIL',
        latencyMs: r.ms,
        detail: `HTTP ${r.status}, jsAsset=${ctx.shared.jsPath || 'MISSING'}, cache=${cache}`,
        hint: 'Periksa Vercel Deployments dan domain produksi.',
      };
    }
    const status = r.ms > 3000 ? 'WARN' : 'OK';
    return {
      status,
      latencyMs: r.ms,
      detail: `HTTP 200, cache=${cache}, bundle=${path.posix.basename(ctx.shared.jsPath)}`,
    };
  }),

  makeCheck('vercel_bundle_integrity', 'frontend', async (ctx) => {
    if (!ctx.shared.jsPath) {
      return {
        status: 'FAIL',
        latencyMs: 0,
        detail: 'Path bundle JS tidak ditemukan dari HTML produksi.',
      };
    }
    const r = await fetchTimed(ctx.cfg.siteUrl + ctx.shared.jsPath, {}, ctx.cfg.timeoutMs);
    if (!r.ok || r.status !== 200) {
      return {
        status: 'FAIL',
        latencyMs: r.ms,
        detail: `Gagal unduh bundle JS: HTTP ${r.status} ${r.error || ''}`.trim(),
      };
    }
    const sbHost = new URL(ctx.cfg.supabaseUrl).host;
    const r2Host = new URL(ctx.cfg.r2GatewayUrl).host;
    const hasSbUrl = r.text.includes(sbHost);
    const hasR2Url = r.text.includes(r2Host);
    const hasKey = r.text.includes('sb_publishable_') || r.text.includes(ctx.cfg.supabaseAnonKey.slice(0, 16));
    const leaksSecret = /sb_secret_[A-Za-z0-9_-]{10,}/.test(r.text);
    const hasVersion = r.text.includes(ctx.cfg.expectedVersion);

    const problems = [];
    if (!hasSbUrl) problems.push('VITE_SUPABASE_URL tidak ter-bake');
    if (!hasR2Url) problems.push('VITE_R2_GATEWAY_URL tidak ter-bake');
    if (!hasKey) problems.push('VITE_SUPABASE_ANON_KEY tidak ditemukan');
    if (leaksSecret) problems.push('KRITIS: sb_secret_ terbawa di bundle publik');

    if (problems.length > 0) {
      return {
        status: 'FAIL',
        latencyMs: r.ms,
        detail: problems.join('; '),
        hint: 'Periksa Vercel Environment Variables lalu Redeploy without cache.',
      };
    }
    return {
      status: hasVersion ? 'OK' : 'WARN',
      latencyMs: r.ms,
      detail: `${(r.text.length / 1024).toFixed(0)} KB raw, env ter-bake lengkap, version=${hasVersion ? ctx.cfg.expectedVersion : 'berbeda'}`,
    };
  }),

  makeCheck('supabase_auth_health', 'supabase', async (ctx) => {
    const r = await fetchTimed(
      `${ctx.cfg.supabaseUrl}/auth/v1/health`,
      { headers: { apikey: ctx.cfg.supabaseAnonKey } },
      ctx.cfg.timeoutMs
    );
    if (!r.ok || r.status !== 200) {
      return {
        status: 'FAIL',
        latencyMs: r.ms,
        detail: `GoTrue health HTTP ${r.status} ${r.error || r.text.slice(0, 120)}`,
        hint: 'Cek apakah project Supabase terkena auto-pause (7 hari idle) atau sedang gangguan.',
      };
    }
    let version = '?';
    try {
      version = JSON.parse(r.text).version || '?';
    } catch {
      // ignore
    }
    return {
      status: r.ms > 3000 ? 'WARN' : 'OK',
      latencyMs: r.ms,
      detail: `HTTP 200, GoTrue ${version}`,
    };
  }),

  makeCheck('supabase_jwks_es256', 'supabase', async (ctx) => {
    const r = await fetchTimed(
      `${ctx.cfg.supabaseUrl}/auth/v1/.well-known/jwks.json`,
      {},
      ctx.cfg.timeoutMs
    );
    if (!r.ok || r.status !== 200) {
      return {
        status: 'FAIL',
        latencyMs: r.ms,
        detail: `JWKS HTTP ${r.status} ${r.error || ''}`.trim(),
        hint: 'Jika JWKS gagal, Worker R2 tidak bisa memverifikasi token login ES256.',
      };
    }
    let keys = [];
    try {
      keys = JSON.parse(r.text).keys || [];
    } catch {
      // ignore
    }
    if (!Array.isArray(keys) || keys.length === 0) {
      return { status: 'FAIL', latencyMs: r.ms, detail: 'JWKS kosong (0 kunci)' };
    }
    return {
      status: 'OK',
      latencyMs: r.ms,
      detail: `${keys.length} signing key aktif (${keys.map((k) => k.alg || k.kty).join(',')})`,
    };
  }),

  makeCheck('supabase_schema_drift', 'supabase', async (ctx) => {
    // PostgREST memvalidasi nama tabel/kolom pada ?limit=0 sebelum filter RLS.
    // 200/206 = kolom ada di schema cache; 400 (42703/PGRST204) = migrasi belum jalan.
    const contracts = [
      'employees?select=uid,nik,role,division_id,is_active,attendance_exempt&limit=0',
      'employee_profiles?select=uid,ptkp_scheme,tax_employment_status,dependents_others,family_verified_at&limit=0',
      'payroll_settings?select=id,bpjs_jht_employee_rate,bpjs_jp_employee_rate,pph21_include_employer_premiums&limit=0',
      'employee_period_incomes?select=id,employee_uid,period_key,kind,amount&limit=0',
      'schedules?select=id,employee_uid,schedule_date,shift_code&limit=0',
      'attendance_records?select=id,employee_uid,attendance_date,clock_in_photo_url,admin_validation_status&limit=0',
      'todo_tasks?select=id,status,report_photo_url,report_document_url&limit=0',
      'user_payroll_configs?select=employee_uid,bos_addition,bos_deduction&limit=0',
    ];
    const started = performance.now();
    const settled = await Promise.all(
      contracts.map(async (q) => {
        const r = await fetchTimed(
          `${ctx.cfg.supabaseUrl}/rest/v1/${q}`,
          {
            headers: {
              apikey: ctx.cfg.supabaseAnonKey,
              Authorization: `Bearer ${ctx.cfg.supabaseAnonKey}`,
            },
          },
          ctx.cfg.timeoutMs
        );
        return { table: q.split('?')[0], ...r };
      })
    );
    const totalMs = Math.max(1, Math.round(performance.now() - started));
    const broken = settled.filter((s) => !s.ok || (s.status !== 200 && s.status !== 206));
    if (broken.length > 0) {
      const msg = broken
        .map((b) => `${b.table}(HTTP ${b.status}: ${(b.error || b.text).slice(0, 90)})`)
        .join(' | ');
      return {
        status: 'FAIL',
        latencyMs: totalMs,
        detail: `${broken.length}/${contracts.length} kontrak skema gagal: ${msg}`,
        hint: 'Jalankan file migrasi SQL di Supabase SQL Editor lalu eksekusi: NOTIFY pgrst, \'reload schema\';',
      };
    }
    const maxLat = Math.max(...settled.map((s) => s.ms));
    return {
      status: maxLat > 3000 ? 'WARN' : 'OK',
      latencyMs: maxLat,
      detail: `${contracts.length}/${contracts.length} kontrak tabel+kolom sinkron (max ${maxLat} ms)`,
    };
  }),

  makeCheck('supabase_monitoring_ready', 'supabase', async (ctx) => {
    // Objek monitoring hanya untuk Admin HRD/service_role, jadi anon TIDAK akan pernah
    // menerima 200 berisi data. Yang diuji di sini adalah keberadaan objeknya:
    //   404 + PGRST205 -> belum dibuat (migrasi monitoring belum dijalankan)
    //   401/403/200/206 -> objek ada (akses anon ditolak adalah hasil yang benar)
    const targets = [
      'app_events?select=id&limit=0',
      'app_metrics_daily?select=metric_date&limit=0',
      'monitoring_heartbeats?select=id&limit=0',
      'v_monitoring_admin_summary?select=*&limit=0',
    ];
    const started = performance.now();
    const settled = await Promise.all(
      targets.map(async (q) => {
        const r = await fetchTimed(
          `${ctx.cfg.supabaseUrl}/rest/v1/${q}`,
          {
            headers: {
              apikey: ctx.cfg.supabaseAnonKey,
              Authorization: `Bearer ${ctx.cfg.supabaseAnonKey}`,
            },
          },
          ctx.cfg.timeoutMs
        );
        const missing = r.status === 404 || r.text.includes('PGRST205');
        return { name: q.split('?')[0], missing, ...r };
      })
    );
    const totalMs = Math.max(1, Math.round(performance.now() - started));
    const notDeployed = settled.filter((s) => !s.ok || s.missing);
    if (notDeployed.length > 0) {
      return {
        status: 'WARN',
        latencyMs: totalMs,
        detail: `${notDeployed.length}/${targets.length} objek monitoring belum ada: ${notDeployed
          .map((s) => `${s.name}(HTTP ${s.status})`)
          .join(', ')}`,
        hint: "Jalankan monitoring/sql/01_monitoring_schema_and_rls.sql lalu monitoring/sql/02_monitoring_hr_metrics.sql di Supabase SQL Editor, kemudian: NOTIFY pgrst, 'reload schema';",
      };
    }
    const unexpected = settled.filter((s) => s.status !== 200 && s.status !== 206 && s.status !== 401 && s.status !== 403);
    if (unexpected.length > 0) {
      return {
        status: 'WARN',
        latencyMs: totalMs,
        detail: `Objek monitoring ada tetapi respons tak terduga: ${unexpected
          .map((s) => `${s.name}(HTTP ${s.status})`)
          .join(', ')}`,
      };
    }
    return {
      status: 'OK',
      latencyMs: totalMs,
      detail: `${targets.length}/${targets.length} objek monitoring ada & tertutup untuk anon`,
    };
  }),

  makeCheck('supabase_rls_guard', 'security', async (ctx) => {
    const sensitive = [
      'employees?select=uid,email&limit=5',
      'employee_profiles?select=uid,ktp_number,bank_account_number&limit=5',
      'employee_documents?select=id,file_url&limit=5',
      'attendance_records?select=id,clock_in_lat&limit=5',
    ];
    const t0 = performance.now();
    const leaks = [];
    for (const q of sensitive) {
      const r = await fetchTimed(
        `${ctx.cfg.supabaseUrl}/rest/v1/${q}`,
        {
          headers: {
            apikey: ctx.cfg.supabaseAnonKey,
            Authorization: `Bearer ${ctx.cfg.supabaseAnonKey}`,
          },
        },
        ctx.cfg.timeoutMs
      );
      if (!r.ok) {
        return { status: 'WARN', latencyMs: r.ms, detail: `Gagal probe RLS ${q}: ${r.error}` };
      }
      if (r.status === 200 || r.status === 206) {
        try {
          const rows = JSON.parse(r.text);
          if (Array.isArray(rows) && rows.length > 0) {
            leaks.push(`${q.split('?')[0]}(${rows.length} baris terbuka!)`);
          }
        } catch {
          // ignore
        }
      }
    }
    const ms = Math.max(1, Math.round(performance.now() - t0));
    if (leaks.length > 0) {
      return {
        status: 'FAIL',
        latencyMs: ms,
        detail: `KEBOCORAN RLS: data bisa dibaca anon pada ${leaks.join(', ')}`,
        hint: 'Segera aktifkan RLS & jalankan ulang layanan/supabase_setup_rls_seed.sql!',
      };
    }
    return {
      status: 'OK',
      latencyMs: ms,
      detail: `4 tabel PII/operasional mengembalikan [] tanpa sesi auth`,
    };
  }),

  makeCheck('supabase_realtime_ws', 'supabase', async (ctx) => {
    const wsUrl =
      ctx.cfg.supabaseUrl.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:') +
      `/realtime/v1/websocket?apikey=${encodeURIComponent(ctx.cfg.supabaseAnonKey)}&vsn=1.0.0`;
    const t0 = performance.now();
    const outcome = await new Promise((resolve) => {
      let done = false;
      const finish = (res) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // ignore
        }
        resolve(res);
      };
      const timer = setTimeout(() => {
        finish({ ok: false, detail: `Timeout handshake > ${ctx.cfg.timeoutMs} ms` });
      }, ctx.cfg.timeoutMs);
      const ws = new WebSocket(wsUrl);
      ws.addEventListener('open', () => finish({ ok: true, detail: 'WebSocket terbuka (vsn=1.0.0)' }));
      ws.addEventListener('error', (ev) =>
        finish({ ok: false, detail: ev?.message || 'WebSocket error saat handshake' })
      );
    });
    const ms = Math.max(1, Math.round(performance.now() - t0));
    if (!outcome.ok) {
      return {
        status: 'FAIL',
        latencyMs: ms,
        detail: outcome.detail,
        hint: 'Periksa kuota Realtime Peak Connections (200 Free) atau gangguan cluster Realtime.',
      };
    }
    return {
      status: ms > 3000 ? 'WARN' : 'OK',
      latencyMs: ms,
      detail: outcome.detail,
    };
  }),

  ...['https://fix-pt-sinar-bunga-mas.vercel.app', 'https://fix-pt-sinar-bunga-mas-git-main-it-division.vercel.app', 'https://appassets.androidplatform.net'].map(
    (origin, idx) => {
      const ids = ['r2_cors_vercel_prod', 'r2_cors_vercel_preview', 'r2_cors_android_webview'];
      const labels = ['Vercel Production', 'Vercel Preview Wildcard', 'Android WebView'];
      return makeCheck(ids[idx], 'r2', async (ctx) => {
        const r = await fetchTimed(
          `${ctx.cfg.r2GatewayUrl}/upload`,
          {
            method: 'OPTIONS',
            headers: {
              Origin: origin,
              'Access-Control-Request-Method': 'POST',
              'Access-Control-Request-Headers': 'authorization,content-type',
            },
          },
          ctx.cfg.timeoutMs
        );
        if (!r.ok) {
          return {
            status: 'FAIL',
            latencyMs: r.ms,
            detail: `${labels[idx]} gagal konek ke Worker: ${r.error}`,
          };
        }
        const acao = r.headers.get('access-control-allow-origin') || '';
        if (r.status >= 400 || acao !== origin) {
          return {
            status: 'FAIL',
            latencyMs: r.ms,
            detail: `${labels[idx]} ditolak CORS (HTTP ${r.status}, ACAO="${acao || 'kosong'}")`,
            hint: `Pastikan "${origin}" cocok dengan ALLOWED_ORIGINS di r2-gateway/wrangler.toml lalu jalankan npx wrangler deploy.`,
          };
        }
        return {
          status: 'OK',
          latencyMs: r.ms,
          detail: `HTTP ${r.status}, ACAO cocok (${origin})`,
        };
      });
    }
  ),

  makeCheck('r2_gateway_health_endpoint', 'r2', async (ctx) => {
    const r = await fetchTimed(`${ctx.cfg.r2GatewayUrl}/health`, {}, ctx.cfg.timeoutMs);
    if (!r.ok) {
      return { status: 'FAIL', latencyMs: r.ms, detail: `Worker unreachable: ${r.error}` };
    }
    if (r.status === 200) {
      return { status: 'OK', latencyMs: r.ms, detail: `GET /health 200: ${r.text.slice(0, 100)}` };
    }
    if (r.status === 401) {
      return {
        status: 'WARN',
        latencyMs: r.ms,
        detail: 'Worker hidup (HTTP 401), tetapi endpoint publik GET /health belum dipasang',
        hint: 'Terapkan monitoring/templates/r2-gateway/health-endpoint.patch.txt agar probe bisa menguji binding HRIS_BUCKET secara nyata.',
      };
    }
    return {
      status: 'FAIL',
      latencyMs: r.ms,
      detail: `GET /health HTTP ${r.status}: ${r.text.slice(0, 100)}`,
    };
  }),

  makeCheck('github_backup_workflow', 'backup', async (ctx) => {
    const rawUrl = `https://raw.githubusercontent.com/${ctx.cfg.githubRepo}/main/.github/workflows/nightly-backup-gdrive.yml`;
    const r = await fetchTimed(rawUrl, {}, ctx.cfg.timeoutMs);
    if (!r.ok) {
      return { status: 'WARN', latencyMs: r.ms, detail: `Gagal cek GitHub raw: ${r.error}` };
    }
    if (r.status === 404) {
      return {
        status: 'FAIL',
        latencyMs: r.ms,
        detail: 'Workflow nightly-backup-gdrive.yml 404 di GitHub (backup R2 -> GDrive TIDAK BERJALAN)',
        hint: 'Pindahkan & perbaiki workflow memakai monitoring/templates/github-workflows/nightly-backup-gdrive-fixed.yml ke frontend/.github/workflows/ lalu push.',
      };
    }
    if (r.status !== 200) {
      return { status: 'WARN', latencyMs: r.ms, detail: `GitHub raw HTTP ${r.status}` };
    }
    const usesUnsafeMove = /\brclone\s+move\b/.test(r.text) && !/--min-age/.test(r.text);
    if (usesUnsafeMove) {
      return {
        status: 'WARN',
        latencyMs: r.ms,
        detail: 'Workflow ada di GitHub, tetapi memakai rclone move tanpa --min-age (berisiko hapus foto sebelum validasi HRD)',
        hint: 'Ganti dengan rclone copy --min-age 1d atau rclone move --min-age 30d.',
      };
    }
    return { status: 'OK', latencyMs: r.ms, detail: 'Workflow backup aktif di repo GitHub' };
  }),
];

async function main() {
  const cfg = loadConfig();
  const ctx = { cfg, shared: {} };
  const startedAll = performance.now();

  // Jalankan sequential untuk vercel_prod_html -> vercel_bundle_integrity, sisanya paralel
  const first = await checks[0](ctx);
  const second = await checks[1](ctx);
  const rest = await Promise.all(checks.slice(2).map((fn) => fn(ctx)));
  const results = [first, second, ...rest];
  const wallMs = Math.max(1, Math.round(performance.now() - startedAll));

  const counts = { OK: 0, WARN: 0, FAIL: 0 };
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  const overall = counts.FAIL > 0 ? 'FAIL' : counts.WARN > 0 ? 'WARN' : 'OK';

  const snapshot = {
    ts: new Date().toISOString(),
    overall,
    wallMs,
    counts,
    checks: results,
  };

  if (SHOULD_APPEND) {
    fs.mkdirSync(path.dirname(HEARTBEAT_FILE), { recursive: true });
    let lines = [];
    if (fs.existsSync(HEARTBEAT_FILE)) {
      lines = fs.readFileSync(HEARTBEAT_FILE, 'utf8').split(/\r?\n/).filter(Boolean);
    }
    lines.push(JSON.stringify(snapshot));
    if (lines.length > MAX_HEARTBEAT_LINES) {
      lines = lines.slice(lines.length - MAX_HEARTBEAT_LINES);
    }
    fs.writeFileSync(HEARTBEAT_FILE, lines.join('\n') + '\n', 'utf8');
  }

  if (JSON_ONLY) {
    console.log(JSON.stringify(snapshot, null, 2));
  } else {
    console.log(`=== PROBE MONITORING SBUM (${snapshot.ts}) ===`);
    console.log(
      `Status keseluruhan: ${overall} | OK=${counts.OK} WARN=${counts.WARN} FAIL=${counts.FAIL} | Total ${wallMs} ms`
    );
    console.log('');
    for (const r of results) {
      const padId = r.id.padEnd(28, ' ');
      const padSt = r.status.padEnd(4, ' ');
      console.log(`[${padSt}] ${padId} ${String(r.latencyMs).padStart(5, ' ')} ms  ${r.detail}`);
      if (r.hint && r.status !== 'OK') {
        console.log(`       -> Saran: ${r.hint}`);
      }
    }
    if (SHOULD_APPEND) {
      console.log(`\nTercatat ke: ${HEARTBEAT_FILE}`);
    }
  }

  if (overall === 'FAIL' && args.has('--exit-nonzero')) {
    process.exitCode = 1;
  }
}

await main();
