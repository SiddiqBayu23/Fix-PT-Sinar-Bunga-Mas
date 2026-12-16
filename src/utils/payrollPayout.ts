import type { EmployeePayoutStatus, PayrollPayout } from '../types/hris';

/** Status bukti transfer yang ditampilkan di slip & panel payroll. */
export type PayrollPayoutState = 'not_applicable' | 'unpaid' | 'paid';

/**
 * Status pemuatan data bukti transfer. `error` wajib dibedakan dari `unpaid`
 * supaya UI tidak pernah menampilkan "Belum ditransfer" saat query gagal.
 */
export type PayrollPayoutLoadState = 'loading' | 'ready' | 'error';

/**
 * Masker nomor rekening untuk ditampilkan: `•••• 1234`.
 * String kosong menghasilkan `—` supaya UI tidak menampilkan angka palsu.
 */
export function maskPayrollAccountNumber(raw: string | null | undefined): string {
  const digits = (raw ?? '').replace(/\D/g, '');
  if (!digits) return '—';
  return `•••• ${digits.slice(-4)}`;
}

/**
 * Menentukan status transfer satu periode:
 * - baris payout ada → sudah ditransfer (bahkan bila slip sudah berubah);
 * - hold/batal join atau Take Home Pay Rp 0 → tidak ada transfer;
 * - selain itu → belum ditransfer.
 */
export function resolvePayrollPayoutState(input: {
  netPay: number;
  payoutStatus?: EmployeePayoutStatus;
  payout?: PayrollPayout | null;
}): PayrollPayoutState {
  if (input.payout) return 'paid';
  if (input.payoutStatus === 'resign_hold' || input.payoutStatus === 'batal_join') {
    return 'not_applicable';
  }
  if (!(input.netPay > 0)) return 'not_applicable';
  return 'unpaid';
}

/**
 * Rekening & pencatat yang disimpan saat transfer. Baris lama mempertahankan
 * snapshot aslinya; profil karyawan hanya dipakai saat membuat baris baru.
 */
export function resolvePayrollPayoutSnapshot(
  existing:
    | Pick<PayrollPayout, 'bankName' | 'bankAccountNumber' | 'bankAccountName' | 'recordedBy'>
    | null
    | undefined,
  employee: {
    bankName?: string;
    bankAccountNumber?: string;
    bankAccountName?: string;
  },
  currentRecorder?: string
): Pick<PayrollPayout, 'bankName' | 'bankAccountNumber' | 'bankAccountName' | 'recordedBy'> {
  return {
    bankName: existing?.bankName ?? employee.bankName ?? '',
    bankAccountNumber: existing?.bankAccountNumber ?? employee.bankAccountNumber ?? '',
    bankAccountName: existing?.bankAccountName ?? employee.bankAccountName ?? '',
    recordedBy: existing?.recordedBy || currentRecorder || '',
  };
}

/** Label status transfer yang konsisten untuk tabel, badge, dan ekspor. */
export function formatPayrollPayoutStatus(
  payout: PayrollPayout | null | undefined,
  slip: { netPay: number; payoutStatus?: EmployeePayoutStatus }
): string {
  const state = resolvePayrollPayoutState({
    netPay: slip.netPay,
    payoutStatus: slip.payoutStatus,
    payout,
  });
  return state === 'paid'
    ? 'Sudah Ditransfer'
    : state === 'unpaid'
      ? 'Belum Ditransfer'
      : 'Tidak Ada Transfer';
}

/** Batas ukuran berkas bukti sebelum dikompres. */
export const PAYROLL_PROOF_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Validasi awal berkas bukti transfer. `null` berarti valid; string = pesan
 * kesalahan. Kompresi tetap membatasi hasil akhir ke ukuran kecil.
 */
export function validatePayrollPayoutProofFile(file: {
  size: number;
  type: string;
}): string | null {
  if (!file.type.startsWith('image/')) return 'Berkas bukti harus berupa gambar.';
  if (file.size <= 0) return 'Berkas bukti kosong.';
  if (file.size > PAYROLL_PROOF_MAX_BYTES) {
    return 'Ukuran gambar bukti maksimal 10 MB.';
  }
  return null;
}

/** Validasi tanggal transfer: wajib, format YYYY-MM-DD, dan tidak melewati hari ini WIB. */
export function validatePayrollPayoutDate(
  paidDate: string,
  todayIso: string
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDate)) {
    return 'Tanggal transfer wajib diisi dengan format yang valid.';
  }
  if (paidDate > todayIso) return 'Tanggal transfer tidak boleh melebihi hari ini (WIB).';
  return null;
}

/** True bila nominal slip sekarang berbeda dari nominal yang dicatat saat transfer. */
export function payrollPayoutAmountDiffers(
  payout: Pick<PayrollPayout, 'amount'>,
  netPay: number
): boolean {
  return Math.abs(Math.round(payout.amount) - Math.round(netPay)) >= 1;
}

/** Baris bank ringkas untuk badge/bukti: `BCA •••• 1234`. */
export function formatPayrollPayoutBank(
  payout: Pick<PayrollPayout, 'bankName' | 'bankAccountNumber'>
): string {
  const bank = payout.bankName.trim();
  const account = maskPayrollAccountNumber(payout.bankAccountNumber);
  if (!bank) return account;
  if (account === '—') return bank;
  return `${bank} ${account}`;
}
