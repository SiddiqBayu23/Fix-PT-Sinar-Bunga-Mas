import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Calculator,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  FileBadge2,
  FileCheck2,
  FileSpreadsheet,
  HelpCircle,
  History,
  MapPin,
  IdCard,
  Package,
  Paperclip,
  Receipt,
  ShieldAlert,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { ApprovalCard } from '../../shared/ApprovalCard';
import { decidedMeta, type DecidedEntryShape } from '../../shared/approvalHistory';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { R2Image } from '../../shared/R2Image';
import { AttendanceValidationPanel } from '../../shared/AttendanceValidationPanel';
import { AssistedAttendancePanel } from '../../shared/AssistedAttendancePanel';
import { ScheduleCalendarView } from '../../shared/ScheduleCalendarView';
import { useSlidingIndicator } from '../../shared/useSlidingIndicator';
import { ROLE_LABELS } from '../../types/hris';
import type { ExitClearanceAsset, ExitClearanceRequest } from '../../types/hris';
import { contractScanStatusLabel, contractScanStatusOf } from '../../utils/contractText';
import {
  checkLeaveBackupCoverage,
  formatRupiah,
  shiftTemplateName,
} from '../../utils/hrisLogic';
import {
  EXCEL_MIME,
  buildEmployeesCsv,
  buildEmployeesExcel,
  downloadTextFile,
} from '../../utils/exportUtils';
import { AttendanceLocationSettingsPanel } from './AttendanceLocationSettingsPanel';
import { AdminContractPanel } from './AdminContractPanel';
import { AdminInvoicePanel } from './AdminInvoicePanel';
import { AdminPayrollPanel } from './AdminPayrollPanel';
import { EmployeeDetailPage } from './EmployeeDetailPage';
import { EmployeeExportDialog, type EmployeeExportConfig } from './EmployeeExportDialog';
import { EmployeeImportDialog } from './EmployeeImportDialog';
import type { EmployeeImportRowInput } from '../../utils/employeeImport';
import { ExportAllPanel } from './ExportAllPanel';
import { DivisiShiftPanel } from './DivisiShiftPanel';
import { JadwalShiftPanel } from './JadwalShiftPanel';
import { KertasKerjaPph21Panel } from './KertasKerjaPph21Panel';
import { NewEmployeePage } from './NewEmployeePage';
import { NonaktifEmployeePanel } from './NonaktifEmployeePanel';
import { SupervisorPanelView } from '../supervisor/SupervisorPanelView';
import { ShiftSwapPolicyPanel } from './ShiftSwapPolicyPanel';
import { DocumentValidationPanel } from './DocumentValidationPanel';
import { ContractScanValidationPanel } from './ContractScanValidationPanel';
import { EmployeeExitGuidePanel } from './EmployeeExitGuidePanel';
import { InventoryPanel } from './InventoryPanel';
import { ExitAssetChecklist } from '../../shared/ExitAssetChecklist';
export type HrdSubTab =
  | 'persetujuan'
  | 'karyawan'
  | 'inventaris'
  | 'nonaktif'
  | 'panduan-keluar'
  | 'input-karyawan'
  | 'validasi-dokumen'
  | 'absensi'
  | 'bantu-presensi'
  | 'jadwal'
  | 'payroll'
  | 'kertas-kerja-pph21'
  | 'invoice'
  | 'lokasi'
  | 'kontrak'
  | 'divisi'
  | 'tukar-shift'
  | 'supervisor'
  | 'export';
interface HrdViewProps {
  activeSubTab?: HrdSubTab;
  onChangeSubTab?: (tab: HrdSubTab) => void;
  /** Kata kunci awal untuk tabel Data Karyawan (dipakai tombol akses cepat dari beranda admin). */
  employeeSearchSeed?: string;
  /** uid karyawan yang halaman detailnya dibuka (null = tabel Data Karyawan). */
  detailUid?: string | null;
  onOpenDetail?: (uid: string) => void;
  onCloseDetail?: () => void;
}

const HRD_HISTORY_PREVIEW_COUNT = 8;

export function HrdView({
  activeSubTab,
  onChangeSubTab,
  employeeSearchSeed = '',
  detailUid = null,
  onOpenDetail,
  onCloseDetail,
}: HrdViewProps = {}) {
  const {
    attendanceLocation,
    currentUser,
    employees,
    attendance,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    employeeInventory,
    schedules,
    divisions,
    employeeDocuments,
    employeeDocumentMeta,
    employeeContracts,
    wibNow,
    canReview,
    reviewLeave,
    reviewOvertime,
    reviewShiftSwap,
    reviewExitClearance,
    setExitAssetStatus,
    isFirebaseSynced,
    toggleEmployeeActive,
    updateEmployeeProfile,
    shiftTemplateFor,
    addEmployeeByHrd,
  } = useHris();

  const [internalSubTab, setInternalSubTab] = useState<HrdSubTab>('persetujuan');
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = (tab: HrdSubTab) => {
    setInternalSubTab(tab);
    onChangeSubTab?.(tab);
  };
  const { containerRef: subNavRef, rect: subNavPill } = useSlidingIndicator([subTab]);
  const [searchEmp, setSearchEmp] = useState(employeeSearchSeed);
  const appliedSearchSeed = useRef(employeeSearchSeed);
  const [divisionFilter, setDivisionFilter] = useState<string>('ALL');
  /** Pop-up ekspor Data Karyawan (format + kolom yang diunduh). */
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);
  // Panel supervisor yang sedang dipantau Admin HRD (kosong = supervisor pertama)
  const [panelSupervisorUid, setPanelSupervisorUid] = useState<string>('');

  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null);
  const [leaveBackupChoice, setLeaveBackupChoice] = useState<Record<string, string>>({});
  const [exemptBusyUid, setExemptBusyUid] = useState<string | null>(null);
  const [activeBusyUid, setActiveBusyUid] = useState<string | null>(null);
  /** Karyawan non-aktif yang slip gajinya langsung dibuka di tab Slip Gaji. */
  const [payrollSeedUid, setPayrollSeedUid] = useState<string | null>(null);
  /** Barang inventaris Exit Clearance yang sedang diproses HRD. */
  const [exitAssetBusyId, setExitAssetBusyId] = useState<string | null>(null);

  // Tombol akses cepat karyawan mengisi kolom pencarian tabel data karyawan.
  useEffect(() => {
    if (employeeSearchSeed === appliedSearchSeed.current) return;
    appliedSearchSeed.current = employeeSearchSeed;
    if (employeeSearchSeed) setSearchEmp(employeeSearchSeed);
  }, [employeeSearchSeed]);

  /** Keterangan filter tabel Data Karyawan yang sedang aktif (untuk pilihan cakupan ekspor). */
  const employeeFilterLabel = [
    divisionFilter !== 'ALL' ? `Divisi ${divisionFilter}` : '',
    searchEmp.trim() ? `Kata kunci "${searchEmp.trim()}"` : '',
  ]
    .filter(Boolean)
    .join(' • ');

  /**
   * Unduh Data Karyawan dari pop-up ekspor. Cakupan `all` menyertakan akun
   * non-aktif; nama atasan langsung selalu diambil dari daftar karyawan penuh
   * supaya tetap terisi walau yang diekspor hanya hasil filter.
   */
  const handleEmployeeExport = ({ format, scope, columnIds }: EmployeeExportConfig) => {
    const rows =
      scope === 'filtered'
        ? filteredEmployees
        : scope === 'all'
          ? employees
          : employees.filter((emp) => emp.active);
    const scopeKey = scope === 'filtered' ? 'filter' : scope === 'all' ? 'semua-akun' : 'aktif';
    const ext = format === 'excel' ? 'xls' : 'csv';
    const filename = `sbum-data-karyawan-${scopeKey}-${wibNow.isoDate}.${ext}`;
    if (format === 'csv') {
      downloadTextFile(
        filename,
        buildEmployeesCsv(rows, columnIds, employees, employeeContracts),
        'text/csv;charset=utf-8;'
      );
    } else {
      downloadTextFile(
        filename,
        buildEmployeesExcel(rows, columnIds, employees, employeeContracts),
        EXCEL_MIME
      );
    }
    setExportDialogOpen(false);
    showToast(
      `Berhasil export ${rows.length} karyawan ke ${format === 'excel' ? 'Excel' : 'CSV'} (${filename}).`
    );
  };

  const showToast = (msg: string) => {
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    setNotice(msg);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 4500);
  };

  /**
   * Barang Exit Clearance = snapshot saat pengajuan + barang yang masih
   * dipegang saat ini. Barang yang ditambahkan HRD setelah pengajuan tetap
   * terlihat dan bisa diputuskan tanpa menunggu karyawan mengajukan ulang.
   */
  const exitAssetsFor = (exit: ExitClearanceRequest): ExitClearanceAsset[] => {
    const snapshot = Array.isArray(exit.assets) ? exit.assets : [];
    const known = new Set(snapshot.map((asset) => asset.inventoryId));
    const currentHeld = employeeInventory
      .filter(
        (entry) => entry.uid === exit.uid && entry.status === 'Dipegang' && !known.has(entry.id)
      )
      .map(
        (entry): ExitClearanceAsset => ({
          inventoryId: entry.id,
          itemName: entry.itemName,
          category: entry.category,
          unit: entry.unit,
          quantity: entry.quantity,
          requiresReturn: entry.requiresReturn,
          status: entry.status,
          checkedAt: '',
          checkedBy: '',
          note: entry.notes,
        })
      );
    return [...snapshot, ...currentHeld];
  };

  /**
   * Satu baris dari pop-up Impor Excel. Memakai alur yang sama dengan "Input
   * Karyawan Baru" agar validasi email/divisi/peran tidak berbeda jalur.
   */
  const handleImportEmployee = async (input: EmployeeImportRowInput) => {
    const supervisorUid = input.supervisorEmail
      ? employees.find((emp) => emp.email.toLowerCase() === input.supervisorEmail)?.uid
      : '';
    const result = await addEmployeeByHrd({
      name: input.name,
      email: input.email,
      position: input.position,
      division: input.division,
      role: input.role,
      joinDate: input.joinDate,
      contractType: input.contractType,
      contractEnd: input.contractEnd,
      baseSalary: input.baseSalary,
      leaveQuota: input.leaveQuota,
      phone: input.phone,
      address: input.address,
      shiftCode: input.shiftCode,
      supervisorUid: supervisorUid || undefined,
      initialPassword: input.initialPassword,
    });
    if (result.ok) {
      showToast(`Karyawan ${input.name} ditambahkan dari Excel.`);
      return {
        ok: true,
        note: `Akun login dibuat. Kata sandi awal: ${input.initialPassword}`,
      };
    }
    return { ok: false, error: result.error };
  };

  /** Menandai karyawan sebagai bebas presensi (tidak perlu absen) atau mewajibkannya kembali. */
  const toggleAttendanceExempt = async (emp: (typeof employees)[number]) => {
    if (exemptBusyUid) return;
    setExemptBusyUid(emp.uid);
    try {
      const next = !emp.attendanceExempt;
      await updateEmployeeProfile(emp.uid, { attendanceExempt: next });
      showToast(
        next
          ? `${emp.name} ditandai bebas presensi (tidak perlu absen).`
          : `${emp.name} kembali diwajibkan presensi.`
      );
    } catch (err) {
      showToast(
        err instanceof Error && err.message
          ? err.message
          : 'Gagal mengubah status presensi karyawan.'
      );
    } finally {
      setExemptBusyUid(null);
    }
  };

  const filteredEmployees = useMemo(() => {
    const q = searchEmp.trim().toLowerCase();
    return employees.filter((e) => {
      // Karyawan non-aktif punya tab sendiri ("User Nonaktif") supaya direktori
      // ini hanya berisi karyawan yang benar-benar berjalan.
      if (!e.active) return false;
      const matchDiv = divisionFilter === 'ALL' || e.division === divisionFilter;
      const matchQ =
        !q ||
        e.nik.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q);
      return matchDiv && matchQ;
    });
  }, [employees, searchEmp, divisionFilter]);

  /** Jumlah akun non-aktif untuk lencana tab "User Nonaktif". */
  const inactiveEmployeeCount = useMemo(
    () => employees.filter((e) => !e.active).length,
    [employees]
  );

  // Saat keluar dari tab Slip Gaji, seed dibuang supaya membuka tab itu lagi
  // tidak selalu melompat ke user non-aktif yang sama.
  useEffect(() => {
    if (subTab !== 'payroll') setPayrollSeedUid(null);
  }, [subTab]);

  /** Keterangan atasan langsung pengaju (routing persetujuan). */
  const routingLabel = (supervisorUid: string) => {
    if (!supervisorUid) return ' • langsung ke HRD';
    const supervisor = employees.find((e) => e.uid === supervisorUid);
    return supervisor ? ` • atasan: ${supervisor.name}` : ' • langsung ke HRD';
  };

  /** Semua supervisor untuk pemantauan panel oleh Admin HRD. */
  const supervisors = useMemo(
    () => employees.filter((e) => e.role === 'supervisor'),
    [employees]
  );
  const activeSupervisorUid = panelSupervisorUid || supervisors[0]?.uid || '';

  const pendingLeaves = leaves.filter((l) => l.status === 'Menunggu');
  const pendingOvertimes = overtimes.filter((o) => o.status === 'Menunggu');
  const pendingSwaps = shiftSwaps.filter((s) => s.status === 'Menunggu');
  const pendingExits = exitClearances.filter((e) => e.status === 'Menunggu');
  const totalPending =
    pendingLeaves.length + pendingOvertimes.length + pendingSwaps.length + pendingExits.length;

  /** Lembur dipisah agar data tidak menumpuk: siap ACC HRD, masih di atasan, dan riwayat. */
  const overtimeReady = overtimes.filter(
    (o) => o.status === 'Menunggu' && (!o.supervisorUid || o.supervisorStatus === 'Disetujui')
  );
  const overtimeWaitingSupervisor = overtimes.filter(
    (o) =>
      o.status === 'Menunggu' && Boolean(o.supervisorUid) && o.supervisorStatus !== 'Disetujui'
  );
  /** Riwayat keputusan HRD: izin, lembur, tukar shift, exit clearance yang sudah diputuskan. */
  const hrdDecided = [
    ...leaves
      .filter((l) => l.status !== 'Menunggu')
      .map((item) => ({ id: `izin-${item.id}`, label: 'Izin/Cuti', item })),
    ...overtimes
      .filter((o) => o.status !== 'Menunggu')
      .map((item) => ({ id: `lembur-${item.id}`, label: 'Lembur', item })),
    ...shiftSwaps
      .filter((s) => s.status !== 'Menunggu')
      .map((item) => ({ id: `shift-${item.id}`, label: 'Tukar Shift', item })),
    ...exitClearances
      .filter((e) => e.status !== 'Menunggu')
      .map((item) => ({ id: `exit-${item.id}`, label: 'Exit Clearance', item })),
  ].sort((a, b) => b.item.createdLabel.localeCompare(a.item.createdLabel));
  const visibleHrdDecided = historyExpanded
    ? hrdDecided
    : hrdDecided.slice(0, HRD_HISTORY_PREVIEW_COUNT);

  const stageNoteClass =
    'rounded-xl border px-3 py-2 text-[11px] font-bold leading-relaxed flex items-start gap-2';

  /** Kartu lembur: catatan tahap persetujuan ikut di dalam kartu, bukan baris terpisah. */
  const renderOvertimeCard = (ot: (typeof overtimes)[number]) => {
    const sup = ot.supervisorUid ? employees.find((e) => e.uid === ot.supervisorUid) : null;
    const supNeedsApproval = Boolean(
      ot.status === 'Menunggu' && ot.supervisorUid && ot.supervisorStatus !== 'Disetujui'
    );
    const supApproved = Boolean(
      ot.status === 'Menunggu' && ot.supervisorUid && ot.supervisorStatus === 'Disetujui'
    );
    return (
      <ApprovalCard
        key={ot.id}
        title={`Lembur: ${ot.employeeName} (${ot.nik})`}
        meta={`${ot.date} • ${ot.startTime}-${ot.endTime} • ${ot.hours} jam • ${formatRupiah(ot.estimatedPay)} • ${ot.division}${routingLabel(ot.supervisorUid ?? '')}`}
        status={ot.status}
        reason={ot.reason}
        approveLabel={supNeedsApproval ? 'Menunggu Atasan' : 'Setujui'}
        extraContent={
          supNeedsApproval ? (
            <div className={`${stageNoteClass} border-amber-300 bg-amber-50 text-amber-900`}>
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
              <span>
                Tahap 1: Lembur wajib disetujui Atasan (
                <strong>{sup?.name ?? 'Supervisor'}</strong>) terlebih dahulu sebelum ACC final HRD.
              </span>
            </div>
          ) : supApproved ? (
            <div className={`${stageNoteClass} border-emerald-300 bg-emerald-50 text-emerald-900`}>
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span>
                Tahap 1 selesai: disetujui Atasan (
                <strong>{ot.supervisorReviewedBy ?? sup?.name ?? 'Supervisor'}</strong>). Siap ACC
                final HRD.
              </span>
            </div>
          ) : undefined
        }
        onApprove={
          supNeedsApproval || !canReview(ot.uid, ot.supervisorUid)
            ? undefined
            : () => {
                void reviewOvertime(ot.id, 'Disetujui').then((res) =>
                  showToast(
                    res.ok ? `Lembur ${ot.employeeName} disetujui.` : (res.error ?? 'Lembur gagal disetujui.')
                  )
                );
              }
        }
        onReject={
          canReview(ot.uid, ot.supervisorUid)
            ? () => {
                void reviewOvertime(ot.id, 'Ditolak').then((res) =>
                  showToast(
                    res.ok ? `Lembur ${ot.employeeName} ditolak.` : (res.error ?? 'Lembur gagal ditolak.')
                  )
                );
              }
            : undefined
        }
      />
    );
  };
  const pendingDocValidationCount = useMemo(
    () =>
      employees.filter((emp) => {
        if (!emp.active) return false;
        const docs = employeeDocuments[emp.uid] ?? {};
        const meta = employeeDocumentMeta[emp.uid] ?? {};
        const ktpWaiting = Boolean(docs.ktp) && (meta.ktp?.validationStatus ?? 'Menunggu') === 'Menunggu';
        const kkWaiting = Boolean(docs.kk) && (meta.kk?.validationStatus ?? 'Menunggu') === 'Menunggu';
        const contract = employeeContracts[emp.uid];
        const contractWaiting =
          Boolean(contract?.signedScanUrl) &&
          (contract?.signedScanReviewStatus ?? 'Menunggu') === 'Menunggu';
        return ktpWaiting || kkWaiting || contractWaiting;
      }).length,
    [employees, employeeDocuments, employeeDocumentMeta, employeeContracts]
  );
  const presentToday = attendance.filter((a) => a.date === wibNow.isoDate).length;

  if (!currentUser || currentUser.role !== 'hrd') return null;

  /**
   * Menonaktifkan karyawan dari Data Karyawan. Penghapusan permanen tidak lagi
   * tersedia di sini: user harus dinonaktifkan dulu, lalu dihapus dari tab
   * "User Nonaktif".
   */
  const handleDeactivateEmployee = async (emp: (typeof employees)[number]) => {
    if (activeBusyUid) return;
    setActiveBusyUid(emp.uid);
    try {
      const res = await toggleEmployeeActive(emp.uid, false);
      if (!res.ok) {
        showToast(res.error);
        return;
      }
      showToast(
        res.authLocked
          ? `Akun ${emp.name} dinonaktifkan: tidak bisa login lagi. Data gaji & pajaknya tetap tersimpan di tab User Nonaktif.`
          : `Akun ${emp.name} dinonaktifkan di database kepegawaian dan pindah ke tab User Nonaktif.`
      );
    } finally {
      setActiveBusyUid(null);
    }
  };

  const detailEmployee = detailUid ? employees.find((emp) => emp.uid === detailUid) ?? null : null;

  /** Nama atasan langsung; kosong berarti pengajuan langsung ke HRD. */
  const supervisorNameOf = (uid: string) =>
    employees.find((emp) => emp.uid === uid)?.name ?? 'Langsung ke HRD';

  if (detailEmployee) {
    return (
      <EmployeeDetailPage
        employee={detailEmployee}
        onBack={() => onCloseDetail?.()}
        onShowToast={showToast}
      />
    );
  }

  if (subTab === 'input-karyawan') {
    return (
      <NewEmployeePage
        onBack={() => setSubTab('karyawan')}
        onCreated={(emp) => {
          setSubTab('karyawan');
          showToast(
            isFirebaseSynced
              ? `Karyawan ${emp.name} (${emp.nik}) dibuat. Akun login aktif setelah email verifikasi diklik karyawan.`
              : `Karyawan ${emp.name} (${emp.nik}) ditambahkan ke direktori (mode lokal, belum tersambung Supabase).`
          );
        }}
        onShowToast={showToast}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* KPI Summary Strip */}
      <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Karyawan Aktif</div>
          <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
            {employees.length - inactiveEmployeeCount}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {inactiveEmployeeCount} user nonaktif
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Hadir Hari Ini</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
            {presentToday}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Menunggu Approval</div>
          <div className="mt-1 text-2xl font-extrabold text-[#C69214] tabular-nums">
            {totalPending}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Total Absensi</div>
          <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
            {attendance.length}
          </div>
        </div>
      </div>

      {/* HRD Sub-Tab Navigation */}
      <div
        ref={subNavRef}
        className="no-print relative rounded-2xl bg-white p-1.5 shadow-sm border border-slate-200/80 flex overflow-x-auto sm:grid sm:grid-cols-3 lg:grid-cols-4 gap-1.5"
      >
        {subNavPill && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute rounded-xl bg-[#0B2453] shadow-sm transition-[left,top,width,height] duration-300 ease-out"
            style={{
              left: subNavPill.left,
              top: subNavPill.top,
              width: subNavPill.width,
              height: subNavPill.height,
            }}
          />
        )}
        {(
          [
            {
              id: 'persetujuan',
              label: `Persetujuan (${totalPending})`,
              icon: <ClipboardCheck className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'karyawan',
              label: 'Data Karyawan',
              icon: <Users className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'inventaris',
              label: 'Inventaris Karyawan',
              icon: <Package className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'nonaktif',
              label: `User Nonaktif (${inactiveEmployeeCount})`,
              icon: <UserX className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'panduan-keluar',
              label: 'Panduan Keluar/Nonaktif',
              icon: <HelpCircle className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'validasi-dokumen',
              label: `Validasi Dokumen (${pendingDocValidationCount})`,
              icon: <FileCheck2 className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'absensi',
              label: 'Validasi Absensi',
              icon: <Camera className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'bantu-presensi',
              label: 'Bantu Presensi',
              icon: <UserCheck className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'jadwal',
              label: 'Jadwal & Shift',
              icon: <CalendarDays className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'payroll',
              label: 'Slip Gaji',
              icon: <Wallet className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'kertas-kerja-pph21',
              label: 'Kertas Kerja PPh 21',
              icon: <Calculator className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'invoice',
              label: 'Invoice Klien',
              icon: <Receipt className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'kontrak',
              label: 'PKO / PKWT',
              icon: <FileBadge2 className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'divisi',
              label: 'Kelola Divisi',
              icon: <Building2 className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'tukar-shift',
              label: 'Izin Tukar Shift',
              icon: <ArrowLeftRight className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'lokasi',
              label: 'Lokasi Presensi',
              icon: <MapPin className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'supervisor',
              label: 'Supervisor',
              icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
            },
            {
              id: 'export',
              label: 'Export Semua',
              icon: <FileSpreadsheet className="w-4 h-4 shrink-0" />,
            },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            data-nav-active={subTab === t.id ? 'true' : undefined}
            onClick={() => setSubTab(t.id)}
            className={`relative z-10 h-11 rounded-xl px-3 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors duration-200 whitespace-nowrap cursor-pointer ${
              subTab === t.id
                ? 'text-white'
                : t.id === 'export'
                  ? 'bg-[#FFF8E6] text-[#8E6307] hover:bg-[#FCEEC5] hover:text-[#6B4803]'
                  : 'sbm-subnav-tab'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {notice && (() => {
        const isErr = /\b(gagal|tidak|ditolak|minimal|maksimal|masih|harus|hanya)\b/i.test(
          notice
        );
        return (
          <div
            role="status"
            className={`no-print fixed bottom-20 sm:bottom-6 right-4 left-4 sm:left-auto z-50 sm:max-w-md rounded-2xl px-4 py-3 text-xs sm:text-sm font-semibold shadow-lg border flex items-start gap-2.5 ${
              isErr
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            {isErr ? (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            )}
            <span className="flex-1">{notice}</span>
            <button
              type="button"
              aria-label="Tutup notifikasi"
              onClick={() => setNotice(null)}
              className="shrink-0 opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })()}

      {/* SUBTAB 1: PERSETUJUAN */}
      {subTab === 'persetujuan' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Izin & Cuti Approvals */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-[#0B2453]">Persetujuan Izin &amp; Cuti</h2>
              <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                {pendingLeaves.length} menunggu
              </span>
            </div>
            {leaves.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada pengajuan izin/cuti.</p>
            ) : (
              <div className="space-y-2.5">
                {leaves.map((lv) => {
                  const emp = employees.find((e) => e.uid === lv.uid);
                  const coverage = checkLeaveBackupCoverage({
                    uid: lv.uid,
                    division: lv.division,
                    startDate: lv.startDate,
                    endDate: lv.endDate,
                    schedules,
                    employees,
                  });
                  const chosenUid = leaveBackupChoice[lv.id] ?? '';
                  const resolvedBackupName =
                    (chosenUid ? employees.find((e) => e.uid === chosenUid)?.name : '') ||
                    lv.backupName ||
                    coverage.primaryBackupName;
                  const hasBackup = Boolean(resolvedBackupName);
                  const divisionColleagues = employees.filter(
                    (e) => e.division === lv.division && e.uid !== lv.uid && e.active
                  );

                  let statusBadgeText = '⏳ Menunggu HRD / Supervisor';
                  let statusBadgeClass = 'bg-amber-50 text-amber-800 border border-amber-300';

                  if (lv.status === 'Disetujui') {
                    statusBadgeText = `✅ Disetujui (${lv.reviewedBy || 'HRD / Supervisor'})`;
                    statusBadgeClass = 'bg-emerald-100 text-emerald-800';
                  } else if (lv.status === 'Ditolak') {
                    statusBadgeText = `❌ Ditolak (${lv.reviewedBy || 'Atasan'})`;
                    statusBadgeClass = 'bg-rose-100 text-rose-800';
                  }

                  return (
                    <ApprovalCard
                      key={lv.id}
                      title={`${lv.employeeName} (${lv.nik})`}
                      meta={`${lv.type} • ${lv.startDate} s/d ${lv.endDate} • ${lv.days} hari • ${lv.division}${routingLabel(lv.supervisorUid ?? '')} • ${lv.type === 'Cuti Tahunan' ? `Sisa Kuota: ${emp?.leaveQuota ?? 12} hari` : 'Tidak potong kuota cuti'}`}
                      status={lv.status}
                      statusBadge={
                        <span className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full whitespace-nowrap ${statusBadgeClass}`}>
                          {statusBadgeText}
                        </span>
                      }
                      reason={lv.reason}
                      extraContent={
                        <div className="space-y-2 pt-1">
                          <div
                            className={`rounded-xl border px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                              hasBackup
                                ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                : 'border-amber-200 bg-amber-50/70 text-amber-900'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5 font-bold">
                              {hasBackup ? (
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              ) : (
                                <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              )}
                              {lv.type === 'Izin Sakit' && lv.backupActivated && resolvedBackupName
                                ? `Izin Sakit • Pengganti Langsung Aktif: ${resolvedBackupName}`
                                : hasBackup
                                  ? `Backup Pengganti: ${resolvedBackupName}`
                                  : 'Belum ada backup pengganti terjadwal pada tanggal ini'}
                            </span>
                          </div>
                          {lv.status === 'Menunggu' &&
                            !lv.backupName &&
                            !coverage.hasScheduledBackup &&
                            divisionColleagues.length > 0 && (
                              <select
                                aria-label={`Pilih pengganti untuk ${lv.employeeName}`}
                                value={chosenUid}
                                onChange={(e) =>
                                  setLeaveBackupChoice((prev) => ({
                                    ...prev,
                                    [lv.id]: e.target.value,
                                  }))
                                }
                                className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#0B2453]"
                              >
                                <option value="">-- Pilih Pengganti Satu Divisi (Opsional) --</option>
                                {divisionColleagues.map((col) => (
                                  <option key={col.uid} value={col.uid}>
                                    {col.name} ({col.nik})
                                  </option>
                                ))}
                              </select>
                            )}
                          {lv.attachmentUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoPreview({
                                  url: lv.attachmentUrl!,
                                  title: `Lampiran ${lv.type} — ${lv.employeeName}`,
                                })
                              }
                              className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#0B2453] hover:text-[#C69214] cursor-pointer"
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                              <span>Lihat Lampiran Gambar</span>
                            </button>
                          )}
                        </div>
                      }
                      approveLabel="Setujui Izin/Cuti"
                      onApprove={
                        canReview(lv.uid, lv.supervisorUid)
                          ? () => {
                              const selectedEmp = chosenUid
                                ? employees.find((e) => e.uid === chosenUid)
                                : null;
                              void reviewLeave(
                                lv.id,
                                'Disetujui',
                                selectedEmp
                                  ? { uid: selectedEmp.uid, name: selectedEmp.name }
                                  : undefined
                              ).then((res) =>
                                showToast(
                                  res.ok
                                    ? `Izin/Cuti ${lv.employeeName} disetujui.`
                                    : res.error ?? 'Gagal menyetujui izin/cuti.'
                                )
                              );
                            }
                          : undefined
                      }
                      onReject={
                        canReview(lv.uid, lv.supervisorUid)
                          ? () => {
                              void reviewLeave(lv.id, 'Ditolak').then((res) =>
                                showToast(
                                  res.ok
                                    ? `Izin/Cuti ${lv.employeeName} ditolak.`
                                    : res.error ?? 'Gagal menolak izin/cuti.'
                                )
                              );
                            }
                          : undefined
                      }
                    />
                  );
                })}
              </div>
            )}
          </section>

          {/* Lembur + Shift Swap + Exit Approvals */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-extrabold text-[#0B2453]">
                  Persetujuan Lembur, Shift &amp; Exit Clear
                </h2>
                <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                  {pendingOvertimes.length + pendingSwaps.length + pendingExits.length} menunggu
                </span>
              </div>

              {overtimes.length === 0 && shiftSwaps.length === 0 && exitClearances.length === 0 && (
                <p className="text-xs text-slate-500">
                  Belum ada pengajuan lembur, tukar shift, atau exit clearance.
                </p>
              )}

              {overtimes.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-baseline justify-between gap-2 border-b border-slate-200/70 pb-2">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                      Lembur
                    </h3>
                    <span className="text-[11px] font-bold tabular-nums text-slate-500">
                      {pendingOvertimes.length} menunggu
                    </span>
                  </div>

                  {overtimeReady.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-emerald-800">
                        Siap ACC final HRD ({overtimeReady.length})
                      </p>
                      {overtimeReady.map(renderOvertimeCard)}
                    </div>
                  )}

                  {overtimeWaitingSupervisor.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-amber-800">
                        Menunggu persetujuan atasan ({overtimeWaitingSupervisor.length})
                      </p>
                      {overtimeWaitingSupervisor.map(renderOvertimeCard)}
                    </div>
                  )}

                </div>
              )}

              {shiftSwaps.length > 0 && (
                <div className="flex items-baseline justify-between gap-2 border-b border-slate-200/70 pb-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                    Tukar Shift
                  </h3>
                  <span className="text-[11px] font-bold tabular-nums text-slate-500">
                    {pendingSwaps.length} menunggu
                  </span>
                </div>
              )}

              {shiftSwaps.map((sw) => {
                const peerNeedsApproval = Boolean(sw.targetUid && sw.peerStatus === 'Menunggu');
                const peerApproved = sw.targetUid && sw.peerStatus === 'Disetujui';

                return (
                  <div key={sw.id}>
                    <ApprovalCard
                      title={`Tukar Shift: ${sw.employeeName} (${sw.nik}) ${
                        sw.targetEmployeeName ? `↔ ${sw.targetEmployeeName}` : ''
                      }`}
                      meta={`${sw.date} • ${sw.fromShift} → ${sw.toShift} • ${sw.division}${routingLabel(
                        sw.supervisorUid ?? ''
                      )}`}
                      status={sw.status}
                      reason={sw.reason}
                      approveLabel={peerNeedsApproval ? 'Menunggu Rekan' : 'Setujui'}
                      extraContent={
                        peerNeedsApproval ? (
                          <div className={`${stageNoteClass} border-amber-300 bg-amber-50 text-amber-900`}>
                            <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                            <span>
                              Tahap 1: Menunggu konfirmasi rekan (
                              <strong>{sw.targetEmployeeName ?? 'rekan kerja'}</strong>) terlebih
                              dahulu sebelum dapat disetujui HRD.
                            </span>
                          </div>
                        ) : peerApproved ? (
                          <div className={`${stageNoteClass} border-emerald-300 bg-emerald-50 text-emerald-900`}>
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                            <span>
                              Tahap 1 selesai: rekan (
                              <strong>{sw.targetEmployeeName}</strong>) telah menyetujui pertukaran
                              ini. Siap disetujui HRD.
                            </span>
                          </div>
                        ) : undefined
                      }
                      onApprove={
                        peerNeedsApproval || !canReview(sw.uid, sw.supervisorUid)
                          ? undefined
                          : () => {
                              void reviewShiftSwap(sw.id, 'Disetujui').then((res) =>
                                showToast(
                                  res.ok
                                    ? `Tukar shift ${sw.employeeName} disetujui untuk ${sw.date}.`
                                    : res.error ?? 'Tukar shift gagal disetujui.'
                                )
                              );
                            }
                      }
                      onReject={
                        canReview(sw.uid, sw.supervisorUid)
                          ? () => {
                              void reviewShiftSwap(sw.id, 'Ditolak').then((res) =>
                                showToast(
                                  res.ok
                                    ? `Tukar shift ${sw.employeeName} ditolak.`
                                    : res.error ?? 'Tukar shift gagal ditolak.'
                                )
                              );
                            }
                          : undefined
                      }
                    />
                  </div>
                );
              })}

              {exitClearances.length > 0 && (
                <div className="flex items-baseline justify-between gap-2 border-b border-slate-200/70 pb-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">
                    Exit Clearance
                  </h3>
                  <span className="text-[11px] font-bold tabular-nums text-slate-500">
                    {pendingExits.length} menunggu
                  </span>
                </div>
              )}

              {exitClearances.map((ex) => {
                const exitAssets = exitAssetsFor(ex);
                const pendingReturn = exitAssets.filter(
                  (asset) => asset.requiresReturn && asset.status === 'Dipegang'
                ).length;
                const settledAssets = exitAssets.filter((asset) => asset.status !== 'Dipegang').length;
                return (
                  <ApprovalCard
                    key={ex.id}
                    title={`Exit Clear: ${ex.employeeName} (${ex.nik})`}
                    meta={`Hari terakhir: ${ex.lastWorkingDate} • ${ex.position} • checklist ${ex.checklist.filter((c) => c.cleared).length}/${ex.checklist.length} • barang ${settledAssets}/${exitAssets.length}${routingLabel(ex.supervisorUid ?? '')}`}
                    status={ex.status}
                    reason={ex.reason}
                    extraContent={
                      <ExitAssetChecklist
                        assets={exitAssets}
                        readOnly={!canReview(ex.uid, ex.supervisorUid) || ex.status !== 'Menunggu'}
                        busyId={exitAssetBusyId}
                        onSetStatus={(inventoryId, status) => {
                          setExitAssetBusyId(inventoryId);
                          void setExitAssetStatus(ex.id, inventoryId, status).then((res) => {
                            setExitAssetBusyId(null);
                            showToast(
                              res.ok
                                ? `Status barang diperbarui: ${status}.`
                                : res.error ?? 'Gagal memperbarui status barang.'
                            );
                          });
                        }}
                      />
                    }
                    approveLabel="Finalisasi Exit Clear"
                    onApprove={
                      canReview(ex.uid, ex.supervisorUid)
                        ? () => {
                            if (pendingReturn > 0) {
                              showToast(
                                `Masih ada ${pendingReturn} barang wajib dikembalikan. Selesaikan dulu inventarisnya.`
                              );
                              return;
                            }
                            const belumSelesai = ex.checklist.filter((c) => !c.cleared).length;
                            const pesan =
                              belumSelesai > 0
                                ? `${belumSelesai} item serah-terima belum dicentang. Finalisasi tetap menandai semuanya selesai. Lanjutkan?`
                                : `Finalisasi exit clearance ${ex.employeeName}?`;
                            if (!window.confirm(pesan)) return;
                            void reviewExitClearance(ex.id, 'Disetujui').then((res) =>
                              showToast(
                                res.ok
                                  ? `Exit Clearance ${ex.employeeName} disetujui.`
                                  : res.error ?? 'Gagal menyetujui exit clearance.'
                              )
                            );
                          }
                        : undefined
                    }
                    onReject={
                      ex.status === 'Menunggu' && canReview(ex.uid, ex.supervisorUid)
                        ? () => {
                            void reviewExitClearance(ex.id, 'Ditolak').then((res) =>
                              showToast(
                                res.ok
                                  ? `Exit Clearance ${ex.employeeName} ditolak.`
                                  : res.error ?? 'Gagal menolak exit clearance.'
                              )
                            );
                          }
                        : undefined
                    }
                  />
                );
              })}
            </div>
          </section>

          {/* Riwayat keputusan HRD */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3 lg:col-span-2">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
                <History className="w-4 h-4 text-[#0B2453]" aria-hidden="true" />
                <h2 className="text-base font-extrabold text-[#0B2453]">
                  Riwayat Keputusan HRD
                </h2>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xs font-extrabold tabular-nums text-[#0B2453]">
                  {hrdDecided.length} keputusan
                </div>
                <div className="text-[11px] text-slate-500">
                  {historyExpanded
                    ? 'Seluruh riwayat'
                    : `${Math.min(hrdDecided.length, HRD_HISTORY_PREVIEW_COUNT)} terbaru`}
                </div>
              </div>
            </div>

            {hrdDecided.length === 0 ? (
              <p className="text-xs text-slate-500">Belum ada pengajuan yang diputuskan.</p>
            ) : (
              <>
                <ul
                  className={
                    historyExpanded
                      ? 'space-y-2 max-h-[520px] overflow-y-auto pr-1'
                      : 'space-y-2'
                  }
                >
                  {visibleHrdDecided.map((entry) => {
                    const meta = decidedMeta(entry.item as unknown as DecidedEntryShape);
                    const approved = entry.item.status === 'Disetujui';
                    return (
                      <li
                        key={entry.id}
                        className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] px-4 py-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <span className="inline-flex rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-slate-600">
                              {entry.label}
                            </span>
                            <div className="text-xs font-bold text-[#0B2453] truncate">
                              {entry.item.employeeName}
                            </div>
                            {meta && (
                              <div className="text-[11px] leading-relaxed text-slate-500">
                                {meta}
                              </div>
                            )}
                          </div>
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${
                              approved
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-rose-200 bg-rose-50 text-rose-800'
                            }`}
                          >
                            {approved ? (
                              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                            ) : (
                              <X className="w-3 h-3" aria-hidden="true" />
                            )}
                            {entry.item.status}
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {hrdDecided.length > HRD_HISTORY_PREVIEW_COUNT && (
                  <button
                    type="button"
                    onClick={() => setHistoryExpanded((prev) => !prev)}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-[#0B2453] hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    {historyExpanded
                      ? 'Ringkas riwayat'
                      : `Tampilkan semua ${hrdDecided.length} keputusan`}
                    {historyExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      )}

      {/* SUBTAB 2: DATA KARYAWAN */}
      {subTab === 'inventaris' && <InventoryPanel onShowToast={showToast} />}

      {subTab === 'karyawan' && (
        <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  aria-label="Cari karyawan"
                  value={searchEmp}
                  onChange={(e) => setSearchEmp(e.target.value)}
                  placeholder="Cari NIK, email, nama, atau jabatan..."
                  className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </div>
              <select
                aria-label="Filter divisi"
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

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setExportDialogOpen(true)}
                disabled={employees.length === 0}
                className="h-10 px-4 rounded-xl border border-[#0B2453] bg-white hover:bg-[#EAF2FD] text-[#0B2453] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Ekspor Excel / CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setImportDialogOpen(true)}
                className="h-10 px-4 rounded-xl border border-[#C69214]/50 bg-[#FFFBEB] hover:bg-[#FFF4D6] text-[#0B2453] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Impor Excel</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab('input-karyawan')}
                className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Input Karyawan Baru</span>
              </button>
            </div>
          </div>

          {exportDialogOpen && (
            <EmployeeExportDialog
              activeCount={employees.filter((emp) => emp.active).length}
              filteredCount={filteredEmployees.length}
              totalCount={employees.length}
              filterLabel={employeeFilterLabel}
              onDownload={handleEmployeeExport}
              onClose={() => setExportDialogOpen(false)}
            />
          )}


          {importDialogOpen && (
            <EmployeeImportDialog
              divisions={divisions}
              existingEmails={employees.map((emp) => emp.email)}
              today={wibNow.isoDate}
              onImport={handleImportEmployee}
              onClose={() => setImportDialogOpen(false)}
            />
          )}

          {filteredEmployees.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1">
              <p className="text-xs font-bold text-slate-600">
                Tidak ada karyawan aktif yang cocok.
              </p>
              <p className="text-[11px] text-slate-500">
                Ubah kata kunci pencarian atau pilih divisi lain. Karyawan non-aktif ada di tab
                User Nonaktif.
              </p>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[1200px] text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500 font-bold">
                  <th className="py-2.5 px-3">NIK</th>
                  <th className="py-2.5 px-3">Karyawan</th>
                  <th className="py-2.5 px-3">Divisi</th>
                  <th className="py-2.5 px-3">Peran</th>
                  <th className="py-2.5 px-3">Atasan Langsung</th>
                  <th className="py-2.5 px-3">Shift</th>
                  <th className="py-2.5 px-3">Absensi</th>
                  <th className="py-2.5 px-3 text-center">Kuota Izin</th>
                  <th className="py-2.5 px-3">Status Akun</th>
                  <th className="py-2.5 px-3">Kontrak</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEmployees.map((emp) => {
                  const contractScanStatus = contractScanStatusOf(employeeContracts[emp.uid]);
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
                          <div className="font-bold text-slate-900">{emp.name}</div>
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
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${
                          emp.role === 'hrd'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : emp.role === 'supervisor'
                              ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                        }`}
                      >
                        {ROLE_LABELS[emp.role]}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      {emp.role === 'employee' ? (
                        <span className="text-[11px] font-semibold text-slate-700">
                          {emp.supervisorUid ? supervisorNameOf(emp.supervisorUid) : 'Langsung ke HRD'}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {emp.role === 'supervisor' ? 'Menerima pengajuan bawahan' : 'Akses penuh HRD'}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="text-[11px] font-semibold text-slate-700">
                        {shiftTemplateName(emp.shiftCode)}
                      </div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        {shiftTemplateFor(emp.shiftCode, emp.division).startTime}–
                        {shiftTemplateFor(emp.shiftCode, emp.division).endTime}
                      </div>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        disabled={exemptBusyUid === emp.uid}
                        onClick={() => void toggleAttendanceExempt(emp)}
                        title={
                          emp.attendanceExempt
                            ? 'Klik untuk mewajibkan presensi kembali'
                            : 'Klik agar karyawan ini tidak perlu absen'
                        }
                        className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[10px] font-extrabold border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                          emp.attendanceExempt
                            ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-[#C69214] hover:text-[#0B2453]'
                        }`}
                      >
                        {emp.attendanceExempt ? (
                          <ShieldCheck className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {exemptBusyUid === emp.uid
                          ? 'Menyimpan…'
                          : emp.attendanceExempt
                            ? 'Bebas Absen'
                            : 'Wajib Absen'}
                      </button>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap text-center">
                      <span className="font-mono font-bold text-slate-900">
                        {emp.leaveQuota ?? 12}
                      </span>
                      <span className="text-[10px] text-slate-500 font-bold"> hari</span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                          emp.active
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-rose-50 text-rose-700 border-rose-200'
                        }`}
                      >
                        {emp.active ? 'Aktif' : 'Non-Aktif'}
                      </span>
                    </td>
                    <td className="py-3 px-3 whitespace-nowrap">
                      <div className="text-[11px] font-bold text-[#0B2453]">{emp.contractType}</div>
                      <div
                        className={`text-[10px] font-semibold ${
                          contractScanStatus === 'Valid'
                            ? 'text-emerald-700'
                            : contractScanStatus === 'Ditolak'
                              ? 'text-rose-700'
                              : contractScanStatus === 'Menunggu'
                                ? 'text-sky-700'
                                : 'text-amber-700'
                        }`}
                      >
                        {contractScanStatusLabel(contractScanStatus)}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDetail?.(emp.uid)}
                          title={`Buka data pribadi, KTP/KK, bank, dan jabatan ${emp.name}`}
                          aria-label={`Detail karyawan ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-[11px] font-extrabold bg-[#0B2453] text-white hover:bg-[#163A7A] transition-all cursor-pointer"
                        >
                          <IdCard className="w-3 h-3" />
                          Detail
                        </button>
                        <button
                          type="button"
                          disabled={activeBusyUid === emp.uid || emp.uid === currentUser.uid}
                          onClick={() => {
                            if (
                              !window.confirm(
                                `Nonaktifkan ${emp.name} (${emp.nik})? Login & presensi karyawan ini langsung diblokir.`
                              )
                            ) {
                              return;
                            }
                            void handleDeactivateEmployee(emp);
                          }}
                          title={
                            emp.uid === currentUser.uid
                              ? 'Akun Anda sendiri tidak bisa dinonaktifkan.'
                              : `Nonaktifkan akun ${emp.name} (pindah ke tab User Nonaktif)`
                          }
                          aria-label={`Nonaktifkan ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[11px] font-extrabold border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer"
                        >
                          <UserX className="w-3 h-3" />
                          {activeBusyUid === emp.uid ? 'Memproses…' : 'Nonaktifkan'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SUBTAB 2a: USER NONAKTIF (gaji & pajak tetap bisa dilihat) */}
      {subTab === 'nonaktif' && (
        <NonaktifEmployeePanel
          onOpenDetail={(uid) => onOpenDetail?.(uid)}
          onOpenPayroll={(uid) => {
            setPayrollSeedUid(uid);
            setSubTab('payroll');
          }}
          onOpenPph21={() => setSubTab('kertas-kerja-pph21')}
          onShowToast={showToast}
        />
      )}

      {/* SUBTAB 3: VALIDASI ABSENSI & FOTO/GPS */}
      {subTab === 'absensi' && <AttendanceValidationPanel onShowToast={showToast} />}

      {/* SUBTAB 4: JADWAL & SHIFT PER DIVISI */}
      {subTab === 'jadwal' && (<JadwalShiftPanel onShowToast={showToast} onOpenDivisiTab={() => setSubTab('divisi')} />)}

      {/* SUBTAB 5: SLIP GAJI PER KARYAWAN */}
      {subTab === 'payroll' && (
        <AdminPayrollPanel
          onShowToast={showToast}
          initialEmployeeUid={payrollSeedUid ?? undefined}
          initialStatusFilter={payrollSeedUid ? 'inactive' : undefined}
        />
      )}

      {/* SUBTAB 5a: KERTAS KERJA PPh 21 (dihitung dari data aplikasi) */}
      {subTab === 'kertas-kerja-pph21' && <KertasKerjaPph21Panel />}

      {/* SUBTAB 5b: INVOICE TAGIHAN KLIEN (KHUSUS ADMIN) */}
      {subTab === 'invoice' && <AdminInvoicePanel onShowToast={showToast} />}

      {/* SUBTAB 6: KELOLA KONTRAK PKO / PKWT PER KARYAWAN */}
      {subTab === 'kontrak' && <AdminContractPanel onShowToast={showToast} />}

      {/* SUBTAB 5: KELOLA DIVISI */}
      {subTab === 'divisi' && (<DivisiShiftPanel onShowToast={showToast} />)}

      {/* SUBTAB 5a: ATURAN TUKAR SHIFT PER DIVISI */}
      {subTab === 'tukar-shift' && (
        <ShiftSwapPolicyPanel
          onShowToast={showToast}
          onOpenDivisiTab={() => setSubTab('divisi')}
        />
      )}

      {/* SUBTAB 5b: PENGATURAN LOKASI & RADIUS PRESENSI */}
      {subTab === 'lokasi' && <AttendanceLocationSettingsPanel onShowToast={showToast} />}

      {/* SUBTAB: VALIDASI DOKUMEN KTP/KK + KONTRAK */}
      {subTab === 'validasi-dokumen' && (
        <div className="space-y-4">
          <ContractScanValidationPanel
            onOpenDetail={(uid) => onOpenDetail?.(uid)}
            onShowToast={showToast}
          />
          <DocumentValidationPanel
            onOpenDetail={(uid) => onOpenDetail?.(uid)}
            onShowToast={showToast}
          />
        </div>
      )}

      {/* SUBTAB 5: PANEL SUPERVISOR */}
      {subTab === 'supervisor' && (
        <section className="space-y-4">
          <div className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-[#0B2453]">
                  Panel Supervisor per Divisi
                </h2>
                <p className="text-xs text-slate-500">
                  Pantau dan putuskan antrean pengajuan bawahan milik tiap supervisor
                </p>
              </div>
              <div className="text-xs font-bold text-slate-500">
                {supervisors.length} supervisor aktif
              </div>
            </div>

            {supervisors.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada supervisor. Ubah peran karyawan menjadi Supervisor di tab Data
                Karyawan.
              </p>
            ) : (
              <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-bold pt-1">
                {supervisors.map((spv) => (
                  <button
                    key={spv.uid}
                    type="button"
                    onClick={() => setPanelSupervisorUid(spv.uid)}
                    className={`h-9 px-3 rounded-xl whitespace-nowrap transition-all cursor-pointer ${
                      spv.uid === activeSupervisorUid
                        ? 'bg-[#0B2453] text-[#F4CE6A]'
                        : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {spv.name.replace(' (Supervisor)', '')} &bull; {spv.division}
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeSupervisorUid && (
            <SupervisorPanelView supervisorUid={activeSupervisorUid} onShowToast={showToast} />
          )}
        </section>
      )}

      {/* SUBTAB: PANDUAN KARYAWAN KELUAR / NONAKTIF */}
      {subTab === 'panduan-keluar' && <EmployeeExitGuidePanel onOpenSubTab={setSubTab} />}

      {/* SUBTAB 6: EXPORT SEMUA */}
      {subTab === 'bantu-presensi' && <AssistedAttendancePanel onShowToast={showToast} />}

      {subTab === 'export' && <ExportAllPanel scope="all" onExportDone={showToast} />}


      {/* Modal Preview Foto Selfie */}
      {photoPreview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 space-y-3">
            <div className="bg-[#0B2453] p-4 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold truncate pr-2">{photoPreview.title}</h3>
              <button
                type="button"
                onClick={() => setPhotoPreview(null)}
                className="p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 text-center">
              <R2Image
                src={photoPreview.url}
                alt="Foto Selfie"
                className="max-h-80 w-auto rounded-2xl mx-auto object-contain border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

