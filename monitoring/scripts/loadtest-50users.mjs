#!/usr/bin/env node
/**
 * Harness Uji Beban — Skenario 50 User Login & Presensi Simultan (Presensi SBUM)
 *
 * Mode AMAN (tanpa menulis DB, tanpa akun uji):
 *   node monitoring/scripts/loadtest-50users.mjs A 50   -> 50x Vercel HTML serentak
 *   node monitoring/scripts/loadtest-50users.mjs B 50   -> 50x Supabase REST query asli aplikasi
 *   node monitoring/scripts/loadtest-50users.mjs C 50   -> 50x Worker R2 preflight CORS
 *
 * Mode UJI AUTH BURST (menyentuh rate limit IP sementara ~1-2 mnt, butuh flag eksplisit):
 *   node monitoring/scripts/loadtest-50users.mjs AUTH_BURST 50 --confirm-prod-impact
 *
 * Mode FULL E2E DENGAN AKUN UJI (membaca file JSON array [{email, password, uid}]):
 *   node monitoring/scripts/loadtest-50users.mjs E2E 50 --users=path/to/test-users.json --confirm-prod-impact
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MONITORING_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(MONITORING_DIR, '..');
const ENV_PATH = path.join(REPO_ROOT, 'frontend', '.env');

function readEnv() {
  if (!fs.existsSync(ENV_PATH)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(ENV_PATH, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.includes('=') && !l.trim().startsWith('#'))
      .map((l) => {
        const i = l.indexOf('=');
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')];
      })
  );
}

const env = readEnv();
const SB = (process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/+$/, '');
const KEY = (process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
const R2 = (process.env.VITE_R2_GATEWAY_URL || env.VITE_R2_GATEWAY_URL || '').replace(/\/+$/, '');
const SITE = 'https://fix-pt-sinar-bunga-mas.vercel.app';

const phase = (process.argv[2] || 'A').toUpperCase();
const N = Math.max(1, Number(process.argv[3] || 50));
const CONFIRM_IMPACT = process.argv.includes('--confirm-prod-impact');
const usersArg = process.argv.find((a) => a.startsWith('--users='));
const USERS_FILE = usersArg ? usersArg.split('=')[1] : '';

function pct(arr, p) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
}

async function one(label, fn) {
  const t0 = performance.now();
  try {
    const r = await fn();
    return { label, ok: r.ok, status: r.status, ms: Math.round(performance.now() - t0), note: r.note || '' };
  } catch (e) {
    return { label, ok: false, status: 'ERR', ms: Math.round(performance.now() - t0), note: String(e).slice(0, 120) };
  }
}

async function runPhase() {
  const jobs = [];
  if (phase === 'A') {
    for (let i = 0; i < N; i++) {
      jobs.push(
        one(`vercel#${i}`, async () => {
          const r = await fetch(`${SITE}/?cb=${Date.now()}-${i}`, { headers: { 'Accept-Encoding': 'gzip, br' } });
          await r.text();
          return { ok: r.status === 200, status: r.status };
        })
      );
    }
  } else if (phase === 'B') {
    if (!SB || !KEY) throw new Error('VITE_SUPABASE_URL / ANON_KEY belum diset.');
    const paths = [
      '/rest/v1/employees?select=*&limit=100',
      '/rest/v1/employee_profiles?select=*&limit=100',
      '/rest/v1/attendance_records?select=*,employees!attendance_records_employee_uid_fkey(nik,name,division_id)&limit=200',
      '/rest/v1/schedules?select=*,employees!schedules_employee_uid_fkey(nik),replaced_emp:employees!schedules_replaced_uid_fkey(name)&limit=200',
      '/rest/v1/shift_templates?select=*',
      '/rest/v1/divisions?select=*',
    ];
    for (let i = 0; i < N; i++) {
      const p = paths[i % paths.length];
      jobs.push(
        one(`${p.split('/rest/v1/')[1].split('?')[0]}#${i}`, async () => {
          const r = await fetch(`${SB}${p}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
          await r.text();
          return { ok: r.status === 200 || r.status === 206, status: r.status };
        })
      );
    }
  } else if (phase === 'C') {
    if (!R2) throw new Error('VITE_R2_GATEWAY_URL kosong.');
    for (let i = 0; i < N; i++) {
      jobs.push(
        one(`r2-preflight#${i}`, async () => {
          const r = await fetch(`${R2}/upload`, {
            method: 'OPTIONS',
            headers: {
              Origin: SITE,
              'Access-Control-Request-Method': 'POST',
              'Access-Control-Request-Headers': 'authorization,content-type',
            },
          });
          const acao = r.headers.get('access-control-allow-origin');
          await r.text();
          return { ok: r.status < 400 && acao === SITE, status: r.status, note: `ACAO=${acao}` };
        })
      );
    }
  } else if (phase === 'AUTH_BURST') {
    if (!CONFIRM_IMPACT) {
      throw new Error('Mode AUTH_BURST menyentuh rate limit IP produksi (429 selama ~1-2 mnt). Tambahkan --confirm-prod-impact jika benar ingin menjalankan.');
    }
    for (let i = 0; i < N; i++) {
      jobs.push(
        one(`auth-burst#${i}`, async () => {
          const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: { apikey: KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: `loadtest-probe-${i}@example.invalid`, password: 'InvalidPassword123!' }),
          });
          await r.text();
          return { ok: r.status === 400, status: r.status, note: r.status === 429 ? 'RATE_LIMITED_429' : '' };
        })
      );
    }
  } else if (phase === 'E2E') {
    if (!CONFIRM_IMPACT || !USERS_FILE) {
      throw new Error('Mode E2E memerlukan --users=<file.json> dan --confirm-prod-impact.');
    }
    const users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8')).slice(0, N);
    for (let i = 0; i < users.length; i++) {
      const u = users[i];
      jobs.push(
        one(`e2e#${i}`, async () => {
          const authRes = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: { apikey: KEY, 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: u.email, password: u.password }),
          });
          const authJson = await authRes.json().catch(() => ({}));
          if (!authRes.ok || !authJson.access_token) {
            return {
              ok: false,
              status: authRes.status,
              note: `auth_fail:${authJson.error_code || authJson.msg || authRes.status}`,
            };
          }
          const jwt = authJson.access_token;
          const uid = authJson.user?.id || u.uid;
          const [empRes, schRes, r2Res] = await Promise.all([
            fetch(`${SB}/rest/v1/employees?uid=eq.${encodeURIComponent(uid)}&select=uid,nik,is_active`, {
              headers: { apikey: KEY, Authorization: `Bearer ${jwt}` },
            }),
            fetch(`${SB}/rest/v1/schedules?employee_uid=eq.${encodeURIComponent(uid)}&select=id,schedule_date&limit=5`, {
              headers: { apikey: KEY, Authorization: `Bearer ${jwt}` },
            }),
            fetch(`${R2}/file?key=${encodeURIComponent(`profiles/${uid}/_healthcheck.txt`)}`, {
              headers: { Authorization: `Bearer ${jwt}` },
            }),
          ]);
          const r2Ok = r2Res.status === 200 || r2Res.status === 404;
          const allOk = empRes.ok && schRes.ok && r2Ok;
          return {
            ok: allOk,
            status: allOk ? 200 : Math.max(empRes.status, schRes.status, r2Res.status),
            note: `emp=${empRes.status},sch=${schRes.status},r2=${r2Res.status}`,
          };
        })
      );
    }
  } else {
    throw new Error(`Fase tidak dikenal: ${phase}. Gunakan A, B, C, AUTH_BURST, atau E2E.`);
  }

  const t0 = performance.now();
  const results = await Promise.all(jobs);
  const wallMs = Math.round(performance.now() - t0);
  const okMs = results.filter((r) => r.ok).map((r) => r.ms);
  const byStatus = {};
  for (const r of results) byStatus[String(r.status)] = (byStatus[String(r.status)] || 0) + 1;

  const summary = {
    ts: new Date().toISOString(),
    phase,
    n: results.length,
    wallMs,
    sukses: results.filter((r) => r.ok).length,
    gagal: results.filter((r) => !r.ok).length,
    status: byStatus,
    latensi_ms: {
      p50: pct(okMs, 50),
      p95: pct(okMs, 95),
      p99: pct(okMs, 99),
      min: okMs.length ? Math.min(...okMs) : null,
      max: okMs.length ? Math.max(...okMs) : null,
    },
    throughput_req_per_detik: Number((results.length / Math.max(0.001, wallMs / 1000)).toFixed(1)),
    contoh_gagal: results.filter((r) => !r.ok).slice(0, 5),
  };

  const outFile = path.join(MONITORING_DIR, 'data', `loadtest-${phase.toLowerCase()}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ summary, results }, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

await runPhase();
