import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSchedulePlan,
  collectApprovedLeaveDates,
  detectScheduleIntent,
  listDates,
  resolveDateRange,
  type SchedulePlanEmployee,
} from './schedulePlanner';
import { extractScheduleBlocks } from './aiActions';

const EMPLOYEES: SchedulePlanEmployee[] = [
  { uid: 'u1', name: 'Budi Santoso', division: 'Security', active: true },
  { uid: 'u2', name: 'Ani Wijaya', division: 'Security', active: true },
  { uid: 'u3', name: 'Citra Lestari', division: 'Security', active: true },
  { uid: 'u4', name: 'Dodi Pratama', division: 'Security', active: false },
  { uid: 'u5', name: 'Eka Putra', division: 'Operasional', active: true },
];

test('listDates: rentang inklusif dan menolak urutan terbalik', () => {
  assert.deepEqual(listDates('2026-12-28', '2026-12-31'), [
    '2026-12-28',
    '2026-12-29',
    '2026-12-30',
    '2026-12-31',
  ]);
  // melintasi pergantian bulan/tahun
  assert.deepEqual(listDates('2026-12-31', '2027-01-01'), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(listDates('2026-12-31', '2026-12-01'), []);
  assert.deepEqual(listDates('bukan-tanggal', '2026-12-01'), []);
});

test('resolveDateRange: hari ini, besok, minggu ini/depan, bulan ini/depan, N hari', () => {
  // 2026-12-14 adalah Senin
  assert.deepEqual(resolveDateRange('jadwal hari ini', '2026-12-14'), {
    startDate: '2026-12-14',
    endDate: '2026-12-14',
  });
  assert.deepEqual(resolveDateRange('besok', '2026-12-14'), {
    startDate: '2026-12-15',
    endDate: '2026-12-15',
  });
  assert.deepEqual(resolveDateRange('minggu ini', '2026-12-16'), {
    startDate: '2026-12-14',
    endDate: '2026-12-20',
  });
  assert.deepEqual(resolveDateRange('minggu depan', '2026-12-16'), {
    startDate: '2026-12-21',
    endDate: '2026-12-27',
  });
  assert.deepEqual(resolveDateRange('bulan ini', '2026-12-16'), {
    startDate: '2026-12-01',
    endDate: '2026-12-31',
  });
  assert.deepEqual(resolveDateRange('bulan depan', '2026-12-16'), {
    startDate: '2027-01-01',
    endDate: '2027-01-31',
  });
  assert.deepEqual(resolveDateRange('7 hari', '2026-12-16'), {
    startDate: '2026-12-16',
    endDate: '2026-12-22',
  });
  assert.deepEqual(resolveDateRange('seminggu', '2026-12-16'), {
    startDate: '2026-12-16',
    endDate: '2026-12-22',
  });
  // tanggal eksplisit
  assert.deepEqual(resolveDateRange('2026-12-20 s/d 2026-12-22', '2026-12-16'), {
    startDate: '2026-12-20',
    endDate: '2026-12-22',
  });
  assert.deepEqual(resolveDateRange('2026-12-20', '2026-12-16'), {
    startDate: '2026-12-20',
    endDate: '2026-12-20',
  });
  assert.equal(resolveDateRange('tanpa rentang', '2026-12-16'), null);
});

test('buildSchedulePlan: rotasi merata, nonaktif & divisi lain diabaikan', () => {
  const plan = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Security',
    shifts: ['PAGI', 'SIANG', 'MALAM'],
    startDate: '2026-12-14',
    endDate: '2026-12-16',
  });

  assert.equal(plan.dates.length, 3);
  assert.equal(plan.assignments, 9, '3 karyawan aktif × 3 hari');
  assert.equal(plan.entries.length, 9, 'entri dikelompokkan per tanggal+shift');
  assert.equal(plan.skipped.length, 0);

  const uids = plan.entries.flatMap((entry) => entry.primaryUids);
  assert.ok(!uids.includes('u4'), 'karyawan nonaktif tidak dijadwalkan');
  assert.ok(!uids.includes('u5'), 'divisi lain tidak ikut');

  // setiap hari semua shift terisi satu orang (3 karyawan, 3 shift)
  for (const date of plan.dates) {
    const perDay = plan.entries.filter((entry) => entry.date === date);
    assert.equal(perDay.length, 3);
    assert.deepEqual(perDay.map((entry) => entry.shiftCode), ['MALAM', 'PAGI', 'SIANG'].sort());
  }

  // bergilir: karyawan yang sama tidak selalu shift yang sama
  const budi = plan.entries
    .filter((entry) => entry.primaryUids.includes('u1'))
    .map((entry) => `${entry.date}:${entry.shiftCode}`);
  assert.equal(new Set(budi.map((item) => item.split(':')[1])).size, 3);
});

test('buildSchedulePlan: karyawan cuti dilewati', () => {
  const plan = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Security',
    shifts: ['PAGI', 'MALAM'],
    startDate: '2026-12-14',
    endDate: '2026-12-15',
    leaveDatesByUid: { u2: ['2026-12-14'] },
  });
  assert.equal(plan.assignments, 5, '2 hari × 3 karyawan aktif − 1 hari cuti Ani');
  assert.deepEqual(plan.skipped, [{ uid: 'u2', name: 'Ani Wijaya', date: '2026-12-14' }]);
  assert.ok(!plan.entries.some((entry) => entry.date === '2026-12-14' && entry.primaryUids.includes('u2')));
});

test('buildSchedulePlan: divisi tanpa karyawan / shift kosong menghasilkan rencana kosong', () => {
  const kosong = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Keuangan',
    shifts: ['PAGI'],
    startDate: '2026-12-14',
    endDate: '2026-12-20',
  });
  assert.equal(kosong.entries.length, 0);
  assert.equal(kosong.assignments, 0);

  const tanpaShift = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Security',
    shifts: [],
    startDate: '2026-12-14',
    endDate: '2026-12-20',
  });
  assert.equal(tanpaShift.entries.length, 0);
});

test('buildSchedulePlan: batas hari maksimum', () => {
  const plan = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Security',
    shifts: ['PAGI'],
    startDate: '2026-12-01',
    endDate: '2026-12-31',
    maxDays: 5,
  });
  assert.equal(plan.dates.length, 5);
});

test('collectApprovedLeaveDates: hanya cuti disetujui pada rentang yang diambil', () => {
  const leaves = [
    { uid: 'u1', startDate: '2026-12-15', endDate: '2026-12-16', status: 'Disetujui' },
    { uid: 'u2', startDate: '2026-12-15', endDate: '2026-12-15', status: 'Menunggu' },
    { uid: 'u3', startDate: '2026-12-20', endDate: '2026-12-20', status: 'Disetujui' },
    { uid: 'u5', startDate: '2026-12-15', endDate: '2026-12-15', status: 'Ditolak' },
  ];
  const result = collectApprovedLeaveDates(leaves, '2026-12-14', '2026-12-16');
  assert.deepEqual(result, { u1: ['2026-12-15', '2026-12-16'] });
});

test('detectScheduleIntent: butuh kata kerja + jadwal/shift + divisi + rentang', () => {
  const divisions = ['HRD', 'Security', 'Operasional', 'Keuangan'];
  assert.deepEqual(detectScheduleIntent('buat jadwal Security minggu depan', divisions, '2026-12-14'), {
    division: 'Security',
    startDate: '2026-12-21',
    endDate: '2026-12-27',
  });
  assert.deepEqual(detectScheduleIntent('susun shift Operasional bulan depan', divisions, '2026-12-14'), {
    division: 'Operasional',
    startDate: '2027-01-01',
    endDate: '2027-01-31',
  });
  // tanpa divisi / tanpa rentang / bukan permintaan jadwal
  assert.equal(detectScheduleIntent('buat jadwal shift minggu depan', divisions, '2026-12-14'), null);
  assert.equal(detectScheduleIntent('buat jadwal Security', divisions, '2026-12-14'), null);
  assert.equal(detectScheduleIntent('berapa jadwal saya hari ini', divisions, '2026-12-14'), null);
});

test('extractScheduleBlocks: membaca blok schedule_plan dan membuangnya dari teks', () => {
  const reply = [
    'Siap, ini usulannya.',
    '```json',
    '{"action":"schedule_plan","division":"Security","startDate":"2026-12-21","endDate":"2026-12-27"}',
    '```',
  ].join('\n');
  const parsed = extractScheduleBlocks(reply);
  assert.equal(parsed.schedules.length, 1);
  assert.deepEqual(parsed.schedules[0], {
    division: 'Security',
    startDate: '2026-12-21',
    endDate: '2026-12-27',
  });
  assert.equal(parsed.text, 'Siap, ini usulannya.');

  // tanggal tidak valid → blok diabaikan
  const broken = '```json\n{"action":"schedule_plan","division":"Security","startDate":"21-12-2026","endDate":"2026-12-27"}\n```';
  assert.equal(extractScheduleBlocks(broken).schedules.length, 0);

  // blok aksi lain tidak disentuh
  const other = '```json\n{"action":"export_employees"}\n```';
  assert.equal(extractScheduleBlocks(other).text, other);
});

test('buildSchedulePlan: jadwal yang bentrok dilewati, bukan ditimpa', () => {
  const bentrok = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Security',
    shifts: ['PAGI', 'SIANG', 'MALAM'],
    startDate: '2026-12-14',
    endDate: '2026-12-14',
    existingSchedules: [{ uid: 'u1', date: '2026-12-14', shiftCode: 'MALAM' }],
  });
  // u1 dijadwalkan SIANG oleh rotasi, tetapi sudah MALAM → dilewati.
  assert.equal(bentrok.assignments, 2);
  assert.equal(bentrok.conflicts.length, 1);
  assert.deepEqual(bentrok.conflicts[0], {
    uid: 'u1',
    name: 'Budi Santoso',
    date: '2026-12-14',
    existingShift: 'MALAM',
    plannedShift: 'SIANG',
  });
  assert.ok(!bentrok.entries.some((entry) => entry.primaryUids.includes('u1')));

  const sama = buildSchedulePlan({
    employees: EMPLOYEES,
    division: 'Security',
    shifts: ['PAGI', 'SIANG', 'MALAM'],
    startDate: '2026-12-14',
    endDate: '2026-12-14',
    existingSchedules: [{ uid: 'u1', date: '2026-12-14', shiftCode: 'SIANG' }],
  });
  assert.equal(sama.assignments, 3);
  assert.equal(sama.conflicts.length, 0);
  assert.equal(sama.alreadyScheduled, 1);
});
