#!/usr/bin/env node
/**
 * Alat rilis & rollback versi (Presensi SBM — Demo).
 *
 * Perintah:
 *   node scripts/rilis.mjs status
 *   node scripts/rilis.mjs daftar
 *   node scripts/rilis.mjs rilis 1.0.1 --pesan "fix(payroll): ..." [--tanpa-build] [--tanpa-push] [--ya]
 *   node scripts/rilis.mjs rollback v1.0.0 [--tanpa-push] [--ya]
 *
 * Tanpa `--ya`, perintah rilis/rollback hanya menampilkan rencana (dry run).
 * Semua perintah git memakai stdlib Node — tidak butuh dependensi tambahan.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION_FILE = path.join(ROOT, 'src', 'utils', 'appVersion.ts');
const PKG_FILE = path.join(ROOT, 'package.json');
const CHANGELOG_FILE = path.join(ROOT, 'CHANGELOG.md');

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function git(...args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function gitSafe(...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}

function readVersionFile() {
  const isi = readFileSync(VERSION_FILE, 'utf8');
  const cocok = isi.match(/export const APP_VERSION = '([^']+)'/);
  if (!cocok) throw new Error(`APP_VERSION tidak ditemukan di ${VERSION_FILE}`);
  return cocok[1];
}

function tulisVersi(versi) {
  const isi = readFileSync(VERSION_FILE, 'utf8');
  const baru = isi.replace(
    /export const APP_VERSION = '[^']+';/,
    `export const APP_VERSION = '${versi}';`
  );
  if (baru === isi && !isi.includes(`'${versi}'`)) {
    throw new Error('Gagal menulis APP_VERSION — pola berkas berubah.');
  }
  writeFileSync(VERSION_FILE, baru, 'utf8');

  const pkg = JSON.parse(readFileSync(PKG_FILE, 'utf8'));
  pkg.version = versi;
  writeFileSync(PKG_FILE, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
}

function bandingkanSemver(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function pastikanBersih() {
  const kotor = gitSafe('status', '--porcelain');
  if (kotor === null) throw new Error('Bukan repositori git / git tidak tersedia.');
  if (kotor) {
    const daftar = kotor.split('\n').slice(0, 10).map((b) => `    ${b}`);
    throw new Error(
      `Working tree masih kotor. Commit atau stash dulu:\n${daftar.join('\n')}`
    );
  }
}

function tagTerakhir() {
  return gitSafe('describe', '--tags', '--abbrev=0') || '(belum ada tag)';
}

function tanggalHariIni() {
  return new Date().toISOString().slice(0, 10);
}

function parseOpsi(argv) {
  const opsi = { ya: false, push: true, build: true, pesan: '' };
  const sisa = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--ya') opsi.ya = true;
    else if (a === '--tanpa-push') opsi.push = false;
    else if (a === '--tanpa-build') opsi.build = false;
    else if (a === '--pesan') opsi.pesan = argv[(i += 1)] || '';
    else sisa.push(a);
  }
  return { opsi, sisa };
}

function status() {
  const versiApp = readVersionFile();
  const versiPkg = JSON.parse(readFileSync(PKG_FILE, 'utf8')).version;
  const cabang = gitSafe('rev-parse', '--abbrev-ref', 'HEAD') || '?';
  const head = gitSafe('log', '-1', '--oneline') || '?';
  const tag = tagTerakhir();
  const kotor = gitSafe('status', '--porcelain') ? 'ya' : 'tidak';
  const ahead = gitSafe('rev-list', '--count', 'origin/main..HEAD');
  const behind = gitSafe('rev-list', '--count', 'HEAD..origin/main');

  console.log('Status rilis Presensi SBM');
  console.log(`  versi di kode      : ${versiApp}  (package.json: ${versiPkg})`);
  console.log(`  cabang             : ${cabang}`);
  console.log(`  commit terakhir    : ${head}`);
  console.log(`  tag terakhir       : ${tag}`);
  console.log(`  uncommitted        : ${kotor}`);
  if (ahead !== null && behind !== null) {
    console.log(`  vs origin/main     : ${ahead} commit di depan, ${behind} di belakang`);
  }
  if (versiApp !== versiPkg) {
    console.log('\n  PERINGATAN: versi di appVersion.ts dan package.json berbeda.');
  }
}

function daftar() {
  const tags = gitSafe('tag', '--sort=-v:refname', '--format=%(refname:short)  %(creatordate:short)  %(contents:subject)');
  if (!tags) {
    console.log('Belum ada tag rilis. Buat baseline dengan:\n  node scripts/rilis.mjs rilis ' + readVersionFile() + ' --pesan "rilis awal" --ya');
    return;
  }
  console.log('Tag rilis tersimpan di git (lokal + GitHub bila di-push):\n');
  console.log(tags.split('\n').map((b) => `  ${b}`).join('\n'));
  console.log('\nRollback cepat: Vercel → Deployments → deployment stabil → Promote to Production.');
}

function rilis(argv) {
  const { opsi, sisa } = parseOpsi(argv);
  const [versi] = sisa;
  if (!versi || !SEMVER.test(versi)) {
    throw new Error('Format versi harus MAJOR.MINOR.PATCH, mis. 1.0.1');
  }
  const sekarang = readVersionFile();
  if (bandingkanSemver(versi, sekarang) <= 0) {
    throw new Error(`Versi ${versi} harus lebih tinggi dari versi sekarang (${sekarang}).`);
  }
  if (gitSafe('rev-parse', '--verify', `refs/tags/v${versi}`) !== null) {
    throw new Error(`Tag v${versi} sudah dipakai. Pilih nomor lain.`);
  }

  const pesan = opsi.pesan || `rilis v${versi}`;
  console.log(`Rencana rilis v${versi} (dari ${sekarang})`);
  console.log(`  berkas versi : src/utils/appVersion.ts + package.json`);
  console.log(`  changelog    : entri "## [${versi}] - ${tanggalHariIni()}"`);
  console.log(`  build        : ${opsi.build ? 'npm run build (wajib sukses)' : 'dilewati (--tanpa-build)'}`);
  console.log(`  commit       : chore(rilis): v${versi}`);
  console.log(`  tag          : v${versi}`);
  console.log(`  push         : ${opsi.push ? 'ya → memicu deploy produksi Vercel' : 'tidak (--tanpa-push)'}`);

  if (!opsi.ya) {
    console.log('\nIni baru pratinjau. Jalankan ulang dengan --ya untuk mengeksekusi.');
    return;
  }

  pastikanBersih();

  if (opsi.build) {
    console.log('\nMembangun…');
    execFileSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit', shell: true });
    console.log('Build sukses.');
  }

  tulisVersi(versi);

  const entri = `## [${versi}] - ${tanggalHariIni()}\n\n- ${pesan}\n\n`;
  const lama = existsSync(CHANGELOG_FILE)
    ? readFileSync(CHANGELOG_FILE, 'utf8')
    : '# Changelog\n\n';
  // Sisipkan sebelum heading "## [" pertama agar paragraf pembuka tetap di atas.
  const posisi = lama.indexOf('\n## [');
  const baru =
    posisi === -1
      ? `${lama.trimEnd()}\n\n${entri}`
      : `${lama.slice(0, posisi + 1)}${entri}${lama.slice(posisi + 1)}`;
  writeFileSync(CHANGELOG_FILE, baru, 'utf8');

  git('add', 'src/utils/appVersion.ts', 'package.json', 'CHANGELOG.md');
  git('commit', '-m', `chore(rilis): v${versi}`, '-m', pesan);
  git('tag', '-a', `v${versi}`, '-m', `v${versi} — ${pesan}`);
  console.log(`\nCommit dan tag v${versi} dibuat.`);

  if (opsi.push) {
    console.log('Push ke origin…');
    execFileSync('git', ['push', 'origin', 'HEAD', '--follow-tags'], { cwd: ROOT, stdio: 'inherit' });
    console.log('Ter-push. Vercel akan membangun & promosikan otomatis.');
  } else {
    console.log('Belum di-push. Jalankan: git push origin HEAD --follow-tags');
  }
}

function rollback(argv) {
  const { opsi, sisa } = parseOpsi(argv);
  const [tag] = sisa;
  if (!tag) throw new Error('Sebutkan tag tujuan, mis. rollback v1.0.0');
  if (gitSafe('rev-parse', '--verify', `refs/tags/${tag}`) === null) {
    throw new Error(`Tag ${tag} tidak ada. Lihat daftar: node scripts/rilis.mjs daftar`);
  }

  const rentang = `${tag}..HEAD`;
  const commit = gitSafe('log', '--oneline', rentang);
  if (!commit) {
    console.log(`HEAD sudah sama dengan ${tag} — tidak ada yang perlu dikembalikan.`);
    return;
  }

  console.log(`Rollback: ${tag} → membuat satu commit revert (riwayat tetap utuh)`);
  console.log(`\nCommit yang akan dibatalkan:\n${commit.split('\n').map((b) => `  ${b}`).join('\n')}`);
  console.log(`\nPENTING: rollback kode TIDAK mengembalikan database Supabase, Edge Functions,`);
  console.log('atau environment variable. Bila bug menyentuh data/skema, pulihkan dari backup SQL.');

  if (!opsi.ya) {
    console.log('\nIni baru pratinjau. Jalankan ulang dengan --ya untuk mengeksekusi.');
    return;
  }

  pastikanBersih();

  try {
    git('revert', '--no-commit', rentang);
  } catch (err) {
    gitSafe('revert', '--abort');
    throw new Error(
      `Revert konflik dan sudah dibatalkan otomatis. Pakai rollback instan Vercel ` +
      `(Deployments → Promote to Production) lalu perbaiki manual.\n${err.stderr || ''}`
    );
  }

  const pesan = `revert: kembalikan kode ke ${tag}`;
  git('commit', '-m', pesan);
  console.log(`\nCommit revert dibuat: ${git('log', '-1', '--oneline')}`);

  if (opsi.push) {
    execFileSync('git', ['push', 'origin', 'HEAD'], { cwd: ROOT, stdio: 'inherit' });
    console.log('Ter-push — Vercel akan membangun ulang dari kode versi lama.');
    console.log('\nSaran: rilis patch berikutnya (mis. 1.0.2) agar penanda versi tidak mundur,');
    console.log('setelah akar bug diperbaiki.');
  } else {
    console.log('Belum di-push. Jalankan: git push origin HEAD');
  }
}

function bantuan() {
  console.log(`Alat rilis & rollback Presensi SBM

  node scripts/rilis.mjs status
      Ringkasan versi, tag, dan selisih dengan origin.

  node scripts/rilis.mjs daftar
      Daftar tag rilis yang tersimpan.

  node scripts/rilis.mjs rilis <versi> --pesan "<catatan>" [opsi]
      Naikkan versi + changelog + build + commit + tag + push.
      Opsi: --tanpa-build, --tanpa-push, --ya

  node scripts/rilis.mjs rollback <tag> [opsi]
      Kembalikan kode ke tag tertentu lewat commit revert.
      Opsi: --tanpa-push, --ya

Panduan lengkap: MANUAL-VERSI-DAN-ROLLBACK.md`);
}

const [, , perintah, ...sisaArg] = process.argv;
try {
  if (perintah === 'status') status();
  else if (perintah === 'daftar') daftar();
  else if (perintah === 'rilis') rilis(sisaArg);
  else if (perintah === 'rollback') rollback(sisaArg);
  else bantuan();
} catch (err) {
  console.error(`\nGAGAL: ${err.message}`);
  process.exitCode = 1;
}
