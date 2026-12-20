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
  EmployeePeriodIncome,
  OvertimeRateMode,
  PayrollPayout,
  PayrollPeriodMode,
  PayrollSettings,
  PeriodIncomeKind,
  SalaryAcuanTemplate,
  WorkDaysTargetMode,
} from '../../types/hris';
import {
  loadPeriodIncomes,
  removePeriodIncome,
  savePeriodIncome,
} from '../../utils/periodIncomeStore';
import { loadPayrollPayouts } from '../../utils/payrollPayoutStore';
import { usePayrollPayouts } from '../../shared/usePayrollPayout';
import { EXCEL_MIME, buildPayrollRecapExcel, downloadTextFile } from '../../utils/exportUtils';
import {
  DEFAULT_ACUAN_GAJI_TEMPLATES,
  PAYOUT_STATUS_LABELS,
  buildOutsourcingPayrollPreset,
  buildRecentPayslipPeriods,
  calculateEmployeeThr,
  calculatePayslip,
  formatRupiah,
  formatThousands,
  mergePayrollSettings,
  resolveMonthlyAllowance,
  resolvePayrollPeriodRange,
} from '../../utils/hrisLogic';
import { resolvePayrollPayoutState } from '../../utils/payrollPayout';
import { AdminUserPayrollDetailPage } from './AdminUserPayrollDetailPage';

/** Persen input (mis. "3,7") menjadi fraksi 0..1 untuk pengaturan payroll. */
const pctToRate = (value: string) => Math.min(1, Math.max(0, (Number(value) || 0) / 100));
/** Teks persen dari fraksi (mis. 0,037 -> "3,7"). */
const rateToPct = (rate: number | undefined, fallback: number, digits = 2) =>
  String(Number(((rate ?? fallback) * 100).toFixed(digits)));
/** Nominal rupiah dari input teks berpemisah ribuan. */
const rupiahToNumber = (value: string) =>
  Math.max(0, Math.round(Number(value.replace(/[^0-9]/g, '')) || 0));

interface AdminPayrollPanelProps {
  onShowToast: (message: string) => void;
  /** uid karyawan yang halaman detailnya langsung dibuka (mis. dari tab User Nonaktif). */
  initialEmployeeUid?: string;
  /** Filter status awal daftar slip; 'inactive' dipakai saat dibuka dari tab User Nonaktif. */
  initialStatusFilter?: 'active' | 'all' | 'inactive';
}

/**
 * Halaman Daftar Slip Gaji Admin: menampilkan seluruh karyawan dengan gaji per
 * absen, kehadiran, lembur, potongan BPJS, dan total yang harus dibayarkan.
 * Klik salah satu user membuka halaman detail khusus user tersebut.
 */
export function AdminPayrollPanel({
  onShowToast,
  initialEmployeeUid,
  initialStatusFilter,
}: AdminPayrollPanelProps) {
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
    currentUser,
    leaves,
  } = useHris();

  const mergedSettings = useMemo(() => mergePayrollSettings(payrollSettings), [payrollSettings]);

  const periods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month + 1, 24),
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
  // Iuran karyawan dipisah JHT + JP (pengganti tarif gabungan) beserta batas upah JP.
  const [globalJhtPct, setGlobalJhtPct] = useState(
    rateToPct(mergedSettings.bpjsJhtEmployeeRate, 0.02)
  );
  const [globalJpPct, setGlobalJpPct] = useState(rateToPct(mergedSettings.bpjsJpEmployeeRate, 0.01));
  const [globalJpCapRp, setGlobalJpCapRp] = useState(
    String(mergedSettings.bpjsJpSalaryCap ?? 0)
  );
  // Premi pemberi kerja (menambah dasar PPh 21).
  const [globalEmployerKesPct, setGlobalEmployerKesPct] = useState(
    rateToPct(mergedSettings.employerBpjsKesRate, 0.04)
  );
  const [globalEmployerJhtPct, setGlobalEmployerJhtPct] = useState(
    rateToPct(mergedSettings.bpjsJhtEmployerRate, 0.037)
  );
  const [globalEmployerJpPct, setGlobalEmployerJpPct] = useState(
    rateToPct(mergedSettings.bpjsJpEmployerRate, 0.02)
  );
  const [globalJkkPct, setGlobalJkkPct] = useState(rateToPct(mergedSettings.bpjsJkkRate, 0.0024, 3));
  const [globalJkmPct, setGlobalJkmPct] = useState(rateToPct(mergedSettings.bpjsJkmRate, 0.003, 3));
  const [includeEmployerPremiums, setIncludeEmployerPremiums] = useState(
    mergedSettings.pph21IncludeEmployerPremiums ?? true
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
  // Penghasilan periodik (THR/bonus/insentif) periode terpilih, dibaca dari tabel
  // employee_period_incomes agar angka slip & Kertas Kerja PPh 21 memakai sumber yang sama.
  const [periodIncomes, setPeriodIncomes] = useState<EmployeePeriodIncome[]>([]);
  /** 'error' = THR/bonus gagal dimuat; total & ekspor tidak boleh dipercaya. */
  const [incomeLoad, setIncomeLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const {
    payouts: payrollPayouts,
    state: payoutLoad,
    error: payoutError,
    retry: retryPayout,
  } = usePayrollPayouts(selectedPeriod.key);
  const [incomeUid, setIncomeUid] = useState('');
  const [incomeKind, setIncomeKind] = useState<PeriodIncomeKind>('THR');
  const [incomeAmount, setIncomeAmount] = useState('');
  const [incomeNote, setIncomeNote] = useState('');
  const [thrRefDate, setThrRefDate] = useState(periodRange.endDate);
  const [savingIncome, setSavingIncome] = useState(false);

  useEffect(() => {
    setThrRefDate(periodRange.endDate);
  }, [periodRange.endDate]);

  const selectedIncomeEmployee = useMemo(
    () => employees.find((emp) => emp.uid === incomeUid) ?? null,
    [employees, incomeUid]
  );

  const thrCalculation = useMemo(() => {
    if (incomeKind !== 'THR' || !selectedIncomeEmployee) return null;
    return calculateEmployeeThr(
      selectedIncomeEmployee,
      thrRefDate,
      userPayrollConfigs[selectedIncomeEmployee.uid],
      resolveMonthlyAllowance(selectedIncomeEmployee, payslipComponents)
    );
  }, [incomeKind, selectedIncomeEmployee, thrRefDate, userPayrollConfigs, payslipComponents]);

  useEffect(() => {
    if (incomeKind !== 'THR' || !thrCalculation) return;
    setIncomeAmount(String(thrCalculation.amount));
    setIncomeNote(thrCalculation.note);
  }, [incomeKind, thrCalculation]);

  useEffect(() => {
    let active = true;
    setIncomeLoad('loading');
    loadPeriodIncomes(selectedPeriod.key)
      .then((rows) => {
        if (active) {
          setPeriodIncomes(rows);
          setIncomeLoad('ready');
        }
      })
      .catch(() => {
        if (active) {
          setPeriodIncomes([]);
          setIncomeLoad('error');
        }
      });
    return () => {
      active = false;
    };
  }, [selectedPeriod.key]);

  const payoutByUid = useMemo(
    () =>
      new Map(
        payrollPayouts
          .filter((row) => row.periodKey === selectedPeriod.key)
          .map((row) => [row.uid, row])
      ),
    [payrollPayouts, selectedPeriod.key]
  );

  const handleAddPeriodIncome = async () => {
    const amount = rupiahToNumber(incomeAmount);
    if (!incomeUid) {
      onShowToast('Pilih karyawan penerima penghasilan periodik.');
      return;
    }
    if (amount <= 0) {
      onShowToast('Nominal penghasilan periodik harus lebih dari 0.');
      return;
    }
    setSavingIncome(true);
    try {
      // Satu baris per karyawan+periode+jenis: klik dua kali memperbarui baris yang sama,
      // bukan menambah THR/bonus kedua yang ikut dijumlahkan di slip.
      const existingRow = periodIncomes.find(
        (row) =>
          row.uid === incomeUid && row.periodKey === selectedPeriod.key && row.kind === incomeKind
      );
      const saved = await savePeriodIncome({
        id: existingRow?.id,
        uid: incomeUid,
        periodKey: selectedPeriod.key,
        kind: incomeKind,
        amount,
        note: incomeNote,
        createdBy: currentUser?.name ?? '',
      });
      setPeriodIncomes((prev) => [...prev.filter((item) => item.id !== saved.id), saved]);
      setIncomeAmount('');
      setIncomeNote('');
      onShowToast(`${incomeKind} ditambahkan ke periode ${selectedPeriod.label}.`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyimpan penghasilan periodik.');
    } finally {
      setSavingIncome(false);
    }
  };

  const handleGenerateBulkThr = async () => {
    if (savingIncome) return;
    const existingThrUids = new Set(
      periodIncomes.filter((row) => row.kind === 'THR').map((row) => row.uid)
    );
    const targets = employees
      .map((emp) => ({
        emp,
        thr: calculateEmployeeThr(
          emp,
          thrRefDate,
          userPayrollConfigs[emp.uid],
          resolveMonthlyAllowance(emp, payslipComponents)
        ),
      }))
      .filter(
        ({ emp, thr }) =>
          thr.eligible && thr.amount > 0 && !existingThrUids.has(emp.uid)
      );
    if (targets.length === 0) {
      onShowToast('Tidak ada karyawan aktif yang memenuhi syarat THR atau semua sudah terisi.');
      return;
    }
    setSavingIncome(true);
    try {
      const added: EmployeePeriodIncome[] = [];
      for (const { emp, thr } of targets) {
        // Upsert berdasarkan baris yang sudah ada untuk uid+periode+jenis agar THR tidak dobel.
        const existingRow = periodIncomes.find(
          (row) =>
            row.uid === emp.uid &&
            row.periodKey === selectedPeriod.key &&
            row.kind === 'THR'
        );
        const saved = await savePeriodIncome({
          id: existingRow?.id,
          uid: emp.uid,
          periodKey: selectedPeriod.key,
          kind: 'THR',
          amount: thr.amount,
          note: thr.note,
          createdBy: currentUser?.name ?? '',
        });
        added.push(saved);
      }
      setPeriodIncomes((prev) => [...prev, ...added]);
      onShowToast(
        `THR otomatis dihitung berdasarkan masa kerja untuk ${added.length} karyawan aktif (${selectedPeriod.label}).`
      );
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menghitung THR massal.');
    } finally {
      setSavingIncome(false);
    }
  };
  const handleDeletePeriodIncome = async (id: string, label: string) => {
    if (!window.confirm(`Hapus ${label}? Baris ini mengurangi bruto slip dan dasar PPh 21.`)) return;
    try {
      await removePeriodIncome(id);
      setPeriodIncomes((prev) => prev.filter((item) => item.id !== id));
      onShowToast(`${label} dihapus.`);
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menghapus penghasilan periodik.');
    }
  };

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
    setGlobalJhtPct(rateToPct(mergedSettings.bpjsJhtEmployeeRate, 0.02));
    setGlobalJpPct(rateToPct(mergedSettings.bpjsJpEmployeeRate, 0.01));
    setGlobalJpCapRp(String(mergedSettings.bpjsJpSalaryCap ?? 0));
    setGlobalEmployerKesPct(rateToPct(mergedSettings.employerBpjsKesRate, 0.04));
    setGlobalEmployerJhtPct(rateToPct(mergedSettings.bpjsJhtEmployerRate, 0.037));
    setGlobalEmployerJpPct(rateToPct(mergedSettings.bpjsJpEmployerRate, 0.02));
    setGlobalJkkPct(rateToPct(mergedSettings.bpjsJkkRate, 0.0024, 3));
    setGlobalJkmPct(rateToPct(mergedSettings.bpjsJkmRate, 0.003, 3));
    setIncludeEmployerPremiums(mergedSettings.pph21IncludeEmployerPremiums ?? true);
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
    // Field persen yang dikosongkan tidak boleh diam-diam menjadi 0% dan menghapus
    // potongan BPJS seluruh karyawan.
    const persenWajib: Array<[string, string]> = [
      ['BPJS Kesehatan', globalBpjsKesPct],
      ['JHT', globalJhtPct],
      ['JP', globalJpPct],
      ['BPJS Kes (perusahaan)', globalEmployerKesPct],
      ['JHT (perusahaan)', globalEmployerJhtPct],
      ['JP (perusahaan)', globalEmployerJpPct],
      ['JKK', globalJkkPct],
      ['JKM', globalJkmPct],
    ];
    const persenKosong = persenWajib.find(([, value]) => value.trim() === '');
    if (persenKosong) {
      onShowToast(`Tarif ${persenKosong[0]} masih kosong. Isi angkanya (0 bila memang tidak dipotong).`);
      return;
    }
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
      bpjsKesehatanRate: pctToRate(globalBpjsKesPct),
      bpjsJhtEmployeeRate: pctToRate(globalJhtPct),
      bpjsJpEmployeeRate: pctToRate(globalJpPct),
      bpjsJpSalaryCap: rupiahToNumber(globalJpCapRp),
      // Tarif gabungan lama disimpan sebagai jumlah JHT + JP agar laporan lama tetap konsisten.
      bpjsKetenagakerjaanRate: pctToRate(globalJhtPct) + pctToRate(globalJpPct),
      employerBpjsKesRate: pctToRate(globalEmployerKesPct),
      bpjsJhtEmployerRate: pctToRate(globalEmployerJhtPct),
      bpjsJpEmployerRate: pctToRate(globalEmployerJpPct),
      bpjsJkkRate: pctToRate(globalJkkPct),
      bpjsJkmRate: pctToRate(globalJkmPct),
      employerBpjsTkRate:
        pctToRate(globalEmployerJhtPct) +
        pctToRate(globalEmployerJpPct) +
        pctToRate(globalJkkPct) +
        pctToRate(globalJkmPct),
      pph21IncludeEmployerPremiums: includeEmployerPremiums,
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
    const lanjut = window.confirm(
      'Terapkan Standar Project Nexa? Preset ini MENGOSONGKAN tarif BPJS Kesehatan, JHT, JP, dan denda keterlambatan (menjadi 0%), serta mengubah mode periode dan hari kerja untuk SEMUA karyawan.'
    );
    if (!lanjut) return;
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
  const [statusFilter, setStatusFilter] = useState<'active' | 'all' | 'inactive'>(
    initialStatusFilter ?? 'active'
  );
  const [payoutFilter, setPayoutFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [selectedUid, setSelectedUid] = useState<string | null>(initialEmployeeUid ?? null);

  const selectedEmployee = selectedUid
    ? employees.find((emp) => emp.uid === selectedUid) ?? null
    : null;

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees
      .filter((emp) => {
        // Karyawan yang belum bergabung pada periode ini tidak boleh masuk rekap:
        // komponen tunjangan dibayar penuh, jadi barisnya tetap berisi uang
        // (mis. Rp 1,3 juta) walau hari hadirnya 0 pada periode sebelum ia masuk.
        if (emp.joinDate && emp.joinDate > periodRange.endDate) return false;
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
  }, [employees, search, divisionFilter, statusFilter, periodRange.endDate]);

  // Presensi dikelompokkan sekali per karyawan. Dulu seluruh 26 ribu baris
  // dipindai ulang untuk tiap karyawan (54 slip × 26 ribu = panel beku ±5 detik).
  const attendanceByUid = useMemo(() => {
    const map = new Map<string, typeof attendance>();
    for (const record of attendance) {
      const uid = record.uid;
      if (!uid) continue;
      const bucket = map.get(uid);
      if (bucket) bucket.push(record);
      else map.set(uid, [record]);
    }
    return map;
  }, [attendance]);

  const allRowsWithSlip = useMemo(() => {
    return filteredEmployees.map((emp) => ({
      emp,
      payout: payoutByUid.get(emp.uid) ?? null,
      slip: calculatePayslip(
        emp,
        selectedPeriod.key,
        selectedPeriod.label,
        attendanceByUid.get(emp.uid) ?? [],
        overtimes,
        payslipComponents,
        payrollSettings,
        userPayrollConfigs[emp.uid],
        periodIncomes,
        leaves
      ),
    }));
  }, [
    filteredEmployees,
    selectedPeriod.key,
    selectedPeriod.label,
    attendanceByUid,
    overtimes,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    periodIncomes,
    leaves,
    payoutByUid,
  ]);

  const rowsWithSlip = useMemo(() => {
    return allRowsWithSlip.filter(({ payout, slip }) => {
      if (payoutLoad !== 'ready') return true;
      if (payoutFilter === 'paid') return Boolean(payout);
      if (payoutFilter === 'unpaid') {
        return (
          resolvePayrollPayoutState({
            netPay: slip.netPay,
            payoutStatus: slip.payoutStatus,
            payout,
          }) === 'unpaid'
        );
      }
      return true;
    });
  }, [allRowsWithSlip, payoutFilter, payoutLoad]);

  // Ringkasan selalu memakai seluruh karyawan yang lolos filter pencarian/
  // divisi/status, bukan subset filter TF. Filter TF hanya mempersempit kartu.
  const totals = useMemo(() => {
    return allRowsWithSlip.reduce(
      (acc, { slip }) => {
        acc.attendancePay += slip.earnedBasePay + slip.allowanceTotal;
        acc.overtimePay += slip.overtimePay;
        acc.deductions += slip.totalDeductions;
        acc.netPay += slip.netPay;
        return acc;
      },
      { attendancePay: 0, overtimePay: 0, deductions: 0, netPay: 0 }
    );
  }, [allRowsWithSlip]);

  const transferSummary = useMemo(() => {
    if (payoutLoad !== 'ready') return null;
    const paid = allRowsWithSlip.filter((row) => row.payout).length;
    return { paid, total: allRowsWithSlip.length };
  }, [allRowsWithSlip, payoutLoad]);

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

  const handleExportRecap = async () => {
    if (payoutLoad !== 'ready') {
      onShowToast(
        payoutLoad === 'error'
          ? 'Status transfer gagal dimuat. Muat ulang sebelum mengekspor rekap gaji.'
          : 'Status transfer masih dimuat. Coba lagi sebentar lagi.'
      );
      return;
    }
    let freshPayouts: PayrollPayout[];
    try {
      // Baca ulang tepat sebelum ekspor supaya perubahan terakhir dari HRD lain
      // tidak tertinggal walau event realtime belum sempat diterima.
      freshPayouts = await loadPayrollPayouts(selectedPeriod.key, { fresh: true });
    } catch (err) {
      onShowToast(
        err instanceof Error
          ? err.message
          : 'Gagal memuat ulang status transfer sebelum ekspor.'
      );
      return;
    }
    const xml = buildPayrollRecapExcel(
      rowsWithSlip.map((row) => row.emp),
      selectedPeriod.key,
      selectedPeriod.label,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodIncomes,
      freshPayouts,
      leaves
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
              onClick={() => void handleExportRecap()}
              disabled={payoutLoad !== 'ready' || incomeLoad === 'error'}
              title={
                payoutLoad !== 'ready'
                  ? 'Tunggu status transfer selesai dimuat'
                  : incomeLoad === 'error'
                    ? 'THR/bonus periode ini gagal dimuat — rekap tidak boleh diekspor'
                    : 'Unduh rekap gaji periode ini'
              }
              className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs hover:brightness-105 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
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

            {/* Default BPJS, Telat & Lembur */}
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
                <span className="text-[11px] font-bold text-slate-600">BPJS JHT Karyawan (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={globalJhtPct}
                  onChange={(e) => setGlobalJhtPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">BPJS JP Karyawan (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={globalJpPct}
                  onChange={(e) => setGlobalJpPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Batas Upah JP (Rp)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(globalJpCapRp)}
                  onChange={(e) => setGlobalJpCapRp(e.target.value.replace(/[^0-9]/g, ''))}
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

            {/* Premi pemberi kerja: menambah penghasilan bruto dasar PPh 21 */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Kes Perusahaan (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={globalEmployerKesPct}
                  onChange={(e) => setGlobalEmployerKesPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">JHT Perusahaan (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={globalEmployerJhtPct}
                  onChange={(e) => setGlobalEmployerJhtPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">JP Perusahaan (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={globalEmployerJpPct}
                  onChange={(e) => setGlobalEmployerJpPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">JKK (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={globalJkkPct}
                  onChange={(e) => setGlobalJkkPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">JKM (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={globalJkmPct}
                  onChange={(e) => setGlobalJkmPct(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
                />
              </label>
              <label className="flex items-start gap-2 rounded-xl bg-white border border-slate-200 px-3 py-2 text-[11px] font-bold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeEmployerPremiums}
                  onChange={(e) => setIncludeEmployerPremiums(e.target.checked)}
                  className="mt-0.5"
                />
                Premi perusahaan masuk dasar PPh 21
              </label>
            </div>

            <p className="text-[10px] text-slate-500">
              PPh 21 pegawai tetap memakai TER (PP 58/2023 jo. PMK 168/2023): bruto bulanan
              (gaji + THR/bonus + premi JKK/JKM/Kes perusahaan) x tarif efektif sesuai Status PTKP.
              Pegawai tidak tetap memakai tarif Pasal 17. Ubah PTKP, tanggungan, dan status pegawai
              di Data Karyawan → Detail Karyawan.
            </p>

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

              <div className="grid grid-cols-2 sm:grid-cols-8 gap-2 pt-2 border-t border-slate-100">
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
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Dasar BPJS"
                  value={formatThousands(newTplBpjsBase)}
                  onChange={(e) => setNewTplBpjsBase(e.target.value.replace(/[^0-9]/g, ''))}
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

        {/* Penghasilan periodik (THR/bonus/insentif) periode terpilih */}
        <section className="rounded-3xl bg-white p-4 sm:p-5 shadow-xs border border-slate-200/80 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#0B2453]">
                Penghasilan Periodik — {selectedPeriod.label}
              </h3>
              <p className="text-[11px] text-slate-500">
                THR otomatis dihitung dari lama masa kerja sejak tanggal bergabung (proporsional{' '}
                <em>masa kerja / 12 bulan</em>, penuh 100% jika &ge; 12 bulan). Bonus &amp; insentif
                diisi manual dan menambah bruto PPh 21 pada slip gaji.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {incomeKind === 'THR' && (
                <button
                  type="button"
                  onClick={() => void handleGenerateBulkThr()}
                  disabled={savingIncome}
                  className="h-8 px-3 rounded-xl border border-[#C69214] bg-[#FFFBEB] hover:bg-[#FCEEC5] text-[#0B2453] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#C69214]" />
                  <span>Hitung THR Semua Aktif</span>
                </button>
              )}
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
                {periodIncomes.length} baris
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
            <select
              aria-label="Karyawan penerima penghasilan periodik"
              value={incomeUid}
              onChange={(e) => setIncomeUid(e.target.value)}
              className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-[#0B2453]"
            >
              <option value="">— pilih karyawan —</option>
              {employees.map((emp) => (
                <option key={emp.uid} value={emp.uid}>
                  {emp.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Jenis penghasilan periodik"
              value={incomeKind}
              onChange={(e) => {
                const nextKind = e.target.value as PeriodIncomeKind;
                setIncomeKind(nextKind);
                if (nextKind !== 'THR') {
                  setIncomeAmount('');
                  setIncomeNote('');
                }
              }}
              className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-[#0B2453]"
            >
              <option value="THR">THR (Sesuai Masa Kerja)</option>
              <option value="BONUS">Bonus</option>
              <option value="INSENTIF">Insentif</option>
              <option value="LAIN">Lain-lain</option>
            </select>
            {incomeKind === 'THR' && (
              <input
                type="date"
                aria-label="Tanggal acuan masa kerja THR"
                title="Tanggal acuan perhitungan masa kerja THR"
                value={thrRefDate}
                onChange={(e) => setThrRefDate(e.target.value || periodRange.endDate)}
                className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold text-[#0B2453]"
              />
            )}
            <input
              type="text"
              inputMode="numeric"
              aria-label="Nominal penghasilan periodik"
              placeholder="Nominal (Rp)"
              value={formatThousands(incomeAmount)}
              onChange={(e) => setIncomeAmount(e.target.value.replace(/[^0-9]/g, ''))}
              className="h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono font-bold"
            />
            <input
              type="text"
              aria-label="Catatan penghasilan periodik"
              placeholder="Catatan (opsional)"
              maxLength={300}
              value={incomeNote}
              onChange={(e) => setIncomeNote(e.target.value)}
              className={`h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs ${
                incomeKind === 'THR' ? '' : 'lg:col-span-2'
              }`}
            />
            <button
              type="button"
              onClick={handleAddPeriodIncome}
              disabled={savingIncome}
              className="h-9 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-3.5 h-3.5 text-[#F4CE6A]" />
              {savingIncome ? 'Menyimpan...' : 'Tambah'}
            </button>
          </div>

          {incomeKind === 'THR' && selectedIncomeEmployee && thrCalculation && (
            <div
              className={`rounded-xl border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                thrCalculation.eligible
                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                  : 'border-amber-200 bg-amber-50/70 text-amber-900'
              }`}
            >
              <span>
                <strong>{selectedIncomeEmployee.name}</strong> &bull; Masuk:{' '}
                <strong className="font-mono">{selectedIncomeEmployee.joinDate}</strong> &bull;
                Masa Kerja: <strong>{thrCalculation.tenureLabel}</strong> &bull; Dasar Upah (Gapok
                + Tunj. Jabatan):{' '}
                <strong className="font-mono">{formatRupiah(thrCalculation.monthlyWage)}</strong>
              </span>
              <span className="font-mono font-extrabold">
                {thrCalculation.eligible
                  ? `Estimasi THR: ${formatRupiah(thrCalculation.amount)} (${Math.round(thrCalculation.ratio * 100)}%)`
                  : `THR: Rp 0 — ${thrCalculation.note}`}
              </span>
            </div>
          )}
          {periodIncomes.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>
                    <th className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide">
                      Karyawan
                    </th>
                    <th className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide">
                      Jenis
                    </th>
                    <th className="px-3 py-2 text-right text-[10px] font-extrabold uppercase tracking-wide">
                      Nominal
                    </th>
                    <th className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide">
                      Catatan
                    </th>
                    <th className="px-3 py-2 text-right text-[10px] font-extrabold uppercase tracking-wide">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodIncomes.map((row) => {
                    const emp = employees.find((item) => item.uid === row.uid);
                    const label = `${row.kind} ${emp?.name ?? row.uid}`;
                    return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2 font-bold text-[#0B2453]">{emp?.name ?? row.uid}</td>
                        <td className="px-3 py-2 text-slate-700">{row.kind}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-800">
                          {formatRupiah(row.amount)}
                        </td>
                        <td className="px-3 py-2 text-slate-500">{row.note || '—'}</td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            aria-label={`Hapus ${label}`}
                            onClick={() => handleDeletePeriodIncome(row.id, label)}
                            className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {(incomeLoad === 'error' || payoutLoad === 'error') && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
            {incomeLoad === 'error'
              ? 'THR/bonus periode ini gagal dimuat, jadi total dan ekspor belum lengkap. Muat ulang halaman sebelum menandai transfer.'
              : 'Status bukti transfer gagal dimuat. Ekspor rekap diblokir agar arsip tidak salah.'}
          </div>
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
              {payoutLoad === 'ready' && transferSummary ? (
                <>
                  Untuk {allRowsWithSlip.length} karyawan &bull;{' '}
                  <strong className="text-emerald-800">{transferSummary.paid}</strong> sudah TF
                  {payoutFilter !== 'all'
                    ? ` • ${rowsWithSlip.length} ditampilkan`
                    : ''}
                </>
              ) : payoutLoad === 'error' ? (
                'Status transfer gagal dimuat'
              ) : (
                'Memuat status transfer...'
              )}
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
          <select
            aria-label="Filter status transfer gaji"
            value={payoutFilter}
            onChange={(e) => setPayoutFilter(e.target.value as 'all' | 'paid' | 'unpaid')}
            disabled={payoutLoad !== 'ready'}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="all">Semua Transfer</option>
            <option value="paid">Sudah TF</option>
            <option value="unpaid">Belum TF</option>
          </select>
        </div>

        {payoutLoad !== 'ready' && (
          <div
            className={`mt-2 rounded-xl border px-3.5 py-2.5 text-[11px] font-semibold ${
              payoutLoad === 'error'
                ? 'border-rose-300 bg-rose-50 text-rose-900'
                : 'border-slate-300 bg-slate-50 text-slate-700'
            }`}
          >
            {payoutLoad === 'error'
              ? 'Status transfer gaji gagal dimuat. Badge TF disembunyikan dan ekspor dinonaktifkan agar tidak salah.'
              : 'Memuat status transfer gaji...'}
            {payoutLoad === 'error' && (
              <button
                type="button"
                onClick={retryPayout}
                className="ml-2 h-7 px-2.5 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 text-[10px] font-extrabold cursor-pointer"
              >
                Coba Lagi
              </button>
            )}
            {payoutLoad === 'error' && payoutError && (
              <p className="mt-1.5 font-mono text-[10px] font-normal break-words">
                {payoutError}
              </p>
            )}
          </div>
        )}
      </section>

      {/* Daftar User — Klik Detail untuk Membuka Halaman Penggajian User */}
      {rowsWithSlip.length === 0 ? (
        <section className="rounded-3xl bg-white p-8 border border-slate-200/80 text-center text-sm text-slate-500">
          Tidak ada karyawan yang sesuai dengan filter saat ini.
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {rowsWithSlip.map(({ emp, slip, payout }) => (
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
                      {payoutLoad === 'ready' &&
                        (() => {
                          const transferState = resolvePayrollPayoutState({
                            netPay: slip.netPay,
                            payoutStatus: slip.payoutStatus,
                            payout,
                          });
                          if (transferState === 'paid' && payout) {
                            return (
                              <span
                                title={`Ditransfer ${payout.paidDate}${payout.transferRef ? ` • Ref ${payout.transferRef}` : ''}`}
                                className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"
                              >
                                Sudah TF
                              </span>
                            );
                          }
                          if (transferState === 'unpaid') {
                            return (
                              <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                Belum TF
                              </span>
                            );
                          }
                          return null;
                        })()}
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
