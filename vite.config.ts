import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

// Ambil key yang sah dari nilai env apa pun bentuknya. Dashboard Supabase menyalin
// teks label ("publishable key sb_publishable_…") sehingga nilainya mengandung spasi
// dan Supabase membalas "Invalid API key". Nilai yang bisa dipulihkan diperbaiki di
// sini; hanya nilai yang benar-benar tidak memuat key sah yang menggagalkan build.
const PUBLISHABLE_KEY_RE = /sb_publishable_[A-Za-z0-9_-]+/;
const JWT_KEY_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/;

function extractSupabaseKey(raw: string): string {
  const trimmed = raw.trim();
  return PUBLISHABLE_KEY_RE.exec(trimmed)?.[0] ?? JWT_KEY_RE.exec(trimmed)?.[0] ?? trimmed;
}

function assertVercelSupabaseEnv(env: Record<string, string>): void {
  const problems: string[] = [];
  const rawUrl = (env.VITE_SUPABASE_URL ?? '').trim();
  const rawKey = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();
  const url = rawUrl.replace(/\/+$/, '');
  const key = extractSupabaseKey(rawKey);

  if (!url) {
    problems.push('VITE_SUPABASE_URL kosong');
  } else if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) {
    problems.push(`VITE_SUPABASE_URL tidak valid: "${url}" (harus https://<ref>.supabase.co)`);
  }

  if (!key) {
    problems.push('VITE_SUPABASE_ANON_KEY kosong');
  } else if (key.startsWith('sb_secret_')) {
    problems.push('VITE_SUPABASE_ANON_KEY berisi secret key; frontend hanya boleh memakai publishable/anon key');
  } else if (!PUBLISHABLE_KEY_RE.test(key) && !JWT_KEY_RE.test(key)) {
    problems.push(
      `VITE_SUPABASE_ANON_KEY tidak memuat key yang sah: "${key.slice(0, 40)}…" ` +
        `(panjang ${key.length}; harus memuat "sb_publishable_…" atau JWT "eyJ…")`
    );
  }

  if (problems.length > 0) {
    throw new Error(
      `Build dibatalkan karena environment variable Supabase salah:\n  - ${problems.join('\n  - ')}\n` +
        'Perbaiki di Vercel -> Project Settings -> Environment Variables untuk environment yang sedang ' +
        'dibangun (Production/Preview), lalu redeploy.'
    );
  }

  if (key !== rawKey) {
    console.warn(
      `[vite] VITE_SUPABASE_ANON_KEY berisi teks tambahan; dipakai "${key.slice(0, 16)}…" ` +
        `(panjang ${key.length}, bukan ${rawKey.length}). Sebaiknya isi env dengan key saja.`
    );
  }
}

export default defineConfig(({mode}) => {
  if (process.env.VERCEL) {
    assertVercelSupabaseEnv(loadEnv(mode, process.cwd(), ''));
    // Vite meng-inline process.env.VITE_* apa adanya; normalisasi di sini supaya
    // bundle memakai key yang sudah bersih meski env di Vercel masih berlabel.
    if (process.env.VITE_SUPABASE_ANON_KEY) {
      process.env.VITE_SUPABASE_ANON_KEY = extractSupabaseKey(process.env.VITE_SUPABASE_ANON_KEY);
    }
    if (process.env.VITE_SUPABASE_URL) {
      process.env.VITE_SUPABASE_URL = process.env.VITE_SUPABASE_URL.trim().replace(/\/+$/, '');
    }
  }
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
