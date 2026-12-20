import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Banknote,
  Calculator,
  CalendarCheck2,
  Clock3,
  Image as ImageIcon,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { ImageZoomModal } from '../../shared/ImageZoomModal';
import { PayoutStatusGuide } from '../../shared/PayoutStatusGuide';
import { R2Image } from '../../shared/R2Image';
import { SbumBadgeIcon } from '../../shared/SbumLogo';
import { usePayrollPayout } from '../../shared/usePayrollPayout';
import type {
  Employee,
  EmployeePeriodIncome,
  EmployeePayoutStatus,
  OvertimeRateMode,
  PayrollPayoutAudit,
  PayslipComponent,
  UserPayrollConfig,
} from '../../types/hris';
import {
  addDaysToIsoDate,
  buildRecentPayslipPeriods,
  calculateOvertimePayForRequest,
  calculatePayslip,
  formatIndonesianDateFromIso,
  formatPayslipComponentBasis,
  formatRupiah,
  formatThousands,
  mergePayrollSettings,
  PAYOUT_STATUS_LABELS,
  resolveEffectivePayrollSettings,
  resolvePayrollPeriodRange,
} from '../../utils/hrisLogic';
import { loadPeriodIncomes } from '../../utils/periodIncomeStore';
import {
  formatPayrollPayoutBank,
  payrollPayoutAmountDiffers,
  resolvePayrollPayoutSnapshot,
  resolvePayrollPayoutState,
  validatePayrollPayoutDate,
  validatePayrollPayoutProofFile,
} from '../../utils/payrollPayout';
import {
  loadPayrollPayoutAudit,
  removePayrollPayout,
  savePayrollPayout,
} from '../../utils/payrollPayoutStore';
import { compressImage } from '../../utils/mediaCompression';
import {
  buildR2ObjectKey,
  dataUrlToBlob,
  deleteFromR2,
  isR2ObjectKey,
  isR2StorageConfigured,
  uploadToR2,
} from '../../utils/r2Storage';

interface AdminUserPayrollDetailPageProps {
  employee: Employee;
  initialPeriodKey: string;
  onBack: () => void;
  onShowToast: (message: string) => void;
}

function parseDigits(raw: string, max: number): number {
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return 0;
  const n = Math.round(Number(digits));
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
}

function parseDecimal(raw: string, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** Baca berkas gambar menjadi Data URL untuk dikompres sebelum diunggah ke R2. */
function readImageDataUrl(file: File): Promise<string> {
  // Target TypeScript proyek ini belum memuat `Promise.withResolvers` (ES2024).
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Berkas bukti tidak dapat dibaca.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Halaman detail penggajian per user: mengatur gaji bulanan, target hari kerja
 * (default 26 hari → otomatis menghitung gaji per 1x absen hadir), potongan BPJS &
 * terlambat, tarif lembur, komponen khusus user, simulasi, dan cetak slip gaji.
 */
export function AdminUserPayrollDetailPage({
  employee,
  initialPeriodKey,
  onBack,
  onShowToast,
}: AdminUserPayrollDetailPageProps) {
  const {
    attendance,
    overtimes,
    payslipComponents,
    addPayslipComponent,
    updatePayslipComponent,
    deletePayslipComponent,
    payrollSettings,
    userPayrollConfigs,
    updateEmployeeProfile,
    updateUserPayrollConfig,
    wibNow,
    currentUser,
    leaves,
  } = useHris();

  const mergedSettings = useMemo(() => mergePayrollSettings(payrollSettings), [payrollSettings]);

  const periods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month + 1, 24),
    [wibNow.year, wibNow.month]
  );
  const [periodKey, setPeriodKey] = useState(initialPeriodKey);
  const selectedPeriod =
    periods.find((p) => p.key === periodKey) ?? {
      key: wibNow.periodKey,
      label: wibNow.periodLabel,
    };

  const periodRange = useMemo(
    () => resolvePayrollPeriodRange(selectedPeriod.key, selectedPeriod.label, mergedSettings),
    [selectedPeriod.key, selectedPeriod.label, mergedSettings]
  );

  const [periodIncomes, setPeriodIncomes] = useState<EmployeePeriodIncome[]>([]);
  const [incomeLoad, setIncomeLoad] = useState<'loading' | 'ready' | 'error'>('loading');
  const {
    payout,
    state: payoutLoad,
    setPayout,
    retry: retryPayout,
  } = usePayrollPayout(employee.uid, selectedPeriod.key);
  const [payoutFormOpen, setPayoutFormOpen] = useState(false);
  const [payoutAmountInput, setPayoutAmountInput] = useState('');
  const [payoutDateInput, setPayoutDateInput] = useState('');
  const [payoutRefInput, setPayoutRefInput] = useState('');
  const [payoutNoteInput, setPayoutNoteInput] = useState('');
  const [payoutProofUrl, setPayoutProofUrl] = useState('');
  const [payoutProofBusy, setPayoutProofBusy] = useState(false);
  const [savingPayout, setSavingPayout] = useState(false);
  const [payoutError, setPayoutError] = useState<string | null>(null);
  const [proofPreviewOpen, setProofPreviewOpen] = useState(false);
  const [payoutAudit, setPayoutAudit] = useState<PayrollPayoutAudit[]>([]);
  const [payoutAuditError, setPayoutAuditError] = useState(false);
  const [auditReload, setAuditReload] = useState(0);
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

  useEffect(() => {
    setPayoutFormOpen(false);
    setPayoutError(null);
    setProofPreviewOpen(false);
    setPayoutProofUrl('');
    setPayout(null);
  }, [employee.uid, selectedPeriod.key, setPayout]);

  useEffect(() => {
    if (payoutLoad !== 'ready') {
      setPayoutFormOpen(false);
      setProofPreviewOpen(false);
    }
  }, [payoutLoad]);

  useEffect(() => {
    let active = true;
    setPayoutAudit([]);
    setPayoutAuditError(false);
    loadPayrollPayoutAudit(employee.uid, selectedPeriod.key, { fresh: true })
      .then((rows) => {
        if (active) setPayoutAudit(rows);
      })
      .catch(() => {
        if (active) {
          setPayoutAudit([]);
          setPayoutAuditError(true);
        }
      });
    return () => {
      active = false;
    };
  }, [
    employee.uid,
    selectedPeriod.key,
    auditReload,
    payout?.id,
    payout?.updatedAt,
  ]);

  const savedConfig = userPayrollConfigs[employee.uid];
  const { settings: savedEffectiveSettings, workDaysTarget: savedWorkDays } = useMemo(
    () => resolveEffectivePayrollSettings(mergedSettings, savedConfig, periodRange),
    [mergedSettings, savedConfig, periodRange]
  );

  /**
   * Status pencairan bawaan bila konfigurasi payroll user belum ada. Karyawan
   * non-aktif dianggap ditahan, sama dengan aturan `calculateClientInvoice`,
   * supaya akun yang sudah keluar tidak langsung dianggap dibayar.
   */
  const defaultPayoutStatus: EmployeePayoutStatus = employee.active ? 'active' : 'resign_hold';

  const [baseSalaryInput, setBaseSalaryInput] = useState(String(employee.baseSalary ?? 0));
  const [workDaysInput, setWorkDaysInput] = useState(String(savedConfig?.workDaysTarget ?? 0));
  const [bpjsKesPercent, setBpjsKesPercent] = useState(
    String(Math.round(savedEffectiveSettings.bpjsKesehatanRate * 10000) / 100)
  );
  const [bpjsJhtPercent, setBpjsJhtPercent] = useState(
    String(Math.round((savedEffectiveSettings.bpjsJhtEmployeeRate ?? 0.02) * 10000) / 100)
  );
  const [bpjsJpPercent, setBpjsJpPercent] = useState(
    String(Math.round((savedEffectiveSettings.bpjsJpEmployeeRate ?? 0.01) * 10000) / 100)
  );
  const [latePerMinuteInput, setLatePerMinuteInput] = useState(
    String(savedEffectiveSettings.lateDeductionPerMinute)
  );
  const [overtimeMode, setOvertimeMode] = useState<OvertimeRateMode>(
    savedEffectiveSettings.overtimeRateMode
  );
  const [overtimeMultiplierInput, setOvertimeMultiplierInput] = useState(
    String(savedEffectiveSettings.overtimeHourlyMultiplier)
  );
  const [overtimeSessionRateInput, setOvertimeSessionRateInput] = useState(
    String(savedEffectiveSettings.overtimeSessionRate)
  );
  const [payoutStatus, setPayoutStatus] = useState<EmployeePayoutStatus>(
    savedConfig?.payoutStatus ?? defaultPayoutStatus
  );
  const [resignDate, setResignDate] = useState(savedConfig?.resignDate ?? '');
  const [workBranch, setWorkBranch] = useState(
    savedConfig?.workBranch ?? employee.workRegion ?? ''
  );
  const [poNumber, setPoNumber] = useState(savedConfig?.poNumber ?? '');
  const [bosAdditionInput, setBosAdditionInput] = useState(String(savedConfig?.bosAddition ?? 0));
  const [bosDeductionInput, setBosDeductionInput] = useState(
    String(savedConfig?.bosDeduction ?? 0)
  );
  const [bosNote, setBosNote] = useState(savedConfig?.bosNote ?? '');
  const [includeInInvoice, setIncludeInInvoice] = useState(
    savedConfig?.includeInInvoice ?? true
  );
  const [employerBpjsActive, setEmployerBpjsActive] = useState(
    savedConfig?.employerBpjsActive ?? false
  );
  const [bpjsBaseMode, setBpjsBaseMode] = useState<'baseSalary' | 'custom'>(
    savedConfig?.bpjsBaseMode ?? 'baseSalary'
  );
  const [bpjsCustomBaseInput, setBpjsCustomBaseInput] = useState(
    String(savedConfig?.bpjsCustomBase ?? 0)
  );
  const [bpjsBpuInput, setBpjsBpuInput] = useState(String(savedConfig?.bpjsBpuAmount ?? 0));

  // Sinkron ulang bila berpindah user lain
  useEffect(() => {
    setBaseSalaryInput(String(employee.baseSalary ?? 0));
    setWorkDaysInput(String(savedConfig?.workDaysTarget ?? 0));
    setBpjsKesPercent(String(Math.round(savedEffectiveSettings.bpjsKesehatanRate * 10000) / 100));
    setBpjsJhtPercent(
      String(Math.round((savedEffectiveSettings.bpjsJhtEmployeeRate ?? 0.02) * 10000) / 100)
    );
    setBpjsJpPercent(
      String(Math.round((savedEffectiveSettings.bpjsJpEmployeeRate ?? 0.01) * 10000) / 100)
    );
    setLatePerMinuteInput(String(savedEffectiveSettings.lateDeductionPerMinute));
    setOvertimeMode(savedEffectiveSettings.overtimeRateMode);
    setOvertimeMultiplierInput(String(savedEffectiveSettings.overtimeHourlyMultiplier));
    setOvertimeSessionRateInput(String(savedEffectiveSettings.overtimeSessionRate));
    setPayoutStatus(savedConfig?.payoutStatus ?? defaultPayoutStatus);
    setResignDate(savedConfig?.resignDate ?? '');
    setWorkBranch(savedConfig?.workBranch ?? employee.workRegion ?? '');
    setPoNumber(savedConfig?.poNumber ?? '');
    setBosAdditionInput(String(savedConfig?.bosAddition ?? 0));
    setBosDeductionInput(String(savedConfig?.bosDeduction ?? 0));
    setBosNote(savedConfig?.bosNote ?? '');
    setIncludeInInvoice(savedConfig?.includeInInvoice ?? true);
    setEmployerBpjsActive(savedConfig?.employerBpjsActive ?? false);
    setBpjsBaseMode(savedConfig?.bpjsBaseMode ?? 'baseSalary');
    setBpjsCustomBaseInput(String(savedConfig?.bpjsCustomBase ?? 0));
    setBpjsBpuInput(String(savedConfig?.bpjsBpuAmount ?? 0));
  }, [employee, savedConfig, savedWorkDays, savedEffectiveSettings]);

  const [saving, setSaving] = useState(false);

  // Komponen tambahan khusus user ini (mis. BPJS tambahan, kasbon, bonus)
  const [extraName, setExtraName] = useState('');
  const [extraKind, setExtraKind] = useState<PayslipComponent['kind']>('deduction');
  const [extraBasis, setExtraBasis] = useState<PayslipComponent['basis']>('nominal');
  const [extraAmount, setExtraAmount] = useState('');
  const [addingExtra, setAddingExtra] = useState(false);

  const draftBaseSalary = parseDigits(baseSalaryInput, 500_000_000);
  const rawWorkDaysOverride = Math.min(31, Math.max(0, parseDigits(workDaysInput, 31)));

  const draftBpjsCustomBase = parseDigits(bpjsCustomBaseInput, 500_000_000);
  const effectiveBpjsBase =
    bpjsBaseMode === 'custom' && draftBpjsCustomBase > 0 ? draftBpjsCustomBase : draftBaseSalary;
  const jpSalaryCap = Math.max(0, Number(savedEffectiveSettings.bpjsJpSalaryCap ?? 0));
  const effectiveJpBase = jpSalaryCap > 0 ? Math.min(effectiveBpjsBase, jpSalaryCap) : effectiveBpjsBase;

  const draftUserConfig: UserPayrollConfig = {
    workDaysTarget: rawWorkDaysOverride,
    bpjsKesehatanRate: parseDecimal(bpjsKesPercent, 0, 100, 0) / 100,
    bpjsJhtEmployeeRate: parseDecimal(bpjsJhtPercent, 0, 100, 0) / 100,
    bpjsJpEmployeeRate: parseDecimal(bpjsJpPercent, 0, 100, 0) / 100,
    lateDeductionPerMinute: parseDigits(latePerMinuteInput, 1_000_000),
    overtimeRateMode: overtimeMode,
    overtimeHourlyMultiplier: parseDecimal(overtimeMultiplierInput, 0, 10, 1.5),
    overtimeSessionRate: parseDigits(overtimeSessionRateInput, 10_000_000),
    payoutStatus,
    resignDate,
    workBranch: workBranch.trim(),
    poNumber: poNumber.trim(),
    bosAddition: parseDigits(bosAdditionInput, 500_000_000),
    bosDeduction: parseDigits(bosDeductionInput, 500_000_000),
    bosNote: bosNote.trim(),
    includeInInvoice,
    employerBpjsActive,
    bpjsBaseMode,
    bpjsCustomBase: draftBpjsCustomBase,
    bpjsBpuAmount: parseDigits(bpjsBpuInput, 10_000_000),
  };

  const { workDaysTarget: draftWorkDays } = useMemo(
    () => resolveEffectivePayrollSettings(mergedSettings, draftUserConfig, periodRange),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mergedSettings, rawWorkDaysOverride, periodRange]
  );

  const draftEmployee: Employee = {
    ...employee,
    baseSalary: draftBaseSalary,
  };

  const slip = useMemo(
    () =>
      calculatePayslip(
        draftEmployee,
        selectedPeriod.key,
        selectedPeriod.label,
        attendance,
        overtimes,
        payslipComponents,
        mergedSettings,
        draftUserConfig,
        periodIncomes,
        leaves
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      employee.uid,
      employee.division,
      draftBaseSalary,
      rawWorkDaysOverride,
      bpjsKesPercent,
      bpjsJhtPercent,
      bpjsJpPercent,
      latePerMinuteInput,
      overtimeMode,
      overtimeMultiplierInput,
      overtimeSessionRateInput,
      payoutStatus,
      resignDate,
      employerBpjsActive,
      bosAdditionInput,
      bosDeductionInput,
      bosNote,
      bpjsBaseMode,
      bpjsCustomBaseInput,
      selectedPeriod.key,
      selectedPeriod.label,
      attendance,
      overtimes,
      payslipComponents,
      mergedSettings,
      periodIncomes,
      leaves,
    ]
  );

  const dailyRateInputVal = Math.round(draftBaseSalary / Math.max(1, draftWorkDays));
  const hourlyOvertimePay = useMemo(() => {
    const { settings } = resolveEffectivePayrollSettings(mergedSettings, draftUserConfig, periodRange);
    return calculateOvertimePayForRequest({ hours: 1 }, draftBaseSalary, settings);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    draftBaseSalary,
    overtimeMode,
    overtimeMultiplierInput,
    overtimeSessionRateInput,
    mergedSettings,
    periodRange,
  ]);

  const isDirty =
    draftBaseSalary !== employee.baseSalary ||
    rawWorkDaysOverride !== (savedConfig?.workDaysTarget ?? 0) ||
    Math.abs(
      (draftUserConfig.bpjsKesehatanRate ?? 0) - savedEffectiveSettings.bpjsKesehatanRate
    ) > 0.0001 ||
    Math.abs(
      (draftUserConfig.bpjsJhtEmployeeRate ?? 0) - (savedEffectiveSettings.bpjsJhtEmployeeRate ?? 0)
    ) > 0.0001 ||
    Math.abs(
      (draftUserConfig.bpjsJpEmployeeRate ?? 0) - (savedEffectiveSettings.bpjsJpEmployeeRate ?? 0)
    ) > 0.0001 ||
    draftUserConfig.lateDeductionPerMinute !== savedEffectiveSettings.lateDeductionPerMinute ||
    draftUserConfig.overtimeRateMode !== savedEffectiveSettings.overtimeRateMode ||
    Math.abs(
      (draftUserConfig.overtimeHourlyMultiplier ?? 0) -
        savedEffectiveSettings.overtimeHourlyMultiplier
    ) > 0.001 ||
    draftUserConfig.overtimeSessionRate !== savedEffectiveSettings.overtimeSessionRate ||
    payoutStatus !== (savedConfig?.payoutStatus ?? defaultPayoutStatus) ||
    resignDate !== (savedConfig?.resignDate ?? '') ||
    workBranch.trim() !== (savedConfig?.workBranch ?? employee.workRegion ?? '') ||
    poNumber.trim() !== (savedConfig?.poNumber ?? '') ||
    (draftUserConfig.bosAddition ?? 0) !== (savedConfig?.bosAddition ?? 0) ||
    (draftUserConfig.bosDeduction ?? 0) !== (savedConfig?.bosDeduction ?? 0) ||
    bosNote.trim() !== (savedConfig?.bosNote ?? '') ||
    includeInInvoice !== (savedConfig?.includeInInvoice ?? true) ||
    employerBpjsActive !== (savedConfig?.employerBpjsActive ?? false) ||
    bpjsBaseMode !== (savedConfig?.bpjsBaseMode ?? 'baseSalary') ||
    (draftUserConfig.bpjsCustomBase ?? 0) !== (savedConfig?.bpjsCustomBase ?? 0) ||
    (draftUserConfig.bpjsBpuAmount ?? 0) !== (savedConfig?.bpjsBpuAmount ?? 0);

  // Simulasi cepat kehadiran & lembur
  const [simDaysInput, setSimDaysInput] = useState(String(draftWorkDays));
  const [simOvertimeHoursInput, setSimOvertimeHoursInput] = useState('0');
  const simDays = Math.min(31, Math.max(0, parseDigits(simDaysInput, 31)));
  const simOvertimeHours = parseDecimal(simOvertimeHoursInput, 0, 200, 0);

  const simPreview = useMemo(() => {
    const fakeAttendance = Array.from({ length: simDays }, (_, idx) => ({
      id: `sim_att_${idx}`,
      uid: employee.uid,
      nik: employee.nik,
      employeeName: employee.name,
      division: employee.division,
      date: addDaysToIsoDate(periodRange.startDate, idx),
      shiftCode: employee.shiftCode,
      clockInTime: '08:00:00',
      clockInPhotoVerified: true,
      clockInLat: 0,
      clockInLng: 0,
      clockInAddress: '',
      clockInDistanceMeters: 0,
      lateMinutes: 0,
      clockOutTime: '17:00:00',
      clockOutPhotoVerified: true,
      clockOutLat: 0,
      clockOutLng: 0,
      clockOutAddress: '',
      workMinutes: 540,
      status: 'Selesai' as const,
      adminValidationStatus: 'Valid' as const,
    }));
    const fakeOvertime =
      simOvertimeHours > 0
        ? [
            {
              id: 'sim_ot',
              uid: employee.uid,
              nik: employee.nik,
              employeeName: employee.name,
              division: employee.division,
              date: periodRange.startDate,
              startTime: '17:00',
              endTime: '19:00',
              hours: simOvertimeHours,
              estimatedPay: 0,
              reason: 'Simulasi',
              status: 'Disetujui' as const,
              createdLabel: '',
              reviewedBy: '',
            },
          ]
        : [];
    return calculatePayslip(
      draftEmployee,
      selectedPeriod.key,
      selectedPeriod.label,
      fakeAttendance,
      fakeOvertime,
      payslipComponents,
      mergedSettings,
      draftUserConfig,
      periodIncomes,
      leaves
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    simDays,
    simOvertimeHours,
    draftBaseSalary,
    rawWorkDaysOverride,
    bpjsKesPercent,
    bpjsJhtPercent,
    bpjsJpPercent,
    overtimeMode,
    overtimeMultiplierInput,
    overtimeSessionRateInput,
    payoutStatus,
    resignDate,
    employerBpjsActive,
    bosAdditionInput,
    bosDeductionInput,
    selectedPeriod.key,
    selectedPeriod.label,
    periodRange.startDate,
    payslipComponents,
    mergedSettings,
    employee.uid,
    periodIncomes,
    leaves,
  ]);

  // Log aktual kehadiran & lembur di periode ini
  const periodAttendance = useMemo(
    () =>
      attendance
        .filter(
          (r) =>
            r.uid === employee.uid &&
            r.date >= periodRange.startDate &&
            r.date <= periodRange.endDate
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [attendance, employee.uid, periodRange.startDate, periodRange.endDate]
  );
  const periodOvertimes = useMemo(
    () =>
      overtimes
        .filter(
          (o) =>
            o.uid === employee.uid &&
            o.date >= periodRange.startDate &&
            o.date <= periodRange.endDate
        )
        .sort((a, b) => b.date.localeCompare(a.date)),
    [overtimes, employee.uid, periodRange.startDate, periodRange.endDate]
  );

  /** Komponen gaji yang berlaku untuk karyawan ini: global, se-divisi, atau khusus dirinya. */
  const applicableComponents = useMemo(
    () =>
      payslipComponents.filter(
        (c) =>
          c.scope === 'global' ||
          (c.scope === 'division' && c.division === employee.division) ||
          (c.scope === 'employee' && c.employeeUid === employee.uid)
      ),
    [payslipComponents, employee.uid, employee.division]
  );

  const componentScopeLabel = (comp: PayslipComponent): string => {
    if (comp.scope === 'global') return 'Semua karyawan';
    if (comp.scope === 'division') return `Divisi ${comp.division ?? '-'}`;
    return 'Karyawan ini';
  };

  const handleDailyRateEdit = (raw: string) => {
    const perDay = parseDigits(raw, 50_000_000);
    const totalMonthly = Math.min(500_000_000, perDay * draftWorkDays);
    setBaseSalaryInput(String(totalMonthly));
  };

  const handleResetDraft = () => {
    setBaseSalaryInput(String(employee.baseSalary ?? 0));
    setWorkDaysInput(String(savedConfig?.workDaysTarget ?? 0));
    setBpjsKesPercent(String(Math.round(savedEffectiveSettings.bpjsKesehatanRate * 10000) / 100));
    setBpjsJhtPercent(
      String(Math.round((savedEffectiveSettings.bpjsJhtEmployeeRate ?? 0.02) * 10000) / 100)
    );
    setBpjsJpPercent(
      String(Math.round((savedEffectiveSettings.bpjsJpEmployeeRate ?? 0.01) * 10000) / 100)
    );
    setLatePerMinuteInput(String(savedEffectiveSettings.lateDeductionPerMinute));
    setOvertimeMode(savedEffectiveSettings.overtimeRateMode);
    setOvertimeMultiplierInput(String(savedEffectiveSettings.overtimeHourlyMultiplier));
    setOvertimeSessionRateInput(String(savedEffectiveSettings.overtimeSessionRate));
    setPayoutStatus(savedConfig?.payoutStatus ?? defaultPayoutStatus);
    setResignDate(savedConfig?.resignDate ?? '');
    setWorkBranch(savedConfig?.workBranch ?? employee.workRegion ?? '');
    setPoNumber(savedConfig?.poNumber ?? '');
    setBosAdditionInput(String(savedConfig?.bosAddition ?? 0));
    setBosDeductionInput(String(savedConfig?.bosDeduction ?? 0));
    setBosNote(savedConfig?.bosNote ?? '');
    setIncludeInInvoice(savedConfig?.includeInInvoice ?? true);
    setEmployerBpjsActive(savedConfig?.employerBpjsActive ?? false);
    setBpjsBaseMode(savedConfig?.bpjsBaseMode ?? 'baseSalary');
    setBpjsCustomBaseInput(String(savedConfig?.bpjsCustomBase ?? 0));
    setBpjsBpuInput(String(savedConfig?.bpjsBpuAmount ?? 0));
  };

  const handleSave = async () => {
    if (saving) return;
    const resign = draftUserConfig.resignDate?.trim() ?? '';
    if (resign && employee.joinDate && resign < employee.joinDate) {
      onShowToast('Tanggal resign tidak boleh lebih awal dari tanggal masuk karyawan.');
      return;
    }
    if (resign && resign > wibNow.isoDate) {
      onShowToast('Tanggal resign tidak boleh di masa depan.');
      return;
    }
    setSaving(true);
    const previousBaseSalary = employee.baseSalary;
    try {
      await updateEmployeeProfile(employee.uid, {
        baseSalary: draftBaseSalary,
      });
      const cfgRes = await updateUserPayrollConfig(employee.uid, draftUserConfig);
      if (!cfgRes.ok) {
        // Jangan tinggalkan gaji baru dengan aturan payroll lama.
        await updateEmployeeProfile(employee.uid, { baseSalary: previousBaseSalary }).catch(
          () => undefined
        );
        onShowToast(cfgRes.error ?? 'Gagal menyimpan pengaturan hari kerja/potongan.');
        return;
      }
      onShowToast(
        `Gaji & aturan payroll ${employee.name} disimpan (${formatRupiah(
          Math.round(draftBaseSalary / draftWorkDays)
        )}/absen).`
      );
    } catch {
      onShowToast(`Gagal menyimpan gaji ${employee.name}. Periksa koneksi lalu coba lagi.`);
    } finally {
      setSaving(false);
    }
  };

  const openPayoutForm = () => {
    if (payoutLoad !== 'ready') return;
    if (incomeLoad === 'error') {
      onShowToast(
        'THR/bonus periode ini gagal dimuat. Muat ulang halaman sebelum menyimpan bukti transfer.'
      );
      return;
    }
    setPayoutAmountInput(String(Math.round(payout?.amount ?? slip.netPay)));
    setPayoutDateInput(payout?.paidDate || wibNow.isoDate);
    setPayoutRefInput(payout?.transferRef ?? '');
    setPayoutNoteInput(payout?.note ?? '');
    setPayoutProofUrl(payout?.proofUrl ?? '');
    setPayoutError(null);
    setPayoutFormOpen(true);
  };

  const handlePayoutProofUpload = async (file: File | undefined) => {
    if (!file) return;
    const fileError = validatePayrollPayoutProofFile(file);
    if (fileError) {
      setPayoutError(fileError);
      return;
    }
    if (!isR2StorageConfigured()) {
      setPayoutError(
        'Penyimpanan bukti (Cloudflare R2) belum dikonfigurasi. Bukti transfer tetap bisa dicatat tanpa gambar.'
      );
      return;
    }
    setPayoutProofBusy(true);
    setPayoutError(null);
    try {
      const dataUrl = await readImageDataUrl(file);
      const compressed = await compressImage(dataUrl, {
        maxBytes: 400 * 1024,
        maxSide: 1600,
      });
      const objectKey = buildR2ObjectKey(
        'payroll',
        employee.uid,
        `transfer-${selectedPeriod.key}-${Date.now()}.jpg`
      );
      const uploaded = await uploadToR2(dataUrlToBlob(compressed), objectKey);
      setPayoutProofUrl(uploaded);
    } catch (err) {
      setPayoutError(
        err instanceof Error ? err.message : 'Gagal mengunggah bukti transfer.'
      );
    } finally {
      setPayoutProofBusy(false);
    }
  };

  const handleSavePayout = async () => {
    if (savingPayout || payoutProofBusy) return;
    const amount = parseDigits(payoutAmountInput, 500_000_000);
    if (amount <= 0) {
      setPayoutError('Nominal transfer harus lebih dari Rp 0.');
      return;
    }
    const dateError = validatePayrollPayoutDate(payoutDateInput, wibNow.isoDate);
    if (dateError) {
      setPayoutError(dateError);
      return;
    }
    if (amount !== slip.netPay && !window.confirm(
      `Nominal transfer (${formatRupiah(amount)}) berbeda dari THP slip (${formatRupiah(
        slip.netPay
      )}). Simpan tetap?`
    )) {
      return;
    }
    setSavingPayout(true);
    setPayoutError(null);
    try {
      const saved = await savePayrollPayout({
        id: payout?.id,
        uid: employee.uid,
        periodKey: selectedPeriod.key,
        amount,
        ...resolvePayrollPayoutSnapshot(payout, employee, currentUser?.name),
        paidDate: payoutDateInput,
        transferRef: payoutRefInput,
        proofUrl: payoutProofUrl,
        note: payoutNoteInput,
      });
      const previousProof = payout?.proofUrl ?? '';
      setPayout(saved);
      setPayoutFormOpen(false);
      setAuditReload((value) => value + 1);
      if (
        previousProof &&
        previousProof !== saved.proofUrl &&
        isR2ObjectKey(previousProof)
      ) {
        void deleteFromR2(previousProof).catch(() => undefined);
      }
      onShowToast(
        `Bukti transfer ${selectedPeriod.label} untuk ${employee.name} disimpan (${formatRupiah(
          saved.amount
        )}).`
      );
    } catch (err) {
      setPayoutError(
        err instanceof Error ? err.message : 'Gagal menyimpan bukti transfer.'
      );
    } finally {
      setSavingPayout(false);
    }
  };

  const handleRemovePayout = async () => {
    if (!payout || savingPayout) return;
    const stateAfterCancel = resolvePayrollPayoutState({
      netPay: slip.netPay,
      payoutStatus: slip.payoutStatus,
    });
    const statusAfterCancel =
      stateAfterCancel === 'unpaid' ? 'Belum ditransfer' : 'Tidak ada transfer';
    const confirmed = window.confirm(
      `Batalkan status transfer ${selectedPeriod.label} untuk ${employee.name}? Karyawan akan kembali melihat status "${statusAfterCancel}"${payout.proofUrl ? ' dan bukti gambar akan dihapus' : ''}.`
    );
    if (!confirmed) return;
    setSavingPayout(true);
    setPayoutError(null);
    try {
      const proofToDelete = payout.proofUrl;
      await removePayrollPayout(payout.id);
      setPayout(null);
      setPayoutFormOpen(false);
      setAuditReload((value) => value + 1);
      if (proofToDelete && isR2ObjectKey(proofToDelete)) {
        void deleteFromR2(proofToDelete).catch(() => undefined);
      }
      onShowToast(`Status transfer ${selectedPeriod.label} ${employee.name} dibatalkan.`);
    } catch (err) {
      setPayoutError(
        err instanceof Error ? err.message : 'Gagal membatalkan status transfer.'
      );
    } finally {
      setSavingPayout(false);
    }
  };

  const handleAddExtraComponent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addingExtra) return;
    const amt = parseDecimal(extraAmount, 0, 500_000_000, 0);
    setAddingExtra(true);
    const res = await addPayslipComponent({
      name: extraName,
      kind: extraKind,
      basis: extraBasis,
      amount: amt,
      scope: 'employee',
      employeeUid: employee.uid,
      active: true,
    });
    setAddingExtra(false);
    if (!res.ok) {
      onShowToast(res.error ?? 'Gagal menambah item.');
      return;
    }
    onShowToast(`Item "${extraName.trim()}" ditambahkan untuk ${employee.name}.`);
    setExtraName('');
    setExtraAmount('');
  };

  /**
   * Efek status pencairan pada periode yang sedang dibuka, memakai aturan yang
   * sama dengan `calculatePayslip`: hold/batal = seluruh slip Rp 0, dan periode
   * setelah tanggal resign tidak dibayar lagi.
   */
  const payoutEffect = (() => {
    if (payoutStatus === 'resign_hold') {
      return `Resign — Hold: slip ${selectedPeriod.label} (gaji, tunjangan, BPJS, PPh 21) dikosongkan jadi Rp 0, dan karyawan tidak masuk tagihan invoice sampai statusnya dicairkan.`;
    }
    if (payoutStatus === 'batal_join') {
      return 'Batal Join: karyawan dianggap tidak pernah bekerja — slip Rp 0 dan dikeluarkan dari tagihan invoice.';
    }
    if (resignDate && periodRange.startDate > resignDate) {
      return `Periode ${selectedPeriod.label} sudah lewat dari tanggal resign ${resignDate} → slip Rp 0. Pilih periode yang memuat tanggal resign untuk melihat gaji terakhirnya.`;
    }
    if (resignDate) {
      return `Resign — Dicairkan: dibayar prorata kehadiran sampai periode yang memuat tanggal resign ${resignDate}; periode sesudahnya otomatis Rp 0.`;
    }
    return 'Aktif (Dibayarkan): slip dibayar normal sesuai kehadiran, tunjangan, dan potongan periode ini.';
  })();

  const payoutDiffers = payout ? payrollPayoutAmountDiffers(payout, slip.netPay) : false;
  const payoutTransferState =
    payoutLoad === 'ready'
      ? resolvePayrollPayoutState({
          netPay: slip.netPay,
          payoutStatus: slip.payoutStatus,
          payout,
        })
      : null;
  const payoutBankPreview = formatPayrollPayoutBank(
    payoutLoad === 'ready' && payout
      ? payout
      : {
          bankName: employee.bankName ?? '',
          bankAccountNumber: employee.bankAccountNumber ?? '',
        }
  );
  const payoutBlockedReason =
    !payout && isDirty
      ? 'Simpan perubahan pengaturan gaji dulu supaya nominal yang ditandai adalah slip tersimpan.'
      : !payout && slip.netPay <= 0
        ? 'Take Home Pay periode ini Rp 0, jadi tidak ada transfer yang perlu dicatat.'
        : null;

  return (
    <div className="space-y-5">
      {/* Bar Navigasi Kembali & Pilih Periode */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs sm:text-sm font-extrabold text-[#0B2453] inline-flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Daftar Slip Gaji</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Pilih periode slip gaji karyawan"
            value={selectedPeriod.key}
            onChange={(e) => setPeriodKey(e.target.value)}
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
            onClick={() => window.print()}
            className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            <span>Cetak / PDF</span>
          </button>
        </div>
      </div>

      {/* Hero Identitas User & Total yang Harus Dibayarkan */}
      <section className="rounded-3xl bg-gradient-to-br from-[#0A1E46] via-[#122D65] to-[#0B2250] p-5 sm:p-6 text-white shadow-[0_10px_30px_rgba(11,36,83,0.18)] border-b-4 border-[#C69214] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <EmployeeAvatar
              name={employee.name}
              photoUrl={employee.photoUrl}
              className="w-14 h-14"
              textClassName="text-base"
            />
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#F3CA62]">
                Rincian Gaji &amp; Kehadiran Karyawan
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold truncate">{employee.name}</h2>
              <p className="text-xs text-slate-200 truncate">
                {employee.nik} &bull; {employee.position} &bull; {employee.division} &bull;{' '}
                {employee.contractType}
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3 text-left lg:text-right shrink-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-200">
              Total yang Harus Dibayarkan ({selectedPeriod.label})
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-[#F5D36C] mt-0.5">
              {formatRupiah(slip.netPay)}
            </div>
            <div className="text-[11px] text-slate-200 mt-0.5">
              {isDirty ? 'Pratinjau perubahan belum disimpan' : 'Sesuai absensi & aturan tersimpan'}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1 text-xs">
          <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2">
            <div className="text-[10px] text-slate-300 uppercase font-bold">Gaji / 1x Absen</div>
            <div className="font-mono font-extrabold text-white mt-0.5">
              {formatRupiah(slip.dailyBaseRate)}
            </div>
            <div className="text-[10px] text-amber-200">
              Target {slip.workDaysTarget} hari = {formatRupiah(draftBaseSalary)}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2">
            <div className="text-[10px] text-slate-300 uppercase font-bold">Kehadiran Kantor</div>
            <div className="font-mono font-extrabold text-emerald-300 mt-0.5">
              {slip.attendanceDays} / {slip.workDaysTarget} hari
            </div>
            <div className="text-[10px] text-slate-200">
              Gaji hadir: {formatRupiah(slip.earnedBasePay)}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2">
            <div className="text-[10px] text-slate-300 uppercase font-bold">Lembur Disetujui</div>
            <div className="font-mono font-extrabold text-[#F4CE6A] mt-0.5">
              {formatRupiah(slip.overtimePay)}
            </div>
            <div className="text-[10px] text-slate-200">
              {slip.overtimeHours > 0
                ? `${slip.overtimeHours} jam (${formatRupiah(hourlyOvertimePay)}/jam)`
                : `Tarif ${formatRupiah(hourlyOvertimePay)}/jam`}
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 px-3 py-2">
            <div className="text-[10px] text-slate-300 uppercase font-bold">Total Potongan</div>
            <div className="font-mono font-extrabold text-[#FCA5A5] mt-0.5">
              −{formatRupiah(slip.totalDeductions)}
            </div>
            <div className="text-[10px] text-slate-200">BPJS, telat &amp; potongan user</div>
          </div>
        </div>
      </section>

      {incomeLoad === 'error' && (
        <section className="rounded-3xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-800">
          THR/bonus/insentif periode ini gagal dimuat. Slip dan nominal transfer belum memuat
          penghasilan tersebut — muat ulang halaman sebelum menyimpan bukti transfer.
        </section>
      )}

      {/* Bukti Transfer Gaji Bulanan */}
      <section className="no-print rounded-3xl bg-white p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-[#0B2453] flex items-center gap-2">
              <BadgeCheck className="h-4 w-4 text-[#C69214]" />
              Bukti Transfer Gaji — {selectedPeriod.label}
            </h3>
            <p className="text-xs text-slate-500">
              Catat gaji yang sudah masuk rekening karyawan. Nominal, rekening, tanggal, dan
              referensi disimpan sebagai bukti dan tampil di slip karyawan.
            </p>
          </div>
          <span
            className={`shrink-0 text-[10px] font-extrabold px-2.5 py-1 rounded-full border ${
              payoutLoad === 'error'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : payoutLoad === 'loading'
                  ? 'bg-slate-50 text-slate-600 border-slate-200'
                  : payout
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : payoutTransferState === 'unpaid'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
            }`}
          >
            {payoutLoad === 'error'
              ? 'Status Gagal Dimuat'
              : payoutLoad === 'loading'
                ? 'Memuat Status...'
                : payout
                  ? 'Sudah Ditransfer'
                  : payoutTransferState === 'unpaid'
                    ? 'Belum Ditransfer'
                    : 'Tidak Ada Transfer'}
          </span>
        </div>

        {payoutError && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
            {payoutError}
          </div>
        )}

        {payoutLoad !== 'ready' && (
          <div
            className={`rounded-2xl border px-4 py-3.5 text-xs ${
              payoutLoad === 'error'
                ? 'border-rose-300 bg-rose-50 text-rose-950'
                : 'border-slate-300 bg-slate-50 text-slate-700'
            }`}
          >
            <p className="font-extrabold">
              {payoutLoad === 'error'
                ? 'Status transfer tidak dapat dimuat.'
                : 'Memuat status transfer periode ini...'}
            </p>
            <p className="mt-1">
              {payoutLoad === 'error'
                ? 'Jangan menandai ulang sebelum status berhasil dimuat. Data yang gagal dimuat tidak sama dengan belum ditransfer.'
                : 'Tombol tandai/ubah/batalkan transfer dinonaktifkan sampai status selesai dimuat.'}
            </p>
            {payoutLoad === 'error' && (
              <button
                type="button"
                onClick={retryPayout}
                className="mt-2 h-8 px-3 rounded-lg border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 text-[11px] font-extrabold cursor-pointer"
              >
                Coba Lagi
              </button>
            )}
          </div>
        )}

        {payoutLoad === 'ready' && !payoutFormOpen && payout && (
          <div className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4 text-xs">
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-emerald-700">
                  Nominal Ditransfer
                </div>
                <div className="font-mono font-extrabold text-emerald-900 mt-0.5">
                  {formatRupiah(payout.amount)}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFD] border border-slate-200 px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Tanggal Transfer
                </div>
                <div className="font-bold text-[#0B2453] mt-0.5">
                  {formatIndonesianDateFromIso(payout.paidDate)}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFD] border border-slate-200 px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Rekening Tujuan
                </div>
                <div className="font-bold text-[#0B2453] mt-0.5">
                  {formatPayrollPayoutBank(payout)}
                </div>
                {payout.bankAccountName && (
                  <div className="text-[10px] text-slate-500 truncate">
                    a.n. {payout.bankAccountName}
                  </div>
                )}
              </div>
              <div className="rounded-xl bg-[#F8FAFD] border border-slate-200 px-3 py-2">
                <div className="text-[10px] font-bold uppercase text-slate-500">
                  Referensi Transfer
                </div>
                <div className="font-mono font-bold text-[#0B2453] mt-0.5 truncate">
                  {payout.transferRef || '—'}
                </div>
              </div>
            </div>

            {payout.note && (
              <p className="text-xs text-slate-600">
                <strong className="text-[#0B2453]">Catatan:</strong> {payout.note}
              </p>
            )}

            {payoutDiffers && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-[11px] font-semibold text-amber-900">
                Nominal slip sekarang {formatRupiah(slip.netPay)} berbeda dari nominal yang
                ditransfer {formatRupiah(payout.amount)}. Bukti transfer tetap memakai nominal
                saat transfer; ubah bukti hanya bila memang ada transfer susulan.
              </div>
            )}

            <p className="text-[11px] text-slate-500">
              Dicatat oleh <strong className="text-[#0B2453]">{payout.recordedBy || '—'}</strong>
              {payout.createdAt ? ` • ${payout.createdAt}` : ''}
              {payout.updatedAt && payout.updatedAt !== payout.createdAt
                ? ` • Diperbarui ${payout.updatedAt}`
                : ''}
            </p>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {payout.proofUrl && (
                <button
                  type="button"
                  onClick={() => setProofPreviewOpen(true)}
                  className="h-9 px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>Lihat Bukti Gambar</span>
                </button>
              )}
              <button
                type="button"
                disabled={savingPayout}
                onClick={openPayoutForm}
                className="h-9 px-3.5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <BadgeCheck className="w-3.5 h-3.5 text-[#F4CE6A]" />
                <span>Ubah Bukti Transfer</span>
              </button>
              <button
                type="button"
                disabled={savingPayout}
                onClick={() => void handleRemovePayout()}
                className="h-9 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Batalkan Transfer</span>
              </button>
            </div>
          </div>
        )}

        {payoutLoad === 'ready' && !payoutFormOpen && !payout && payoutTransferState === 'not_applicable' && (
          <div className="rounded-2xl border border-slate-300 bg-slate-50 px-4 py-3.5 text-xs text-slate-700">
            <p className="font-extrabold">Tidak ada transfer untuk periode ini.</p>
            <p className="mt-1">
              Slip {selectedPeriod.label} bernilai Rp 0
              {slip.payoutStatus === 'resign_hold' || slip.payoutStatus === 'batal_join'
                ? ` (status ${PAYOUT_STATUS_LABELS[slip.payoutStatus]})`
                : ''}
              , jadi tidak ada Take Home Pay yang perlu ditransfer. Tombol tandai transfer tidak
              ditampilkan.
            </p>
          </div>
        )}

        {payoutLoad === 'ready' && !payoutFormOpen && !payout && payoutTransferState === 'unpaid' && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3.5 text-xs text-amber-950">
            <p className="font-extrabold">Belum ada catatan transfer untuk periode ini.</p>
            <p className="mt-1">
              Karyawan saat ini melihat status <strong>Belum ditransfer</strong> di slip gaji.
              Tandai setelah dana benar-benar masuk ke rekening karyawan.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(payoutBlockedReason) || savingPayout}
                onClick={openPayoutForm}
                className="h-9 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <BadgeCheck className="w-3.5 h-3.5 text-[#F4CE6A]" />
                <span>Tandai Sudah Transfer</span>
              </button>
              <span className="text-[11px] font-semibold text-amber-900">
                Rekening: {payoutBankPreview}
              </span>
            </div>
            {payoutBlockedReason && (
              <p className="mt-2 text-[11px] font-bold text-amber-900">{payoutBlockedReason}</p>
            )}
            {!employee.bankAccountNumber && (
              <p className="mt-1 text-[11px] text-amber-900">
                Nomor rekening belum diisi di Detail Karyawan. Bukti tetap bisa disimpan, tetapi
                rekening tujuan akan kosong.
              </p>
            )}
          </div>
        )}

        {payoutLoad === 'ready' && payoutFormOpen && (
          <div className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">
                  Nominal Ditransfer (Rp)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(payoutAmountInput)}
                  onChange={(e) =>
                    setPayoutAmountInput(e.target.value.replace(/[^0-9]/g, ''))
                  }
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold text-slate-900 focus:border-[#0B2453] focus:outline-none"
                />
                <span className="block text-[10px] text-slate-500">
                  Default Take Home Pay slip: {formatRupiah(slip.netPay)}
                </span>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Tanggal Transfer</span>
                <input
                  type="date"
                  max={wibNow.isoDate}
                  value={payoutDateInput}
                  onChange={(e) => setPayoutDateInput(e.target.value)}
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold text-slate-900 focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">
                  No. Referensi / Berita Transfer
                </span>
                <input
                  type="text"
                  maxLength={80}
                  value={payoutRefInput}
                  onChange={(e) => setPayoutRefInput(e.target.value)}
                  placeholder="mis. TRX-8891 atau nomor mutasi bank"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-900 focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Catatan (opsional)</span>
                <input
                  type="text"
                  maxLength={300}
                  value={payoutNoteInput}
                  onChange={(e) => setPayoutNoteInput(e.target.value)}
                  placeholder="mis. transfer susulan / koreksi rekening"
                  className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B2453] focus:outline-none"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-[#F8FAFD] px-3.5 py-3">
                <div className="text-[11px] font-bold text-slate-600">
                  {payout
                    ? 'Rekening tujuan (snapshot saat transfer)'
                    : 'Rekening tujuan (otomatis dari profil)'}
                </div>
                <div className="mt-1 text-sm font-extrabold text-[#0B2453]">
                  {payoutBankPreview}
                </div>
                {(payout?.bankAccountName || employee.bankAccountName) && (
                  <div className="text-[11px] text-slate-500">
                    a.n. {payout?.bankAccountName || employee.bankAccountName}
                  </div>
                )}
                <label className="mt-3 inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-extrabold text-[#0B2453] cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {payoutProofBusy
                      ? 'Mengunggah...'
                      : payoutProofUrl
                        ? 'Ganti Bukti Gambar'
                        : 'Pilih Bukti Gambar'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={payoutProofBusy}
                    onChange={(e) => {
                      void handlePayoutProofUpload(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                <p className="mt-1.5 text-[10px] text-slate-500">
                  Gambar dikompres maks. 400 KB. Opsional; status tetap tersimpan tanpa gambar.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-2 grid place-items-center min-h-[120px]">
                {payoutProofUrl ? (
                  <div className="text-center space-y-1.5">
                    <R2Image
                      src={payoutProofUrl}
                      variant="thumb"
                      alt={`Pratinjau bukti transfer ${employee.name}`}
                      className="mx-auto max-h-20 rounded-lg border border-slate-200 object-contain"
                    />
                    <div className="flex items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setProofPreviewOpen(true)}
                        className="text-[11px] font-extrabold text-[#0B2453] underline cursor-pointer"
                      >
                        Perbesar bukti
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm('Hapus gambar bukti transfer ini?')) return;
                          setPayoutProofUrl('');
                        }}
                        className="text-[11px] font-extrabold text-rose-700 underline cursor-pointer"
                      >
                        Hapus bukti
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">Belum ada gambar bukti.</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1 border-t border-slate-100">
              <button
                type="button"
                disabled={savingPayout}
                onClick={() => {
                  setPayoutFormOpen(false);
                  setPayoutError(null);
                }}
                className="h-9 px-3.5 rounded-xl border border-slate-300 text-[11px] font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingPayout || payoutProofBusy}
                onClick={() => void handleSavePayout()}
                className="h-9 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5 text-[#F4CE6A]" />
                <span>{savingPayout ? 'Menyimpan...' : 'Simpan Bukti Transfer'}</span>
              </button>
            </div>
          </div>
        )}

        {(payoutAudit.length > 0 || payoutAuditError) && (
          <div className="rounded-2xl border border-slate-200 bg-[#F8FAFD] px-3.5 py-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-extrabold uppercase tracking-wide text-[#0B2453]">
                Riwayat Transfer
              </div>
              <span className="text-[10px] text-slate-500">
                {payoutAudit.length > 0 ? `${payoutAudit.length} terakhir` : 'HRD saja'}
              </span>
            </div>
            {payoutAuditError ? (
              <p className="text-[11px] text-rose-700">
                Riwayat audit tidak dapat dimuat.{' '}
                <button
                  type="button"
                  onClick={() => setAuditReload((value) => value + 1)}
                  className="underline font-extrabold cursor-pointer"
                >
                  Coba Lagi
                </button>
              </p>
            ) : (
              <ul className="space-y-1.5 text-[11px]">
                {payoutAudit.slice(0, 6).map((event) => (
                  <li
                    key={event.id}
                    className="flex items-start justify-between gap-3 border-b border-slate-100 pb-1.5 last:border-0 last:pb-0"
                  >
                    <span className="text-slate-700">
                      <strong className="text-[#0B2453]">
                        {event.action === 'INSERT'
                          ? 'Dicatat'
                          : event.action === 'UPDATE'
                            ? 'Diubah'
                            : 'Dibatalkan'}
                      </strong>{' '}
                      • {event.actorName || event.actorUid || 'Tidak diketahui'}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">
                      {event.createdAt ?? '—'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {proofPreviewOpen && payoutProofUrl && (
          <ImageZoomModal
            src={payoutProofUrl}
            title={`Bukti Transfer — ${employee.name} (${selectedPeriod.label})`}
            alt={`Bukti transfer ${employee.name} ${selectedPeriod.label}`}
            onClose={() => setProofPreviewOpen(false)}
          />
        )}
      </section>

      {/* Status Pencairan & Tanggal Resign */}
      <section className="no-print rounded-3xl bg-white p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-[#0B2453] flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#C69214]" />
              Status Pencairan &amp; Tanggal Resign
            </h3>
            <p className="text-xs text-slate-500">
              Menentukan slip periode ini dibayar atau tidak, dan sampai bulan apa. Pratinjau slip
              di kanan langsung berubah; simpan dengan tombol{' '}
              <strong>Simpan Pengaturan Gaji User</strong>.
            </p>
          </div>
          <span
            className={`shrink-0 text-[10px] font-extrabold px-2.5 py-1 rounded-full border ${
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
            {isDirty ? ' • belum disimpan' : ''}
          </span>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          {(
            [
              { id: 'active', hint: 'Dibayar normal setiap periode.' },
              { id: 'resign_paid', hint: 'Dibayar sampai bulan resign, lalu stop.' },
              { id: 'resign_hold', hint: 'Slip & PPh 21 Rp 0, tidak ditagihkan.' },
              { id: 'batal_join', hint: 'Tidak pernah bekerja, slip Rp 0.' },
            ] as Array<{ id: EmployeePayoutStatus; hint: string }>
          ).map((option) => {
            const active = payoutStatus === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setPayoutStatus(option.id)}
                className={`cursor-pointer rounded-2xl border px-3 py-2 text-left transition-colors ${
                  active
                    ? 'border-[#0B2453] bg-[#EAF2FD] text-[#0B2453]'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span className="block text-[11px] font-extrabold">
                  {PAYOUT_STATUS_LABELS[option.id]}
                </span>
                <span className="block text-[10px] leading-tight opacity-80">{option.hint}</span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-slate-600 block">Tanggal Resign</span>
            <input
              type="date"
              aria-label="Tanggal resign"
              value={resignDate}
              onChange={(e) => setResignDate(e.target.value)}
              className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold text-slate-900 focus:border-[#0B2453] focus:outline-none"
            />
            <span className="block text-[10px] text-slate-500">
              Kosongkan bila masih aktif. Periode setelah tanggal ini otomatis Rp 0.
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 self-start rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
            <input
              type="checkbox"
              checked={includeInInvoice}
              onChange={(e) => setIncludeInInvoice(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-[#0B2453]"
            />
            <span>
              <span className="font-extrabold text-[#0B2453]">Masukkan ke tagihan invoice klien</span>
              <span className="block text-[10px] leading-tight">
                Matikan bila biaya karyawan ini tidak ditagihkan ke klien (tetap muncul di daftar
                dikecualikan pada Invoice Klien).
              </span>
            </span>
          </label>
        </div>

        <p
          role="status"
          className="rounded-xl border border-[#F3D88B] bg-[#FFF8E6] px-3 py-2 text-[11px] leading-relaxed text-[#7A5A08]"
        >
          {payoutEffect}
        </p>
        <PayoutStatusGuide />
        <p className="text-[10.5px] text-slate-500">
          Status ini tersimpan di konfigurasi payroll user (kolom{' '}
          <span className="font-mono">payout_status</span>) — sama dengan dropdown di Invoice Klien.
          Tanggal resign tersimpan di <span className="font-mono">resign_date</span> dan dipakai
          perhitungan slip, tagihan, serta Kertas Kerja PPh 21.
        </p>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Kolom Kiri (7/12): Editor Gaji, BPJS, Lembur, & Potongan Khusus User */}
        <div className="xl:col-span-7 space-y-5 no-print">
          {/* 1. Editor Gaji & Target Absen */}
          <section className="rounded-3xl bg-white p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#0B2453]">
                  1. Pengaturan Gaji &amp; Hitungan Per Absen
                </h3>
                <p className="text-xs text-slate-500">
                  Periode aktif: <strong>{periodRange.rangeLabel}</strong> &bull; Standar 6 HK:{' '}
                  <strong>{periodRange.standardSixDayWorkDays} hari</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isDirty && (
                  <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-[#FFF8E6] text-[#9B710D] border border-[#F3D88B]">
                    Ada Perubahan
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 block">
                  Target Gaji Bulanan (Rp)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Target gaji bulanan"
                  value={formatThousands(baseSalaryInput)}
                  onChange={(e) => setBaseSalaryInput(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold text-slate-900 focus:border-[#0B2453] focus:outline-none"
                />
                <span className="text-[10px] font-mono text-slate-500 block">
                  {formatRupiah(draftBaseSalary)}
                </span>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 block">
                  Target Hari Kerja (0 = Standar)
                </span>
                <input
                  type="number"
                  min={0}
                  max={31}
                  aria-label="Target hari kerja per bulan"
                  value={workDaysInput}
                  onChange={(e) => setWorkDaysInput(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold text-slate-900 focus:border-[#0B2453] focus:outline-none"
                />
                <span className="text-[10px] text-slate-500 block">
                  Efektif: {draftWorkDays} hr (isi 26 jika Off 5x)
                </span>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-[#0B2453] block">
                  Gaji per 1x Absen Hadir (Rp)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Gaji per satu kali absen"
                  value={formatThousands(dailyRateInputVal)}
                  onChange={(e) => handleDailyRateEdit(e.target.value)}
                  className="w-full h-10 rounded-xl border border-[#C69214] bg-[#FFFBEB] px-3 text-sm font-mono font-extrabold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                />
                <span className="text-[10px] font-mono text-[#9B710D] block">
                  {formatRupiah(dailyRateInputVal)} / hadir
                </span>
              </label>
            </div>

            <div className="rounded-2xl bg-[#EEF3FA] border border-blue-200/80 px-4 py-3 text-xs text-[#0B2453] space-y-1">
              <div className="font-extrabold">
                Rumus Kehadiran {employee.name}:
              </div>
              <p className="leading-relaxed">
                Target <strong>{draftWorkDays} hari kerja</strong> ={' '}
                <strong className="font-mono">{formatRupiah(draftBaseSalary)}</strong> &rarr;
                setiap absen hadir mendapat{' '}
                <strong className="font-mono">{formatRupiah(dailyRateInputVal)}</strong>.
              </p>
            </div>

            <div className="border-t border-slate-100 pt-4 space-y-3">
              <div>
                <h4 className="text-sm font-extrabold text-[#0B2453]">
                  Tunjangan &amp; Potongan Tambahan (Khusus {employee.name})
                </h4>
                <p className="text-xs text-slate-500">
                  Semua tunjangan (jabatan, makan &amp; transport, dsb.) serta potongan khusus
                  (mis. BPJS Pensiun, Kasbon, Iuran) dikelola di sini — dibayar penuh setiap bulan
                  tanpa diprorata kehadiran.
                </p>
              </div>

              <form
                onSubmit={handleAddExtraComponent}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
              >
                <input
                  type="text"
                  required
                  placeholder="Nama item (mis. BPJS Pensiun / Kasbon)"
                  value={extraName}
                  onChange={(e) => setExtraName(e.target.value)}
                  className="h-10 rounded-xl border border-slate-300 px-3 text-xs sm:col-span-4 focus:border-[#0B2453] focus:outline-none"
                />
                <select
                  aria-label="Jenis item tambahan"
                  value={extraKind}
                  onChange={(e) => setExtraKind(e.target.value as PayslipComponent['kind'])}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold sm:col-span-3"
                >
                  <option value="deduction">Potongan (−)</option>
                  <option value="earning">Penerimaan (+)</option>
                </select>
                <select
                  aria-label="Dasar perhitungan item"
                  value={extraBasis}
                  onChange={(e) => {
                    const nextBasis = e.target.value as PayslipComponent['basis'];
                    setExtraBasis(nextBasis);
                    if (nextBasis === 'nominal') {
                      setExtraAmount((prev) => prev.replace(/[^0-9]/g, ''));
                    }
                  }}
                  className="h-10 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold sm:col-span-2"
                >
                  <option value="nominal">Nominal Rp</option>
                  <option value="persenGajiPokok">% Gaji</option>
                </select>
                {extraBasis === 'nominal' ? (
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    placeholder="Rp"
                    value={formatThousands(extraAmount)}
                    onChange={(e) => setExtraAmount(e.target.value.replace(/[^0-9]/g, ''))}
                    className="h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold sm:col-span-2 focus:border-[#0B2453] focus:outline-none"
                  />
                ) : (
                  <input
                    type="number"
                    required
                    min={0}
                    max={100}
                    step={0.1}
                    placeholder="%"
                    value={extraAmount}
                    onChange={(e) => setExtraAmount(e.target.value)}
                    className="h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold sm:col-span-2 focus:border-[#0B2453] focus:outline-none"
                  />
                )}
                <button
                  type="submit"
                  disabled={addingExtra}
                  aria-label="Tambah item gaji khusus user"
                  className="h-10 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer sm:col-span-1 disabled:opacity-60"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </form>

              {applicableComponents.length === 0 ? (
                <p className="text-xs text-slate-500">
                  Belum ada tunjangan/potongan komponen yang berlaku untuk {employee.name}.
                </p>
              ) : (
                <div className="space-y-2">
                  {applicableComponents.map((comp) => (
                    <div
                      key={comp.id}
                      className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                            comp.kind === 'earning'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {comp.kind === 'earning' ? 'Tambah (+)' : 'Potong (−)'}
                        </span>
                        <span className="font-bold text-[#0B2453] truncate">{comp.name}</span>
                        <span className="font-mono font-bold text-slate-600">
                          {formatPayslipComponentBasis(comp)}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-500">
                          {componentScopeLabel(comp)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void updatePayslipComponent(comp.id, { active: !comp.active })
                          }
                          className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border cursor-pointer ${
                            comp.active
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          {comp.active ? 'Aktif' : 'Non-Aktif'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Hapus ${comp.name}`}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Hapus komponen "${comp.name}"? Slip dan PPh 21 periode ini langsung berubah.`
                              )
                            ) {
                              return;
                            }
                            void deletePayslipComponent(comp.id).then(() =>
                              onShowToast(`Item "${comp.name}" dihapus.`)
                            );
                          }}
                          className="h-7 w-7 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* 2. Potongan BPJS, Keterlambatan, & Lembur Khusus User */}
          <section className="rounded-3xl bg-white p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-[#0B2453]">
                2. Potongan BPJS, Keterlambatan &amp; Tarif Lembur User
              </h3>
              <p className="text-xs text-slate-500">
                Pengaturan ini berlaku khusus untuk {employee.name} (dapat berbeda antar karyawan).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <label className="block space-y-1 sm:col-span-2 lg:col-span-3">
                <span className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>Gaji Dasar Potongan BPJS (Rp)</span>
                  <span className="font-mono text-[#0B2453]">
                    Aktif: {formatRupiah(effectiveBpjsBase)}
                  </span>
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Gaji dasar potongan BPJS"
                  placeholder={`Ikut Target Gaji Bulanan (${formatRupiah(draftBaseSalary)})`}
                  value={bpjsBaseMode === 'custom' && draftBpjsCustomBase > 0 ? formatThousands(bpjsCustomBaseInput) : ''}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/[^0-9]/g, '');
                    setBpjsCustomBaseInput(digits);
                    const val = parseDigits(digits, 500_000_000);
                    setBpjsBaseMode(val > 0 ? 'custom' : 'baseSalary');
                  }}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
                <span className="text-[10px] text-slate-500 block">
                  Nominal gaji yang dijadikan dasar potongan BPJS Kesehatan &amp; BPJS TK. Kosongkan atau isi 0 untuk mengikuti Target Gaji Bulanan ({formatRupiah(draftBaseSalary)}).
                </span>
              </label>

              <label className="block space-y-1">
                <span className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>BPJS Kesehatan (%)</span>
                  <span className="font-mono text-rose-700">
                    {formatRupiah(
                      Math.round(effectiveBpjsBase * (draftUserConfig.bpjsKesehatanRate ?? 0))
                    )}
                  </span>
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={bpjsKesPercent}
                  onChange={(e) => setBpjsKesPercent(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>JHT Karyawan (%)</span>
                  <span className="font-mono text-rose-700">
                    {formatRupiah(
                      Math.round(effectiveBpjsBase * (draftUserConfig.bpjsJhtEmployeeRate ?? 0))
                    )}
                  </span>
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={bpjsJhtPercent}
                  onChange={(e) => setBpjsJhtPercent(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>JP Karyawan (%)</span>
                  <span className="font-mono text-rose-700">
                    {formatRupiah(
                      Math.round(effectiveJpBase * (draftUserConfig.bpjsJpEmployeeRate ?? 0))
                    )}
                  </span>
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={bpjsJpPercent}
                  onChange={(e) => setBpjsJpPercent(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
                <span className="text-[10px] text-slate-500 block">
                  JP dibatasi upah maksimal {jpSalaryCap > 0 ? formatRupiah(jpSalaryCap) : 'sesuai ketentuan'}.
                </span>
              </label>

              <div className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                  <span>PPh 21 TER (otomatis)</span>
                  <span className="font-mono text-rose-700">{formatRupiah(slip.pph21)}</span>
                </span>
                <span className="block text-[11px] font-semibold text-[#0B2453]">
                  {slip.pph21Ter ?? '-'} &bull; PTKP {slip.pph21Ptkp ?? '-'}
                </span>
                <span className="block text-[10px] text-slate-500">
                  Bruto {formatRupiah(slip.pph21TaxableGross ?? slip.grossPay)} &times; tarif
                  efektif
                  {employee.npwpNumber?.trim() ? '' : ' + 20% (belum punya NPWP)'}. PTKP diambil
                  dari Data Karyawan &rarr; Detail Karyawan.
                </span>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 block">
                  Denda Telat (Rp / menit)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(latePerMinuteInput)}
                  onChange={(e) => setLatePerMinuteInput(e.target.value.replace(/[^0-9]/g, ''))}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600 block">
                  Mode Insentif Lembur
                </span>
                <select
                  value={overtimeMode}
                  onChange={(e) => setOvertimeMode(e.target.value as OvertimeRateMode)}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold focus:border-[#0B2453] focus:outline-none"
                >
                  <option value="perJam">Per Jam (pengali × upah/jam)</option>
                  <option value="perSesi">Per Sesi (nominal tetap)</option>
                </select>
              </label>

              {overtimeMode === 'perJam' ? (
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600 block">
                    Pengali Lembur / Jam
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.1}
                    value={overtimeMultiplierInput}
                    onChange={(e) => setOvertimeMultiplierInput(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                  />
                </label>
              ) : (
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600 block">
                    Tarif Lembur / Sesi (Rp)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formatThousands(overtimeSessionRateInput)}
                    onChange={(e) =>
                      setOvertimeSessionRateInput(e.target.value.replace(/[^0-9]/g, ''))
                    }
                    className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                  />
                </label>
              )}

              <div className="rounded-xl bg-[#F8FAFD] border border-slate-200 px-3 py-2 flex flex-col justify-center">
                <div className="text-[10px] font-bold text-slate-500 uppercase">
                  {overtimeMode === 'perJam' ? 'Nilai 1 Jam Lembur' : 'Nilai 1 Sesi Lembur'}
                </div>
                <div className="text-sm font-extrabold font-mono text-emerald-700 mt-0.5">
                  {formatRupiah(hourlyOvertimePay)}
                </div>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100">
              {isDirty && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleResetDraft}
                  className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="h-10 px-5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 shadow-xs"
              >
                <Save className="w-4 h-4 text-[#F4CE6A]" />
                <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan Gaji User'}</span>
              </button>
            </div>
          </section>

        </div>

        {/* Kolom Kanan (5/12): Slip Gaji Periode + Kalkulator Simulasi + Log Hadir/Lembur */}
        <div className="xl:col-span-5 space-y-5">
          {/* Rincian Slip Gaji (juga tampil saat Print/PDF) */}
          <section className="rounded-3xl bg-white p-5 sm:p-6 border border-slate-200/80 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <SbumBadgeIcon className="w-9 h-9" />
                <div>
                  <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                    Rincian Slip Gaji
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {employee.name} &bull; {slip.periodRangeLabel ?? selectedPeriod.label}
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono font-bold px-2.5 py-1 rounded-full bg-[#EEF3FA] text-[#0B2453]">
                {slip.attendanceDays}/{slip.workDaysTarget} hadir
              </span>
            </div>

            {slip.attendanceDays === 0 && slip.overtimePay === 0 && (
              <div className="rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  User belum memiliki absensi masuk pada periode <strong>{selectedPeriod.label}</strong>,
                  sehingga gaji kehadiran bulan ini masih <strong>Rp 0</strong>.
                </span>
              </div>
            )}

            <div className="space-y-3">
              <div className="rounded-2xl border border-slate-200/80 p-3.5 space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-700 flex items-center gap-1.5">
                  <Banknote className="w-3.5 h-3.5" />
                  <span>Penerimaan</span>
                </div>
                <div className="space-y-1.5 text-xs">
                  {slip.earnings.map((line, idx) => (
                    <div key={`${line.code}-${idx}`} className="flex justify-between gap-2">
                      <span className="text-slate-600">{line.label}</span>
                      <span className="font-mono font-bold text-slate-900 whitespace-nowrap">
                        {formatRupiah(line.amount)}
                      </span>
                    </div>
                  ))}
                  <div className="pt-2 border-t border-slate-200 flex justify-between font-extrabold text-[#0B2453]">
                    <span>Total Penerimaan</span>
                    <span className="font-mono">{formatRupiah(slip.grossPay)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200/80 p-3.5 space-y-2">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-rose-700">
                  Potongan (BPJS, Telat &amp; Lainnya)
                </div>
                <div className="space-y-1.5 text-xs">
                  {slip.deductions.length === 0 ? (
                    <p className="text-slate-500">Tidak ada potongan pada periode ini.</p>
                  ) : (
                    slip.deductions.map((line) => (
                      <div key={line.code} className="flex justify-between gap-2">
                        <span className="text-slate-600">{line.label}</span>
                        <span className="font-mono font-bold text-rose-700 whitespace-nowrap">
                          −{formatRupiah(line.amount)}
                        </span>
                      </div>
                    ))
                  )}
                  <div className="pt-2 border-t border-slate-200 flex justify-between font-extrabold text-rose-700">
                    <span>Total Potongan</span>
                    <span className="font-mono">{formatRupiah(slip.totalDeductions)}</span>
                  </div>
                </div>
              </div>

              <div
                className={`rounded-xl border px-3 py-2 text-[11px] font-semibold ${
                  payoutLoad === 'error'
                    ? 'border-rose-200 bg-rose-50 text-rose-900'
                    : payoutLoad === 'loading'
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : payout
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : payoutTransferState === 'unpaid'
                          ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                {payoutLoad === 'loading'
                  ? 'Memuat status transfer...'
                  : payoutLoad === 'error'
                    ? 'Status transfer tidak dapat dimuat — jangan anggap belum ditransfer.'
                    : payout
                      ? `Sudah ditransfer ${formatIndonesianDateFromIso(payout.paidDate)} • ${formatPayrollPayoutBank(payout)}${payout.transferRef ? ` • Ref ${payout.transferRef}` : ''}`
                      : payoutTransferState === 'unpaid'
                        ? 'Belum ditransfer — belum ada bukti transfer untuk periode ini.'
                        : `Tidak ada transfer — slip ${selectedPeriod.label} Rp 0${slip.payoutStatus === 'resign_hold' || slip.payoutStatus === 'batal_join' ? ` (${PAYOUT_STATUS_LABELS[slip.payoutStatus]})` : ''}.`}
              </div>

              <div className="rounded-2xl bg-gradient-to-r from-[#0B2453] to-[#163A7A] p-4 text-white flex items-center justify-between gap-3 border-b-4 border-[#C69214]">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-200">
                    Total yang Harus Dibayarkan
                  </div>
                  <div className="text-[11px] text-slate-200">Take Home Pay</div>
                </div>
                <div className="text-xl font-extrabold font-mono tabular-nums text-[#F5D36C]">
                  {formatRupiah(slip.netPay)}
                </div>
              </div>
            </div>
          </section>

          {/* Simulasi Cepat (mis. 26 hari kerja + lembur) */}
          <section className="no-print rounded-3xl bg-white p-5 border border-slate-200/80 shadow-xs space-y-3.5">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-[#C69214]" />
              <h3 className="text-sm font-extrabold text-[#0B2453]">
                Simulasi Gaji (Hadir &amp; Lembur)
              </h3>
            </div>
            <p className="text-[11px] text-slate-500">
              Uji perhitungan bila user hadir sejumlah hari tertentu atau lembur (tidak mengubah
              data absensi asli).
            </p>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Simulasi Hari Hadir</span>
                <input
                  type="number"
                  min={0}
                  max={31}
                  value={simDaysInput}
                  onChange={(e) => setSimDaysInput(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Simulasi Jam Lembur</span>
                <input
                  type="number"
                  min={0}
                  max={200}
                  step={0.5}
                  value={simOvertimeHoursInput}
                  onChange={(e) => setSimOvertimeHoursInput(e.target.value)}
                  className="w-full h-9 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold focus:border-[#0B2453] focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[0, 1, Math.floor(draftWorkDays / 2), draftWorkDays].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setSimDaysInput(String(d))}
                  className="h-7 px-2.5 rounded-lg bg-[#EEF3FA] hover:bg-[#DDE7F6] text-[11px] font-bold text-[#0B2453] cursor-pointer"
                >
                  {d === draftWorkDays ? `${d} hari (penuh)` : `${d} hari`}
                </button>
              ))}
            </div>

            <div className="rounded-2xl bg-[#F8FAFD] border border-slate-200/80 p-3 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">
                  Gaji Hadir ({simDays}/{draftWorkDays} hari)
                </span>
                <span className="font-mono font-bold text-[#0B2453]">
                  {formatRupiah(simPreview.earnedBasePay)}
                </span>
              </div>
              {simPreview.allowanceTotal > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-600">Tunjangan</span>
                  <span className="font-mono font-bold text-[#0B2453]">
                    {formatRupiah(simPreview.allowanceTotal)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-slate-600">Lembur ({simOvertimeHours} jam)</span>
                <span className="font-mono font-bold text-emerald-700">
                  +{formatRupiah(simPreview.overtimePay)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Potongan BPJS &amp; Tambahan</span>
                <span className="font-mono font-bold text-rose-700">
                  −{formatRupiah(simPreview.totalDeductions)}
                </span>
              </div>
              <div className="pt-2 border-t border-slate-200 flex justify-between font-extrabold text-[#0B2453]">
                <span>Estimasi Dibayarkan</span>
                <span className="font-mono text-sm">{formatRupiah(simPreview.netPay)}</span>
              </div>
            </div>
          </section>

          {/* Log Kehadiran & Lembur Periode Ini */}
          <section className="no-print rounded-3xl bg-white p-5 border border-slate-200/80 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-[#0B2453] flex items-center gap-2">
                <CalendarCheck2 className="w-4 h-4 text-[#C69214]" />
                <span>Log Absensi &amp; Lembur ({selectedPeriod.label})</span>
              </h3>
              <span className="text-[11px] font-mono font-bold text-slate-500">
                {periodAttendance.length} hadir &bull; {periodOvertimes.length} lembur
              </span>
            </div>

            {periodAttendance.length === 0 && periodOvertimes.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada catatan absensi atau pengajuan lembur pada periode ini.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1 text-xs">
                {periodAttendance.map((rec) => (
                  <div
                    key={rec.id}
                    className="rounded-xl bg-[#F9FBFE] border border-slate-200/80 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-bold text-[#0B2453] font-mono">{rec.date}</div>
                      <div className="text-[11px] text-slate-500">
                        Masuk {rec.clockInTime || '--:--'} &bull; Pulang{' '}
                        {rec.clockOutTime || '--:--'}
                      </div>
                    </div>
                    <div className="text-right">
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                          rec.lateMinutes > 0
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {rec.lateMinutes > 0 ? `Telat ${rec.lateMinutes}m` : 'Tepat Waktu'}
                      </span>
                    </div>
                  </div>
                ))}
                {periodOvertimes.map((ot) => (
                  <div
                    key={ot.id}
                    className="rounded-xl bg-[#FFFBEB] border border-[#F3D88B] px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-[#0B2453] flex items-center gap-1.5">
                        <Clock3 className="w-3.5 h-3.5 text-[#C69214] shrink-0" />
                        <span className="font-mono">{ot.date}</span>
                        <span>({ot.hours} jam)</span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">{ot.reason}</div>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                        ot.status === 'Disetujui'
                          ? 'bg-emerald-100 text-emerald-800'
                          : ot.status === 'Ditolak'
                            ? 'bg-rose-100 text-rose-800'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {ot.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
