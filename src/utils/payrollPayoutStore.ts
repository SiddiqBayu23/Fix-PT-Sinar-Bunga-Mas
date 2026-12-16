import type { PayrollPayout, PayrollPayoutAudit } from '../types/hris';
import {
  collection,
  db,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  where,
} from './supabaseDb';

/**
 * Akses tabel `payroll_payouts` (bukti transfer gaji bulanan).
 *
 * Satu baris = gaji periode tersebut sudah ditransfer. Tidak ada baris = belum.
 * Penulisan dibatasi RLS ke Admin HRD; karyawan hanya membaca barisnya sendiri.
 */

function toPayrollPayout(id: string, data: Partial<PayrollPayout>): PayrollPayout {
  return {
    id,
    uid: String(data.uid ?? ''),
    periodKey: String(data.periodKey ?? ''),
    amount: Number(data.amount ?? 0),
    bankName: String(data.bankName ?? ''),
    bankAccountNumber: String(data.bankAccountNumber ?? ''),
    bankAccountName: String(data.bankAccountName ?? ''),
    paidDate: String(data.paidDate ?? ''),
    transferRef: String(data.transferRef ?? ''),
    proofUrl: String(data.proofUrl ?? ''),
    note: String(data.note ?? ''),
    recordedBy: String(data.recordedBy ?? ''),
    recordedByUid: String(data.recordedByUid ?? ''),
    createdAt: data.createdAt,
    updatedAt: data.updatedAt,
  };
}

function toPayrollPayoutAudit(
  id: string,
  data: Partial<PayrollPayoutAudit>
): PayrollPayoutAudit {
  return {
    id,
    payoutId: String(data.payoutId ?? ''),
    uid: String(data.uid ?? ''),
    periodKey: String(data.periodKey ?? ''),
    action: data.action === 'DELETE' || data.action === 'UPDATE' ? data.action : 'INSERT',
    actorUid: String(data.actorUid ?? ''),
    actorName: String(data.actorName ?? ''),
    oldRow: data.oldRow ?? null,
    newRow: data.newRow ?? null,
    createdAt: data.createdAt,
  };
}

/** Riwayat audit satu karyawan/periode, terbaru lebih dulu. */
export async function loadPayrollPayoutAudit(
  uid: string,
  periodKey: string,
  options?: { fresh?: boolean }
): Promise<PayrollPayoutAudit[]> {
  const snap = await getDocs(
    query(
      collection(db, 'payrollPayoutAudit'),
      where('uid', '==', uid),
      where('periodKey', '==', periodKey)
    ),
    { fresh: options?.fresh }
  );
  return snap.docs
    .map((item) => toPayrollPayoutAudit(item.id, item.data() as Partial<PayrollPayoutAudit>))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))
    .slice(0, 20);
}

/** Semua bukti transfer pada satu periode payroll (YYYY-MM). */
export async function loadPayrollPayouts(
  periodKey: string,
  options?: { fresh?: boolean }
): Promise<PayrollPayout[]> {
  const snap = await getDocs(
    query(collection(db, 'payrollPayouts'), where('periodKey', '==', periodKey)),
    { fresh: options?.fresh }
  );
  return snap.docs
    .map((item) => toPayrollPayout(item.id, item.data() as Partial<PayrollPayout>))
    .sort((a, b) => a.uid.localeCompare(b.uid));
}

/** Ikuti perubahan bukti transfer satu karyawan (realtime lintas HRD/karyawan). */
export function subscribePayrollPayout(
  uid: string,
  periodKey: string,
  onNext: (payout: PayrollPayout | null) => void,
  onError?: (err: unknown) => void
): () => void {
  try {
    return onSnapshot(
      query(
        collection(db, 'payrollPayouts'),
        where('uid', '==', uid),
        where('periodKey', '==', periodKey)
      ),
      (snap) => {
        const first = snap.docs[0];
        onNext(
          first ? toPayrollPayout(first.id, first.data() as Partial<PayrollPayout>) : null
        );
      },
      onError
    );
  } catch (err) {
    onError?.(err);
    return () => {};
  }
}

/** Ikuti perubahan seluruh bukti transfer pada satu periode (dipakai panel HRD). */
export function subscribePayrollPayouts(
  periodKey: string,
  onNext: (payouts: PayrollPayout[]) => void,
  onError?: (err: unknown) => void
): () => void {
  try {
    return onSnapshot(
      query(collection(db, 'payrollPayouts'), where('periodKey', '==', periodKey)),
      (snap) => {
        onNext(
          snap.docs
            .map((item) => toPayrollPayout(item.id, item.data() as Partial<PayrollPayout>))
            .sort((a, b) => a.uid.localeCompare(b.uid))
        );
      },
      onError
    );
  } catch (err) {
    onError?.(err);
    return () => {};
  }
}

export interface SavePayrollPayoutInput {
  id?: string;
  uid: string;
  periodKey: string;
  amount: number;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  paidDate: string;
  transferRef?: string;
  proofUrl?: string;
  note?: string;
  recordedBy?: string;
}

/** Simpan (tambah/ubah) satu bukti transfer. */
export async function savePayrollPayout(
  input: SavePayrollPayoutInput
): Promise<PayrollPayout> {
  const id =
    input.id ?? `pp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const row: PayrollPayout = {
    id,
    uid: input.uid,
    periodKey: input.periodKey,
    amount: Math.max(0, Math.round(input.amount)),
    bankName: input.bankName?.trim() ?? '',
    bankAccountNumber: (input.bankAccountNumber ?? '').replace(/[^0-9]/g, ''),
    bankAccountName: input.bankAccountName?.trim() ?? '',
    paidDate: input.paidDate,
    transferRef: input.transferRef?.trim().slice(0, 80) ?? '',
    proofUrl: input.proofUrl?.trim() ?? '',
    note: input.note?.trim().slice(0, 300) ?? '',
    recordedBy: input.recordedBy?.trim() ?? '',
  };
  await setDoc(doc(db, 'payrollPayouts', id), { ...row });
  return row;
}

/** Hapus bukti transfer (undo salah tandai). */
export async function removePayrollPayout(id: string): Promise<void> {
  await deleteDoc(doc(db, 'payrollPayouts', id));
}
