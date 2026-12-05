import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  Calculator,
  CalendarDays,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileBadge2,
  FileCheck2,
  FileSpreadsheet,
  MapPin,
  IdCard,
  Paperclip,
  Receipt,
  ShieldAlert,
  Search,
  Trash2,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { ApprovalCard } from '../../shared/ApprovalCard';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { R2Image } from '../../shared/R2Image';
import { AttendanceValidationPanel } from '../../shared/AttendanceValidationPanel';
import { AssistedAttendancePanel } from '../../shared/AssistedAttendancePanel';
import { ScheduleCalendarView } from '../../shared/ScheduleCalendarView';
import { useSlidingIndicator } from '../../shared/useSlidingIndicator';
import { BOOTSTRAP_ADMIN_EMAIL } from '../../utils/mediaCompression';
import { ROLE_LABELS } from '../../types/hris';
import {
  checkLeaveBackupCoverage,
  evaluateEmployeeDeletion,
  formatRupiah,
  shiftTemplateName,
} from '../../utils/hrisLogic';
import { AttendanceLocationSettingsPanel } from './AttendanceLocationSettingsPanel';
import { AdminContractPanel } from './AdminContractPanel';
import { AdminInvoicePanel } from './AdminInvoicePanel';
import { AdminPayrollPanel } from './AdminPayrollPanel';
import { EmployeeDetailPage } from './EmployeeDetailPage';
import { DeleteEmployeeModal } from './DeleteEmployeeModal';
import { ExportAllPanel } from './ExportAllPanel';
import { DivisiShiftPanel } from './DivisiShiftPanel';
import { JadwalShiftPanel } from './JadwalShiftPanel';
import { KertasKerjaPph21Panel } from './KertasKerjaPph21Panel';
import { NewEmployeePage } from './NewEmployeePage';
import { SupervisorPanelView } from '../supervisor/SupervisorPanelView';
import { ShiftSwapPolicyPanel } from './ShiftSwapPolicyPanel';
import { DocumentValidationPanel } from './DocumentValidationPanel';
export type HrdSubTab =
  | 'persetujuan'
  | 'karyawan'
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
    schedules,
    divisions,
    employeeDocuments,
    employeeDocumentMeta,
    wibNow,
    canReview,
    reviewLeave,
    reviewOvertime,
    reviewShiftSwap,
    reviewExitClearance,
    isFirebaseSynced,
    deleteEmployee,
    updateEmployeeProfile,
    shiftTemplateFor,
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
  const [notice, setNotice] = useState<string | null>(null);
  // Panel supervisor yang sedang dipantau Admin HRD (kosong = supervisor pertama)
  const [panelSupervisorUid, setPanelSupervisorUid] = useState<string>('');

  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null);
  const [leaveBackupChoice, setLeaveBackupChoice] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<(typeof employees)[number] | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [exemptBusyUid, setExemptBusyUid] = useState<string | null>(null);

  // Tombol akses cepat karyawan mengisi kolom pencarian tabel data karyawan.
  useEffect(() => {
    if (employeeSearchSeed === appliedSearchSeed.current) return;
    appliedSearchSeed.current = employeeSearchSeed;
    if (employeeSearchSeed) setSearchEmp(employeeSearchSeed);
  }, [employeeSearchSeed]);

  const showToast = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2800);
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
  const pendingDocValidationCount = useMemo(
    () =>
      employees.filter((emp) => {
        if (!emp.active) return false;
        const docs = employeeDocuments[emp.uid] ?? {};
        const meta = employeeDocumentMeta[emp.uid] ?? {};
        const ktpWaiting = Boolean(docs.ktp) && (meta.ktp?.validationStatus ?? 'Menunggu') === 'Menunggu';
        const kkWaiting = Boolean(docs.kk) && (meta.kk?.validationStatus ?? 'Menunggu') === 'Menunggu';
        return ktpWaiting || kkWaiting;
      }).length,
    [employees, employeeDocuments, employeeDocumentMeta]
  );
  const presentToday = attendance.filter((a) => a.date === wibNow.isoDate).length;

  if (!currentUser || currentUser.role !== 'hrd') return null;

  const handleConfirmDeleteEmployee = async () => {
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
      showToast(
        res.authDeleted
          ? `User ${target.name} (${target.nik}) dihapus permanen dari sistem & Supabase Auth.`
          : `Data ${target.name} (${target.nik}) dihapus dari HRIS; akses login diblokir. Hapus akun Auth membutuhkan Edge Function delete-employee.`
      );
    } finally {
      setDeletingEmployee(false);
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
          <div className="text-xs font-semibold text-slate-500">Total Karyawan</div>
          <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
            {employees.length}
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
              id: 'validasi-dokumen',
              label: `Validasi KTP/KK (${pendingDocValidationCount})`,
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

      {notice && (
        <div
          role="status"
          className="no-print rounded-2xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs sm:text-sm font-semibold text-emerald-800 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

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
                              ).then(() =>
                                showToast(`Izin/Cuti ${lv.employeeName} disetujui.`)
                              );
                            }
                          : undefined
                      }
                      onReject={
                        canReview(lv.uid, lv.supervisorUid)
                          ? () => {
                              void reviewLeave(lv.id, 'Ditolak').then(() =>
                                showToast(`Izin/Cuti ${lv.employeeName} ditolak.`)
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

              {overtimes.map((ot) => {
                const sup = ot.supervisorUid
                  ? employees.find((e) => e.uid === ot.supervisorUid)
                  : null;
                const supNeedsApproval = Boolean(
                  ot.status === 'Menunggu' && ot.supervisorUid && ot.supervisorStatus !== 'Disetujui'
                );
                const supApproved = Boolean(
                  ot.status === 'Menunggu' && ot.supervisorUid && ot.supervisorStatus === 'Disetujui'
                );
                return (
                  <div key={ot.id} className="space-y-1.5">
                    {supNeedsApproval && (
                      <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 px-3.5 py-1.5 rounded-xl flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          Tahap 1: Lembur wajib disetujui Atasan (
                          <strong>{sup?.name ?? 'Supervisor'}</strong>) terlebih dahulu sebelum ACC final HRD.
                        </span>
                      </div>
                    )}
                    {supApproved && (
                      <div className="text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 px-3.5 py-1.5 rounded-xl flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          Tahap 1 Selesai: Disetujui Atasan (
                          <strong>{ot.supervisorReviewedBy ?? sup?.name ?? 'Supervisor'}</strong>). Siap ACC final HRD.
                        </span>
                      </div>
                    )}
                    <ApprovalCard
                      title={`Lembur: ${ot.employeeName} (${ot.nik})`}
                      meta={`${ot.date} • ${ot.startTime}-${ot.endTime} • ${ot.hours} jam • ${formatRupiah(ot.estimatedPay)} • ${ot.division}${routingLabel(ot.supervisorUid ?? '')}`}
                      status={ot.status}
                      reason={ot.reason}
                      approveLabel={supNeedsApproval ? 'Menunggu Atasan' : 'Setujui'}
                      onApprove={
                        supNeedsApproval || !canReview(ot.uid, ot.supervisorUid)
                          ? undefined
                          : () => {
                              void reviewOvertime(ot.id, 'Disetujui').then((res) =>
                                showToast(
                                  res.ok
                                    ? `Lembur ${ot.employeeName} disetujui.`
                                    : (res.error ?? 'Lembur gagal disetujui.')
                                )
                              );
                            }
                      }
                      onReject={
                        canReview(ot.uid, ot.supervisorUid)
                          ? () => {
                              void reviewOvertime(ot.id, 'Ditolak').then((res) =>
                                showToast(
                                  res.ok
                                    ? `Lembur ${ot.employeeName} ditolak.`
                                    : (res.error ?? 'Lembur gagal ditolak.')
                                )
                              );
                            }
                          : undefined
                      }
                    />
                  </div>
                );
              })}

              {shiftSwaps.map((sw) => {
                const peerNeedsApproval = Boolean(sw.targetUid && sw.peerStatus === 'Menunggu');
                const peerApproved = sw.targetUid && sw.peerStatus === 'Disetujui';

                return (
                  <div key={sw.id} className="space-y-1.5">
                    {peerNeedsApproval && (
                      <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 px-3.5 py-1.5 rounded-xl flex items-center gap-2">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>
                          Tahap 1: Menunggu konfirmasi rekan (
                          <strong>{sw.targetEmployeeName ?? 'rekan kerja'}</strong>) terlebih dahulu
                          sebelum dapat disetujui HRD.
                        </span>
                      </div>
                    )}
                    {peerApproved && (
                      <div className="text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-300 px-3.5 py-1.5 rounded-xl flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          Tahap 1 Selesai: Rekan (<strong>{sw.targetEmployeeName}</strong>) telah
                          menyetujui pertukaran ini. Siap disetujui HRD.
                        </span>
                      </div>
                    )}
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

              {exitClearances.map((ex) => (
                <ApprovalCard
                  key={ex.id}
                  title={`Exit Clear: ${ex.employeeName} (${ex.nik})`}
                  meta={`Hari terakhir: ${ex.lastWorkingDate} • ${ex.position} • checklist ${ex.checklist.filter((c) => c.cleared).length}/${ex.checklist.length}${routingLabel(ex.supervisorUid ?? '')}`}
                  status={ex.status}
                  reason={ex.reason}
                  approveLabel="Finalisasi Exit Clear"
                  onApprove={
                    canReview(ex.uid, ex.supervisorUid)
                      ? () => {
                          void reviewExitClearance(ex.id, 'Disetujui').then(() =>
                            showToast(`Exit Clearance ${ex.employeeName} disetujui.`)
                          );
                        }
                      : undefined
                  }
                  onReject={
                    ex.status === 'Menunggu' && canReview(ex.uid, ex.supervisorUid)
                      ? () => {
                          void reviewExitClearance(ex.id, 'Ditolak').then(() =>
                            showToast(`Exit Clearance ${ex.employeeName} ditolak.`)
                          );
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </section>
        </div>
      )}

      {/* SUBTAB 2: DATA KARYAWAN */}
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

            <button
              type="button"
              onClick={() => setSubTab('input-karyawan')}
              className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Input Karyawan Baru</span>
            </button>
          </div>


          {filteredEmployees.length === 0 && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1">
              <p className="text-xs font-bold text-slate-600">Tidak ada karyawan yang cocok.</p>
              <p className="text-[11px] text-slate-500">
                Ubah kata kunci pencarian atau pilih divisi lain.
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
                {filteredEmployees.map((emp) => (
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
                          emp.contractSigned ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {emp.contractSigned ? 'TTD Digital' : 'Belum TTD'}
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right whitespace-nowrap">
                      {(() => {
                        const del = evaluateEmployeeDeletion({
                          actorUid: currentUser.uid,
                          actorRole: currentUser.role,
                          target: emp,
                          bootstrapAdminEmail: BOOTSTRAP_ADMIN_EMAIL,
                        });
                        return (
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
                        );
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SUBTAB 3: VALIDASI ABSENSI & FOTO/GPS */}
      {subTab === 'absensi' && <AttendanceValidationPanel onShowToast={showToast} />}

      {/* SUBTAB 4: JADWAL & SHIFT PER DIVISI */}
      {subTab === 'jadwal' && (<JadwalShiftPanel onShowToast={showToast} onOpenDivisiTab={() => setSubTab('divisi')} />)}

      {/* SUBTAB 5: SLIP GAJI PER KARYAWAN */}
      {subTab === 'payroll' && <AdminPayrollPanel onShowToast={showToast} />}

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

      {/* SUBTAB: VALIDASI DOKUMEN KTP & KK */}
      {subTab === 'validasi-dokumen' && (
        <DocumentValidationPanel
          onOpenDetail={(uid) => onOpenDetail?.(uid)}
          onShowToast={showToast}
        />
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
        onConfirm={() => void handleConfirmDeleteEmployee()}
      />
    </div>
  );
}
