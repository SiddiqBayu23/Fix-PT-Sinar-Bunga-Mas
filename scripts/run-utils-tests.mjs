/**
 * Menjalankan seluruh test (`*.test.ts`) dengan Node test runner bawaan.
 *
 * Cakupan: semua file `*.test.ts` di repo ini (root maupun `src/`), termasuk
 * `firestore.rules.test.ts`. Sebelumnya runner hanya membaca `src/utils`, sehingga
 * suite aturan Firestore ikut terlewat dan regresi di `firestore.rules` tidak
 * pernah tertangkap.
 *
 * Test memakai `node:test` dan import relatif tanpa ekstensi, jadi lebih dulu
 * dibundel dengan esbuild (devDependency yang sudah ada) ke `tmp/unit-tests`.
 * Dipanggil lewat `npm test`.
 */
import { build } from 'esbuild';
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'tmp', 'unit-tests');

// Direktori yang tidak pernah memuat test aplikasi (dependency, artefak build,
// cloud functions terpisah, hasil bundel sebelumnya).
const SKIP_DIRS = new Set(['node_modules', 'dist', 'tmp', '.git', 'functions', 'public', 'screenshots']);

function collectTestFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) {
      continue;
    }
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...collectTestFiles(full));
    } else if (entry.endsWith('.test.ts')) {
      found.push(full);
    }
  }
  return found;
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const testFiles = collectTestFiles(root).sort();
if (testFiles.length === 0) {
  console.error('Tidak ada file *.test.ts yang ditemukan.');
  process.exit(1);
}

const bundles = [];
for (const file of testFiles) {
  const rel = path.relative(root, file).split(path.sep).join('__').replace(/\.ts$/, '.mjs');
  const outfile = path.join(outDir, rel);
  await build({
    entryPoints: [file],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile,
    logLevel: 'warning',
  });
  bundles.push(outfile);
}

const result = spawnSync(process.execPath, ['--test', ...bundles], {
  stdio: 'inherit',
  cwd: root,
});

rmSync(outDir, { recursive: true, force: true });
process.exit(result.status ?? 1);
