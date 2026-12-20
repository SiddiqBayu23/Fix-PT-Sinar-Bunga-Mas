import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Printer,
  Timer,
  Users,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import {
  EXCEL_MIME,
  FULL_WORKBOOK_SHEET_COUNT,
  buildAttendanceExcel,
  buildEmployeesExcel,
  buildExcelWorkbookXml,
  buildExitClearancesExcel,
  buildFullJsonExport,
  buildLeavesExcel,
  buildOvertimesExcel,
  buildPayrollRecapExcel,
  buildSchedulesExcel,
  buildShiftSwapsExcel,
  downloadTextFile,
  type FullExportDataset,
} from '../../utils/exportUtils';
import { buildRecentPayslipPeriods, calculatePayslip, formatRupiah, PAYOUT_STATUS_LABELS } from '../../utils/hrisLogic';
import { loadPeriodIncomes } from '../../utils/periodIncomeStore';
import { loadPayrollPayouts } from '../../utils/payrollPayoutStore';
import type { EmployeePeriodIncome, PayrollPayout } from '../../types/hris';
import { usePayrollPayouts } from '../../shared/usePayrollPayout';
import { isR2StorageConfigured } from '../../utils/r2Storage';

interface ExportAllPanelProps {
  scope: 'all' | 'self';
  onExportDone?: (message: string) => void;
}


export function ExportAllPanel({ scope, onExportDone }: ExportAllPanelProps) {
  const {
    currentUser,
    employees,
    attendance,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    schedules,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    employeeContracts,
    wibNow,
    migrateExistingMediaToStorage,
  } = useHris();
  const exportPeriods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month + 1, 6),
    [wibNow.year, wibNow.month]
  );
  const [period, setPeriod] = useState(() => exportPeriods[0]);
  const [periodIncomes, setPeriodIncomes] = useState<EmployeePeriodIncome[]>([]);
  const {
    payouts: payrollPayouts,
    state: payrollPayoutLoad,
    error: payrollPayoutError,
    retry: retryPayrollPayouts,
  } = usePayrollPayouts(period.key);
  useEffect(() => {
    let active = true;
    loadPeriodIncomes(period.key)
      .then((rows) => {
        if (active) setPeriodIncomes(rows);
      })
      .catch(() => {
        if (active) setPeriodIncomes([]);
      });
    return () => {
      active = false;
    };
  }, [period.key]);
  const [lastExport, setLastExport] = useState<string | null>(null);
  const [migratingMedia, setMigratingMedia] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState<string | null>(null);

  const dataset = useMemo<FullExportDataset>(() => {
    const isSelf = scope === 'self' && currentUser;
    const scopedEmployees = isSelf ? [currentUser] : employees;
    const scopedAttendance = isSelf
      ? attendance.filter((a) => a.uid === currentUser.uid)
      : attendance;
    const scopedLeaves = isSelf ? leaves.filter((l) => l.uid === currentUser.uid) : leaves;
    const scopedOvertimes = isSelf
      ? overtimes.filter((o) => o.uid === currentUser.uid)
      : overtimes;
    const scopedShiftSwaps = isSelf
      ? shiftSwaps.filter((s) => s.uid === currentUser.uid)
      : shiftSwaps;
    const scopedExits = isSelf
      ? exitClearances.filter((e) => e.uid === currentUser.uid)
      : exitClearances;
    const scopedSchedules = isSelf
      ? schedules.filter((s) => s.uid === currentUser.uid)
      : schedules;

    return {
      exportedAtWib: `${wibNow.isoDate} ${wibNow.timeFull} WIB`,
      periodKey: period.key,
      periodLabel: period.label,
      scopeLabel: isSelf
        ? `Data Pribadi — ${currentUser.name} (${currentUser.nik})`
        : 'Seluruh Perusahaan (HRD PT Sinar Bunga Mas)',
      employees: scopedEmployees,
      attendance: scopedAttendance,
      leaves: scopedLeaves,
      overtimes: scopedOvertimes,
      shiftSwaps: scopedShiftSwaps,
      exitClearances: scopedExits,
      schedules: scopedSchedules,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodIncomes,
      payrollPayouts,
    };
  }, [
    attendance,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    periodIncomes,
    payrollPayouts,
    currentUser,
    employees,
    exitClearances,
    leaves,
    overtimes,
    period.key,
    period.label,
    schedules,
    scope,
    shiftSwaps,
    wibNow.isoDate,
    wibNow.timeFull,
  ]);

  const payrollPreview = useMemo(
    () =>
      dataset.employees.map((emp) => ({
        emp,
        slip: calculatePayslip(
          emp,
          dataset.periodKey,
          dataset.periodLabel,
          dataset.attendance,
          dataset.overtimes,
          payslipComponents,
          payrollSettings,
          userPayrollConfigs[emp.uid],
          periodIncomes,
          dataset.leaves
        ),
      })),
    [dataset, payslipComponents, payrollSettings, userPayrollConfigs, periodIncomes]
  );

  // Jumlah karyawan yang benar-benar dibayar periode ini + progres presensi periode berjalan.
  const paidPreviewCount = payrollPreview.filter(({ slip }) => slip.netPay > 0).length;
  const presenceSample = payrollPreview.find(({ emp }) => !emp.attendanceExempt)?.slip;

  const notify = (msg: string) => {
    setLastExport(msg);
    onExportDone?.(msg);
  };

  const prefix =
    scope === 'self' && currentUser ? `sbum-${currentUser.nik.toLowerCase()}` : 'sbum-semua';

  const freshFullExportDataset = async (): Promise<FullExportDataset | null> => {
    let freshPayouts: PayrollPayout[];
    try {
      freshPayouts = await loadPayrollPayouts(period.key, { fresh: true });
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Gagal memuat ulang status transfer sebelum ekspor.'
      );
      return null;
    }
    return { ...dataset, payrollPayouts: freshPayouts };
  };

  const handleExportAllExcel = async () => {
    const exportData = await freshFullExportDataset();
    if (!exportData) return;
    const xml = buildExcelWorkbookXml(exportData);
    const filename = `${prefix}-laporan-lengkap-${wibNow.isoDate}.xls`;
    downloadTextFile(filename, xml, EXCEL_MIME);
    notify(
      `Berhasil export semua hasil ke Excel (${filename} • ${FULL_WORKBOOK_SHEET_COUNT} sheet).`
    );
  };

  const handleExportAllJson = async () => {
    const exportData = await freshFullExportDataset();
    if (!exportData) return;
    const json = buildFullJsonExport(exportData);
    const filename = `${prefix}-backup-lengkap-${wibNow.isoDate}.json`;
    downloadTextFile(filename, json, 'application/json;charset=utf-8;');
    notify(`Berhasil export arsip lengkap JSON (${filename}).`);
  };

  const handlePrintPdf = () => {
    notify('Membuka dialog cetak / simpan PDF laporan lengkap...');
    window.print();
  };

  const individualModules: Array<{
    id: string;
    title: string;
    countLabel: string;
    description: string;
    icon: React.ReactNode;
    onExport: () => void;
  }> = [
    {
      id: 'absensi',
      title: 'Rekap Absensi',
      countLabel: `${dataset.attendance.length} catatan (seluruh periode)`,
      description: 'Jam masuk/pulang, GPS, verifikasi kamera live, dan status keterlambatan',
      icon: <ClipboardCheck className="w-4 h-4 text-[#0B2453]" />,
      onExport: () => {
        const file = `${prefix}-absensi-${wibNow.isoDate}.xls`;
        downloadTextFile(file, buildAttendanceExcel(dataset.attendance), EXCEL_MIME);
        notify(`Excel Rekap Absensi diunduh (${file}).`);
      },
    },
    {
      id: 'payroll',
      title: `Rekap Gaji (${period.label})`,
      countLabel: `${dataset.employees.length} karyawan`,
      description:
        'Gaji pokok, tunjangan, lembur disetujui, BPJS, potongan, Take Home Pay, status & nominal transfer',
      icon: <Banknote className="w-4 h-4 text-emerald-700" />,
      onExport: async () => {
        let freshPayouts: PayrollPayout[];
        try {
          freshPayouts = await loadPayrollPayouts(period.key, { fresh: true });
        } catch (err) {
          notify(
            err instanceof Error
              ? err.message
              : 'Gagal memuat ulang status transfer sebelum ekspor.'
          );
          return;
        }
        const file = `${prefix}-payroll-${period.key}.xls`;
        downloadTextFile(
          file,
          buildPayrollRecapExcel(
            dataset.employees,
            dataset.periodKey,
            dataset.periodLabel,
            dataset.attendance,
            dataset.overtimes,
            payslipComponents,
            payrollSettings,
            userPayrollConfigs,
            periodIncomes,
            freshPayouts,
            dataset.leaves
          ),
          EXCEL_MIME
        );
        notify(`Excel Rekap Gaji ${period.label} diunduh (${file}).`);
      },
    },
    {
      id: 'karyawan',
      title: 'Data Karyawan',
      countLabel: `${dataset.employees.length} profil`,
      description: 'NIK, email akun, jabatan, divisi, shift, kontrak PKO/PKWT, dan sisa cuti',
      icon: <Users className="w-4 h-4 text-[#0B2453]" />,
      onExport: () => {
        const file = `${prefix}-karyawan-${wibNow.isoDate}.xls`;
        downloadTextFile(
          file,
          buildEmployeesExcel(dataset.employees, undefined, undefined, employeeContracts),
          EXCEL_MIME
        );
        notify(`Excel Data Karyawan diunduh (${file}).`);
      },
    },
    {
      id: 'izin',
      title: 'Pengajuan Izin & Cuti',
      countLabel: `${dataset.leaves.length} pengajuan (seluruh periode)`,
      description: 'Cuti tahunan, izin sakit, rentang tanggal, alasan, dan status approval',
      icon: <FileText className="w-4 h-4 text-sky-700" />,
      onExport: () => {
        const file = `${prefix}-izin-cuti-${wibNow.isoDate}.xls`;
        downloadTextFile(file, buildLeavesExcel(dataset.leaves), EXCEL_MIME);
        notify(`Excel Izin & Cuti diunduh (${file}).`);
      },
    },
    {
      id: 'lembur',
      title: 'Pengajuan Lembur (SPL)',
      countLabel: `${dataset.overtimes.length} pengajuan (seluruh periode)`,
      description: 'Tanggal, jam lembur, durasi, estimasi insentif Rp, dan status',
      icon: <Timer className="w-4 h-4 text-indigo-700" />,
      onExport: () => {
        const file = `${prefix}-lembur-${wibNow.isoDate}.xls`;
        downloadTextFile(file, buildOvertimesExcel(dataset.overtimes), EXCEL_MIME);
        notify(`Excel Lembur diunduh (${file}).`);
      },
    },
    {
      id: 'shift',
      title: 'Tukar Shift & Jadwal',
      countLabel: `${dataset.shiftSwaps.length} tukar · ${dataset.schedules.length} jadwal (seluruh periode)`,
      description: 'Riwayat pengajuan tukar shift dan jadwal penugasan harian',
      icon: <CalendarDays className="w-4 h-4 text-amber-700" />,
      onExport: () => {
        const file = `${prefix}-tukar-shift-${wibNow.isoDate}.xls`;
        downloadTextFile(file, buildShiftSwapsExcel(dataset.shiftSwaps), EXCEL_MIME);
        const schFile = `${prefix}-jadwal-${wibNow.isoDate}.xls`;
        downloadTextFile(schFile, buildSchedulesExcel(dataset.schedules), EXCEL_MIME);
        notify(`Excel Tukar Shift & Jadwal diunduh.`);
      },
    },
    {
      id: 'exit',
      title: 'Exit Clearance',
      countLabel: `${dataset.exitClearances.length} dokumen (seluruh periode)`,
      description: 'Tanggal kerja terakhir, progres checklist departemen, dan status final',
      icon: <FileText className="w-4 h-4 text-rose-700" />,
      onExport: () => {
        const file = `${prefix}-exit-clearance-${wibNow.isoDate}.xls`;
        downloadTextFile(file, buildExitClearancesExcel(dataset.exitClearances), EXCEL_MIME);
        notify(`Excel Exit Clearance diunduh (${file}).`);
      },
    },
  ];

  return (
    <div className="space-y-5">
      {/* All-in-One Master Export Card */}
      <section
        aria-labelledby="export-all-heading"
        className="no-print rounded-3xl bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/80 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
              <h2
                id="export-all-heading"
                className="text-base sm:text-lg font-extrabold text-[#0B2453]"
              >
                {scope === 'all'
                  ? 'Export Semua Hasil & Laporan HRIS'
                  : 'Export Semua Data Pribadi Anda'}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Cakupan: <strong className="text-[#0B2453]">{dataset.scopeLabel}</strong> &bull;
              Siap dibuka di Microsoft Excel, Google Sheets, atau arsip PDF/JSON.
            </p>
          </div>

          <div className="no-print flex items-center gap-2 shrink-0">
            <label htmlFor="export-period-select" className="text-xs font-bold text-slate-600">
              Periode Gaji:
            </label>
            <select
              id="export-period-select"
              value={period.key}
              onChange={(e) => {
                const found = exportPeriods.find((p) => p.key === e.target.value);
                if (found) setPeriod(found);
              }}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
            >
              {exportPeriods.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 3 Primary All-in-One Export Actions */}
        <div className="no-print grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => void handleExportAllExcel()}
            title="Unduh laporan lengkap semua modul"
            className="h-12 px-4 rounded-2xl bg-gradient-to-r from-[#0B2453] to-[#163A7A] hover:brightness-110 text-white text-xs sm:text-sm font-extrabold shadow-md inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#F3CA62] shrink-0" />
            <span className="whitespace-nowrap">
              Export Semua (Excel {FULL_WORKBOOK_SHEET_COUNT} Sheet)
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportAllJson()}
            title="Unduh arsip JSON lengkap sebagai backup"
            className="h-12 px-4 rounded-2xl bg-gradient-to-r from-[#D4A424] to-[#A6760B] hover:brightness-105 text-white text-xs sm:text-sm font-extrabold shadow-md inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            <FileJson className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Export Semua (JSON Backup)</span>
          </button>

          <button
            type="button"
            onClick={handlePrintPdf}
            className="h-12 px-4 rounded-2xl border border-[#0B2453]/25 bg-[#F8FAFD] hover:bg-[#EEF4FC] text-[#0B2453] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Printer className="w-4 h-4 shrink-0" />
            <span className="whitespace-nowrap">Cetak / Simpan PDF</span>
          </button>
        </div>
        {payrollPayoutLoad !== 'ready' && (
          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-slate-500">
              {payrollPayoutLoad === 'error'
                ? 'Status transfer gaji gagal dimuat. Ekspor akan mencoba memuat ulang status transfer saat ditekan.'
                : 'Menunggu status transfer gaji. Ekspor tetap bisa ditekan dan akan memuat ulang saat berjalan.'}
            </p>
            {payrollPayoutLoad === 'error' && payrollPayoutError && (
              <p className="text-[11px] font-mono text-rose-700 break-words">
                {payrollPayoutError}
              </p>
            )}
          </div>
        )}
        {payrollPayoutLoad === 'ready' && (
          <p className="text-[11px] text-slate-500">
            Laporan lengkap memuat status, nominal, tanggal, referensi, dan pencatat transfer.
          </p>
        )}

        {lastExport && (
          <div
            role="status"
            data-testid="export-status-banner"
            className="no-print rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            <span>{lastExport}</span>
          </div>
        )}
      </section>

      {/* Per-Module Individual Excel Exports */}
      <section
        aria-label="Export Excel Per Modul"
        className="no-print rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
            Export Excel Per Kategori
          </h3>
          <span className="text-xs text-slate-500">SpreadsheetML &bull; .xls</span>
        </div>

        {payrollPayoutLoad !== 'ready' && (
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-[11px] font-semibold ${
              payrollPayoutLoad === 'error'
                ? 'border-rose-300 bg-rose-50 text-rose-900'
                : 'border-slate-300 bg-slate-50 text-slate-700'
            }`}
          >
            {payrollPayoutLoad === 'error'
              ? 'Status transfer gaji gagal dimuat. Ekspor Rekap Gaji akan mencoba memuat ulang status transfer saat ditekan.'
              : 'Memuat status transfer gaji. Ekspor tetap bisa ditekan dan akan memuat ulang saat berjalan.'}
            {payrollPayoutLoad === 'error' && (
              <button
                type="button"
                onClick={retryPayrollPayouts}
                className="ml-2 h-7 px-2.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 text-[10px] font-extrabold cursor-pointer"
              >
                Coba Lagi
              </button>
            )}
            {payrollPayoutLoad === 'error' && payrollPayoutError && (
              <p className="mt-1.5 font-mono text-[10px] font-normal break-words">
                {payrollPayoutError}
              </p>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {individualModules.map((mod) => (
            <div
              key={mod.id}
              className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] p-3.5 flex items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                  {mod.icon}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="text-xs sm:text-sm font-bold text-[#0B2453]">{mod.title}</span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      &bull; {mod.countLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">{mod.description}</p>
                </div>
              </div>

              <button
                type="button"
                aria-label={`Unduh Excel ${mod.title}`}
                onClick={mod.onExport}
                className="shrink-0 h-9 px-3 rounded-xl bg-white hover:bg-[#0B2453] hover:text-white border border-slate-200 text-[#0B2453] text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Excel</span>
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Printable Executive Summary */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
              Ringkasan Laporan Payroll &amp; Kehadiran ({dataset.periodLabel})
            </h3>
            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
              PT Sinar Bunga Mas &bull; Dicetak {dataset.exportedAtWib}
            </p>
            <p className="mt-1 text-[11px] text-slate-600">
              Dibayar <strong>{paidPreviewCount}</strong> dari {payrollPreview.length} karyawan
              {' • '}
              {presenceSample ? (
                <>
                  presensi tercatat <strong>{presenceSample.attendanceDays}</strong> dari{' '}
                  {presenceSample.workDaysTarget} hari kerja
                  {presenceSample.attendanceDays < presenceSample.workDaysTarget && (
                    <span className="ml-1 font-bold text-amber-700">(periode berjalan — angka masih parsial)</span>
                  )}
                </>
              ) : (
                'presensi periode ini belum ada'
              )}
            </p>
          </div>
          <div className="text-xs font-extrabold text-[#0B2453] font-mono tabular-nums">
            Total Take Home Pay:{' '}
            <span className="text-emerald-700">
              {formatRupiah(payrollPreview.reduce((sum, p) => sum + p.slip.netPay, 0))}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 whitespace-nowrap">NIK</th>
                <th className="py-2 pr-3 whitespace-nowrap">Nama &amp; Divisi</th>
                <th className="py-2 pr-3 text-right whitespace-nowrap">Hari Dibayar</th>
                <th className="py-2 pr-3 text-right whitespace-nowrap">Lembur</th>
                <th className="py-2 pr-3 text-right whitespace-nowrap">Potongan</th>
                <th className="py-2 text-right whitespace-nowrap">Take Home Pay</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payrollPreview.map(({ emp, slip }) => (
                <tr key={emp.uid}>
                  <td className="py-2.5 pr-3 font-mono font-bold text-[#0B2453] whitespace-nowrap">
                    {emp.nik}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span className="font-bold text-slate-900">{emp.name}</span>
                    <span className="text-slate-500"> &bull; {emp.division}</span>
                    {((slip.payoutStatus && slip.payoutStatus !== 'active') || emp.active === false) && (
                      <span className="ml-2 rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700 ring-1 ring-rose-200">
                        {slip.payoutStatus && slip.payoutStatus !== 'active'
                          ? PAYOUT_STATUS_LABELS[slip.payoutStatus]
                          : 'Nonaktif'}
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums whitespace-nowrap">
                    {slip.attendanceDays}/{slip.workDaysTarget} hr
                    {emp.attendanceExempt && (
                      <span className="ml-1 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 ring-1 ring-sky-200">
                        bebas absen
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                    {formatRupiah(slip.overtimePay)}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-rose-700 whitespace-nowrap">
                    {formatRupiah(slip.totalDeductions)}
                  </td>
                  <td className="py-2.5 text-right font-mono font-extrabold text-[#0B2453] tabular-nums whitespace-nowrap">
                    {formatRupiah(slip.netPay)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {scope === 'all' && isR2StorageConfigured() && (
        <section className="no-print rounded-3xl border border-amber-200/80 bg-gradient-to-br from-amber-50/70 via-white to-white p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                Migrasi Media Lama ke Cloudflare R2
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Memindahkan foto profil, scan KTP/KK, foto presensi, dan lampiran tugas yang masih
                berbentuk Base64 ke bucket privat Cloudflare R2.
              </p>
              {migrationProgress && (
                <p className="mt-2 text-xs font-semibold text-[#0B2453]">{migrationProgress}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                disabled={migratingMedia}
                onClick={async () => {
                  setMigratingMedia(true);
                  setMigrationProgress('Memeriksa data foto & dokumen...');
                  try {
                    const res = await migrateExistingMediaToStorage((msg) =>
                      setMigrationProgress(msg)
                    );
                    if (!res.ok) {
                      setMigrationProgress(res.error || 'Migrasi gagal.');
                    } else {
                      const summary = `Selesai: ${res.migrated} file dipindah ke Cloudflare R2, ${res.skipped} sudah dimigrasi, ${res.failed} gagal.`;
                      setMigrationProgress(summary);
                      onExportDone?.(summary);
                    }
                  } finally {
                    setMigratingMedia(false);
                  }
                }}
                className="rounded-xl bg-[#0B2453] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#133470] disabled:opacity-60"
              >
                {migratingMedia ? 'Memindahkan Media...' : 'Pindahkan Media Lama ke R2'}
              </button>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
