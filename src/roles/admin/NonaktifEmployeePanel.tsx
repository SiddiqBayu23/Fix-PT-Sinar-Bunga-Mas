import React, { useEffect, useMemo, useState } from 'react';
import {
  Calculator,
  IdCard,
  Search,
  Trash2,
  UserCheck,
  UserX,
  Wallet,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { BOOTSTRAP_ADMIN_EMAIL } from '../../utils/mediaCompression';
import {
  PAYOUT_STATUS_LABELS,
  calculatePayslip,
  evaluateEmployeeDeletion,
  formatRupiah,
  mergePayrollSettings,
} from '../../utils/hrisLogic';
import { loadPeriodIncomes } from '../../utils/periodIncomeStore';
import type { EmployeePeriodIncome } from '../../types/hris';
import { DeleteEmployeeModal } from './DeleteEmployeeModal';

interface NonaktifEmployeePanelProps {
  /** Buka halaman Detail Karyawan (data pribadi, KTP/KK, bank, jabatan). */
  onOpenDetail: (uid: string) => void;
  /** Buka slip gaji periode berjalan milik karyawan non-aktif tersebut. */
  onOpenPayroll: (uid: string) => void;
  /** Lompat ke tab Kertas Kerja PPh 21 (semua karyawan, termasuk non-aktif). */
  onOpenPph21: () => void;
  onShowToast: (message: string) => void;
}

/**
 * Tab "User Nonaktif" HRD: satu tempat untuk karyawan yang sudah tidak aktif
 * (`employees.active = false`). Mereka sengaja dikeluarkan dari tabel Data
 * Karyawan, tetapi gaji pokok/tunjangan, slip gaji, dan hitungan PPh 21-nya
 * tetap dapat dilihat — termasuk mengaktifkan kembali atau menghapus akun.
 */
export function NonaktifEmployeePanel({
  onOpenDetail,
  onOpenPayroll,
  onOpenPph21,
  onShowToast,
}: NonaktifEmployeePanelProps) {
  const {
    currentUser,
    employees,
    divisions,
    attendance,
    overtimes,
    payrollSettings,
    payslipComponents,
    toggleEmployeeActive,
    deleteEmployee,
    userPayrollConfigs,
    wibNow,
    leaves,
  } = useHris();

  const [search, setSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState('ALL');
  const [deleteTarget, setDeleteTarget] = useState<(typeof employees)[number] | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [activatingUid, setActivatingUid] = useState<string | null>(null);

  const periodKey = wibNow.periodKey;
  const periodLabel = wibNow.periodLabel;
  const mergedSettings = useMemo(() => mergePayrollSettings(payrollSettings), [payrollSettings]);
  const [periodIncomes, setPeriodIncomes] = useState<EmployeePeriodIncome[]>([]);

  useEffect(() => {
    let active = true;
    loadPeriodIncomes(periodKey)
      .then((rows) => {
        if (active) setPeriodIncomes(rows);
      })
      .catch(() => {
        if (active) setPeriodIncomes([]);
      });
    return () => {
      active = false;
    };
  }, [periodKey]);

  const inactiveCount = useMemo(() => employees.filter((e) => !e.active).length, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (emp.active) return false;
        if (divisionFilter !== 'ALL' && emp.division !== divisionFilter) return false;
        if (!q) return true;
        return (
          emp.nik.toLowerCase().includes(q) ||
          emp.name.toLowerCase().includes(q) ||
          emp.email.toLowerCase().includes(q) ||
          emp.position.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, search, divisionFilter]);

  // Angka di tabel adalah slip periode berjalan — bukan gaji kontrak. Gaji kehadiran,
  // tunjangan, PPh 21, dan take home mengikuti absensi, tanggal resign, dan status
  // pencairan, sehingga sama persis dengan Slip Gaji & Kertas Kerja PPh 21.
  const rowsWithSlip = useMemo(
    () =>
      filteredEmployees.map((emp) => ({
        emp,
        slip: calculatePayslip(
          emp,
          periodKey,
          periodLabel,
          attendance,
          overtimes,
          payslipComponents,
          mergedSettings,
          userPayrollConfigs[emp.uid],
          periodIncomes,
          leaves
        ),
      })),
    [
      filteredEmployees,
      periodKey,
      periodLabel,
      attendance,
      overtimes,
      payslipComponents,
      mergedSettings,
      userPayrollConfigs,
      periodIncomes,
      leaves,
    ]
  );

  const handleReactivate = async (emp: (typeof employees)[number]) => {
    if (activatingUid) return;
    setActivatingUid(emp.uid);
    try {
      const res = await toggleEmployeeActive(emp.uid, true);
      if (!res.ok) {
        onShowToast(res.error);
        return;
      }
      onShowToast(
        `Akun ${emp.name} diaktifkan kembali dan masuk lagi ke Data Karyawan.`
      );
    } finally {
      setActivatingUid(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingEmployee) return;
    setDeletingEmployee(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      const res = await deleteEmployee(target.uid);
      if (!res.ok) {
        setDeleteError(res.error);
        return;
      }
      setDeleteTarget(null);
      onShowToast(
        res.authDeleted
          ? `User ${target.name} (${target.nik}) dihapus permanen dari sistem & Supabase Auth.`
          : `Data ${target.name} (${target.nik}) dihapus dari HRIS; akses login diblokir.`
      );
    } finally {
      setDeletingEmployee(false);
    }
  };

  return (
    <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-[#0B2453]">User Nonaktif</h2>
          <p className="text-xs text-slate-500">
            {inactiveCount} akun tidak aktif. Kolom gaji di bawah adalah slip{' '}
            <span className="font-bold text-[#0B2453]">{periodLabel}</span> (gaji kehadiran,
            tunjangan, PPh 21, dan take home), bukan gaji kontrak.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenPph21}
          className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Calculator className="w-4 h-4" />
          <span>Kertas Kerja PPh 21</span>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Cari user nonaktif"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari NIK, nama, email, atau jabatan..."
            className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter divisi user nonaktif"
          value={divisionFilter}
          onChange={(e) => setDivisionFilter(e.target.value)}
          className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453]"
        >
          <option value="ALL">Semua Divisi</option>
          {divisions.map((div) => (
            <option key={div} value={div}>
              {div}
            </option>
          ))}
        </select>
      </div>

      {filteredEmployees.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1">
          <p className="text-xs font-bold text-slate-600">
            {inactiveCount === 0
              ? 'Belum ada user non-aktif.'
              : 'Tidak ada user non-aktif yang cocok dengan filter.'}
          </p>
          <p className="text-[11px] text-slate-500">
            {inactiveCount === 0
              ? 'Karyawan yang dinonaktifkan dari Data Karyawan akan muncul di sini.'
              : 'Ubah kata kunci pencarian atau pilih divisi lain.'}
          </p>
        </div>
      )}

      {filteredEmployees.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1320px] text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500 font-bold">
                <th className="py-2.5 px-3">NIK</th>
                <th className="py-2.5 px-3">Karyawan</th>
                <th className="py-2.5 px-3">Divisi</th>
                <th className="py-2.5 px-3 text-right">Gaji Pokok</th>
                <th className="py-2.5 px-3 text-right">Tunjangan</th>
                <th className="py-2.5 px-3 text-right">Total Bruto</th>
                <th className="py-2.5 px-3 text-right">PPh 21</th>
                <th className="py-2.5 px-3 text-right">Diterima</th>
                <th className="py-2.5 px-3">Status Pencairan</th>
                <th className="py-2.5 px-3">Kontrak</th>
                <th className="py-2.5 px-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rowsWithSlip.map(({ emp, slip }) => {
                const payoutStatus = slip.payoutStatus ?? 'active';
                const del = evaluateEmployeeDeletion({
                  actorUid: currentUser?.uid ?? '',
                  actorRole: currentUser?.role,
                  target: emp,
                  bootstrapAdminEmail: BOOTSTRAP_ADMIN_EMAIL,
                });
                return (
                  <tr key={emp.uid} className="hover:bg-slate-50/70 align-middle">
                    <td className="py-3 px-3 font-mono font-bold text-[#0B2453] whitespace-nowrap">
                      {emp.nik}
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <EmployeeAvatar
                          name={emp.name}
                          photoUrl={emp.photoUrl}
                          className="w-9 h-9"
                          textClassName="text-[11px]"
                        />
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5">
                            {emp.name}
                            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full border border-rose-200 bg-rose-50 text-rose-700">
                              <UserX className="w-3 h-3" />
                              Non-Aktif
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {emp.position} &bull; {emp.email}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700">
                        {emp.division}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                      <div className="font-mono font-bold text-slate-900">
                        {formatRupiah(slip.earnedBasePay)}
                      </div>
                      <div className="text-[10px] text-slate-400 font-sans">
                        Kontrak {formatRupiah(emp.baseSalary ?? 0)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-slate-700 whitespace-nowrap tabular-nums">
                      {formatRupiah(slip.allowanceTotal)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-extrabold text-[#0B2453] whitespace-nowrap tabular-nums">
                      {formatRupiah(slip.grossPay)}
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                      <div className="font-mono font-bold text-rose-700">
                        {formatRupiah(slip.pph21)}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {slip.pph21Method === 'pasal17'
                          ? 'Pasal 17'
                          : `${slip.pph21Ter ?? 'TER'} · ${slip.pph21Ptkp ?? '-'}`}
                        {emp.npwpNumber?.trim() ? '' : ' · non-NPWP +20%'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-extrabold text-emerald-700 whitespace-nowrap tabular-nums">
                      {formatRupiah(slip.netPay)}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                          payoutStatus === 'active'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : payoutStatus === 'resign_paid'
                              ? 'bg-sky-50 text-sky-700 border-sky-200'
                              : payoutStatus === 'resign_hold'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        {PAYOUT_STATUS_LABELS[payoutStatus]}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="text-[11px] font-bold text-[#0B2453]">{emp.contractType}</div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        s/d {emp.contractEnd || '-'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenPayroll(emp.uid)}
                          title={`Lihat slip gaji & PPh 21 ${emp.name}`}
                          aria-label={`Slip gaji ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-[11px] font-extrabold bg-[#0B2453] text-white hover:bg-[#163A7A] transition-all cursor-pointer"
                        >
                          <Wallet className="w-3 h-3" />
                          Gaji &amp; PPh 21
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenDetail(emp.uid)}
                          title={`Buka data pribadi, KTP/KK, bank, dan jabatan ${emp.name}`}
                          aria-label={`Detail karyawan ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[11px] font-extrabold border border-slate-200 bg-slate-50 text-[#0B2453] hover:bg-slate-100 transition-all cursor-pointer"
                        >
                          <IdCard className="w-3 h-3" />
                          Detail
                        </button>
                        <button
                          type="button"
                          disabled={activatingUid === emp.uid}
                          onClick={() => void handleReactivate(emp)}
                          title={`Aktifkan kembali akun ${emp.name}`}
                          aria-label={`Aktifkan ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[11px] font-extrabold border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer"
                        >
                          <UserCheck className="w-3 h-3" />
                          {activatingUid === emp.uid ? 'Memproses…' : 'Aktifkan'}
                        </button>
                        <button
                          type="button"
                          disabled={!del.allowed || deletingEmployee}
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(emp);
                          }}
                          title={!del.allowed ? del.message : `Hapus permanen user ${emp.name}`}
                          aria-label={`Hapus user ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[11px] font-extrabold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Hapus
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <DeleteEmployeeModal
        employee={deleteTarget}
        busy={deletingEmployee}
        error={deleteError}
        onCancel={() => {
          if (!deletingEmployee) {
            setDeleteTarget(null);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </section>
  );
}
