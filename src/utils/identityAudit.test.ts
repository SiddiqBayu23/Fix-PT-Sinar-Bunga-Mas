import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IDENTITY_ISSUE_LABELS,
  auditEmployeeIdentity,
  buildIdentityAuditNarrative,
  buildIdentityAuditTable,
  detectIdentityAuditIntent,
  maskIdentityNumber,
  normalizeDigits,
  parseKkNumber,
  parseNik,
  summarizeIdentityAudit,
  tokenSimilarity,
  type IdentitySubject,
} from './identityAudit';

const BUDI: IdentitySubject = {
  uid: 'u1',
  name: 'Budi Santoso',
  division: 'Operasional',
  active: true,
  ktpNumber: '3175011505900001',
  kkNumber: '3175010101010002',
  fullNameKtp: 'BUDI SANTOSO',
  birthDate: '1990-05-15',
  birthPlace: 'Jakarta Selatan',
  gender: 'L',
  ktpAddress: 'Jl. Melati No. 5, Jakarta Selatan',
  address: 'Jl. Melati No. 5, Jakarta Selatan',
  motherName: 'Siti Aminah',
};

test('parseNik: struktur 16 digit, tanggal lahir, dan jenis kelamin', () => {
  const nik = parseNik('3175011505900001');
  assert.equal(nik.digits, '3175011505900001');
  assert.equal(nik.valid, true);
  assert.equal(nik.birthDate, '1990-05-15');
  assert.equal(nik.gender, 'L');
  assert.equal(nik.regionCode, '317501');
  assert.deepEqual(nik.problems, []);

  // perempuan: tanggal +40 (15 + 40 = 55)
  const female = parseNik('3175015505900002');
  assert.equal(female.birthDate, '1990-05-15');
  assert.equal(female.gender, 'P');

  // tahun 2000-an
  assert.equal(parseNik('3175010101200003').birthDate, '2020-01-01');

  // kosong / pendek / bulan salah / nomor urut 0000 / kode provinsi aneh
  assert.match(parseNik('').problems[0].message, /kosong/i);
  assert.equal(parseNik('3175').problems[0].code, 'nik_length');
  assert.equal(parseNik('3175011500900001').problems[0].code, 'nik_birth');
  assert.ok(parseNik('3175011505900000').problems.some((p) => p.code === 'nik_sequence'));
  assert.ok(parseNik('9975011505900001').problems.some((p) => p.code === 'nik_region'));
  // tanggal tidak ada di kalender: 31 Februari (31-02-90)
  assert.ok(parseNik('3175013102900001').problems.some((p) => p.code === 'nik_birth'));
});

test('parseKkNumber: 16 digit dan kode provinsi', () => {
  assert.equal(parseKkNumber('3175010101010002').valid, true);
  assert.equal(parseKkNumber('').problems[0].code, 'kk_missing');
  assert.equal(parseKkNumber('1234').problems[0].code, 'kk_length');
  assert.ok(parseKkNumber('9975010101010002').problems.length > 0);
});

test('normalizeDigits & tokenSimilarity', () => {
  assert.equal(normalizeDigits('3175-0115.0590 0001'), '3175011505900001');
  assert.equal(tokenSimilarity('BUDI SANTOSO', 'Budi Santoso'), 1);
  assert.equal(tokenSimilarity('Budi Santoso', 'Budi Santosa'), 0.5, 'beda ejaan tetap dihitung beda');
  assert.equal(tokenSimilarity('Budi', 'Ani Wijaya'), 0);
  assert.equal(tokenSimilarity('', 'Budi'), 0);
});

test('auditEmployeeIdentity: profil lengkap tanpa temuan', () => {
  const findings = auditEmployeeIdentity(BUDI, { ktp: 'Valid', kk: 'Valid' });
  assert.deepEqual(findings, []);
});

test('auditEmployeeIdentity: menangkap NIK/KK kosong, nama beda, tanggal beda, dokumen menunggu', () => {
  const findings = auditEmployeeIdentity(
    {
      ...BUDI,
      ktpNumber: '3175011505900099',
      kkNumber: '999',
      fullNameKtp: 'BUDI SANTOSA WIJAYA',
      birthDate: '1991-06-20',
      motherName: '',
      ktpAddress: '',
    },
    { ktp: 'Menunggu', kk: 'Ditolak', notes: 'foto buram' }
  );
  const codes = findings.map((finding) => finding.code);
  assert.ok(codes.includes('nik_birth_mismatch'));
  assert.ok(codes.includes('kk_length'));
  assert.ok(codes.includes('nik_birth_mismatch'));
  assert.ok(codes.includes('mother_missing'));
  assert.ok(codes.includes('address_missing'));
  assert.ok(codes.includes('ktp_doc_pending'));
  assert.ok(codes.includes('kk_doc_rejected'));
  // galat diurutkan lebih dulu
  assert.equal(findings[0].severity, 'error');
  assert.match(findings.find((f) => f.code === 'kk_doc_rejected')!.message, /foto buram/);
});

test('auditEmployeeIdentity: NIK kosong dilaporkan sebagai galat', () => {
  const findings = auditEmployeeIdentity({ ...BUDI, ktpNumber: '' }, { ktp: 'Valid', kk: 'Valid' });
  assert.ok(findings.some((finding) => finding.code === 'nik_missing'));
});

test('auditEmployeeIdentity: jenis kelamin NIK vs profil', () => {
  const findings = auditEmployeeIdentity({ ...BUDI, gender: 'P' }, { ktp: 'Valid', kk: 'Valid' });
  assert.ok(findings.some((finding) => finding.code === 'nik_gender_mismatch'));
});

test('summarizeIdentityAudit: hitungan, skor, dan pengurutan', () => {
  const subjects: IdentitySubject[] = [
    BUDI,
    { ...BUDI, uid: 'u2', name: 'Ani Wijaya', ktpNumber: '', kkNumber: '' },
    { ...BUDI, uid: 'u3', name: 'Citra Nonaktif', active: false },
  ];
  const summary = summarizeIdentityAudit(subjects, {
    u1: { ktp: 'Valid', kk: 'Valid' },
    u2: { ktp: 'Valid', kk: 'Valid' },
    u3: { ktp: 'Valid', kk: 'Valid' },
  });
  assert.equal(summary.total, 2, 'nonaktif tidak ikut secara bawaan');
  assert.equal(summary.clean, 1);
  assert.equal(summary.withFindings, 1);
  assert.ok(summary.errors >= 2);
  assert.equal(summary.results[0].name, 'Ani Wijaya', 'skor terendah tampil lebih dulu');
  assert.ok(summary.byCode.some((item) => item.code === 'nik_missing'));
  assert.ok(summary.byCode[0].count >= 1);

  const all = summarizeIdentityAudit(subjects, {}, { includeInactive: true });
  assert.equal(all.total, 3);
});

test('tabel & narasi audit siap tampil, nomor identitas disamarkan', () => {
  const summary = summarizeIdentityAudit([BUDI], { u1: { ktp: 'Valid', kk: 'Valid' } });
  const table = buildIdentityAuditTable(summary);
  assert.deepEqual(table.headers, [
    'Nama',
    'Divisi',
    'NIK',
    'No. KK',
    'Skor',
    'Galat',
    'Peringatan',
    'Temuan',
  ]);
  assert.equal(table.rows.length, 1);
  assert.equal(table.rows[0][2], '3175••••••••0001');
  assert.equal(table.rows[0][7], 'Lengkap');

  assert.equal(maskIdentityNumber('3175011505900001'), '3175••••••••0001');
  assert.equal(maskIdentityNumber(''), '—');

  const narrative = buildIdentityAuditNarrative(summary);
  assert.match(narrative, /Audit identitas 1 karyawan aktif/);
  assert.match(narrative, /1 lengkap/);
  assert.ok(!narrative.includes('3175011505900001'), 'NIK utuh tidak boleh muncul di narasi');

  const single = buildIdentityAuditNarrative(summary, { employeeName: 'Budi Santoso' });
  assert.match(single, /Audit identitas untuk \*\*Budi Santoso\*\*/);
});

test('detectIdentityAuditIntent: memicu audit umum atau per karyawan', () => {
  const names = [
    { uid: 'u1', name: 'Budi Santoso' },
    { uid: 'u2', name: 'Ani Wijaya' },
  ];
  assert.deepEqual(detectIdentityAuditIntent('tolong cek KTP semua karyawan', names), {});
  assert.equal(detectIdentityAuditIntent('validasi KK karyawan', names)?.employeeUid, undefined);
  assert.equal(detectIdentityAuditIntent('cek ktp Budi Santoso', names)?.employeeUid, 'u1');
  assert.equal(detectIdentityAuditIntent('periksa NIK Ani Wijaya', names)?.employeeUid, 'u2');
  // bukan audit identitas
  assert.equal(detectIdentityAuditIntent('berapa karyawan aktif?', names), null);
  assert.equal(detectIdentityAuditIntent('cek absensi hari ini', names), null);
  assert.equal(detectIdentityAuditIntent('ekspor data karyawan ke excel', names), null);
});

test('label temuan selalu tersedia untuk setiap kode', () => {
  assert.equal(IDENTITY_ISSUE_LABELS.nik_missing, 'NIK belum diisi');
  assert.equal(IDENTITY_ISSUE_LABELS.kk_doc_pending, 'Foto KK menunggu validasi');
});
