import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmployeeTable,
  buildTableFromPastedRows,
  detectEmployeeExportIntent,
  detectExportFormat,
  exportFileName,
  looksLikePastedRows,
  normalizeCustomTable,
  tableToCsv,
  tableToMarkdown,
  wantsFileExport,
  type ExportEmployee,
} from './aiExport';
import { extractExportBlocks } from './aiActions';

const employees: ExportEmployee[] = [
  {
    uid: 'u1',
    nik: '3201010101010001',
    name: 'Budi Santoso',
    email: 'budi@sbm.local',
    division: 'Operasional',
    position: 'Staf Operasional',
    role: 'employee',
    active: true,
    joinDate: '2026-01-05',
    shiftCode: 'PAGI',
  },
  {
    uid: 'u2',
    nik: '3201010101010002',
    name: 'Ani Wijaya',
    email: 'ani@sbm.local',
    division: 'Security',
    position: 'Supervisor Security',
    role: 'supervisor',
    active: true,
    attendanceExempt: false,
    joinDate: '2025-08-01',
    shiftCode: 'MALAM',
  },
  {
    uid: 'u3',
    nik: '3201010101010003',
    name: 'Citra Lama',
    email: 'citra@sbm.local',
    division: 'Security',
    position: 'Staf Security',
    role: 'employee',
    active: false,
    joinDate: '2024-02-01',
    shiftCode: 'PAGI',
  },
  {
    uid: 'u4',
    nik: '3201010101010004',
    name: 'Dewi HRD',
    email: 'dewi@sbm.local',
    division: 'HRD',
    position: 'Admin HRD',
    role: 'hrd',
    active: true,
    attendanceExempt: true,
    joinDate: '2023-03-01',
    shiftCode: 'PAGI',
  },
];

test('buildEmployeeTable: kolom aman, urut nama, hanya aktif secara bawaan', () => {
  const table = buildEmployeeTable(employees);
  assert.deepEqual(table.headers, [
    'Nama Lengkap',
    'Email',
    'Divisi',
    'Jabatan',
    'Peran',
    'Status',
    'Tanggal Masuk',
    'Shift',
  ]);
  assert.equal(table.rows.length, 3, 'karyawan nonaktif tidak ikut secara bawaan');
  assert.equal(table.totalEmployees, 4);
  assert.deepEqual(
    table.rows.map((row) => row[0]),
    ['Ani Wijaya', 'Budi Santoso', 'Dewi HRD']
  );
  const dewi = table.rows.find((row) => row[0] === 'Dewi HRD');
  assert.equal(dewi?.[4], 'HRD/Admin');
  assert.equal(dewi?.[5], 'Bebas Absen');
  // NIK tidak ikut terekspor
  assert.ok(table.rows.every((row) => !row.some((cell) => cell === '3201010101010001')));
});

test('buildEmployeeTable: filter divisi dan nonaktif', () => {
  const security = buildEmployeeTable(employees, { division: 'security' });
  assert.deepEqual(security.rows.map((row) => row[0]), ['Ani Wijaya']);
  const all = buildEmployeeTable(employees, { onlyActive: false });
  assert.equal(all.rows.length, 4);
  assert.ok(all.rows.some((row) => row[5] === 'Nonaktif'));
  const kosong = buildEmployeeTable(employees, { division: 'Keuangan' });
  assert.equal(kosong.rows.length, 0);
});

test('tableToCsv memakai BOM + pemisah titik koma dan meng-escape tanda kutip', () => {
  const csv = tableToCsv(['Nama', 'Catatan'], [['Budi', 'a;b'], ['Ani "AJ"', 'baris\nbaru']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv.slice(1), /^Nama;Catatan/);
  assert.match(csv, /Budi;"a;b"/);
  assert.match(csv, /"Ani ""AJ""";baris baru/);
  assert.equal(csv.split('\r\n').filter(Boolean).length, 3);
});

test('tableToMarkdown menghasilkan tabel GFM', () => {
  const md = tableToMarkdown(['Nama', 'Divisi'], [['Budi', 'Operasional']]);
  assert.match(md, /^\| Nama \| Divisi \|$/m);
  assert.match(md, /^\| --- \| --- \|$/m);
  assert.match(md, /\| Budi \| Operasional \|/);
});

test('exportFileName aman dan bertanggal', () => {
  assert.equal(
    exportFileName('Data Karyawan (Semua Divisi)', 'xlsx', '2026-12-13'),
    'data-karyawan-semua-divisi-2026-12-13.xlsx'
  );
  assert.equal(exportFileName('', 'csv', '2026-12-13'), 'data-karyawan-2026-12-13.csv');
});

test('detectEmployeeExportIntent: permintaan berkas karyawan', () => {
  const divisions = ['HRD', 'Security', 'Cleaning Service', 'Operasional', 'Keuangan'];
  const semua = detectEmployeeExportIntent('buatkan file excel semua karyawan', divisions);
  assert.equal(semua?.kind, 'employees');
  assert.equal(semua?.onlyActive, false, '"semua" termasuk nonaktif');
  assert.equal(semua?.format, 'xlsx');

  const security = detectEmployeeExportIntent('ekspor karyawan divisi Security ke csv', divisions);
  assert.equal(security?.division, 'Security');
  assert.equal(security?.onlyActive, true);
  assert.equal(security?.format, 'csv');

  const aktif = detectEmployeeExportIntent('download data karyawan aktif ke markdown', divisions);
  assert.equal(aktif?.onlyActive, true);
  assert.equal(aktif?.format, 'md');

  // bukan permintaan ekspor
  assert.equal(detectEmployeeExportIntent('berapa jumlah karyawan aktif?', divisions), null);
  assert.equal(detectEmployeeExportIntent('impor excel karyawan baru', divisions), null);
  assert.equal(detectEmployeeExportIntent('jelaskan alur cuti', divisions), null);
});

test('normalizeCustomTable menolak tabel kosong dan merapikan sel', () => {
  assert.equal(normalizeCustomTable({ columns: [], rows: [] }), null);
  assert.equal(normalizeCustomTable({ columns: ['Nama'], rows: [[]] }), null);
  const table = normalizeCustomTable({
    title: '  Rekap Baru  ',
    columns: ['Nama', 'Email'],
    rows: [['  Budi  ', 'budi@sbm.local'], ['Ani']],
  });
  assert.equal(table?.title, 'Rekap Baru');
  assert.deepEqual(table?.rows, [
    ['Budi', 'budi@sbm.local'],
    ['Ani', ''],
  ]);
});

test('extractExportBlocks membaca export_employees & export_table, membuang bloknya', () => {
  const reply = [
    'Siap, saya siapkan berkasnya.',
    '```json',
    '{"action":"export_employees","division":"Security","onlyActive":true,"format":"xlsx"}',
    '```',
  ].join('\n');
  const parsed = extractExportBlocks(reply);
  assert.equal(parsed.exports.length, 1);
  assert.deepEqual(parsed.exports[0], {
    kind: 'employees',
    division: 'Security',
    onlyActive: true,
    format: 'xlsx',
  });
  assert.equal(parsed.text, 'Siap, saya siapkan berkasnya.');
  assert.ok(!parsed.text.includes('export_employees'));

  const tableReply = [
    'Ini tabelnya.',
    '```json',
    '{"action":"export_table","title":"Rekap","columns":["Nama"],"rows":[["Budi"]]}',
    '```',
  ].join('\n');
  const tableParsed = extractExportBlocks(tableReply);
  assert.equal(tableParsed.exports[0]?.kind, 'table');
  assert.equal(tableParsed.text, 'Ini tabelnya.');

  // blok aksi lain tidak disentuh fungsi ini
  const createReply = '```json\n{"action":"create_employees","employees":[]}\n```';
  const other = extractExportBlocks(createReply);
  assert.equal(other.exports.length, 0);
  assert.equal(other.text, createReply);
});

test('data tempelan pengguna diekspor apa adanya, bukan dari database', () => {
  const pasted =
    'Ini data karyawan baru: Budi Santoso | budi@sbm.local | Operasional | Staf Operasional, dan Ani Wijaya | ani@sbm.local | Security | Supervisor. Tolong jadikan file excel.';
  const divisions = ['HRD', 'Security', 'Operasional', 'Keuangan'];

  // karena ada baris tempelan, permintaan ke database dibatalkan
  assert.equal(detectEmployeeExportIntent(pasted, divisions), null);
  assert.equal(looksLikePastedRows(pasted), true);
  assert.equal(wantsFileExport(pasted), true);
  assert.equal(detectExportFormat(pasted), 'xlsx');

  const table = buildTableFromPastedRows(
    'Budi Santoso | budi@sbm.local | Operasional | Staf Operasional\nAni Wijaya | ani@sbm.local | Security | Supervisor'
  );
  assert.deepEqual(table?.headers, ['Nama', 'Email', 'Divisi', 'Jabatan']);
  assert.equal(table?.rows.length, 2);
  assert.deepEqual(table?.rows[0], [
    'Budi Santoso',
    'budi@sbm.local',
    'Operasional',
    'Staf Operasional',
  ]);

  // baris header dari pengguna dipakai sebagai judul kolom
  const withHeader = buildTableFromPastedRows(
    'Nama | Email | Divisi\nBudi | budi@sbm.local | Operasional'
  );
  assert.deepEqual(withHeader?.headers, ['Nama', 'Email', 'Divisi']);
  assert.equal(withHeader?.rows.length, 1);

  // bukan tempelan → null
  assert.equal(buildTableFromPastedRows('buatkan file excel semua karyawan'), null);
  assert.equal(looksLikePastedRows('buatkan file excel semua karyawan'), false);

  // pesan bebas (bukan tabel rapi) diserahkan ke model, bukan dipotong jadi kolom aneh
  assert.equal(
    buildTableFromPastedRows(
      'Ini data karyawan baru: Budi Santoso | budi@sbm.local | Operasional | Staf Operasional, dan Ani Wijaya | ani@sbm.local | Security | Supervisor Security. Tolong jadikan file excel dari data ini.'
    ),
    null
  );
});
