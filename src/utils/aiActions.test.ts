import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActionRows,
  extractActionBlocks,
  hasCreateEmployeeIntent,
  normalizeDraftKeys,
  parseQuickEmployeeLines,
  summarizeActionRows,
} from './aiActions';
import type { ImportContext } from './employeeImport';

const CONTEXT: ImportContext = {
  existingEmails: ['lama@sbm.local'],
  divisions: ['HRD', 'Security', 'Cleaning Service', 'Operasional', 'Keuangan'],
  today: '2026-12-13',
};

test('normalizeDraftKeys menerima kunci Indonesia/Inggris dan camelCase', () => {
  const values = normalizeDraftKeys({
    Nama: 'Budi',
    'Email Kantor': 'budi@sbm.local',
    divisi: 'Operasional',
    Jabatan: 'Staf',
    gaji: '4.500.000',
    'Kata Sandi': 'rahasia123',
  });
  assert.equal(values.name, 'Budi');
  assert.equal(values.email, 'budi@sbm.local');
  assert.equal(values.division, 'Operasional');
  assert.equal(values.position, 'Staf');
  assert.equal(values.baseSalary, '4.500.000');
  assert.equal(values.initialPassword, 'rahasia123');
  assert.deepEqual(normalizeDraftKeys(null), {});
  assert.deepEqual(normalizeDraftKeys({ aneh: 'x' }), {});
});

test('extractActionBlocks mengambil blok JSON aksi dan membersihkan teksnya', () => {
  const reply = [
    'Berikut data yang saya tangkap:',
    '',
    '```json',
    JSON.stringify({
      action: 'create_employees',
      employees: [
        { name: 'Budi Santoso', email: 'budi@sbm.local', division: 'Operasional', position: 'Staf Operasional' },
        { nama: 'Siti Aminah', email: 'siti@sbm.local', divisi: 'Keuangan', jabatan: 'Staf Akuntansi' },
      ],
    }),
    '```',
    '',
    'Tekan tombol konfirmasi untuk membuat akunnya.',
  ].join('\n');

  const parsed = extractActionBlocks(reply);
  assert.equal(parsed.drafts.length, 2);
  assert.equal(parsed.drafts[0].name, 'Budi Santoso');
  assert.equal(parsed.drafts[1].division, 'Keuangan');
  assert.doesNotMatch(parsed.text, /create_employees/);
  assert.match(parsed.text, /Tekan tombol konfirmasi/);
});

test('extractActionBlocks tidak menyentuh JSON biasa atau JSON rusak', () => {
  const plain = 'Contoh payload: ```json\n{"foo":"bar"}\n``` selesai.';
  const parsedPlain = extractActionBlocks(plain);
  assert.equal(parsedPlain.drafts.length, 0);
  assert.equal(parsedPlain.text, plain);

  const broken = 'Segini saja: ```json\n{ rusak\n```';
  const parsedBroken = extractActionBlocks(broken);
  assert.equal(parsedBroken.drafts.length, 0);
  assert.equal(parsedBroken.text, broken);

  const noActionField = '```json\n{"employees":[{"name":"X","email":"x@y.z"}]}\n```';
  assert.equal(extractActionBlocks(noActionField).drafts.length, 0);
});

test('parseQuickEmployeeLines membaca format cepat banyak baris', () => {
  const drafts = parseQuickEmployeeLines(
    [
      'Tambah karyawan:',
      'Budi Santoso | budi@sbm.local | Operasional | Staf Operasional',
      '- Siti Aminah; siti@sbm.local; Keuangan; Staf Akuntansi; 5.500.000',
      '1. Rudi | rudi@sbm.local | Security | Satpam',
      'baris tanpa email diabaikan',
    ].join('\n')
  );
  assert.equal(drafts.length, 3);
  assert.deepEqual(drafts[0], {
    name: 'Budi Santoso',
    email: 'budi@sbm.local',
    division: 'Operasional',
    position: 'Staf Operasional',
  });
  assert.equal(drafts[1].position, 'Staf Akuntansi');
  assert.equal(drafts[1].baseSalary, '5.500.000');
  assert.equal(drafts[2].name, 'Rudi');
});

test('parseQuickEmployeeLines: boleh hanya nama + email (sisanya kosong)', () => {
  const drafts = parseQuickEmployeeLines('Budi | budi@sbm.local');
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0].email, 'budi@sbm.local');
  assert.equal(drafts[0].division, '');
  assert.equal(drafts[0].position, '');
});

test('hasCreateEmployeeIntent membedakan permintaan tambah vs pertanyaan biasa', () => {
  assert.equal(hasCreateEmployeeIntent('tolong tambahkan karyawan baru'), true);
  assert.equal(hasCreateEmployeeIntent('bisa input user lewat AI?'), true);
  assert.equal(hasCreateEmployeeIntent('daftarkan akun untuk Budi'), true);
  assert.equal(hasCreateEmployeeIntent('berapa jumlah karyawan aktif?'), false);
  assert.equal(hasCreateEmployeeIntent('jelaskan alur persetujuan cuti'), false);
  assert.equal(hasCreateEmployeeIntent(''), false);
});

test('buildActionRows memvalidasi draft seperti Impor Excel', () => {
  const rows = buildActionRows(
    [
      { name: 'Budi Santoso', email: 'budi@sbm.local', division: 'Operasional', position: 'Staf' },
      { name: 'Siti', email: 'lama@sbm.local', division: 'Keuangan', position: 'Staf' },
      { name: 'Rudi', email: 'rudi@sbm.local', position: 'Satpam' },
    ],
    CONTEXT
  );
  assert.deepEqual(rows[0].errors, []);
  assert.equal(rows[0].input.joinDate, '2026-12-13', 'tanggal masuk default hari ini');
  assert.ok(rows[0].input.initialPassword.length >= 8);
  assert.equal(rows[0].passwordGenerated, true);

  assert.match(rows[1].errors.join(' '), /sudah terdaftar/);
  assert.match(rows[2].errors.join(' '), /Divisi wajib diisi/);

  const summary = summarizeActionRows(rows);
  assert.deepEqual(summary, { total: 3, ready: 1, invalid: 2 });
});
