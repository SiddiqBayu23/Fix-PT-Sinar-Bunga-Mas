import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPLOYEE_IMPORT_HEADERS,
  buildEmployeeImportRows,
  buildImportTemplateExampleRow,
  buildImportTemplateGuideRows,
  generateInitialPassword,
  matchDivision,
  parseImportContractType,
  parseImportDate,
  parseImportNumber,
  parseImportRole,
  parseImportTable,
  parseMarkdownTables,
  summarizeImport,
  summarizeImportGaps,
  buildMissingDataMessage,
  type ImportContext,
} from './employeeImport';

const CONTEXT: ImportContext = {
  existingEmails: ['lama@sbm.local'],
  divisions: ['HRD', 'Security', 'Cleaning Service', 'Operasional', 'Keuangan'],
  today: '2026-12-13',
};

/** Susun tabel seperti Excel: header di baris pertama, data menyusul. */
function table(rows: Array<Record<string, unknown>>): unknown[][] {
  const keys = EMPLOYEE_IMPORT_HEADERS;
  const indexByHeader = new Map(EMPLOYEE_IMPORT_HEADERS.map((header, index) => [header, index]));
  const data = rows.map((row) => {
    const line: unknown[] = new Array(keys.length).fill('');
    for (const [header, value] of Object.entries(row)) {
      const index = indexByHeader.get(header);
      assert.notEqual(index, undefined, `header uji tidak dikenal: ${header}`);
      line[index as number] = value;
    }
    return line;
  });
  return [keys as unknown[], ...data];
}

test('template Excel memuat header wajib dan lembar petunjuk', () => {
  assert.ok(EMPLOYEE_IMPORT_HEADERS.includes('Nama Lengkap'));
  assert.ok(EMPLOYEE_IMPORT_HEADERS.includes('Email'));
  assert.equal(buildImportTemplateExampleRow().length, EMPLOYEE_IMPORT_HEADERS.length);
  const guide = buildImportTemplateGuideRows();
  assert.equal(guide[0][0], 'Kolom');
  assert.ok(guide.some((row) => row[0] === 'Email' && row[1] === 'Ya'));
});

test('parseImportTable memetakan header template dan melaporkan kolom wajib yang hilang', () => {
  const ok = parseImportTable(
    table([
      { 'Nama Lengkap': 'Budi', Email: 'budi@sbm.local', Divisi: 'Operasional', Jabatan: 'Staf' },
      { 'Nama Lengkap': '', Email: '', Divisi: '', Jabatan: '' },
    ])
  );
  assert.deepEqual(ok.missingHeaders, []);
  assert.equal(ok.rows.length, 1, 'baris kosong dilewati');
  assert.equal(ok.rows[0].rowNumber, 2, 'nomor baris mengikuti Excel');

  const missing = parseImportTable([['Nama Lengkap', 'Divisi'], ['Budi', 'Operasional']]);
  assert.deepEqual(missing.missingHeaders, ['Email', 'Jabatan']);
});

test('parseImportTable menerima nama kolom alternatif (alias)', () => {
  const parsed = parseImportTable([
    ['Nama', 'Email Kantor', 'Divisi Kerja', 'Posisi', 'Gaji', 'Cuti'],
    ['Sari', 'sari@sbm.local', 'Keuangan', 'Staf Akuntansi', 'Rp 5.000.000', '12'],
  ]);
  assert.deepEqual(parsed.missingHeaders, []);
  const rows = buildEmployeeImportRows(parsed, CONTEXT);
  assert.equal(rows[0].input.name, 'Sari');
  assert.equal(rows[0].input.position, 'Staf Akuntansi');
  assert.equal(rows[0].input.baseSalary, 5000000);
  assert.equal(rows[0].input.leaveQuota, 12);
});

test('baris valid lengkap dipetakan tanpa kesalahan', () => {
  const parsed = parseImportTable(
    table([
      {
        'Nama Lengkap': '  Budi   Santoso ',
        Email: 'BUDI.SANTOSO@sbm.local',
        Divisi: 'operasional',
        Jabatan: 'Staf Operasional',
        Peran: 'Karyawan',
        'Tanggal Masuk': '01/12/2026',
        'Tipe Kontrak': 'PKWTT',
        'Akhir Kontrak': '',
        'Gaji Pokok': '4.500.000',
        'Kuota Cuti': '12',
        Telepon: '081234567890',
        Alamat: 'Jl. Melati 5',
        Shift: 'PAGI',
        'Email Atasan': 'spv@sbm.local',
      },
    ])
  );
  const [row] = buildEmployeeImportRows(parsed, CONTEXT);
  assert.deepEqual(row.errors, []);
  assert.equal(row.input.name, 'Budi Santoso');
  assert.equal(row.input.email, 'budi.santoso@sbm.local');
  assert.equal(row.input.division, 'Operasional', 'divisi disamakan dengan daftar aplikasi');
  assert.equal(row.input.role, 'employee');
  assert.equal(row.input.joinDate, '2026-12-01', 'DD/MM/YYYY dikonversi ke ISO');
  assert.equal(row.input.contractType, 'PKWTT');
  assert.equal(row.input.contractEnd, '');
  assert.equal(row.input.baseSalary, 4500000);
  assert.equal(row.input.shiftCode, 'PAGI');
  assert.equal(row.input.supervisorEmail, 'spv@sbm.local');
});

test('baris bermasalah ditandai, bukan menggagalkan seluruh berkas', () => {
  const parsed = parseImportTable(
    table([
      { 'Nama Lengkap': 'A', Email: 'bukan-email', Divisi: 'Divisi Aneh', Jabatan: '' },
      { 'Nama Lengkap': 'Siti Aminah', Email: 'lama@sbm.local', Divisi: 'HRD', Jabatan: 'Staf HRD', Peran: 'HRD' },
      { 'Nama Lengkap': 'Rudi', Email: 'rudi@sbm.local', Divisi: 'Security', Jabatan: 'Satpam', Peran: 'HRD' },
      { 'Nama Lengkap': 'Tono', Email: 'tono@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf' },
      { 'Nama Lengkap': 'Tono Ganda', Email: 'TONO@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf' },
    ])
  );
  const rows = buildEmployeeImportRows(parsed, CONTEXT);
  assert.equal(rows[0].errors.length >= 3, true, 'nama/email/divisi/jabatan divalidasi');
  assert.match(rows[1].errors.join(' '), /sudah terdaftar/);
  assert.match(rows[2].errors.join(' '), /Peran HRD hanya boleh untuk divisi HRD/);
  assert.deepEqual(rows[3].errors, []);
  assert.match(rows[4].errors.join(' '), /ganda di dalam berkas/);

  const summary = summarizeImport(rows);
  assert.deepEqual(summary, { total: 5, ready: 1, invalid: 4 });
});

test('tanggal: ISO, DD/MM/YYYY, serial Excel, dan default hari ini', () => {
  assert.equal(parseImportDate('2026-12-01'), '2026-12-01');
  assert.equal(parseImportDate('1/12/2026'), '2026-12-01');
  assert.equal(parseImportDate('01-12-2026'), '2026-12-01');
  assert.equal(parseImportDate(new Date('2026-12-05T00:00:00Z')), '2026-12-05');
  // serial Excel 46000-an sekitar Des 2025/2026
  assert.match(parseImportDate(46388), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(parseImportDate(''), '');
  assert.equal(parseImportDate('bukan tanggal'), '');

  const parsed = parseImportTable(
    table([{ 'Nama Lengkap': 'Tanpa Tanggal', Email: 'x@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf' }])
  );
  const [row] = buildEmployeeImportRows(parsed, CONTEXT);
  assert.equal(row.input.joinDate, CONTEXT.today, 'tanggal masuk kosong memakai hari ini');
  assert.equal(row.input.contractType, 'PKWT');
  assert.equal(row.input.leaveQuota, 12);
});

test('angka: titik ribuan, Rp, koma desimal', () => {
  assert.equal(parseImportNumber('Rp 4.500.000'), 4500000);
  assert.equal(parseImportNumber('4500000'), 4500000);
  assert.equal(parseImportNumber(4500000), 4500000);
  assert.equal(parseImportNumber('1.500,50'), 1500.5);
  assert.equal(parseImportNumber(''), null);
  assert.equal(parseImportNumber('banyak'), null);

  const parsed = parseImportTable(
    table([{ 'Nama Lengkap': 'Gaji Salah', Email: 'g@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf', 'Gaji Pokok': 'banyak' }])
  );
  const [row] = buildEmployeeImportRows(parsed, CONTEXT);
  assert.match(row.errors.join(' '), /Gaji Pokok harus berupa angka/);
});

test('peran, kontrak, dan pencocokan divisi', () => {
  assert.equal(parseImportRole('HRD'), 'hrd');
  assert.equal(parseImportRole('Admin HRD'), 'hrd');
  assert.equal(parseImportRole('Supervisor'), 'supervisor');
  assert.equal(parseImportRole('atasan'), 'supervisor');
  assert.equal(parseImportRole('Karyawan'), 'employee');
  assert.equal(parseImportRole(''), 'employee');

  assert.equal(parseImportContractType('pkwtt'), 'PKWTT');
  assert.equal(parseImportContractType('PKO'), 'PKO');
  assert.equal(parseImportContractType(''), 'PKWT');

  assert.equal(matchDivision('cleaning service', CONTEXT.divisions), 'Cleaning Service');
  assert.equal(matchDivision('HRD', CONTEXT.divisions), 'HRD');
  assert.equal(matchDivision('Marketing', CONTEXT.divisions), null);
  assert.equal(matchDivision('', CONTEXT.divisions), null);
});

test('kata sandi awal: dibuat otomatis bila kosong, ditolak bila terlalu pendek', () => {
  const generated = generateInitialPassword(() => 0.42, 12);
  assert.ok(generated.length >= 8);
  assert.match(generated, /^S/);
  assert.match(generated, /\d$/);

  const parsed = parseImportTable(
    table([
      { 'Nama Lengkap': 'Tanpa Sandi', Email: 'a@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf' },
      { 'Nama Lengkap': 'Sandi Pendek', Email: 'b@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf', 'Kata Sandi Awal': '123' },
      { 'Nama Lengkap': 'Sandi Valid', Email: 'c@sbm.local', Divisi: 'Keuangan', Jabatan: 'Staf', 'Kata Sandi Awal': 'Rahasia12345' },
    ])
  );
  const rows = buildEmployeeImportRows(parsed, CONTEXT);
  assert.equal(rows[0].passwordGenerated, true);
  assert.ok(rows[0].input.initialPassword.length >= 8, 'sandi otomatis minimal 8 karakter');
  assert.deepEqual(rows[0].errors, []);

  assert.match(rows[1].errors.join(' '), /Kata Sandi Awal minimal 8 karakter/);

  assert.equal(rows[2].passwordGenerated, false);
  assert.equal(rows[2].input.initialPassword, 'Rahasia12345');
  assert.deepEqual(rows[2].errors, []);
});

test('summarizeImportGaps: kolom wajib hilang → dilaporkan sebagai kekurangan', () => {
  const parsed = parseImportTable([
    ['Nama Lengkap', 'Jabatan'],
    ['Budi Santoso', 'Staf Operasional'],
  ]);
  assert.deepEqual(parsed.missingHeaders, ['Email', 'Divisi']);

  const report = summarizeImportGaps([], parsed.missingHeaders);
  assert.equal(report.complete, false);
  assert.deepEqual(report.missingColumns, ['Email', 'Divisi']);
  assert.match(report.headline, /Kolom wajib belum ada: Email, Divisi/);
  assert.deepEqual(report.fieldGaps, []);

  const message = buildMissingDataMessage(report);
  assert.match(message, /^Data untuk membuat user kurang lengkap\./);
  assert.match(message, /Kolom wajib yang belum ada: Email, Divisi/);
  assert.match(message, /kirim ulang Excel/i);
});

test('summarizeImportGaps: nilai wajib kosong/tidak valid dikelompokkan per kolom', () => {
  const parsed = parseImportTable([
    EMPLOYEE_IMPORT_HEADERS,
    ['Budi Santoso', '', 'Operasional', 'Staf Operasional'],
    ['Ani Wijaya', 'bukan-email', 'Divisi Antah', ''],
    ['', 'ani@sbm.local', 'Security', 'Supervisor Security'],
  ]);
  const rows = buildEmployeeImportRows(parsed, CONTEXT);
  const report = summarizeImportGaps(rows, parsed.missingHeaders);

  assert.equal(report.complete, false);
  assert.equal(report.totalRows, 3);
  assert.equal(report.invalidRows, 3);
  assert.deepEqual(report.missingColumns, []);
  // kolom wajib diurutkan lebih dulu
  const labels = report.fieldGaps.map((gap) => gap.label);
  assert.ok(labels.includes('Email'));
  assert.ok(labels.includes('Divisi'));
  assert.ok(labels.includes('Jabatan'));
  assert.ok(labels.includes('Nama Lengkap'));

  const emailGap = report.fieldGaps.find((gap) => gap.label === 'Email');
  assert.equal(emailGap?.count, 2, 'baris 2 (kosong) + baris 3 (format salah)');
  assert.deepEqual(emailGap?.rows, [2, 3]);
  assert.equal(emailGap?.required, true);

  const message = buildMissingDataMessage(report);
  assert.match(message, /Data untuk membuat user kurang lengkap/);
  assert.match(message, /Email:/);
  assert.match(message, /Divisi/);
});

test('summarizeImportGaps: berkas lengkap → tidak ada keluhan', () => {
  const parsed = parseImportTable([
    EMPLOYEE_IMPORT_HEADERS,
    ['Budi Santoso', 'budi.baru@sbm.local', 'Operasional', 'Staf Operasional'],
  ]);
  const rows = buildEmployeeImportRows(parsed, CONTEXT);
  const report = summarizeImportGaps(rows, parsed.missingHeaders);
  assert.equal(report.complete, true);
  assert.deepEqual(report.fieldGaps, []);
  assert.equal(report.headline, '');
  assert.equal(buildMissingDataMessage(report), 'Data karyawan sudah lengkap.');
});


test('parseMarkdownTables memecah tabel GFM dan melewati baris pemisah', () => {
  const tables = parseMarkdownTables(
    'pengantar' + String.fromCharCode(10) + String.fromCharCode(10) +
      '| A | B |' + String.fromCharCode(10) +
      '| --- | ---: |' + String.fromCharCode(10) +
      '| 1 | 2 |' + String.fromCharCode(10) +
      'penutup'
  );
  assert.equal(tables.length, 1);
  assert.deepEqual(tables[0], [['A', 'B'], ['1', '2']]);
});

test('parseMarkdownTables mengembalikan pipa yang di-escape sebagai teks sel', () => {
  const tables = parseMarkdownTables('| Catatan | Nilai |' + String.fromCharCode(10) + '| a \\| b | 1 |');
  assert.deepEqual(tables[0][1], ['a | b', '1']);
});

test('parseImportTable mendahulukan header persis template ketimbang alias', () => {
  const parsed = parseImportTable([
    ['POSISI', 'Jabatan', 'Nama Lengkap', 'Email', 'Divisi'],
    ['DSE SEMARANG', 'Staf', 'Sherin Indi', 'sherin@gmail.com', 'Security'],
  ]);
  assert.deepEqual(parsed.missingHeaders, []);
  assert.equal(parsed.rows[0].values.position, 'Staf');
  assert.equal(parsed.rows[0].values.division, 'Security');
  assert.equal(parsed.rows[0].values.name, 'Sherin Indi');
});
