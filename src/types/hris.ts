export type UserRole = 'hrd' | 'supervisor' | 'employee';

export type StandardDivision = 'HRD' | 'Security' | 'Cleaning Service' | 'Operasional' | 'Keuangan';
export type Division = StandardDivision | string;

/** Kode shift bawaan aplikasi. */
export type BuiltinShiftCode = 'REGULER' | 'PAGI' | 'SIANG' | 'MALAM' | 'SECURITY24';

/**
 * Kode shift yang tersimpan di dokumen karyawan/jadwal/absensi: shift bawaan atau shift
 * buatan HRD pada katalog shift. Kode selalu huruf kapital/angka/underscore maks. 16
 * karakter supaya `isValidShift` di firestore.rules tetap bisa memeriksanya.
 */
export type ShiftCode = BuiltinShiftCode | (string & {});

/** Komponen tanggal & waktu WIB (UTC+7) yang dipakai seluruh modul absensi dan jadwal. */
export interface WibComponents {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
  hours: number;
  minutes: number;
  seconds: number;
  timeFull: string;
  timeShort: string;
  isoDate: string;
  fullIndonesianDate: string;
  periodKey: string;
  periodLabel: string;
}

export interface ShiftTemplate {
  code: ShiftCode;
  name: string;
  label: string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  /** Toleransi keterlambatan absen masuk (menit setelah jam masuk). */
  toleranceMinutes: number;
  /** Toleransi absen pulang: berapa menit sebelum jam pulang absen sudah dibuka. */
  earlyOutMinutes: number;
  /** Toleransi batas waktu pulang: berapa menit setelah jam pulang absen masih diterima. */
  lateOutMinutes: number;
  /** true = shift buatan HRD pada katalog (bisa diubah/dihapus), false/undefined = bawaan. */
  custom?: boolean;
  /**
   * true = shift sudah "dihapus" HRD tetapi barisnya sengaja dipertahankan agar absensi,
   * jadwal, dan slip gaji lama tetap punya jam kerjanya. Hilang dari katalog & pilihan
   * divisi, dan bisa dipulihkan kapan saja.
   */
  hidden?: boolean;
}

/** Isian form "Tambah/Ubah Shift" pada halaman Kelola Divisi. */
export interface ShiftTemplateInput {
  name: string;
  startTime: string;
  endTime: string;
  toleranceMinutes: number;
  /** Kosong = pakai bawaan 15 menit (data lama yang belum menyimpan nilai ini). */
  earlyOutMinutes?: number;
  /** Kosong = pakai bawaan 15 menit (data lama yang belum menyimpan nilai ini). */
  lateOutMinutes?: number;
}

/** Jam masuk/pulang khusus divisi untuk satu shift (HH:mm). */
export interface DivisionShiftTime {
  startTime: string;
  endTime: string;
}

/**
 * Toleransi waktu absensi satu shift (dalam menit):
 * - earlyInMinutes: absen masuk dibuka sejak berapa menit sebelum jam masuk.
 * - lateInMinutes: keterlambatan yang masih dianggap tepat waktu (setelah jam masuk).
 * - earlyOutMinutes: absen pulang dibuka sejak berapa menit sebelum jam pulang.
 * - lateOutMinutes: batas waktu absen pulang setelah jam pulang (menit).
 */
export interface ShiftTolerance {
  earlyInMinutes: number;
  lateInMinutes: number;
  earlyOutMinutes: number;
  lateOutMinutes: number;
}

/**
 * Aturan jam kerja per divisi: daftar shift yang boleh dipakai, shift bawaan,
 * serta total jam kerja terjadwal per shift. Dipakai untuk penjadwalan karyawan
 * (mis. Security 24 jam, Cleaning Service hanya sampai sore). HRD juga dapat
 * mengubah jam masuk/pulang tiap shift untuk divisi ini (shiftTimes).
 */
export interface DivisionShiftRule {
  division: Division;
  /** Shift yang tersedia untuk divisi ini (urut sesuai tampilan). */
  allowedShiftCodes: ShiftCode[];
  /** Shift bawaan saat karyawan divisi ini ditambahkan. */
  defaultShiftCode: ShiftCode;
  /**
   * Jam masuk/pulang khusus divisi ini per shift. Shift yang tidak diisi
   * (atau jamnya tidak valid) memakai jam bawaan SHIFT_TEMPLATES.
   */
  shiftTimes?: Partial<Record<ShiftCode, DivisionShiftTime>>;
  /**
   * Toleransi absensi khusus divisi ini per shift (menit). Shift yang tidak
   * diisi memakai toleransi bawaan (masuk awal 60 menit, terlambat 10/15 menit,
   * pulang awal 15 menit, telat pulang 15 menit).
   */
  shiftTolerances?: Partial<Record<ShiftCode, ShiftTolerance>>;
  /** true/undefined = divisi diperbolehkan mengajukan tukar shift; false = dinonaktifkan oleh HRD. */
  allowShiftSwap?: boolean;
  updatedAt?: string;
}

export type EmployeeGender = 'Laki-laki' | 'Perempuan';

/** Status perkawinan pada form Data Karyawan (dipakai bersama jumlah anak). */
export type MaritalStatus = 'Belum Menikah' | 'Menikah' | 'Cerai Hidup' | 'Cerai Mati';

export type EducationLevel = 'SD' | 'SMP' | 'SMA/SMK' | 'D3' | 'S1' | 'S2' | 'S3';
export type PtkpStatus = 'TK/0' | 'TK/1' | 'TK/2' | 'TK/3' | 'K/0' | 'K/1' | 'K/2' | 'K/3';

/** Cara menetapkan PTKP: `otomatis` (turunan status pernikahan + tanggungan) atau manual. */
export type PtkpScheme = 'otomatis' | 'K' | 'TK' | 'MT';

/** Status pegawai untuk pemilihan metode PPh 21 bulanan. */
export type TaxEmploymentStatus = 'tetap' | 'tidak_tetap' | 'bukan_pegawai';

/** Metode pemotongan PPh 21: TER bulanan (pegawai tetap) atau tarif Pasal 17. */
export type Pph21Method = 'ter' | 'pasal17';

export const MARITAL_STATUSES: MaritalStatus[] = [
  'Belum Menikah',
  'Menikah',
  'Cerai Hidup',
  'Cerai Mati',
];

export const EDUCATION_LEVELS: EducationLevel[] = ['SD', 'SMP', 'SMA/SMK', 'D3', 'S1', 'S2', 'S3'];

export const GENDERS: EmployeeGender[] = ['Laki-laki', 'Perempuan'];
export const PTKP_STATUSES: PtkpStatus[] = [
  'TK/0',
  'TK/1',
  'TK/2',
  'TK/3',
  'K/0',
  'K/1',
  'K/2',
  'K/3',
];
export const PTKP_LABELS: Record<PtkpStatus, string> = {
  'TK/0': 'TK/0 — Tidak Kawin, 0 Tanggungan',
  'TK/1': 'TK/1 — Tidak Kawin, 1 Tanggungan',
  'TK/2': 'TK/2 — Tidak Kawin, 2 Tanggungan',
  'TK/3': 'TK/3 — Tidak Kawin, 3 Tanggungan',
  'K/0': 'K/0 — Kawin, 0 Tanggungan',
  'K/1': 'K/1 — Kawin, 1 Tanggungan',
  'K/2': 'K/2 — Kawin, 2 Tanggungan',
  'K/3': 'K/3 — Kawin, 3 Tanggungan',
};

/** Label peran pengguna untuk seluruh tampilan (badge, toast, tabel). */
export const ROLE_LABELS: Record<UserRole, string> = {
  hrd: 'Admin HRD',
  supervisor: 'Supervisor',
  employee: 'Karyawan',
};

/**
 * Data pribadi kepegawaian yang diisi Admin HRD pada modal Detail Karyawan.
 * Disimpan di koleksi terpisah `/employeeProfiles/{uid}` (bukan kolom `/employees`),
 * lalu digabungkan ke objek Employee saat data dimuat supaya UI cukup membaca `employee.*`.
 * Semua opsional: dokumen lama belum memilikinya ('' / angka 0 = belum diisi).
 */
export interface EmployeePersonalData {
  /** NIK pada KTP: 16 digit angka; '' bila belum diisi. */
  ktpNumber?: string;
  /** Nomor Kartu Keluarga: 16 digit angka; '' bila belum diisi. */
  kkNumber?: string;
  /** Nama lengkap persis seperti tercetak di KTP. */
  fullNameKtp?: string;
  birthPlace?: string;
  /** Tanggal lahir YYYY-MM-DD; usia dihitung dari sini, tidak disimpan. */
  birthDate?: string;
  /** Alamat lengkap sesuai KTP. */
  ktpAddress?: string;
  gender?: EmployeeGender | '';
  /** Nama ibu kandung (syarat administrasi BPJS/kepegawaian). */
  motherName?: string;
  /** Wilayah penempatan kerja, mis. "Jakarta Selatan". */
  workRegion?: string;
  /** Nama project penempatan karyawan, mis. "Project Nexa Titan". */
  projectName?: string;
  maritalStatus?: MaritalStatus | '';
  /** Jumlah anak yang dimiliki; `null` = belum diisi HRD (0 = benar-benar tanpa anak). */
  childrenCount?: number | null;
  /** Jumlah tanggungan keluarga selain anak (orang tua/adik yang ditanggung). */
  dependentsOthers?: number;
  /** Kapan data keluarga (status pernikahan + tanggungan) dikonfirmasi HRD (stamp WIB). */
  familyVerifiedAt?: string;
  /** Skema PTKP yang dipakai (`otomatis` = turunan status pernikahan + tanggungan). */
  ptkpScheme?: PtkpScheme;
  /** Status pegawai untuk memilih metode PPh 21 (TER bulanan atau Pasal 17). */
  taxEmploymentStatus?: TaxEmploymentStatus;
  bankName?: string;
  bankAccountNumber?: string;
  bankAccountName?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  lastEducation?: EducationLevel | '';
  /** Status Penghasilan Tidak Kena Pajak (PTKP), mis. TK/0, K/1. */
  ptkpStatus?: PtkpStatus | '';
  /** Nomor Pokok Wajib Pajak: 15 atau 16 digit angka; '' bila belum diisi. */
  npwpNumber?: string;
}

/**
 * Dokumen `/employeeProfiles/{uid}`: PII karyawan yang hanya ditulis Admin HRD.
 * `updatedAt` diisi serverTimestamp saat menyimpan.
 */
export interface EmployeeProfile extends EmployeePersonalData {
  uid: string;
  updatedAt?: string;
}

/** Kolom `employees` dan `employeeProfiles` yang boleh ditulis Admin HRD (modal Detail & Ubah karyawan). */
export type HrdEditableEmployeeFields = EmployeePersonalData &
  Pick<
    Employee,
    | 'name'
    | 'phone'
    | 'address'
    | 'position'
    | 'division'
    | 'role'
    | 'shiftCode'
    | 'supervisorUid'
    | 'active'
    | 'attendanceExempt'
    | 'photoUrl'
    | 'joinDate'
    | 'contractType'
    | 'contractEnd'
    | 'contractSigned'
    | 'contractSignedAt'
    | 'baseSalary'
    | 'leaveQuota'
  >;

/**
 * Jenis dokumen karyawan (satu dokumen tersimpan per jenis).
 * `ktp` dan `kk` berupa foto terkompresi; `ijazah`, `sertifikat`, dan `lainnya`
 * boleh PDF/Word/Excel yang disimpan di Cloudflare R2 sebagai object key.
 */
export type EmployeeDocumentKind = 'ktp' | 'kk' | 'ijazah' | 'sertifikat' | 'lainnya';

/** Status validasi dokumen KTP/KK oleh Admin HRD. */
export type DocumentValidationStatus = 'Menunggu' | 'Valid' | 'Ditolak';

export interface EmployeeDocumentValidationMeta {
  validationStatus: DocumentValidationStatus;
  validationNotes?: string;
  validatedBy?: string;
  validatedAt?: string;
}

export interface Employee extends EmployeePersonalData {
  uid: string;
  nik: string;
  name: string;
  position: string;
  division: Division;
  role: UserRole;
  /** uid atasan langsung (role 'supervisor' pada divisi yang sama); '' bila tanpa atasan. */
  supervisorUid?: string;
  shiftCode: ShiftCode;
  email: string;
  phone: string;
  address: string;
  joinDate: string; // YYYY-MM-DD
  contractType: 'PKWT' | 'PKO' | 'PKWTT';
  contractEnd: string; // YYYY-MM-DD
  contractSigned: boolean;
  contractSignedAt: string;
  baseSalary: number;
  /**
   * Kolom tunjangan lama (sebelum ada `payslip_components`). Masih dibaca sebagai
   * tunjangan tetap sampai migrasi `06-migrate-allowances-to-components.sql`
   * dijalankan — kalau tidak dibaca, tunjangan karyawan tidak pernah masuk slip.
   */
  positionAllowance?: number;
  mealTransportAllowance?: number;
  leaveQuota: number;
  active: boolean;
  /**
   * true = karyawan ini tidak diwajibkan presensi (bebas absen), mis. Admin HRD
   * atau staf kantor. Menu Presensi disembunyikan dan gaji dibayar penuh.
   */
  attendanceExempt?: boolean;
  /**
   * Foto profil persegi (data URL hasil crop 1:1, mis. `data:image/jpeg;base64,...`).
   * Diperbarui oleh pemilik akun lewat menu Pengaturan; '' bila belum diatur.
   */
  photoUrl?: string;
}

/** Template PKO/PKWT/PKWTT buatan HRD yang dapat disebarkan ke banyak karyawan. */
export interface ContractTemplate {
  id: string;
  title: string;
  contractType: Employee['contractType'];
  contractNumber: string;
  introText: string;
  clauses: string[];
  notes: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** Input pembuatan/perubahan template; `id` kosong berarti template baru. */
export type ContractTemplateInput = Omit<
  ContractTemplate,
  'id' | 'createdBy' | 'createdAt' | 'updatedAt'
> & { id?: string };

/**
 * Konten surat dan pasal-pasal perjanjian kerja (PKO/PKWT/PKWTT) per karyawan.
 * Bila dokumen berasal dari template HRD, `templateId`/`templateTitle` ikut dicatat.
 * `signatureDataUrl` adalah coretan tanda tangan (PNG Data URL) dan `consentAt`
 * menandai tombol "Saya Sudah Membaca dan Setuju" ditekan saat menandatangani.
 */
export type ContractScanReviewStatus = 'Belum' | 'Menunggu' | 'Valid' | 'Ditolak';

export interface EmployeeContractDocument {
  uid: string;
  contractNumber: string;
  introText: string;
  clauses: string[];
  notes: string;
  templateId?: string;
  templateTitle?: string;
  contractType?: Employee['contractType'];
  assignedAt?: string;
  assignedBy?: string;
  signatureDataUrl?: string;
  consentAt?: string;
  signedAt?: string;
  /** Object key Cloudflare R2 (`contracts/<uid>/...`) hasil pindaian kontrak bertanda tangan basah & bermaterai. */
  signedScanUrl?: string;
  /** Waktu hasil pindaian diunggah ("YYYY-MM-DD HH:mm WIB"). */
  signedScanUploadedAt?: string;
  /** Status verifikasi HRD atas hasil pindaian. */
  signedScanReviewStatus?: ContractScanReviewStatus;
  /** Alasan HRD bila hasil pindaian ditolak (maks. 300 karakter). */
  signedScanReviewNotes?: string;
  /** Nama Admin HRD yang memverifikasi hasil pindaian. */
  signedScanReviewedBy?: string;
  /** Waktu Admin HRD memverifikasi hasil pindaian. */
  signedScanReviewedAt?: string;
  /** Aktor pengunggah hasil pindaian: Karyawan atau Admin HRD. */
  signedScanUploadedBy?: string;
  updatedAt?: string;
}

export interface AttendanceRecord {
  id: string;
  uid: string;
  nik: string;
  employeeName: string;
  division: Division;
  date: string; // YYYY-MM-DD (WIB)
  shiftCode: ShiftCode;
  clockInTime: string; // HH:mm:ss
  clockInPhotoVerified: boolean;
  clockInLat: number;
  clockInLng: number;
  clockInAddress: string;
  clockInDistanceMeters: number;
  lateMinutes: number;
  clockOutTime: string; // HH:mm:ss or ''
  clockOutPhotoVerified: boolean;
  clockOutLat: number;
  clockOutLng: number;
  clockOutAddress: string;
  workMinutes: number;
  status: 'Tepat Waktu' | 'Terlambat' | 'Selesai' | 'Belum Pulang';
  /** Atasan langsung saat absen dicatat (untuk scoping baca supervisor). */
  supervisorUid?: string;
  /** Foto selfie absensi (data URL / thumbnail) */
  clockInPhotoUrl?: string;
  clockOutPhotoUrl?: string;
  /** Validasi kehadiran oleh HRD / Admin */
  adminValidationStatus?: 'Menunggu' | 'Valid' | 'Ditolak';
  adminValidationNotes?: string;
  validatedBy?: string;
  validatedAt?: string;
}

export type ApprovalStatus = 'Menunggu' | 'Disetujui' | 'Ditolak';

export interface LeaveRequest {
  id: string;
  uid: string;
  nik: string;
  employeeName: string;
  division: Division;
  /** uid atasan langsung pengaju; '' bila diajukan tanpa atasan (langsung ke HRD). */
  supervisorUid?: string;
  type: 'Cuti Tahunan' | 'Izin Sakit' | 'Izin Khusus' | 'Izin Pribadi';
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: ApprovalStatus;
  createdLabel: string;
  reviewedBy: string;
  /** Tahap validasi supervisor & HRD */
  supervisorStatus?: ApprovalStatus;
  supervisorReviewedBy?: string;
  supervisorReviewedAt?: string;
  hrdStatus?: ApprovalStatus;
  hrdReviewedBy?: string;
  /** Gambar lampiran (surat dokter / bukti izin), data URL JPEG atau object key Cloudflare R2. */
  attachmentUrl?: string;
  /** UID rekan/backup pengganti saat izin/cuti (otomatis dari jadwal atau pilihan divisi). */
  backupUid?: string;
  /** Nama orang pengganti/backup saat izin/cuti. */
  backupName?: string;
  /** true bila pengganti sudah langsung diaktifkan (mis. Izin Sakit atau setelah disetujui). */
  backupActivated?: boolean;
  hrdReviewedAt?: string;
}

export type ReportType = 'gambar' | 'dokumen' | 'pesan' | 'semua';
export type TodoStatus = 'Belum Dikerjakan' | 'Sedang Dikerjakan' | 'Menunggu Review' | 'Selesai' | 'Ditolak';

export interface TodoTask {
  id: string;
  title: string;
  description: string;
  assignedToUid: string;
  assignedToName: string;
  assignedToDivision: Division;
  supervisorUid?: string;
  assignedByUid: string;
  assignedByName: string;
  assignedByRole: UserRole;
  dueDate: string; // YYYY-MM-DD
  /** Format laporan yang diminta (kompatibilitas lama: satu format). */
  reportTypeRequired: ReportType; // 'gambar' | 'dokumen' | 'pesan' | 'semua'
  /** Format laporan yang diwajibkan; bisa lebih dari satu (mis. gambar + dokumen). */
  reportTypes?: ReportType[];
  status: TodoStatus;
  createdAt: string;
  // Laporan pengerjaan oleh penanggung jawab
  reportText?: string;
  /** Bukti gambar/foto (data URL) beserta nama file. */
  reportPhotoName?: string;
  reportPhotoUrl?: string;
  /** Bukti dokumen/berkas (data URL) beserta nama file. */
  reportDocumentName?: string;
  reportDocumentUrl?: string;
  submittedAt?: string;
  reviewNotes?: string;
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface OvertimeRequest {
  id: string;
  uid: string;
  nik: string;
  employeeName: string;
  division: Division;
  /** uid atasan langsung pengaju; '' bila diajukan tanpa atasan (langsung ke HRD). */
  supervisorUid?: string;
  date: string;
  startTime: string;
  endTime: string;
  hours: number;
  estimatedPay: number;
  reason: string;
  status: ApprovalStatus;
  createdLabel: string;
  /** Tahap validasi atasan langsung (supervisor) & HRD */
  supervisorStatus?: ApprovalStatus;
  supervisorReviewedBy?: string;
  supervisorReviewedAt?: string;
  hrdStatus?: ApprovalStatus;
  hrdReviewedBy?: string;
  hrdReviewedAt?: string;
  reviewedBy: string;
}

export interface ShiftSwapRequest {
  id: string;
  uid: string;
  nik: string;
  employeeName: string;
  division: Division;
  /** uid atasan langsung pengaju; '' bila diajukan tanpa atasan (langsung ke HRD). */
  supervisorUid?: string;
  date: string;
  fromShift: ShiftCode;
  toShift: ShiftCode;
  reason: string;
  status: ApprovalStatus;
  createdLabel: string;
  reviewedBy: string;
  /** UID rekan staf yang diajak tukar shift */
  targetUid?: string;
  /** Nama rekan staf yang diajak tukar */
  targetEmployeeName?: string;
  /** Shift rekan staf yang ditukar */
  targetShiftCode?: ShiftCode;
  /** Persetujuan tahap 1: respon dari rekan yang diajak tukar */
  peerStatus?: 'Menunggu' | 'Disetujui' | 'Ditolak';
  peerReviewedAt?: string;
  /** Persetujuan tahap 2: respon atasan */
  supervisorStatus?: ApprovalStatus;
  hrdStatus?: ApprovalStatus;
}

export interface ExitClearanceItem {
  department: 'HRD' | 'Operasional' | 'IT & Aset' | 'Keuangan';
  task: string;
  cleared: boolean;
}

/** Status fisik barang inventaris yang dipegang karyawan. */
export type EmployeeInventoryStatus = 'Dipegang' | 'Dikembalikan' | 'Hilang' | 'Rusak';

/** Kondisi barang saat diserahkan pertama kali. */
export type InventoryCondition = 'Baik' | 'Rusak Ringan' | 'Rusak Berat';

/** Master jenis barang inventaris (dibuat/diubah HRD). */
export interface InventoryItem {
  id: string;
  name: string;
  category: string;
  unit: string;
  /** true = wajib dikembalikan saat karyawan keluar. */
  requiresReturn: boolean;
  active: boolean;
  notes: string;
  createdBy?: string;
  createdLabel?: string;
}

/**
 * Satu baris barang yang diserahkan ke karyawan. Nama/kategori/satuan/flag
 * kembali disalin dari master saat serah terima agar riwayat tetap utuh bila
 * master diubah atau dihapus.
 */
export interface EmployeeInventory {
  id: string;
  uid: string;
  nik: string;
  employeeName: string;
  itemId: string;
  itemName: string;
  category: string;
  unit: string;
  requiresReturn: boolean;
  quantity: number;
  issuedDate: string;
  condition: InventoryCondition;
  status: EmployeeInventoryStatus;
  returnedAt: string;
  notes: string;
  recordedBy: string;
  createdLabel: string;
}

/** Snapshot barang pada satu pengajuan Exit Clearance. */
export interface ExitClearanceAsset {
  inventoryId: string;
  itemName: string;
  category: string;
  unit: string;
  quantity: number;
  requiresReturn: boolean;
  status: EmployeeInventoryStatus;
  checkedAt: string;
  checkedBy: string;
  note: string;
}

export interface ExitClearanceRequest {
  id: string;
  uid: string;
  nik: string;
  employeeName: string;
  position: string;
  division: Division;
  /** uid atasan langsung pengaju; '' bila diajukan tanpa atasan (langsung ke HRD). */
  supervisorUid?: string;
  lastWorkingDate: string;
  reason: string;
  checklist: ExitClearanceItem[];
  /** Barang inventaris yang harus dikembalikan sebelum finalisasi. */
  assets: ExitClearanceAsset[];
  status: ApprovalStatus;
  createdLabel: string;
  reviewedBy: string;
}

export interface ScheduleEntry {
  id: string;
  uid: string;
  nik: string;
  date: string; // YYYY-MM-DD
  shiftCode: ShiftCode;
  location: string;
  notes: string;
  patrolCompleted: boolean;
  /** UID atasan langsung (supervisor) pemilik jadwal; kosong jika langsung ke HRD. */
  supervisorUid?: string;
  /** true = petugas cadangan / backup; false/undefined = petugas jaga utama */
  isBackup?: boolean;
  /** UID staf yang digantikan apabila backup ini diaktifkan karena cuti/izin */
  replacedUid?: string;
  /** Nama staf yang digantikan */
  replacedName?: string;
}

export interface PayslipBreakdown {
  periodLabel: string;
  periodKey: string; // YYYY-MM
  /** Rentang tanggal aktual perhitungan slip (mis. "18 Agu 2026 – 17 Sep 2026"). */
  periodRangeLabel?: string;
  periodStartDate?: string;
  periodEndDate?: string;
  /** Target gaji pokok bulanan (untuk workDaysTarget hari kerja). */
  baseSalary: number;
  /** Total komponen tunjangan (earning) yang berlaku untuk karyawan ini bulan ini. */
  allowanceTotal: number;
  /** Target hari kerja per bulan user ini (bawaan 26 hari). */
  workDaysTarget: number;
  /** Gaji pokok per 1x absen hadir (baseSalary / workDaysTarget). */
  dailyBaseRate: number;
  /** Gaji pokok yang dibayarkan sesuai absen hadir di periode ini. */
  earnedBasePay: number;
  overtimeHours: number;
  overtimePay: number;
  grossPay: number;
  bpjsKesehatan: number;
  bpjsKetenagakerjaan: number;
  /** Iuran JHT porsi karyawan (JHT 2% dari dasar BPJS). */
  bpjsJht?: number;
  /** Iuran JP porsi karyawan (1%, dibatasi batas upah JP bila diisi pengaturan). */
  bpjsJp?: number;
  /** Premi BPJS porsi perusahaan (menambah penghasilan bruto pajak, bukan uang diterima karyawan). */
  employerBpjsKes?: number;
  employerBpjsTk?: number;
  /** Premi JKK porsi pemberi kerja (bagian dari BPJS TK). */
  employerBpjsJkk?: number;
  /** Premi JKM porsi pemberi kerja (bagian dari BPJS TK). */
  employerBpjsJkm?: number;
  /** Jumlah premi pemberi kerja yang dipakai sebagai dasar PPh 21 periode ini. */
  employerPremiums?: number;
  /** Total penghasilan periodik (THR/bonus/insentif) pada periode ini. */
  periodIncomeTotal?: number;
  /** Dasar penghitungan PPh 21 bulan ini (bruto + premi pemberi kerja bila diaktifkan). */
  pph21TaxableGross?: number;
  /** Metode pemotongan yang dipakai bulan ini. */
  pph21Method?: Pph21Method;
  /** PPh 21 bulan ini: bruto bulanan x tarif efektif (TER) sesuai PTKP karyawan. */
  pph21: number;
  /** Kategori TER yang dipakai memotong PPh 21 (PP 58/2023 jo. PMK 168/2023). */
  pph21Ter?: 'TER A' | 'TER B' | 'TER C';
  /** PTKP karyawan yang menjadi dasar kategori TER tersebut. */
  pph21Ptkp?: PtkpStatus;
  /** Hari cuti/izin berbayar yang ikut dibayar pada periode ini (di luar hari presensi). */
  paidLeaveDays?: number;
  /**
   * true = PPh 21 bulan ini dihitung sebagai masa pajak terakhir
   * (`PPh setahun − yang sudah dipotong Jan–Nov`), bukan TER bulanan.
   */
  pph21DecemberReconciliation?: boolean;
  /** PPh 21 terutang satu tahun (dasar rekonsiliasi Desember). */
  pph21SetahunTerutang?: number;
  /** PPh 21 yang sudah dipotong Jan–Nov pada tahun yang sama. */
  pph21WithheldBefore?: number;
  lateMinutesTotal: number;
  lateDeduction: number;
  totalDeductions: number;
  netPay: number;
  attendanceDays: number;
  /** Status pencairan karyawan outsourcing (aktif, resign dicairkan, hold, batal join). */
  payoutStatus?: EmployeePayoutStatus;
  /** Penyesuaian BOS manual (refund/kurang bayar + atau potongan cancel activation -). */
  bosAddition?: number;
  bosDeduction?: number;
  bosNote?: string;
  /** Rincian penerimaan (gaji kehadiran, tunjangan, lembur, komponen tambahan). */
  earnings: PayslipLineItem[];
  /** Rincian potongan (BPJS, keterlambatan, komponen pengurang). */
  deductions: PayslipLineItem[];
  /** Mode perhitungan insentif lembur yang dipakai saat slip dihitung. */
  overtimeRateMode: OvertimeRateMode;
}

/** Satu baris rincian slip gaji (penerimaan atau potongan). */
export interface PayslipLineItem {
  code: string;
  label: string;
  amount: number;
  kind: 'earning' | 'deduction';
}

/** Jenis penghasilan periodik di luar gaji bulanan. */
export type PeriodIncomeKind = 'THR' | 'BONUS' | 'INSENTIF' | 'LAIN';

/**
 * Penghasilan periodik pada satu periode payroll (THR, bonus, insentif).
 * Menambah penghasilan bruto bulan berjalan (dasar TER) dan bruto setahun.
 */
export interface EmployeePeriodIncome {
  id: string;
  /** uid karyawan penerima. */
  uid: string;
  /** Periode payroll YYYY-MM. */
  periodKey: string;
  kind: PeriodIncomeKind;
  /** Nominal Rp (>= 0). */
  amount: number;
  note?: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Bukti transfer gaji bulanan. Satu baris = gaji periode tersebut sudah
 * ditransfer; tidak ada baris = belum. Nominal, rekening, dan tanggal
 * di-snapshot saat HRD menandai agar perubahan slip setelahnya tidak
 * menghapus bukti.
 */
export interface PayrollPayout {
  id: string;
  /** uid karyawan penerima. */
  uid: string;
  /** Periode payroll YYYY-MM. */
  periodKey: string;
  /** Take Home Pay yang ditransfer saat baris dibuat. */
  amount: number;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  /** Tanggal transfer YYYY-MM-DD (WIB). */
  paidDate: string;
  /** Nomor referensi / berita transfer dari bank. */
  transferRef: string;
  /** Object key R2 screenshot bukti transfer; '' bila tidak ada. */
  proofUrl: string;
  note: string;
  /** Nama HRD yang mencatat transfer (diisi trigger database). */
  recordedBy: string;
  /** UID HRD yang mencatat transfer (diisi trigger database). */
  recordedByUid?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** Satu baris riwayat audit bukti transfer (insert/update/delete). */
export interface PayrollPayoutAudit {
  id: string;
  payoutId: string;
  uid: string;
  periodKey: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  actorUid: string;
  actorName: string;
  oldRow: Record<string, unknown> | null;
  newRow: Record<string, unknown> | null;
  createdAt?: string;
}

export type PayslipComponentKind = 'earning' | 'deduction';

/** Dasar perhitungan komponen: nominal tetap atau persen gaji pokok. */
export type PayslipComponentBasis = 'nominal' | 'persenGajiPokok';
export type PayslipComponentScope = 'global' | 'division' | 'employee';

/**
 * Komponen gaji yang dikelola Admin HRD (mis. BPJS, uang makan, kasbon).
 * Dapat berlaku global, per divisi, atau per karyawan; bisa menambah atau mengurangi.
 */
export interface PayslipComponent {
  id: string;
  name: string;
  kind: PayslipComponentKind;
  basis: PayslipComponentBasis;
  /** Nominal Rp, tarif per jam/sesi, atau persen gaji pokok (mis. 1 = 1%). */
  amount: number;
  scope: PayslipComponentScope;
  division?: Division;
  employeeUid?: string;
  active: boolean;
  createdAt?: string;
}

export type OvertimeRateMode = 'perJam' | 'perSesi';

export type PayrollPeriodMode = 'calendar' | 'cutoff';
export type WorkDaysTargetMode = 'fixed' | 'sixDaySchedule';
export type Pph23Basis = 'managementFee' | 'subtotal';
export type EmployeePayoutStatus = 'active' | 'resign_paid' | 'resign_hold' | 'batal_join';

/** Master acuan tarif gaji per posisi & wilayah (setara sheet "Acuan Gaji"). */
export interface SalaryAcuanTemplate {
  id: string;
  name: string;
  branch: string;
  baseSalary: number;
  mealAllowance: number;
  positionAllowance: number;
  /** Dasar pelaporan BPJS / UMK daerah (opsional bila berbeda dari gapok). */
  bpjsBaseAmount: number;
  /** Potongan BPJS karyawan (fraksi, mis. 0.01 = 1%, 0.03 = 3%). */
  employeeBpjsKesRate: number;
  employeeBpjsTkRate: number;
  /** Apakah porsi BPJS perusahaan (4% Kes + 6,24% TK) aktif di invoice. */
  employerBpjsActive: boolean;
  /** Premi BPU bulanan (mis. 16800 untuk DSE). */
  bpjsBpuAmount: number;
}

/** Baris nota tambahan non-payroll pada invoice klien (mis. peminjaman seragam perusahaan klien). */
export interface InvoiceAdditionalCharge {
  id: string;
  /** Deskripsi baris nota, mis. "Peminjaman Seragam (Sewa)". */
  description: string;
  /** Kuantitas, mis. 12 (boleh pecahan, mis. 1,5 bulan). */
  qty: number;
  /** Satuan, mis. "pcs", "set", "orang", "bulan". */
  unit: string;
  /** Harga satuan dalam Rupiah. */
  unitPrice: number;
}

/** Nota tambahan pada satu periode invoice (key periode = YYYY-MM). */
export interface InvoicePeriodExtras {
  /** Baris tagihan tambahan di luar biaya tenaga kerja & management fee. */
  charges: InvoiceAdditionalCharge[];
  /** Catatan bebas yang ikut dicetak di invoice periode ini. */
  note: string;
}

/** Pengaturan tagihan invoice outsourcing ke klien (hanya untuk Admin). */
export interface InvoiceSettings {
  vendorName: string;
  vendorAddress: string;
  vendorEmail: string;
  vendorPhone: string;
  vendorNpwp: string;
  vendorSignatoryName: string;
  vendorSignatoryTitle: string;
  clientName: string;
  clientAttn: string;
  clientAddress: string;
  clientNpwp: string;
  invoiceNumber: string;
  invoiceDate: string;
  termOfPayment: string;
  jobNumber: string;
  /** Persentase Management Fee sebagai fraksi (default 0.08 = 8%). */
  managementFeeRate: number;
  /** Gunakan DPP Nilai Lain (11/12 dari Management Fee) untuk PPN 12%. */
  useDppNilaiLain: boolean;
  dppRatioNumerator: number;
  dppRatioDenominator: number;
  /** Tarif PPN sebagai fraksi (default 0.12 = 12%). */
  ppnRate: number;
  /** Tarif PPh 23 sebagai fraksi (default 0.02 = 2%). */
  pph23Rate: number;
  /** Basis PPh 23: dari Management Fee atau dari Subtotal Tagihan. */
  pph23Basis: Pph23Basis;
  /** Porsi BPJS Kesehatan Perusahaan (default 0.04 = 4%). */
  employerBpjsKesRate: number;
  /** Porsi BPJS Ketenagakerjaan Perusahaan (default 0.0624 = 6.24%). */
  employerBpjsTkRate: number;
  /** Apakah BPU (mis. 16.800/orang) digabung ke invoice utama atau dipisah ke rekap Saltab BPJS. */
  includeBpuInMainInvoice: boolean;
  /**
   * Nota tambahan per periode invoice (key = periode `YYYY-MM`), mis. biaya peminjaman
   * seragam oleh perusahaan klien. Disimpan per periode agar tidak ikut tertagih bulan berikutnya.
   * Baris nota tidak dikenakan Management Fee, tetapi ikut dalam Subtotal Tagihan, DPP/PPN,
   * dan (bila Basis PPh 23 = Subtotal) PPh 23.
   */
  periodExtras?: Record<string, InvoicePeriodExtras>;
}

/** Pengaturan payroll global yang dapat diubah Admin HRD. */
export interface PayrollSettings {
  /** Potongan BPJS Kesehatan sebagai fraksi gaji pokok (0 = nonaktif). */
  bpjsKesehatanRate: number;
  /** Potongan BPJS Ketenagakerjaan (JHT+JP) sebagai fraksi gaji pokok. */
  bpjsKetenagakerjaanRate: number;
  /** Iuran JHT porsi karyawan (fraksi, bawaan 0,02 = 2%). */
  bpjsJhtEmployeeRate?: number;
  /** Iuran JP porsi karyawan (fraksi, bawaan 0,01 = 1%). */
  bpjsJpEmployeeRate?: number;
  /** Batas upah kena iuran JP (Rp); 0 = tanpa batas. */
  bpjsJpSalaryCap?: number;
  /** Premi JHT porsi perusahaan (fraksi, bawaan 0,037). */
  bpjsJhtEmployerRate?: number;
  /** Premi JP porsi perusahaan (fraksi, bawaan 0,02). */
  bpjsJpEmployerRate?: number;
  /** Premi JKK porsi perusahaan (fraksi, tergantung kelas risiko). */
  bpjsJkkRate?: number;
  /** Premi JKM porsi perusahaan (fraksi, bawaan 0,003). */
  bpjsJkmRate?: number;
  /** Premi BPJS Kesehatan porsi perusahaan (fraksi, bawaan 0,04). */
  employerBpjsKesRate?: number;
  /** Premi BPJS TK porsi perusahaan (fraksi, bawaan 0,0624). */
  employerBpjsTkRate?: number;
  /** Hitung premi pemberi kerja sebagai penghasilan bruto dasar PPh 21 (bawaan true). */
  pph21IncludeEmployerPremiums?: boolean;
  /** Denda keterlambatan per menit (Rp). */
  lateDeductionPerMinute: number;
  /** Insentif lembur dihitung per jam atau per sesi pengajuan. */
  overtimeRateMode: OvertimeRateMode;
  /** Pengali tarif per jam lembur (mis. 1.5) dari gaji pokok / 173. */
  overtimeHourlyMultiplier: number;
  /** Nominal insentif per sesi lembur saat mode 'perSesi'. */
  overtimeSessionRate: number;
  /** Mode periode slip: 'calendar' (tgl 1-akhir bulan) atau 'cutoff' (mis. tgl 18-17). */
  periodMode?: PayrollPeriodMode;
  /** Tanggal mulai cut-off di bulan sebelumnya (1..28, mis. 18 => tgl 18 bln lalu - tgl 17 bln ini). */
  cutoffStartDay?: number;
  /** Cara menentukan target hari kerja standar periode: tetap atau otomatis 6 HK (Senin-Sabtu). */
  workDaysTargetMode?: WorkDaysTargetMode;
  /** Target hari kerja default saat mode 'fixed' (bawaan 26). */
  defaultWorkDaysTarget?: number;
  /** Jumlah hari libur nasional yang mengurangi hari kerja standar pada periode ini. */
  holidaysCount?: number;
  /** Batasi gaji kehadiran maksimal 100% jika hari hadir melebihi target (MIN(HK, Target)). */
  capAtTargetDays?: boolean;
  /** Abaikan absensi yang status validasi HRD-nya 'Ditolak'. */
  excludeRejectedAttendance?: boolean;
  /** Hanya hitung absensi yang sudah divalidasi 'Valid' oleh HRD. */
  requireValidatedAttendance?: boolean;
  /** Hanya hitung hadir apabila sudah melakukan absen pulang (clockOutTime terisi). */
  requireClockOutForPay?: boolean;
  /** Pengaturan Invoice Outsourcing (khusus Admin). */
  invoiceSettings?: InvoiceSettings;
  /** Daftar template Acuan Gaji per jabatan & wilayah (dapat dikelola Admin). */
  salaryTemplates?: SalaryAcuanTemplate[];
  updatedAt?: string;
}

/** Pengaturan payroll khusus per karyawan (menimpa pengaturan global bila diisi). */
export interface UserPayrollConfig {
  /** Target hari kerja sebulan (bawaan 26, atau kosong/0 mengikuti standar periode). */
  workDaysTarget: number;
  bpjsKesehatanRate?: number;
  bpjsKetenagakerjaanRate?: number;
  /** Override iuran JHT karyawan (fraksi); kosong = ikut pengaturan global. */
  bpjsJhtEmployeeRate?: number;
  /** Override iuran JP karyawan (fraksi); kosong = ikut pengaturan global. */
  bpjsJpEmployeeRate?: number;
  /** Override premi JKK perusahaan (fraksi). */
  bpjsJkkRate?: number;
  /** Override premi JKM perusahaan (fraksi). */
  bpjsJkmRate?: number;
  lateDeductionPerMinute?: number;
  overtimeRateMode?: OvertimeRateMode;
  overtimeHourlyMultiplier?: number;
  overtimeSessionRate?: number;
  /** Status pencairan outsourcing (Aktif, Resign Dicairkan, Hold, Batal Join). */
  payoutStatus?: EmployeePayoutStatus;
  /** Tanggal resign YYYY-MM-DD (jika sudah resign). */
  resignDate?: string;
  /** Cabang / wilayah penempatan (mis. Semarang, Salatiga, Tegal, Pekalongan, Pati). */
  workBranch?: string;
  /** Tambahan komponen BOS karena refund/kurang bayar (+). */
  bosAddition?: number;
  /** Potongan BOS manual (-), mis. cancel activation pelanggan. */
  bosDeduction?: number;
  /** Catatan penyesuaian BOS / status resign. */
  bosNote?: string;
  /** Apakah karyawan masuk daftar tagihan Invoice Klien (bawaan true jika aktif/resign dicairkan). */
  includeInInvoice?: boolean;
  /** Aktifkan iuran BPJS porsi Perusahaan (4% Kes + 6,24% TK) pada tagihan Invoice. */
  employerBpjsActive?: boolean;
  /** Basis perhitungan BPJS: 'baseSalary' (Gapok) atau 'custom' (Dasar Pelaporan/UMK). */
  bpjsBaseMode?: 'baseSalary' | 'custom';
  /** Nominal Dasar Pelaporan BPJS / UMK khusus bila bpjsBaseMode === 'custom'. */
  bpjsCustomBase?: number;
  /** Override tarif BPJS Kesehatan Perusahaan (fraksi, opsional). */
  employerBpjsKesRate?: number;
  /** Override tarif BPJS TK Perusahaan (fraksi, opsional). */
  employerBpjsTkRate?: number;
  /** Premi BPJS BPU per bulan (mis. Rp 16.800 untuk DSE). */
  bpjsBpuAmount?: number;
  /** Nomor PO pada rekap tagihan INV PAYROLL. */
  poNumber?: string;
  updatedAt?: string;
}

export interface InvoiceLineItem {
  employee: Employee;
  slip: PayslipBreakdown;
  payoutStatus: EmployeePayoutStatus;
  resignDate: string;
  workBranch: string;
  poNumber: string;
  /** Biaya operasional bruto (gaji hadir + tunjangan + lembur + tambahan BOS - potongan BOS). */
  operationalCost: number;
  employerBpjsActive: boolean;
  bpjsBaseAmount: number;
  employerBpjsKes: number;
  employerBpjsTk: number;
  bpjsBpu: number;
  /** Total biaya tenaga kerja yang ditagihkan (Biaya Operasional + BPJS Perusahaan + BPU jika digabung). */
  totalEmployeeCost: number;
  managementFee: number;
  totalBeforeTax: number;
  /** Estimasi tagihan per baris jika pajak dihitung proporsional (seperti Template Saltab BOS). */
  ppnAllocated: number;
  pph23Allocated: number;
  totalLineInvoice: number;
}

export interface InvoiceSummary {
  periodKey: string;
  periodLabel: string;
  periodRangeLabel: string;
  startDate: string;
  endDate: string;
  standardWorkDays: number;
  settings: InvoiceSettings;
  lines: InvoiceLineItem[];
  excludedEmployees: Array<{
    employee: Employee;
    payoutStatus: EmployeePayoutStatus;
    reason: string;
  }>;
  totalOperationalCost: number;
  totalEmployerBpjsKes: number;
  totalEmployerBpjsTk: number;
  totalBpuInInvoice: number;
  totalBpuSeparate: number;
  totalBiayaTenagaKerja: number;
  managementFee: number;
  /** Subtotal biaya tenaga kerja + management fee (tanpa nota tambahan). */
  subtotalBiayaTenagaKerja: number;
  /** Baris nota tambahan non-payroll periode ini (mis. peminjaman seragam), sudah tersaring & bernilai. */
  additionalCharges: Array<InvoiceAdditionalCharge & { amount: number }>;
  totalAdditionalCharges: number;
  /** Porsi DPP Nilai Lain dari nota tambahan (untuk PPN). */
  dppAdditionalCharges: number;
  /** Catatan bebas nota tambahan periode ini ('' bila tidak diisi). */
  additionalNote: string;
  /** Subtotal biaya tenaga kerja + management fee + nota tambahan. */
  subtotalTagihan: number;
  dppNilaiLain: number;
  ppnAmount: number;
  pph23Amount: number;
  grandTotal: number;
  /** Total gaji bersih (Take Home Pay) yang ditransfer ke rekening karyawan. */
  totalEmployeeNetPay: number;
}

/** Pengaturan titik pusat dan radius geofence presensi GPS yang dikelola Admin HRD. */
export interface AttendanceLocationSetting {
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  enforceRadius: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

/** Pengaturan kebijakan divisi mana saja yang diizinkan / dilarang mengajukan tukar shift. */
export interface ShiftSwapPolicySetting {
  /** Daftar nama divisi yang TIDAK diperbolehkan mengajukan tukar shift. */
  disabledDivisions: Division[];
  updatedAt?: string;
  updatedBy?: string;
}

/** Mode tampilan aplikasi: siang (light) atau malam (dark), keduanya berlatar bintang Cosmic Glassmorphism. */
export type ThemeMode = 'light' | 'dark';

export type MainTab =
  | 'beranda'
  | 'presensi'
  | 'schedule'
  | 'pengajuan'
  | 'dokumen'
  | 'hrd'
  | 'ai'
  | 'pengaturan';
export type SubmissionSubTab = 'izin' | 'lembur' | 'shift' | 'exit';
export type DocumentSubTab = 'slip' | 'pkwt';
