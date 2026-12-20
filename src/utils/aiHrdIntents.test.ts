import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectAddDivisionIntent,
  detectDivisionShiftIntent,
  detectEmployeeDataCheckIntent,
  detectPayslipAuditIntent,
  detectWorkDaysAuditIntent,
  resolvePeriodFromText,
} from './aiHrdIntents';

const DIVISIONS = ['HRD', 'Security', 'Cleaning Service', 'Operasional', 'Keuangan'];

test('detectAddDivisionIntent: hanya untuk permintaan tambah divisi, bukan jadwal', () => {
  assert.equal(detectAddDivisionIntent('tambahkan divisi Marketing'), 'Marketing');
  assert.equal(detectAddDivisionIntent('tolong buat divisi baru: Kreatif'), 'Kreatif');
  assert.equal(detectAddDivisionIntent('tambahkan jam kerja untuk divisi Security jam 08:00-16:00'), null);
  assert.equal(detectAddDivisionIntent('buat jadwal Security minggu depan'), null);
  assert.equal(detectAddDivisionIntent('berapa jumlah divisi?'), null);
});

test('detectDivisionShiftIntent: membaca nama shift dan dua jam', () => {
  assert.deepEqual(
    detectDivisionShiftIntent(
      'tambahkan jam kerja untuk divisi Security shift Malam jam 22:00 sampai 06:00',
      DIVISIONS
    ),
    {
      division: 'Security',
      name: 'Malam',
      startTime: '22:00',
      endTime: '06:00',
      toleranceMinutes: 10,
    }
  );

  const dots = detectDivisionShiftIntent(
    'atur jam kerja divisi Operasional pada jam 08.00 - 16.00',
    DIVISIONS
  );
  assert.deepEqual(dots, {
    division: 'Operasional',
    name: 'Shift 08.00-16.00',
    startTime: '08:00',
    endTime: '16:00',
    toleranceMinutes: 10,
  });

  const spoken = detectDivisionShiftIntent(
    'tambahkan shift Pagi untuk divisi Keuangan jam 8 pagi sampai jam 4 sore',
    DIVISIONS
  );
  assert.equal(spoken?.startTime, '08:00');
  assert.equal(spoken?.endTime, '16:00');
  assert.equal(spoken?.name, 'Pagi');
});

test('detectDivisionShiftIntent: menolak divisi tak dikenal dan jam tidak lengkap', () => {
  assert.equal(
    detectDivisionShiftIntent('tambahkan jam kerja divisi Gudang jam 08:00-16:00', DIVISIONS),
    null
  );
  assert.equal(
    detectDivisionShiftIntent('tambahkan jam kerja divisi Security jam 08:00', DIVISIONS),
    null
  );
  assert.equal(
    detectDivisionShiftIntent('tambahkan jam kerja divisi Security jam 08:00-08:00', DIVISIONS),
    null
  );
});

test('detectEmployeeDataCheckIntent: cek lampiran bukan pembuatan akun atau cek database', () => {
  assert.equal(detectEmployeeDataCheckIntent('cek input data user menggunakan excel'), true);
  assert.equal(detectEmployeeDataCheckIntent('validasi data karyawan dari file csv'), true);
  assert.equal(detectEmployeeDataCheckIntent('cek data karyawan ini', true), true);
  assert.equal(detectEmployeeDataCheckIntent('cek data karyawan', false), false);
  assert.equal(detectEmployeeDataCheckIntent('cek kelengkapan data karyawan'), false);
  assert.equal(detectEmployeeDataCheckIntent('tambahkan karyawan dari excel ini'), false);
  assert.equal(detectEmployeeDataCheckIntent('berapa karyawan aktif?'), false);
});

test('detectWorkDaysAuditIntent & detectPayslipAuditIntent tidak saling rebutan', () => {
  assert.equal(detectWorkDaysAuditIntent('cek apakah user akan 26 hari kerja selama 1 bulan'), true);
  assert.equal(detectWorkDaysAuditIntent('hitung hari kerja bulan ini'), true);
  assert.equal(detectPayslipAuditIntent('cek apakah slip gaji masuk'), true);
  assert.equal(detectPayslipAuditIntent('cek 26 hari kerja bulan ini'), false);
  assert.equal(detectPayslipAuditIntent('berapa gaji pokok karyawan?'), false);
});

test('resolvePeriodFromText: bulan lalu/depan, nama bulan, dan YYYY-MM', () => {
  assert.deepEqual(resolvePeriodFromText('cek slip gaji bulan lalu', '2026-12-17'), {
    periodKey: '2026-11',
    periodLabel: 'November 2026',
  });
  assert.deepEqual(resolvePeriodFromText('slip gaji bulan depan', '2026-12-17'), {
    periodKey: '2027-01',
    periodLabel: 'Januari 2027',
  });
  assert.deepEqual(resolvePeriodFromText('slip gaji Desember', '2026-12-17'), {
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
  });
  assert.deepEqual(resolvePeriodFromText('slip 2026-03', '2026-12-17'), {
    periodKey: '2026-03',
    periodLabel: 'Maret 2026',
  });
  assert.deepEqual(resolvePeriodFromText('cek slip gaji masuk', '2026-12-17'), {
    periodKey: '2026-12',
    periodLabel: 'Desember 2026',
  });
});

test('detectDivisionShiftIntent: "divisi ini" memakai divisi terakhir di percakapan', () => {
  const intent = detectDivisionShiftIntent(
    'tambahkan jam kerja untuk divisi ini pada jam 08:00 sampai 16:00',
    DIVISIONS,
    'buat jadwal Security minggu depan lalu cek Keuangan'
  );
  assert.equal(intent?.division, 'Keuangan');
  assert.equal(intent?.startTime, '08:00');
  assert.equal(intent?.endTime, '16:00');

  assert.equal(
    detectDivisionShiftIntent('tambahkan jam kerja untuk divisi ini jam 08:00-16:00', DIVISIONS, ''),
    null
  );
});
