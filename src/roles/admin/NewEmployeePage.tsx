import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  IdCard,
  ImagePlus,
  Save,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import {
  EMPLOYEE_DOC_MAX_CHARS,
  PERMANENT_MEDIA_MAX_BYTES,
  PROFILE_PHOTO_MAX_CHARS,
  compressImageForFirestore,
} from '../../utils/mediaCompression';
import {
  EDUCATION_LEVELS,
  GENDERS,
  MARITAL_STATUSES,
  PTKP_LABELS,
  PTKP_STATUSES,
  type Division,
  type EducationLevel,
  type Employee,
  type EmployeeDocumentKind,
  type EmployeeGender,
  type MaritalStatus,
  type PtkpStatus,
  type UserRole,
} from '../../types/hris';
import {
  addMonthsToIsoDate,
  calculateAge,
  formatRupiah,
  formatThousands,
  getDivisionCompensationDefaults,
  isSixteenDigits,
  isValidEmailAddress,
  isValidIsoDateString,
  isValidNpwpDigits,
  sanitizeNpwpDigits,
  sanitizeSixteenDigits,
} from '../../utils/hrisLogic';

const MAX_UPLOAD_BYTES = PERMANENT_MEDIA_MAX_BYTES;
const DOC_IMAGE_MAX_SIDE = 1200;

const BANK_SUGGESTIONS = ['BCA', 'BRI', 'BNI', 'Mandiri', 'BSI', 'CIMB Niaga', 'Permata', 'BTN'];

const inputClass =
  'w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none';
const inputErrorClass =
  'w-full h-10 rounded-xl border border-rose-400 bg-rose-50/40 px-3 text-sm focus:border-rose-600 focus:outline-none';
const selectClass = `${inputClass} font-semibold`;
const selectErrorClass = `${inputErrorClass} font-semibold`;

interface NewEmployeeForm {
  email: string;
  initialPassword: string;
  name: string;
  position: string;
  division: Division;
  role: UserRole;
  supervisorUid: string;
  contractType: 'PKWT' | 'PKO' | 'PKWTT';
  joinDate: string;
  contractEnd: string;
  fullNameKtp: string;
  ktpNumber: string;
  kkNumber: string;
  birthPlace: string;
  birthDate: string;
  gender: EmployeeGender | '';
  motherName: string;
  lastEducation: EducationLevel | '';
  workRegion: string;
  projectName: string;
  ptkpStatus: PtkpStatus | '';
  npwpNumber: string;
  phone: string;
  address: string;
  ktpAddress: string;
  maritalStatus: MaritalStatus | '';
  childrenCount: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  baseSalary: string;
  positionAllowance: string;
  mealTransportAllowance: string;
}

function readImageFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('Berkas harus berupa gambar (JPG atau PNG).'));
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return Promise.reject(new Error('Ukuran gambar maksimal 2 MB.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Gambar tidak dapat dibaca.'));
    reader.readAsDataURL(file);
  });
}

function Field({
  id,
  label,
  required = true,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-xs font-bold text-slate-700 mb-1">
        {label}
        {required && <span className="text-rose-600 ml-0.5">*</span>}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-[11px] font-semibold text-rose-600">{error}</p>
      ) : (
        hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>
      )}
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
        <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#0B2453]">{title}</h3>
        {hint && <span className="text-[10px] font-bold text-slate-400">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

interface NewEmployeePageProps {
  onBack: () => void;
  onCreated: (employee: Employee) => void;
  onShowToast: (message: string) => void;
  mode?: 'hrd' | 'supervisor';
  backLabel?: string;
}

export function NewEmployeePage({
  onBack,
  onCreated,
  onShowToast,
  mode,
  backLabel,
}: NewEmployeePageProps) {
  const {
    currentUser,
    employees,
    divisions,
    addEmployeeByHrd,
    saveEmployeeDocument,
    wibNow,
  } = useHris();

  const isSupervisorMode =
    mode === 'supervisor' || (mode !== 'hrd' && currentUser?.role === 'supervisor');
  const availableDivisions = useMemo(() => {
    if (isSupervisorMode && currentUser?.division) return [currentUser.division];
    return divisions;
  }, [isSupervisorMode, currentUser?.division, divisions]);

  const initialDivision =
    isSupervisorMode && currentUser?.division ? currentUser.division : (divisions[0] ?? '');
  const initialComp = getDivisionCompensationDefaults(initialDivision || 'HRD');

  const [form, setForm] = useState<NewEmployeeForm>(() => ({
    email: '',
    initialPassword: '',
    name: '',
    position: '',
    division: initialDivision,
    role: 'employee',
    supervisorUid: isSupervisorMode && currentUser ? currentUser.uid : '',
    contractType: initialComp.contractType,
    joinDate: wibNow.isoDate,
    contractEnd: addMonthsToIsoDate(wibNow.isoDate, 12),
    fullNameKtp: '',
    ktpNumber: '',
    kkNumber: '',
    birthPlace: '',
    birthDate: '',
    gender: '',
    motherName: '',
    lastEducation: '',
    workRegion: '',
    projectName: '',
    ptkpStatus: '',
    npwpNumber: '',
    phone: '',
    address: '',
    ktpAddress: '',
    maritalStatus: '',
    childrenCount: '0',
    bankName: '',
    bankAccountNumber: '',
    bankAccountName: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    baseSalary: String(initialComp.baseSalary),
    positionAllowance: String(initialComp.positionAllowance),
    mealTransportAllowance: String(initialComp.mealTransportAllowance),
  }));

  const [errors, setErrors] = useState<Partial<Record<keyof NewEmployeeForm, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [ktpDocUrl, setKtpDocUrl] = useState('');
  const [kkDocUrl, setKkDocUrl] = useState('');
  const [busyImage, setBusyImage] = useState<'photo' | EmployeeDocumentKind | null>(null);

  const activeDivision =
    isSupervisorMode && currentUser?.division
      ? currentUser.division
      : divisions.includes(form.division)
        ? form.division
        : (divisions[0] ?? '');
  const resolvedRole: UserRole = isSupervisorMode ? 'employee' : form.role;
  const resolvedSupervisorUid = isSupervisorMode
    ? (currentUser?.uid ?? '')
    : resolvedRole === 'employee'
      ? form.supervisorUid
      : '';

  const supervisorCandidates = useMemo(
    () => employees.filter((emp) => emp.role === 'supervisor' && emp.division === activeDivision && emp.active),
    [employees, activeDivision]
  );

  const age = calculateAge(form.birthDate, wibNow.isoDate);

  const setValue = <K extends keyof NewEmployeeForm>(key: K, value: NewEmployeeForm[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    if (errors[key]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    if (formError) setFormError(null);
  };

  const handleDivisionChange = (nextDivision: Division) => {
    const comp = getDivisionCompensationDefaults(nextDivision || 'HRD');
    setForm((prev) => ({
      ...prev,
      division: nextDivision,
      supervisorUid: '',
      role: nextDivision === 'HRD' || prev.role !== 'hrd' ? prev.role : 'employee',
      contractType: comp.contractType,
      baseSalary: String(comp.baseSalary),
      positionAllowance: String(comp.positionAllowance),
      mealTransportAllowance: String(comp.mealTransportAllowance),
    }));
    setErrors((prev) => {
      const next = { ...prev };
      delete next.division;
      return next;
    });
  };

  const handleImagePick = async (target: 'photo' | EmployeeDocumentKind, file: File | undefined) => {
    if (!file || busyImage) return;
    setBusyImage(target);
    try {
      const raw = await readImageFile(file);
      if (target === 'photo') {
        const compressed = await compressImageForFirestore(raw, {
          maxChars: PROFILE_PHOTO_MAX_CHARS,
          maxSide: 640,
        });
        setPhotoUrl(compressed);
        onShowToast('Foto profil siap disimpan.');
      } else {
        const compressed = await compressImageForFirestore(raw, {
          maxChars: EMPLOYEE_DOC_MAX_CHARS,
          maxSide: DOC_IMAGE_MAX_SIDE,
        });
        if (target === 'ktp') {
          setKtpDocUrl(compressed);
          onShowToast('Scan KTP siap disimpan.');
        } else {
          setKkDocUrl(compressed);
          onShowToast('Scan KK siap disimpan.');
        }
      }
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    } finally {
      setBusyImage(null);
    }
  };

  const validateAll = (): Partial<Record<keyof NewEmployeeForm, string>> => {
    const next: Partial<Record<keyof NewEmployeeForm, string>> = {};
    const reqText = (key: keyof NewEmployeeForm, label: string, min = 2) => {
      if (String(form[key]).trim().length < min) {
        next[key] = `${label} wajib diisi (minimal ${min} karakter).`;
      }
    };

    const cleanEmail = form.email.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      next.email = 'Masukkan alamat email yang valid.';
    } else if (employees.some((e) => e.email.toLowerCase() === cleanEmail)) {
      next.email = 'Email ini sudah terdaftar pada karyawan lain.';
    }

    if (form.initialPassword.length < 8) {
      next.initialPassword = 'Kata sandi awal minimal 8 karakter.';
    }
    reqText('name', 'Nama lengkap');
    reqText('position', 'Jabatan / Posisi');
    if (!activeDivision) {
      next.division = 'Divisi wajib dipilih.';
    }
    if (!isValidIsoDateString(form.joinDate)) {
      next.joinDate = 'Tanggal bergabung wajib diisi.';
    }
    if (form.contractType !== 'PKWTT') {
      if (!isValidIsoDateString(form.contractEnd)) {
        next.contractEnd = 'Tanggal berakhir kontrak wajib diisi.';
      } else if (isValidIsoDateString(form.joinDate) && form.contractEnd < form.joinDate) {
        next.contractEnd = 'Tanggal berakhir kontrak tidak boleh sebelum tanggal bergabung.';
      }
    }

    const cleanFullNameKtp = form.fullNameKtp.trim();
    if (cleanFullNameKtp && cleanFullNameKtp.length < 2) {
      next.fullNameKtp = 'Nama lengkap sesuai KTP minimal 2 karakter jika diisi.';
    }
    const cleanKtp = sanitizeSixteenDigits(form.ktpNumber);
    if (form.ktpNumber.trim() && !isSixteenDigits(cleanKtp)) {
      next.ktpNumber = 'NIK KTP wajib tepat 16 digit angka jika diisi.';
    }
    const cleanKk = sanitizeSixteenDigits(form.kkNumber);
    if (form.kkNumber.trim() && !isSixteenDigits(cleanKk)) {
      next.kkNumber = 'Nomor KK wajib tepat 16 digit angka jika diisi.';
    }
    if (form.birthDate) {
      if (!isValidIsoDateString(form.birthDate)) {
        next.birthDate = 'Format tanggal lahir tidak valid.';
      } else if (form.birthDate > wibNow.isoDate) {
        next.birthDate = 'Tanggal lahir tidak boleh di masa depan.';
      }
    }
    if (form.npwpNumber.trim() && !isValidNpwpDigits(sanitizeNpwpDigits(form.npwpNumber))) {
      next.npwpNumber = 'NPWP wajib 15 atau 16 digit angka jika diisi.';
    }

    const cleanKtpAddr = form.ktpAddress.trim();
    if (cleanKtpAddr && cleanKtpAddr.length < 5) {
      next.ktpAddress = 'Alamat sesuai KTP minimal 5 karakter jika diisi.';
    }

    const childrenRaw = form.childrenCount.trim();
    if (childrenRaw !== '') {
      const childrenNum = Number(childrenRaw);
      if (!Number.isInteger(childrenNum) || childrenNum < 0 || childrenNum > 20) {
        next.childrenCount = 'Jumlah anak harus antara 0 sampai 20.';
      }
    }

    if (form.bankAccountNumber.trim() && form.bankAccountNumber.replace(/[^0-9]/g, '').length < 5) {
      next.bankAccountNumber = 'Nomor rekening minimal 5 digit angka jika diisi.';
    }

    return next;
  };

  const parseMoney = (raw: string, max: number) => {
    const digits = raw.replace(/[^0-9]/g, '');
    if (!digits) return 0;
    const n = Math.round(Number(digits));
    return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const validationErrors = validateAll();
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      const count = Object.keys(validationErrors).length;
      setFormError(`Masih ada ${count} kolom wajib yang belum diisi atau formatnya belum sesuai.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const res = await addEmployeeByHrd({
        email: form.email.trim().toLowerCase(),
        initialPassword: form.initialPassword,
        name: form.name.trim(),
        position: form.position.trim(),
        division: activeDivision,
        role: resolvedRole,
        supervisorUid: resolvedSupervisorUid,
        contractType: form.contractType,
        joinDate: form.joinDate,
        contractEnd: form.contractType === 'PKWTT' ? '2099-12-31' : form.contractEnd,
        phone: form.phone.trim(),
        address: form.address.trim(),
        baseSalary: parseMoney(form.baseSalary, 500_000_000),
        positionAllowance: parseMoney(form.positionAllowance, 200_000_000),
        mealTransportAllowance: parseMoney(form.mealTransportAllowance, 100_000_000),
        photoUrl: photoUrl || undefined,
        fullNameKtp: form.fullNameKtp.trim(),
        ktpNumber: sanitizeSixteenDigits(form.ktpNumber),
        kkNumber: sanitizeSixteenDigits(form.kkNumber),
        birthPlace: form.birthPlace.trim(),
        birthDate: form.birthDate,
        gender: form.gender,
        motherName: form.motherName.trim(),
        lastEducation: form.lastEducation,
        workRegion: form.workRegion.trim(),
        projectName: form.projectName.trim(),
        ptkpStatus: form.ptkpStatus,
        npwpNumber: sanitizeNpwpDigits(form.npwpNumber),
        ktpAddress: form.ktpAddress.trim(),
        maritalStatus: form.maritalStatus,
        childrenCount: form.childrenCount.trim() ? Math.trunc(Number(form.childrenCount)) : 0,
        bankName: form.bankName.trim(),
        bankAccountNumber: form.bankAccountNumber.replace(/[^0-9]/g, '').slice(0, 30),
        bankAccountName: form.bankAccountName.trim(),
        emergencyContactName: form.emergencyContactName.trim(),
        emergencyContactPhone: form.emergencyContactPhone.trim(),
      });

      if (!res.ok) {
        setFormError(res.error);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const docWarnings: string[] = [];
      if (ktpDocUrl) {
        try {
          await saveEmployeeDocument(res.employee.uid, 'ktp', ktpDocUrl);
        } catch {
          docWarnings.push('Scan KTP');
        }
      }
      if (kkDocUrl) {
        try {
          await saveEmployeeDocument(res.employee.uid, 'kk', kkDocUrl);
        } catch {
          docWarnings.push('Scan KK');
        }
      }

      if (docWarnings.length > 0) {
        onShowToast(
          `Karyawan ${res.employee.name} (${res.employee.nik}) dibuat, namun gagal mengunggah ${docWarnings.join(' & ')}. Unggah ulang lewat Detail Karyawan.`
        );
      }

      onCreated(res.employee);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setFormError(
        message && !message.startsWith('{')
          ? message
          : 'Gagal menyimpan data karyawan ke server. Periksa koneksi atau aturan akses lalu coba lagi.'
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const renderOptionalUpload = (
    target: 'photo' | EmployeeDocumentKind,
    title: string,
    description: string,
    current: string,
    onClear: () => void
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
                  void handleImagePick(target, file);
                }}
              />
            </label>
            {current && (
              <button
                type="button"
                disabled={busy}
                onClick={onClear}
                className="h-8 px-2.5 rounded-lg border border-rose-200 bg-rose-50 text-[11px] font-bold text-rose-700 inline-flex items-center gap-1.5 hover:bg-rose-100 disabled:opacity-60 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus</span>
              </button>
            )}
          </div>
        </div>
        {current ? (
          <img
            src={current}
            alt={title}
            className="w-full h-36 object-contain rounded-lg bg-white border border-slate-200"
          />
        ) : (
          <div className="w-full h-20 rounded-lg border border-dashed border-slate-300 bg-white text-[11px] text-slate-400 flex items-center justify-center gap-1.5">
            <ImagePlus className="w-4 h-4" />
            <span>Opsional — belum ada gambar</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
      <section className="rounded-3xl bg-[#0B2453] text-white p-4 sm:p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label={backLabel ?? (isSupervisorMode ? 'Kembali ke Panel Tim' : 'Kembali ke Data Karyawan')}
              className="h-9 w-9 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 inline-flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-[#F3CA62] inline-flex items-center gap-1.5">
                <UserPlus className="w-3.5 h-3.5" />
                <span>
                  {isSupervisorMode
                    ? 'Menu Supervisor • Tambah Anggota Tim'
                    : 'Menu Admin • Input Karyawan Baru'}
                </span>
              </p>
              <h2 className="text-lg sm:text-xl font-extrabold">
                {isSupervisorMode ? 'Tambah Anggota Tim Baru' : 'Registrasi Karyawan Lengkap'}
              </h2>
              <p className="text-xs text-white/75 mt-0.5">
                {isSupervisorMode
                  ? `Anggota baru otomatis masuk ke Divisi ${activeDivision} dengan Anda sebagai atasan langsung. Kolom data pribadi bersifat opsional dan dapat dilengkapi karyawan nanti.`
                  : 'Kolom bertanda * wajib diisi. Data identitas, kontak, keluarga, rekening bank, kontak darurat, PTKP, dan NPWP boleh dilengkapi menyusul. Input jadwal jaga tidak dilakukan di halaman ini.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onBack}
              className="h-10 px-4 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving || !activeDivision || (!isSupervisorMode && divisions.length === 0)}
              className="h-10 px-4 rounded-xl bg-[#C69214] hover:bg-[#a87a0c] text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan & Buat Akun'}</span>
            </button>
          </div>
        </div>
      </section>

      {formError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs sm:text-sm font-bold text-rose-800 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{formError}</span>
        </div>
      )}

      {!isSupervisorMode && divisions.length === 0 && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-bold text-amber-900"
        >
          Belum ada divisi terdaftar. Tambahkan divisi terlebih dahulu di tab Kelola Divisi.
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <div className="xl:col-span-2 space-y-4">
          <Section title="Akun Login &amp; Kepegawaian" hint="Tanpa input jadwal jaga">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="new-email" label="Email Aktif" error={errors.email}>
                <input
                  id="new-email"
                  type="email"
                  required
                  maxLength={120}
                  value={form.email}
                  onChange={(e) => setValue('email', e.target.value)}
                  className={errors.email ? inputErrorClass : inputClass}
                  placeholder="mis. budi@gmail.com"
                />
              </Field>
              <Field
                id="new-password"
                label="Kata Sandi Awal"
                hint="Minimal 8 karakter untuk login karyawan."
                error={errors.initialPassword}
              >
                <div className="relative">
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    maxLength={128}
                    value={form.initialPassword}
                    onChange={(e) => setValue('initialPassword', e.target.value)}
                    className={`${errors.initialPassword ? inputErrorClass : inputClass} pr-10`}
                    placeholder="Minimal 8 karakter"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-[#0B2453] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </Field>
              <Field id="new-name" label="Nama Lengkap Karyawan" error={errors.name}>
                <input
                  id="new-name"
                  type="text"
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setValue('name', e.target.value)}
                  className={errors.name ? inputErrorClass : inputClass}
                  placeholder="Nama tampilan di aplikasi"
                />
              </Field>
              <Field id="new-position" label="Jabatan / Posisi" error={errors.position}>
                <input
                  id="new-position"
                  type="text"
                  required
                  maxLength={80}
                  value={form.position}
                  onChange={(e) => setValue('position', e.target.value)}
                  className={errors.position ? inputErrorClass : inputClass}
                  placeholder="mis. Staff Operasional"
                />
              </Field>
              <Field
                id="new-division"
                label="Divisi"
                hint={isSupervisorMode ? 'Otomatis mengikuti divisi Anda.' : undefined}
                error={errors.division}
              >
                <select
                  id="new-division"
                  value={activeDivision}
                  disabled={isSupervisorMode}
                  onChange={(e) => handleDivisionChange(e.target.value as Division)}
                  className={`${errors.division ? selectErrorClass : selectClass} disabled:bg-slate-100 disabled:text-slate-600`}
                >
                  {availableDivisions.length === 0 ? (
                    <option value="">-- Belum ada divisi --</option>
                  ) : (
                    availableDivisions.map((div) => (
                      <option key={div} value={div}>
                        {div}
                      </option>
                    ))
                  )}
                </select>
              </Field>
              <Field
                id="new-role"
                label="Peran Akun"
                hint={isSupervisorMode ? 'Supervisor hanya dapat menambahkan akun Karyawan.' : undefined}
              >
                <select
                  id="new-role"
                  value={resolvedRole}
                  disabled={isSupervisorMode}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setForm((prev) => ({ ...prev, role: nextRole, supervisorUid: '' }));
                  }}
                  className={`${selectClass} disabled:bg-slate-100 disabled:text-slate-600`}
                >
                  <option value="employee">Karyawan</option>
                  {!isSupervisorMode && <option value="supervisor">Supervisor</option>}
                  {!isSupervisorMode && activeDivision === 'HRD' && (
                    <option value="hrd">Admin HRD</option>
                  )}
                </select>
              </Field>
              <Field
                id="new-supervisor"
                label="Atasan Langsung"
                required={false}
                hint={
                  isSupervisorMode
                    ? 'Otomatis diarahkan kepada Anda agar langsung terhubung ke tim Anda.'
                    : resolvedRole === 'employee'
                      ? 'Opsional; kosong berarti pengajuan langsung ke HRD.'
                      : 'Supervisor/HRD tidak memakai atasan langsung.'
                }
              >
                <select
                  id="new-supervisor"
                  value={resolvedSupervisorUid}
                  disabled={isSupervisorMode || resolvedRole !== 'employee'}
                  onChange={(e) => setValue('supervisorUid', e.target.value)}
                  className={`${selectClass} disabled:bg-slate-100 disabled:text-slate-600`}
                >
                  {isSupervisorMode && currentUser ? (
                    <option value={currentUser.uid}>
                      {currentUser.name} — {currentUser.position}
                    </option>
                  ) : (
                    <>
                      <option value="">Langsung ke HRD</option>
                      {supervisorCandidates.map((sup) => (
                        <option key={sup.uid} value={sup.uid}>
                          {sup.name} — {sup.position}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </Field>
              <Field id="new-contract-type" label="Jenis Kontrak">
                <select
                  id="new-contract-type"
                  value={form.contractType}
                  onChange={(e) =>
                    setValue('contractType', e.target.value as 'PKWT' | 'PKO' | 'PKWTT')
                  }
                  className={selectClass}
                >
                  <option value="PKWT">PKWT (Kontrak Waktu Tertentu)</option>
                  <option value="PKO">PKO (Perjanjian Kerja Operasional)</option>
                  <option value="PKWTT">PKWTT (Karyawan Tetap)</option>
                </select>
              </Field>
              <Field id="new-join-date" label="Tanggal Bergabung" error={errors.joinDate}>
                <input
                  id="new-join-date"
                  type="date"
                  required
                  value={form.joinDate}
                  onChange={(e) => setValue('joinDate', e.target.value)}
                  className={errors.joinDate ? inputErrorClass : inputClass}
                />
              </Field>
              {form.contractType === 'PKWTT' ? (
                <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                  Karyawan Tetap (<strong>PKWTT</strong>) tidak memerlukan tanggal berakhir kontrak.
                </div>
              ) : (
                <Field id="new-contract-end" label="Tanggal Berakhir Kontrak" error={errors.contractEnd}>
                  <input
                    id="new-contract-end"
                    type="date"
                    required
                    value={form.contractEnd}
                    onChange={(e) => setValue('contractEnd', e.target.value)}
                    className={errors.contractEnd ? inputErrorClass : inputClass}
                  />
                </Field>
              )}
            </div>
          </Section>

          <Section title="Identitas Lengkap Sesuai KTP &amp; Pajak" hint="Opsional — dapat dilengkapi nanti">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="new-fullname-ktp" className="text-xs font-bold text-slate-700">
                    Nama Lengkap Sesuai KTP (Opsional)
                  </label>
                  {form.name.trim() && form.fullNameKtp !== form.name && (
                    <button
                      type="button"
                      onClick={() => setValue('fullNameKtp', form.name.trim())}
                      className="text-[11px] font-bold text-[#0B2453] hover:text-[#C69214] cursor-pointer"
                    >
                      Samakan dengan Nama Karyawan
                    </button>
                  )}
                </div>
                <input
                  id="new-fullname-ktp"
                  type="text"
                  maxLength={100}
                  value={form.fullNameKtp}
                  onChange={(e) => setValue('fullNameKtp', e.target.value)}
                  className={errors.fullNameKtp ? inputErrorClass : inputClass}
                  placeholder="Opsional — dapat dilengkapi karyawan"
                />
                {errors.fullNameKtp && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600">
                    {errors.fullNameKtp}
                  </p>
                )}
              </div>

              <Field
                id="new-ktp"
                label="NIK KTP (Opsional)"
                required={false}
                hint="16 digit angka jika sudah tersedia."
                error={errors.ktpNumber}
              >
                <input
                  id="new-ktp"
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={form.ktpNumber}
                  onChange={(e) => setValue('ktpNumber', e.target.value.replace(/[^0-9]/g, ''))}
                  className={errors.ktpNumber ? inputErrorClass : inputClass}
                  placeholder="Opsional — 16 digit NIK KTP"
                />
              </Field>
              <Field
                id="new-kk"
                label="Nomor Kartu Keluarga / KK (Opsional)"
                required={false}
                hint="16 digit angka jika sudah tersedia."
                error={errors.kkNumber}
              >
                <input
                  id="new-kk"
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={form.kkNumber}
                  onChange={(e) => setValue('kkNumber', e.target.value.replace(/[^0-9]/g, ''))}
                  className={errors.kkNumber ? inputErrorClass : inputClass}
                  placeholder="Opsional — 16 digit Nomor KK"
                />
              </Field>
              <Field id="new-birthplace" label="Tempat Lahir (Opsional)" required={false} error={errors.birthPlace}>
                <input
                  id="new-birthplace"
                  type="text"
                  maxLength={80}
                  value={form.birthPlace}
                  onChange={(e) => setValue('birthPlace', e.target.value)}
                  className={errors.birthPlace ? inputErrorClass : inputClass}
                  placeholder="mis. Jakarta"
                />
              </Field>
              <Field
                id="new-birthdate"
                label="Tanggal Lahir (Opsional)"
                required={false}
                hint={age === null ? 'Usia dihitung otomatis.' : `Usia: ${age} tahun.`}
                error={errors.birthDate}
              >
                <input
                  id="new-birthdate"
                  type="date"
                  max={wibNow.isoDate}
                  value={form.birthDate}
                  onChange={(e) => setValue('birthDate', e.target.value)}
                  className={errors.birthDate ? inputErrorClass : inputClass}
                />
              </Field>
              <Field id="new-gender" label="Jenis Kelamin (Opsional)" required={false} error={errors.gender}>
                <select
                  id="new-gender"
                  value={form.gender}
                  onChange={(e) => setValue('gender', e.target.value as EmployeeGender | '')}
                  className={errors.gender ? selectErrorClass : selectClass}
                >
                  <option value="">-- Pilih jenis kelamin --</option>
                  {GENDERS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="new-mother" label="Nama Ibu Kandung (Opsional)" required={false} error={errors.motherName}>
                <input
                  id="new-mother"
                  type="text"
                  maxLength={100}
                  value={form.motherName}
                  onChange={(e) => setValue('motherName', e.target.value)}
                  className={errors.motherName ? inputErrorClass : inputClass}
                  placeholder="Nama lengkap ibu kandung"
                />
              </Field>
              <Field id="new-education" label="Pendidikan Terakhir (Opsional)" required={false} error={errors.lastEducation}>
                <select
                  id="new-education"
                  value={form.lastEducation}
                  onChange={(e) =>
                    setValue('lastEducation', e.target.value as EducationLevel | '')
                  }
                  className={errors.lastEducation ? selectErrorClass : selectClass}
                >
                  <option value="">-- Pilih pendidikan terakhir --</option>
                  {EDUCATION_LEVELS.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="new-region" label="Wilayah Penempatan (Opsional)" required={false} error={errors.workRegion}>
                <input
                  id="new-region"
                  type="text"
                  maxLength={80}
                  value={form.workRegion}
                  onChange={(e) => setValue('workRegion', e.target.value)}
                  className={errors.workRegion ? inputErrorClass : inputClass}
                  placeholder="mis. Jakarta Selatan"
                />
              </Field>
              <Field
                id="new-project"
                label="Nama Project (Opsional)"
                required={false}
                hint="Nama project / lokasi klien penempatan."
              >
                <input
                  id="new-project"
                  type="text"
                  maxLength={100}
                  value={form.projectName}
                  onChange={(e) => setValue('projectName', e.target.value)}
                  className={inputClass}
                  placeholder="mis. Project Nexa Titan"
                />
              </Field>
              <Field
                id="new-ptkp"
                label="Status PTKP (Opsional)"
                required={false}
                hint="Status pajak Penghasilan Tidak Kena Pajak."
                error={errors.ptkpStatus}
              >
                <select
                  id="new-ptkp"
                  value={form.ptkpStatus}
                  onChange={(e) => setValue('ptkpStatus', e.target.value as PtkpStatus | '')}
                  className={errors.ptkpStatus ? selectErrorClass : selectClass}
                >
                  <option value="">-- Pilih status PTKP --</option>
                  {PTKP_STATUSES.map((code) => (
                    <option key={code} value={code}>
                      {PTKP_LABELS[code]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                id="new-npwp"
                label="NPWP (Opsional)"
                required={false}
                hint="15 digit NPWP lama atau 16 digit NPWP/NIK baru."
                error={errors.npwpNumber}
              >
                <input
                  id="new-npwp"
                  type="text"
                  inputMode="numeric"
                  maxLength={16}
                  value={form.npwpNumber}
                  onChange={(e) => setValue('npwpNumber', e.target.value.replace(/[^0-9]/g, ''))}
                  className={errors.npwpNumber ? inputErrorClass : inputClass}
                  placeholder="15 atau 16 digit angka NPWP"
                />
              </Field>
            </div>
          </Section>

          <Section title="Kontak &amp; Domisili" hint="Opsional — dapat dilengkapi nanti">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="new-phone" label="Nomor HP / WhatsApp (Opsional)" required={false} error={errors.phone}>
                <input
                  id="new-phone"
                  type="tel"
                  maxLength={30}
                  value={form.phone}
                  onChange={(e) => setValue('phone', e.target.value)}
                  className={errors.phone ? inputErrorClass : inputClass}
                  placeholder="mis. 081234567890"
                />
              </Field>
              <Field id="new-domicile" label="Alamat Domisili Saat Ini (Opsional)" required={false} error={errors.address}>
                <textarea
                  id="new-domicile"
                  rows={3}
                  maxLength={240}
                  value={form.address}
                  onChange={(e) => setValue('address', e.target.value)}
                  className={`w-full rounded-xl border bg-white p-3 text-sm focus:outline-none ${
                    errors.address
                      ? 'border-rose-400 bg-rose-50/40 focus:border-rose-600'
                      : 'border-slate-300 focus:border-[#0B2453]'
                  }`}
                  placeholder="Alamat tempat tinggal sekarang"
                />
              </Field>
              <div className="sm:col-span-2">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="new-ktpaddress" className="text-xs font-bold text-slate-700">
                    Alamat Lengkap Sesuai KTP (Opsional)
                  </label>
                  {form.address.trim() && form.ktpAddress !== form.address && (
                    <button
                      type="button"
                      onClick={() => setValue('ktpAddress', form.address.trim())}
                      className="text-[11px] font-bold text-[#0B2453] hover:text-[#C69214] cursor-pointer"
                    >
                      Salin dari Alamat Domisili
                    </button>
                  )}
                </div>
                <textarea
                  id="new-ktpaddress"
                  rows={3}
                  maxLength={240}
                  value={form.ktpAddress}
                  onChange={(e) => setValue('ktpAddress', e.target.value)}
                  className={`w-full rounded-xl border bg-white p-3 text-sm focus:outline-none ${
                    errors.ktpAddress
                      ? 'border-rose-400 bg-rose-50/40 focus:border-rose-600'
                      : 'border-slate-300 focus:border-[#0B2453]'
                  }`}
                  placeholder="Opsional — dapat dilengkapi karyawan"
                />
                {errors.ktpAddress && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600">
                    {errors.ktpAddress}
                  </p>
                )}
              </div>
            </div>
          </Section>

          <Section title="Keluarga" hint="Opsional — dapat dilengkapi nanti">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="new-marital" label="Status Pernikahan (Opsional)" required={false} error={errors.maritalStatus}>
                <select
                  id="new-marital"
                  value={form.maritalStatus}
                  onChange={(e) =>
                    setValue('maritalStatus', e.target.value as MaritalStatus | '')
                  }
                  className={errors.maritalStatus ? selectErrorClass : selectClass}
                >
                  <option value="">-- Pilih status pernikahan --</option>
                  {MARITAL_STATUSES.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                id="new-children"
                label="Jumlah Anak (Opsional)"
                required={false}
                hint="Isi 0 jika belum memiliki anak (0 sampai 20)."
                error={errors.childrenCount}
              >
                <input
                  id="new-children"
                  type="number"
                  min={0}
                  max={20}
                  step={1}
                  value={form.childrenCount}
                  onChange={(e) => setValue('childrenCount', e.target.value)}
                  className={errors.childrenCount ? inputErrorClass : inputClass}
                />
              </Field>
            </div>
          </Section>

          <Section title="Rekening Bank" hint="Opsional — dapat dilengkapi nanti">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field id="new-bank" label="Nama Bank (Opsional)" required={false} error={errors.bankName}>
                <input
                  id="new-bank"
                  type="text"
                  maxLength={60}
                  list="new-bank-options"
                  value={form.bankName}
                  onChange={(e) => setValue('bankName', e.target.value)}
                  className={errors.bankName ? inputErrorClass : inputClass}
                  placeholder="mis. BCA"
                />
                <datalist id="new-bank-options">
                  {BANK_SUGGESTIONS.map((bank) => (
                    <option key={bank} value={bank} />
                  ))}
                </datalist>
              </Field>
              <Field id="new-account" label="Nomor Rekening (Opsional)" required={false} error={errors.bankAccountNumber}>
                <input
                  id="new-account"
                  type="text"
                  inputMode="numeric"
                  maxLength={30}
                  value={form.bankAccountNumber}
                  onChange={(e) =>
                    setValue('bankAccountNumber', e.target.value.replace(/[^0-9]/g, ''))
                  }
                  className={errors.bankAccountNumber ? inputErrorClass : inputClass}
                  placeholder="Hanya angka"
                />
              </Field>
              <Field
                id="new-account-name"
                label="Atas Nama Rekening (Opsional)"
                required={false}
                error={errors.bankAccountName}
              >
                <input
                  id="new-account-name"
                  type="text"
                  maxLength={100}
                  value={form.bankAccountName}
                  onChange={(e) => setValue('bankAccountName', e.target.value)}
                  className={errors.bankAccountName ? inputErrorClass : inputClass}
                  placeholder="Sesuai buku tabungan"
                />
              </Field>
            </div>
          </Section>

          <Section title="Kontak Darurat" hint="Opsional — dapat dilengkapi nanti">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field
                id="new-emergency-name"
                label="Nama Kontak Darurat (Opsional)"
                required={false}
                error={errors.emergencyContactName}
              >
                <input
                  id="new-emergency-name"
                  type="text"
                  maxLength={100}
                  value={form.emergencyContactName}
                  onChange={(e) => setValue('emergencyContactName', e.target.value)}
                  className={errors.emergencyContactName ? inputErrorClass : inputClass}
                  placeholder="Nama keluarga/kerabat"
                />
              </Field>
              <Field
                id="new-emergency-phone"
                label="Nomor Telepon Darurat (Opsional)"
                required={false}
                error={errors.emergencyContactPhone}
              >
                <input
                  id="new-emergency-phone"
                  type="tel"
                  maxLength={30}
                  value={form.emergencyContactPhone}
                  onChange={(e) => setValue('emergencyContactPhone', e.target.value)}
                  className={errors.emergencyContactPhone ? inputErrorClass : inputClass}
                  placeholder="mis. 081234567890"
                />
              </Field>
            </div>
          </Section>

          {isSupervisorMode ? (
            <Section title="Kompensasi &amp; Slip Gaji" hint="Dikelola Admin HRD">
              <p className="text-xs text-slate-600 leading-relaxed rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                Komponen gaji pokok dan tunjangan otomatis memakai standar bawaan Divisi{' '}
                <strong>{activeDivision}</strong> dan dapat disesuaikan kapan saja oleh Admin HRD.
              </p>
            </Section>
          ) : (
            <Section title="Kompensasi &amp; Slip Gaji" hint="Bawaan divisi, opsional">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Field
                  id="new-base-salary"
                  label="Gaji Pokok (Rp)"
                  required={false}
                  hint={formatRupiah(Number(form.baseSalary.replace(/[^0-9]/g, '') || 0))}
                  error={errors.baseSalary}
                >
                  <input
                    id="new-base-salary"
                    type="text"
                    inputMode="numeric"
                    value={formatThousands(form.baseSalary)}
                    onChange={(e) => setValue('baseSalary', e.target.value.replace(/[^0-9]/g, ''))}
                    className={`${errors.baseSalary ? inputErrorClass : inputClass} font-mono font-bold`}
                  />
                </Field>
                <Field
                  id="new-position-allowance"
                  label="Tunjangan Jabatan (Rp)"
                  required={false}
                  hint={formatRupiah(Number(form.positionAllowance.replace(/[^0-9]/g, '') || 0))}
                  error={errors.positionAllowance}
                >
                  <input
                    id="new-position-allowance"
                    type="text"
                    inputMode="numeric"
                    value={formatThousands(form.positionAllowance)}
                    onChange={(e) =>
                      setValue('positionAllowance', e.target.value.replace(/[^0-9]/g, ''))
                    }
                    className={`${errors.positionAllowance ? inputErrorClass : inputClass} font-mono font-bold`}
                  />
                </Field>
                <Field
                  id="new-meal-allowance"
                  label="Tunjangan Makan &amp; Transport (Rp)"
                  required={false}
                  hint={formatRupiah(
                    Number(form.mealTransportAllowance.replace(/[^0-9]/g, '') || 0)
                  )}
                  error={errors.mealTransportAllowance}
                >
                  <input
                    id="new-meal-allowance"
                    type="text"
                    inputMode="numeric"
                    value={formatThousands(form.mealTransportAllowance)}
                    onChange={(e) =>
                      setValue('mealTransportAllowance', e.target.value.replace(/[^0-9]/g, ''))
                    }
                    className={`${errors.mealTransportAllowance ? inputErrorClass : inputClass} font-mono font-bold`}
                  />
                </Field>
              </div>
            </Section>
          )}
        </div>

        <div className="space-y-4">
          <Section title="Dokumen Gambar" hint="Opsional saat registrasi">
            <div className="space-y-3">
              {renderOptionalUpload(
                'photo',
                'Foto Profil',
                'Tampil di kartu karyawan, maks. 2 MB.',
                photoUrl,
                () => setPhotoUrl('')
              )}
              {renderOptionalUpload(
                'ktp',
                'Scan KTP',
                'Terbaca jelas, maks. 2 MB.',
                ktpDocUrl,
                () => setKtpDocUrl('')
              )}
              {renderOptionalUpload(
                'kk',
                'Scan KK',
                'Terbaca jelas, maks. 2 MB.',
                kkDocUrl,
                () => setKkDocUrl('')
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500 rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-start gap-2">
              <IdCard className="w-4 h-4 shrink-0 mt-0.5 text-slate-400" />
              <span>
                Upload foto profil, scan KTP, dan scan KK tidak wajib diisi oleh admin saat input
                karyawan baru. Masing-masing karyawan wajib mengunggah KTP &amp; KK melalui menu
                Pengaturan dan menunggu validasi Admin HRD sebelum dapat melakukan presensi.
              </span>
            </p>
          </Section>
        </div>
      </div>

      <div className="sticky bottom-3 z-20 rounded-2xl border border-slate-200 bg-white/95 backdrop-blur p-3 flex items-center justify-between gap-3 shadow-lg">
        <p className="hidden sm:block text-[11px] text-slate-500">
          Kolom bertanda <span className="text-rose-600 font-bold">*</span> wajib diisi semua. NIK
          karyawan dibuat otomatis berdasarkan divisi.
        </p>
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onBack}
            className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving || !activeDivision || (!isSupervisorMode && divisions.length === 0)}
            className="h-10 px-4 rounded-xl bg-[#0B2453] text-white text-xs font-bold hover:bg-[#163A7A] disabled:opacity-60 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan &amp; Buat Akun'}</span>
          </button>
        </div>
      </div>
    </form>
  );
}
