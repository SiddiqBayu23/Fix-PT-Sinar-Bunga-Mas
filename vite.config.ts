import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

// Gagalkan build di Vercel bila env Supabase kosong ATAU salah format. Tanpa ini,
// nilai yang salah (mis. label "publishable key" ikut ter-paste) tetap ter-deploy
// dan aplikasi hanya menampilkan "Invalid API key" / "Supabase belum dikonfigurasi".
function assertVercelSupabaseEnv(env: Record<string, string>): void {
  const problems: string[] = [];
  const url = (env.VITE_SUPABASE_URL ?? '').trim();
  const key = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();

  if (!url) {
    problems.push('VITE_SUPABASE_URL kosong');
  } else if (!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) {
    problems.push(`VITE_SUPABASE_URL tidak valid: "${url}" (harus https://<ref>.supabase.co)`);
  }

  if (!key) {
    problems.push('VITE_SUPABASE_ANON_KEY kosong');
  } else if (/\s/.test(key)) {
    problems.push(
      `VITE_SUPABASE_ANON_KEY mengandung spasi: "${key.slice(0, 24)}…" ` +
        '(label seperti "publishable key" ikut ter-paste; isi hanya nilainya)'
    );
  } else if (key.startsWith('sb_secret_')) {
    problems.push('VITE_SUPABASE_ANON_KEY berisi secret key; frontend hanya boleh memakai publishable/anon key');
  } else if (!/^(sb_publishable_|eyJ)/.test(key)) {
    problems.push(
      `VITE_SUPABASE_ANON_KEY tidak dikenali: "${key.slice(0, 24)}…" ` +
        '(harus diawali "sb_publishable_" atau JWT "eyJ…")'
    );
  }

  if (problems.length > 0) {
    throw new Error(
      `Build dibatalkan karena environment variable Supabase salah:\n  - ${problems.join('\n  - ')}\n` +
        'Perbaiki di Vercel -> Project Settings -> Environment Variables untuk environment yang sedang ' +
        'dibangun (Production/Preview), lalu redeploy.'
    );
  }
}

export default defineConfig(({mode}) => {
  if (process.env.VERCEL) {
    assertVercelSupabaseEnv(loadEnv(mode, process.cwd(), ''));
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
