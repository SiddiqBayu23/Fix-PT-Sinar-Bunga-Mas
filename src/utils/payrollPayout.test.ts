import test from 'node:test';
import assert from 'node:assert/strict';
import type { PayrollPayout } from '../types/hris';
import {
  PAYROLL_PROOF_MAX_BYTES,
  formatPayrollPayoutBank,
  formatPayrollPayoutStatus,
  maskPayrollAccountNumber,
  payrollPayoutAmountDiffers,
  resolvePayrollPayoutState,
  resolvePayrollPayoutSnapshot,
  validatePayrollPayoutDate,
  validatePayrollPayoutProofFile,
} from './payrollPayout';

const payout: PayrollPayout = {
  id: 'pp_1',
  uid: 'uid_1',
  periodKey: '2026-11',
  amount: 5_250_000,
  bankName: 'BCA',
  bankAccountNumber: '1234567890',
  bankAccountName: 'Budi Santoso',
  paidDate: '2026-11-25',
  transferRef: 'TRX-8891',
  proofUrl: 'payroll/uid_1/bukti.jpg',
  note: '',
  recordedBy: 'HRD',
};

test('mask rekening hanya menampilkan 4 digit terakhir', () => {
  assert.equal(maskPayrollAccountNumber('1234567890'), '•••• 7890');
  assert.equal(maskPayrollAccountNumber('12-34 56'), '•••• 3456');
  assert.equal(maskPayrollAccountNumber('1234'), '•••• 1234');
  assert.equal(maskPayrollAccountNumber(''), '—');
  assert.equal(maskPayrollAccountNumber(undefined), '—');
});

test('status transfer: baris ada = paid, hold/batal dan Rp 0 = not_applicable', () => {
  assert.equal(
    resolvePayrollPayoutState({ netPay: 5_250_000, payoutStatus: 'active', payout }),
    'paid'
  );
  assert.equal(
    resolvePayrollPayoutState({ netPay: 5_250_000, payoutStatus: 'active' }),
    'unpaid'
  );
  assert.equal(
    resolvePayrollPayoutState({ netPay: 0, payoutStatus: 'active' }),
    'not_applicable'
  );
  assert.equal(
    resolvePayrollPayoutState({ netPay: 5_000_000, payoutStatus: 'resign_hold' }),
    'not_applicable'
  );
  assert.equal(
    resolvePayrollPayoutState({ netPay: 5_000_000, payoutStatus: 'batal_join' }),
    'not_applicable'
  );
  // Bukti lama tetap tampil walau slip sekarang Rp 0.
  assert.equal(
    resolvePayrollPayoutState({ netPay: 0, payoutStatus: 'resign_hold', payout }),
    'paid'
  );
});

test('selisih nominal hanya muncul bila slip berubah minimal Rp 1', () => {
  assert.equal(payrollPayoutAmountDiffers(payout, 5_250_000), false);
  assert.equal(payrollPayoutAmountDiffers(payout, 5_250_000.4), false);
  assert.equal(payrollPayoutAmountDiffers(payout, 5_249_999), true);
  assert.equal(payrollPayoutAmountDiffers(payout, 5_300_000), true);
});

test('baris bank tidak menampilkan placeholder ganda', () => {
  assert.equal(formatPayrollPayoutBank(payout), 'BCA •••• 7890');
  assert.equal(
    formatPayrollPayoutBank({ bankName: '', bankAccountNumber: '987654321' }),
    '•••• 4321'
  );
  assert.equal(formatPayrollPayoutBank({ bankName: 'Mandiri', bankAccountNumber: '' }), 'Mandiri');
  assert.equal(formatPayrollPayoutBank({ bankName: '', bankAccountNumber: '' }), '—');
});

test('snapshot rekening lama tidak tertimpa profil karyawan saat edit', () => {
  const employee = {
    bankName: 'Mandiri',
    bankAccountNumber: '999888777',
    bankAccountName: 'Budi Santoso',
  };
  assert.deepEqual(resolvePayrollPayoutSnapshot(null, employee, 'HRD Baru'), {
    bankName: 'Mandiri',
    bankAccountNumber: '999888777',
    bankAccountName: 'Budi Santoso',
    recordedBy: 'HRD Baru',
  });
  assert.deepEqual(resolvePayrollPayoutSnapshot(payout, employee, 'HRD Baru'), {
    bankName: 'BCA',
    bankAccountNumber: '1234567890',
    bankAccountName: 'Budi Santoso',
    recordedBy: 'HRD',
  });
});

test('label status transfer konsisten untuk paid, unpaid, dan not applicable', () => {
  assert.equal(
    formatPayrollPayoutStatus(payout, { netPay: 5_250_000, payoutStatus: 'active' }),
    'Sudah Ditransfer'
  );
  assert.equal(
    formatPayrollPayoutStatus(null, { netPay: 5_250_000, payoutStatus: 'active' }),
    'Belum Ditransfer'
  );
  assert.equal(
    formatPayrollPayoutStatus(null, { netPay: 0, payoutStatus: 'active' }),
    'Tidak Ada Transfer'
  );
  assert.equal(
    formatPayrollPayoutStatus(null, { netPay: 5_000_000, payoutStatus: 'resign_hold' }),
    'Tidak Ada Transfer'
  );
  assert.equal(
    formatPayrollPayoutStatus(payout, { netPay: 0, payoutStatus: 'resign_hold' }),
    'Sudah Ditransfer'
  );
});

test('validasi berkas bukti menolak non-gambar, kosong, dan terlalu besar', () => {
  assert.equal(validatePayrollPayoutProofFile({ size: 1024, type: 'image/jpeg' }), null);
  assert.equal(
    validatePayrollPayoutProofFile({ size: 1024, type: 'application/pdf' }),
    'Berkas bukti harus berupa gambar.'
  );
  assert.equal(validatePayrollPayoutProofFile({ size: 0, type: 'image/png' }), 'Berkas bukti kosong.');
  assert.equal(
    validatePayrollPayoutProofFile({ size: PAYROLL_PROOF_MAX_BYTES + 1, type: 'image/png' }),
    'Ukuran gambar bukti maksimal 10 MB.'
  );
});

test('validasi tanggal transfer menolak kosong, format salah, dan tanggal masa depan', () => {
  assert.equal(validatePayrollPayoutDate('2026-12-12', '2026-12-12'), null);
  assert.equal(
    validatePayrollPayoutDate('', '2026-12-12'),
    'Tanggal transfer wajib diisi dengan format yang valid.'
  );
  assert.equal(
    validatePayrollPayoutDate('12/12/2026', '2026-12-12'),
    'Tanggal transfer wajib diisi dengan format yang valid.'
  );
  assert.equal(
    validatePayrollPayoutDate('2026-12-13', '2026-12-12'),
    'Tanggal transfer tidak boleh melebihi hari ini (WIB).'
  );
});
