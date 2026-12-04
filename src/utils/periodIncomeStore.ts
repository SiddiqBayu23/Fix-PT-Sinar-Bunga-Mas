import type { EmployeePeriodIncome, PeriodIncomeKind } from '../types/hris';
import { collection, db, deleteDoc, doc, getDocs, query, setDoc, where } from './supabaseDb';

/**
 * Akses tabel `employee_period_incomes` (penghasilan periodik THR/bonus/insentif).
 *
 * Dipakai panel Payroll (HRD menambah/menghapus) dan Kertas Kerja PPh 21 (membaca
 * penghasilan periode terpilih). Penulisan tetap dibatasi RLS: hanya Admin HRD.
 */

/** Daftar penghasilan periodik satu periode payroll (YYYY-MM). */
export async function loadPeriodIncomes(periodKey: string): Promise<EmployeePeriodIncome[]> {
  const snap = await getDocs(
    query(collection(db, 'periodIncomes'), where('periodKey', '==', periodKey))
  );
  const rows: EmployeePeriodIncome[] = snap.docs.map((item) => {
    const data = item.data() as Partial<EmployeePeriodIncome>;
    return {
      id: item.id,
      uid: String(data.uid ?? ''),
      periodKey: String(data.periodKey ?? periodKey),
      kind: (data.kind ?? 'LAIN') as PeriodIncomeKind,
      amount: Number(data.amount ?? 0),
      note: data.note ?? '',
      createdBy: data.createdBy ?? '',
    };
  });
  return rows.sort((a, b) => a.uid.localeCompare(b.uid) || a.kind.localeCompare(b.kind));
}

/** Simpan (tambah/ubah) satu penghasilan periodik. */
export async function savePeriodIncome(input: {
  id?: string;
  uid: string;
  periodKey: string;
  kind: PeriodIncomeKind;
  amount: number;
  note?: string;
  createdBy?: string;
}): Promise<EmployeePeriodIncome> {
  const id = input.id ?? `pi_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const row: EmployeePeriodIncome = {
    id,
    uid: input.uid,
    periodKey: input.periodKey,
    kind: input.kind,
    amount: Math.max(0, Math.round(input.amount)),
    note: input.note?.trim() ?? '',
    createdBy: input.createdBy?.trim() ?? '',
  };
  await setDoc(doc(db, 'periodIncomes', id), { ...row });
  return row;
}

/** Hapus satu penghasilan periodik. */
export async function removePeriodIncome(id: string): Promise<void> {
  await deleteDoc(doc(db, 'periodIncomes', id));
}
