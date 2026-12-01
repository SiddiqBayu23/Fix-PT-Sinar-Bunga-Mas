import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  Plus,
  Save,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import type {
  OvertimeRateMode,
  PayrollPeriodMode,
  PayrollSettings,
  SalaryAcuanTemplate,
  WorkDaysTargetMode,
} from '../../types/hris';
import { EXCEL_MIME, buildPayrollRecapExcel, downloadTextFile } from '../../utils/exportUtils';
import {
  DEFAULT_ACUAN_GAJI_TEMPLATES,
  PAYOUT_STATUS_LABELS,
  buildOutsourcingPayrollPreset,
  buildRecentPayslipPeriods,
  calculatePayslip,
  formatRupiah,
  formatThousands,
  mergePayrollSettings,
  resolvePayrollPeriodRange,
} from '../../utils/hrisLogic';
import { AdminUserPayrollDetailPage } from './AdminUserPayrollDetailPage';

interface AdminPayrollPanelProps {
  onShowToast: (message: string) => void;
}

/**
 * Halaman Daftar Slip Gaji Admin: menampilkan seluruh karyawan dengan gaji per
 * absen, kehadiran, lembur, potongan BPJS, dan total yang harus dibayarkan.
 * Klik salah satu user membuka halaman detail khusus user tersebut.
 */
export function AdminPayrollPanel({ onShowToast }: AdminPayrollPanelProps) {
  const {
    employees,
    divisions,
    attendance,
    overtimes,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    updatePayrollSettings,
    wibNow,
  } = useHris();

  const mergedSettings = useMemo(() => mergePayrollSettings(payrollSettings), [payrollSettings]);

  const periods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month, 12),
    [wibNow.year, wibNow.month]
  );
  const [selectedPeriodKey, setSelectedPeriodKey] = useState(periods[0].key);
  const selectedPeriod =
    periods.find((p) => p.key === selectedPeriodKey) ?? {
      key: wibNow.periodKey,
      label: wibNow.periodLabel,
    };

  const periodRange = useMemo(
    () => resolvePayrollPeriodRange(selectedPeriod.key, selectedPeriod.label, mergedSettings),
    [selectedPeriod.key, selectedPeriod.label, mergedSettings]
  );

  const [showGlobalSettings, setShowGlobalSettings] = useState(false);
  const [periodMode, setPeriodMode] = useState<PayrollPeriodMode>(mergedSettings.periodMode ?? 'calendar');
  const [cutoffDayInput, setCutoffDayInput] = useState(String(mergedSettings.cutoffStartDay ?? 18));
  const [workDaysMode, setWorkDaysMode] = useState<WorkDaysTargetMode>(
    mergedSettings.workDaysTargetMode ?? 'fixed'
  );
  const [defaultWorkDaysInput, setDefaultWorkDaysInput] = useState(
    String(mergedSettings.defaultWorkDaysTarget ?? 26)
  );
  const [holidaysInput, setHolidaysInput] = useState(String(mergedSettings.holidaysCount ?? 0));
  const [capAtTarget, setCapAtTarget] = useState(mergedSettings.capAtTargetDays ?? true);
  const [excludeRejected, setExcludeRejected] = useState(
    mergedSettings.excludeRejectedAttendance ?? true
  );
  const [requireValidated, setRequireValidated] = useState(
    mergedSettings.requireValidatedAttendance ?? false
  );
  const [requireClockOut, setRequireClockOut] = useState(
    mergedSettings.requireClockOutForPay ?? false
  );
  const [globalBpjsKesPct, setGlobalBpjsKesPct] = useState(
    String(Number((mergedSettings.bpjsKesehatanRate * 100).toFixed(2)))
  );
  const [globalBpjsTkPct, setGlobalBpjsTkPct] = useState(
    String(Number((mergedSettings.bpjsKetenagakerjaanRate * 100).toFixed(2)))
  );
  const [globalPph21Pct, setGlobalPph21Pct] = useState(
    String(Number(((mergedSettings.pph21Rate ?? 0) * 100).toFixed(2)))
  );
  const [globalLateRp, setGlobalLateRp] = useState(String(mergedSettings.lateDeductionPerMinute));
  const [globalOtMode, setGlobalOtMode] = useState<OvertimeRateMode>(
    mergedSettings.overtimeRateMode
  );
  const [globalOtMult, setGlobalOtMult] = useState(String(mergedSettings.overtimeHourlyMultiplier));
  const [globalOtSession, setGlobalOtSession] = useState(String(mergedSettings.overtimeSessionRate));
  const [templates, setTemplates] = useState<SalaryAcuanTemplate[]>(
    mergedSettings.salaryTemplates ?? DEFAULT_ACUAN_GAJI_TEMPLATES
  );
  const [newTplName, setNewTplName] = useState('');
  const [newTplBranch, setNewTplBranch] = useState('');
  const [newTplBase, setNewTplBase] = useState('2400000');
  const [newTplMeal, setNewTplMeal] = useState('0');
  const [newTplPos, setNewTplPos] = useState('0');
  const [newTplBpjsBase, setNewTplBpjsBase] = useState('1000000');
  const [savingGlobal, setSavingGlobal] = useState(false);

  useEffect(() => {
    setPeriodMode(mergedSettings.periodMode ?? 'calendar');
    setCutoffDayInput(String(mergedSettings.cutoffStartDay ?? 18));
    setWorkDaysMode(mergedSettings.workDaysTargetMode ?? 'fixed');
    setDefaultWorkDaysInput(String(mergedSettings.defaultWorkDaysTarget ?? 26));
    setHolidaysInput(String(mergedSettings.holidaysCount ?? 0));
    setCapAtTarget(mergedSettings.capAtTargetDays ?? true);
    setExcludeRejected(mergedSettings.excludeRejectedAttendance ?? true);
    setRequireValidated(mergedSettings.requireValidatedAttendance ?? false);
    setRequireClockOut(mergedSettings.requireClockOutForPay ?? false);
    setGlobalBpjsKesPct(String(Number((mergedSettings.bpjsKesehatanRate * 100).toFixed(2))));
    setGlobalBpjsTkPct(String(Number((mergedSettings.bpjsKetenagakerjaanRate * 100).toFixed(2))));
    setGlobalPph21Pct(String(Number(((mergedSettings.pph21Rate ?? 0) * 100).toFixed(2))));
    setGlobalLateRp(String(mergedSettings.lateDeductionPerMinute));
    setGlobalOtMode(mergedSettings.overtimeRateMode);
    setGlobalOtMult(String(mergedSettings.overtimeHourlyMultiplier));
    setGlobalOtSession(String(mergedSettings.overtimeSessionRate));
    setTemplates(mergedSettings.salaryTemplates ?? DEFAULT_ACUAN_GAJI_TEMPLATES);
  }, [mergedSettings]);

  const draftPreviewRange = useMemo(
    () =>
      resolvePayrollPeriodRange(selectedPeriod.key, selectedPeriod.label, {
        periodMode,
        cutoffStartDay: Math.min(28, Math.max(1, Number(cutoffDayInput) || 18)),
        holidaysCount: Math.max(0, Number(holidaysInput) || 0),
      }),
    [selectedPeriod.key, selectedPeriod.label, periodMode, cutoffDayInput, holidaysInput]
  );

  const handleSaveGlobalRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingGlobal) return;
    setSavingGlobal(true);
    const patch: Partial<PayrollSettings> = {
      periodMode,
      cutoffStartDay: Math.min(28, Math.max(1, Math.round(Number(cutoffDayInput) || 18))),
      workDaysTargetMode: workDaysMode,
      defaultWorkDaysTarget: Math.min(
        31,
        Math.max(1, Math.round(Number(defaultWorkDaysInput) || 26))
      ),
      holidaysCount: Math.min(15, Math.max(0, Math.round(Number(holidaysInput) || 0))),
      capAtTargetDays: capAtTarget,
      excludeRejectedAttendance: excludeRejected,
      requireValidatedAttendance: requireValidated,
      requireClockOutForPay: requireClockOut,
      bpjsKesehatanRate: Math.min(1, Math.max(0, (Number(globalBpjsKesPct) || 0) / 100)),
      bpjsKetenagakerjaanRate: Math.min(1, Math.max(0, (Number(globalBpjsTkPct) || 0) / 100)),
      pph21Rate: Math.min(1, Math.max(0, (Number(globalPph21Pct) || 0) / 100)),
      lateDeductionPerMinute: Math.max(0, Math.round(Number(globalLateRp.replace(/[^0-9]/g, '')) || 0)),
      overtimeRateMode: globalOtMode,
      overtimeHourlyMultiplier: Math.min(10, Math.max(0, Number(globalOtMult) || 1.5)),
      overtimeSessionRate: Math.max(0, Math.round(Number(globalOtSession.replace(/[^0-9]/g, '')) || 0)),
      salaryTemplates: templates,
    };
    const res = await updatePayrollSettings(patch);
    setSavingGlobal(false);
    if (!res.ok) {
      onShowToast(res.error ?? 'Gagal menyimpan pengaturan payroll global.');
      return;
    }
    onShowToast('Aturan Payroll Global & Acuan Gaji disimpan (otomatis berlaku untuk Admin & Slip Karyawan).');
  };

  const handleApplyOutsourcingPreset = async () => {
    const preset = buildOutsourcingPayrollPreset(mergedSettings);
    const res = await updatePayrollSettings(preset);
    if (!res.ok) {
      onShowToast(res.error ?? 'Gagal menerapkan preset outsourcing.');
      return;
    }
    onShowToast(
      'Standar Project Nexa diterapkan: Cut-Off Tgl 18–17, 6 HK Senin–Sabtu, Cap 100%, Bebas Denda Telat.'
    );
  };

  const handleAddTemplate = () => {
    const cleanName = newTplName.trim();
    if (cleanName.length < 2) {
      onShowToast('Nama template Acuan Gaji minimal 2 karakter.');
      return;
    }
    const item: SalaryAcuanTemplate = {
      id: `acuan_${Date.now()}`,
      name: cleanName,
      branch: newTplBranch.trim() || 'Umum',
      baseSalary: Math.max(0, Math.round(Number(newTplBase.replace(/[^0-9]/g, '')) || 0)),
      mealAllowance: Math.max(0, Math.round(Number(newTplMeal.replace(/[^0-9]/g, '')) || 0)),
      positionAllowance: Math.max(0, Math.round(Number(newTplPos.replace(/[^0-9]/g, '')) || 0)),
      bpjsBaseAmount: Math.max(0, Math.round(Number(newTplBpjsBase.replace(/[^0-9]/g, '')) || 0)),
      employeeBpjsKesRate: Number(newTplMeal.replace(/[^0-9]/g, '')) > 0 ? 0.01 : 0,
      employeeBpjsTkRate: Number(newTplMeal.replace(/[^0-9]/g, '')) > 0 ? 0.03 : 0,
      employerBpjsActive: Number(newTplMeal.replace(/[^0-9]/g, '')) > 0,
      bpjsBpuAmount: Number(newTplMeal.replace(/[^0-9]/g, '')) > 0 ? 0 : 16800,
    };
    setTemplates((prev) => [...prev, item]);
    setNewTplName('');
    setNewTplBranch('');
  };

  const [search, setSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'inactive'>('active');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);

  const selectedEmployee = selectedUid
    ? employees.find((emp) => emp.uid === selectedUid) ?? null
    : null;

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (statusFilter === 'active' && !emp.active) return false;
        if (statusFilter === 'inactive' && emp.active) return false;
        if (divisionFilter !== 'ALL' && emp.division !== divisionFilter) return false;
        if (!q) return true;
        return (
          emp.name.toLowerCase().includes(q) ||
          emp.nik.toLowerCase().includes(q) ||
          emp.position.toLowerCase().includes(q) ||
          emp.division.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, search, divisionFilter, statusFilter]);

  const rowsWithSlip = useMemo(() => {
    return filteredEmployees.map((emp) => ({
      emp,
      slip: calculatePayslip(
        emp,
        selectedPeriod.key,
        selectedPeriod.label,
        attendance,
        overtimes,
        payslipComponents,
        payrollSettings,
        userPayrollConfigs[emp.uid]
      ),
    }));
  }, [
    filteredEmployees,
    selectedPeriod.key,
    selectedPeriod.label,
    attendance,
    overtimes,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
  ]);

  const totals = useMemo(() => {
    return rowsWithSlip.reduce(
      (acc, { slip }) => {
        acc.attendancePay +=
          slip.earnedBasePay + slip.earnedPositionAllowance + slip.earnedMealAllowance;
        acc.overtimePay += slip.overtimePay;
        acc.deductions += slip.totalDeductions;
        acc.netPay += slip.netPay;
        return acc;
      },
      { attendancePay: 0, overtimePay: 0, deductions: 0, netPay: 0 }
    );
  }, [rowsWithSlip]);

  if (selectedEmployee) {
    return (
      <AdminUserPayrollDetailPage
        employee={selectedEmployee}
        initialPeriodKey={selectedPeriod.key}
        onBack={() => setSelectedUid(null)}
        onShowToast={onShowToast}
      />
    );
  }

  const handleExportRecap = () => {
    const xml = buildPayrollRecapExcel(
      filteredEmployees,
      selectedPeriod.key,
      selectedPeriod.label,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs
    );
    downloadTextFile(`rekap-gaji-sbum-${selectedPeriod.key}.xls`, xml, EXCEL_MIME);
    onShowToast(
      `Rekap gaji periode ${selectedPeriod.label} (${filteredEmployees.length} karyawan) diunduh.`
    );
  };

  return (
    <div className="space-y-5">
      {/* Header & Ringkasan Total yang Harus Dibayarkan */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
              <Wallet className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Slip Gaji &amp; Pembayaran Per Karyawan
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Periode: <strong className="text-[#0B2453]">{periodRange.rangeLabel}</strong> &bull;
                Mode:{' '}
                <strong>
                  {mergedSettings.periodMode === 'cutoff'
                    ? `Cut-Off Tgl ${mergedSettings.cutoffStartDay ?? 18}`
                    : 'Bulan Kalender'}
                </strong>{' '}
                &bull; Standar:{' '}
                <strong>
                  {mergedSettings.workDaysTargetMode === 'sixDaySchedule'
                    ? `${periodRange.standardSixDayWorkDays} HK (6 Hari Kerja)`
                    : `${mergedSettings.defaultWorkDaysTarget ?? 26} HK`}
                </strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Pilih periode slip gaji"
              value={selectedPeriod.key}
              onChange={(e) => setSelectedPeriodKey(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
            >
              {periods.map((p) => (
                <option key={p.key} value={p.key}>
                  Periode: {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowGlobalSettings((v) => !v)}
              className={`h-10 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                showGlobalSettings
                  ? 'bg-[#0B2453] text-white border-[#0B2453]'
                  : 'bg-[#EEF3FA] text-[#0B2453] border-slate-200 hover:bg-[#DDE7F6]'
              }`}
            >
              <Settings2 className="w-4 h-4" />
              <span>Atur Aturan &amp; Cut-Off</span>
              {showGlobalSettings ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleExportRecap}
              className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs hover:brightness-105 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export Rekap Excel</span>
            </button>
          </div>
        </div>

        {/* Panel Pengaturan Aturan Payroll & Acuan Gaji (Admin-editable) */}
        {showGlobalSettings && (
          <form
            onSubmit={handleSaveGlobalRules}
            className="rounded-2xl border border-[#C69214]/40 bg-[#FFFDF7] p-4 sm:p-5 space-y-4"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-amber-200/70 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-[#0B2453]">
                  Pengaturan Global Slip Gaji, Cut-Off &amp; Master Acuan Gaji
                </h3>
                <p className="text-[11px] text-slate-600">
                  Seluruh perubahan di sini langsung berlaku pada Slip Gaji Admin, Slip Gaji Karyawan, dan perhitungan Invoice.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleApplyOutsourcingPreset()}
                className="h-9 px-3.5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#F4CE6A]" />
                <span>Terapkan Standar Nexa (Cut-Off 18–17)</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Mode Periode Slip</span>
                <select
                  value={periodMode}
                  onChange={(e) => setPeriodMode(e.target.value as PayrollPeriodMode)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-[#0B2453]"
                >
                  <option value="calendar">Bulan Kalender (1–Akhir)</option>
                  <option value="cutoff">Cut-Off Custom (Tgl 18–17)</option>
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Tanggal Mulai Cut-Off</span>
                <input
                  type="number"
                  min={1}
                  max={28}
                  disabled={periodMode !== 'cutoff'}
                  value={cutoffDayInput}
                  onChange={(e) => setCutoffDayInput(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold disabled:bg-slate-100"
                />
                <span className="text-[10px] text-slate-500 block">
                  Rentang: {draftPreviewRange.rangeLabel}
                </span>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Target Hari Kerja</span>
                <select
                  value={workDaysMode}
                  onChange={(e) => setWorkDaysMode(e.target.value as WorkDaysTargetMode)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-[#0B2453]"
                >
                  <option value="fixed">Tetap ({defaultWorkDaysInput} hari)</option>
                  <option value="sixDaySchedule">
                    Otomatis 6 HK (Senin–Sabtu = {draftPreviewRange.standardSixDayWorkDays} hr)
                  </option>
                </select>
              </label>

              {workDaysMode === 'sixDaySchedule' ? (
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600">Libur Nasional Periode Ini</span>
                  <input
                    type="number"
                    min={0}
                    max={15}
                    value={holidaysInput}
                    onChange={(e) => setHolidaysInput(e.target.value)}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold"
                  />
                </label>
              ) : (
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600">Target Hari Kerja Default</span>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={defaultWorkDaysInput}
                    onChange={(e) => setDefaultWorkDaysInput(e.target.value)}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold"
                  />
                </label>
              )}
            </div>

            {/* Default BPJS, PPh 21, Telat & Lembur */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Default BPJS Kes (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={globalBpjsKesPct}
                  onChange={(e) => setGlobalBpjsKesPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Default BPJS TK (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={globalBpjsTkPct}
                  onChange={(e) => setGlobalBpjsTkPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Default PPh 21 (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={globalPph21Pct}
                  onChange={(e) => setGlobalPph21Pct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Denda Telat (Rp/mnt)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(globalLateRp)}
                  onChange={(e) => setGlobalLateRp(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Mode Lembur</span>
                <select
                  value={globalOtMode}
                  onChange={(e) => setGlobalOtMode(e.target.value as OvertimeRateMode)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2 text-xs font-bold"
                >
                  <option value="perJam">Per Jam</option>
                  <option value="perSesi">Per Sesi</option>
                </select>
              </label>
              {globalOtMode === 'perJam' ? (
                <label className="block space-y-1 col-span-2">
                  <span className="text-[11px] font-bold text-slate-600">Pengali Lembur / Jam (× Gapok/173)</span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={globalOtMult}
                    onChange={(e) => setGlobalOtMult(e.target.value)}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                  />
                </label>
              ) : (
                <label className="block space-y-1 col-span-2">
                  <span className="text-[11px] font-bold text-slate-600">Tarif Lembur / Sesi (Rp)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatThousands(globalOtSession)}
                    onChange={(e) => setGlobalOtSession(e.target.value.replace(/[^0-9]/g, ''))}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                  />
                </label>
              )}
            </div>

            {/* Checkboxes aturan kehadiran */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <label className="flex items-center gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={capAtTarget}
                  onChange={(e) => setCapAtTarget(e.target.checked)}
                  className="w-4 h-4 accent-[#0B2453]"
                />
                <span className="font-semibold text-[#0B2453]">Batasi Maks. 100% (MIN)</span>
              </label>
              <label className="flex items-center gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeRejected}
                  onChange={(e) => setExcludeRejected(e.target.checked)}
                  className="w-4 h-4 accent-[#0B2453]"
                />
                <span className="font-semibold text-[#0B2453]">Abaikan Absen Ditolak HRD</span>
              </label>
              <label className="flex items-center gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireValidated}
                  onChange={(e) => setRequireValidated(e.target.checked)}
                  className="w-4 h-4 accent-[#0B2453]"
                />
                <span className="font-semibold text-[#0B2453]">Wajib Validasi HRD</span>
              </label>
              <label className="flex items-center gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireClockOut}
                  onChange={(e) => setRequireClockOut(e.target.checked)}
                  className="w-4 h-4 accent-[#0B2453]"
                />
                <span className="font-semibold text-[#0B2453]">Wajib Absen Pulang</span>
              </label>
            </div>

            {/* Master Acuan Gaji */}
            <div className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-extrabold text-[#0B2453]">
                  Master Acuan Gaji (Jabatan &amp; Wilayah) — {templates.length} template
                </div>
              </div>
              <div className="overflow-x-auto max-h-52 overflow-y-auto">
                <table className="w-full min-w-[640px] text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 pr-2">Nama Jabatan</th>
                      <th className="py-1.5 pr-2">Wilayah</th>
                      <th className="py-1.5 pr-2 text-right">Gapok / BOS</th>
                      <th className="py-1.5 pr-2 text-right">Uang Makan</th>
                      <th className="py-1.5 pr-2 text-right">Tunj. Jabatan</th>
                      <th className="py-1.5 pr-2 text-right">Dasar BPJS</th>
                      <th className="py-1.5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {templates.map((tpl) => (
                      <tr key={tpl.id}>
                        <td className="py-1.5 pr-2 font-bold text-[#0B2453]">{tpl.name}</td>
                        <td className="py-1.5 pr-2 text-slate-600">{tpl.branch}</td>
                        <td className="py-1.5 pr-2 text-right font-mono">{formatRupiah(tpl.baseSalary)}</td>
                        <td className="py-1.5 pr-2 text-right font-mono">{formatRupiah(tpl.mealAllowance)}</td>
                        <td className="py-1.5 pr-2 text-right font-mono">{formatRupiah(tpl.positionAllowance)}</td>
                        <td className="py-1.5 pr-2 text-right font-mono">{formatRupiah(tpl.bpjsBaseAmount)}</td>
                        <td className="py-1.5 text-right">
                          <button
                            type="button"
                            aria-label={`Hapus template ${tpl.name}`}
                            onClick={() => setTemplates((prev) => prev.filter((t) => t.id !== tpl.id))}
                            className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-7 gap-2 pt-2 border-t border-slate-100">
                <input
                  type="text"
                  placeholder="Nama (mis. DSE Kudus)"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  className="h-8 rounded-lg border border-slate-300 px-2 text-[11px] sm:col-span-2"
                />
                <input
                  type="text"
                  placeholder="Wilayah"
                  value={newTplBranch}
                  onChange={(e) => setNewTplBranch(e.target.value)}
                  className="h-8 rounded-lg border border-slate-300 px-2 text-[11px]"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Gapok"
                  value={formatThousands(newTplBase)}
                  onChange={(e) => setNewTplBase(e.target.value.replace(/[^0-9]/g, ''))}
                  className="h-8 rounded-lg border border-slate-300 px-2 text-[11px] font-mono"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Makan"
                  value={formatThousands(newTplMeal)}
                  onChange={(e) => setNewTplMeal(e.target.value.replace(/[^0-9]/g, ''))}
                  className="h-8 rounded-lg border border-slate-300 px-2 text-[11px] font-mono"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Tunj. Jab"
                  value={formatThousands(newTplPos)}
                  onChange={(e) => setNewTplPos(e.target.value.replace(/[^0-9]/g, ''))}
                  className="h-8 rounded-lg border border-slate-300 px-2 text-[11px] font-mono"
                />
                <button
                  type="button"
                  onClick={handleAddTemplate}
                  className="h-8 px-2.5 rounded-lg bg-[#EEF3FA] hover:bg-[#DDE7F6] text-[#0B2453] text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah</span>
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingGlobal}
                className="h-10 px-5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4 text-[#F4CE6A]" />
                <span>{savingGlobal ? 'Menyimpan...' : 'Simpan Aturan Payroll Global'}</span>
              </button>
            </div>
          </form>
        )}

        {/* Kartu Ringkasan */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#FFF8E6] border border-[#F3D88B] p-3.5 col-span-2 lg:col-span-1">
            <div className="text-[11px] font-bold text-[#9B710D]">
              Total Harus Dibayarkan ({selectedPeriod.label})
            </div>
            <div className="mt-1 text-xl sm:text-2xl font-extrabold font-mono text-[#9B710D] tabular-nums truncate">
              {formatRupiah(totals.netPay)}
            </div>
            <div className="text-[11px] text-[#9B710D]/80 mt-0.5">
              Untuk {rowsWithSlip.length} karyawan
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#0B2453]" />
              <span>Gaji Kehadiran + Tunj.</span>
            </div>
            <div className="mt-1 text-base sm:text-xl font-extrabold font-mono text-[#0B2453] tabular-nums truncate">
              {formatRupiah(totals.attendancePay)}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Total Insentif Lembur</div>
            <div className="mt-1 text-base sm:text-xl font-extrabold font-mono text-emerald-700 tabular-nums truncate">
              +{formatRupiah(totals.overtimePay)}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Total Potongan (BPJS &amp; Telat)
            </div>
            <div className="mt-1 text-base sm:text-xl font-extrabold font-mono text-rose-700 tabular-nums truncate">
              −{formatRupiah(totals.deductions)}
            </div>
          </div>
        </div>

        {/* Filter Pencarian */}
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Cari nama, NIK, jabatan, atau divisi karyawan..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
            />
          </div>
          <select
            aria-label="Filter divisi gaji"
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
          <select
            aria-label="Filter status karyawan"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'active' | 'all' | 'inactive')}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453]"
          >
            <option value="active">Karyawan Aktif</option>
            <option value="all">Semua Status</option>
            <option value="inactive">Non-Aktif</option>
          </select>
        </div>
      </section>

      {/* Daftar User — Klik Detail untuk Membuka Halaman Penggajian User */}
      {rowsWithSlip.length === 0 ? (
        <section className="rounded-3xl bg-white p-8 border border-slate-200/80 text-center text-sm text-slate-500">
          Tidak ada karyawan yang sesuai dengan filter saat ini.
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {rowsWithSlip.map(({ emp, slip }) => (
            <button
              key={emp.uid}
              type="button"
              onClick={() => setSelectedUid(emp.uid)}
              className="text-left rounded-3xl bg-white p-4 sm:p-5 border border-slate-200/80 hover:border-[#C69214] shadow-xs transition-all cursor-pointer space-y-3.5 group"
            >
              {/* Header User */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <EmployeeAvatar
                    name={emp.name}
                    photoUrl={emp.photoUrl}
                    className="w-11 h-11"
                    textClassName="text-xs"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm sm:text-base font-extrabold text-[#0B2453] truncate">
                        {emp.name}
                      </span>
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {emp.nik}
                      </span>
                      {!emp.active && (
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                          Non-Aktif
                        </span>
                      )}
                      {slip.payoutStatus && slip.payoutStatus !== 'active' && (
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                          {PAYOUT_STATUS_LABELS[slip.payoutStatus]}
                        </span>
                      )}
                      {userPayrollConfigs[emp.uid]?.employerBpjsActive && (
                        <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          BPJS Perush.
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 truncate mt-0.5">
                      {emp.position} &bull; {emp.division}
                    </div>
                  </div>
                </div>

                <span className="shrink-0 h-8 px-2.5 rounded-xl bg-[#EEF3FA] group-hover:bg-[#0B2453] text-[#0B2453] group-hover:text-white text-[11px] font-extrabold inline-flex items-center gap-1 transition-colors">
                  <span>Detail</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              </div>

              {/* Ringkasan Angka Per User */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                <div className="rounded-xl bg-[#F9FBFE] border border-slate-200/70 p-2.5">
                  <div className="text-slate-500">Gaji / Absen</div>
                  <div className="font-mono font-extrabold text-[#0B2453] mt-0.5 truncate">
                    {formatRupiah(slip.dailyBaseRate)}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    /{slip.workDaysTarget}h ({formatRupiah(slip.baseSalary)})
                  </div>
                </div>

                <div className="rounded-xl bg-[#F9FBFE] border border-slate-200/70 p-2.5">
                  <div className="text-slate-500">Hadir</div>
                  <div className="font-mono font-extrabold text-[#0B2453] mt-0.5">
                    {slip.attendanceDays} / {slip.workDaysTarget} hari
                  </div>
                  <div className="text-[10px] text-emerald-700 font-mono truncate">
                    {formatRupiah(slip.earnedBasePay)}
                  </div>
                </div>

                <div className="rounded-xl bg-[#F9FBFE] border border-slate-200/70 p-2.5">
                  <div className="text-slate-500">Lembur</div>
                  <div className="font-mono font-extrabold text-emerald-700 mt-0.5 truncate">
                    {slip.overtimePay > 0 ? `+${formatRupiah(slip.overtimePay)}` : 'Rp 0'}
                  </div>
                  <div className="text-[10px] text-slate-500">{slip.overtimeHours} jam</div>
                </div>

                <div className="rounded-xl bg-[#F9FBFE] border border-slate-200/70 p-2.5">
                  <div className="text-slate-500">Potongan</div>
                  <div className="font-mono font-extrabold text-rose-700 mt-0.5 truncate">
                    −{formatRupiah(slip.totalDeductions)}
                  </div>
                  <div className="text-[10px] text-slate-500">BPJS &amp; telat</div>
                </div>
              </div>

              {/* Footer: Total yang Harus Dibayarkan */}
              <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-600">
                  Total yang Harus Dibayarkan
                </span>
                <span className="text-base sm:text-lg font-extrabold font-mono text-[#0B2453] tabular-nums">
                  {formatRupiah(slip.netPay)}
                </span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
