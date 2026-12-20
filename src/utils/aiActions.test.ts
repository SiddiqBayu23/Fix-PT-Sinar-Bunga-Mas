import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActionRows,
  buildEmployeeValidationTable,
  extractActionBlocks,
  extractAdminActionBlocks,
  hasCreateEmployeeIntent,
  isBareCreateEmployeeRequest,
  normalizeDraftKeys,
  parseEmployeeDraftsFromDocuments,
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

test('hasCreateEmployeeIntent & isBareCreateEmployeeRequest membedakan kalimat kosong vs kalimat berdetail', () => {
  assert.equal(hasCreateEmployeeIntent('tolong tambahkan karyawan baru'), true);
  assert.equal(hasCreateEmployeeIntent('bisa input user lewat AI?'), true);
  assert.equal(hasCreateEmployeeIntent('daftarkan akun untuk Budi'), true);
  assert.equal(hasCreateEmployeeIntent('berapa jumlah karyawan aktif?'), false);
  assert.equal(hasCreateEmployeeIntent('jelaskan alur persetujuan cuti'), false);
  assert.equal(hasCreateEmployeeIntent(''), false);

  assert.equal(isBareCreateEmployeeRequest('buatkan user baru'), true);
  assert.equal(isBareCreateEmployeeRequest('tolong tambahkan karyawan baru'), true);
  assert.equal(
    isBareCreateEmployeeRequest('tolong buatkan akun karyawan atas nama Budi divisi Security jabatan Satpam'),
    false
  );
  assert.equal(
    isBareCreateEmployeeRequest('daftarkan Budi Santoso budi@sbm.local Operasional'),
    false
  );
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


test('parseEmployeeDraftsFromDocuments membaca tabel Markdown hasil konversi Excel', () => {
  const markdown = [
    '> Spreadsheet: **Data Karyawan.xlsx** · 2 sheet · 109 KB',
    '',
    '## Sheet: Data Karyawan',
    '',
    '| Nama Lengkap | Email | Divisi | Jabatan | Telepon |',
    '| --- | --- | --- | --- | --- |',
    '| Sherin Indi | sherin@gmail.com | Security | Staf | 08988359103 |',
    '| Ade Fahri | ade@gmail.com | Security | Staf | 087783811066 |',
    '',
    '## Sheet: BPJS',
    '',
    '| Nama | Posisi | Tanggal Join |',
    '| --- | --- | --- |',
    '| Tanpa Email | Staf | 2026-11-27 |',
  ].join('\n');

  const result = parseEmployeeDraftsFromDocuments([
    { name: 'Data Karyawan.xlsx', markdown },
  ]);

  assert.ok(result);
  assert.equal(result.documentName, 'Data Karyawan.xlsx');
  assert.deepEqual(result.missingHeaders, []);
  assert.equal(result.drafts.length, 2);
  assert.equal(result.drafts[0].name, 'Sherin Indi');
  assert.equal(result.drafts[0].email, 'sherin@gmail.com');
  assert.equal(result.drafts[0].division, 'Security');
  assert.equal(result.drafts[0].position, 'Staf');

  // Baris hasil lampiran harus lolos validator Impor Excel yang sama.
  const rows = buildActionRows(result.drafts, CONTEXT);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0].errors, []);
});

test('parseEmployeeDraftsFromDocuments menyebut kolom wajib yang hilang', () => {
  const markdown = [
    '## Sheet: Responses',
    '',
    '| Nama | Posisi |',
    '| --- | --- |',
    '| Sherin Indi | Staf |',
  ].join('\n');

  const result = parseEmployeeDraftsFromDocuments([{ name: 'form.xlsx', markdown }]);
  assert.ok(result);
  assert.equal(result.drafts.length, 1);
  assert.ok(result.missingHeaders.includes('Email'));
  assert.ok(result.missingHeaders.includes('Divisi'));
});

test('parseEmployeeDraftsFromDocuments mengabaikan dokumen tanpa tabel', () => {
  const result = parseEmployeeDraftsFromDocuments([
    { name: 'nota.txt', markdown: 'Tidak ada tabel di sini.' },
  ]);
  assert.equal(result, null);
});

test('buildEmployeeValidationTable merangkum baris siap vs perlu diperbaiki', () => {
  const rows = buildActionRows(
    [
      { name: 'Budi Santoso', email: 'budi@sbm.local', division: 'Operasional', position: 'Staf' },
      { name: 'Siti', email: 'siti@sbm.local', division: 'Divisi Tidak Ada', position: 'Staf' },
    ],
    CONTEXT
  );
  const table = buildEmployeeValidationTable(rows);
  assert.deepEqual(table.headers.slice(0, 3), ['Nama', 'Email', 'Divisi']);
  assert.equal(table.rows[0]?.[0], 'Budi Santoso');
  assert.equal(table.rows[0]?.[6], 'Siap');
  assert.equal(table.rows[1]?.[6], 'Perlu diperbaiki');
  assert.match(table.rows[1]?.[7] ?? '', /Divisi/);
});

test('extractAdminActionBlocks membaca create_division & division_shift', () => {
  const reply = [
    'Siap, saya ajukan.',
    '```json',
    '{"action":"create_division","name":"Marketing"}',
    '```',
    '```json',
    '{"action":"division_shift","division":"Security","name":"Shift Malam","startTime":"22:00","endTime":"06:00","toleranceMinutes":5}',
    '```',
  ].join('\n');

  const parsed = extractAdminActionBlocks(reply);
  assert.equal(parsed.actions.length, 2);
  assert.deepEqual(parsed.actions[0], { kind: 'create_division', name: 'Marketing' });
  assert.deepEqual(parsed.actions[1], {
    kind: 'division_shift',
    division: 'Security',
    name: 'Shift Malam',
    startTime: '22:00',
    endTime: '06:00',
    toleranceMinutes: 5,
  });
  assert.equal(parsed.text, 'Siap, saya ajukan.');

  const broken = '```json\n{"action":"division_shift","division":"Security","startTime":"22.00","endTime":"06:00"}\n```';
  assert.equal(extractAdminActionBlocks(broken).actions.length, 0);
});
