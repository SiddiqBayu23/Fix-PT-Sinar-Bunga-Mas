import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  IdCard,
  ImagePlus,
  KeyRound,
  Loader2,
  Save,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Users,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { contractScanStatusLabel, contractScanStatusOf } from '../../utils/contractText';
import { ImageZoomModal } from '../../shared/ImageZoomModal';
import { isSafeMediaUrl, R2Image } from '../../shared/R2Image';
import {
  buildR2ObjectKey,
  deleteFromR2,
  fetchR2ObjectBlobUrl,
  isR2ObjectKey,
  isR2StorageConfigured,
  uploadToR2,
} from '../../utils/r2Storage';
import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_DOC_KINDS,
  EMPLOYEE_DOCUMENT_LABELS,
  EMPLOYEE_DOCUMENT_SHORT_LABELS,
  MAX_ATTACHMENT_LABEL,
  attachmentContentType,
  attachmentDisplayName,
  formatFileSize,
  isAttachmentDocumentKind,
  sanitizeAttachmentFileName,
  validateAttachmentFile,
  type AttachmentDocumentKind,
} from '../../utils/documentUpload';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_LABEL,
  MEDIA_RAW_MAX_BYTES,
  compressImageForFirestore,
} from '../../utils/mediaCompression';
import { DeleteEmployeeModal } from './DeleteEmployeeModal';

import {
  EDUCATION_LEVELS,
  GENDERS,
  MARITAL_STATUSES,
  PTKP_LABELS,
  PTKP_STATUSES,
  ROLE_LABELS,
  type Division,
  type EducationLevel,
  type Employee,
  type EmployeeDocumentKind,
  type EmployeeGender,
  type HrdEditableEmployeeFields,
  type MaritalStatus,
  type PtkpScheme,
  type PtkpStatus,
  type ShiftCode,
  type TaxEmploymentStatus,
  type UserRole,
} from '../../types/hris';
import { buildPtkpStatus, derivePtkpStatus } from '../../utils/pph21';
import {
  calculateAge,
  evaluateEmployeeDeletion,
  formatRupiah,
  formatThousands,
  isSixteenDigits,
  isValidNpwpDigits,
  resolveDivisionShiftRule,
  sanitizeSixteenDigits,
  sanitizeNpwpDigits,
  shiftTemplateName,
} from '../../utils/hrisLogic';

/** Batas berkas mentah yang masih boleh dipilih sebelum dikompresi otomatis ke 250 KB. */
const MAX_UPLOAD_BYTES = MEDIA_RAW_MAX_BYTES;
const DOC_IMAGE_MAX_SIDE = 1200;

const BANK_SUGGESTIONS = ['BCA', 'BRI', 'BNI', 'Mandiri', 'BSI', 'CIMB Niaga', 'Permata', 'BTN'];

interface DetailForm {
  position: string;
  ktpNumber: string;
  kkNumber: string;
  fullNameKtp: string;
  birthPlace: string;
  birthDate: string;
  ktpAddress: string;
  gender: string;
  motherName: string;
  workRegion: string;
  projectName: string;
  maritalStatus: string;
  childrenCount: string;
  dependentsOthers: string;
  ptkpScheme: string;
  taxEmploymentStatus: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  lastEducation: string;
  ptkpStatus: string;
  npwpNumber: string;
  phone: string;
  address: string;
  baseSalary: string;
}

/** Penanda operasi kepegawaian yang tersimpan langsung (menonaktifkan kontrolnya saat berjalan). */
type ApplyTag = 'division' | 'role' | 'supervisor' | 'shift' | 'quota' | 'active' | null;

function initialForm(employee: Employee): DetailForm {
  return {
    position: employee.position,
    ktpNumber: employee.ktpNumber ?? '',
    kkNumber: employee.kkNumber ?? '',
    fullNameKtp: employee.fullNameKtp ?? '',
    birthPlace: employee.birthPlace ?? '',
    birthDate: employee.birthDate ?? '',
    ktpAddress: employee.ktpAddress ?? '',
    gender: employee.gender ?? '',
    motherName: employee.motherName ?? '',
    workRegion: employee.workRegion ?? '',
    projectName: employee.projectName ?? '',
    maritalStatus: employee.maritalStatus ?? '',
    childrenCount:
      employee.childrenCount === null || employee.childrenCount === undefined
        ? ''
        : String(employee.childrenCount),
    dependentsOthers: String(employee.dependentsOthers ?? 0),
    ptkpScheme: employee.ptkpScheme ?? 'otomatis',
    taxEmploymentStatus: employee.taxEmploymentStatus ?? 'tetap',
    bankName: employee.bankName ?? '',
    bankAccountNumber: employee.bankAccountNumber ?? '',
    bankAccountName: employee.bankAccountName ?? '',
    emergencyContactName: employee.emergencyContactName ?? '',
    emergencyContactPhone: employee.emergencyContactPhone ?? '',
    lastEducation: employee.lastEducation ?? '',
    ptkpStatus: employee.ptkpStatus ?? '',
    npwpNumber: employee.npwpNumber ?? '',
    phone: employee.phone,
    address: employee.address,
    baseSalary: String(employee.baseSalary ?? 0),
  };
}

/** Pesan galat siap tampil: galat Firestore (JSON) diganti kalimat yang bisa dibaca HRD. */
function friendlyError(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : String(err);
  if (message.toLowerCase().includes('permission')) {
    return 'Ditolak server: hanya Admin HRD yang boleh mengubah data karyawan.';
  }
  return message.startsWith('{') || !message ? fallback : message;
}

/** Membaca berkas gambar menjadi data URL; menolak non-gambar dan berkas terlalu besar. */
function readImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Berkas harus berupa gambar (JPG atau PNG).'));
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return Promise.reject(new Error('Ukuran berkas gambar maksimal 10 MB.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gambar tidak dapat dibaca.'));
    reader.readAsDataURL(file);
  });
}

const inputClass =
  'w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed';
const selectClass = `${inputClass} font-semibold`;

function Field({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-slate-600 mb-1">
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </div>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{title}</h4>
        {hint && <span className="text-[10px] font-bold text-slate-400">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

interface EmployeeDetailPageProps {
  employee: Employee;
  onBack: () => void;
  onShowToast: (message: string) => void;
}

/**
 * Halaman Detail Karyawan (bukan modal): satu tempat untuk data pribadi (KTP/KK,
 * kelahiran, keluarga, rekening, kontak darurat, pendidikan), data kepegawaian
 * (divisi, peran, atasan langsung, shift, kuota izin), status akun, dan unggah
 * dokumen gambar (foto profil, scan KTP, scan KK).
 */
export function EmployeeDetailPage({ employee, onBack, onShowToast }: EmployeeDetailPageProps) {
  const {
    currentUser,
    employees,
    divisions,
    divisionShiftRules,
    employeeDocuments,
    employeeDocumentMeta,
    employeeContracts,
    updateEmployeeProfile,
    saveEmployeeDocument,
    validateEmployeeDocument,
    deleteEmployeeDocument,
    updateLeaveQuota,
    toggleEmployeeActive,
    deleteEmployee,
    resetUserPassword,
    wibNow,
  } = useHris();

  const [form, setForm] = useState<DetailForm>(() => initialForm(employee));

  useEffect(() => {
    setForm(initialForm(employee));
  }, [employee]);
  const [saving, setSaving] = useState(false);
  const [busyImage, setBusyImage] = useState<'photo' | EmployeeDocumentKind | null>(null);
  const [applying, setApplying] = useState<ApplyTag>(null);
  const [resetting, setResetting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [validatingDoc, setValidatingDoc] = useState<EmployeeDocumentKind | null>(null);
  const [docNotes, setDocNotes] = useState<Record<EmployeeDocumentKind, string>>({
    ktp: '',
    kk: '',
    ijazah: '',
    sertifikat: '',
    lainnya: '',
  });
  /** Gambar dokumen yang sedang dibuka di viewer zoom layar penuh. */
  const [zoomPreview, setZoomPreview] = useState<{ title: string; url: string } | null>(null);
  const [resetResult, setResetResult] = useState<{
    email: string;
    emailSent: boolean;
    emailError?: string;
    recoveryLink?: string;
  } | null>(null);
  const [copiedResetLink, setCopiedResetLink] = useState(false);

  useEffect(() => {
    const meta = employeeDocumentMeta[employee.uid] ?? {};
    setDocNotes({
      ktp: meta.ktp?.validationNotes ?? '',
      kk: meta.kk?.validationNotes ?? '',
      ijazah: meta.ijazah?.validationNotes ?? '',
      sertifikat: meta.sertifikat?.validationNotes ?? '',
      lainnya: meta.lainnya?.validationNotes ?? '',
    });
  }, [employee.uid, employeeDocumentMeta]);

  const setValue = (key: keyof DetailForm, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const documents = employeeDocuments[employee.uid] ?? {};
  /** Unggah dokumen pendukung (PDF/Word/Excel) sedang berjalan untuk jenis ini. */
  const [attachmentBusy, setAttachmentBusy] = useState<AttachmentDocumentKind | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const attachmentInputRefs: Record<AttachmentDocumentKind, React.RefObject<HTMLInputElement | null>> = {
    ijazah: useRef<HTMLInputElement>(null),
    sertifikat: useRef<HTMLInputElement>(null),
    lainnya: useRef<HTMLInputElement>(null),
  };
  const age = calculateAge(form.birthDate, wibNow.isoDate);
  // Total tanggungan yang dihitung pajak (anak + tanggungan lain, dibatasi 3).
  const dependentTotal = Math.min(
    3,
    Math.max(
      0,
      Math.trunc(Number(form.childrenCount || 0)) + Math.trunc(Number(form.dependentsOthers || 0))
    )
  );
  const derivedPtkpStatus: PtkpStatus =
    form.ptkpScheme === 'MT'
      ? 'TK/0'
      : form.ptkpScheme === 'K' || form.ptkpScheme === 'TK'
        ? buildPtkpStatus(form.ptkpScheme, dependentTotal)
        : derivePtkpStatus(form.maritalStatus as MaritalStatus | '', dependentTotal);
  const allowedShiftCodes = resolveDivisionShiftRule(
    employee.division,
    divisionShiftRules
  ).allowedShiftCodes;
  const isHrdActor = currentUser?.role === 'hrd';
  const supervisorCandidates = employees.filter(
    (emp) => emp.role === 'supervisor' && emp.division === employee.division && emp.uid !== employee.uid
  );
  const isSelf = currentUser?.uid === employee.uid;
  const deleteDecision = evaluateEmployeeDeletion({
    actorUid: currentUser?.uid ?? '',
    actorRole: currentUser?.role,
    target: employee,
    bootstrapAdminEmail: BOOTSTRAP_ADMIN_EMAIL,
  });

  /** Perubahan kepegawaian tersimpan langsung; kontrol dinonaktifkan selama operasi berjalan. */
  const applyNow = async (tag: ApplyTag, task: () => Promise<void>) => {
    if (applying) return;
    setApplying(tag);
    try {
      await task();
    } catch {
      onShowToast('Gagal menyimpan perubahan. Periksa koneksi lalu coba lagi.');
    } finally {
      setApplying(null);
    }
  };
  const handleDivisionChange = (nextDivision: Division) => {
    if (nextDivision === employee.division) return;
    if (employee.role === 'hrd' && nextDivision !== 'HRD') {
      onShowToast(
        'Peran Admin HRD hanya berlaku di divisi HRD. Ubah perannya ke Karyawan/Supervisor lebih dulu.'
      );
      return;
    }
    void applyNow('division', async () => {
      const { syncedSchedules } = await updateEmployeeProfile(employee.uid, {
        division: nextDivision,
      });
      onShowToast(
        `Divisi ${employee.name} diubah ke ${nextDivision}.${
          employee.supervisorUid
            ? ' Atasan langsung dikosongkan karena atasan wajib satu divisi.'
            : ''
        }${syncedSchedules > 0 ? ` ${syncedSchedules} jadwal harian ikut disesuaikan.` : ''}`
      );
    });
  };

  const handleRoleChange = (nextRole: UserRole) => {
    if (nextRole === employee.role) return;
    if (nextRole === 'hrd' && employee.division !== 'HRD') {
      onShowToast('Peran Admin HRD hanya berlaku untuk divisi HRD.');
      return;
    }
    void applyNow('role', async () => {
      await updateEmployeeProfile(employee.uid, {
        role: nextRole,
        ...(nextRole === 'employee' ? {} : { supervisorUid: '' }),
      });
      onShowToast(
        nextRole === 'supervisor'
          ? `Peran ${employee.name} diubah ke Supervisor. Bawahannya kini bisa dirutekan ke dirinya.`
          : `Peran ${employee.name} diubah ke ${ROLE_LABELS[nextRole]}.`
      );
    });
  };

  const handleSupervisorChange = (nextSupervisorUid: string) => {
    if (nextSupervisorUid === employee.supervisorUid) return;
    void applyNow('supervisor', async () => {
      await updateEmployeeProfile(employee.uid, { supervisorUid: nextSupervisorUid });
      onShowToast(
        nextSupervisorUid
          ? `Atasan langsung ${employee.name} diperbarui.`
          : `Pengajuan ${employee.name} dialihkan langsung ke HRD.`
      );
    });
  };

  const handleShiftChange = (nextShift: ShiftCode) => {
    if (nextShift === employee.shiftCode) return;
    void applyNow('shift', async () => {
      const { syncedSchedules } = await updateEmployeeProfile(employee.uid, {
        shiftCode: nextShift,
      });
      onShowToast(
        `Shift ${employee.name} diubah ke ${shiftTemplateName(nextShift)}.${
          syncedSchedules > 0
            ? ` ${syncedSchedules} jadwal harian yang masih memakai shift lama ikut disesuaikan.`
            : ''
        }`
      );
    });
  };

  const handleQuotaCommit = (raw: string) => {
    const value = Number(raw);
    if (Number.isNaN(value) || value < 0 || value === (employee.leaveQuota ?? 12)) return;
    void applyNow('quota', async () => {
      await updateLeaveQuota(employee.uid, value);
      onShowToast(`Kuota izin ${employee.name} diatur menjadi ${value} hari.`);
    });
  };

  const handleToggleActive = () => {
    if (isSelf) {
      onShowToast('Akun Anda sendiri tidak bisa dinonaktifkan.');
      return;
    }
    if (
      !window.confirm(
        employee.active
          ? `Nonaktifkan ${employee.name}? Login & presensi langsung diblokir.`
          : `Aktifkan kembali ${employee.name}?`
      )
    ) {
      return;
    }
    const nextState = !employee.active;
    void applyNow('active', async () => {
      const res = await toggleEmployeeActive(employee.uid, nextState);
      if (!res.ok) {
        onShowToast(res.error);
        return;
      }
      onShowToast(
        nextState
          ? `Akun ${employee.name} diaktifkan kembali.`
          : res.authLocked
            ? `Akun ${employee.name} dinonaktifkan: tidak bisa login lagi.`
            : `Akun ${employee.name} dinonaktifkan di database kepegawaian. Kunci login di Supabase Auth baru berlaku setelah Edge Function set-employee-active di-deploy.`
      );
    });
  };

  /** Admin HRD mengirim email reset dan menghasilkan tautan reset 1x pakai untuk karyawan. */
  const handleResetPassword = async () => {
    if (resetting) return;
    const confirmed = window.confirm(
      `Kirim email & buat tautan reset kata sandi untuk ${employee.email}?`
    );
    if (!confirmed) return;
    setResetting(true);
    setResetResult(null);
    setCopiedResetLink(false);
    try {
      const res = await resetUserPassword(employee.uid);
      if (!res.ok) {
        onShowToast(res.error);
        return;
      }
      setResetResult({
        email: employee.email,
        emailSent: res.emailSent,
        emailError: res.emailError,
        recoveryLink: res.recoveryLink,
      });
      onShowToast(
        res.emailSent
          ? `Tautan reset kata sandi dikirim ke ${employee.email}.`
          : `Tautan reset 1x pakai dibuat untuk ${employee.email} (pengiriman email dibatasi).`
      );
    } finally {
      setResetting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleting) return;
    // Penghapusan permanen hanya untuk user non-aktif; karyawan aktif harus
    // dinonaktifkan dulu (mis. status berubah saat halaman ini terbuka).
    if (employee.active) {
      setDeleteError('Nonaktifkan karyawan ini dulu, lalu hapus dari tab User Nonaktif.');
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteEmployee(employee.uid);
      if (!res.ok) {
        setDeleteError(res.error);
        return;
      }
      setConfirmDeleteOpen(false);
      onBack();
      onShowToast(
        res.authDeleted
          ? `User ${employee.name} (${employee.nik}) dihapus permanen dari sistem & Supabase Auth.`
          : `Data ${employee.name} (${employee.nik}) dihapus dari HRIS; akses login diblokir. Hapus akun Auth membutuhkan Edge Function delete-employee.`
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleUpload = async (target: 'photo' | EmployeeDocumentKind, file: File | undefined) => {
    if (!file || busyImage) return;
    if (isAttachmentDocumentKind(target)) {
      onShowToast('PDF/Word/Excel diunggah lewat kartu "Dokumen Pendukung (PDF / Word / Excel)".');
      return;
    }
    setBusyImage(target);
    try {
      const raw = await readImageFile(file);
      if (target === 'photo') {
        const dataUrl = await compressImageForFirestore(raw, {
          maxBytes: MEDIA_MAX_BYTES,
          maxSide: 640,
        });
        await updateEmployeeProfile(employee.uid, { photoUrl: dataUrl });
        onShowToast('Foto profil diperbarui.');
      } else {
        const dataUrl = await compressImageForFirestore(raw, {
          maxBytes: MEDIA_MAX_BYTES,
          maxSide: DOC_IMAGE_MAX_SIDE,
        });
        await saveEmployeeDocument(employee.uid, target, dataUrl);
        onShowToast(target === 'ktp' ? 'Foto KTP tersimpan.' : 'Foto KK tersimpan.');
      }
    } catch (err) {
      onShowToast(friendlyError(err, 'Gagal mengunggah gambar. Periksa koneksi lalu coba lagi.'));
    } finally {
      setBusyImage(null);
    }
  };

  const handleDeleteDocument = async (target: 'photo' | EmployeeDocumentKind) => {
    if (busyImage) return;
    setBusyImage(target);
    try {
      const labelDokumen =
        target === 'photo' ? 'foto profil' : target === 'ktp' ? 'scan KTP' : 'scan KK';
      if (
        !window.confirm(
          `Hapus ${labelDokumen} ${employee.name}? Dokumen yang dihapus tidak bisa dikembalikan; KTP/KK harus diunggah & divalidasi ulang sebelum presensi bisa dipakai.`
        )
      ) {
        setBusyImage(null);
        return;
      }
      if (target === 'photo') {
        await updateEmployeeProfile(employee.uid, { photoUrl: '' });
        onShowToast('Foto profil dihapus.');
      } else {
        await deleteEmployeeDocument(employee.uid, target);
        onShowToast(target === 'ktp' ? 'Foto KTP dihapus.' : 'Foto KK dihapus.');
      }
    } catch (err) {
      onShowToast(friendlyError(err, 'Gagal menghapus gambar. Periksa koneksi lalu coba lagi.'));
    } finally {
      setBusyImage(null);
    }
  };

  /** Unggah dokumen pendukung (PDF/Word/Excel/gambar) ke Cloudflare R2. */
  const handleAttachmentUpload = async (kind: AttachmentDocumentKind, file: File | undefined) => {
    if (!file || attachmentBusy) return;
    setAttachmentError(null);
    const check = validateAttachmentFile(file);
    if (!check.ok) {
      setAttachmentError(check.error ?? 'Berkas tidak valid.');
      return;
    }
    if (!isR2StorageConfigured()) {
      setAttachmentError(
        'Unggah PDF/Word/Excel memerlukan Cloudflare R2 aktif (VITE_R2_GATEWAY_URL). Foto KTP/KK tetap bisa disimpan lokal.'
      );
      return;
    }
    setAttachmentBusy(kind);
    try {
      const key = buildR2ObjectKey(
        'documents',
        employee.uid,
        `${kind}_${Date.now()}_${sanitizeAttachmentFileName(file.name)}`
      );
      const blob = new Blob([await file.arrayBuffer()], { type: attachmentContentType(file) });
      const storedKey = await uploadToR2(blob, key);
      const previous = documents[kind];
      await saveEmployeeDocument(employee.uid, kind, storedKey);
      if (isR2ObjectKey(previous) && previous !== storedKey) {
        void deleteFromR2(previous as string);
      }
      onShowToast(
        `${EMPLOYEE_DOCUMENT_SHORT_LABELS[kind]} tersimpan (${formatFileSize(file.size)}).`
      );
    } catch (err) {
      setAttachmentError(
        friendlyError(err, 'Gagal mengunggah dokumen. Periksa koneksi lalu coba lagi.')
      );
    } finally {
      setAttachmentBusy(null);
    }
  };

  /** Buka/unduh dokumen pendukung dari R2 lewat blob URL (aman, tidak membocorkan kunci). */
  const handleAttachmentOpen = async (kind: AttachmentDocumentKind) => {
    const key = documents[kind];
    if (!key) return;
    try {
      if (isR2ObjectKey(key)) {
        const url = await fetchR2ObjectBlobUrl(key);
        const link = document.createElement('a');
        link.href = url;
        link.download = attachmentDisplayName(key);
        link.target = '_blank';
        link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else if (isSafeMediaUrl(key)) {
        // Nilai lama berupa data URL gambar / https yang aman — buka langsung.
        window.open(key, '_blank', 'noopener');
      } else {
        setAttachmentError('Format tautan lampiran tidak diizinkan.');
      }
    } catch (err) {
      setAttachmentError(friendlyError(err, 'Dokumen tidak bisa dibuka. Coba lagi.'));
    }
  };

  const handleAttachmentDelete = async (kind: AttachmentDocumentKind) => {
    if (attachmentBusy) return;
    const label = EMPLOYEE_DOCUMENT_SHORT_LABELS[kind].toLowerCase();
    if (!window.confirm(`Hapus ${label} milik ${employee.name}? Tindakan ini tidak bisa dibatalkan.`)) {
      return;
    }
    setAttachmentBusy(kind);
    setAttachmentError(null);
    const key = documents[kind];
    try {
      await deleteEmployeeDocument(employee.uid, kind);
      if (isR2ObjectKey(key)) void deleteFromR2(key as string);
      onShowToast(`${EMPLOYEE_DOCUMENT_SHORT_LABELS[kind]} dihapus.`);
    } catch (err) {
      setAttachmentError(friendlyError(err, 'Gagal menghapus dokumen. Coba lagi.'));
    } finally {
      setAttachmentBusy(null);
    }
  };

  /** Simpan formulir: jabatan + data pribadi. Data kepegawaian lain tersimpan otomatis. */
  const handleSave = async () => {
    if (saving) return;
    const position = form.position.trim();
    if (position.length < 2) {
      onShowToast('Jabatan minimal 2 karakter.');
      return;
    }
    const ktpNumber = sanitizeSixteenDigits(form.ktpNumber);
    const kkNumber = sanitizeSixteenDigits(form.kkNumber);
    if (form.ktpNumber.replace(/[^0-9]/g, '').length > 0 && !isSixteenDigits(ktpNumber)) {
      onShowToast('NIK KTP harus tepat 16 digit angka.');
      return;
    }
    if (form.kkNumber.replace(/[^0-9]/g, '').length > 0 && !isSixteenDigits(kkNumber)) {
      onShowToast('Nomor Kartu Keluarga harus tepat 16 digit angka.');
      return;
    }
    const npwpNumber = sanitizeNpwpDigits(form.npwpNumber);
    if (form.npwpNumber.replace(/[^0-9]/g, '').length > 0 && !isValidNpwpDigits(npwpNumber)) {
      onShowToast('NPWP harus 15 atau 16 digit angka.');
      return;
    }
    if (form.birthDate && form.birthDate > wibNow.isoDate) {
      onShowToast('Tanggal lahir tidak boleh di masa depan.');
      return;
    }
    const childrenCount = form.childrenCount.trim() === '' ? null : Math.trunc(Number(form.childrenCount));
    if (childrenCount !== null && (!Number.isFinite(childrenCount) || childrenCount < 0 || childrenCount > 20)) {
      onShowToast('Jumlah anak harus 0 sampai 20 (kosongkan bila belum diisi).');
      return;
    }
    const dependentsOthers = Math.trunc(Number(form.dependentsOthers || '0'));
    if (!Number.isFinite(dependentsOthers) || dependentsOthers < 0 || dependentsOthers > 20) {
      onShowToast('Jumlah tanggungan lain harus 0 sampai 20.');
      return;
    }
    const bankAccountNumber = form.bankAccountNumber.replace(/[^0-9]/g, '').slice(0, 30);

    const next: Partial<HrdEditableEmployeeFields> = {};
    const text = (value: string) => value.trim();
    if (position !== employee.position) next.position = position;
    if (ktpNumber !== (employee.ktpNumber ?? '')) next.ktpNumber = ktpNumber;
    if (kkNumber !== (employee.kkNumber ?? '')) next.kkNumber = kkNumber;
    if (text(form.fullNameKtp) !== (employee.fullNameKtp ?? '')) next.fullNameKtp = text(form.fullNameKtp);
    if (text(form.birthPlace) !== (employee.birthPlace ?? '')) next.birthPlace = text(form.birthPlace);
    if (form.birthDate !== (employee.birthDate ?? '')) next.birthDate = form.birthDate;
    if (text(form.ktpAddress) !== (employee.ktpAddress ?? '')) next.ktpAddress = text(form.ktpAddress);
    if (form.gender !== (employee.gender ?? '')) next.gender = form.gender as EmployeeGender | '';
    if (text(form.motherName) !== (employee.motherName ?? '')) next.motherName = text(form.motherName);
    if (text(form.workRegion) !== (employee.workRegion ?? '')) next.workRegion = text(form.workRegion);
    if (text(form.projectName) !== (employee.projectName ?? '')) next.projectName = text(form.projectName);
    if (form.maritalStatus !== (employee.maritalStatus ?? '')) {
      next.maritalStatus = form.maritalStatus as MaritalStatus | '';
    }
    if (childrenCount !== (employee.childrenCount ?? null)) next.childrenCount = childrenCount;
    if (dependentsOthers !== (employee.dependentsOthers ?? 0)) next.dependentsOthers = dependentsOthers;
    if (form.ptkpScheme !== (employee.ptkpScheme ?? 'otomatis')) {
      next.ptkpScheme = form.ptkpScheme as PtkpScheme;
    }
    if (form.taxEmploymentStatus !== (employee.taxEmploymentStatus ?? 'tetap')) {
      next.taxEmploymentStatus = form.taxEmploymentStatus as TaxEmploymentStatus;
    }
    // Menyimpan perubahan data keluarga sekaligus menandai sudah diverifikasi HRD, sehingga
    // panel Kertas Kerja PPh 21 berhenti menandai "jumlah tanggungan belum diverifikasi".
    if (
      next.childrenCount !== undefined ||
      next.dependentsOthers !== undefined ||
      next.maritalStatus !== undefined ||
      next.ptkpScheme !== undefined
    ) {
      next.familyVerifiedAt = `${wibNow.isoDate} ${wibNow.timeFull} WIB`;
    }
    if (text(form.bankName) !== (employee.bankName ?? '')) next.bankName = text(form.bankName);
    if (bankAccountNumber !== (employee.bankAccountNumber ?? '')) {
      next.bankAccountNumber = bankAccountNumber;
    }
    if (text(form.bankAccountName) !== (employee.bankAccountName ?? '')) {
      next.bankAccountName = text(form.bankAccountName);
    }
    if (text(form.emergencyContactName) !== (employee.emergencyContactName ?? '')) {
      next.emergencyContactName = text(form.emergencyContactName);
    }
    if (text(form.emergencyContactPhone) !== (employee.emergencyContactPhone ?? '')) {
      next.emergencyContactPhone = text(form.emergencyContactPhone);
    }
    if (form.lastEducation !== (employee.lastEducation ?? '')) {
      next.lastEducation = form.lastEducation as EducationLevel | '';
    }
    if (form.ptkpStatus !== (employee.ptkpStatus ?? '')) {
      next.ptkpStatus = form.ptkpStatus as PtkpStatus | '';
    }
    if (npwpNumber !== (employee.npwpNumber ?? '')) next.npwpNumber = npwpNumber;
    if (text(form.phone) !== employee.phone) next.phone = text(form.phone);
    if (text(form.address) !== employee.address) next.address = text(form.address);
    const parseMoney = (raw: string, max: number) => {
      const digits = raw.replace(/[^0-9]/g, '');
      if (!digits) return 0;
      const n = Math.round(Number(digits));
      return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
    };
    const nextBase = parseMoney(form.baseSalary, 500_000_000);
    if (nextBase !== employee.baseSalary) next.baseSalary = nextBase;
    if (Object.keys(next).length === 0) {
      onShowToast('Tidak ada perubahan data untuk disimpan.');
      return;
    }

    setSaving(true);
    try {
      await updateEmployeeProfile(employee.uid, next);
      onShowToast(`Data ${employee.name} diperbarui.`);
    } catch (err) {
      onShowToast(friendlyError(err, 'Gagal menyimpan data. Periksa koneksi lalu coba lagi.'));
    } finally {
      setSaving(false);
    }
  };
  const renderUploadRow = (
    target: 'photo' | EmployeeDocumentKind,
    title: string,
    description: string,
    current: string | undefined
  ) => {
    const busy = busyImage === target;
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#0B2453]">{title}</p>
            <p className="text-[11px] text-slate-500">{description}</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <label
              className={`h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-100 ${
                busy ? 'opacity-60 cursor-not-allowed' : ''
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{busy ? 'Memproses...' : current ? 'Ganti' : 'Unggah'}</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={busy}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleUpload(target, file);
                }}
              />
            </label>
            {current && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteDocument(target)}
                className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-[11px] font-bold text-rose-700 inline-flex items-center gap-1.5 hover:bg-rose-100 disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus</span>
              </button>
            )}
          </div>
        </div>
        {current ? (
          <button
            type="button"
            onClick={() => setZoomPreview({ title: `${title} — ${employee.name}`, url: current })}
            title={`Perbesar ${title}`}
            aria-label={`Perbesar ${title}`}
            className="group/img relative block w-full cursor-zoom-in rounded-lg"
          >
            <R2Image
              src={current}
              alt={title}
              className="w-full h-40 object-contain rounded-lg bg-white border border-slate-200 group-hover/img:border-[#0B2453]"
            />
            <span className="pointer-events-none absolute bottom-2 right-2 h-7 px-2.5 rounded-lg bg-[#0B2453]/85 group-hover/img:bg-[#0B2453] text-white text-[11px] font-bold inline-flex items-center gap-1">
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Perbesar</span>
            </span>
          </button>
        ) : (
          <div className="w-full h-24 rounded-lg border border-dashed border-slate-300 bg-white text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
            <ImagePlus className="w-4 h-4" />
            <span>Belum ada gambar</span>
          </div>
        )}
        {(target === 'ktp' || target === 'kk') && current && (() => {
          const meta = employeeDocumentMeta[employee.uid]?.[target];
          const status = meta?.validationStatus ?? 'Menunggu';
          const isBusy = validatingDoc === target;
          return (
            <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600">Status Validasi</span>
                <span
                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                    status === 'Valid'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : status === 'Ditolak'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                  }`}
                >
                  {status === 'Valid' ? 'Valid' : status === 'Ditolak' ? 'Ditolak' : 'Menunggu Validasi'}
                </span>
              </div>
              {status === 'Valid' ? (
                <div className="inline-flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    Divalidasi{meta?.validatedBy ? ` oleh ${meta.validatedBy}` : ''}
                    {meta?.validatedAt ? ` • ${meta.validatedAt}` : ''}
                  </span>
                </div>
              ) : status === 'Ditolak' ? (
                <div className="space-y-1 text-[11px] font-bold text-rose-700">
                  <div className="inline-flex flex-wrap items-center gap-1.5">
                    <XCircle className="w-3.5 h-3.5" />
                    <span>
                      Ditolak{meta?.validatedBy ? ` oleh ${meta.validatedBy}` : ''}
                      {meta?.validatedAt ? ` • ${meta.validatedAt}` : ''}
                    </span>
                  </div>
                  {meta?.validationNotes ? (
                    <p className="font-semibold text-rose-600">{meta.validationNotes}</p>
                  ) : null}
                  <p className="font-semibold text-rose-600/80">
                    Menunggu karyawan mengunggah ulang dokumen.
                  </p>
                </div>
              ) : (
                <>
              <input
                type="text"
                maxLength={300}
                value={docNotes[target]}
                onChange={(e) => setDocNotes((prev) => ({ ...prev, [target]: e.target.value }))}
                placeholder="Catatan jika foto tidak benar / ditolak (mis. foto buram)"
                className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-[11px] focus:border-[#0B2453] focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    setValidatingDoc(target);
                    try {
                      await validateEmployeeDocument(employee.uid, target, 'Valid', '');
                      onShowToast(`${title} divalidasi (Benar).`);
                    } catch (err) {
                      onShowToast(friendlyError(err, 'Gagal memvalidasi dokumen.'));
                    } finally {
                      setValidatingDoc(null);
                    }
                  }}
                  className="h-7 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Valid</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    const note = docNotes[target].trim();
                    if (!note) {
                      onShowToast('Isi catatan alasan penolakan terlebih dahulu (mis. foto buram/terpotong).');
                      return;
                    }
                    setValidatingDoc(target);
                    try {
                      await validateEmployeeDocument(employee.uid, target, 'Ditolak', note);
                      onShowToast(`${title} ditolak dengan catatan.`);
                    } catch (err) {
                      onShowToast(friendlyError(err, 'Gagal menolak dokumen.'));
                    } finally {
                      setValidatingDoc(null);
                    }
                  }}
                  className="h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Tolak + Catatan</span>
                </button>
              </div>
                </>
              )}
            </div>
          );
        })()}
      </div>
    );
  };

  const chip =
    'text-[10px] font-extrabold px-2 py-0.5 rounded-full border';

  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-[#0B2453] text-white p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Kembali ke Data Karyawan"
              className="h-9 w-9 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 inline-flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <EmployeeAvatar
              name={employee.name}
              photoUrl={employee.photoUrl}
              className="w-14 h-14 shrink-0"
              textClassName="text-base"
            />
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-[#C69214]">
                Detail Karyawan
              </p>
              <h2 className="text-lg font-extrabold truncate">{employee.name}</h2>
              <p className="text-[11px] text-white/70 truncate">
                {employee.nik} &bull; {employee.position} &bull; {employee.email}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className={`${chip} bg-white/10 border-white/20 text-white`}>
                  {ROLE_LABELS[employee.role]}
                </span>
                <span
                  className={`${chip} ${
                    employee.active
                      ? 'bg-emerald-400/15 border-emerald-300/40 text-emerald-100'
                      : 'bg-rose-400/15 border-rose-300/40 text-rose-100'
                  }`}
                >
                  {employee.active ? 'Aktif' : 'Non-Aktif'}
                </span>
                <span className={`${chip} bg-white/10 border-white/20 text-white`}>
                  {employee.contractType}
                </span>
                <span
                  className={`${chip} ${
                    contractScanStatusOf(employeeContracts[employee.uid]) === 'Valid'
                      ? 'bg-emerald-400/15 border-emerald-300/40 text-emerald-100'
                      : contractScanStatusOf(employeeContracts[employee.uid]) === 'Ditolak'
                        ? 'bg-rose-400/15 border-rose-300/40 text-rose-100'
                        : 'bg-amber-400/15 border-amber-300/40 text-amber-100'
                  }`}
                >
                  Dokumen: {contractScanStatusLabel(contractScanStatusOf(employeeContracts[employee.uid]))}
                </span>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isHrdActor && (
              <>
                <button
                  type="button"
                  onClick={() => void handleResetPassword()}
                  disabled={resetting}
                  title={`Kirim tautan reset kata sandi ke ${employee.email}`}
                  className="h-10 px-3 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{resetting ? 'Memproses...' : 'Reset Sandi'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleToggleActive}
                  disabled={isSelf || applying === 'active'}
                  title={isSelf ? 'Akun Anda sendiri tidak bisa dinonaktifkan.' : undefined}
                  className={`h-10 px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                    employee.active
                      ? 'border-rose-300/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-50'
                      : 'border-emerald-300/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-50'
                  }`}
                >
                  {employee.active ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                  <span>{employee.active ? 'Nonaktifkan' : 'Aktifkan'}</span>
                </button>
                {!employee.active && (
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteError(null);
                      setConfirmDeleteOpen(true);
                    }}
                    disabled={!deleteDecision.allowed || applying !== null || deleting}
                    title={
                      !deleteDecision.allowed
                        ? deleteDecision.message
                        : `Hapus permanen user ${employee.name}`
                    }
                    className="h-10 px-3 rounded-xl border border-rose-300/60 bg-rose-600/25 hover:bg-rose-600/40 text-xs font-bold text-rose-50 inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Hapus User</span>
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="h-10 px-4 rounded-xl bg-[#C69214] hover:bg-[#a87a0c] text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Data'}</span>
            </button>
          </div>
        </div>
      </section>

      {resetResult && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-extrabold text-[#0B2453]">
              {resetResult.emailSent
                ? `Email reset dikirim ke ${resetResult.email}`
                : `Email otomatis tidak terkirim (${resetResult.emailError || 'limit/SMTP'}), gunakan tautan 1x pakai di bawah`}
            </p>
            <button
              type="button"
              onClick={() => setResetResult(null)}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Tutup
            </button>
          </div>
          {resetResult.recoveryLink && (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-700">
                Tautan khusus halaman reset kata sandi (berlaku 1x pakai di browser/HP karyawan):
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  readOnly
                  value={resetResult.recoveryLink}
                  className="flex-1 h-9 rounded-xl border border-amber-300 bg-white px-3 text-[11px] font-mono text-slate-700"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(resetResult.recoveryLink ?? '').then(() => {
                      setCopiedResetLink(true);
                      onShowToast('Tautan reset kata sandi disalin.');
                    });
                  }}
                  className="h-9 px-3 rounded-xl bg-[#0B2453] hover:bg-[#143470] text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>{copiedResetLink ? 'Tersalin' : 'Salin Tautan'}</span>
                </button>
                <a
                  href={
                    /^https?:\/\//i.test(resetResult.recoveryLink ?? '')
                      ? resetResult.recoveryLink
                      : undefined
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="h-9 px-3 rounded-xl border border-amber-300 bg-white hover:bg-amber-100 text-[#0B2453] font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Buka Halaman</span>
                </a>
              </div>
            </div>
          )}
        </section>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <div className="xl:col-span-2 space-y-4">
          <Section title="Identitas sesuai KTP">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="detail-fullname" label="Nama Lengkap Sesuai KTP">
                <input
                  id="detail-fullname"
                  type="text"
                  maxLength={100}
                  value={form.fullNameKtp}
                  onChange={(e) => setValue('fullNameKtp', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field id="detail-ktp" label="NIK KTP" hint="Tepat 16 digit angka.">
                <input
                  id="detail-ktp"
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={form.ktpNumber}
                  onChange={(e) => setValue('ktpNumber', e.target.value.replace(/[^0-9]/g, ''))}
                  className={inputClass}
                  placeholder="16 digit"
                />
              </Field>
              <Field id="detail-kk" label="Nomor Kartu Keluarga" hint="Tepat 16 digit angka.">
                <input
                  id="detail-kk"
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={form.kkNumber}
                  onChange={(e) => setValue('kkNumber', e.target.value.replace(/[^0-9]/g, ''))}
                  className={inputClass}
                  placeholder="16 digit"
                />
              </Field>
              <Field id="detail-email" label="Alamat Email" hint="Mengikuti akun login Supabase Auth.">
                <input
                  id="detail-email"
                  type="email"
                  readOnly
                  value={employee.email}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-500 cursor-not-allowed"
                />
              </Field>
              <Field id="detail-birthplace" label="Tempat Lahir">
                <input
                  id="detail-birthplace"
                  type="text"
                  maxLength={80}
                  value={form.birthPlace}
                  onChange={(e) => setValue('birthPlace', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field
                id="detail-birthdate"
                label="Tanggal Lahir"
                hint={age === null ? 'Usia dihitung otomatis.' : `Usia: ${age} tahun.`}
              >
                <input
                  id="detail-birthdate"
                  type="date"
                  max={wibNow.isoDate}
                  value={form.birthDate}
                  onChange={(e) => setValue('birthDate', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field id="detail-gender" label="Jenis Kelamin">
                <select
                  id="detail-gender"
                  value={form.gender}
                  onChange={(e) => setValue('gender', e.target.value)}
                  className={selectClass}
                >
                  <option value="">Belum diisi</option>
                  {GENDERS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="detail-mother" label="Nama Ibu Kandung">
                <input
                  id="detail-mother"
                  type="text"
                  maxLength={100}
                  value={form.motherName}
                  onChange={(e) => setValue('motherName', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field id="detail-education" label="Pendidikan Terakhir">
                <select
                  id="detail-education"
                  value={form.lastEducation}
                  onChange={(e) => setValue('lastEducation', e.target.value)}
                  className={selectClass}
                >
                  <option value="">Belum diisi</option>
                  {EDUCATION_LEVELS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="detail-region" label="Wilayah Penempatan">
                <input
                  id="detail-region"
                  type="text"
                  maxLength={80}
                  value={form.workRegion}
                  onChange={(e) => setValue('workRegion', e.target.value)}
                  className={inputClass}
                  placeholder="mis. Jakarta Selatan"
                />
              </Field>
              <Field id="detail-project" label="Nama Project" hint="Nama project / lokasi klien penempatan.">
                <input
                  id="detail-project"
                  type="text"
                  maxLength={100}
                  value={form.projectName}
                  onChange={(e) => setValue('projectName', e.target.value)}
                  className={inputClass}
                  placeholder="mis. Project Nexa Titan"
                />
              </Field>
              <Field
                id="detail-ptkp"
                label="Status PTKP"
                hint={`Turunan dari pernikahan + tanggungan: ${derivedPtkpStatus}.`}
              >
                <select
                  id="detail-ptkp"
                  disabled={!isHrdActor}
                  value={form.ptkpStatus}
                  onChange={(e) => setValue('ptkpStatus', e.target.value)}
                  className={selectClass}
                >
                  <option value="">Belum diisi</option>
                  {PTKP_STATUSES.map((code) => (
                    <option key={code} value={code}>
                      {PTKP_LABELS[code]}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setValue('ptkpStatus', derivedPtkpStatus)}
                  className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#0B2453] hover:bg-slate-50 cursor-pointer"
                >
                  Isi dari pernikahan + tanggungan
                </button>
              </Field>
              <Field
                id="detail-ptkp-scheme"
                label="Skema PTKP"
                hint="MT = karyawati menikah yang penghasilannya digabung suami (PTKP TK/0)."
              >
                <select
                  id="detail-ptkp-scheme"
                  value={form.ptkpScheme}
                  onChange={(e) => setValue('ptkpScheme', e.target.value)}
                  className={selectClass}
                >
                  <option value="otomatis">Otomatis (pernikahan + tanggungan)</option>
                  <option value="TK">TK (tidak kawin)</option>
                  <option value="K">K (kawin)</option>
                  <option value="MT">MT (digabung suami)</option>
                </select>
              </Field>
              <Field
                id="detail-tax-status"
                label="Status Pegawai (Pajak)"
                hint="Pegawai tidak tetap dihitung memakai tarif Pasal 17, bukan TER bulanan."
              >
                <select
                  id="detail-tax-status"
                  disabled={!isHrdActor}
                  value={form.taxEmploymentStatus}
                  onChange={(e) => setValue('taxEmploymentStatus', e.target.value)}
                  className={selectClass}
                >
                  <option value="tetap">Pegawai tetap (TER bulanan)</option>
                  <option value="tidak_tetap">Pegawai tidak tetap (Pasal 17)</option>
                  <option value="bukan_pegawai">Bukan pegawai</option>
                </select>
              </Field>
              <Field id="detail-npwp" label="NPWP" hint="15 atau 16 digit angka.">
                <input
                  id="detail-npwp"
                  disabled={!isHrdActor}
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={form.npwpNumber}
                  onChange={(e) => setValue('npwpNumber', e.target.value.replace(/[^0-9]/g, ''))}
                  className={inputClass}
                  placeholder="15 atau 16 digit"
                />
              </Field>
            </div>
          </Section>

          <Section title="Kontak & Domisili">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="detail-phone" label="Nomor HP / WhatsApp">
                <input
                  id="detail-phone"
                  type="tel"
                  maxLength={30}
                  value={form.phone}
                  onChange={(e) => setValue('phone', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field id="detail-domicile" label="Alamat Domisili Saat Ini">
                <textarea
                  id="detail-domicile"
                  rows={3}
                  maxLength={240}
                  value={form.address}
                  onChange={(e) => setValue('address', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </Field>
              <div className="sm:col-span-2">
                <Field id="detail-ktpaddress" label="Alamat Lengkap Sesuai KTP">
                  <textarea
                    id="detail-ktpaddress"
                    rows={3}
                    maxLength={240}
                    value={form.ktpAddress}
                    onChange={(e) => setValue('ktpAddress', e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm focus:border-[#0B2453] focus:outline-none"
                  />
                </Field>
              </div>
            </div>
          </Section>
          <Section title="Keluarga">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="detail-marital" label="Status Pernikahan">
                <select
                  id="detail-marital"
                  disabled={!isHrdActor}
                  value={form.maritalStatus}
                  onChange={(e) => setValue('maritalStatus', e.target.value)}
                  className={selectClass}
                >
                  <option value="">Belum diisi</option>
                  {MARITAL_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="detail-children" label="Jumlah Anak" hint="0 sampai 20. Kosongkan bila belum diisi HRD.">
                <input
                  id="detail-children"
                  disabled={!isHrdActor}
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={form.childrenCount}
                  onChange={(e) => setValue('childrenCount', e.target.value)}
                  className={inputClass}
                  placeholder="mis. 2"
                />
              </Field>
              <Field
                id="detail-dependents"
                label="Tanggungan Lain"
                hint="Orang tua/adik yang ditanggung; total tanggungan pajak dihitung maksimal 3."
              >
                <input
                  id="detail-dependents"
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={form.dependentsOthers}
                  onChange={(e) => setValue('dependentsOthers', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <p className="sm:col-span-2 text-[11px] text-slate-500">
                Total tanggungan untuk PTKP: <strong>{dependentTotal} orang</strong> (anak +
                tanggungan lain, maksimal 3). Menyimpan perubahan keluarga menandai data ini sudah
                diverifikasi HRD.
              </p>
            </div>
          </Section>

          <Section title="Rekening Bank" hint="Untuk transfer gaji">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field id="detail-bank" label="Bank">
                <input
                  id="detail-bank"
                  disabled={!isHrdActor}
                  type="text"
                  maxLength={60}
                  list="detail-bank-options"
                  value={form.bankName}
                  onChange={(e) => setValue('bankName', e.target.value)}
                  className={inputClass}
                  placeholder="mis. BCA"
                />
                <datalist id="detail-bank-options">
                  {BANK_SUGGESTIONS.map((bank) => (
                    <option key={bank} value={bank} />
                  ))}
                </datalist>
              </Field>
              <Field id="detail-account" label="Nomor Rekening">
                <input
                  id="detail-account"
                  disabled={!isHrdActor}
                  type="text"
                  inputMode="numeric"
                  maxLength={30}
                  value={form.bankAccountNumber}
                  onChange={(e) =>
                    setValue('bankAccountNumber', e.target.value.replace(/[^0-9]/g, ''))
                  }
                  className={inputClass}
                />
              </Field>
              <Field id="detail-account-name" label="Atas Nama">
                <input
                  id="detail-account-name"
                  disabled={!isHrdActor}
                  type="text"
                  maxLength={100}
                  value={form.bankAccountName}
                  onChange={(e) => setValue('bankAccountName', e.target.value)}
                  className={inputClass}
                />
              </Field>
            </div>
          </Section>

          <Section title="Kontak Darurat">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="detail-emergency-name" label="Nama">
                <input
                  id="detail-emergency-name"
                  type="text"
                  maxLength={100}
                  value={form.emergencyContactName}
                  onChange={(e) => setValue('emergencyContactName', e.target.value)}
                  className={inputClass}
                />
              </Field>
              <Field id="detail-emergency-phone" label="Nomor Telepon">
                <input
                  id="detail-emergency-phone"
                  type="tel"
                  maxLength={30}
                  value={form.emergencyContactPhone}
                  onChange={(e) => setValue('emergencyContactPhone', e.target.value)}
                  className={inputClass}
                />
              </Field>
            </div>
          </Section>

          {isHrdActor && (
            <Section title="Kompensasi & Slip Gaji" hint="Disimpan lewat tombol Simpan Data">
              <div className="grid grid-cols-1 gap-3">
                <Field
                  id="detail-base-salary"
                  label="Gaji Pokok (Rp)"
                  hint={formatRupiah(Number(form.baseSalary.replace(/[^0-9]/g, '') || 0))}
                >
                  <input
                    id="detail-base-salary"
                    type="text"
                    inputMode="numeric"
                    value={formatThousands(form.baseSalary)}
                    onChange={(e) =>
                      setValue('baseSalary', e.target.value.replace(/[^0-9]/g, ''))
                    }
                    className={`${inputClass} font-mono font-bold`}
                  />
                </Field>
              </div>
            </Section>
          )}
        </div>

        <div className="space-y-4">
          <Section title="Kepegawaian & Akun" hint="Tersimpan otomatis">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="detail-division" label="Divisi">
                <select
                  id="detail-division"
                  aria-label={`Ubah divisi ${employee.name}`}
                  value={employee.division}
                  disabled={!isHrdActor || applying !== null}
                  onChange={(e) => handleDivisionChange(e.target.value as Division)}
                  className={`${selectClass} disabled:bg-slate-100 disabled:text-slate-500`}
                >
                  {(divisions.includes(employee.division)
                    ? divisions
                    : [employee.division, ...divisions]
                  ).map((div) => (
                    <option key={div} value={div}>
                      {div}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="detail-role" label="Peran">
                <select
                  id="detail-role"
                  aria-label={`Ubah peran ${employee.name}`}
                  value={employee.role}
                  disabled={!isHrdActor || applying !== null}
                  onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                  className={`${selectClass} disabled:bg-slate-100 disabled:text-slate-500`}
                >
                  <option value="employee">Karyawan</option>
                  <option value="supervisor">Supervisor</option>
                  {employee.division === 'HRD' && <option value="hrd">Admin HRD</option>}
                </select>
              </Field>
              <Field
                id="detail-supervisor"
                label="Atasan Langsung"
                hint={
                  employee.role === 'employee'
                    ? 'Wajib satu divisi; kosong berarti langsung ke HRD.'
                    : `${ROLE_LABELS[employee.role]} tidak memakai atasan langsung.`
                }
              >
                <select
                  id="detail-supervisor"
                  aria-label={`Ubah atasan langsung ${employee.name}`}
                  value={employee.supervisorUid}
                  disabled={!isHrdActor || employee.role !== 'employee' || applying !== null}
                  onChange={(e) => handleSupervisorChange(e.target.value)}
                  className={`${selectClass} disabled:bg-slate-100 disabled:text-slate-400`}
                >
                  <option value="">Langsung ke HRD</option>
                  {supervisorCandidates.map((sup) => (
                    <option key={sup.uid} value={sup.uid}>
                      {sup.name} — {sup.position}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="detail-shift" label="Shift Kerja">
                <select
                  id="detail-shift"
                  aria-label={`Ubah shift ${employee.name}`}
                  value={employee.shiftCode}
                  disabled={!isHrdActor || applying !== null}
                  onChange={(e) => handleShiftChange(e.target.value as ShiftCode)}
                  className={selectClass}
                >
                  {allowedShiftCodes.map((code) => (
                    <option key={code} value={code}>
                      {shiftTemplateName(code)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="detail-quota" label="Kuota Izin Tahunan" hint="0 sampai 60 hari.">
                <input
                  id="detail-quota"
                  type="number"
                  min={0}
                  max={60}
                  key={`quota_${employee.uid}_${employee.leaveQuota ?? 12}`}
                  defaultValue={employee.leaveQuota ?? 12}
                  disabled={!isHrdActor || applying === 'quota'}
                  onBlur={(e) => handleQuotaCommit(e.target.value)}
                  className={`${inputClass} font-bold font-mono disabled:bg-slate-100 disabled:text-slate-500`}
                />
              </Field>
              <Field
                id="detail-position"
                label="Jabatan / Posisi"
                hint="Disimpan lewat tombol Simpan Data."
              >
                <input
                  id="detail-position"
                  type="text"
                  maxLength={80}
                  value={form.position}
                  onChange={(e) => setValue('position', e.target.value)}
                  className={inputClass}
                  placeholder="mis. Supervisor Operasional"
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <span
                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                  employee.active
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}
              >
                {employee.active ? 'Akun Aktif' : 'Akun Non-Aktif'}
              </span>
              <span className="text-[11px] text-slate-500">
                {employee.active
                  ? 'Karyawan bisa login dan mengajukan izin.'
                  : 'Karyawan tidak bisa mengajukan izin atau absen.'}
              </span>
            </div>
          </Section>

          <Section title="Dokumen Gambar" hint="Cloudflare R2 / Database">
            <div className="space-y-3">
              {renderUploadRow(
                'photo',
                'Foto Profil',
                `Tampil di kartu karyawan, otomatis dikompres (maks. ${MEDIA_MAX_LABEL}).`,
                employee.photoUrl
              )}
              {renderUploadRow(
                'ktp',
                'Scan KTP',
                `Terbaca jelas, otomatis dikompres (maks. ${MEDIA_MAX_LABEL}).`,
                documents.ktp
              )}
              {renderUploadRow(
                'kk',
                'Scan KK',
                `Terbaca jelas, otomatis dikompres (maks. ${MEDIA_MAX_LABEL}).`,
                documents.kk
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500 rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-start gap-2">
              <IdCard className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
              <span>
                Gambar diperkecil &amp; dikompres otomatis di peramban menjadi maks. {MEDIA_MAX_LABEL}{' '}
                sebelum disimpan ke penyimpanan permanen. Hanya Admin HRD dan karyawan bersangkutan
                yang bisa membuka dokumen ini.
              </span>
            </p>
          </Section>

          <Section title="Dokumen Pendukung (PDF / Word / Excel)" hint="Cloudflare R2">
            <div className="space-y-3">
              {ATTACHMENT_DOC_KINDS.map((kind) => {
                const stored = documents[kind];
                const busy = attachmentBusy === kind;
                return (
                  <div
                    key={kind}
                    className="rounded-2xl border border-slate-200 bg-white p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-[#0B2453]">
                          {EMPLOYEE_DOCUMENT_LABELS[kind]}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          PDF, Word, Excel, atau gambar &middot; maks. {MAX_ATTACHMENT_LABEL}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${
                          stored
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-slate-200 bg-slate-50 text-slate-500'
                        }`}
                      >
                        {stored ? 'Terunggah' : 'Belum ada'}
                      </span>
                    </div>

                    {stored && (
                      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 truncate">
                        <FileText className="w-3.5 h-3.5 text-[#C69214] shrink-0" />
                        <span className="truncate">{attachmentDisplayName(stored)}</span>
                      </p>
                    )}

                    <input
                      ref={attachmentInputRefs[kind]}
                      type="file"
                      accept={ATTACHMENT_ACCEPT}
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        void handleAttachmentUpload(kind, file);
                      }}
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => attachmentInputRefs[kind].current?.click()}
                        className="h-8 px-2.5 rounded-lg bg-[#0B2453] text-[#F3CA62] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        {busy ? 'Mengunggah…' : stored ? 'Ganti Berkas' : 'Unggah Berkas'}
                      </button>
                      {stored && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAttachmentOpen(kind)}
                            className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-[11px] font-bold text-[#0B2453] hover:bg-slate-50 inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Buka / Unduh
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAttachmentDelete(kind)}
                            className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-[11px] font-bold text-rose-700 hover:bg-rose-100 inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {attachmentError && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                {attachmentError}
              </p>
            )}

            <p className="text-[11px] leading-relaxed text-slate-500 rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-start gap-2">
              <FileText className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
              <span>
                Berkas PDF, Word, dan Excel disimpan apa adanya di Cloudflare R2 (tanpa dikompres)
                lalu diunduh kembali lewat tautan sementara. Tiga slot di atas menampung dokumen
                pendukung; KTP/KK tetap berupa foto terkompresi.
              </span>
            </p>
          </Section>
        </div>
      </div>

      <div className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur p-3 flex items-center justify-between gap-3 shadow-lg">
        <p className="hidden sm:block text-[11px] text-slate-500">
          Kartu Kepegawaian &amp; Akun tersimpan otomatis; tombol Simpan Data menyimpan jabatan
          dan data pribadi.
        </p>
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onBack}
            className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Kembali
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="h-10 px-4 rounded-xl bg-[#0B2453] text-white text-xs font-bold hover:bg-[#163A7A] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Data'}</span>
          </button>
        </div>
      </div>
      {zoomPreview && (
        <ImageZoomModal
          src={zoomPreview.url}
          title={zoomPreview.title}
          alt={zoomPreview.title}
          onClose={() => setZoomPreview(null)}
        />
      )}
      <DeleteEmployeeModal
        employee={confirmDeleteOpen ? employee : null}
        busy={deleting}
        error={deleteError}
        onCancel={() => {
          if (!deleting) {
            setConfirmDeleteOpen(false);
            setDeleteError(null);
          }
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}

