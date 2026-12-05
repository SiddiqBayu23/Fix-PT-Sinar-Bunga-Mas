/**
 * Menjalankan test utilitas (`src/utils/*.test.ts`) dengan Node test runner bawaan.
 *
 * Test memakai `node:test` dan import relatif tanpa ekstensi, jadi lebih dulu
 * dibundel dengan esbuild (devDependency yang sudah ada) ke `tmp/unit-tests`.
 * Dipanggil lewat `npm test`.
 */
import { build } from 'esbuild';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const root = process.cwd();
const utilsDir = path.join(root, 'src', 'utils');
const outDir = path.join(root, 'tmp', 'unit-tests');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const testFiles = readdirSync(utilsDir).filter((file) => file.endsWith('.test.ts'));
if (testFiles.length === 0) {
  console.error('Tidak ada file test di src/utils.');
  process.exit(1);
}

const bundles = [];
for (const file of testFiles) {
  const outfile = path.join(outDir, file.replace(/\.ts$/, '.mjs'));
  await build({
    entryPoints: [path.join(utilsDir, file)],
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
