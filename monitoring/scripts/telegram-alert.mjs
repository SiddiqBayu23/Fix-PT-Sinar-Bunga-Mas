#!/usr/bin/env node
/**
 * Pengirim Alert Telegram State-Diff untuk Lapis 1 & Ringkasan Harian
 * Hanya mengirim notifikasi ke Telegram jika ada transisi status cek
 * (mis. OK -> FAIL, FAIL -> OK), atau bila dipanggil dengan --daily-digest.
 *
 * Env wajib (kecuali --dry-run):
 *   TELEGRAM_BOT_TOKEN
 *   TELEGRAM_CHAT_ID
 *
 * Pemakaian:
 *   node monitoring/scripts/telegram-alert.mjs
 *   node monitoring/scripts/telegram-alert.mjs --dry-run
 *   node monitoring/scripts/telegram-alert.mjs --test-message
 *   node monitoring/scripts/telegram-alert.mjs --daily-digest
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MONITORING_DIR = path.resolve(__dirname, '..');
const HEARTBEAT_FILE = path.join(MONITORING_DIR, 'data', 'heartbeat.jsonl');
const STATE_FILE = path.join(MONITORING_DIR, 'data', 'alert-state.json');

const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const TEST_MSG = args.has('--test-message');
const DAILY_DIGEST = args.has('--daily-digest');

function readLastHeartbeat() {
  if (!fs.existsSync(HEARTBEAT_FILE)) {
    throw new Error(`File heartbeat tidak ditemukan: ${HEARTBEAT_FILE}. Jalankan probe.mjs --append dulu.`);
  }
  const lines = fs.readFileSync(HEARTBEAT_FILE, 'utf8').split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) throw new Error('heartbeat.jsonl kosong.');
  return { last: JSON.parse(lines[lines.length - 1]), recent: lines.slice(-144).map((l) => JSON.parse(l)) };
}

function readState() {
  if (!fs.existsSync(STATE_FILE)) return { checks: {}, lastUpdatedAt: null };
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { checks: {}, lastUpdatedAt: null };
  }
}

function writeState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

function wibNowStr(iso) {
  const d = iso ? new Date(iso) : new Date();
  return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', hour12: false }) + ' WIB';
}

async function sendTelegram(text) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (DRY_RUN) {
    console.log('--- DRY RUN TELEGRAM MESSAGE ---');
    console.log(text);
    console.log('--------------------------------');
    return { ok: true, dryRun: true };
  }
  if (!token || !chatId) {
    throw new Error('TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID belum diset di environment.');
  }
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    }),
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Telegram API HTTP ${res.status}: ${body}`);
  }
  return { ok: true };
}

async function main() {
  if (TEST_MSG) {
    await sendTelegram(
      `[UJI MONITORING SBUM]\nKoneksi Telegram bot berhasil pada ${wibNowStr()}.\nSistem siap mengirim alert transisi status.`
    );
    console.log('Pesan uji terkirim.');
    return;
  }

  const { last, recent } = readLastHeartbeat();
  const prevState = readState();
  const nextChecks = { ...(prevState.checks || {}) };

  if (DAILY_DIGEST) {
    const totalRuns = recent.length;
    const okRuns = recent.filter((x) => x.overall === 'OK').length;
    const failRuns = recent.filter((x) => x.overall === 'FAIL').length;
    const failingNow = last.checks.filter((c) => c.status !== 'OK');
    const lines = [
      `[RINGKASAN HARIAN MONITORING SBUM]`,
      `Waktu: ${wibNowStr(last.ts)}`,
      `24 jam terakhir (${totalRuns} probe): OK=${okRuns}, FAIL=${failRuns}`,
      `Status sekarang: ${last.overall} (OK=${last.counts.OK}, WARN=${last.counts.WARN}, FAIL=${last.counts.FAIL})`,
    ];
    if (failingNow.length > 0) {
      lines.push('', 'Perlu perhatian:');
      for (const c of failingNow) {
        lines.push(`- [${c.status}] ${c.id}: ${c.detail}`);
      }
    }
    await sendTelegram(lines.join('\n'));
    console.log('Ringkasan harian diproses.');
    return;
  }

  const transitions = [];
  for (const chk of last.checks) {
    const prev = nextChecks[chk.id] || 'UNKNOWN';
    if (prev !== chk.status) {
      // Abaikan transisi UNKNOWN -> OK saat inisialisasi awal agar tidak noise,
      // tapi selalu laporkan bila inisialisasi menemukan WARN/FAIL atau perubahan apa pun sesudahnya.
      if (!(prev === 'UNKNOWN' && chk.status === 'OK')) {
        transitions.push({ id: chk.id, from: prev, to: chk.status, detail: chk.detail, hint: chk.hint || '' });
      }
      nextChecks[chk.id] = chk.status;
    }
  }

  if (!DRY_RUN) {
    writeState({ checks: nextChecks, lastUpdatedAt: last.ts });
  }

  if (transitions.length === 0) {
    console.log(`Tidak ada perubahan status (overall=${last.overall}). Tidak mengirim Telegram.`);
    return;
  }

  const hasNewFail = transitions.some((t) => t.to === 'FAIL');
  const header = hasNewFail ? '[ALERT MERAH - MONITORING SBUM]' : '[PEMBARUAN STATUS - MONITORING SBUM]';
  const lines = [
    header,
    `Waktu: ${wibNowStr(last.ts)}`,
    `Status keseluruhan: ${last.overall}`,
    '',
    'Perubahan terdeteksi:',
  ];
  for (const t of transitions) {
    lines.push(`- ${t.id}: ${t.from} -> ${t.to}`);
    lines.push(`  Detail: ${t.detail}`);
    if (t.hint && t.to !== 'OK') lines.push(`  Tindakan: ${t.hint}`);
  }
  await sendTelegram(lines.join('\n'));
  console.log(`Alert terkirim untuk ${transitions.length} perubahan status.`);
}

await main();
