import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  FileBadge2,
  Pencil,
  PenTool,
  Printer,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type { DocumentSubTab, EmployeePeriodIncome } from '../../types/hris';
import {
  PAYOUT_STATUS_LABELS,
  buildDefaultContractDocument,
  buildRecentPayslipPeriods,
  calculatePayslip,
  contractTypeFullLabel,
  formatRupiah,
} from '../../utils/hrisLogic';
import { loadPeriodIncomes } from '../../utils/periodIncomeStore';
import { SbumBadgeIcon } from '../../shared/SbumLogo';

interface DocumentsViewProps {
  activeSubTab: DocumentSubTab;
  onChangeSubTab: (sub: DocumentSubTab) => void;
  onOpenAdminContractManager?: () => void;
}
export function DocumentsView({
  activeSubTab,
  onChangeSubTab,
  onOpenAdminContractManager,
}: DocumentsViewProps) {
  const {
    currentUser,
    attendance,
    overtimes,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    employeeContracts,
    wibNow,
    signContract,
    shiftTemplateFor,
  } = useHris();

  const payslipPeriods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month + 1),
    [wibNow.year, wibNow.month]
  );
  const [selectedPeriodKey, setSelectedPeriodKey] = useState(payslipPeriods[0].key);
  const selectedPeriod =
    payslipPeriods.find((p) => p.key === selectedPeriodKey) ?? {
      key: wibNow.periodKey,
      label: wibNow.periodLabel,
    };
  const [signing, setSigning] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const [periodIncomes, setPeriodIncomes] = useState<EmployeePeriodIncome[]>([]);

  useEffect(() => {
    let active = true;
    loadPeriodIncomes(selectedPeriod.key)
      .then((rows) => {
        if (active) setPeriodIncomes(rows);
      })
      .catch(() => {
        if (active) setPeriodIncomes([]);
      });
    return () => {
      active = false;
    };
  }, [selectedPeriod.key]);

  const payslip = useMemo(() => {
    if (!currentUser) return null;
    return calculatePayslip(
      currentUser,
      selectedPeriod.key,
      selectedPeriod.label,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs[currentUser.uid],
      periodIncomes
    );
  }, [
    currentUser,
    selectedPeriod.key,
    selectedPeriod.label,
    attendance,
    overtimes,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    periodIncomes,
  ]);
  if (!currentUser || !payslip) return null;

  const contractDoc =
    employeeContracts[currentUser.uid] ?? buildDefaultContractDocument(currentUser);

  const handleSignContract = async () => {
    setSigning(true);
    setSignError(null);
    try {
      const res = await signContract(currentUser.uid);
      if (!res.ok) setSignError(res.error ?? 'Gagal menyimpan tanda tangan kontrak.');
    } finally {
      setSigning(false);
    }
  };

  const subTabs: Array<{ id: DocumentSubTab; label: string; icon: React.ReactNode }> = [
    { id: 'slip', label: 'Slip Gaji', icon: <Banknote className="w-4 h-4" /> },
    { id: 'pkwt', label: 'PKO / PKWT', icon: <FileBadge2 className="w-4 h-4" /> },
  ];

  return (
    <div className="space-y-5">
      {/* Segmented Sub-Tab Bar */}
      <div className="no-print rounded-2xl bg-white p-1.5 shadow-sm border border-slate-200/80 grid grid-cols-2 gap-1.5">
        {subTabs.map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChangeSubTab(tab.id)}
              className={`h-11 rounded-xl px-3 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#0B2453] text-white shadow-xs'
                  : 'sbm-subnav-tab'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: SLIP GAJI */}
      {activeSubTab === 'slip' && (
        <section className="rounded-3xl bg-white p-5 sm:p-7 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/70 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <SbumBadgeIcon className="w-11 h-11" />
              <div>
                <h1 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                  Slip Gaji Karyawan
                </h1>
                <p className="text-xs text-slate-500">
                  PT Sinar Bunga Mas &bull; Periode {payslip.periodLabel}
                  {payslip.periodRangeLabel ? ` (${payslip.periodRangeLabel})` : ''}
                </p>
              </div>
            </div>

            <div className="no-print flex items-center gap-2">
              <select
                aria-label="Pilih periode slip gaji"
                value={selectedPeriod.key}
                onChange={(e) => setSelectedPeriodKey(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
              >
                {payslipPeriods.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => window.print()}
                className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak / PDF</span>
              </button>
            </div>
          </div>

          {/* Employee Summary */}
          {(payslip.payoutStatus === 'resign_hold' || payslip.payoutStatus === 'batal_join') && (
            <div className="rounded-2xl bg-amber-50 border border-amber-300 px-4 py-3 text-xs font-semibold text-amber-900">
              Status Pencairan: <strong>{PAYOUT_STATUS_LABELS[payslip.payoutStatus]}</strong>.
              Silakan hubungi Admin HRD untuk informasi pencairan gaji.
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-2xl bg-[#F8FAFD] border border-slate-200/70 p-4 text-xs">
            <div>
              <div className="text-slate-500">Nama</div>
              <div className="font-bold text-[#0B2453] mt-0.5">{currentUser.name}</div>
            </div>
            <div>
              <div className="text-slate-500">NIK / ID</div>
              <div className="font-mono font-bold text-[#0B2453] mt-0.5">{currentUser.nik}</div>
            </div>
            <div>
              <div className="text-slate-500">Jabatan / Divisi</div>
              <div className="font-bold text-[#0B2453] mt-0.5">
                {currentUser.position} ({currentUser.division})
              </div>
            </div>
            <div>
              <div className="text-slate-500">Kehadiran &amp; Tarif</div>
              <div className="font-mono font-bold text-[#0B2453] mt-0.5 tabular-nums">
                {payslip.attendanceDays}/{payslip.workDaysTarget} hari ({formatRupiah(payslip.dailyBaseRate)}/hadir) &bull; Lembur {payslip.overtimeHours}j
              </div>
            </div>
          </div>

          {/* Earnings & Deductions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-200/80 p-4 space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-emerald-700">
                Penerimaan (Earnings)
              </h2>
              <div className="space-y-2 text-xs sm:text-sm">
                {payslip.earnings.map((line, idx) => (
                  <div key={`${line.code}-${idx}`} className="flex justify-between gap-3">
                    <span className="text-slate-600">{line.label}</span>
                    <span className="font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                      {formatRupiah(line.amount)}
                    </span>
                  </div>
                ))}
                <div className="pt-2 border-t border-slate-200 flex justify-between font-extrabold text-[#0B2453]">
                  <span>Total Penerimaan</span>
                  <span className="font-mono tabular-nums">{formatRupiah(payslip.grossPay)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 p-4 space-y-2.5">
              <h2 className="text-xs font-extrabold uppercase tracking-wide text-rose-700">
                Potongan (Deductions)
              </h2>
              <div className="space-y-2 text-xs sm:text-sm">
                {payslip.deductions.length === 0 ? (
                  <p className="text-xs text-slate-500">Tidak ada potongan pada periode ini.</p>
                ) : (
                  payslip.deductions.map((line) => (
                    <div key={line.code} className="flex justify-between gap-3">
                      <span className="text-slate-600">{line.label}</span>
                      <span className="font-mono font-bold text-rose-700 tabular-nums whitespace-nowrap">
                        −{formatRupiah(line.amount)}
                      </span>
                    </div>
                  ))
                )}
                <div className="pt-2 border-t border-slate-200 flex justify-between font-extrabold text-rose-700">
                  <span>Total Potongan</span>
                  <span className="font-mono tabular-nums">
                    {formatRupiah(payslip.totalDeductions)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Take Home Pay Banner */}
          <div className="rounded-2xl bg-gradient-to-r from-[#0B2453] to-[#163A7A] p-5 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b-4 border-[#C69214]">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-amber-200">
                Take Home Pay (Gaji Bersih Diterima)
              </div>
              <div className="text-[11px] text-slate-200">
                Transfer Payroll Otomatis &bull; PT Sinar Bunga Mas
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#F5D36C]">
              {formatRupiah(payslip.netPay)}
            </div>
          </div>
        </section>
      )}

      {/* TAB 2: PKO / PKWT CONTRACT */}
      {activeSubTab === 'pkwt' && (
        <section className="rounded-3xl bg-white p-5 sm:p-7 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/70 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Dokumen Perjanjian Kerja ({currentUser.contractType})
              </h1>
              <p className="text-xs text-slate-500">{contractDoc.contractNumber}</p>
            </div>
            <div className="no-print flex flex-wrap items-center gap-2">
              {currentUser.role === 'hrd' && onOpenAdminContractManager && (
                <button
                  type="button"
                  onClick={onOpenAdminContractManager}
                  className="h-10 px-4 rounded-xl border border-[#C69214] bg-[#FFFBEB] hover:bg-[#FCEEC5] text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-4 h-4 text-[#C69214]" />
                  <span>Edit PKO/PKWT Karyawan</span>
                </button>
              )}
              {!currentUser.contractSigned && (
                <button
                  type="button"
                  disabled={signing}
                  onClick={() => void handleSignContract()}
                  className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <PenTool className="w-4 h-4" />
                  <span>{signing ? 'Menyimpan...' : 'Tanda Tangani Digital'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>Cetak Kontrak</span>
              </button>
            </div>
          </div>

          {signError && (
            <div className="no-print rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
              {signError}
            </div>
          )}

          {/* Pengingat cek TTD: hanya tampil selama kontrak belum ditandatangani. */}
          {!currentUser.contractSigned && (
            <div className="no-print grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div
                className={`rounded-2xl border px-3.5 py-2.5 text-xs ${
                  employeeContracts[currentUser.uid]
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <div className="font-extrabold flex items-center gap-1.5">
                  <FileBadge2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {employeeContracts[currentUser.uid]
                      ? 'Sudah Diperiksa HRD'
                      : 'Belum Diperiksa HRD'}
                  </span>
                </div>
                <p className="mt-0.5 font-semibold opacity-90">
                  {employeeContracts[currentUser.uid]
                    ? 'Isi perjanjian sudah ditetapkan HRD. Cek apakah isinya sudah sesuai sebelum menandatangani.'
                    : 'Isi perjanjian masih memakai template bawaan dan belum ditetapkan HRD.'}
                </p>
              </div>
              <div className="rounded-2xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900">
                <div className="font-extrabold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#C69214]" />
                  <span>Cek: Apakah Sudah Ditandatangani?</span>
                </div>
                <p className="mt-0.5 font-semibold opacity-90">
                  Dokumen ini belum bertanda tangan digital. Tekan &ldquo;Tanda Tangani
                  Digital&rdquo; setelah isinya dipastikan benar.
                </p>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 bg-[#FAFBFD] p-5 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <div className="text-center pb-3 border-b border-slate-200">
              <div className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                {contractTypeFullLabel(currentUser.contractType)}
              </div>
              <div className="text-xs font-semibold text-[#9A6F0B]">
                PT SINAR BUNGA MAS — ONE STOP BUSINESS SERVICES
              </div>
            </div>

            <p>{contractDoc.introText}</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white rounded-xl border border-slate-200 p-4 text-xs">
              <div>
                <span className="text-slate-500">Nama Lengkap:</span>{' '}
                <strong className="text-[#0B2453]">{currentUser.name}</strong>
              </div>
              <div>
                <span className="text-slate-500">NIK / ID Karyawan:</span>{' '}
                <strong className="font-mono text-[#0B2453]">{currentUser.nik}</strong>
              </div>
              <div>
                <span className="text-slate-500">Email Akun:</span>{' '}
                <strong className="text-[#0B2453]">{currentUser.email}</strong>
              </div>
              <div>
                <span className="text-slate-500">Jabatan / Divisi:</span>{' '}
                <strong className="text-[#0B2453]">
                  {currentUser.position} — {currentUser.division}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Shift Penempatan:</span>{' '}
                <strong className="text-[#0B2453]">
                  {shiftTemplateFor(currentUser.shiftCode, currentUser.division).label}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Masa Kontrak:</span>{' '}
                <strong className="font-mono text-[#0B2453]">
                  {currentUser.joinDate} s/d {currentUser.contractEnd}
                </strong>
              </div>
            </div>

            <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm">
              {contractDoc.clauses.map((clause, index) => (
                <li key={index}>{clause}</li>
              ))}
            </ol>

            {contractDoc.notes && (
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600">
                <strong className="text-[#0B2453]">Ketentuan Tambahan:</strong> {contractDoc.notes}
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#0B2453]">Status Tanda Tangan Digital</div>
                {currentUser.contractSigned ? (
                  <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Telah Ditandatangani secara elektronik ({currentUser.contractSignedAt || 'Tercatat'})
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-xs font-bold text-amber-700">
                    Menunggu tanda tangan elektronik karyawan.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      )}

    </div>
  );
}
