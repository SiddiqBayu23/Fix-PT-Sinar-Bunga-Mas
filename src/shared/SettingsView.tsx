import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, BellOff, Blend, Camera, Contrast, ImagePlus, Info, KeyRound, Loader2, Lock, Moon, Palette, Pencil, Save, Sparkles, Sun, Trash2, Upload, Waves, ZoomIn } from 'lucide-react';
import { useHris } from '../context/HrisContext';
import {
  MEDIA_MAX_BYTES,
  MEDIA_MAX_LABEL,
  MEDIA_RAW_MAX_BYTES,
  compressImageForFirestore,
} from '../utils/mediaCompression';
import { EDUCATION_LEVELS, GENDERS, MARITAL_STATUSES, PTKP_LABELS, PTKP_STATUSES, ROLE_LABELS } from '../types/hris';
import type { EducationLevel, EmployeeDocumentKind, EmployeeGender, HrdEditableEmployeeFields, MaritalStatus, PtkpStatus, TaxEmploymentStatus } from '../types/hris';
import {
  isSixteenDigits,
  isValidNpwpDigits,
  renderSquareAvatar,
  sanitizeNpwpDigits,
  sanitizeSixteenDigits,
} from '../utils/hrisLogic';
import {
  disablePushNotifications,
  enablePushNotifications,
  getPushStatus,
  type PushStatus,
} from '../utils/webPush';
import { AppVersionBadge } from './AppVersionBadge';
import { AiSettingsPanel } from './AiSettingsPanel';
import { PushOperationsPanel } from './PushOperationsPanel';
import { SHOW_EMPTY_NOTIFICATION_PANEL_KEY } from './notificationPanelRules';
import { ChangePasswordForm } from './ChangePasswordForm';
import { EmployeeAvatar } from './EmployeeAvatar';
import { ImageZoomModal } from './ImageZoomModal';
import { R2Image } from './R2Image';

/** Mengubah berkas gambar menjadi data URL persegi (crop tengah 1:1) siap simpan. */
async function toSquareAvatarDataUrl(file: File, size = 256): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    return renderSquareAvatar(image, size);
  } catch {
    throw new Error('Berkas bukan gambar yang valid.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const MAX_DOCUMENT_UPLOAD_BYTES = MEDIA_RAW_MAX_BYTES;
const DOCUMENT_IMAGE_MAX_SIDE = 1200;

interface RangeSliderProps {
  id: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  value: number;
  onChange: (value: number) => void;
  /** Rentang slider; bawaan 1–100 (persen). */
  min?: number;
  max?: number;
  /** Satuan nilai di kanan label; '%' (bawaan) atau 'px'. */
  unit?: '%' | 'px';
}

/**
 * Slider gaya Apple untuk pengaturan tampilan: lintasan tipis membulat dengan
 * bagian terisi emas dan kenop bulat putih (seperti UISlider iOS), nilai 1–100.
 */
function RangeSlider({
  id,
  label,
  hint,
  icon,
  value,
  onChange,
  min = 1,
  max = 100,
  unit = '%',
}: RangeSliderProps) {
  const span = Math.max(0, max - min);
  const fillPercent = span === 0 ? 100 : Math.round(((value - min) / span) * 100);
  const valueText = unit === '%' ? `${value} persen` : `${value} piksel`;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {/* Baris mendatar: label di kiri, bar di tengah (maks 26rem supaya tidak
       * memanjang mengikuti lebar kartu), nilai di kanan. Di layar sempit
       * label+nilai tetap sebaris dan bar turun ke baris berikutnya. Di layar
       * lebar dua slider ini berdampingan (lihat grid pembungkusnya). */}
      <label
        htmlFor={id}
        className="order-1 inline-flex items-center gap-2 text-xs font-extrabold text-[#0B2453] sm:w-40 sm:shrink-0"
      >
        {icon}
        {label}
      </label>
      <span className="order-2 ml-auto shrink-0 rounded-full border border-[#F3D88B] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-extrabold tabular-nums text-[#8A5E00] sm:order-3 sm:ml-0">
        {value}
        {unit}
      </span>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-valuetext={valueText}
        className="sbm-range order-3 w-full sm:order-2 sm:w-auto sm:min-w-0 sm:flex-1 sm:max-w-[26rem]"
        style={{ '--sbm-fill': `${fillPercent}%` } as React.CSSProperties}
      />
      <p className="order-4 w-full text-[11px] text-slate-500">{hint}</p>
    </div>
  );
}

function readImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Berkas harus berupa gambar (JPG, PNG, atau WebP).'));
  }
  if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
    return Promise.reject(new Error('Ukuran berkas gambar maksimal 10 MB.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gambar tidak dapat dibaca.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Menu Pengaturan untuk seluruh peran: profil, data pribadi, scan KTP/KK,
 * mode tampilan, dan ubah kata sandi.
 */
export function SettingsView() {
  const {
    currentUser,
    theme,
    setTheme,
    starDensity,
    setStarDensity,
    cardOpacity,
    setCardOpacity,
    glassBlur,
    setGlassBlur,
    bgStrength,
    setBgStrength,
    updateEmployeeProfile,
    employeeDocuments,
    employeeDocumentMeta,
    currentUserDocumentVerification,
    saveEmployeeDocument,
    deleteEmployeeDocument,
  } = useHris();
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoNotice, setPhotoNotice] = useState<string | null>(null);
  /** Preferensi tampilan: panel notifikasi tetap muncul walau tidak ada pesan. */
  const [showEmptyNotificationPanel, setShowEmptyNotificationPanel] = useState(() => {
    try {
      return window.localStorage.getItem(SHOW_EMPTY_NOTIFICATION_PANEL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggleShowEmptyNotificationPanel = () => {
    setShowEmptyNotificationPanel((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_EMPTY_NOTIFICATION_PANEL_KEY, next ? '1' : '0');
      } catch {
        // localStorage diblokir: pilihan tetap berlaku sampai halaman ditutup.
      }
      return next;
    });
  };
  const documentInputRefs: Record<EmployeeDocumentKind, React.RefObject<HTMLInputElement | null>> = {
    ktp: useRef<HTMLInputElement>(null),
    kk: useRef<HTMLInputElement>(null),
    // Dokumen pendukung (PDF/Word/Excel) hanya dikelola HRD di halaman Detail Karyawan,
    // tetapi ref-nya tetap didaftarkan agar tipe Record tetap lengkap.
    ijazah: useRef<HTMLInputElement>(null),
    sertifikat: useRef<HTMLInputElement>(null),
    lainnya: useRef<HTMLInputElement>(null),
  };
  const [busyDocument, setBusyDocument] = useState<EmployeeDocumentKind | null>(null);
  const [documentError, setDocumentError] = useState<string | null>(null);
  const [documentNotice, setDocumentNotice] = useState<string | null>(null);
  /** Scan KTP/KK milik sendiri yang sedang dibuka di viewer zoom. */
  const [documentZoom, setDocumentZoom] = useState<{ title: string; url: string } | null>(null);
  const [profile, setProfile] = useState<{
    phone: string;
    address: string;
    ktpNumber: string;
    kkNumber: string;
    fullNameKtp: string;
    birthPlace: string;
    birthDate: string;
    ktpAddress: string;
    gender: EmployeeGender | '';
    motherName: string;
    workRegion: string;
    projectName: string;
    maritalStatus: MaritalStatus | '';
    childrenCount: number | null;
    bankName: string;
    bankAccountNumber: string;
    bankAccountName: string;
    emergencyContactName: string;
    emergencyContactPhone: string;
    lastEducation: EducationLevel | '';
    ptkpStatus: PtkpStatus | '';
    npwpNumber: string;
    taxEmploymentStatus: TaxEmploymentStatus;
  }>({
    phone: '',
    address: '',
    ktpNumber: '',
    kkNumber: '',
    fullNameKtp: '',
    birthPlace: '',
    birthDate: '',
    ktpAddress: '',
    gender: '',
    motherName: '',
    workRegion: '',
    projectName: '',
    maritalStatus: '',
    childrenCount: null,
    bankName: '',
    bankAccountNumber: '',
    bankAccountName: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    lastEducation: '',
    ptkpStatus: '',
    npwpNumber: '',
    taxEmploymentStatus: 'tetap',
  });
  const [isEditing, setIsEditing] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushNotice, setPushNotice] = useState<string | null>(null);

  const syncProfileFromUser = (user: NonNullable<typeof currentUser>) => {
    setProfile({
      phone: user.phone ?? '', address: user.address ?? '',
      ktpNumber: user.ktpNumber ?? '', kkNumber: user.kkNumber ?? '',
      fullNameKtp: user.fullNameKtp ?? '', birthPlace: user.birthPlace ?? '',
      birthDate: user.birthDate ?? '', ktpAddress: user.ktpAddress ?? '',
      gender: user.gender ?? '', motherName: user.motherName ?? '',
      workRegion: user.workRegion ?? '', projectName: user.projectName ?? '', maritalStatus: user.maritalStatus ?? '',
      childrenCount: user.childrenCount ?? null, bankName: user.bankName ?? '',
      bankAccountNumber: user.bankAccountNumber ?? '', bankAccountName: user.bankAccountName ?? '',
      emergencyContactName: user.emergencyContactName ?? '',
      emergencyContactPhone: user.emergencyContactPhone ?? '', lastEducation: user.lastEducation ?? '',
      ptkpStatus: user.ptkpStatus ?? '', npwpNumber: user.npwpNumber ?? '',
      taxEmploymentStatus: user.taxEmploymentStatus ?? 'tetap',
    });
  };

  useEffect(() => {
    if (!currentUser || isEditing) return;
    syncProfileFromUser(currentUser);
  }, [currentUser, isEditing]);

  useEffect(() => {
    let cancelled = false;

    const refreshPushStatus = () => {
      void getPushStatus()
        .then((status) => {
          if (!cancelled) setPushStatus(status);
        })
        .catch(() => {
          if (!cancelled) setPushStatus(null);
        });
    };

    refreshPushStatus();

    // Registrasi SW terjadi setelah window load; status awal bisa masih kosong.
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready
        .then(() => {
          if (!cancelled) refreshPushStatus();
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, []);

  const handleEnableEdit = () => {
    setProfileError(null);
    setProfileNotice(null);
    setPhotoError(null);
    setPhotoNotice(null);
    setDocumentError(null);
    setDocumentNotice(null);
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (currentUser) syncProfileFromUser(currentUser);
    setProfileError(null);
    setProfileNotice(null);
    setPhotoError(null);
    setDocumentError(null);
    setIsEditing(false);
  };

  const updateProfileField = (field: keyof typeof profile, value: string | number | null) =>
    setProfile((prev) => ({ ...prev, [field]: value }));

  /** Field pajak & rekening hanya boleh diubah Admin HRD; karyawan melihatnya read-only. */
  const canEditPayrollProfile = currentUser?.role === 'hrd';

  const profileInput = (
    field: keyof typeof profile,
    label: string,
    type = 'text',
    payrollOnly = false,
    /** true = hanya 16 digit angka (NIK KTP / nomor KK), mengikuti rules Firestore. */
    digits16 = false
  ) => (
    <label className="space-y-1.5">
      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</span>
      <input
        type={type}
        inputMode={digits16 ? 'numeric' : undefined}
        maxLength={digits16 ? 16 : undefined}
        placeholder={digits16 ? '16 digit angka' : undefined}
        disabled={!isEditing || (payrollOnly && !canEditPayrollProfile)}
        value={profile[field] === null ? '' : String(profile[field])}
        onChange={(event) =>
          updateProfileField(
            field,
            digits16 ? event.target.value.replace(/[^0-9]/g, '') : event.target.value
          )
        }
        className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 shadow-xs transition-colors placeholder:text-slate-400 focus:border-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#0B2453]/10 disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
      />
    </label>
  );

  const handleProfileSave = async () => {
    if (!currentUser || !isEditing) return;
    const rawNpwpDigits = profile.npwpNumber.replace(/[^0-9]/g, '');
    if (rawNpwpDigits.length > 0 && !isValidNpwpDigits(rawNpwpDigits)) {
      setProfileError('NPWP harus 15 atau 16 digit angka.');
      return;
    }
    const rawKtpDigits = profile.ktpNumber.replace(/[^0-9]/g, '');
    if (rawKtpDigits.length > 0 && !isSixteenDigits(rawKtpDigits)) {
      setProfileError('NIK KTP harus tepat 16 digit angka.');
      return;
    }
    const rawKkDigits = profile.kkNumber.replace(/[^0-9]/g, '');
    if (rawKkDigits.length > 0 && !isSixteenDigits(rawKkDigits)) {
      setProfileError('Nomor Kartu Keluarga harus tepat 16 digit angka.');
      return;
    }
    setProfileBusy(true); setProfileError(null); setProfileNotice(null);
    try {
      // Kirim hanya field yang benar-benar berubah supaya data terverifikasi HRD
      // (PTKP, tanggungan, rekening) tidak tertimpa saat karyawan hanya mengubah HP/alamat.
      const previous = currentUser as unknown as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(profile)) {
        const prevValue = previous[key];
        const nextValue =
          key === 'npwpNumber'
            ? sanitizeNpwpDigits(profile.npwpNumber)
            : key === 'ktpNumber'
              ? sanitizeSixteenDigits(profile.ktpNumber)
              : key === 'kkNumber'
                ? sanitizeSixteenDigits(profile.kkNumber)
                : value;
        if (String(nextValue ?? '') !== String(prevValue ?? '')) patch[key] = nextValue;
      }
      if (Object.keys(patch).length === 0) {
        setProfileNotice('Tidak ada perubahan yang perlu disimpan.');
        setIsEditing(false);
        return;
      }
      await updateEmployeeProfile(currentUser.uid, patch as Partial<HrdEditableEmployeeFields>);
      setProfileNotice('Data pribadi berhasil diperbarui.');
    } catch {
      setProfileError('Gagal memperbarui data pribadi. Periksa koneksi lalu coba lagi.');
    } finally { setProfileBusy(false); }
  };

  if (!currentUser) return null;

  const handlePushToggle = async () => {
    if (pushBusy || !pushStatus) return;
    setPushBusy(true);
    setPushError(null);
    setPushNotice(null);
    try {
      const next = pushStatus.subscribed
        ? await disablePushNotifications()
        : await enablePushNotifications();
      setPushStatus(next);
      setPushNotice(
        next.subscribed
          ? 'Notifikasi jadwal aktif di perangkat ini.'
          : 'Notifikasi jadwal dimatikan di perangkat ini.'
      );
    } catch (error) {
      setPushError(
        error instanceof Error ? error.message : 'Gagal mengubah pengaturan notifikasi.'
      );
      try {
        setPushStatus(await getPushStatus());
      } catch {
        // Biarkan status lama; error utama sudah ditampilkan.
      }
    } finally {
      setPushBusy(false);
    }
  };

  const pushCanEnable = Boolean(
    pushStatus &&
      pushStatus.supported &&
      pushStatus.secureContext &&
      pushStatus.configured &&
      !pushStatus.iosNeedsInstall &&
      pushStatus.permission !== 'denied'
  );

  const pushStatusText = !pushStatus
    ? 'Memeriksa dukungan notifikasi di perangkat ini...'
    : !pushStatus.secureContext
      ? 'Notifikasi push memerlukan HTTPS.'
      : !pushStatus.supported
        ? 'Browser ini belum mendukung Web Push.'
        : pushStatus.iosNeedsInstall
          ? 'Di iPhone/iPad, pasang aplikasi ke Home Screen terlebih dahulu (Share → Add to Home Screen).'
          : !pushStatus.configured
            ? 'VAPID public key belum diisi. Hubungi Admin IT untuk mengatur VITE_VAPID_PUBLIC_KEY.'
            : pushStatus.permission === 'denied'
              ? 'Izin notifikasi diblokir. Buka pengaturan situs di browser lalu izinkan notifikasi.'
              : pushStatus.subscribed
                ? 'Perangkat ini aktif menerima notifikasi jadwal.'
                : 'Aktifkan untuk menerima pengingat jadwal di perangkat ini.';

  const handlePhotoSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !isEditing) return;
    if (!file.type.startsWith('image/')) {
      setPhotoError('Pilih berkas gambar (JPG, PNG, atau WebP).');
      setPhotoNotice(null);
      return;
    }
    if (file.size > MEDIA_RAW_MAX_BYTES) {
      setPhotoError('Ukuran berkas foto maksimal 10 MB.');
      setPhotoNotice(null);
      return;
    }

    setPhotoBusy(true);
    setPhotoError(null);
    setPhotoNotice(null);
    try {
      const photoUrl = await toSquareAvatarDataUrl(file, 256);
      await updateEmployeeProfile(currentUser.uid, { photoUrl });
      setPhotoNotice('Foto profil berhasil diperbarui.');
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Gagal memperbarui foto profil.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handlePhotoRemove = async () => {
    if (!isEditing) return;
    setPhotoBusy(true);
    setPhotoError(null);
    setPhotoNotice(null);
    try {
      await updateEmployeeProfile(currentUser.uid, { photoUrl: '' });
      setPhotoNotice('Foto profil dihapus.');
    } catch {
      setPhotoError('Gagal menghapus foto profil. Periksa koneksi lalu coba lagi.');
    } finally {
      setPhotoBusy(false);
    }
  };

  const handleDocumentSelected = async (kind: EmployeeDocumentKind, file: File | undefined) => {
    if (!isEditing || !file || busyDocument) return;
    setBusyDocument(kind);
    setDocumentError(null);
    setDocumentNotice(null);
    try {
      const raw = await readImageFile(file);
      const dataUrl = await compressImageForFirestore(raw, {
        maxBytes: MEDIA_MAX_BYTES,
        maxSide: DOCUMENT_IMAGE_MAX_SIDE,
      });
      await saveEmployeeDocument(currentUser.uid, kind, dataUrl);
      setDocumentNotice(kind === 'ktp' ? 'Scan KTP berhasil disimpan.' : 'Scan KK berhasil disimpan.');
    } catch (err) {
      setDocumentError(err instanceof Error ? err.message : 'Gagal mengunggah dokumen.');
    } finally {
      setBusyDocument(null);
    }
  };

  const handleDocumentDelete = async (kind: EmployeeDocumentKind) => {
    if (
      !window.confirm(
        `Hapus scan ${kind === 'ktp' ? 'KTP' : 'KK'}? Presensi akan terblokir sampai dokumen diunggah dan divalidasi ulang oleh HRD.`
      )
    ) {
      return;
    }
    if (!isEditing || busyDocument) return;
    setBusyDocument(kind);
    setDocumentError(null);
    setDocumentNotice(null);
    try {
      await deleteEmployeeDocument(currentUser.uid, kind);
      setDocumentNotice(kind === 'ktp' ? 'Scan KTP dihapus.' : 'Scan KK dihapus.');
    } catch {
      setDocumentError('Gagal menghapus dokumen. Periksa koneksi lalu coba lagi.');
    } finally {
      setBusyDocument(null);
    }
  };

  return (
    /* Tata letak mengikuti beranda: kisi 12 kolom selebar konten utama (tanpa
     * batas max-w sendiri) supaya halaman ini tidak menyempit di tengah layar
     * lebar. Di bawah xl semuanya bertumpuk satu kolom seperti sebelumnya. */
    <div className="grid grid-cols-1 items-start gap-5 sm:gap-6 xl:grid-cols-12">
      {/* Bilah Status Mode Edit Pengaturan */}
      <section
        aria-label="Kontrol Mode Edit Pengaturan"
        className={`rounded-3xl border p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 xl:col-span-12 ${
          isEditing
            ? 'border-[#C69214] bg-[#FFFBEB]'
            : 'border-slate-200/80 bg-white'
        }`}
      >
        <div className="flex items-start gap-3">
          <span
            className={`w-10 h-10 rounded-2xl grid place-items-center shrink-0 ${
              isEditing
                ? 'bg-[#C69214] text-white'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {isEditing ? <Pencil className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Pengaturan Akun &amp; Profil
              </h1>
              <span
                className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                  isEditing
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200'
                }`}
              >
                {isEditing ? 'Mode Edit Aktif' : 'Terkunci (Mode Baca)'}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              {isEditing
                ? 'Pengaturan terbuka untuk diubah. Klik "Kunci / Batal" setelah selesai agar data tetap aman.'
                : 'Pengaturan terkunci agar tidak berubah secara tidak sengaja. Klik "Aktifkan Edit" untuk mulai mengubah data.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isEditing ? (
            <button
              type="button"
              onClick={handleEnableEdit}
              className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-[#F3CA62]" />
              <span>Aktifkan Edit</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancelEdit}
              className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Kunci / Batal Edit</span>
            </button>
          )}
        </div>
      </section>

      {/* Kartu Profil */}
      <section
        aria-labelledby="settings-profile-heading"
        className="overflow-hidden rounded-3xl border border-slate-200/80 bg-gradient-to-br from-white via-white to-[#F8FAFD] p-5 shadow-xs sm:p-6 xl:col-span-12"
      >
        <div className="flex items-center gap-2.5">
          <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
          <h2 id="settings-profile-heading" className="text-base sm:text-lg font-extrabold text-[#0B2453]">
            Profil Akun
          </h2>
        </div>

        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="flex flex-col items-center gap-2 shrink-0">
            <EmployeeAvatar
              name={currentUser.name}
              photoUrl={currentUser.photoUrl}
              className="w-24 h-24"
              textClassName="text-2xl"
            />
            <div className="flex items-center gap-1.5">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => void handlePhotoSelected(event)}
              />
              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={photoBusy || !isEditing}
                title={!isEditing ? 'Aktifkan mode edit untuk mengubah foto profil' : undefined}
                className="h-8 px-2.5 rounded-lg bg-[#0B2453] text-[#F3CA62] text-[11px] font-bold inline-flex items-center gap-1.5 hover:bg-[#132f63] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {photoBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                <span>{photoBusy ? 'Memproses…' : currentUser.photoUrl ? 'Ganti Foto' : 'Unggah Foto'}</span>
              </button>
              {currentUser.photoUrl && !photoBusy && (
                <button
                  type="button"
                  disabled={!isEditing}
                  title={!isEditing ? 'Aktifkan mode edit untuk menghapus foto profil' : undefined}
                  onClick={() => void handlePhotoRemove()}
                  className="h-8 px-2 rounded-lg border border-slate-300 bg-white text-slate-600 text-[11px] font-bold inline-flex items-center gap-1 hover:border-rose-300 hover:text-rose-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus</span>
                </button>
              )}
            </div>
            <p className="text-[10px] text-slate-500 text-center max-w-[9rem]">
              Maksimal {MEDIA_MAX_LABEL} (otomatis dikompres). Foto dipotong persegi.
            </p>
            {photoError && (
              <p role="alert" className="text-[10px] font-semibold text-rose-600 text-center max-w-[11rem]">
                {photoError}
              </p>
            )}
            {photoNotice && (
              <p role="status" className="text-[10px] font-semibold text-emerald-600 text-center max-w-[11rem]">
                {photoNotice}
              </p>
            )}
          </div>
          {/* Empat fakta profil jadi satu baris di layar lebar supaya label dan
           * nilainya tidak berjauhan mengikuti lebar kartu (kartu ini selebar
           * konten utama, bukan lagi 72rem). */}
          <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 rounded-2xl border border-slate-100 bg-white/80 p-4 text-xs shadow-xs sm:text-sm xl:grid-cols-4">
            <div className="min-w-0">
              <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Nama</dt>
              <dd className="font-bold text-slate-900 truncate">{currentUser.name}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">NIK</dt>
              <dd className="font-mono font-bold text-[#0B2453]">{currentUser.nik}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Jabatan</dt>
              <dd className="font-semibold text-slate-700 truncate">{currentUser.position}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Divisi</dt>
              <dd className="font-semibold text-slate-700">
                {currentUser.division} &bull; {ROLE_LABELS[currentUser.role] ?? currentUser.role}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 xl:col-span-12">
        <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h2 className="text-base font-extrabold text-[#0B2453] sm:text-lg">Data Pribadi Saya</h2>
            <p className="mt-1 text-xs text-slate-500">Kelola informasi kontak, identitas, keluarga, dan rekening Anda.</p>
          </div>
          {isEditing ? (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCancelEdit}
                disabled={profileBusy}
                className="h-10 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleProfileSave()}
                disabled={profileBusy}
                className="h-10 rounded-xl bg-[#0B2453] px-4 text-xs font-bold text-white inline-flex items-center justify-center gap-1.5 transition-colors hover:bg-[#163A7A] disabled:cursor-wait disabled:opacity-60 cursor-pointer"
              >
                {profileBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {profileBusy ? 'Menyimpan…' : 'Simpan Perubahan'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleEnableEdit}
              className="h-10 shrink-0 rounded-xl border border-slate-300 bg-slate-50 px-4 text-xs font-bold text-[#0B2453] inline-flex items-center justify-center gap-1.5 hover:bg-slate-100 cursor-pointer"
            >
              <Pencil className="h-3.5 w-3.5 text-[#C69214]" />
              <span>Aktifkan Edit</span>
            </button>
          )}
        </div>
        {(profileError || profileNotice) && (
          <p role={profileError ? 'alert' : 'status'} className={`mt-4 rounded-xl border px-3 py-2 text-xs font-semibold ${profileError ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
            {profileError ?? profileNotice}
          </p>
        )}
        <div className="mt-5 grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
          <fieldset className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <legend className="px-1 text-xs font-extrabold text-[#0B2453]">Kontak</legend>
            {profileInput('phone', 'Nomor HP', 'tel')}
            {profileInput('address', 'Alamat Domisili')}
            {profileInput('emergencyContactName', 'Nama Kontak Darurat')}
            {profileInput('emergencyContactPhone', 'Telepon Darurat', 'tel')}
          </fieldset>
          <fieldset className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <legend className="px-1 text-xs font-extrabold text-[#0B2453]">Identitas &amp; Keluarga</legend>
            {profileInput('fullNameKtp', 'Nama Sesuai KTP')}
            <div className="grid grid-cols-2 gap-3">
              {profileInput('ktpNumber', 'NIK KTP', 'text', false, true)}
              {profileInput('kkNumber', 'Nomor Kartu Keluarga (KK)', 'text', false, true)}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {profileInput('birthPlace', 'Tempat Lahir')}
              {profileInput('birthDate', 'Tanggal Lahir', 'date')}
            </div>
            {profileInput('ktpAddress', 'Alamat Sesuai KTP')}
            {profileInput('motherName', 'Nama Ibu Kandung')}
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5"><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Jenis Kelamin</span><select disabled={!isEditing} value={profile.gender} onChange={(event) => updateProfileField('gender', event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"><option value="">Pilih</option>{GENDERS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <label className="space-y-1.5"><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Jumlah Anak</span><input type="number" min={0} max={20} disabled={!isEditing || !canEditPayrollProfile} value={profile.childrenCount ?? ''} onChange={(event) => updateProfileField('childrenCount', Number(event.target.value))} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed" /></label>
            </div>
          </fieldset>
          <fieldset className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
            <legend className="px-1 text-xs font-extrabold text-[#0B2453]">Kerja &amp; Rekening</legend>
            {profileInput('workRegion', 'Wilayah Kerja')}
            {profileInput('projectName', 'Nama Project')}
            <label className="space-y-1.5"><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Status Pernikahan</span><select disabled={!isEditing || !canEditPayrollProfile} value={profile.maritalStatus} onChange={(event) => updateProfileField('maritalStatus', event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"><option value="">Pilih</option>{MARITAL_STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
            <label className="space-y-1.5"><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Pendidikan Terakhir</span><select disabled={!isEditing} value={profile.lastEducation} onChange={(event) => updateProfileField('lastEducation', event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"><option value="">Pilih</option>{EDUCATION_LEVELS.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
            <label className="space-y-1.5"><span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Status PTKP</span><select disabled={!isEditing || !canEditPayrollProfile} value={profile.ptkpStatus} onChange={(event) => updateProfileField('ptkpStatus', event.target.value)} className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"><option value="">Pilih</option>{PTKP_STATUSES.map((code) => <option key={code} value={code}>{PTKP_LABELS[code]}</option>)}</select></label>
            <label className="space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">Status Pegawai (Pajak)</span>
              <select
                value={profile.taxEmploymentStatus}
                disabled={!isEditing || !canEditPayrollProfile}
                onChange={(event) => updateProfileField('taxEmploymentStatus', event.target.value)}
                className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
              >
                <option value="tetap">Pegawai tetap (TER bulanan)</option>
                <option value="tidak_tetap">Pegawai tidak tetap (Pasal 17)</option>
                <option value="bukan_pegawai">Bukan pegawai</option>
              </select>
            </label>
            {profileInput('npwpNumber', 'NPWP (15/16 Digit)', 'text', true)}
            {profileInput('bankName', 'Nama Bank', 'text', true)}
            {profileInput('bankAccountNumber', 'Nomor Rekening', 'text', true)}
            {profileInput('bankAccountName', 'Nama Pemilik Rekening', 'text', true)}
            {!canEditPayrollProfile && (
              <p className="text-[11px] font-semibold text-amber-700 sm:col-span-2">
                Data pajak, PTKP, dan rekening hanya dapat diubah Admin HRD. Hubungi HRD bila ada
                perubahan.
              </p>
            )}
          </fieldset>
        </div>
      </section>

      <section className="space-y-4 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 xl:col-span-12">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ImagePlus className="w-5 h-5 text-[#C69214]" />
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">Dokumen Identitas (KTP &amp; KK)</h2>
              <p className="text-xs text-slate-500 mt-1">
                Unggah scan/foto KTP dan Kartu Keluarga milik Anda untuk divalidasi Admin HRD sebagai syarat presensi.
              </p>
            </div>
          </div>
          {currentUserDocumentVerification && (
            <span
              className={`text-[11px] font-extrabold px-3 py-1 rounded-full border ${
                currentUserDocumentVerification.isCompleteAndValidated
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              {currentUserDocumentVerification.isCompleteAndValidated
                ? 'Dokumen Lengkap & Tervalidasi'
                : 'Belum Lengkap / Menunggu Validasi'}
            </span>
          )}
        </div>
        {currentUserDocumentVerification && !currentUserDocumentVerification.isCompleteAndValidated && (
          <div
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 space-y-1"
          >
            <div className="font-extrabold">Syarat Presensi Belum Terpenuhi</div>
            <p className="text-[11px] leading-relaxed">
              Anda belum dapat melakukan presensi masuk sebelum mengunggah KTP &amp; KK dan divalidasi oleh Admin HRD.
              {!isEditing && ' Klik "Aktifkan Edit" di bagian atas halaman untuk mengunggah atau mengganti dokumen.'}
            </p>
          </div>
        )}
        <p className="text-[11px] text-slate-500">JPG, PNG, atau WebP. Gambar otomatis dikompres menjadi maks. {MEDIA_MAX_LABEL} sebelum disimpan dan hanya dapat diakses oleh Anda serta Admin HRD.</p>
        {documentError && <p role="alert" className="text-xs font-semibold text-rose-600">{documentError}</p>}
        {documentNotice && <p role="status" className="text-xs font-semibold text-emerald-600">{documentNotice}</p>}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(['ktp', 'kk'] as const).map((kind) => {
            const dataUrl = employeeDocuments[currentUser.uid]?.[kind];
            const meta = employeeDocumentMeta[currentUser.uid]?.[kind];
            const status = !dataUrl ? 'Belum Diunggah' : (meta?.validationStatus ?? 'Menunggu');
            const title = kind === 'ktp' ? 'Kartu Tanda Penduduk (KTP)' : 'Kartu Keluarga (KK)';
            const busy = busyDocument === kind;
            const badgeClass =
              status === 'Valid'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : status === 'Ditolak'
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : status === 'Menunggu'
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-slate-100 text-slate-600 border-slate-200';
            const badgeLabel =
              status === 'Valid'
                ? 'Tervalidasi'
                : status === 'Ditolak'
                  ? 'Ditolak Admin'
                  : status === 'Menunggu'
                    ? 'Menunggu Validasi'
                    : 'Belum Diunggah';
            return (
              <article key={kind} className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 transition-shadow hover:shadow-sm">
                {dataUrl ? (
                  <button
                    type="button"
                    onClick={() => setDocumentZoom({ title: `Scan ${title} — ${currentUser.name}`, url: dataUrl })}
                    title={`Perbesar ${title}`}
                    aria-label={`Perbesar ${title}`}
                    className="group/img relative block w-full cursor-zoom-in"
                  >
                    <R2Image src={dataUrl} alt={`Scan ${title}`} className="h-52 w-full object-contain bg-slate-100" />
                    <span className="pointer-events-none absolute bottom-2 right-2 h-7 px-2.5 rounded-lg bg-[#0B2453]/85 group-hover/img:bg-[#0B2453] text-white text-[11px] font-bold inline-flex items-center gap-1">
                      <ZoomIn className="w-3.5 h-3.5" />
                      <span>Perbesar</span>
                    </span>
                  </button>
                ) : (
                  <div className="h-52 flex flex-col items-center justify-center gap-2 text-slate-400">
                    <ImagePlus className="w-8 h-8" />
                    <span className="text-xs font-semibold">Belum diunggah</span>
                  </div>
                )}
                <div className="p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold text-[#0B2453]">{title}</h3>
                    <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${badgeClass}`}>
                      {badgeLabel}
                    </span>
                  </div>
                  {status === 'Ditolak' && (
                    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                      <span className="font-extrabold">Catatan Admin: </span>
                      <span>{meta?.validationNotes?.trim() || 'Foto dokumen tidak sesuai/kurang jelas. Silakan unggah ulang.'}</span>
                    </div>
                  )}
                  {status === 'Valid' && meta?.validatedBy && (
                    <p className="text-[10px] text-emerald-700 font-semibold">
                      Divalidasi oleh {meta.validatedBy}{meta.validatedAt ? ` • ${meta.validatedAt}` : ''}
                    </p>
                  )}
                  <input ref={documentInputRefs[kind]} type="file" accept="image/*" className="hidden"
                    onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void handleDocumentSelected(kind, file); }} />
                  <div className="flex gap-2">
                    <button type="button" disabled={!isEditing || busyDocument !== null} onClick={() => documentInputRefs[kind].current?.click()}
                      title={!isEditing ? 'Aktifkan mode edit untuk mengunggah dokumen' : undefined}
                      className="h-8 px-2.5 rounded-lg bg-[#0B2453] text-[#F3CA62] text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer">
                      {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      {busy ? 'Memproses…' : dataUrl ? 'Ganti / Unggah Ulang' : 'Unggah'}
                    </button>
                    {dataUrl && !busy && <button type="button" disabled={!isEditing} title={!isEditing ? 'Aktifkan mode edit untuk menghapus dokumen' : undefined} onClick={() => void handleDocumentDelete(kind)} className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white text-slate-600 text-[11px] font-bold inline-flex items-center gap-1 hover:border-rose-300 hover:text-rose-600 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"><Trash2 className="w-3.5 h-3.5" />Hapus</button>}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Asisten AI (khusus HRD/Admin): base, API key, dan model untuk panel AI */}
      {currentUser?.role === 'hrd' && <AiSettingsPanel className="xl:col-span-12" />}

      {/* Mode Tampilan */}
      <section
        aria-labelledby="settings-theme-heading"
        className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-4 xl:col-span-7"
      >
        <div className="flex items-center gap-2.5">
          <Palette className="w-5 h-5 text-[#C69214]" />
          <h2 id="settings-theme-heading" className="text-base sm:text-lg font-extrabold text-[#0B2453]">
            Mode Tampilan
          </h2>
        </div>
        <p className="text-xs text-slate-600">
          Pilih <strong>Light Mode</strong> (kartu kaca terang) atau <strong>Night Mode</strong>{' '}
          (kartu kaca malam) di atas latar bintang Cosmic Glassmorphism. Pilihan disimpan di
          perangkat ini dan langsung berlaku.
        </p>
        <p className="text-xs text-slate-600">
          Kepadatan bintang di langit dan kepekatan lapis kaca kartu/panel (bukan latar
          belakang) diatur dengan bilah geser gaya Apple di bawah ini (rentang 1–100). Nilainya juga
          disimpan di perangkat ini.
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => setTheme('light')}
            aria-pressed={theme === 'light'}
            className={`h-14 px-4 rounded-2xl border-2 text-sm font-extrabold inline-flex items-center gap-3 transition-colors cursor-pointer ${
              theme === 'light'
                ? 'border-[#C69214] bg-[#FFFBEB] text-[#0B2453]'
                : 'border-slate-200 bg-[#F9FBFE] text-slate-600 hover:border-slate-300'
            }`}
          >
            <Sun className="w-5 h-5 text-[#C69214] shrink-0" />
            <span>Light Mode (Siang)</span>
          </button>

          <button
            type="button"
            onClick={() => setTheme('dark')}
            aria-pressed={theme === 'dark'}
            className={`h-14 px-4 rounded-2xl border-2 text-sm font-extrabold inline-flex items-center gap-3 transition-colors cursor-pointer ${
              theme === 'dark'
                ? 'border-[#C69214] bg-[#FFFBEB] text-[#0B2453]'
                : 'border-slate-200 bg-[#F9FBFE] text-slate-600 hover:border-slate-300'
            }`}
          >
            <Moon
              className={`w-5 h-5 shrink-0 ${
                theme === 'dark' ? 'text-[#C69214]' : 'text-slate-500'
              }`}
            />
            <span>Night Mode (Malam)</span>
          </button>
        </div>

        <button
          type="button"
          onClick={toggleShowEmptyNotificationPanel}
          aria-pressed={showEmptyNotificationPanel}
          className={`w-full rounded-2xl border-2 px-4 py-3 text-left transition-colors cursor-pointer ${
            showEmptyNotificationPanel
              ? 'border-[#C69214] bg-[#FFFBEB]'
              : 'border-slate-200 bg-[#F9FBFE] hover:border-slate-300'
          }`}
        >
          <span className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2 text-sm font-extrabold text-[#0B2453]">
              <Bell
                className={`w-4 h-4 shrink-0 ${
                  showEmptyNotificationPanel ? 'text-[#C69214]' : 'text-slate-500'
                }`}
              />
              Panel Notifikasi Saat Kosong
            </span>
            <span
              className={`shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                showEmptyNotificationPanel
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-slate-100 text-slate-600 border-slate-200'
              }`}
            >
              {showEmptyNotificationPanel ? 'Tampil' : 'Disembunyikan'}
            </span>
          </span>
          <span className="mt-1 block text-[11px] leading-relaxed text-slate-600">
            Aktifkan bila beranda tetap ingin menampilkan panel "semua aman" walau tidak ada
            notifikasi yang perlu diperhatikan. Bawaannya panel disembunyikan.
          </span>
        </button>

        {/* Slider-slider ini baru berdampingan di layar sangat lebar (2xl,
         * ≥1536px) supaya bar-nya tidak memanjang mengikuti lebar kartu —
         * kartu ini hanya 7 dari 12 kolom, jadi di bawah 2xl tiap bar tetap
         * selebar kartu. */}
        <div className="grid gap-x-6 gap-y-4 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-4 2xl:grid-cols-2">
          <RangeSlider
            id="settings-star-density"
            label="Kepadatan Bintang"
            hint="Jumlah bintang di latar. 50 = jumlah baku, 100 = dua kali lebih banyak, 1 = hampir kosong."
            icon={<Sparkles className="h-4 w-4 shrink-0 text-[#C69214]" />}
            value={starDensity}
            onChange={setStarDensity}
          />
          <RangeSlider
            id="settings-card-opacity"
            label="Opasitas Kartu"
            hint="Kepekatan lapis kaca kartu & panel (section.rounded-3xl, div.rounded-2xl.bg-white, article.rounded-2xl, .modal-panel). 100 = sepekat aslinya; turunkan bila ingin kaca lebih tembus."
            icon={<Contrast className="h-4 w-4 shrink-0 text-[#C69214]" />}
            value={cardOpacity}
            onChange={setCardOpacity}
          />
          <RangeSlider
            id="settings-glass-blur"
            label="Blur Kaca"
            hint="Memburamkan seluruh latar Cosmic (bintang & gradasi) di balik kaca, seperti jendela ber-acrylic. 0 = latar setajam aslinya, 18 = sedang, 40 = paling buram. Kartu tetap ikut memakai blur ini; turunkan Opasitas Kartu agar kaca lebih tembus. Berlaku di Light & Night Mode."
            icon={<Blend className="h-4 w-4 shrink-0 text-[#C69214]" />}
            value={glassBlur}
            onChange={setGlassBlur}
            min={0}
            max={40}
            unit="px"
          />
          <RangeSlider
            id="settings-bg-strength"
            label="Kekuatan Latar"
            hint="Seberapa kuat langit Cosmic tampil di belakang kartu: gradasi, bintang, dan kanvasnya turun bersama; 100 = sekuat desain aslinya, 1 = nyaris rata. Berlaku di Light & Night Mode."
            icon={<Waves className="h-4 w-4 shrink-0 text-[#C69214]" />}
            value={bgStrength}
            onChange={setBgStrength}
          />
        </div>
      </section>

      {/* Notifikasi Jadwal */}
      <section
        aria-labelledby="settings-notifications-heading"
        className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-4 xl:col-span-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Bell className="w-5 h-5 text-[#C69214]" />
            <h2
              id="settings-notifications-heading"
              className="text-base sm:text-lg font-extrabold text-[#0B2453]"
            >
              Notifikasi Jadwal
            </h2>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${
              pushStatus?.subscribed
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : pushStatus?.permission === 'denied'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
          >
            {pushStatus?.subscribed
              ? 'Aktif'
              : pushStatus?.permission === 'denied'
                ? 'Diblokir'
                : 'Belum aktif'}
          </span>
        </div>

        <p className="text-xs text-slate-600">
          Notifikasi ini dipakai untuk memberi tahu <strong>perubahan jadwal</strong> dan
          pengingat <strong>H-1</strong>. Pengaturan berlaku untuk perangkat ini saja, bukan
          mengubah data kepegawaian.
        </p>

        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-600">{pushStatusText}</p>
          <button
            type="button"
            onClick={handlePushToggle}
            disabled={pushBusy || (!pushCanEnable && !pushStatus?.subscribed)}
            aria-pressed={Boolean(pushStatus?.subscribed)}
            className={`h-10 shrink-0 rounded-xl px-4 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 ${
              pushStatus?.subscribed
                ? 'border border-slate-300 bg-white text-[#0B2453] hover:bg-slate-50'
                : 'bg-[#0B2453] text-white hover:bg-[#163A7A]'
            }`}
          >
            {pushBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : pushStatus?.subscribed ? (
              <BellOff className="w-4 h-4" />
            ) : (
              <Bell className="w-4 h-4 text-[#F3CA62]" />
            )}
            <span>
              {pushBusy
                ? 'Memproses...'
                : pushStatus?.subscribed
                  ? 'Matikan di Perangkat Ini'
                  : 'Aktifkan di Perangkat Ini'}
            </span>
          </button>
        </div>

        {pushError && (
          <p className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            {pushError}
          </p>
        )}
        {pushNotice && (
          <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
            {pushNotice}
          </p>
        )}

        <p className="text-[11px] text-slate-500">
          Di Android/Chrome dan desktop, notifikasi berjalan langsung. Di iPhone/iPad, Web Push
          hanya berjalan setelah aplikasi dipasang ke Home Screen.
        </p>
      </section>

      <PushOperationsPanel className="xl:col-span-12" />

      {/* Ubah Kata Sandi */}
      <section
        aria-labelledby="settings-password-heading"
        className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-4 xl:col-span-5"
      >
        <div className="flex items-center gap-2.5">
          <KeyRound className="w-5 h-5 text-[#0B2453]" />
          <h2
            id="settings-password-heading"
            className="text-base sm:text-lg font-extrabold text-[#0B2453]"
          >
            Ubah Kata Sandi
          </h2>
        </div>
        <p className="text-xs text-slate-600">
          Gunakan minimal 8 karakter. Setelah disimpan, sesi lain otomatis keluar.
        </p>
        <div className="max-w-none sm:max-w-xl">
          <ChangePasswordForm disabled={!isEditing} />
        </div>
      </section>

      {/* Tentang Aplikasi */}
      <section
        aria-labelledby="settings-about-heading"
        className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-4 xl:col-span-7"
      >
        <div className="flex items-center gap-2.5">
          <Info className="w-5 h-5 text-[#C69214]" />
          <h2 id="settings-about-heading" className="text-base sm:text-lg font-extrabold text-[#0B2453]">
            Tentang Aplikasi
          </h2>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <p className="text-sm font-bold text-[#0B2453]">
              Presensi &amp; HRIS PT Sinar Bunga Mas
            </p>
            <p className="text-xs text-slate-500">
              Versi pertama aplikasi ini dibuat oleh SBUM IT Division.
            </p>
          </div>
          <AppVersionBadge />
        </div>
      </section>

      {documentZoom && (
        <ImageZoomModal
          src={documentZoom.url}
          title={documentZoom.title}
          alt={documentZoom.title}
          onClose={() => setDocumentZoom(null)}
        />
      )}
    </div>
  );
}
