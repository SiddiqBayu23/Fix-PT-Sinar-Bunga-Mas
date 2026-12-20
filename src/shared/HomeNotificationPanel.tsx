import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Cloud,
  Database,
  FileBadge2,
  FileCheck2,
  Info,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import {
  DISMISSED_STORAGE_PREFIX,
  DISMISS_TTL_MS,
  SHOW_EMPTY_NOTIFICATION_PANEL_KEY,
  SNOOZE_TTL_MS,
  decideAttendanceReminder,
  decideLeaveQuotaNotice,
  pruneDismissed,
  shouldRenderNotificationPanel,
} from './notificationPanelRules';
import { checkSupabaseConnection, type ServiceHealthResult } from '../supabase';
import { checkR2Connection } from '../utils/r2Storage';
import { contractScanStatusOf } from '../utils/contractText';
import {
  buildContractNotifications,
  checkLeaveBackupCoverage,
  checkScheduleGaps,
  contractRemainingDays,
  evaluateEmployeeDocumentVerification,
} from '../utils/hrisLogic';
import { auditPayslipPeriod, summarizePayrollNotification } from '../utils/payrollAudit';

type NotificationFilter = 'ALL' | 'ACTION' | 'INFO';

interface HomeNotificationPanelProps {
  onNavigateToSettings: () => void;
  onOpenAttendance?: (mode: 'in' | 'out') => void;
  onNavigateToContract?: () => void;
  onNavigateToShiftSwap?: () => void;
  onNavigateToLeaves?: () => void;
  onOpenSupervisorPanel?: () => void;
  onOpenDocumentValidation?: () => void;
  onOpenApprovals?: () => void;
  onOpenAttendanceValidation?: () => void;
  onOpenContractManager?: () => void;
}

interface NotificationItem {
  id: string;
  severity: 'error' | 'warning' | 'info' | 'success';
  category: 'Presensi' | 'Dokumen' | 'Kontrak' | 'Pengajuan' | 'Tugas' | 'Admin' | 'Supervisor';
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  dismissible?: boolean;
}

/** Urutan tampil: error dulu, lalu warning, info, terakhir laporan sukses. */
const SEVERITY_RANK: Record<NotificationItem['severity'], number> = {
  error: 0,
  warning: 1,
  info: 2,
  success: 3,
};

function readDismissed(uid: string): Record<string, number> {
  try {
    const raw = window.localStorage.getItem(`${DISMISSED_STORAGE_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    if (!parsed || typeof parsed !== 'object') return {};
    return pruneDismissed(parsed, Date.now());
  } catch {
    return {};
  }
}

function writeDismissed(uid: string, entries: Record<string, number>) {
  try {
    window.localStorage.setItem(`${DISMISSED_STORAGE_PREFIX}${uid}`, JSON.stringify(entries));
  } catch {
    // localStorage penuh/diblokir: notifikasi tetap tampil pada sesi ini.
  }
}

export function HomeNotificationPanel({
  onNavigateToSettings,
  onOpenAttendance,
  onNavigateToContract,
  onNavigateToShiftSwap,
  onNavigateToLeaves,
  onOpenSupervisorPanel,
  onOpenDocumentValidation,
  onOpenApprovals,
  onOpenAttendanceValidation,
  onOpenContractManager,
}: HomeNotificationPanelProps) {
  const {
    currentUser,
    currentUserDocumentVerification,
    todayAttendanceAvailability,
    employees,
    employeeDocuments,
    employeeDocumentMeta,
    employeeContracts,
    attendance,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    schedules,
    todos,
    payrollSettings,
    userPayrollConfigs,
    payslipComponents,
    wibNow,
    canReview,
  } = useHris();

  const [filter, setFilter] = useState<NotificationFilter>('ALL');
  const [category, setCategory] = useState<'ALL' | NotificationItem['category']>('ALL');
  const [expanded, setExpanded] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<Record<string, number>>(() =>
    currentUser?.uid ? readDismissed(currentUser.uid) : {}
  );

  const isHrdAdmin = currentUser?.role === 'hrd';
  const currentUid = currentUser?.uid ?? '';
  /** Reset daftar sembunyikan saat akun berganti tanpa perlu menulis ulang storage akun lain. */
  const dismissedUidRef = useRef(currentUid);
  useEffect(() => {
    if (currentUid === dismissedUidRef.current) return;
    dismissedUidRef.current = currentUid;
    setDismissedIds(currentUid ? readDismissed(currentUid) : {});
  }, [currentUid]);
  const [checkingCloud, setCheckingCloud] = useState(false);
  const [supabaseHealth, setSupabaseHealth] = useState<ServiceHealthResult | null>(null);
  const [r2Health, setR2Health] = useState<ServiceHealthResult | null>(null);
  const healthAbortRef = useRef<AbortController | null>(null);

  const runCloudHealthCheck = useCallback(async () => {
    if (!isHrdAdmin || !currentUid) return;
    healthAbortRef.current?.abort();
    const controller = new AbortController();
    healthAbortRef.current = controller;
    const timeoutId = window.setTimeout(() => controller.abort(), 8000);
    setCheckingCloud(true);
    try {
      const [sbRes, r2Res] = await Promise.all([
        checkSupabaseConnection(controller.signal),
        checkR2Connection(currentUid, controller.signal),
      ]);
      if (!controller.signal.aborted) {
        setSupabaseHealth(sbRes);
        setR2Health(r2Res);
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (healthAbortRef.current === controller) {
        setCheckingCloud(false);
      }
    }
  }, [isHrdAdmin, currentUid]);

  useEffect(() => {
    if (!isHrdAdmin || !currentUid) return;
    void runCloudHealthCheck();
    return () => {
      healthAbortRef.current?.abort();
    };
  }, [isHrdAdmin, currentUid, runCloudHealthCheck]);
  const adminStats = useMemo(() => {
    if (currentUser?.role !== 'hrd') {
      return {
        waitingDocs: 0,
        incompleteDocs: 0,
        waitingContractScans: 0,
        pendingApprovals: 0,
        pendingAttendance: 0,
        contractCritical: 0,
        contractSoon: 0,
        contractWatch: 0,
        unuploadedContracts: 0,
        overtimeReadyHrd: 0,
        overtimeWaitingSupervisor: 0,
        leaveWithoutBackup: 0,
        exitChecklistPending: 0,
      };
    }
    let waitingDocs = 0;
    let incompleteDocs = 0;
    let waitingContractScans = 0;
    let contractCritical = 0; // sisa ≤ 14 hari
    let contractSoon = 0; // sisa 15–30 hari
    let contractWatch = 0; // sisa 31–60 hari
    let unuploadedContracts = 0;
    for (const emp of employees) {
      if (!emp.active) continue;
      const summary = evaluateEmployeeDocumentVerification({
        documents: employeeDocuments[emp.uid],
        meta: employeeDocumentMeta[emp.uid],
      });
      if (summary.ktpStatus === 'Menunggu' || summary.kkStatus === 'Menunggu') {
        waitingDocs += 1;
      } else if (!summary.ktpUploaded || !summary.kkUploaded) {
        incompleteDocs += 1;
      }
      const rem = contractRemainingDays(emp.contractEnd, wibNow.isoDate);
      if (rem !== null) {
        if (rem <= 14) contractCritical += 1;
        else if (rem <= 30) contractSoon += 1;
        else if (rem <= 60) contractWatch += 1;
      }
      // Perjanjian sudah diperiksa/disiapkan HRD: cek belum unggah vs menunggu validasi scan.
      const contractDoc = employeeContracts[emp.uid];
      if (contractDoc && !contractDoc.signedScanUrl) {
        unuploadedContracts += 1;
      } else if (contractDoc && contractScanStatusOf(contractDoc) === 'Menunggu') {
        waitingContractScans += 1;
      }
    }
    const pendingOvertimes = overtimes.filter(
      (o) => o.status === 'Menunggu' && canReview(o.uid, o.supervisorUid)
    );
    const pendingApprovals =
      leaves.filter((l) => l.status === 'Menunggu' && canReview(l.uid, l.supervisorUid)).length +
      pendingOvertimes.length +
      shiftSwaps.filter((s) => s.status === 'Menunggu' && canReview(s.uid, s.supervisorUid)).length +
      exitClearances.filter((e) => e.status === 'Menunggu' && canReview(e.uid, e.supervisorUid)).length;

    /** Lembur Tahap 1 (atasan) sudah beres atau karyawan langsung ke HRD → siap ACC final. */
    const overtimeReadyHrd = pendingOvertimes.filter(
      (o) => !o.supervisorUid || o.supervisorStatus === 'Disetujui'
    ).length;
    const overtimeWaitingSupervisor = pendingOvertimes.filter(
      (o) => Boolean(o.supervisorUid) && o.supervisorStatus !== 'Disetujui'
    ).length;

    const pendingAttendance = attendance.filter(
      (a) => (a.adminValidationStatus ?? 'Menunggu') === 'Menunggu'
    ).length;

    /** Cuti/izin disetujui yang masih berjalan (atau akan datang) tanpa staf pengganti. */
    const leaveWithoutBackup = leaves.filter((lv) => {
      if (lv.status !== 'Disetujui' || lv.endDate < wibNow.isoDate) return false;
      if (lv.backupName) return false;
      return !checkLeaveBackupCoverage({
        uid: lv.uid,
        division: lv.division,
        startDate: lv.startDate,
        endDate: lv.endDate,
        schedules,
        employees,
      }).primaryBackupName;
    }).length;

    /** Exit clearance yang masih menunggu dan checklist serah-terimanya belum tuntas. */
    const exitChecklistPending = exitClearances.filter(
      (e) => e.status === 'Menunggu' && e.checklist.some((c) => !c.cleared)
    ).length;

    return {
      waitingDocs,
      incompleteDocs,
      waitingContractScans,
      pendingApprovals,
      pendingAttendance,
      contractCritical,
      contractSoon,
      contractWatch,
      unuploadedContracts,
      overtimeReadyHrd,
      overtimeWaitingSupervisor,
      leaveWithoutBackup,
      exitChecklistPending,
    };
  }, [
    currentUser?.role,
    employees,
    employeeDocuments,
    employeeDocumentMeta,
    employeeContracts,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    attendance,
    schedules,
    wibNow.isoDate,
    canReview,
  ]);

  const supervisorStats = useMemo(() => {
    if (currentUser?.role !== 'supervisor') {
      return {
        teamPending: 0,
        teamTodoReview: 0,
        scheduleGaps: 0,
        teamOvertimeWaitingSupervisor: 0,
        teamLeaveWithoutBackup: 0,
      };
    }
    const meUid = currentUser.uid;
    const isRoutedToMe = (rec: { uid: string; supervisorUid?: string }) =>
      rec.uid !== meUid && rec.supervisorUid === meUid;
    const teamPending =
      leaves.filter((l) => isRoutedToMe(l) && l.status === 'Menunggu').length +
      overtimes.filter(
        (o) => isRoutedToMe(o) && o.status === 'Menunggu' && o.supervisorStatus !== 'Disetujui'
      ).length +
      shiftSwaps.filter((s) => isRoutedToMe(s) && s.status === 'Menunggu').length +
      exitClearances.filter((e) => isRoutedToMe(e) && e.status === 'Menunggu').length;

    const teamUids = new Set(
      employees.filter((e) => e.active && e.supervisorUid === meUid).map((e) => e.uid)
    );
    const teamTodoReview = todos.filter(
      (t) => teamUids.has(t.assignedToUid) && t.status === 'Menunggu Review'
    ).length;

    const scheduleGaps = currentUser.division
      ? checkScheduleGaps({
          divisions: [currentUser.division],
          employees,
          schedules,
          startDate: wibNow.isoDate,
          daysCount: 7,
        }).length
      : 0;

    const teamOvertimeWaitingSupervisor = overtimes.filter(
      (o) => isRoutedToMe(o) && o.status === 'Menunggu' && o.supervisorStatus !== 'Disetujui'
    ).length;

    const teamLeaveWithoutBackup = leaves.filter((lv) => {
      if (!isRoutedToMe(lv) || lv.status !== 'Disetujui' || lv.endDate < wibNow.isoDate) return false;
      if (lv.backupName) return false;
      return !checkLeaveBackupCoverage({
        uid: lv.uid,
        division: lv.division,
        startDate: lv.startDate,
        endDate: lv.endDate,
        schedules,
        employees,
      }).primaryBackupName;
    }).length;

    return {
      teamPending,
      teamTodoReview,
      scheduleGaps,
      teamOvertimeWaitingSupervisor,
      teamLeaveWithoutBackup,
    };
  }, [
    currentUser,
    employees,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    todos,
    schedules,
    wibNow.isoDate,
  ]);

  /**
   * Audit slip gaji periode berjalan (khusus HRD). Dihitung lokal dari data
   * payroll; hanya kesalahan yang membuat slip gagal tampil sebagai notifikasi.
   */
  const payrollAudit = useMemo(() => {
    if (currentUser?.role !== 'hrd' || employees.length === 0) return null;
    return auditPayslipPeriod({
      employees,
      attendance,
      overtimes,
      leaves,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodKey: wibNow.periodKey,
      periodLabel: wibNow.periodLabel,
    });
  }, [
    currentUser?.role,
    employees,
    attendance,
    overtimes,
    leaves,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    wibNow.periodKey,
    wibNow.periodLabel,
  ]);

  if (!currentUser) return null;

  const items: NotificationItem[] = [];

  // 0. Kesehatan layanan cloud (khusus HRD). Wajib jadi item: panel di bawah
  //    tidak dirender sama sekali bila tidak ada item, sehingga koneksi terputus
  //    sebelumnya tidak pernah terlihat di beranda saat antrean pengajuan kosong.
  if (isHrdAdmin) {
    const services = [
      { id: 'supabase', label: 'Supabase', result: supabaseHealth },
      { id: 'r2', label: 'Cloudflare R2', result: r2Health },
    ] as const;
    for (const { id, label, result } of services) {
      const status = result?.status;
      if (status !== 'disconnected' && status !== 'unconfigured') continue;
      items.push({
        id: `cloud-health-${id}`,
        severity: status === 'disconnected' ? 'error' : 'warning',
        category: 'Admin',
        title:
          status === 'disconnected'
            ? `Koneksi ${label} Terputus`
            : `${label} Belum Dikonfigurasi`,
        description:
          status === 'disconnected'
            ? `${result?.detail ?? 'Layanan tidak merespons.'} Data HRIS tidak tersinkron selama koneksi terputus.`
            : `${result?.detail ?? 'Kredensial layanan belum lengkap.'} Sinkronisasi cloud tidak akan berjalan sampai dikonfigurasi.`,
        actionLabel: checkingCloud ? 'Memeriksa...' : 'Cek Ulang',
        onAction: () => void runCloudHealthCheck(),
        dismissible: false,
      });
    }
  }

  // 0b. Kesalahan slip gaji yang ditemukan audit AI (khusus HRD).
  if (isHrdAdmin && payrollAudit) {
    const payrollNotice = summarizePayrollNotification(payrollAudit);
    if (payrollNotice) {
      items.push({
        id: `ai-payroll-audit-${payrollAudit.periodKey}`,
        severity: payrollNotice.severity,
        category: 'Admin',
        title: payrollNotice.title,
        description: payrollNotice.description,
        dismissible: true,
      });
    }
  }

  // 1. Gerbang Dokumen KTP & KK untuk Presensi (dilewati untuk karyawan bebas presensi)
  if (
    !currentUser.attendanceExempt &&
    currentUserDocumentVerification &&
    !currentUserDocumentVerification.isCompleteAndValidated
  ) {
    const hasRejection =
      currentUserDocumentVerification.ktpStatus === 'Ditolak' ||
      currentUserDocumentVerification.kkStatus === 'Ditolak';

    items.push({
      id: 'doc-gate',
      severity: hasRejection ? 'error' : 'warning',
      category: 'Dokumen',
      title: hasRejection
        ? 'Presensi Diblokir — Dokumen KTP/KK Ditolak Admin'
        : 'Presensi Belum Bisa Dilakukan — Dokumen KTP/KK Belum Lengkap / Divalidasi',
      description: currentUserDocumentVerification.missingOrInvalidReasons.join(' '),
      actionLabel: 'Buka Pengaturan',
      onAction: onNavigateToSettings,
    });
  } else if (todayAttendanceAvailability && !todayAttendanceAvailability.attendanceExempt) {
    // 2. Gerbang Jadwal / Jam Masuk / Reminder Pulang
    const attendanceReminder = decideAttendanceReminder(todayAttendanceAvailability);
    if (attendanceReminder === 'blocked') {
      items.push({
        id: 'schedule-or-window-gate',
        severity: !todayAttendanceAvailability.hasSchedule ? 'warning' : 'info',
        category: 'Presensi',
        title: !todayAttendanceAvailability.hasSchedule
          ? 'Presensi Belum Bisa Dilakukan — Belum Ada Jadwal'
          : 'Informasi Waktu Absen Masuk',
        description:
          todayAttendanceAvailability.clockInBlockReason ?? 'Presensi belum dapat dilakukan saat ini.',
      });
    } else if (attendanceReminder === 'clock-in' && onOpenAttendance) {
      // Jendela absen masuk terbuka tetapi karyawan belum absen: ingatkan, bukan diamkan.
      items.push({
        id: 'clockin-ready',
        severity: 'warning',
        category: 'Presensi',
        title: 'Jendela Absen Masuk Sudah Terbuka',
        description: `Anda belum Absen Masuk hari ini${
          todayAttendanceAvailability.window
            ? ` dan jendela absen masuk tutup pukul ${todayAttendanceAvailability.window.inClosesAt} WIB`
            : ''
        }. Lakukan sekarang sebelum tercatat terlambat atau tidak hadir.`,
        actionLabel: 'Absen Masuk',
        onAction: () => onOpenAttendance('in'),
      });
    } else if (attendanceReminder === 'clock-out' && onOpenAttendance) {
      items.push({
        id: 'clockout-ready',
        severity: 'warning',
        category: 'Presensi',
        title: 'Waktunya Absen Pulang',
        description: `Anda sudah Absen Masuk hari ini dan jendela Absen Pulang sudah terbuka${
          todayAttendanceAvailability.window
            ? ` (${todayAttendanceAvailability.window.outOpensAt}–${todayAttendanceAvailability.window.outClosesAt} WIB)`
            : ''
        }.`,
        actionLabel: 'Absen Pulang',
        onAction: () => onOpenAttendance('out'),
      });
    }
  }

  // 3. Absensi pribadi yang ditolak Admin HRD
  const rejectedAttendance = attendance.find(
    (a) => a.uid === currentUser.uid && a.adminValidationStatus === 'Ditolak'
  );
  if (rejectedAttendance) {
    items.push({
      id: `att-rejected-${rejectedAttendance.id}`,
      severity: 'error',
      category: 'Presensi',
      title: `Validasi Absensi ${rejectedAttendance.date} Ditolak Admin`,
      description:
        rejectedAttendance.adminValidationNotes?.trim() ||
        'Data presensi Anda ditandai tidak valid oleh Admin HRD. Hubungi HRD untuk klarifikasi.',
      dismissible: true,
    });
  }

  // 4. Kelengkapan Data Profil (Foto Profil, NIK KTP, Nomor KK)
  const missingProfileFields: string[] = [];
  if (!currentUser.photoUrl) missingProfileFields.push('Foto Profil');
  if (!currentUser.ktpNumber) missingProfileFields.push('NIK KTP');
  if (!currentUser.kkNumber) missingProfileFields.push('Nomor KK');
  if (missingProfileFields.length > 0) {
    items.push({
      id: 'profile-completeness',
      severity: 'info',
      category: 'Dokumen',
      title: 'Kelengkapan Data Profil',
      description: `Data berikut belum dilengkapi: ${missingProfileFields.join(', ')}.`,
      actionLabel: 'Lengkapi Profil',
      onAction: onNavigateToSettings,
      dismissible: true,
    });
  }

  // 5. Kontrak Kerja (status dokumen bertanda tangan & masa berlaku)
  for (const notice of buildContractNotifications({
    contractType: currentUser.contractType,
    contractEnd: currentUser.contractEnd,
    documentStatus: contractScanStatusOf(employeeContracts[currentUser.uid]),
    reviewNotes: employeeContracts[currentUser.uid]?.signedScanReviewNotes,
    hrdReviewed: Boolean(employeeContracts[currentUser.uid]),
    isoDate: wibNow.isoDate,
  })) {
    items.push({
      ...notice,
      category: 'Kontrak',
      actionLabel: onNavigateToContract ? 'Lihat Kontrak' : undefined,
      onAction: onNavigateToContract,
    });
  }

  // 6. Sisa kuota cuti tahunan
  const leaveQuotaNotice = decideLeaveQuotaNotice(currentUser.leaveQuota);
  if (leaveQuotaNotice !== 'none') {
    const exhausted = leaveQuotaNotice === 'exhausted';
    items.push({
      id: 'leave-quota-low',
      severity: exhausted ? 'warning' : 'info',
      category: 'Pengajuan',
      title: exhausted
        ? 'Kuota Cuti Tahunan Habis'
        : `Sisa Kuota Cuti Tahunan ${currentUser.leaveQuota} Hari`,
      description: exhausted
        ? 'Pengajuan cuti tahunan tidak lagi memiliki saldo. Koordinasikan dengan HRD bila membutuhkan izin khusus atau cuti di luar tanggungan.'
        : 'Ajukan cuti sebelum saldo habis; sisa kuota ini juga terpakai oleh cuti yang sedang berjalan.',
      actionLabel: onNavigateToLeaves ? 'Ajukan Cuti' : undefined,
      onAction: onNavigateToLeaves,
      dismissible: true,
    });
  }

  // 7. Permintaan Tukar Shift yang butuh respon rekan (peer)
  const peerSwapRequests = shiftSwaps.filter(
    (s) =>
      s.targetUid === currentUser.uid &&
      s.status === 'Menunggu' &&
      (s.peerStatus ?? 'Menunggu') === 'Menunggu'
  );
  if (peerSwapRequests.length > 0) {
    items.push({
      id: 'peer-shift-swap',
      severity: 'warning',
      category: 'Pengajuan',
      title: `${peerSwapRequests.length} Ajakan Tukar Shift Menunggu Respon Anda`,
      description: `${peerSwapRequests[0].employeeName} mengajak tukar shift pada ${peerSwapRequests[0].date}.`,
      actionLabel: onNavigateToShiftSwap ? 'Respon Sekarang' : undefined,
      onAction: onNavigateToShiftSwap,
    });
  }

  // 7. Pengajuan pribadi (menunggu / ditolak)
  const myRejectedLeaves = leaves.filter(
    (l) => l.uid === currentUser.uid && l.status === 'Ditolak'
  ).length;
  const myPendingCount =
    leaves.filter((l) => l.uid === currentUser.uid && l.status === 'Menunggu').length +
    overtimes.filter((o) => o.uid === currentUser.uid && o.status === 'Menunggu').length +
    shiftSwaps.filter((s) => s.uid === currentUser.uid && s.status === 'Menunggu').length;
  if (myPendingCount > 0) {
    items.push({
      id: 'my-pending-submissions',
      severity: 'info',
      category: 'Pengajuan',
      title: `${myPendingCount} Pengajuan Pribadi Menunggu Persetujuan`,
      description: 'Pengajuan izin/cuti, lembur, atau tukar shift Anda sedang diproses.',
      actionLabel: onNavigateToLeaves ? 'Lihat Pengajuan' : undefined,
      onAction: onNavigateToLeaves,
      dismissible: true,
    });
  } else if (myRejectedLeaves > 0) {
    items.push({
      id: 'my-rejected-leaves',
      severity: 'info',
      category: 'Pengajuan',
      title: `${myRejectedLeaves} Pengajuan Izin/Cuti Ditolak`,
      description: 'Periksa riwayat pengajuan Anda untuk melihat detail keputusan.',
      actionLabel: onNavigateToLeaves ? 'Lihat Riwayat' : undefined,
      onAction: onNavigateToLeaves,
      dismissible: true,
    });
  }

  // 8. Tugas (Todo List) pribadi
  const myRejectedTodos = todos.filter(
    (t) => t.assignedToUid === currentUser.uid && t.status === 'Ditolak'
  );
  const myOpenTodos = todos.filter(
    (t) =>
      t.assignedToUid === currentUser.uid &&
      (t.status === 'Belum Dikerjakan' || t.status === 'Sedang Dikerjakan')
  );
  if (myRejectedTodos.length > 0) {
    items.push({
      id: 'todo-rejected',
      severity: 'error',
      category: 'Tugas',
      title: `${myRejectedTodos.length} Laporan Tugas Ditolak — Perlu Revisi`,
      description: myRejectedTodos[0].reviewNotes
        ? `Catatan: ${myRejectedTodos[0].reviewNotes}`
        : `Tugas "${myRejectedTodos[0].title}" perlu dikirim ulang.`,
      dismissible: true,
    });
  } else if (myOpenTodos.length > 0) {
    const overdue = myOpenTodos.filter((t) => t.dueDate && t.dueDate <= wibNow.isoDate).length;
    items.push({
      id: 'todo-open',
      severity: overdue > 0 ? 'warning' : 'info',
      category: 'Tugas',
      title:
        overdue > 0
          ? `${overdue} Tugas Jatuh Tempo / Hari Ini (${myOpenTodos.length} Aktif)`
          : `${myOpenTodos.length} Tugas Kerja Belum Selesai`,
      description: `Tugas terdekat: "${myOpenTodos[0].title}" (batas ${myOpenTodos[0].dueDate}).`,
      dismissible: true,
    });
  }

  // 9. Notifikasi Khusus Supervisor
  if (currentUser.role === 'supervisor') {
    if (supervisorStats.teamPending > 0) {
      items.push({
        id: 'spv-team-pending',
        severity: 'warning',
        category: 'Supervisor',
        title: `${supervisorStats.teamPending} Pengajuan Tim Menunggu Persetujuan Anda`,
        description: 'Segera tinjau pengajuan izin, lembur, atau tukar shift bawahan langsung.',
        actionLabel: onOpenSupervisorPanel ? 'Buka Panel Tim' : undefined,
        onAction: onOpenSupervisorPanel,
      });
    }
    if (supervisorStats.teamTodoReview > 0) {
      items.push({
        id: 'spv-todo-review',
        severity: 'info',
        category: 'Supervisor',
        title: `${supervisorStats.teamTodoReview} Laporan Tugas Tim Menunggu Review`,
        description: 'Bawahan Anda telah mengirim bukti pengerjaan tugas untuk diperiksa.',
        dismissible: true,
      });
    }
    if (supervisorStats.scheduleGaps > 0) {
      items.push({
        id: 'spv-schedule-gaps',
        severity: 'warning',
        category: 'Supervisor',
        title: `${supervisorStats.scheduleGaps} Hari Jadwal Divisi Belum Lengkap / Tanpa Backup`,
        description: `Pastikan seluruh shift di Divisi ${currentUser.division} memiliki petugas utama dan cadangan.`,
        actionLabel: onOpenSupervisorPanel ? 'Atur Jadwal' : undefined,
        onAction: onOpenSupervisorPanel,
      });
    }
    if (supervisorStats.teamOvertimeWaitingSupervisor > 0) {
      items.push({
        id: 'spv-overtime-waiting',
        severity: 'warning',
        category: 'Supervisor',
        title: `${supervisorStats.teamOvertimeWaitingSupervisor} Lembur Tim Menunggu ACC Anda (Tahap 1)`,
        description:
          'Lembur bawahan tidak dapat diproses HRD sebelum Anda menyetujuinya sebagai atasan.',
        actionLabel: onOpenSupervisorPanel ? 'Buka Panel Tim' : undefined,
        onAction: onOpenSupervisorPanel,
      });
    }
    if (supervisorStats.teamLeaveWithoutBackup > 0) {
      items.push({
        id: 'spv-leave-without-backup',
        severity: 'warning',
        category: 'Supervisor',
        title: `${supervisorStats.teamLeaveWithoutBackup} Cuti Tim Tanpa Pengganti`,
        description:
          'Cuti bawahan sudah disetujui, tetapi belum ada staf pengganti pada tanggal tersebut.',
        actionLabel: onNavigateToLeaves ? 'Atur Pengganti' : undefined,
        onAction: onNavigateToLeaves,
        dismissible: true,
      });
    }
  }

  // 10. Notifikasi Khusus Admin HRD
  if (currentUser.role === 'hrd') {
    if (adminStats.waitingContractScans > 0) {
      items.push({
        id: 'admin-contract-scan-waiting',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.waitingContractScans} Kontrak PKWT/PKO Menunggu Validasi HRD`,
        description:
          'Karyawan telah mengunggah hasil pindaian kontrak bertanda tangan basah & bermaterai. Periksa berkasnya sebelum menyetujui.',
        actionLabel: onOpenDocumentValidation ? 'Validasi Kontrak' : undefined,
        onAction: onOpenDocumentValidation,
      });
    }
    if (adminStats.waitingDocs > 0) {
      items.push({
        id: 'admin-doc-waiting',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.waitingDocs} Karyawan Menunggu Validasi KTP/KK`,
        description:
          'Segera periksa foto KTP dan KK yang diunggah karyawan agar mereka dapat melakukan presensi.',
        actionLabel: onOpenDocumentValidation ? 'Validasi Sekarang' : undefined,
        onAction: onOpenDocumentValidation,
      });
    }
    if (adminStats.incompleteDocs > 0) {
      items.push({
        id: 'admin-doc-incomplete',
        severity: 'info',
        category: 'Admin',
        title: `${adminStats.incompleteDocs} Karyawan Belum Mengunggah KTP/KK`,
        description:
          'Karyawan yang belum mengunggah KTP dan KK belum dapat melakukan presensi masuk.',
        actionLabel: onOpenDocumentValidation ? 'Lihat Daftar' : undefined,
        onAction: onOpenDocumentValidation,
        dismissible: true,
      });
    }
    if (adminStats.pendingApprovals > 0) {
      items.push({
        id: 'admin-approvals',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.pendingApprovals} Pengajuan Menunggu Keputusan HRD`,
        description: 'Terdapat antrean izin/cuti, lembur, tukar shift, atau exit clearance.',
        actionLabel: onOpenApprovals ? 'Proses Persetujuan' : undefined,
        onAction: onOpenApprovals,
      });
    }
    if (adminStats.overtimeReadyHrd > 0) {
      items.push({
        id: 'admin-overtime-ready',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.overtimeReadyHrd} Lembur Siap ACC Final HRD`,
        description:
          'Tahap 1 sudah disetujui atasan, atau karyawan bersangkutan langsung ke HRD. Tinjau lalu setujui/tolak.',
        actionLabel: onOpenApprovals ? 'Buka Persetujuan' : undefined,
        onAction: onOpenApprovals,
        dismissible: true,
      });
    }
    if (adminStats.overtimeWaitingSupervisor > 0) {
      items.push({
        id: 'admin-overtime-waiting-supervisor',
        severity: 'info',
        category: 'Admin',
        title: `${adminStats.overtimeWaitingSupervisor} Lembur Menunggu Persetujuan Atasan`,
        description:
          'Belum dapat di-ACC final HRD sebelum atasan menyetujui Tahap 1. Pantau di panel persetujuan.',
        actionLabel: onOpenApprovals ? 'Buka Persetujuan' : undefined,
        onAction: onOpenApprovals,
        dismissible: true,
      });
    }
    if (adminStats.pendingAttendance > 0) {
      items.push({
        id: 'admin-attendance-validation',
        severity: 'info',
        category: 'Admin',
        title: `${adminStats.pendingAttendance} Data Absensi Menunggu Validasi Admin`,
        description: 'Periksa foto selfie dan titik GPS absensi karyawan.',
        actionLabel: onOpenAttendanceValidation ? 'Validasi Absensi' : undefined,
        onAction: onOpenAttendanceValidation,
        dismissible: true,
      });
    }
    if (adminStats.unuploadedContracts > 0) {
      items.push({
        id: 'admin-contract-unuploaded',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.unuploadedContracts} Perjanjian Kerja Belum Ada Dokumen Bertanda Tangan`,
        description:
          'Dokumen perjanjian sudah disiapkan/diperiksa HRD. Ingatkan karyawan mengunduh PDF, tanda tangan basah + materai, lalu unggah hasil pindaian.',
        actionLabel: onOpenContractManager ? 'Kelola Kontrak' : undefined,
        onAction: onOpenContractManager,
        dismissible: true,
      });
    }
    if (adminStats.contractCritical > 0) {
      items.push({
        id: 'admin-contract-critical',
        severity: 'error',
        category: 'Admin',
        title: `${adminStats.contractCritical} Kontrak Berakhir ≤ 14 Hari`,
        description: 'Perpanjangan belum tercatat. Proses sekarang agar masa kerja tidak terputus.',
        actionLabel: onOpenContractManager ? 'Kelola Kontrak' : undefined,
        onAction: onOpenContractManager,
      });
    }
    if (adminStats.contractSoon > 0) {
      items.push({
        id: 'admin-contract-soon',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.contractSoon} Kontrak Berakhir ≤ 30 Hari`,
        description: 'Tinjau daftar kontrak karyawan untuk perpanjangan atau pembaruan.',
        actionLabel: onOpenContractManager ? 'Kelola Kontrak' : undefined,
        onAction: onOpenContractManager,
        dismissible: true,
      });
    }
    if (adminStats.contractWatch > 0) {
      items.push({
        id: 'admin-contract-watch',
        severity: 'info',
        category: 'Admin',
        title: `${adminStats.contractWatch} Kontrak Berakhir ≤ 60 Hari`,
        description: 'Siapkan evaluasi kontrak sebelum memasuki 30 hari terakhir.',
        actionLabel: onOpenContractManager ? 'Kelola Kontrak' : undefined,
        onAction: onOpenContractManager,
        dismissible: true,
      });
    }
    if (adminStats.leaveWithoutBackup > 0) {
      items.push({
        id: 'admin-leave-without-backup',
        severity: 'warning',
        category: 'Pengajuan',
        title: `${adminStats.leaveWithoutBackup} Cuti/Izin Aktif Tanpa Pengganti`,
        description:
          'Cuti sudah disetujui, tetapi belum ada staf backup terjadwal untuk tanggal tersebut. Atur pengganti agar shift tetap terisi.',
        actionLabel: onOpenApprovals ? 'Atur Backup' : undefined,
        onAction: onOpenApprovals,
        dismissible: true,
      });
    }
    if (adminStats.exitChecklistPending > 0) {
      items.push({
        id: 'admin-exit-checklist',
        severity: 'warning',
        category: 'Admin',
        title: `${adminStats.exitChecklistPending} Exit Clearance Checklist Belum Tuntas`,
        description:
          'Finalisasi exit clearance menunggu seluruh checklist serah-terima diselesaikan.',
        actionLabel: onOpenApprovals ? 'Proses Persetujuan' : undefined,
        onAction: onOpenApprovals,
        dismissible: true,
      });
    }
  }

  // Tanpa notifikasi yang perlu diperhatikan, panel tidak ditampilkan sama sekali:
  // dulu panel tetap muncul dengan kartu "Semua Aman & Lengkap" (atau item status
  // seperti kontrak yang sudah ditandatangani), sehingga beranda selalu memuat kartu kosong.
  const showWhenEmpty = (() => {
    try {
      return window.localStorage.getItem(SHOW_EMPTY_NOTIFICATION_PANEL_KEY) === '1';
    } catch {
      return false;
    }
  })();
  if (!shouldRenderNotificationPanel(items, showWhenEmpty)) return null;

  const hideNotification = (id: string, ttlMs: number) => {
    setDismissedIds((prev) => {
      const next = pruneDismissed({ ...prev, [id]: Date.now() + ttlMs }, Date.now());
      if (currentUid) writeDismissed(currentUid, next);
      return next;
    });
  };
  const restoreNotifications = () => {
    setDismissedIds({});
    if (currentUid) writeDismissed(currentUid, {});
  };

  const nowMs = Date.now();
  /** Notifikasi diurutkan per tingkat keparahan, urutan asal dipakai untuk yang setara. */
  const orderedItems = [...items].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
  );
  const visibleRaw = orderedItems.filter((item) => (dismissedIds[item.id] ?? 0) <= nowMs);
  /** Semua notifikasi ada, tetapi semuanya disembunyikan sendiri oleh pengguna. */
  const allDismissed = items.length > 0 && visibleRaw.length === 0;
  const allItems: NotificationItem[] = visibleRaw;

  const actionItemsCount = allItems.filter(
    (i) => i.severity === 'error' || i.severity === 'warning'
  ).length;
  const infoItemsCount = allItems.filter(
    (i) => i.severity === 'info' || i.severity === 'success'
  ).length;

  const categoryCounts = allItems.reduce<Partial<Record<NotificationItem['category'], number>>>(
    (acc, item) => {
      acc[item.category] = (acc[item.category] ?? 0) + 1;
      return acc;
    },
    {}
  );
  const categoryOptions = Object.keys(categoryCounts) as Array<NotificationItem['category']>;
  const activeCategory = category !== 'ALL' && !categoryCounts[category] ? 'ALL' : category;

  const filteredItems = allItems.filter((item) => {
    if (filter === 'ACTION' && item.severity !== 'error' && item.severity !== 'warning') return false;
    if (filter === 'INFO' && item.severity !== 'info' && item.severity !== 'success') return false;
    if (activeCategory !== 'ALL' && item.category !== activeCategory) return false;
    return true;
  });

  // Error tidak boleh tersembunyi oleh batas 3 item.
  const hasError = filteredItems.some((item) => item.severity === 'error');
  const displayedItems = expanded || hasError ? filteredItems : filteredItems.slice(0, 3);
  const hiddenCount = Math.max(0, filteredItems.length - displayedItems.length);
  const dismissedCount = Object.keys(dismissedIds).filter((id) => (dismissedIds[id] ?? 0) > nowMs)
    .length;

  return (
    <section
      aria-label="Panel Notifikasi Beranda"
      className="rounded-3xl bg-white p-4 sm:p-5 shadow-xs border border-slate-200 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 grid place-items-center text-[#C69214] shrink-0">
            <Bell className="w-4 h-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold text-[#0B2453]">Panel Notifikasi</h2>
              {currentUserDocumentVerification && (
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                    currentUserDocumentVerification.isCompleteAndValidated
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  KTP: {currentUserDocumentVerification.ktpStatus} &bull; KK:{' '}
                  {currentUserDocumentVerification.kkStatus}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500">
              Kelengkapan data, validasi KTP/KK, jadwal presensi, kontrak, dan persetujuan
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {dismissedCount > 0 && (
            <button
              type="button"
              onClick={restoreNotifications}
              className="text-[11px] font-bold text-[#0B2453] hover:underline cursor-pointer"
            >
              Tampilkan lagi ({dismissedCount})
            </button>
          )}
          {actionItemsCount > 0 ? (
            <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
              {actionItemsCount} Perlu Tindakan
            </span>
          ) : (
            <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
              <FileCheck2 className="w-3 h-3" />
              <span>Aman</span>
            </span>
          )}
        </div>
      </div>

      {isHrdAdmin && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#0B2453]">
              Status Koneksi Cloud (Admin)
            </span>
            <button
              type="button"
              onClick={() => void runCloudHealthCheck()}
              disabled={checkingCloud}
              className="text-[11px] font-bold text-[#0B2453] hover:underline disabled:opacity-60 inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${checkingCloud ? 'animate-spin' : ''}`} />
              <span>{checkingCloud ? 'Memeriksa...' : 'Cek Ulang'}</span>
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(
              [
                { label: 'Supabase', Icon: Database, result: supabaseHealth },
                { label: 'Cloudflare R2', Icon: Cloud, result: r2Health },
              ] as const
            ).map(({ label, Icon, result }) => {
              const st = result?.status;
              const badgeCls =
                st === 'connected'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : st === 'unconfigured'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : st === 'disconnected'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200';
              const statusLabel =
                st === 'connected'
                  ? `Terhubung${result?.latencyMs ? ` (${result.latencyMs} ms)` : ''}`
                  : st === 'unconfigured'
                    ? 'Belum Dikonfigurasi'
                    : st === 'disconnected'
                      ? 'Terputus'
                      : 'Memeriksa...';
              return (
                <div
                  key={label}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Icon className="w-4 h-4 text-[#0B2453] shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#0B2453] truncate">{label}</p>
                      <p className="text-[10px] text-slate-500 truncate">
                        {result?.detail ?? 'Menguji sambungan...'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${badgeCls}`}
                  >
                    {statusLabel}
                  </span>
                </div>
              );
            })}
          </div>
          {r2Health?.hint && (
            <p
              className={`rounded-lg border px-2.5 py-2 text-[10px] leading-relaxed ${
                r2Health.status === 'disconnected'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              <span className="font-extrabold">
                {r2Health.status === 'disconnected'
                  ? 'Kenapa bisa terputus? '
                  : 'Belum aktif: '}
              </span>
              {r2Health.hint}
            </p>
          )}
        </div>
      )}

      {allItems.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'ALL', label: `Semua (${allItems.length})` },
              { id: 'ACTION', label: `Perlu Tindakan (${actionItemsCount})` },
              { id: 'INFO', label: `Info (${infoItemsCount})` },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B2453] text-white border-[#0B2453]'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      )}

      {categoryOptions.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">
            Kategori
          </span>
          {[{ id: 'ALL' as const, label: 'Semua' }, ...categoryOptions.map((cat) => ({ id: cat, label: cat }))].map((tab) => {
            const count = tab.id === 'ALL' ? allItems.length : (categoryCounts[tab.id] ?? 0);
            const active = activeCategory === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                aria-pressed={active}
                className={`h-6 px-2 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#C69214] text-white border-[#C69214]'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label} ({count})
              </button>
            );
          })}
        </div>
      )}

      {displayedItems.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-500 text-center">
          {allDismissed
            ? 'Semua notifikasi sudah disembunyikan. Pakai "Tampilkan lagi" untuk memunculkannya kembali.'
            : allItems.length === 0
              ? 'Tidak ada notifikasi yang perlu diperhatikan — semua aman.'
              : 'Tidak ada notifikasi pada kategori ini.'}
        </div>
      ) : (
        <div className="space-y-2">
          {displayedItems.map((item) => {
            const boxCls =
              item.severity === 'error'
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : item.severity === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : item.severity === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700';

            const Icon =
              item.severity === 'error'
                ? XCircle
                : item.severity === 'warning'
                  ? AlertTriangle
                  : item.severity === 'success'
                    ? CheckCircle2
                    : item.category === 'Kontrak'
                      ? FileBadge2
                      : item.category === 'Tugas'
                        ? ClipboardList
                        : item.category === 'Presensi'
                          ? Clock
                          : Info;

            return (
              <div
                key={item.id}
                role={item.severity === 'error' || item.severity === 'warning' ? 'alert' : 'status'}
                className={`rounded-2xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${boxCls}`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded bg-white/70 border border-current/15">
                        {item.category}
                      </span>
                      <span className="text-xs font-extrabold">{item.title}</span>
                    </div>
                    <p className="text-[11px] leading-relaxed">{item.description}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-center">
                  {item.actionLabel && item.onAction && (
                    <button
                      type="button"
                      onClick={item.onAction}
                      className="h-8 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span>{item.actionLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {item.dismissible && item.severity === 'info' && (
                    <button
                      type="button"
                      onClick={() => hideNotification(item.id, SNOOZE_TTL_MS)}
                      aria-label={`Tunda notifikasi ${item.title} selama 1 hari`}
                      title="Tunda 1 hari"
                      className="w-8 h-8 rounded-xl bg-white/60 hover:bg-white text-slate-500 hover:text-slate-800 grid place-items-center cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {item.dismissible && (
                    <button
                      type="button"
                      onClick={() => hideNotification(item.id, DISMISS_TTL_MS)}
                      aria-label={`Sembunyikan notifikasi ${item.title}`}
                      title="Sembunyikan 7 hari"
                      className="w-8 h-8 rounded-xl bg-white/60 hover:bg-white text-slate-500 hover:text-slate-800 grid place-items-center cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(hiddenCount > 0 || (expanded && filteredItems.length > 3)) && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full h-8 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-[#0B2453] inline-flex items-center justify-center gap-1 cursor-pointer"
        >
          {expanded ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Ringkas Notifikasi</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Lihat {hiddenCount} Notifikasi Lainnya</span>
            </>
          )}
        </button>
      )}
    </section>
  );
}
