import React, { useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock3,
  DoorOpen,
  FileCheck2,
  History,
  IdCard,
  Paperclip,
  RefreshCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Timer,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { ApprovalCard } from '../../shared/ApprovalCard';
import { decidedMeta, type DecidedEntryShape } from '../../shared/approvalHistory';
import { AssistedAttendancePanel } from '../../shared/AssistedAttendancePanel';
import { AttendanceValidationPanel } from '../../shared/AttendanceValidationPanel';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { ScheduleCalendarView } from '../../shared/ScheduleCalendarView';
import { R2Image } from '../../shared/R2Image';
import { useSlidingIndicator } from '../../shared/useSlidingIndicator';
import { DocumentValidationPanel } from '../admin/DocumentValidationPanel';
import { EmployeeDetailPage } from '../admin/EmployeeDetailPage';
import { NewEmployeePage } from '../admin/NewEmployeePage';
import { ROLE_LABELS, type ApprovalStatus } from '../../types/hris';
import { contractScanStatusLabel, contractScanStatusOf } from '../../utils/contractText';
import {
  checkLeaveBackupCoverage,
  formatRupiah,
  isIsoDateWithinRange,
  shiftTemplateName,
} from '../../utils/hrisLogic';

export type SupervisorSubTab =
  | 'persetujuan'
  | 'karyawan'
  | 'validasi-dokumen'
  | 'absensi'
  | 'bantu-presensi'
  | 'jadwal'
  | 'input-karyawan';

interface SupervisorPanelViewProps {
  /** Opsional: pakai toast global App bila disediakan. */
  onShowToast?: (message: string) => void;
  /**
   * Opsional: tampilkan panel milik supervisor tertentu (dipakai Admin HRD untuk
   * memantau/memutuskan antrean tiap supervisor). Default: pengguna yang login.
   */
  supervisorUid?: string;
  defaultSubTab?: SupervisorSubTab;
  activeSubTab?: SupervisorSubTab;
  onChangeSubTab?: (tab: SupervisorSubTab) => void;
  detailUid?: string | null;
  onOpenDetail?: (uid: string) => void;
  onCloseDetail?: () => void;
}

interface SupervisedItem {
  uid: string;
  status: ApprovalStatus;
  supervisorUid?: string;
}

/** Hanya pengajuan yang dirutekan ke supervisor pemanggil (bukan pengajuan rekan lain). */
function partitionSupervised<T extends SupervisedItem>(items: T[], meUid: string) {
  const team = items.filter(
    (item) => item.uid !== meUid && item.supervisorUid === meUid
  );
  return {
    team,
    pending: team.filter((item) => item.status === 'Menunggu'),
    decided: team.filter((item) => item.status !== 'Menunggu'),
  };
}

function SectionHeader({
  icon,
  title,
  count,
  hint,
  countLabel = 'menunggu',
}: {
  icon: React.ReactNode;
  title: string;
  count: number;
  hint: string;
  countLabel?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-center gap-2">
        <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
        <span className="text-[#0B2453]">{icon}</span>
        <h2 className="text-sm sm:text-base font-extrabold text-[#0B2453]">{title}</h2>
      </div>
      <div className="text-right shrink-0">
        <div className="text-xs font-extrabold text-[#0B2453] tabular-nums">
          {count} {countLabel}
        </div>
        <div className="text-[11px] text-slate-500">{hint}</div>
      </div>
    </div>
  );
}

const HISTORY_PREVIEW_COUNT = 8;

/**
 * Panel supervisor: hanya persetujuan pengajuan bawahan yang dirutekan ke dirinya
 * (data sudah dibatasi Firestore rules: sendiri + bawahan se-divisi). Tanpa akses
 * data penggajian/PII seluruh perusahaan seperti panel HRD.
 */
export function SupervisorPanelView({
  onShowToast,
  supervisorUid,
  defaultSubTab = 'persetujuan',
  activeSubTab,
  onChangeSubTab,
  detailUid,
  onOpenDetail,
  onCloseDetail,
}: SupervisorPanelViewProps) {
  const {
    currentUser,
    employees,
    attendance,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    schedules,
    employeeDocuments,
    employeeDocumentMeta,
    employeeContracts,
    reviewLeave,
    reviewOvertime,
    reviewShiftSwap,
    reviewExitClearance,
    isFirebaseSynced,
    shiftTemplateFor,
    wibNow,
  } = useHris();

  const meUid = supervisorUid ?? currentUser?.uid ?? '';
  /** Profil supervisor yang panelnya sedang dibuka (bisa berbeda dari pengguna login). */
  const panelOwner =
    employees.find((emp) => emp.uid === meUid) ?? (supervisorUid ? null : currentUser);
  const isOwnPanel = Boolean(currentUser) && meUid === currentUser?.uid;
  const canAddTeamMember = isOwnPanel && currentUser?.role === 'supervisor';
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [internalSubTab, setInternalSubTab] = useState<SupervisorSubTab>(defaultSubTab);
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = (tab: SupervisorSubTab) => {
    setInternalSubTab(tab);
    onChangeSubTab?.(tab);
  };
  const [internalDetailUid, setInternalDetailUid] = useState<string | null>(null);
  const resolvedDetailUid = detailUid !== undefined ? detailUid : internalDetailUid;
  const openDetail = (uid: string) => {
    if (onOpenDetail) onOpenDetail(uid);
    else setInternalDetailUid(uid);
  };
  const closeDetail = () => {
    if (onCloseDetail) onCloseDetail();
    else setInternalDetailUid(null);
  };
  const [searchEmp, setSearchEmp] = useState('');
  const [leaveBackupChoice, setLeaveBackupChoice] = useState<Record<string, string>>({});
  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null);


  const queue = useMemo(() => {
    const countOwnPending = (items: SupervisedItem[]) =>
      items.filter((item) => item.uid === meUid && item.status === 'Menunggu').length;
    const lemburAll = partitionSupervised(overtimes, meUid);
    const lemburPending = lemburAll.pending.filter((item) => item.supervisorStatus !== 'Disetujui');
    const lemburWaitingHrd = lemburAll.pending.filter((item) => item.supervisorStatus === 'Disetujui');
    return {
      izin: partitionSupervised(leaves, meUid),
      lembur: {
        ...lemburAll,
        pending: lemburPending,
        waitingHrd: lemburWaitingHrd,
      },
      shift: partitionSupervised(shiftSwaps, meUid),
      exit: partitionSupervised(exitClearances, meUid),
      ownPending:
        countOwnPending(leaves) +
        countOwnPending(overtimes) +
        countOwnPending(shiftSwaps) +
        countOwnPending(exitClearances),
    };
  }, [leaves, overtimes, shiftSwaps, exitClearances, meUid]);

  const teamMembers = useMemo(
    () => employees.filter((emp) => emp.supervisorUid === meUid && emp.active),
    [employees, meUid]
  );


  const allTeamMembers = useMemo(
    () => employees.filter((emp) => emp.supervisorUid === meUid),
    [employees, meUid]
  );

  const filteredTeamMembers = useMemo(() => {
    const q = searchEmp.trim().toLowerCase();
    if (!q) return allTeamMembers;
    return allTeamMembers.filter(
      (e) =>
        e.nik.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q)
    );
  }, [allTeamMembers, searchEmp]);

  const pendingDocValidationCount = useMemo(
    () =>
      allTeamMembers.filter((emp) => {
        if (!emp.active) return false;
        const docs = employeeDocuments[emp.uid] ?? {};
        const meta = employeeDocumentMeta[emp.uid] ?? {};
        const ktpWaiting = Boolean(docs.ktp) && (meta.ktp?.validationStatus ?? 'Menunggu') === 'Menunggu';
        const kkWaiting = Boolean(docs.kk) && (meta.kk?.validationStatus ?? 'Menunggu') === 'Menunggu';
        return ktpWaiting || kkWaiting;
      }).length,
    [allTeamMembers, employeeDocuments, employeeDocumentMeta]
  );

  const pendingAttendanceCount = useMemo(() => {
    const teamUidSet = new Set(allTeamMembers.map((e) => e.uid));
    return attendance.filter(
      (rec) =>
        rec.uid !== meUid &&
        (rec.supervisorUid === meUid || teamUidSet.has(rec.uid)) &&
        (!rec.adminValidationStatus || rec.adminValidationStatus === 'Menunggu')
    ).length;
  }, [allTeamMembers, attendance, meUid]);
  /** Bawahan (dan diri sendiri) yang izin/cuti disetujui mencakup hari ini. */
  const teamOnLeaveToday = useMemo(
    () =>
      leaves.filter(
        (leave) =>
          leave.status === 'Disetujui' &&
          isIsoDateWithinRange(wibNow.isoDate, leave.startDate, leave.endDate) &&
          (leave.uid === meUid ||
            leave.supervisorUid === meUid ||
            teamMembers.some((emp) => emp.uid === leave.uid))
      ),
    [leaves, wibNow.isoDate, meUid, teamMembers]
  );

  const { containerRef: subNavRef, rect: subNavPill } = useSlidingIndicator([subTab]);

  if (!panelOwner) return null;

  const pendingTotal =
    queue.izin.pending.length +
    queue.lembur.pending.length +
    queue.shift.pending.length +
    queue.exit.pending.length;

  /** Daftar sub-tab navigasi (gaya kartu yang sama dengan panel HRD). */
  const navTabs: Array<{
    id: SupervisorSubTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
    badgeClass?: string;
    accent?: boolean;
  }> = [
    {
      id: 'persetujuan',
      label: 'Persetujuan Tim',
      icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
      badge: pendingTotal,
    },
    {
      id: 'karyawan',
      label: `Data Karyawan (${allTeamMembers.length})`,
      icon: <Users className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'validasi-dokumen',
      label: 'Validasi KTP/KK',
      icon: <FileCheck2 className="w-4 h-4 shrink-0" />,
      badge: pendingDocValidationCount,
      badgeClass: 'bg-amber-600',
    },
    {
      id: 'absensi',
      label: 'Validasi Absensi',
      icon: <Camera className="w-4 h-4 shrink-0" />,
      badge: pendingAttendanceCount,
      badgeClass: 'bg-amber-600',
    },
    {
      id: 'bantu-presensi',
      label: 'Bantu Presensi Staf',
      icon: <UserCheck className="w-4 h-4 shrink-0" />,
    },
    {
      id: 'jadwal',
      label: 'Jadwal & Shift Divisi',
      icon: <CalendarDays className="w-4 h-4 shrink-0" />,
    },
  ];
  if (canAddTeamMember) {
    navTabs.push({
      id: 'input-karyawan',
      label: 'Tambah User / Anggota',
      icon: <UserPlus className="w-4 h-4 shrink-0" />,
      accent: true,
    });
  }

  const notify = (message: string) => {
    if (onShowToast) {
      onShowToast(message);
      return;
    }
    setToast(message);
    window.setTimeout(() => setToast(null), 3500);
  };

  const runReview = async (
    key: string,
    label: string,
    action: (id: string, status: ApprovalStatus) => Promise<void | { ok: boolean; error?: string }>,
    id: string,
    status: ApprovalStatus
  ) => {
    setBusyKey(`${key}:${status}`);
    try {
      const result = await action(id, status);
      if (result && !result.ok) {
        notify(result.error ?? 'Keputusan gagal disimpan.');
        return;
      }
      notify(`${label} ${status === 'Disetujui' ? 'disetujui' : 'ditolak'}.`);
    } catch {
      notify('Gagal menyimpan keputusan. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusyKey(null);
    }
  };

  const decidedAll = [
    ...queue.izin.decided.map((item) => ({ id: `izin-${item.id}`, label: 'Izin/Cuti', item })),
    ...queue.lembur.decided.map((item) => ({ id: `lembur-${item.id}`, label: 'Lembur', item })),
    ...queue.shift.decided.map((item) => ({ id: `shift-${item.id}`, label: 'Tukar Shift', item })),
    ...queue.exit.decided.map((item) => ({ id: `exit-${item.id}`, label: 'Exit Clearance', item })),
  ].sort((a, b) => b.item.createdLabel.localeCompare(a.item.createdLabel));
  const visibleDecided = historyExpanded
    ? decidedAll
    : decidedAll.slice(0, HISTORY_PREVIEW_COUNT);

  const emptyHint = 'Tidak ada pengajuan bawahan yang perlu diputuskan.';


  const detailEmployee = resolvedDetailUid
    ? allTeamMembers.find((emp) => emp.uid === resolvedDetailUid) ?? null
    : null;

  if (detailEmployee) {
    return (
      <EmployeeDetailPage
        employee={detailEmployee}
        onBack={closeDetail}
        onShowToast={notify}
      />
    );
  }

  if (subTab === 'input-karyawan' && canAddTeamMember) {
    return (
      <NewEmployeePage
        mode="supervisor"
        backLabel="Kembali ke Data Karyawan"
        onBack={() => setSubTab('karyawan')}
        onCreated={(emp) => {
          setSubTab('karyawan');
          notify(
            isFirebaseSynced
              ? `Anggota tim ${emp.name} (${emp.nik}) berhasil ditambahkan dan siap login.`
              : `Anggota tim ${emp.name} (${emp.nik}) ditambahkan ke tim Anda (mode lokal, belum tersambung Supabase).`
          );
        }}
        onShowToast={notify}
      />
    );
  }

  return (
    <div className="space-y-4 no-print">
      {toast && (
        <div
          role="status"
          className="rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm font-bold text-emerald-800 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{toast}</span>
        </div>
      )}

      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-blue-50 border border-blue-200 grid place-items-center">
              <ShieldCheck className="w-5 h-5 text-[#0B2453]" />
            </span>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Panel Persetujuan Tim
              </h1>
              <p className="text-xs text-slate-600">
                {panelOwner.name} &bull; {panelOwner.position} &bull; Divisi {panelOwner.division}
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-md bg-blue-600 px-2 py-1 text-[10px] font-extrabold tracking-wider text-white uppercase">
            Supervisor
          </span>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200 p-3.5">
            <div className="text-xs font-semibold text-slate-500">Anggota Tim</div>
            <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
              {teamMembers.length}
            </div>
            <div className="text-[11px] text-slate-500">Bawahan langsung aktif</div>
          </div>
          <div className="rounded-2xl bg-[#FFF8E6] border border-[#F3D88B] p-3.5">
            <div className="text-xs font-semibold text-[#9B710D]">Menunggu Persetujuan</div>
            <div className="mt-1 text-2xl font-extrabold text-[#9B710D] tabular-nums">
              {pendingTotal}
            </div>
            <div className="text-[11px] text-[#9B710D]/80">Pengajuan bawahan</div>
          </div>
          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200 p-3.5">
            <div className="text-xs font-semibold text-slate-500">Sudah Diputuskan</div>
            <div className="mt-1 text-2xl font-extrabold text-slate-700 tabular-nums">
              {queue.izin.decided.length +
                queue.lembur.decided.length +
                queue.shift.decided.length +
                queue.exit.decided.length}
            </div>
            <div className="text-[11px] text-slate-500">Riwayat tim</div>
          </div>
          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200 p-3.5">
            <div className="text-xs font-semibold text-slate-500">
              {isOwnPanel ? 'Pengajuan Saya' : 'Pengajuan Supervisor Ini'}
            </div>
            <div className="mt-1 text-2xl font-extrabold text-slate-700 tabular-nums">
              {queue.ownPending}
            </div>
            <div className="text-[11px] text-slate-500">Diputuskan HRD</div>
          </div>
        </div>
      </section>
      {/* Sub-tab Navigation: kartu putih dengan indikator meluncur, sama seperti panel HRD.
          Di layar sempit deretan tab bisa digeser ke samping; di layar lebar tab membungkus ke baris berikutnya. */}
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
        {navTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            data-nav-active={subTab === t.id ? 'true' : undefined}
            onClick={() => setSubTab(t.id)}
            className={`relative z-10 h-11 rounded-xl px-3 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === t.id
                ? 'text-white'
                : t.accent
                  ? 'bg-[#FFF8E6] text-[#8E6307] hover:bg-[#FCEEC5] hover:text-[#6B4803]'
                  : 'sbm-subnav-tab'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
            {typeof t.badge === 'number' && t.badge > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono text-white ${
                  t.badgeClass ?? 'bg-rose-600'
                }`}
              >
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {subTab === 'karyawan' && (
        <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Cari anggota tim"
                value={searchEmp}
                onChange={(e) => setSearchEmp(e.target.value)}
                placeholder="Cari NIK, email, nama, atau jabatan anggota..."
                className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
              />
            </div>

            {canAddTeamMember && (
              <button
                type="button"
                onClick={() => setSubTab('input-karyawan')}
                className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Input Karyawan Baru</span>
              </button>
            )}
          </div>

          {filteredTeamMembers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1">
              <p className="text-xs font-bold text-slate-600">
                {allTeamMembers.length === 0
                  ? 'Belum ada anggota tim yang terdaftar di bawah Anda.'
                  : 'Tidak ada anggota tim yang cocok dengan pencarian.'}
              </p>
              <p className="text-[11px] text-slate-500">
                {allTeamMembers.length === 0
                  ? 'Klik Input Karyawan Baru untuk menambahkan anggota divisi Anda.'
                  : 'Ubah kata kunci pencarian Anda.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wide text-slate-500 font-bold">
                    <th className="py-2.5 px-3">NIK</th>
                    <th className="py-2.5 px-3">Karyawan</th>
                    <th className="py-2.5 px-3">Divisi</th>
                    <th className="py-2.5 px-3">Peran</th>
                    <th className="py-2.5 px-3">Shift</th>
                    <th className="py-2.5 px-3 text-center">Kuota Izin</th>
                    <th className="py-2.5 px-3">Status Akun</th>
                    <th className="py-2.5 px-3">Kontrak</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTeamMembers.map((emp) => {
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
                        <span className="text-[11px] font-bold px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-700">
                          {ROLE_LABELS[emp.role]}
                        </span>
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
                        <button
                          type="button"
                          onClick={() => openDetail(emp.uid)}
                          title={`Buka data pribadi, KTP/KK, dan dokumen ${emp.name}`}
                          aria-label={`Detail karyawan ${emp.name}`}
                          className="inline-flex items-center gap-1 h-8 px-3 rounded-lg text-[11px] font-extrabold bg-[#0B2453] text-white hover:bg-[#163A7A] transition-all cursor-pointer"
                        >
                          <IdCard className="w-3 h-3" />
                          Detail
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
      )}

      {subTab === 'validasi-dokumen' && (
        <DocumentValidationPanel
          supervisorUid={meUid}
          onOpenDetail={openDetail}
          onShowToast={notify}
        />
      )}

      {subTab === 'absensi' && (
        <AttendanceValidationPanel supervisorUid={meUid} onShowToast={notify} />
      )}

      {subTab === 'jadwal' && (
        <ScheduleCalendarView forcedDivision={panelOwner.division} onShowToast={notify} />
      )}

      {subTab === 'bantu-presensi' && (
        <AssistedAttendancePanel supervisorUid={meUid} onShowToast={notify} />
      )}

      {subTab === 'persetujuan' && (
        <>
          {/* Tim izin/cuti hari ini — tidak bisa absen */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <SectionHeader
          icon={<CalendarClock className="w-4 h-4" />}
          title="Tim Izin/Cuti Hari Ini"
          count={teamOnLeaveToday.length}
          hint="Absensi otomatis diblokir"
        />
        {teamOnLeaveToday.length === 0 ? (
          <p className="text-xs text-slate-500">Semua anggota tim tercatat hadir / tidak ada izin aktif hari ini.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {teamOnLeaveToday.map((leave) => (
              <div
                key={leave.id}
                className="rounded-2xl bg-amber-50/70 border border-amber-300 p-3 text-[11px] space-y-0.5"
              >
                <div className="font-extrabold text-slate-900 truncate">{leave.employeeName}</div>
                <div className="text-slate-600">
                  {leave.division} &bull; {leave.type} &bull; {leave.days} hari
                </div>
                <div className="font-semibold text-amber-800">
                  {leave.startDate === leave.endDate
                    ? leave.startDate
                    : `${leave.startDate} s/d ${leave.endDate}`}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Izin & Cuti */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <SectionHeader
          icon={<Clock3 className="w-4 h-4" />}
          title="Izin & Cuti"
          count={queue.izin.pending.length}
          hint="Bawahan langsung"
        />
        {queue.izin.pending.length === 0 ? (
          <p className="text-xs text-slate-500">{emptyHint}</p>
        ) : (
          <div className="space-y-2.5">
            {queue.izin.pending.map((item) => {
              const emp = employees.find((e) => e.uid === item.uid);
              const coverage = checkLeaveBackupCoverage({
                uid: item.uid,
                division: item.division,
                startDate: item.startDate,
                endDate: item.endDate,
                schedules,
                employees,
              });
              const chosenUid = leaveBackupChoice[item.id] ?? '';
              const resolvedBackupName =
                (chosenUid ? employees.find((e) => e.uid === chosenUid)?.name : '') ||
                item.backupName ||
                coverage.primaryBackupName;
              const hasBackup = Boolean(resolvedBackupName);
              const replacementOptions = teamMembers.filter((m) => m.uid !== item.uid);

              return (
                <ApprovalCard
                  key={item.id}
                  title={`${item.employeeName} (${item.nik})`}
                  meta={`${item.type} • ${item.startDate} s/d ${item.endDate} • ${item.days} hari • ${item.type === 'Cuti Tahunan' ? `Sisa Kuota: ${emp?.leaveQuota ?? 12} hari` : 'Tidak potong kuota cuti'} • diajukan ${item.createdLabel}`}
                  status={item.status}
                  statusBadge={
                    <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-300">
                      Menunggu Persetujuan Supervisor / HRD
                    </span>
                  }
                  reason={item.reason}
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
                          {item.type === 'Izin Sakit' && item.backupActivated && resolvedBackupName
                            ? `Izin Sakit • Pengganti Langsung Aktif: ${resolvedBackupName}`
                            : hasBackup
                              ? `Backup Pengganti: ${resolvedBackupName}`
                              : 'Belum ada backup pengganti terjadwal pada tanggal ini'}
                        </span>
                      </div>
                      {!item.backupName && !coverage.hasScheduledBackup && replacementOptions.length > 0 && (
                        <select
                          aria-label={`Pilih pengganti untuk ${item.employeeName}`}
                          value={chosenUid}
                          onChange={(e) =>
                            setLeaveBackupChoice((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          className="w-full h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-[#0B2453]"
                        >
                          <option value="">-- Pilih Pengganti dari Tim (Opsional) --</option>
                          {replacementOptions.map((m) => (
                            <option key={m.uid} value={m.uid}>
                              {m.name} ({m.nik})
                            </option>
                          ))}
                        </select>
                      )}
                      {item.attachmentUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setPhotoPreview({
                              url: item.attachmentUrl!,
                              title: `Lampiran ${item.type} — ${item.employeeName}`,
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
                  approveLabel={busyKey === `${item.id}:Disetujui` ? 'Menyimpan...' : 'Setujui Izin/Cuti'}
                  onApprove={
                    busyKey
                      ? undefined
                      : () => {
                          const selectedEmp = chosenUid
                            ? employees.find((e) => e.uid === chosenUid)
                            : null;
                          void runReview(
                            item.id,
                            `Izin ${item.employeeName}`,
                            (idArg, statusArg) =>
                              reviewLeave(
                                idArg,
                                statusArg,
                                selectedEmp
                                  ? { uid: selectedEmp.uid, name: selectedEmp.name }
                                  : undefined
                              ),
                            item.id,
                            'Disetujui'
                          );
                        }
                  }
                  onReject={
                    busyKey
                      ? undefined
                      : () => void runReview(item.id, `Izin ${item.employeeName}`, reviewLeave, item.id, 'Ditolak')
                  }
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Lembur */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <SectionHeader
          icon={<Timer className="w-4 h-4" />}
          title="Lembur"
          count={queue.lembur.pending.length}
          hint="Estimasi upah lembur"
        />
        {queue.lembur.pending.length === 0 ? (
          <p className="text-xs text-slate-500">{emptyHint}</p>
        ) : (
          <div className="space-y-2.5">
            {queue.lembur.pending.map((item) => (
              <ApprovalCard
                key={item.id}
                title={`${item.employeeName} (${item.nik})`}
                meta={`${item.date} • ${item.startTime}-${item.endTime} • ${item.hours} jam • estimasi ${formatRupiah(item.estimatedPay)}`}
                status={item.status}
                reason={item.reason}
                approveLabel={busyKey === `${item.id}:Disetujui` ? 'Menyimpan...' : 'Setujui'}
                onApprove={
                  busyKey
                    ? undefined
                    : () => void runReview(item.id, `Lembur ${item.employeeName}`, reviewOvertime, item.id, 'Disetujui')
                }
                onReject={
                  busyKey
                    ? undefined
                    : () => void runReview(item.id, `Lembur ${item.employeeName}`, reviewOvertime, item.id, 'Ditolak')
                }
              />
            ))}
          </div>
        )}
        {queue.lembur.waitingHrd.length > 0 && (
          <div className="pt-2 space-y-2 border-t border-slate-100">
            <div className="text-[11px] font-bold text-slate-500">
              Sudah Anda Setujui ({queue.lembur.waitingHrd.length}) &bull; Menunggu ACC Final HRD
            </div>
            {queue.lembur.waitingHrd.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs flex items-center justify-between gap-2"
              >
                <span className="font-bold text-[#0B2453]">
                  {item.employeeName} &bull; {item.date} ({item.hours} jam)
                </span>
                <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                  Menunggu ACC HRD
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Tukar Shift */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <SectionHeader
          icon={<RefreshCcw className="w-4 h-4" />}
          title="Tukar Shift"
          count={queue.shift.pending.length}
          hint="Perubahan jadwal tim"
        />
        {queue.shift.pending.length === 0 ? (
          <p className="text-xs text-slate-500">{emptyHint}</p>
        ) : (
          <div className="space-y-3">
            {queue.shift.pending.map((item) => {
              const peerNeedsApproval = Boolean(item.targetUid && item.peerStatus === 'Menunggu');
              const peerApproved = item.targetUid && item.peerStatus === 'Disetujui';

              return (
                <div key={item.id} className="space-y-1.5">
                  {peerNeedsApproval && (
                    <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 px-3.5 py-2 rounded-xl flex items-center gap-2">
                      <Clock3 className="w-4 h-4 text-amber-600 shrink-0" />
                      <span>
                        Tahap 1: Menunggu persetujuan dari rekan (
                        <strong>{item.targetEmployeeName ?? 'rekan kerja'}</strong>) terlebih dahulu
                        sebelum dapat disetujui atasan.
                      </span>
                    </div>
                  )}
                  {peerApproved && (
                    <div className="text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 px-3.5 py-2 rounded-xl flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>
                        Tahap 1 Selesai: Rekan (<strong>{item.targetEmployeeName}</strong>) telah
                        menyetujui pertukaran ini. Siap disetujui atasan.
                      </span>
                    </div>
                  )}
                  <ApprovalCard
                    title={`${item.employeeName} (${item.nik}) ${
                      item.targetEmployeeName ? `↔ ${item.targetEmployeeName}` : ''
                    }`}
                    meta={`${item.date} • ${item.fromShift} → ${item.toShift}`}
                    status={item.status}
                    reason={item.reason}
                    approveLabel={
                      busyKey === `${item.id}:Disetujui`
                        ? 'Menyimpan...'
                        : peerNeedsApproval
                          ? 'Menunggu Rekan'
                          : 'Setujui'
                    }
                    onApprove={
                      busyKey || peerNeedsApproval
                        ? undefined
                        : () =>
                            void runReview(
                              item.id,
                              `Tukar shift ${item.employeeName}`,
                              reviewShiftSwap,
                              item.id,
                              'Disetujui'
                            )
                    }
                    onReject={
                      busyKey
                        ? undefined
                        : () =>
                            void runReview(
                              item.id,
                              `Tukar shift ${item.employeeName}`,
                              reviewShiftSwap,
                              item.id,
                              'Ditolak'
                            )
                    }
                  />
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Exit Clearance */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <SectionHeader
          icon={<DoorOpen className="w-4 h-4" />}
          title="Exit Clearance"
          count={queue.exit.pending.length}
          hint="Serah terima & checklist"
        />
        {queue.exit.pending.length === 0 ? (
          <p className="text-xs text-slate-500">{emptyHint}</p>
        ) : (
          <div className="space-y-2.5">
            {queue.exit.pending.map((item) => {
              const cleared = item.checklist.filter((c) => c.cleared).length;
              return (
                <ApprovalCard
                  key={item.id}
                  title={`${item.employeeName} (${item.nik})`}
                  meta={`${item.position} • hari kerja terakhir ${item.lastWorkingDate} • checklist ${cleared}/${item.checklist.length}`}
                  status={item.status}
                  reason={item.reason}
                  approveLabel={busyKey === `${item.id}:Disetujui` ? 'Menyimpan...' : 'Setujui'}
                  onApprove={
                    busyKey
                      ? undefined
                      : () => void runReview(item.id, `Exit clearance ${item.employeeName}`, reviewExitClearance, item.id, 'Disetujui')
                  }
                  onReject={
                    busyKey
                      ? undefined
                      : () => void runReview(item.id, `Exit clearance ${item.employeeName}`, reviewExitClearance, item.id, 'Ditolak')
                  }
                />
              );
            })}
          </div>
        )}
      </section>

      {/* Riwayat keputusan tim */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <SectionHeader
          icon={<History className="w-4 h-4" />}
          title="Riwayat Keputusan Tim"
          count={decidedAll.length}
          countLabel="keputusan"
          hint={historyExpanded ? 'Seluruh riwayat' : `${Math.min(decidedAll.length, HISTORY_PREVIEW_COUNT)} terbaru`}
        />
        {decidedAll.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada pengajuan bawahan yang diputuskan.</p>
        ) : (
          <>
            <ul
              className={
                historyExpanded
                  ? 'space-y-2 max-h-[520px] overflow-y-auto pr-1'
                  : 'space-y-2'
              }
            >
              {visibleDecided.map((entry) => {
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
                          <div className="text-[11px] leading-relaxed text-slate-500">{meta}</div>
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
            {decidedAll.length > HISTORY_PREVIEW_COUNT && (
              <button
                type="button"
                onClick={() => setHistoryExpanded((prev) => !prev)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] font-bold text-[#0B2453] hover:bg-slate-50 cursor-pointer transition-colors"
              >
                {historyExpanded
                  ? 'Ringkas riwayat'
                  : `Tampilkan semua ${decidedAll.length} keputusan`}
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

      {/* Anggota tim */}
      <section className="rounded-3xl bg-white p-5 shadow-sm border border-slate-200/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
            <span className="text-[#0B2453]">
              <Users className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-[#0B2453]">Anggota Tim</h2>
              <p className="text-[11px] text-slate-500">{teamMembers.length} bawahan langsung</p>
            </div>
          </div>
          {canAddTeamMember && (
            <button
              type="button"
              onClick={() => setSubTab('input-karyawan')}
              className="h-9 px-3.5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Tambah Anggota Tim</span>
            </button>
          )}
        </div>
        {teamMembers.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              Belum ada karyawan yang terhubung ke tim Anda. Anda dapat langsung menambahkan anggota tim baru tanpa melalui menu HRD.
            </p>
            {canAddTeamMember && (
              <button
                type="button"
                onClick={() => setSubTab('input-karyawan')}
                className="h-9 px-3.5 rounded-xl bg-[#C69214] hover:bg-[#a87a0c] text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Tambah Anggota</span>
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {teamMembers.map((emp) => (
              <div
                key={emp.uid}
                className="rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3.5 space-y-1"
              >
                <div className="text-sm font-extrabold text-[#0B2453] truncate">{emp.name}</div>
                <div className="text-[11px] text-slate-600 truncate">
                  {emp.nik} &bull; {emp.position}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5" /> {emp.shiftCode}
                  </span>
                  <span className="tabular-nums">Cuti {emp.leaveQuota} hari</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
        </>
      )}
      {photoPreview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200">
            <div className="bg-[#0B2453] p-4 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold truncate pr-2">{photoPreview.title}</h3>
              <button
                type="button"
                onClick={() => setPhotoPreview(null)}
                aria-label="Tutup lampiran"
                className="p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 text-center">
              <R2Image
                src={photoPreview.url}
                alt={photoPreview.title}
                className="max-h-80 w-auto rounded-2xl mx-auto object-contain border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
