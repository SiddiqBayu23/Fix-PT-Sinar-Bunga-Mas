import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';

// Gagalkan build di Vercel bila kunci Supabase tidak tersedia, supaya bundle
// tidak pernah ter-deploy dengan isSupabaseConfigured = false.
const REQUIRED_VERCEL_ENV = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];

export default defineConfig(({mode}) => {
  if (process.env.VERCEL) {
    const env = loadEnv(mode, process.cwd(), '');
    const missing = REQUIRED_VERCEL_ENV.filter((key) => !env[key]?.trim());
    if (missing.length > 0) {
      throw new Error(
        `Build dibatalkan: ${missing.join(', ')} kosong. Isi di Vercel -> Project Settings -> ` +
          'Environment Variables untuk environment yang sedang dibangun (Production/Preview), lalu redeploy.'
      );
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
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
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
