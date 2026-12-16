import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  type AppAuthUser,
  adoptImplicitSessionFromUrl,
  classifySupabaseAuthError,
  consumeOAuthCallbackErrorFromUrl,
  deleteEmployeeAccount,
  getAuthRedirectUrl,
  getAuthResetPasswordUrl,
  mapSupabaseAuthError,
  provisionEmployeeAccount,
  requestEmployeePasswordReset,
  setEmployeeActiveAccount,
  supabase,
  toAppAuthUser,
} from '../supabase';
import { reportLoginFailure, trackTelemetry } from '../utils/telemetry';
import { detachPushSubscription, syncPushSubscription } from '../utils/webPush';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_DATA_URL_CHARS,
  compressPhotoForFirestore,
  estimateDataUrlBytes,
} from '../utils/mediaCompression';
import { isEmployeeDocumentKind } from '../utils/documentUpload';
import { loadPeriodIncomes } from '../utils/periodIncomeStore';
import {
  OperationType,
  collection,
  db,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  handleFirestoreError,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from '../utils/supabaseDb';
import { EDUCATION_LEVELS, GENDERS, MARITAL_STATUSES, PTKP_STATUSES } from '../types/hris';
import {
  buildR2ObjectKey,
  clearR2BlobCache,
  deleteFromR2,
  isR2ObjectKey,
  isR2StorageConfigured,
  uploadAttendancePhoto,
  uploadDataUrlToR2,
} from '../utils/r2Storage';
import type {
  ApprovalStatus,
  AttendanceLocationSetting,
  AttendanceRecord,
  Division,
  DivisionShiftRule,
  DocumentValidationStatus,
  EducationLevel,
  ContractTemplate,
  ContractTemplateInput,
  Employee,
  EmployeeContractDocument,
  EmployeeDocumentKind,
  EmployeeDocumentValidationMeta,
  EmployeeGender,
  EmployeeInventory,
  EmployeeInventoryStatus,
  EmployeePersonalData,
  EmployeeProfile,
  ExitClearanceAsset,
  ExitClearanceRequest,
  InventoryCondition,
  InventoryItem,
  HrdEditableEmployeeFields,
  LeaveRequest,
  MaritalStatus,
  OvertimeRequest,
  PayrollSettings,
  PtkpStatus,
  PayslipComponent,
  ScheduleEntry,
  ShiftCode,
  ShiftSwapPolicySetting,
  ShiftSwapRequest,
  ShiftTemplate,
  ShiftTemplateInput,
  ShiftTolerance,
  UserPayrollConfig,
  UserRole,
  ThemeMode,
  TodoTask,
  TodoStatus,
  ReportType,
  WibComponents,
} from '../types/hris';
import type {
  AttendanceAvailability,
  DocumentVerificationSummary,
  ShiftConfigSnapshot,
} from '../utils/hrisLogic';
import {
  BUILTIN_SHIFT_CODES,
  DEFAULT_ATTENDANCE_LOCATION,
  DEFAULT_PAYROLL_SETTINGS,
  DEFAULT_SHIFT_SWAP_POLICY,
  MAX_ATTENDANCE_RADIUS_METERS,
  MIN_ATTENDANCE_RADIUS_METERS,
  MAX_TOLERANCE_MINUTES,
  DEFAULT_SHIFT_TOLERANCE,
  DEFAULT_WORK_DAYS_TARGET,
  NO_SCHEDULE_ATTENDANCE_NOTICE,
  SHIFT_TEMPLATES,
  UNREGISTERED_ACCOUNT_NOTICE,
  allShiftTemplates,
  buildDeactivatedAccountNotice,
  buildShiftTemplate,
  calculateDistanceMeters,
  calculateInclusiveDays,
  calculateLateMinutes,
  calculateOvertimeEstimate,
  checkLeaveBackupCoverage,
  calculatePayslip,
  calculateWorkMinutes,
  defaultShiftForDivision,
  effectiveShiftForDate,
  evaluateAttendanceAvailability,
  evaluateEmployeeDeletion,
  evaluateEmployeeDocumentVerification,
  evaluateEmployeeLoginAccess,
  findActiveAttendanceForDate,
  findApprovedLeaveOnDate,
  findScheduleConflict,
  findShiftTemplate,
  buildEmployeeNik,
  getDivisionCompensationDefaults,
  getWibComponents,
  hiddenShiftTemplates,
  isDivisionShiftSwapAllowed,
  isShiftAllowedForDivision,
  isShiftTemplateHidden,
  isSixteenDigits,
  isValidEmailAddress,
  mergePayrollSettings,
  normalizeAttendanceLocation,
  normalizeCustomShiftTemplates,
  normalizeShiftConfigSetting,
  normalizeShiftTime,
  nextEmployeeNikSequence,
  normalizeShiftSwapPolicy,
  isValidIsoDateString,
  registerHiddenShiftTemplates,
  registerShiftTemplates,
  resolveDivisionShiftRule,
  resolveShiftTemplate,
  sanitizeNpwpDigits,
  sanitizeSixteenDigits,
  sanitizeString,
  safeTodoMediaUrl,
  schedulesMirroringProfileShift,
  shiftTemplateForDivision,
  validateAttendanceCoordinates,
  validateAttendanceRadius,
  shiftTemplateName,
  validateClockIn,
  validateClockOut,
  validateShiftSwap,
} from '../utils/hrisLogic';

const LOCAL_PHOTO_KEY = 'sbum_local_watermark_photos_v2';
const LOCAL_DIVISIONS_KEY = 'sbum_hris_divisions_v1';
const LOCAL_TODOS_KEY = 'sbum_hris_todos_v1';
const LOCAL_DIVISION_SHIFT_RULES_KEY = 'sbum_hris_division_shift_rules_v1';
/** Katalog shift buatan HRD (nama, jam masuk/pulang, toleransi) — dipakai lintas divisi. */
const LOCAL_SHIFT_TEMPLATES_KEY = 'sbum_hris_shift_templates_v1';
/** Kode shift bawaan yang dihapus HRD dari katalog (bisa dipulihkan). */
const LOCAL_HIDDEN_SHIFT_TEMPLATES_KEY = 'sbum_hris_hidden_shift_templates_v1';
const LOCAL_PAYSLIP_COMPONENTS_KEY = 'sbum_hris_payslip_components_v1';
const LOCAL_PAYROLL_SETTINGS_KEY = 'sbum_hris_payroll_settings_v1';
const LOCAL_USER_PAYROLL_CONFIGS_KEY = 'sbum_hris_user_payroll_configs_v1';
const LOCAL_EMPLOYEE_CONTRACTS_KEY = 'sbum_hris_employee_contracts_v1';
const LOCAL_CONTRACT_TEMPLATES_KEY = 'sbum_hris_contract_templates_v1';
const LOCAL_ATTENDANCE_LOCATION_KEY = 'sbum_hris_attendance_location_v1';
const LOCAL_SHIFT_SWAP_POLICY_KEY = 'sbum_hris_shift_swap_policy_v1';
/** Preferensi tema tampilan (terang/gelap) yang dipilih user; bertahan lintas sesi. */
const LOCAL_THEME_KEY = 'sbum_theme_v1';
/** Latar Cosmic (kepadatan bintang, kekuatan latar) & opasitas lapis kaca kartu (1–100), lintas sesi. */
const LOCAL_STAR_DENSITY_KEY = 'sbum_star_density_v1';
const LOCAL_CARD_OPACITY_KEY = 'sbum_card_opacity_v1';
const LOCAL_BG_STRENGTH_KEY = 'sbum_bg_strength_v1';
/** Kekuatan blur latar Cosmic + lapis kaca kartu/panel dalam piksel (0–40),
 *  lintas sesi. v2: kunci lama (v1) menyimpan nilai frost kartu yang tidak
 *  terlihat, jadi sengaja tidak dimigrasikan agar bawaan tetap latar tajam. */
const LOCAL_GLASS_BLUR_KEY = 'sbum_glass_blur_v2';
/** Kepadatan 50 = jumlah baku (tampilan sebelum pengaturan ini ada). */
const STAR_DENSITY_DEFAULT = 50;
const CARD_OPACITY_DEFAULT = 100;
const BG_STRENGTH_DEFAULT = 100;
const GLASS_BLUR_DEFAULT = 0;
const GLASS_BLUR_MAX = 40;

/** Baca tema tersimpan; jatuh ke preferensi sistem bila belum pernah dipilih. */
function loadStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(LOCAL_THEME_KEY);
    if (raw === 'light') return 'light';
    if (raw === 'dark' || raw === 'starlight') return 'dark';
  } catch {
    // Abaikan storage yang tidak tersedia.
  }
  return 'dark';
}

/** Batasi nilai pengaturan ke rentang 1–100 (bulat); nilai rusak jatuh ke `fallback`. */
function clampPercent(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(1, Math.round(value)));
}

/** Baca pengaturan persen (1–100) tersimpan; jatuh ke `fallback` bila belum ada. */
function loadStoredPercent(key: string, fallback: number): number {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return clampPercent(Number(raw), fallback);
  } catch {
    return fallback;
  }
}

/** Blur kaca dalam piksel (0–40); 0 = tanpa blur. */
function clampGlassBlur(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(GLASS_BLUR_MAX, Math.max(0, Math.round(value)));
}

function loadStoredGlassBlur(): number {
  try {
    const raw = localStorage.getItem(LOCAL_GLASS_BLUR_KEY);
    if (raw === null) return GLASS_BLUR_DEFAULT;
    return clampGlassBlur(Number(raw), GLASS_BLUR_DEFAULT);
  } catch {
    return GLASS_BLUR_DEFAULT;
  }
}

/** Nilai enum opsional: dipakai bila cocok, selain itu string kosong (aman untuk rules). */
function sanitizeEnum<T extends string>(value: string, allowed: readonly T[]): T | '' {
  return (allowed as readonly string[]).includes(value) ? (value as T) : '';
}

function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function saveStoredJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota / privacy errors
  }
}

function loadStoredArray<T>(key: string, fallback: T[]): T[] {
  const parsed = loadStoredJson<unknown>(key, null);
  return Array.isArray(parsed) ? (parsed as T[]) : fallback;
}

function loadStoredRecord<T extends object>(key: string, fallback: T): T {
  const parsed = loadStoredJson<unknown>(key, null);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    return { ...fallback, ...(parsed as T) };
  }
  return fallback;
}

/** Salinan map per-shift tanpa satu kode (membersihkan jam/toleransi shift yang dihapus). */
function omitShiftKey<T>(
  record: Partial<Record<ShiftCode, T>> | undefined,
  code: ShiftCode
): Partial<Record<ShiftCode, T>> | undefined {
  if (!record || !(code in record)) return record;
  const next = { ...record };
  delete next[code];
  return next;
}

/** Muat aturan shift per divisi tersimpan; bila kosong atau belum ada tetap [] (mulai bersih). */
function loadDivisionShiftRules(): DivisionShiftRule[] {
  const parsed = loadStoredJson<unknown>(LOCAL_DIVISION_SHIFT_RULES_KEY, null);
  return Array.isArray(parsed) ? (parsed as DivisionShiftRule[]) : [];
}

/** Komponen gaji contoh agar fitur payroll per divisi/karyawan langsung dapat diuji. */


/** Todo contoh: satu format, dua format, dan tiga format untuk menguji laporan multi-format. */




export interface HrdAddEmployeeInput extends EmployeePersonalData {
  role?: UserRole;
  supervisorUid?: string;
  email: string;
  name: string;
  position: string;
  division: Division;
  /** Opsional: bila tidak diisi, memakai shift bawaan divisi tanpa membuat jadwal jaga. */
  shiftCode?: ShiftCode;
  /** Kata sandi awal akun login karyawan (wajib saat sinkron Firebase). */
  initialPassword?: string;
  phone?: string;
  address?: string;
  joinDate?: string;
  contractType?: Employee['contractType'];
  contractEnd?: string;
  baseSalary?: number;
  leaveQuota?: number;
  photoUrl?: string;
}

export interface ClockPayload {
  photoDataUrl: string;
  lat: number;
  lng: number;
  address: string;
  distanceMeters: number;
}

export interface AssistedAttendancePayload {
  targetUid: string;
  mode: 'in' | 'out';
  date: string;
  time?: string;
  photoDataUrl: string;
  reason?: string;
}

type AsyncResult<T = void> = Promise<
  (T extends void ? { ok: true } : { ok: true } & T) | { ok: false; error: string }
>;

/** Cakupan data Firestore per role: HRD semua, supervisor sendiri+bawahan, karyawan sendiri. */
type CollectionScope = 'all' | 'own' | 'supervised';

/** Hasil operasi katalog shift: kode shift terkait atau pesan galat siap tampil. */
type ShiftTemplateResult = { ok: true; code: ShiftCode } | { ok: false; error: string };

interface HrisContextValue {
  authReady: boolean;
  firebaseUser: AppAuthUser | null;
  isFirebaseSynced: boolean;
  needsEmailVerification: boolean;
  isPasswordRecovery: boolean;
  completePasswordRecovery: () => void;
  /**
   * Pesan bila akun yang baru login ternyata sudah dinonaktifkan HRD di menu Data Karyawan:
   * sesi Firebase ditutup dan LoginView menampilkan alasan ini.
   */
  accountDisabledNotice: string | null;
  employees: Employee[];
  currentUser: Employee | null;
  attendance: AttendanceRecord[];
  leaves: LeaveRequest[];
  overtimes: OvertimeRequest[];
  shiftSwaps: ShiftSwapRequest[];
  exitClearances: ExitClearanceRequest[];
  inventoryItems: InventoryItem[];
  employeeInventory: EmployeeInventory[];
  schedules: ScheduleEntry[];
  localPhotos: Record<string, { in?: string; out?: string }>;
  wibNow: WibComponents;
  /** Tema tampilan aktif: 'light' (terang) atau 'dark' (gelap). */
  theme: ThemeMode;
  setTheme: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  /** Kepadatan bintang latar Cosmic (1–100; 50 = jumlah baku). */
  starDensity: number;
  setStarDensity: (value: number) => void;
  /** Opasitas lapis kaca kartu/panel: section.rounded-3xl, div.rounded-2xl.bg-white,
   *  article.rounded-2xl, .modal-panel (1–100; 100 = sepekat aslinya). */
  cardOpacity: number;
  setCardOpacity: (value: number) => void;
  /** Kekuatan blur latar Cosmic + lapis kaca kartu/panel dalam piksel
   *  (0–40; 0 = latar setajam aslinya). */
  glassBlur: number;
  setGlassBlur: (value: number) => void;
  /** Kekuatan latar Cosmic: gradasi + bintang + kanvas langit (1–100;
   *  100 = sekuat desain aslinya, 1 = nyaris rata). */
  bgStrength: number;
  setBgStrength: (value: number) => void;
  loginWithEmail: (email: string, password: string) => AsyncResult;
  loginWithGoogle: () => AsyncResult;
  sendResetPassword: (email: string) => AsyncResult;
  resendVerificationEmail: (email?: string) => AsyncResult;
  refreshAuthUser: () => AsyncResult<{ verified: boolean }>;
  changePassword: (newPassword: string) => AsyncResult;
  /**
   * Reset kata sandi karyawan oleh Admin HRD: mengirim email reset dan menghasilkan
   * tautan recovery 1x pakai via Edge Function reset-employee-password.
   */
  resetUserPassword: (
    uid: string
  ) => AsyncResult<{ username: string; emailSent: boolean; emailError?: string; recoveryLink?: string }>;
  logout: () => Promise<void>;
  /** Hak persetujuan pengajuan: HRD semua; supervisor hanya pengajuan yang dirutekan ke dirinya (supervisorUid). */
  canReview: (ownerUid: string, routedSupervisorUid?: string) => boolean;
  addEmployeeByHrd: (input: HrdAddEmployeeInput) => AsyncResult<{ employee: Employee }>;
  updateEmployeeProfile: (
    uid: string,
    updates: Partial<HrdEditableEmployeeFields>
  ) => Promise<{ syncedSchedules: number }>;
  /**
   * Dokumen gambar karyawan (scan KTP/KK) per uid, isi = data URL JPEG hasil kompresi klien.
   * HRD membaca semuanya; karyawan hanya dokumennya sendiri.
   */
  employeeDocuments: Record<string, Partial<Record<EmployeeDocumentKind, string>>>;
  employeeDocumentMeta: Record<
    string,
    Partial<Record<EmployeeDocumentKind, EmployeeDocumentValidationMeta>>
  >;
  currentUserDocumentVerification: DocumentVerificationSummary | null;
  saveEmployeeDocument: (
    uid: string,
    kind: EmployeeDocumentKind,
    dataUrl: string
  ) => Promise<void>;
  validateEmployeeDocument: (
    uid: string,
    kind: EmployeeDocumentKind,
    status: DocumentValidationStatus,
    notes?: string
  ) => Promise<void>;
  deleteEmployeeDocument: (uid: string, kind: EmployeeDocumentKind) => Promise<void>;
  signContract: (uid: string, signatureDataUrl: string) => Promise<{ ok: boolean; error?: string }>;
  resetContractSignature: (uid: string) => Promise<{ ok: boolean; error?: string }>;
  employeeContracts: Record<string, EmployeeContractDocument>;
  saveEmployeeContractDocument: (
    uid: string,
    input: Omit<EmployeeContractDocument, 'uid' | 'updatedAt'>
  ) => Promise<{ ok: boolean; localOnly?: boolean; error?: string }>;
  /**
   * HRD: simpan hasil pindaian kontrak yang sudah bertanda tangan basah &
   * bermaterai (object key R2 di folder `contracts/`). Kirim `''` untuk menghapus.
   * Unggahan HRD langsung dianggap Valid.
   */
  setContractSignedScan: (uid: string, objectKey: string) => Promise<{ ok: boolean; error?: string }>;
  /**
   * Karyawan: simpan hasil pindaian kontraknya sendiri (object key R2 folder
   * `contracts/<uid>/`). Status verifikasi direset ke Menunggu. Kirim `''` untuk
   * menghapus berkas yang belum berstatus Valid.
   */
  submitMyContractScan: (objectKey: string) => Promise<{ ok: boolean; error?: string }>;
  /** HRD: validasi atau tolak hasil pindaian kontrak karyawan. */
  reviewContractScan: (
    uid: string,
    status: 'Valid' | 'Ditolak',
    notes?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Template PKO/PKWT/PKWTT buatan HRD (hanya dimuat untuk sesi HRD). */
  contractTemplates: ContractTemplate[];
  saveContractTemplate: (
    input: ContractTemplateInput
  ) => Promise<{ ok: true; template: ContractTemplate; localOnly?: boolean } | { ok: false; error: string }>;
  deleteContractTemplate: (id: string) => Promise<{ ok: boolean; error?: string }>;
  /**
   * Sebarkan template ke banyak karyawan sekaligus. Kontrak yang sudah TTD
   * dilewati, kecuali `options.resetSigned` aktif (tanda tangan lama direset).
   */
  assignContractTemplate: (
    templateId: string,
    uids: string[],
    options?: { resetSigned?: boolean }
  ) => Promise<
    | { ok: true; assigned: number; skipped: number; reset: number }
    | { ok: false; error: string }
  >;
  recordClockIn: (payload: ClockPayload) => AsyncResult<{ record: AttendanceRecord }>;
  recordClockOut: (payload: ClockPayload) => AsyncResult<{ record: AttendanceRecord }>;
  recordAssistedAttendance: (
    payload: AssistedAttendancePayload
  ) => AsyncResult<{ record: AttendanceRecord }>;
  submitLeave: (input: {
    type: LeaveRequest['type'];
    startDate: string;
    endDate: string;
    reason: string;
    attachmentUrl?: string;
    backupUid?: string;
    backupName?: string;
  }) => AsyncResult<{ backupName?: string; backupActivated?: boolean }>;
  submitOvertime: (input: {
    date: string;
    startTime: string;
    endTime: string;
    reason: string;
  }) => AsyncResult;
  submitShiftSwap: (input: {
    date: string;
    toShift: ShiftCode;
    reason: string;
    targetUid?: string;
    targetShiftCode?: ShiftCode;
  }) => AsyncResult;
  reviewShiftSwapPeer: (id: string, action: 'Disetujui' | 'Ditolak') => Promise<{ ok: boolean; error?: string }>;
  submitExitClearance: (input: {
    lastWorkingDate: string;
    reason: string;
  }) => AsyncResult;
  toggleExitChecklistItem: (
    requestId: string,
    department: ExitClearanceRequest['checklist'][number]['department']
  ) => Promise<void>;
  /** Master barang inventaris (khusus HRD yang boleh menulis). */
  addInventoryItem: (input: {
    name: string;
    category?: string;
    unit?: string;
    requiresReturn?: boolean;
    notes?: string;
  }) => AsyncResult<{ item: InventoryItem }>;
  updateInventoryItem: (
    id: string,
    patch: Partial<
      Pick<InventoryItem, 'name' | 'category' | 'unit' | 'requiresReturn' | 'active' | 'notes'>
    >
  ) => AsyncResult;
  deleteInventoryItem: (id: string) => AsyncResult;
  /** Serahkan barang ke karyawan (mencatat siapa, kapan, berapa, kondisi awal). */
  assignEmployeeInventory: (input: {
    uid: string;
    itemId: string;
    quantity?: number;
    issuedDate?: string;
    condition?: InventoryCondition;
    notes?: string;
  }) => AsyncResult<{ entry: EmployeeInventory }>;
  updateEmployeeInventory: (
    id: string,
    patch: {
      quantity?: number;
      condition?: InventoryCondition;
      status?: EmployeeInventoryStatus;
      notes?: string;
    }
  ) => AsyncResult;
  deleteEmployeeInventory: (id: string) => AsyncResult;
  /** HRD memutuskan satu barang pada Exit Clearance: kembali/hilang/rusak. */
  setExitAssetStatus: (
    requestId: string,
    inventoryId: string,
    status: EmployeeInventoryStatus
  ) => Promise<{ ok: boolean; error?: string }>;
  togglePatrolComplete: (scheduleId: string) => Promise<void>;
  reviewLeave: (
    id: string,
    status: ApprovalStatus,
    backupOverride?: { uid?: string; name?: string }
  ) => Promise<{ ok: boolean; error?: string }>;
  reviewOvertime: (
    id: string,
    status: ApprovalStatus
  ) => Promise<{ ok: boolean; error?: string }>;
  reviewShiftSwap: (id: string, status: ApprovalStatus) => Promise<{ ok: boolean; error?: string }>;
  reviewExitClearance: (id: string, status: ApprovalStatus) => Promise<{ ok: boolean; error?: string }>;
  // Todo List management
  todos: TodoTask[];
  addTodoTask: (task: Omit<TodoTask, 'id' | 'createdAt' | 'status'>) => Promise<void>;
  submitTodoReport: (
    taskId: string,
    report: {
      text?: string;
      photoName?: string;
      photoUrl?: string;
      documentName?: string;
      documentUrl?: string;
    }
  ) => Promise<void>;
  reviewTodoTask: (taskId: string, status: TodoStatus, notes?: string) => Promise<void>;
  /** Hapus satu atau lebih tugas todo (khusus HRD & Supervisor). */
  deleteTodoTasks: (
    taskIds: readonly string[]
  ) => Promise<{ ok: boolean; error?: string; deleted: number }>;
  /** Pindahkan foto & dokumen lama (Base64 di database/lokal) ke bucket Cloudflare R2. */
  migrateExistingMediaToStorage: (
    onProgress?: (status: string) => void
  ) => Promise<{
    ok: boolean;
    migrated: number;
    skipped: number;
    failed: number;
    error?: string;
  }>;
  // Divisi management
  divisions: string[];
  addDivision: (name: string) => Promise<{ ok: boolean; error?: string }>;
  /** Hapus satu divisi beserta aturan jam kerjanya. Karyawan tetap menyimpan nama divisinya sebagai label. */
  deleteDivision: (division: Division) => Promise<{ ok: boolean; error?: string }>;
  /** Hapus semua divisi beserta seluruh aturan jam kerjanya. */
  clearAllDivisions: () => Promise<{ ok: boolean; error?: string }>;
  /** Aturan jam kerja (shift) per divisi: Security 24 jam, divisi lain sesuai kebijakan. */
  divisionShiftRules: DivisionShiftRule[];
  /** Daftar divisi yang dinonaktifkan untuk pengajuan tukar shift oleh Admin HRD. */
  shiftSwapDisabledDivisions: string[];
  isDivisionShiftSwapAllowed: (division?: Division | null) => boolean;
  setDivisionShiftSwapAllowed: (
    division: Division,
    allowed: boolean
  ) => Promise<{ ok: boolean; localOnly?: boolean; error?: string }>;
  updateDivisionShiftRule: (
    division: Division,
    patch: {
      allowedShiftCodes: ShiftCode[];
      defaultShiftCode: ShiftCode;
      /** Jam masuk/pulang khusus divisi ini per shift; kode di luar allowed diabaikan. */
      shiftTimes?: Partial<Record<ShiftCode, { startTime: string; endTime: string }>>;
      /** Toleransi absensi (menit) per shift; kode di luar allowed diabaikan. */
      shiftTolerances?: Partial<Record<ShiftCode, ShiftTolerance>>;
      /** Boleh tidaknya divisi ini mengajukan tukar shift (opsional; pertahankan nilai lama bila omitted). */
      allowShiftSwap?: boolean;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
  /** Template shift (jam masuk/pulang) untuk divisi tertentu; tanpa divisi memakai jam bawaan. */
  shiftTemplateFor: (code: ShiftCode, division?: Division | null) => ShiftTemplate;
  // Katalog shift
  /** Shift yang tampil di katalog: shift bawaan yang belum dihapus + shift buatan HRD. */
  shiftTemplates: ShiftTemplate[];
  /** Shift yang sudah dihapus HRD (bawaan maupun buatan HRD), siap dipulihkan. */
  hiddenShiftTemplates: ShiftTemplate[];
  /** Kode shift bawaan yang sudah dihapus HRD (disembunyikan dari katalog & pilihan divisi). */
  hiddenShiftCodes: ShiftCode[];
  /** Tambah shift baru (nama, jam masuk/pulang, toleransi telat & pulang) ke katalog shift. */
  addShiftTemplate: (input: ShiftTemplateInput) => ShiftTemplateResult;
  /** Ubah nama/jam/toleransi shift buatan HRD; kode shift tidak berubah. */
  updateShiftTemplate: (code: ShiftCode, input: ShiftTemplateInput) => ShiftTemplateResult;
  /** Hapus shift dari katalog (disembunyikan); karyawan yang memakainya dipindah otomatis ke shift bawaan divisi. */
  deleteShiftTemplate: (
    code: ShiftCode
  ) => Promise<ShiftTemplateResult & { movedEmployees?: number }>;
  /** Hapus permanen shift buatan HRD dari database bila tidak direferensikan riwayat absensi/jadwal. */
  permanentDeleteShiftTemplate: (
    code: ShiftCode
  ) => Promise<ShiftTemplateResult & { movedEmployees?: number }>;
  /** Pulihkan shift yang sudah dihapus (bawaan maupun buatan HRD) agar bisa dipakai lagi. */
  restoreShiftTemplate: (code: ShiftCode) => Promise<ShiftTemplateResult>;
  /**
   * Tambah atau perbarui sesi custom (mis. Lembur) langsung untuk divisi tertentu;
   * dapat diakses oleh Supervisor (divisi sendiri) maupun Admin HRD.
   */
  saveCustomDivisionSession: (input: {
    division: Division;
    name: string;
    startTime: string;
    endTime: string;
    toleranceMinutes?: number;
    /** Menit absen masuk dibuka sebelum jam mulai (kedatangan). */
    earlyInMinutes?: number;
    earlyOutMinutes?: number;
    lateOutMinutes?: number;
    existingCode?: ShiftCode;
  }) => Promise<
    { ok: true; code: ShiftCode; template: ShiftTemplate } | { ok: false; error: string }
  >;
  /** Simpan seluruh penugasan jaga shift (staf utama 1 atau lebih, serta 1 orang backup cadangan). */
  saveShiftRoster: (input: {
    date: string;
    division: Division;
    shiftCode: ShiftCode;
    primaryUids: string[];
    backupUid?: string;
    location?: string;
    notes?: string;
  }) => Promise<{ ok: boolean; error?: string; created?: number }>;
  deleteScheduleEntry: (scheduleId: string) => Promise<void>;
  // Komponen gaji & pengaturan payroll (dapat diset global / per divisi / per karyawan)
  payslipComponents: PayslipComponent[];
  addPayslipComponent: (
    input: Omit<PayslipComponent, 'id' | 'createdAt'>
  ) => Promise<{ ok: boolean; error?: string }>;
  updatePayslipComponent: (
    id: string,
    updates: Partial<Omit<PayslipComponent, 'id'>>
  ) => Promise<{ ok: boolean; error?: string }>;
  deletePayslipComponent: (id: string) => Promise<void>;
  payrollSettings: PayrollSettings;
  updatePayrollSettings: (patch: Partial<PayrollSettings>) => Promise<{ ok: boolean; error?: string }>;
  userPayrollConfigs: Record<string, UserPayrollConfig>;
  updateUserPayrollConfig: (
    uid: string,
    patch: Partial<UserPayrollConfig>
  ) => Promise<{ ok: boolean; error?: string }>;
  approvedLeaveFor: (uid: string, isoDate: string) => LeaveRequest | null;
  currentLeaveToday: LeaveRequest | null;
  todayAttendanceAvailability: AttendanceAvailability | null;
  attendanceLocation: AttendanceLocationSetting;
  saveAttendanceLocation: (
    input: Omit<AttendanceLocationSetting, 'updatedAt' | 'updatedBy'>
  ) => Promise<{ ok: boolean; localOnly?: boolean; error?: string }>;
  resetAttendanceLocation: () => Promise<{ ok: boolean; error?: string }>;
  // Validasi absensi & Kuota cuti
  validateAttendance: (recordId: string, status: 'Valid' | 'Ditolak', notes?: string) => Promise<void>;
  updateLeaveQuota: (uid: string, newQuota: number) => Promise<void>;
  /**
   * Nonaktifkan/aktifkan akun karyawan: menulis `active` di Firestore dan mengunci akun
   * Firebase Auth lewat Cloud Function `setEmployeeActive`. `authLocked: false` berarti fungsi
   * belum di-deploy, sehingga yang berlaku hanya blokir Firestore + gerbang sesi aplikasi.
   */
  toggleEmployeeActive: (uid: string, active: boolean) => AsyncResult<{ authLocked: boolean }>;
  /**
   * Menghapus user secara permanen: mencabut akun Firebase Auth via Cloud Function
   * `deleteEmployee` (jika terpasang) serta membersihkan dokumen & relasi di Firestore.
   */
  deleteEmployee: (uid: string) => AsyncResult<{ authDeleted: boolean }>;
  /** Menghapus seluruh data operasional & karyawan non-admin dari Firestore + perangkat, menyisakan Admin saja. */
  resetAllDataKeepAdminOnly: () => Promise<{ ok: boolean; deletedDocs: number; error?: string }>;
}

const HrisContext = createContext<HrisContextValue | null>(null);





/** Kode error Firebase (Auth maupun Functions) tanpa mengasumsikan bentuk objeknya. */
function firebaseErrorCode(err: unknown): string {
  if (err !== null && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return '';
}

function mapFirebaseAuthError(err: unknown): string {
  return mapSupabaseAuthError(err);
}

/**
 * Menyiapkan foto absensi untuk dokumen Firestore (best-effort).
 * Kegagalan kompresi tidak boleh menggagalkan absensi: salinan lokal (sessionStorage)
 * tetap dipakai UI, dan nilai kosong menandai foto belum terarsip.
 */
async function photoForFirestore(dataUrl: string): Promise<string> {
  try {
    return await compressPhotoForFirestore(dataUrl);
  } catch (error) {
    console.warn('Kompresi foto absensi gagal; absensi dicatat tanpa foto.', error);
    return '';
  }
}

/**
 * Hapus berkas media dari Cloudflare R2 (best-effort) setelah data terkait
 * dinyatakan valid/ACC. Data URL lama tidak punya berkas eksternal, cukup
 * dikosongkan dari database oleh pemanggil.
 */
async function purgeMediaFile(value: string | undefined | null): Promise<void> {
  if (typeof value === 'string' && isR2ObjectKey(value)) {
    // Ketat: validasi absensi hanya boleh final kalau foto benar-benar hilang
    // dari R2. Kegagalan dilempar ke pemanggil agar tidak ada foto yatim.
    await deleteFromR2(value, { throwOnError: true });
  }
}

function loadLocalPhotos(): Record<string, { in?: string; out?: string }> {
  try {
    const raw = sessionStorage.getItem(LOCAL_PHOTO_KEY);
    if (raw) return JSON.parse(raw) as Record<string, { in?: string; out?: string }>;
  } catch {
    // ignore storage errors
  }
  return {};
}

export function HrisProvider({ children }: { children: React.ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<AppAuthUser | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const path = window.location.pathname.replace(/\/+$/, '');
    const search = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(
      window.location.hash.startsWith('#') ? window.location.hash.slice(1) : ''
    );
    return (
      path === '/reset-password' ||
      search.get('type') === 'recovery' ||
      hash.get('type') === 'recovery'
    );
  });
  const [selfRole, setSelfRole] = useState<UserRole | null>(null);
  const [accountDisabledNotice, setAccountDisabledNotice] = useState<string | null>(null);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [overtimes, setOvertimes] = useState<OvertimeRequest[]>([]);
  const [shiftSwaps, setShiftSwaps] = useState<ShiftSwapRequest[]>([]);
  const [exitClearances, setExitClearances] = useState<ExitClearanceRequest[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [employeeInventory, setEmployeeInventory] = useState<EmployeeInventory[]>([]);
  const [schedules, setSchedules] = useState<ScheduleEntry[]>([]);
  const [employeeDocuments, setEmployeeDocuments] = useState<
    Record<string, Partial<Record<EmployeeDocumentKind, string>>>
  >({});
  const [employeeDocumentMeta, setEmployeeDocumentMeta] = useState<
    Record<string, Partial<Record<EmployeeDocumentKind, EmployeeDocumentValidationMeta>>>
  >({});
  const [employeePersonal, setEmployeePersonal] = useState<Record<string, EmployeePersonalData>>({});
  const [localPhotos, setLocalPhotos] = useState<Record<string, { in?: string; out?: string }>>(
    loadLocalPhotos
  );
  const [wibNow, setWibNow] = useState(() => getWibComponents(new Date()));
  // Tema tampilan global (terang/gelap) — tersimpan lintas sesi.
  const [theme, setThemeState] = useState<ThemeMode>(loadStoredTheme);
  // Latar Cosmic (kepadatan bintang) & opasitas lapis kaca kartu — tersimpan lintas sesi.
  const [starDensity, setStarDensityState] = useState(() =>
    loadStoredPercent(LOCAL_STAR_DENSITY_KEY, STAR_DENSITY_DEFAULT)
  );
  const [cardOpacity, setCardOpacityState] = useState(() =>
    loadStoredPercent(LOCAL_CARD_OPACITY_KEY, CARD_OPACITY_DEFAULT)
  );
  const [glassBlur, setGlassBlurState] = useState(loadStoredGlassBlur);
  // Kekuatan latar Cosmic (gradasi + bintang) — tersimpan lintas sesi.
  const [bgStrength, setBgStrengthState] = useState(() =>
    loadStoredPercent(LOCAL_BG_STRENGTH_KEY, BG_STRENGTH_DEFAULT)
  );

  // Divisi dikelola oleh HRD (mulai kosong hingga HRD menambahkannya)
  const [divisions, setDivisions] = useState<string[]>(() =>
    loadStoredArray<string>(LOCAL_DIVISIONS_KEY, [])
  );

  // Jam kerja (shift) per divisi: Security 24 jam, Cleaning Service hanya sampai sore, dll.
  const [divisionShiftRules, setDivisionShiftRules] = useState<DivisionShiftRule[]>(loadDivisionShiftRules);
  const [shiftSwapDisabledDivisions, setShiftSwapDisabledDivisions] = useState<string[]>(() =>
    normalizeShiftSwapPolicy(
      loadStoredJson<Partial<ShiftSwapPolicySetting> | null>(
        LOCAL_SHIFT_SWAP_POLICY_KEY,
        DEFAULT_SHIFT_SWAP_POLICY
      )
    ).disabledDivisions
  );
  const effectiveDivisionShiftRules = useMemo(() => {
    const disabledSet = new Set(shiftSwapDisabledDivisions.map((d) => d.trim().toLowerCase()));
    const mapped = divisionShiftRules.map((rule) => ({
      ...rule,
      allowShiftSwap: !disabledSet.has(rule.division.trim().toLowerCase()),
    }));
    const present = new Set(mapped.map((r) => r.division.trim().toLowerCase()));
    for (const div of shiftSwapDisabledDivisions) {
      const key = div.trim().toLowerCase();
      if (present.has(key)) continue;
      present.add(key);
      mapped.push({
        ...resolveDivisionShiftRule(div, divisionShiftRules),
        allowShiftSwap: false,
      });
    }
    return mapped;
  }, [divisionShiftRules, shiftSwapDisabledDivisions]);

  const isDivisionShiftSwapAllowedFn: HrisContextValue['isDivisionShiftSwapAllowed'] = useCallback(
    (division) =>
      isDivisionShiftSwapAllowed(division, effectiveDivisionShiftRules, shiftSwapDisabledDivisions),
    [effectiveDivisionShiftRules, shiftSwapDisabledDivisions]
  );
  // supaya perhitungan jam kerja/telat pada render pertama sudah memakai shift kustom.
  const [customShiftTemplates, setCustomShiftTemplates] = useState<ShiftTemplate[]>(() => {
    const stored = normalizeCustomShiftTemplates(loadStoredJson<unknown>(LOCAL_SHIFT_TEMPLATES_KEY, []));
    registerShiftTemplates(stored);
    return stored;
  });

  // Shift bawaan yang disembunyikan oleh HRD; bawaan kosong agar semua shift standar aktif.
  const [hiddenShiftCodes, setHiddenShiftCodes] = useState<ShiftCode[]>(() => {
    const raw = loadStoredJson<unknown>(LOCAL_HIDDEN_SHIFT_TEMPLATES_KEY, null);
    const defaultHidden: ShiftCode[] = [];
    const stored = (Array.isArray(raw) ? raw : defaultHidden).filter(
      (code): code is ShiftCode => typeof code === 'string' && Boolean(findShiftTemplate(code))
    );
    registerHiddenShiftTemplates(stored);
    return stored;
  });

  const shiftConfigRef = useRef<ShiftConfigSnapshot>({
    divisions,
    divisionShiftRules,
    customShiftTemplates,
    hiddenShiftCodes,
  });
  shiftConfigRef.current = {
    divisions,
    divisionShiftRules,
    customShiftTemplates,
    hiddenShiftCodes,
  };
  const shiftConfigSeededRef = useRef(false);
  const shiftConfigSyncDepthRef = useRef(0);

  // Komponen gaji yang dapat diset global / per divisi / per karyawan
  const [payslipComponents, setPayslipComponents] = useState<PayslipComponent[]>(() =>
    loadStoredArray<PayslipComponent>(LOCAL_PAYSLIP_COMPONENTS_KEY, [])
  );

  const [payrollSettings, setPayrollSettings] = useState<PayrollSettings>(() =>
    mergePayrollSettings(
      loadStoredRecord<PayrollSettings>(LOCAL_PAYROLL_SETTINGS_KEY, DEFAULT_PAYROLL_SETTINGS)
    )
  );

  const [userPayrollConfigs, setUserPayrollConfigs] = useState<Record<string, UserPayrollConfig>>(
    () => loadStoredRecord<Record<string, UserPayrollConfig>>(LOCAL_USER_PAYROLL_CONFIGS_KEY, {})
  );
  const [employeeContracts, setEmployeeContracts] = useState<
    Record<string, EmployeeContractDocument>
  >(() => loadStoredRecord<Record<string, EmployeeContractDocument>>(LOCAL_EMPLOYEE_CONTRACTS_KEY, {}));
  const [contractTemplates, setContractTemplates] = useState<ContractTemplate[]>(() =>
    loadStoredArray<ContractTemplate>(LOCAL_CONTRACT_TEMPLATES_KEY, [])
  );
  // Todo list tasks created by Supervisor / HRD
  const [todos, setTodos] = useState<TodoTask[]>(() => loadStoredArray<TodoTask>(LOCAL_TODOS_KEY, []));
  const [attendanceLocation, setAttendanceLocation] = useState<AttendanceLocationSetting>(() =>
    normalizeAttendanceLocation(
      loadStoredJson<Partial<AttendanceLocationSetting> | null>(LOCAL_ATTENDANCE_LOCATION_KEY, null)
    )
  );

  const saveLocalPhoto = useCallback((recordId: string, kind: 'in' | 'out', dataUrl: string) => {
    setLocalPhotos((prev) => {
      const next = {
        ...prev,
        [recordId]: { ...(prev[recordId] ?? {}), [kind]: dataUrl },
      };
      try {
        sessionStorage.setItem(LOCAL_PHOTO_KEY, JSON.stringify(next));
      } catch {
        // Ignore sessionStorage quota limits
      }
      return next;
    });
  }, []);

  const clearLocalPhotosForRecord = useCallback((recordId: string) => {
    setLocalPhotos((prev) => {
      if (!prev[recordId]) return prev;
      const next = { ...prev };
      delete next[recordId];
      try {
        sessionStorage.setItem(LOCAL_PHOTO_KEY, JSON.stringify(next));
      } catch {
        // Ignore sessionStorage quota limits
      }
      return next;
    });
  }, []);

  // Terapkan tema ke <html> (.dark untuk Night Mode) dan simpan agar bertahan setelah refresh.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
    root.classList.remove('starlight');
    root.style.colorScheme = theme === 'light' ? 'light' : 'dark';
    try {
      localStorage.setItem(LOCAL_THEME_KEY, theme);
    } catch {
      // Abaikan storage yang tidak tersedia.
    }
  }, [theme]);

  // Simpan pengaturan tampilan agar bertahan setelah refresh.
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STAR_DENSITY_KEY, String(starDensity));
      localStorage.setItem(LOCAL_CARD_OPACITY_KEY, String(cardOpacity));
      localStorage.setItem(LOCAL_BG_STRENGTH_KEY, String(bgStrength));
      localStorage.setItem(LOCAL_GLASS_BLUR_KEY, String(glassBlur));
    } catch {
      // Abaikan storage yang tidak tersedia.
    }
  }, [starDensity, cardOpacity, bgStrength, glassBlur]);

  // Opasitas lapis kaca kartu dipasang sebagai variabel di <html>; token
  // --sbm-surface* (terang & gelap) mengalikannya, jadi kartu, panel, modal, dan
  // baris zebra tabel ikut menyesuaikan tanpa kelas tambahan per elemen.
  useEffect(() => {
    document.documentElement.style.setProperty('--sbm-card-opacity', String(cardOpacity / 100));
  }, [cardOpacity]);

  // Kekuatan blur lapis kaca dipasang sebagai variabel di <html>; token
  // backdrop-filter (kartu, panel, modal, navbar bawah) memakai variabel ini,
  // jadi satu penggeser mengatur ketebalan kaca tanpa kelas tambahan.
  useEffect(() => {
    document.documentElement.style.setProperty('--sbm-glass-blur', `${glassBlur}px`);
    // 0–1: dipakai lapisan kabut acrylic di atas langit (lihat index.css).
    document.documentElement.style.setProperty('--sbm-frost-level', String(glassBlur / GLASS_BLUR_MAX));
  }, [glassBlur]);

  // Kekuatan latar dipasang sebagai variabel di <html>; aturan .sbm-starry-sky*
  // memakai opasitas pembungkus langit, jadi gradasi + bintang + kanvas turun
  // bersama dan yang tersisa hanya warna dasar halaman.
  useEffect(() => {
    document.documentElement.style.setProperty('--sbm-bg-strength', String(bgStrength / 100));
  }, [bgStrength]);

  const setTheme = useCallback((mode: ThemeMode) => setThemeState(mode), []);
  const setStarDensity = useCallback((value: number) => {
    setStarDensityState((prev) => clampPercent(value, prev));
  }, []);
  const setCardOpacity = useCallback((value: number) => {
    setCardOpacityState((prev) => clampPercent(value, prev));
  }, []);
  const setGlassBlur = useCallback((value: number) => {
    setGlassBlurState((prev) => clampGlassBlur(value, prev));
  }, []);
  const setBgStrength = useCallback((value: number) => {
    setBgStrengthState((prev) => clampPercent(value, prev));
  }, []);
  const toggleTheme = useCallback(
    () => setThemeState((prev) => (prev === 'light' ? 'dark' : 'light')),
    []
  );

  // Live WIB Clock
  useEffect(() => {
    const timer = window.setInterval(() => {
      setWibNow(getWibComponents(new Date()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Menahan pembaruan state onAuthStateChanged selama proses sign-in interaktif
  // memverifikasi keanggotaan akun di koleksi `employees`, agar LoginView tidak berkedip.
  const verifyingInteractiveLoginRef = useRef(false);

  // Listen to Supabase Auth state
  useEffect(() => {
    const oauthErr = consumeOAuthCallbackErrorFromUrl();
    if (oauthErr) {
      setAccountDisabledNotice(oauthErr);
    }
    if (!supabase) {
      setAuthReady(true);
      return;
    }
    let mounted = true;
    const client = supabase;
    void adoptImplicitSessionFromUrl()
      .then((callback) => {
        if (!mounted) return null;
        if (callback.error) setAccountDisabledNotice(callback.error);
        if (callback.recovery) setIsPasswordRecovery(true);
        return client.auth.getSession();
      })
      .then((result) => {
        if (!mounted || !result) return;
        if (verifyingInteractiveLoginRef.current) return;
        const { data, error } = result;
        if (error) {
          setAccountDisabledNotice(mapSupabaseAuthError(error));
        }
        const appUser = toAppAuthUser(data.session?.user);
        setFirebaseUser(appUser);
        setAuthReady(true);
        if (!appUser || !appUser.emailVerified) {
          setProfileReady(false);
        }
      })
      .catch((err) => {
        if (!mounted) return;
        console.error('Gagal memulihkan sesi autentikasi:', err);
        setAccountDisabledNotice(mapSupabaseAuthError(err));
        setAuthReady(true);
      });
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      }
      if (verifyingInteractiveLoginRef.current) return;
      const appUser = toAppAuthUser(session?.user);
      setFirebaseUser(appUser);
      setAuthReady(true);
      if (!appUser || !appUser.emailVerified) {
        setProfileReady(false);
      }
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const isFirebaseSynced = Boolean(firebaseUser && firebaseUser.emailVerified);
  const isBootstrapAdmin = Boolean(
    isFirebaseSynced && firebaseUser?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
  );

  // Sinkronkan langganan Web Push setiap sesi terverifikasi aktif. Tidak pernah
  // memunculkan prompt izin; prompt hanya dari tombol di Pengaturan.
  useEffect(() => {
    if (!isFirebaseSynced) return;
    void syncPushSubscription().catch((err) => {
      console.warn('[push] Sinkronisasi langganan gagal:', err);
    });
  }, [isFirebaseSynced]);

  const syncShiftConfigToFirestore = useCallback(
    async (
      partial: Partial<ShiftConfigSnapshot>,
      updatedByName?: string,
      options?: { scopedDivision?: Division }
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      const merged = normalizeShiftConfigSetting({
        ...shiftConfigRef.current,
        ...partial,
      });
      shiftConfigRef.current = merged;
      if (!isFirebaseSynced) return { ok: true };
      shiftConfigSyncDepthRef.current += 1;
      try {
        await setDoc(doc(db, 'appSettings', 'shift_config'), {
          ...merged,
          ...(options?.scopedDivision ? { scopedDivision: options.scopedDivision } : {}),
          updatedBy: sanitizeString(updatedByName ?? firebaseUser?.displayName ?? 'HRD', 100),
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : typeof err === 'object' && err !== null && 'message' in err
              ? String(err.message)
              : String(err);
        console.warn('Simpan /appSettings/shift_config ke Firestore gagal, tersimpan lokal:', err);
        return { ok: false, error: msg || 'Gagal menyimpan konfigurasi shift ke server.' };
      } finally {
        shiftConfigSyncDepthRef.current = Math.max(0, shiftConfigSyncDepthRef.current - 1);
      }
    },
    [firebaseUser?.displayName, isFirebaseSynced]
  );

  const syncPayrollConfigToFirestore = useCallback(
    async (
      nextSettings: PayrollSettings,
      nextComponents: PayslipComponent[],
      nextUserConfigs: Record<string, UserPayrollConfig>,
      updatedByName?: string,
      changedUserUid?: string
    ): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!isFirebaseSynced) return { ok: true };
      if (!isBootstrapAdmin && selfRole !== 'hrd') return { ok: true };
      try {
        const cleanJson = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
        const mergedSettings = cleanJson(mergePayrollSettings(nextSettings));
        const cleanComponents = cleanJson(nextComponents);
        const updatedBy = sanitizeString(updatedByName ?? firebaseUser?.displayName ?? 'HRD', 100);

        await setDoc(doc(db, 'payrollSettings', 'global'), {
          payrollSettings: mergedSettings,
          payslipComponents: cleanComponents,
          updatedBy,
          updatedAt: serverTimestamp(),
        });

        const uidsToSync = changedUserUid
          ? [changedUserUid]
          : Array.from(
              new Set([
                ...Object.keys(nextUserConfigs),
                ...cleanComponents
                  .filter((c) => c.scope === 'employee' && Boolean(c.employeeUid))
                  .map((c) => c.employeeUid as string),
              ])
            );
        const results = await Promise.allSettled(
          uidsToSync.map((targetUid) => {
            const cfg = cleanJson(nextUserConfigs[targetUid] ?? { workDaysTarget: 0 });
            const empComponents = cleanComponents.filter(
              (c) => c.scope === 'employee' && c.employeeUid === targetUid
            );
            return setDoc(doc(db, 'userPayrollConfigs', targetUid), {
              ...cfg,
              uid: targetUid,
              employeeComponents: empComponents,
              updatedBy,
              updatedAt: serverTimestamp(),
            });
          })
        );
        const failed = results.find((r) => r.status === 'rejected');
        if (failed && failed.status === 'rejected') {
          throw failed.reason;
        }
        return { ok: true };
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : typeof err === 'object' && err !== null && 'message' in err
              ? String(err.message)
              : String(err);
        return { ok: false, error: msg || 'Gagal menyimpan konfigurasi payroll ke database.' };
      }
    },
    [firebaseUser?.displayName, isBootstrapAdmin, isFirebaseSynced, selfRole]
  );

  const clearSensitiveSessionData = useCallback((wipeStorage: boolean) => {
    setEmployees([]);
    setAttendance([]);
    setLeaves([]);
    setOvertimes([]);
    setShiftSwaps([]);
    setExitClearances([]);
    setInventoryItems([]);
    setEmployeeInventory([]);
    setSchedules([]);
    setEmployeeDocuments({});
    setEmployeeDocumentMeta({});
    setEmployeePersonal({});
    setEmployeeContracts({});
    setPayslipComponents([]);
    setPayrollSettings(DEFAULT_PAYROLL_SETTINGS);
    setUserPayrollConfigs({});
    setTodos([]);
    setLocalPhotos({});
    if (wipeStorage) {
      const sensitiveLocalKeys = [
        LOCAL_TODOS_KEY,
        LOCAL_PAYSLIP_COMPONENTS_KEY,
        LOCAL_PAYROLL_SETTINGS_KEY,
        LOCAL_USER_PAYROLL_CONFIGS_KEY,
        LOCAL_EMPLOYEE_CONTRACTS_KEY,
      ];
      for (const key of sensitiveLocalKeys) {
        try {
          localStorage.removeItem(key);
        } catch {
          // ignore storage errors
        }
      }
      try {
        sessionStorage.removeItem(LOCAL_PHOTO_KEY);
      } catch {
        // ignore storage errors
      }
    }
  }, []);

  // Kosongkan data HRIS sensitif saat tidak ada sesi Firebase terverifikasi (mis. setelah logout).
  useEffect(() => {
    if (!isFirebaseSynced) {
      clearSensitiveSessionData(false);
    }
  }, [clearSensitiveSessionData, isFirebaseSynced]);

  const closeSessionWithNotice = useCallback(async (message: string) => {
    setAccountDisabledNotice(message);
    setProfileReady(false);
    setSelfRole(null);
    await detachPushSubscription().catch(() => undefined);
    if (supabase) {
      await supabase.auth.signOut().catch(() => undefined);
    }
  }, []);

  /**
   * "Nonaktifkan" di menu Data Karyawan menulis `active: false` pada dokumen kepegawaian,
   * sedangkan akun Firebase Auth-nya tetap hidup. Gerbang ini menutup sesi karyawan nonaktif
   * dan menyimpan alasannya untuk ditampilkan LoginView.
   */
  const closeDeactivatedSession = useCallback(
    async (employeeName?: string) => {
      await closeSessionWithNotice(buildDeactivatedAccountNotice(employeeName));
    },
    [closeSessionWithNotice]
  );

  /**
   * Gerbang akun tak terdaftar: menolak user yang lolos autentikasi Firebase (mis. Google
   * Sign-In) namun belum didaftarkan Admin HRD di koleksi `employees/{uid}`.
   */
  const closeUnregisteredSession = useCallback(async () => {
    await closeSessionWithNotice(UNREGISTERED_ACCOUNT_NOTICE);
  }, [closeSessionWithNotice]);

  // Ensure Firestore employee profile exists (strictly Bootstrap Admin only) and reject unregistered users
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified) return;

    let cancelled = false;
    const ensureProfile = async () => {
      const empPath = `employees/${firebaseUser.uid}`;
      const empRef = doc(db, 'employees', firebaseUser.uid);
      try {
        const snap = await getDoc(empRef);
        const existingEmployee = snap.exists() ? (snap.data() as Employee) : null;
        const decision = evaluateEmployeeLoginAccess({
          emailVerified: Boolean(firebaseUser.emailVerified),
          isBootstrapAdmin,
          employeeRecord: existingEmployee
            ? { active: existingEmployee.active, name: existingEmployee.name }
            : null,
        });

        if (!decision.allowed) {
          if (!cancelled) {
            await closeSessionWithNotice(decision.message);
          }
          return;
        }

        if (decision.autoCreateBootstrapProfile) {
          const nowWib = getWibComponents(new Date());
          const division: Division = 'HRD';
          const shiftCode: ShiftCode = 'REGULER';
          const email = sanitizeString(firebaseUser.email || 'user@sinarbungamas.co.id', 120);
          const fallbackName = email.split('@')[0]?.replace(/[._-]+/g, ' ') || 'Admin HRD SBM';
          const rawName = firebaseUser.displayName || fallbackName;
          const name = sanitizeString(rawName.length >= 2 ? rawName : 'Admin HRD SBM', 100);
          const position = sanitizeString('HR Manager', 80);
          const comp = getDivisionCompensationDefaults(division);
          const nik = buildEmployeeNik('hrd', nowWib.isoDate, 1);
          const contractEnd = `${nowWib.year + 1}-${String(nowWib.month + 1).padStart(2, '0')}-${String(nowWib.day).padStart(2, '0')}`;

          await setDoc(empRef, {
            uid: firebaseUser.uid,
            nik,
            name,
            position,
            division,
            role: 'hrd',
            supervisorUid: '',
            shiftCode,
            email,
            phone: '',
            address: 'Jakarta',
            joinDate: nowWib.isoDate,
            contractType: comp.contractType,
            contractEnd,
            contractSigned: false,
            contractSignedAt: '',
            baseSalary: comp.baseSalary,
            leaveQuota: 12,
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        if (!cancelled) setProfileReady(true);
      } catch (err) {
        if (cancelled) return;
        if (!isBootstrapAdmin) {
          await closeSessionWithNotice(
            firebaseErrorCode(err) === 'permission-denied'
              ? UNREGISTERED_ACCOUNT_NOTICE
              : 'Gagal memverifikasi data akun di server HRD. Silakan coba masuk kembali.'
          );
          return;
        }
        console.error('Supabase DB Error:', OperationType.WRITE, empPath, err);
        await closeSessionWithNotice(
          'Gagal menginisialisasi profil Admin HRD di Supabase. Periksa data master & kebijakan RLS.'
        );
      }
    };

    void ensureProfile();
    return () => {
      cancelled = true;
    };
  }, [authReady, firebaseUser, isBootstrapAdmin, closeSessionWithNotice]);

  // Attach Firestore real-time listeners strictly after Firebase Auth + profile are ready
  useEffect(() => {
    if (!authReady || !firebaseUser || !firebaseUser.emailVerified || !profileReady) return;

    const uid = firebaseUser.uid;
    const unsubs: Array<() => void> = [];
    let cancelled = false;
    const isHrdSession = isBootstrapAdmin || selfRole === 'hrd';

    // 'all' = HRD, 'own' = karyawan, 'supervised' = pengajuan sendiri + pengajuan bawahan se-divisi
    const scope: CollectionScope = isHrdSession
      ? 'all'
      : selfRole === 'supervisor'
        ? 'supervised'
        : 'own';

    const attachListeners = async () => {
      if (!isBootstrapAdmin && selfRole === 'hrd') {
        try {
          await supabase?.auth.refreshSession();
        } catch {
          // Abaikan bila offline; token saat ini tetap dipakai.
        }
        if (cancelled) return;
      }

      if (isHrdSession) {
        if (isBootstrapAdmin) setSelfRole('hrd');
        unsubs.push(
          onSnapshot(
            collection(db, 'employees'),
            (snap) => {
              const list = snap.docs.map((d) => d.data() as Employee);
              list.sort((a, b) => a.nik.localeCompare(b.nik));
              if (!isBootstrapAdmin) {
                const self = list.find((e) => e.uid === uid);
                if (!self) {
                  void closeUnregisteredSession();
                  return;
                }
                if (self.active === false) {
                  void closeDeactivatedSession(self.name);
                  return;
                }
                if (self.role !== 'hrd') {
                  setSelfRole(self.role);
                }
              }
              setEmployees(list);
            },
            (err) => {
              if (isBootstrapAdmin) {
                handleFirestoreError(err, OperationType.LIST, 'employees');
              } else {
                console.warn('Gagal memuat seluruh karyawan untuk akun HRD (periksa kebijakan RLS Supabase):', err);
                unsubs.push(
                  onSnapshot(
                    doc(db, 'employees', uid),
                    (snap) => {
                      const data = snap.exists() ? (snap.data() as Employee) : null;
                      if (!data) {
                        void closeUnregisteredSession();
                        return;
                      }
                      if (data.active === false) {
                        void closeDeactivatedSession(data.name);
                        return;
                      }
                      setEmployees([data]);
                    },
                    (innerErr) => handleFirestoreError(innerErr, OperationType.GET, `employees/${uid}`)
                  )
                );
              }
            }
          )
        );
      } else {
        // Supervisor: profil sendiri + profil bawahan langsung (supervisorUid == uid) untuk roster tim.
        let self: Employee | null = null;
        const reports = new Map<string, Employee>();
        const publishEmployees = () => {
          const list = self ? [self, ...Array.from(reports.values())] : Array.from(reports.values());
          const byUid = new Map(list.map((e) => [e.uid, e]));
          const merged = Array.from(byUid.values()).sort((a, b) => a.nik.localeCompare(b.nik));
          setEmployees(merged);
        };
        unsubs.push(
          onSnapshot(
            doc(db, 'employees', uid),
            (snap) => {
              const data = snap.exists() ? (snap.data() as Employee) : null;
              if (!data) {
                void closeUnregisteredSession();
                return;
              }
              if (data.active === false) {
                // HRD menonaktifkan akun ini selagi aplikasinya terbuka: sesi langsung ditutup.
                void closeDeactivatedSession(data.name);
                return;
              }
              self = data;
              setSelfRole(self.role ?? 'employee');
              publishEmployees();
            },
            (err) => handleFirestoreError(err, OperationType.GET, `employees/${uid}`)
          )
        );
        if (selfRole === 'supervisor') {
          unsubs.push(
            onSnapshot(
              query(collection(db, 'employees'), where('supervisorUid', '==', uid)),
              (snap) => {
                reports.clear();
                snap.docs.forEach((d) => {
                  const emp = d.data() as Employee;
                  reports.set(emp.uid, emp);
                });
                publishEmployees();
              },
              (err) => handleFirestoreError(err, OperationType.LIST, 'employees')
            )
          );
        }
      }

    const mergeById = <T extends { id: string }>(lists: T[][]): T[] => {
      const byId = new Map<string, T>();
      for (const list of lists) {
        for (const item of list) byId.set(item.id, item);
      }
      return Array.from(byId.values());
    };

    const bindCollection = <T extends { id: string }>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      sortFn: (a: T, b: T) => number,
      supervised = false,
      /** true = katalog global (semua peran membaca daftar yang sama). */
      globalRead = false
    ) => {
      const readAll = (snap: { docs: Array<{ id: string; data: () => unknown }> }) =>
        snap.docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as T);
      const emit = (lists: T[][]) => {
        const items = mergeById(lists);
        items.sort(sortFn);
        setter(items);
      };
      const onError = (err: unknown) => handleFirestoreError(err, OperationType.LIST, colName);

      if (globalRead) {
        unsubs.push(
          onSnapshot(
            collection(db, colName),
            (snap) => emit([readAll(snap)]),
            onError
          )
        );
        return;
      }

      if (scope === 'all') {
        unsubs.push(
          onSnapshot(
            collection(db, colName),
            (snap) => emit([readAll(snap)]),
            (err) => {
              if (isBootstrapAdmin) {
                onError(err);
                return;
              }
              console.warn(`Fallback query ${colName} ke dokumen milik sendiri (klaim HRD belum aktif):`, err);
              unsubs.push(
                onSnapshot(
                  query(collection(db, colName), where('uid', '==', uid)),
                  (snap) => emit([readAll(snap)]),
                  onError
                )
              );
            }
          )
        );
        return;
      }

      if ((scope === 'own' || !supervised) && colName !== 'shiftSwaps') {
        unsubs.push(
          onSnapshot(query(collection(db, colName), where('uid', '==', uid)), (snap) => emit([readAll(snap)]), onError)
        );
        return;
      }

      // Gabungkan dokumen sendiri + dokumen bawahan (supervisor) + tukar shift yang ditujukan ke user ini (targetUid).
      const parts = new Map<string, T[]>();
      const track = (key: string) => (snap: { docs: Array<{ id: string; data: () => unknown }> }) => {
        parts.set(key, readAll(snap));
        emit(Array.from(parts.values()));
      };
      if (scope === 'supervised' && supervised && colName === 'attendance') {
        unsubs.push(
          onSnapshot(
            collection(db, 'attendance'),
            track('supervised'),
            onError
          )
        );
      } else {
        unsubs.push(
          onSnapshot(query(collection(db, colName), where('uid', '==', uid)), track('own'), onError)
        );
        if (scope === 'supervised' && supervised) {
          unsubs.push(
            onSnapshot(
              query(collection(db, colName), where('supervisorUid', '==', uid)),
              track('supervised'),
              onError
            )
          );
        }
      }
      if (colName === 'shiftSwaps') {
        unsubs.push(
          onSnapshot(
            query(collection(db, colName), where('targetUid', '==', uid)),
            track('targetPeer'),
            (err) => console.warn('Query shiftSwaps targetUid dilewati:', err)
          )
        );
      }
    };

    bindCollection<AttendanceRecord>(
      'attendance',
      setAttendance,
      (a, b) => `${b.date} ${b.clockInTime}`.localeCompare(`${a.date} ${a.clockInTime}`),
      true
    );
    bindCollection<LeaveRequest>(
      'leaves',
      setLeaves,
      (a, b) => b.createdLabel.localeCompare(a.createdLabel),
      true
    );
    bindCollection<OvertimeRequest>(
      'overtimes',
      setOvertimes,
      (a, b) => b.createdLabel.localeCompare(a.createdLabel),
      true
    );
    bindCollection<ShiftSwapRequest>(
      'shiftSwaps',
      setShiftSwaps,
      (a, b) => b.createdLabel.localeCompare(a.createdLabel),
      true
    );
    bindCollection<ExitClearanceRequest>(
      'exitClearances',
      setExitClearances,
      (a, b) => b.createdLabel.localeCompare(a.createdLabel),
      true
    );
    bindCollection<InventoryItem>(
      'inventoryItems',
      setInventoryItems,
      (a, b) => a.name.localeCompare(b.name),
      false,
      true
    );
    bindCollection<EmployeeInventory>(
      'employeeInventory',
      setEmployeeInventory,
      (a, b) =>
        `${a.status === 'Dipegang' ? '0' : '1'}_${a.employeeName}_${a.itemName}`.localeCompare(
          `${b.status === 'Dipegang' ? '0' : '1'}_${b.employeeName}_${b.itemName}`
        )
    );
    bindCollection<ScheduleEntry>(
      'schedules',
      setSchedules,
      (a, b) => b.date.localeCompare(a.date),
      true
    );
    // Dokumen gambar (KTP/KK): HRD memuat semuanya, karyawan hanya miliknya sendiri.
    const readDocuments = (snap: { docs: Array<{ data: () => unknown }> }) => {
      const next: Record<string, Partial<Record<EmployeeDocumentKind, string>>> = {};
      const nextMeta: Record<
        string,
        Partial<Record<EmployeeDocumentKind, EmployeeDocumentValidationMeta>>
      > = {};
      for (const docSnap of snap.docs) {
        const data = docSnap.data() as {
          uid?: string;
          kind?: EmployeeDocumentKind;
          dataUrl?: string;
          validationStatus?: DocumentValidationStatus | '';
          validationNotes?: string;
          validatedBy?: string;
          validatedAt?: string;
        };
        if (!data.uid || !isEmployeeDocumentKind(data.kind) || !data.dataUrl) continue;
        next[data.uid] = { ...next[data.uid], [data.kind]: data.dataUrl };
        const status: DocumentValidationStatus =
          data.validationStatus === 'Valid' ||
          data.validationStatus === 'Ditolak' ||
          data.validationStatus === 'Menunggu'
            ? data.validationStatus
            : 'Menunggu';
        nextMeta[data.uid] = {
          ...nextMeta[data.uid],
          [data.kind]: {
            validationStatus: status,
            validationNotes: data.validationNotes ?? '',
            validatedBy: data.validatedBy ?? '',
            validatedAt: data.validatedAt ?? '',
          },
        };
      }
      setEmployeeDocuments(next);
      setEmployeeDocumentMeta(nextMeta);
    };
    unsubs.push(
      onSnapshot(
        scope === 'all' || scope === 'supervised'
          ? collection(db, 'employeeDocuments')
          : query(collection(db, 'employeeDocuments'), where('uid', '==', uid)),
        readDocuments,
        (err) => {
          if (scope === 'all' && !isBootstrapAdmin) {
            unsubs.push(
              onSnapshot(
                query(collection(db, 'employeeDocuments'), where('uid', '==', uid)),
                readDocuments,
                (innerErr) => handleFirestoreError(innerErr, OperationType.LIST, 'employeeDocuments')
              )
            );
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'employeeDocuments');
        }
      )
    );

    // Data pribadi (KTP/KK, bank, kontak darurat): HRD memuat semuanya, supervisor bawahan, karyawan hanya miliknya.
    const readProfiles = (snap: { docs: Array<{ id: string; data: () => unknown }> }) => {
      const next: Record<string, EmployeePersonalData> = {};
      for (const docSnap of snap.docs) {
        const { uid: profileUid, updatedAt, ...personal } = docSnap.data() as EmployeeProfile;
        next[profileUid ?? docSnap.id] = personal;
      }
      setEmployeePersonal(next);
    };
    unsubs.push(
      onSnapshot(
        scope === 'all' || scope === 'supervised'
          ? collection(db, 'employeeProfiles')
          : query(collection(db, 'employeeProfiles'), where('uid', '==', uid)),
        readProfiles,
        (err) => {
          if (scope === 'all' && !isBootstrapAdmin) {
            unsubs.push(
              onSnapshot(
                query(collection(db, 'employeeProfiles'), where('uid', '==', uid)),
                readProfiles,
                (innerErr) => handleFirestoreError(innerErr, OperationType.LIST, 'employeeProfiles')
              )
            );
            return;
          }
          handleFirestoreError(err, OperationType.LIST, 'employeeProfiles');
        }
      )
    );

    // Konten teks perjanjian kerja PKO/PKWT (/employeeContracts): fallback ke cache lokal bila rules belum dideploy.
    unsubs.push(
      onSnapshot(
        scope === 'all'
          ? collection(db, 'employeeContracts')
          : query(collection(db, 'employeeContracts'), where('uid', '==', uid)),
        (snap) => {
          const next: Record<string, EmployeeContractDocument> = {};
          for (const docSnap of snap.docs) {
            const data = docSnap.data() as Partial<EmployeeContractDocument>;
            const docUid = data.uid ?? docSnap.id;
            if (!docUid || !data.contractNumber || !Array.isArray(data.clauses)) continue;
            next[docUid] = {
              uid: docUid,
              contractNumber: data.contractNumber,
              introText: data.introText ?? '',
              clauses: data.clauses.filter((c): c is string => typeof c === 'string'),
              notes: data.notes ?? '',
              templateId: data.templateId || undefined,
              templateTitle: data.templateTitle ?? '',
              contractType:
                data.contractType === 'PKO' || data.contractType === 'PKWTT'
                  ? data.contractType
                  : 'PKWT',
              assignedAt: data.assignedAt ?? '',
              assignedBy: data.assignedBy ?? '',
              signatureDataUrl: data.signatureDataUrl ?? '',
              consentAt: data.consentAt ?? '',
              signedAt: data.signedAt ?? '',
              signedScanUrl: data.signedScanUrl ?? '',
              signedScanUploadedAt: data.signedScanUploadedAt ?? '',
              signedScanReviewStatus:
                data.signedScanReviewStatus ??
                (data.signedScanUrl ? 'Menunggu' : 'Belum'),
              signedScanReviewNotes: data.signedScanReviewNotes ?? '',
              signedScanReviewedBy: data.signedScanReviewedBy ?? '',
              signedScanReviewedAt: data.signedScanReviewedAt ?? '',
              signedScanUploadedBy: data.signedScanUploadedBy ?? '',
              updatedAt: data.updatedAt,
            };
          }
          setEmployeeContracts(next);
          saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, next);
        },
        (err) => {
          console.warn('Sinkronisasi /employeeContracts memakai cache lokal:', err);
        }
      )
    );

    // Template kontrak buatan HRD (/contractTemplates). Karyawan tidak perlu
    // membaca katalog template; isi dokumen sudah disalin ke kontrak masing-masing
    // saat distribusi, sehingga listener ini hanya dipasang pada sesi HRD.
    if (isHrdSession) {
      unsubs.push(
        onSnapshot(
          collection(db, 'contractTemplates'),
          (snap) => {
            const next: ContractTemplate[] = [];
            for (const docSnap of snap.docs) {
              const data = docSnap.data() as Partial<ContractTemplate>;
              if (!data.title || !data.contractNumber || !Array.isArray(data.clauses)) continue;
              next.push({
                id: data.id ?? docSnap.id,
                title: data.title,
                contractType:
                  data.contractType === 'PKO' || data.contractType === 'PKWTT'
                    ? data.contractType
                    : 'PKWT',
                contractNumber: data.contractNumber,
                introText: data.introText ?? '',
                clauses: data.clauses.filter((c): c is string => typeof c === 'string'),
                notes: data.notes ?? '',
                createdBy: data.createdBy ?? '',
                createdAt: data.createdAt ?? '',
                updatedAt: data.updatedAt ?? '',
              });
            }
            next.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
            setContractTemplates(next);
            saveStoredJson(LOCAL_CONTRACT_TEMPLATES_KEY, next);
          },
          (err) => {
            console.warn('Sinkronisasi /contractTemplates memakai cache lokal:', err);
          }
        )
      );
    }

    // Pengaturan lokasi & radius presensi (/appSettings/attendance_location)
    unsubs.push(
      onSnapshot(
        doc(db, 'appSettings', 'attendance_location'),
        (snap) => {
          if (!snap.exists()) return;
          const data = snap.data() as Partial<AttendanceLocationSetting>;
          const normalized = normalizeAttendanceLocation(data);
          setAttendanceLocation(normalized);
          saveStoredJson(LOCAL_ATTENDANCE_LOCATION_KEY, normalized);
        },
        (err) => {
          console.warn('Sinkronisasi /appSettings/attendance_location memakai cache lokal:', err);
        }
      )
    );

    // Kebijakan divisi yang diizinkan / tidak diizinkan tukar shift (/appSettings/shift_swap_policy)
    unsubs.push(
      onSnapshot(
        doc(db, 'appSettings', 'shift_swap_policy'),
        (snap) => {
          if (!snap.exists()) return;
          const normalized = normalizeShiftSwapPolicy(snap.data() as Partial<ShiftSwapPolicySetting>);
          setShiftSwapDisabledDivisions(normalized.disabledDivisions);
          saveStoredJson(LOCAL_SHIFT_SWAP_POLICY_KEY, normalized);
        },
        (err) => {
          console.warn('Sinkronisasi /appSettings/shift_swap_policy memakai cache lokal:', err);
        }
      )
    );

    // Konfigurasi divisi, jam kerja, batas toleransi absensi, & katalog shift (/appSettings/shift_config)
    unsubs.push(
      onSnapshot(
        doc(db, 'appSettings', 'shift_config'),
        (snap) => {
          if (shiftConfigSyncDepthRef.current > 0) return;
          if (!snap.exists()) {
            const localSnap = shiftConfigRef.current;
            const hasLocalConfig =
              localSnap.divisions.length > 0 ||
              localSnap.divisionShiftRules.length > 0 ||
              localSnap.customShiftTemplates.length > 0;
            if (isHrdSession && hasLocalConfig && !shiftConfigSeededRef.current) {
              shiftConfigSeededRef.current = true;
              const clean = normalizeShiftConfigSetting(localSnap);
              void setDoc(doc(db, 'appSettings', 'shift_config'), {
                ...clean,
                updatedBy: sanitizeString(firebaseUser.displayName ?? firebaseUser.email ?? 'HRD', 100),
                updatedAt: serverTimestamp(),
              }).catch(() => undefined);
            }
            return;
          }
          const normalized = normalizeShiftConfigSetting(snap.data() as Partial<ShiftConfigSnapshot>);
          registerShiftTemplates(normalized.customShiftTemplates);
          registerHiddenShiftTemplates(normalized.hiddenShiftCodes);
          saveStoredJson(LOCAL_DIVISIONS_KEY, normalized.divisions);
          saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, normalized.divisionShiftRules);
          saveStoredJson(LOCAL_SHIFT_TEMPLATES_KEY, normalized.customShiftTemplates);
          saveStoredJson(LOCAL_HIDDEN_SHIFT_TEMPLATES_KEY, normalized.hiddenShiftCodes);
          setDivisions(normalized.divisions);
          setDivisionShiftRules(normalized.divisionShiftRules);
          setCustomShiftTemplates(normalized.customShiftTemplates);
          setHiddenShiftCodes(normalized.hiddenShiftCodes);
        },
        (err) => {
          console.warn('Sinkronisasi /appSettings/shift_config memakai cache lokal:', err);
        }
      )
    );

    // Konfigurasi payroll & override per karyawan (dipisah berdasarkan hak akses)
    if (isHrdSession) {
      let legacyMigrated = false;
      unsubs.push(
        onSnapshot(
          doc(db, 'payrollSettings', 'global'),
          async (snap) => {
            if (!snap.exists()) {
              if (!legacyMigrated) {
                legacyMigrated = true;
                try {
                  const legacySnap = await getDoc(doc(db, 'appSettings', 'payroll_config'));
                  if (legacySnap.exists()) {
                    const legacy = legacySnap.data() as {
                      payrollSettings?: Partial<PayrollSettings>;
                      payslipComponents?: PayslipComponent[];
                      userPayrollConfigs?: Record<string, UserPayrollConfig>;
                    };
                    const mergedSettings = mergePayrollSettings(legacy.payrollSettings ?? {});
                    const cleanComponents = Array.isArray(legacy.payslipComponents)
                      ? legacy.payslipComponents
                      : [];
                    const cleanUserCfgs =
                      legacy.userPayrollConfigs && typeof legacy.userPayrollConfigs === 'object'
                        ? legacy.userPayrollConfigs
                        : {};
                    setPayrollSettings(mergedSettings);
                    setPayslipComponents(cleanComponents);
                    saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, cleanComponents);
                    setUserPayrollConfigs(cleanUserCfgs);
                    const cleanJson = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
                    const { invoiceSettings: _inv, ...pubSettings } = cleanJson(mergedSettings);
                    await setDoc(doc(db, 'payrollSettings', 'global'), {
                      payrollSettings: cleanJson(mergedSettings),
                      payslipComponents: cleanJson(cleanComponents),
                      updatedBy: 'Migrasi Sistem',
                      updatedAt: serverTimestamp(),
                    });
                    await setDoc(doc(db, 'payrollPublicConfig', 'global'), {
                      payrollSettings: pubSettings,
                      payslipComponents: cleanJson(
                        cleanComponents.filter((c) => c.scope !== 'employee')
                      ),
                      updatedBy: 'Migrasi Sistem',
                      updatedAt: serverTimestamp(),
                    });
                    for (const [tUid, cfg] of Object.entries(cleanUserCfgs)) {
                      await setDoc(doc(db, 'userPayrollConfigs', tUid), {
                        ...cleanJson(cfg),
                        uid: tUid,
                        employeeComponents: cleanJson(
                          cleanComponents.filter((c) => c.scope === 'employee' && c.employeeUid === tUid)
                        ),
                        updatedBy: 'Migrasi Sistem',
                        updatedAt: serverTimestamp(),
                      });
                    }
                    await deleteDoc(doc(db, 'appSettings', 'payroll_config')).catch(() => undefined);
                  }
                } catch {
                  // Abaikan jika legacy doc tidak ada atau izin belum siap.
                }
              }
              return;
            }
            const data = snap.data() as {
              payrollSettings?: Partial<PayrollSettings>;
              payslipComponents?: PayslipComponent[];
            };
            if (data.payrollSettings && typeof data.payrollSettings === 'object') {
              const mergedSettings = mergePayrollSettings(data.payrollSettings);
              setPayrollSettings(mergedSettings);
              saveStoredJson(LOCAL_PAYROLL_SETTINGS_KEY, mergedSettings);
            }
            if (Array.isArray(data.payslipComponents)) {
              setPayslipComponents(data.payslipComponents);
              saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, data.payslipComponents);
            }
          },
          (err) => {
            console.warn('Sinkronisasi /payrollSettings/global gagal:', err);
          }
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'userPayrollConfigs'),
          (snap) => {
            const next: Record<string, UserPayrollConfig> = {};
            for (const docSnap of snap.docs) {
              const {
                uid: cfgUid,
                employeeComponents: _empComps,
                updatedBy: _upBy,
                updatedAt: _upAt,
                ...rest
              } = docSnap.data() as UserPayrollConfig & {
                uid?: string;
                employeeComponents?: PayslipComponent[];
                updatedBy?: string;
              };
              next[cfgUid ?? docSnap.id] = rest as UserPayrollConfig;
            }
            setUserPayrollConfigs(next);
            saveStoredJson(LOCAL_USER_PAYROLL_CONFIGS_KEY, next);
          },
          (err) => {
            console.warn('Sinkronisasi /userPayrollConfigs gagal:', err);
          }
        )
      );
    } else {
      let publicComponentsCache: PayslipComponent[] = [];
      let ownComponentsCache: PayslipComponent[] = [];
      const publishEmployeeComponents = () => {
        const combined = [...ownComponentsCache, ...publicComponentsCache];
        setPayslipComponents(combined);
        saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, combined);
      };
      unsubs.push(
        onSnapshot(
          doc(db, 'payrollPublicConfig', 'global'),
          (snap) => {
            if (!snap.exists()) return;
            const data = snap.data() as {
              payrollSettings?: Partial<PayrollSettings>;
              payslipComponents?: PayslipComponent[];
            };
            if (data.payrollSettings && typeof data.payrollSettings === 'object') {
              const mergedSettings = mergePayrollSettings(data.payrollSettings);
              setPayrollSettings(mergedSettings);
              saveStoredJson(LOCAL_PAYROLL_SETTINGS_KEY, mergedSettings);
            }
            if (Array.isArray(data.payslipComponents)) {
              publicComponentsCache = data.payslipComponents.filter((c) => c.scope !== 'employee');
              publishEmployeeComponents();
            }
          },
          (err) => {
            console.warn('Sinkronisasi /payrollPublicConfig/global gagal:', err);
          }
        )
      );
      unsubs.push(
        onSnapshot(
          doc(db, 'userPayrollConfigs', uid),
          (snap) => {
            if (!snap.exists()) {
              ownComponentsCache = [];
              publishEmployeeComponents();
              setUserPayrollConfigs({});
              return;
            }
            const {
              uid: _cfgUid,
              employeeComponents,
              updatedBy: _upBy,
              updatedAt: _upAt,
              ...rest
            } = snap.data() as UserPayrollConfig & {
              uid?: string;
              employeeComponents?: PayslipComponent[];
              updatedBy?: string;
            };
            ownComponentsCache = Array.isArray(employeeComponents) ? employeeComponents : [];
            publishEmployeeComponents();
            const ownRecord: Record<string, UserPayrollConfig> = { [uid]: rest as UserPayrollConfig };
            setUserPayrollConfigs(ownRecord);
            saveStoredJson(LOCAL_USER_PAYROLL_CONFIGS_KEY, ownRecord);
          },
          (err) => {
            console.warn('Sinkronisasi /userPayrollConfigs pribadi gagal:', err);
          }
        )
      );
    }

    // Daftar tugas & laporan Todo List (/todos/{todoId})
    if (isHrdSession) {
      let todoLegacyMigrated = false;
      unsubs.push(
        onSnapshot(
          collection(db, 'todos'),
          async (snap) => {
            if (snap.empty && !todoLegacyMigrated) {
              todoLegacyMigrated = true;
              try {
                const legacySnap = await getDoc(doc(db, 'appSettings', 'todos_data'));
                if (legacySnap.exists()) {
                  const legacy = legacySnap.data() as { todos?: TodoTask[] };
                  if (Array.isArray(legacy.todos) && legacy.todos.length > 0) {
                    for (const t of legacy.todos) {
                      if (!t?.id) continue;
                      await setDoc(doc(db, 'todos', t.id), {
                        ...JSON.parse(JSON.stringify(t)),
                        supervisorUid: t.supervisorUid ?? '',
                        createdAtServer: serverTimestamp(),
                        updatedAt: serverTimestamp(),
                      });
                    }
                  }
                  await deleteDoc(doc(db, 'appSettings', 'todos_data')).catch(() => undefined);
                  return;
                }
              } catch {
                // Abaikan jika legacy doc tidak ada.
              }
            }
            const list = snap.docs
              .map((d) => ({ ...(d.data() as TodoTask), id: d.id }))
              .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
            setTodos(list);
            saveStoredJson(LOCAL_TODOS_KEY, list);
          },
          (err) => {
            console.warn('Sinkronisasi /todos gagal:', err);
          }
        )
      );
    } else if (scope === 'supervised') {
      const buckets: Record<'assigned' | 'created' | 'sup', TodoTask[]> = {
        assigned: [],
        created: [],
        sup: [],
      };
      const publishSupTodos = () => {
        const byId = new Map<string, TodoTask>();
        for (const list of [buckets.assigned, buckets.created, buckets.sup]) {
          for (const item of list) byId.set(item.id, item);
        }
        const merged = Array.from(byId.values()).sort((a, b) =>
          (b.createdAt ?? '').localeCompare(a.createdAt ?? '')
        );
        setTodos(merged);
        saveStoredJson(LOCAL_TODOS_KEY, merged);
      };
      const bindTodoQuery = (key: 'assigned' | 'created' | 'sup', field: string) =>
        onSnapshot(
          query(collection(db, 'todos'), where(field, '==', uid)),
          (snap) => {
            buckets[key] = snap.docs.map((d) => ({ ...(d.data() as TodoTask), id: d.id }));
            publishSupTodos();
          },
          (err) => {
            console.warn(`Sinkronisasi /todos (${field}) gagal:`, err);
          }
        );
      unsubs.push(bindTodoQuery('assigned', 'assignedToUid'));
      unsubs.push(bindTodoQuery('created', 'assignedByUid'));
      unsubs.push(bindTodoQuery('sup', 'supervisorUid'));
    } else {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'todos'), where('assignedToUid', '==', uid)),
          (snap) => {
            const list = snap.docs
              .map((d) => ({ ...(d.data() as TodoTask), id: d.id }))
              .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
            setTodos(list);
            saveStoredJson(LOCAL_TODOS_KEY, list);
          },
          (err) => {
            console.warn('Sinkronisasi /todos pribadi gagal:', err);
          }
        )
      );
    }
    };
    void attachListeners();

    return () => {
      cancelled = true;
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, firebaseUser, profileReady, isBootstrapAdmin, selfRole, closeDeactivatedSession, closeUnregisteredSession]);

  // Gabungkan PII (/employeeProfiles) ke objek karyawan: UI & ekspor tetap membaca `employee.<kolom>`.
  const employeesView = useMemo(() => {
    if (Object.keys(employeePersonal).length === 0) return employees;
    return employees.map((emp) =>
      employeePersonal[emp.uid] ? { ...emp, ...employeePersonal[emp.uid] } : emp
    );
  }, [employees, employeePersonal]);

  /**
   * `currentUser` WAJIB diambil dari `employeesView` (baris employees + PII
   * employeeProfiles), bukan dari `employees` mentah. Kalau memakai `employees`,
   * kolom PII seperti `maritalStatus`, `ptkpStatus`, `npwpNumber`, data bank,
   * dan `taxEmploymentStatus` selalu `undefined` di layar: form Pengaturan
   * tampak kosong ("Pilih") walau datanya ada, dan menyimpan form berisiko
   * menimpa data itu dengan string kosong.
   */
  const currentUser = useMemo(() => {
    if (!isFirebaseSynced || !firebaseUser) return null;
    return employeesView.find((e) => e.uid === firebaseUser.uid) ?? null;
  }, [employeesView, firebaseUser, isFirebaseSynced]);

  const canReview: HrisContextValue['canReview'] = (ownerUid, routedSupervisorUid) => {
    if (!currentUser || ownerUid === currentUser.uid) return false;
    if (currentUser.role === 'hrd') return true;
    return currentUser.role === 'supervisor' && routedSupervisorUid === currentUser.uid;
  };

  // Auth actions
  const verifyInteractiveSignIn = async (
    user: AppAuthUser
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!user.emailVerified) {
      return { ok: true };
    }
    const isBootstrap = Boolean(
      user.email && user.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()
    );
    if (isBootstrap) {
      return { ok: true };
    }

    try {
      const empSnap = await getDoc(doc(db, 'employees', user.uid));
      const empData = empSnap.exists() ? (empSnap.data() as unknown as Employee) : null;
      const decision = evaluateEmployeeLoginAccess({
        emailVerified: user.emailVerified,
        isBootstrapAdmin: false,
        employeeRecord: empData ? { active: empData.active, name: empData.name } : null,
      });

      if (!decision.allowed) {
        await supabase?.auth.signOut().catch(() => undefined);
        setProfileReady(false);
        return { ok: false, error: decision.message };
      }
      return { ok: true };
    } catch (err) {
      await supabase?.auth.signOut().catch(() => undefined);
      setProfileReady(false);
      return {
        ok: false,
        error:
          firebaseErrorCode(err) === 'permission-denied'
            ? UNREGISTERED_ACCOUNT_NOTICE
            : 'Gagal memverifikasi keanggotaan akun di server HRD. Periksa koneksi internet Anda lalu coba lagi.',
      };
    }
  };

  const loginWithEmail: HrisContextValue['loginWithEmail'] = async (email, password) => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      return { ok: false, error: 'Masukkan email atau username Anda.' };
    }
    if (!password) {
      return { ok: false, error: 'Kata sandi wajib diisi.' };
    }
    if (!supabase) {
      return { ok: false, error: 'Supabase belum dikonfigurasi.' };
    }
    verifyingInteractiveLoginRef.current = true;
    try {
      setAccountDisabledNotice(null);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (error || !data.user) {
        const failure = classifySupabaseAuthError(error);
        void reportLoginFailure(failure.code, cleanEmail);
        return { ok: false, error: failure.message };
      }
      const appUser = toAppAuthUser(data.user);
      if (!appUser) {
        return { ok: false, error: 'Gagal membaca sesi pengguna.' };
      }
      const verified = await verifyInteractiveSignIn(appUser);
      if (verified.ok) {
        trackTelemetry('auth_login_ok', { payload: { method: 'password' } });
      }
      return verified;
    } catch (err) {
      const failure = classifySupabaseAuthError(err);
      void reportLoginFailure(failure.code, cleanEmail);
      return { ok: false, error: failure.message };
    } finally {
      verifyingInteractiveLoginRef.current = false;
      const { data } = await supabase.auth.getSession();
      const current = toAppAuthUser(data.session?.user);
      setFirebaseUser(current);
      setAuthReady(true);
      if (!current || !current.emailVerified) {
        setProfileReady(false);
      }
    }
  };

  const loginWithGoogle: HrisContextValue['loginWithGoogle'] = async () => {
    if (!supabase) {
      return { ok: false, error: 'Supabase belum dikonfigurasi.' };
    }
    try {
      setAccountDisabledNotice(null);
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: getAuthRedirectUrl(),
          queryParams: { prompt: 'select_account' },
        },
      });
      if (error) {
        return { ok: false, error: mapSupabaseAuthError(error) };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapSupabaseAuthError(err) };
    }
  };

  const sendResetPassword: HrisContextValue['sendResetPassword'] = async (email) => {
    const cleanEmail = email.trim();
    if (!isValidEmailAddress(cleanEmail)) {
      return { ok: false, error: 'Masukkan alamat email yang terdaftar untuk reset kata sandi.' };
    }
    if (!supabase) {
      return { ok: false, error: 'Supabase belum dikonfigurasi.' };
    }
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: getAuthResetPasswordUrl(),
      });
      if (error) return { ok: false, error: mapSupabaseAuthError(error) };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapSupabaseAuthError(err) };
    }
  };

  const resendVerificationEmail: HrisContextValue['resendVerificationEmail'] = async (
    emailOverride
  ) => {
    const targetEmail = (emailOverride ?? firebaseUser?.email ?? '').trim().toLowerCase();
    if (!supabase || !targetEmail) {
      return { ok: false, error: 'Sesi atau email akun tidak ditemukan.' };
    }
    try {
      const { error } = await supabase.auth.resend({
        type: 'signup',
        email: targetEmail,
        options: { emailRedirectTo: getAuthRedirectUrl() },
      });
      if (error) return { ok: false, error: mapSupabaseAuthError(error) };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapSupabaseAuthError(err) };
    }
  };

  const refreshAuthUser: HrisContextValue['refreshAuthUser'] = async () => {
    if (!supabase) return { ok: false, error: 'Sesi akun tidak ditemukan.' };
    try {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) return { ok: false, error: mapSupabaseAuthError(error) };
      const updated = toAppAuthUser(data.user);
      setFirebaseUser(updated);
      return { ok: true, verified: Boolean(updated?.emailVerified) };
    } catch (err) {
      return { ok: false, error: mapSupabaseAuthError(err) };
    }
  };

  const changePassword: HrisContextValue['changePassword'] = async (newPassword) => {
    if (!supabase || !firebaseUser) return { ok: false, error: 'Sesi login tidak aktif.' };
    if (newPassword.length < 8) {
      return { ok: false, error: 'Kata sandi baru minimal 8 karakter.' };
    }
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) return { ok: false, error: mapSupabaseAuthError(error) };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapSupabaseAuthError(err) };
    }
  };

  const resetUserPassword: HrisContextValue['resetUserPassword'] = async (uid) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mereset kata sandi karyawan.' };
    }
    const emp = employees.find((e) => e.uid === uid);
    if (!emp) {
      return { ok: false, error: 'Karyawan tidak ditemukan pada direktori.' };
    }
    const username = emp.email.split('@')[0].trim().toLowerCase();
    if (!emp.email.includes('@')) {
      return { ok: false, error: `Email karyawan ${emp.name} tidak valid untuk mereset akun.` };
    }
    if (!supabase) {
      return { ok: false, error: 'Supabase belum dikonfigurasi.' };
    }
    try {
      const res = await requestEmployeePasswordReset(emp.uid, getAuthResetPasswordUrl());
      return {
        ok: true,
        username,
        emailSent: res.emailSent,
        emailError: res.emailError,
        recoveryLink: res.recoveryLink,
      };
    } catch {
      try {
        const { error } = await supabase.auth.resetPasswordForEmail(emp.email, {
          redirectTo: getAuthResetPasswordUrl(),
        });
        if (error) return { ok: false, error: mapSupabaseAuthError(error) };
        return { ok: true, username, emailSent: true };
      } catch (err) {
        return { ok: false, error: mapSupabaseAuthError(err) };
      }
    }
  };

  const completePasswordRecovery = useCallback(() => {
    setIsPasswordRecovery(false);
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/reset-password')) {
      try {
        window.history.replaceState({}, document.title, '/');
      } catch {
        // ignore
      }
    }
  }, []);

  const logout = async () => {
    setIsPasswordRecovery(false);
    clearR2BlobCache();
    clearSensitiveSessionData(true);
    setSelfRole(null);
    setProfileReady(false);
    await detachPushSubscription().catch(() => undefined);
    if (supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        // signOut gagal (mis. jaringan) tidak boleh menahan user di layar "Menghubungkan":
        // paksa state lokal ke kondisi logout; token server akan kedaluwarsa sendiri.
        console.warn('Supabase signOut gagal; sesi lokal tetap diakhiri:', err);
        setFirebaseUser(null);
        setAuthReady(true);
      }
    } else {
      setFirebaseUser(null);
      setAuthReady(true);
    }
  };

  // HRD Admin or Supervisor creating a directory employee record by email
  const addEmployeeByHrd: HrisContextValue['addEmployeeByHrd'] = async (input) => {
    const isSupervisorActor = currentUser?.role === 'supervisor';
    if (currentUser && currentUser.role !== 'hrd' && !isSupervisorActor) {
      return { ok: false, error: 'Anda tidak memiliki izin untuk menambahkan karyawan baru.' };
    }

    const cleanEmail = sanitizeString(input.email, 120).toLowerCase();
    const cleanName = sanitizeString(input.name, 100);
    if (!isValidEmailAddress(cleanEmail) || cleanName.length < 2) {
      return { ok: false, error: 'Email valid dan Nama Lengkap wajib diisi.' };
    }
    if (employees.some((e) => e.email.toLowerCase() === cleanEmail)) {
      return { ok: false, error: `Email ${cleanEmail} sudah terdaftar di direktori karyawan.` };
    }

    const targetDivision = isSupervisorActor ? currentUser.division : input.division;
    if (isSupervisorActor && input.division && input.division !== currentUser.division) {
      return {
        ok: false,
        error: `Supervisor hanya dapat menambahkan anggota pada divisi ${currentUser.division}.`,
      };
    }

    const role: UserRole = isSupervisorActor
      ? 'employee'
      : (input.role ?? (targetDivision === 'HRD' ? 'hrd' : 'employee'));
    if (role === 'hrd' && targetDivision !== 'HRD') {
      return { ok: false, error: 'Role HRD hanya berlaku untuk divisi HRD.' };
    }
    // Hanya karyawan (employee) yang memiliki atasan langsung supervisor di divisi yang sama.
    const supervisorUid = isSupervisorActor
      ? currentUser.uid
      : role === 'employee'
        ? (input.supervisorUid ?? '')
        : '';
    if (supervisorUid && !isSupervisorActor) {
      const supervisor = employees.find((e) => e.uid === supervisorUid);
      if (
        !supervisor ||
        supervisor.role !== 'supervisor' ||
        supervisor.division !== targetDivision ||
        supervisor.active === false
      ) {
        return { ok: false, error: 'Atasan langsung harus supervisor aktif di divisi yang sama.' };
      }
    }
    if (!divisions.includes(targetDivision) && !(isSupervisorActor && targetDivision === currentUser.division)) {
      return {
        ok: false,
        error: `Divisi ${targetDivision} belum terdaftar. Tambahkan divisi terlebih dahulu.`,
      };
    }
    const shiftCode = input.shiftCode ?? defaultShiftForDivision(targetDivision, divisionShiftRules);
    if (!isShiftAllowedForDivision(targetDivision, shiftCode, divisionShiftRules)) {
      const rule = resolveDivisionShiftRule(targetDivision, divisionShiftRules);
      const allowedLabels = rule.allowedShiftCodes
        .map((code) => shiftTemplateForDivision(code, targetDivision, divisionShiftRules).label ?? code)
        .join(' | ');
      return {
        ok: false,
        error: `Shift untuk divisi ${targetDivision} harus salah satu dari: ${allowedLabels}.`,
      };
    }

    const nowWib = getWibComponents(new Date());
    const initialPassword = input.initialPassword ?? '';
    if (initialPassword.length < 8) {
      return {
        ok: false,
        error: 'Kata sandi awal minimal 8 karakter untuk membuat akun login karyawan.',
      };
    }
    if (
      input.photoUrl &&
      input.photoUrl.startsWith('data:image/') &&
      estimateDataUrlBytes(input.photoUrl) > MEDIA_MAX_BYTES
    ) {
      return { ok: false, error: 'Ukuran foto profil maksimal 250 KB.' };
    }

    const comp = getDivisionCompensationDefaults(targetDivision);
    const defaultContractEnd = `${nowWib.year + 1}-${String(nowWib.month + 1).padStart(2, '0')}-${String(nowWib.day).padStart(2, '0')}`;
    const joinDate =
      input.joinDate && isValidIsoDateString(input.joinDate) ? input.joinDate.trim() : nowWib.isoDate;
    const contractEnd =
      input.contractEnd && isValidIsoDateString(input.contractEnd)
        ? input.contractEnd.trim()
        : defaultContractEnd;
    const contractType: Employee['contractType'] =
      input.contractType === 'PKWT' ||
      input.contractType === 'PKO' ||
      input.contractType === 'PKWTT'
        ? input.contractType
        : comp.contractType;
    const sanitizeMoney = (raw: unknown, max: number, fallback: number) => {
      if (raw === undefined || raw === null || raw === '') return fallback;
      const num = Math.round(Number(raw));
      return Number.isFinite(num) ? Math.min(max, Math.max(0, num)) : fallback;
    };
    const baseSalary = isSupervisorActor
      ? comp.baseSalary
      : sanitizeMoney(input.baseSalary, 500_000_000, comp.baseSalary);
    const leaveQuota =
      input.leaveQuota !== undefined && Number.isFinite(Number(input.leaveQuota))
        ? Math.min(60, Math.max(0, Math.trunc(Number(input.leaveQuota))))
        : 12;

    const cleanPersonal: EmployeePersonalData = {};
    if (input.ktpNumber !== undefined) cleanPersonal.ktpNumber = sanitizeSixteenDigits(input.ktpNumber);
    if (input.kkNumber !== undefined) cleanPersonal.kkNumber = sanitizeSixteenDigits(input.kkNumber);
    if (input.fullNameKtp !== undefined) {
      cleanPersonal.fullNameKtp = sanitizeString(input.fullNameKtp, 100);
    }
    if (input.birthPlace !== undefined) {
      cleanPersonal.birthPlace = sanitizeString(input.birthPlace, 80);
    }
    if (input.birthDate !== undefined) {
      const val = input.birthDate.trim();
      cleanPersonal.birthDate = isValidIsoDateString(val) ? val : '';
    }
    if (input.ktpAddress !== undefined) {
      cleanPersonal.ktpAddress = sanitizeString(input.ktpAddress, 240);
    }
    if (input.gender !== undefined) cleanPersonal.gender = sanitizeEnum(input.gender, GENDERS);
    if (input.motherName !== undefined) {
      cleanPersonal.motherName = sanitizeString(input.motherName, 100);
    }
    if (input.workRegion !== undefined) {
      cleanPersonal.workRegion = sanitizeString(input.workRegion, 80);
    }
    if (input.projectName !== undefined) {
      cleanPersonal.projectName = sanitizeString(input.projectName, 100);
    }
    if (input.maritalStatus !== undefined) {
      cleanPersonal.maritalStatus = sanitizeEnum(input.maritalStatus, MARITAL_STATUSES);
    }
    if (input.childrenCount !== undefined) {
      // null/NaN = jumlah anak belum diisi HRD (berbeda dari 0 anak).
      const val = input.childrenCount === null ? NaN : Math.trunc(Number(input.childrenCount));
      cleanPersonal.childrenCount = Number.isFinite(val) ? Math.min(20, Math.max(0, val)) : null;
    }
    if (input.dependentsOthers !== undefined) {
      const val = Math.trunc(Number(input.dependentsOthers));
      cleanPersonal.dependentsOthers = Number.isFinite(val) ? Math.min(20, Math.max(0, val)) : 0;
    }
    if (input.ptkpScheme !== undefined) {
      cleanPersonal.ptkpScheme =
        input.ptkpScheme === 'K' || input.ptkpScheme === 'TK' || input.ptkpScheme === 'MT'
          ? input.ptkpScheme
          : 'otomatis';
    }
    if (input.taxEmploymentStatus !== undefined) {
      cleanPersonal.taxEmploymentStatus =
        input.taxEmploymentStatus === 'tidak_tetap' || input.taxEmploymentStatus === 'bukan_pegawai'
          ? input.taxEmploymentStatus
          : 'tetap';
    }
    if (input.familyVerifiedAt !== undefined) {
      cleanPersonal.familyVerifiedAt = sanitizeString(input.familyVerifiedAt, 40);
    }
    if (input.bankName !== undefined) cleanPersonal.bankName = sanitizeString(input.bankName, 60);
    if (input.bankAccountNumber !== undefined) {
      cleanPersonal.bankAccountNumber = input.bankAccountNumber.replace(/[^0-9]/g, '').slice(0, 30);
    }
    if (input.bankAccountName !== undefined) {
      cleanPersonal.bankAccountName = sanitizeString(input.bankAccountName, 100);
    }
    if (input.emergencyContactName !== undefined) {
      cleanPersonal.emergencyContactName = sanitizeString(input.emergencyContactName, 100);
    }
    if (input.emergencyContactPhone !== undefined) {
      cleanPersonal.emergencyContactPhone = sanitizeString(
        input.emergencyContactPhone,
        30
      ).replace(/[^0-9+\- ]/g, '');
    }
    if (input.lastEducation !== undefined) {
      cleanPersonal.lastEducation = sanitizeEnum(input.lastEducation, EDUCATION_LEVELS);
    }
    if (input.ptkpStatus !== undefined) {
      cleanPersonal.ptkpStatus = sanitizeEnum(input.ptkpStatus, PTKP_STATUSES);
    }
    if (input.npwpNumber !== undefined) {
      cleanPersonal.npwpNumber = sanitizeNpwpDigits(input.npwpNumber);
    }

    const cleanPosition = sanitizeString(input.position || `Staff ${targetDivision}`, 80);
    const cleanPhone = sanitizeString(input.phone ?? '', 30);
    const cleanAddress = sanitizeString(input.address ?? '', 240);

    const needsDeferredMediaUpload = Boolean(
      input.photoUrl && input.photoUrl.startsWith('data:image/') && isR2StorageConfigured()
    );
    const initialPhotoUrl =
      input.photoUrl && !needsDeferredMediaUpload
        ? isR2ObjectKey(input.photoUrl)
          ? input.photoUrl
          : input.photoUrl.startsWith('data:image/') &&
              input.photoUrl.length <= MEDIA_MAX_DATA_URL_CHARS
            ? input.photoUrl
            : ''
        : '';

    if (!isFirebaseSynced) {
      const empUid = `emp_${Date.now()}`;
      const nik = buildEmployeeNik(
        role,
        joinDate,
        nextEmployeeNikSequence(
          employees.map((e) => e.nik),
          role,
          joinDate
        )
      );
      const newEmp: Employee = {
        uid: empUid,
        nik,
        name: cleanName,
        position: cleanPosition,
        division: targetDivision,
        role,
        supervisorUid,
        shiftCode,
        email: cleanEmail,
        phone: cleanPhone,
        address: cleanAddress,
        joinDate,
        contractType,
        contractEnd,
        contractSigned: false,
        contractSignedAt: '',
        baseSalary,
        leaveQuota,
        active: true,
        ...(initialPhotoUrl ? { photoUrl: initialPhotoUrl } : {}),
      };
      setEmployees((prev) => [...prev, newEmp]);
      if (Object.keys(cleanPersonal).length > 0) {
        setEmployeePersonal((prev) => ({
          ...prev,
          [empUid]: { ...prev[empUid], ...cleanPersonal },
        }));
      }
      return { ok: true, employee: { ...newEmp, ...cleanPersonal } };
    }

    let empUid = '';
    let serverNik = '';
    let dbProvisioned = false;

    // Akun login + baris database dibuat lebih dulu agar uid Auth = id dokumen employees/{uid}
    // dan R2/document upload untuk bawahan langsung lolos verifikasi supervisor_uid.
    try {
      const provisioned = await provisionEmployeeAccount(cleanEmail, initialPassword, cleanName, {
        redirectTo: getAuthRedirectUrl(),
        employee: {
          position: cleanPosition,
          division: targetDivision,
          role,
          supervisorUid,
          shiftCode,
          phone: cleanPhone,
          address: cleanAddress,
          joinDate,
          contractType,
          contractEnd,
          baseSalary,
          leaveQuota,
          photoUrl: initialPhotoUrl,
        },
        profile: Object.keys(cleanPersonal).length > 0 ? { ...cleanPersonal } : undefined,
      });
      empUid = provisioned.uid;
      serverNik = provisioned.nik ?? '';
      dbProvisioned = provisioned.dbProvisioned;
    } catch (err) {
      return { ok: false, error: mapFirebaseAuthError(err) };
    }

    const nik =
      serverNik ||
      buildEmployeeNik(
        role,
        joinDate,
        nextEmployeeNikSequence(
          employees.map((e) => e.nik),
          role,
          joinDate
        )
      );
    const newEmp: Employee = {
      uid: empUid,
      nik,
      name: cleanName,
      position: cleanPosition,
      division: targetDivision,
      role,
      supervisorUid,
      shiftCode,
      email: cleanEmail,
      phone: cleanPhone,
      address: cleanAddress,
      joinDate,
      contractType,
      contractEnd,
      contractSigned: false,
      contractSignedAt: '',
      baseSalary,
      leaveQuota,
      active: true,
      ...(initialPhotoUrl ? { photoUrl: initialPhotoUrl } : {}),
    };

    const empPath = `employees/${empUid}`;
    try {
      if (!dbProvisioned) {
        await setDoc(doc(db, 'employees', empUid), {
          ...newEmp,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (newEmp.role === 'hrd' && currentUser) {
          try {
            await setDoc(doc(db, 'admins', empUid), {
              uid: empUid,
              email: cleanEmail,
              grantedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            });
          } catch {
            // Abaikan bila grant /admins gagal atau sudah ada.
          }
        }
        if (Object.keys(cleanPersonal).length > 0) {
          await setDoc(
            doc(db, 'employeeProfiles', empUid),
            { ...cleanPersonal, uid: empUid, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }

      if (needsDeferredMediaUpload && input.photoUrl) {
        let uploadedPhotoUrl = '';
        if (isR2StorageConfigured()) {
          try {
            const key = buildR2ObjectKey('profiles', empUid, `avatar_${Date.now()}.jpg`);
            uploadedPhotoUrl = await uploadDataUrlToR2(input.photoUrl, key);
          } catch (err) {
            console.warn('Upload foto profil ke Cloudflare R2 gagal, memakai data lokal:', err);
            uploadedPhotoUrl =
              input.photoUrl.length <= MEDIA_MAX_DATA_URL_CHARS ? input.photoUrl : '';
          }
        }
        if (uploadedPhotoUrl) {
          newEmp.photoUrl = uploadedPhotoUrl;
          await updateDoc(doc(db, 'employees', empUid), {
            photoUrl: uploadedPhotoUrl,
            updatedAt: serverTimestamp(),
          }).catch((err) => {
            console.warn('Gagal memperbarui photoUrl karyawan setelah upload:', err);
          });
        }
      }

      setEmployees((prev) =>
        prev.some((e) => e.uid === empUid)
          ? prev
          : [...prev, newEmp].sort((a, b) => a.nik.localeCompare(b.nik))
      );

      return { ok: true, employee: { ...newEmp, ...cleanPersonal } };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, empPath);
    }
  };

  const updateEmployeeProfile: HrisContextValue['updateEmployeeProfile'] = async (uid, updates) => {
    // PII ditulis ke /employeeProfiles/{uid}; kolom kepegawaian tetap di /employees/{uid}.
    // Kolom yang menentukan gaji/pajak (PTKP, status pegawai, rekening, peran, divisi)
    // hanya boleh ditulis Admin HRD — UI sudah read-only, ini lapisan keduanya.
    const isHrdActor = currentUser?.role === 'hrd';
    const cleanUpdates: Partial<Employee> = {};
    const cleanPersonal: EmployeePersonalData = {};
    if (updates.phone !== undefined) cleanUpdates.phone = sanitizeString(updates.phone, 30);
    if (updates.address !== undefined) cleanUpdates.address = sanitizeString(updates.address, 240);
    if (isHrdActor) {
      if (updates.shiftCode !== undefined) cleanUpdates.shiftCode = updates.shiftCode;
      if (updates.division !== undefined) cleanUpdates.division = updates.division;
      if (updates.position !== undefined) {
        cleanUpdates.position = sanitizeString(updates.position, 80);
      }
      if (updates.role !== undefined) cleanUpdates.role = updates.role;
      if (updates.supervisorUid !== undefined) cleanUpdates.supervisorUid = updates.supervisorUid;
      if (updates.active !== undefined) cleanUpdates.active = updates.active;
    }
    if (currentUser?.role === 'hrd') {
      if (updates.attendanceExempt !== undefined) {
        cleanUpdates.attendanceExempt = Boolean(updates.attendanceExempt);
      }
      if (updates.name !== undefined) {
        const cleanName = sanitizeString(updates.name, 100);
        if (cleanName.length >= 2) cleanUpdates.name = cleanName;
      }
      if (updates.joinDate !== undefined) {
        const value = updates.joinDate.trim();
        if (isValidIsoDateString(value)) cleanUpdates.joinDate = value;
      }
      if (
        updates.contractType === 'PKWT' ||
        updates.contractType === 'PKO' ||
        updates.contractType === 'PKWTT'
      ) {
        cleanUpdates.contractType = updates.contractType;
      }
      if (updates.contractEnd !== undefined) {
        const value = updates.contractEnd.trim();
        if (isValidIsoDateString(value)) cleanUpdates.contractEnd = value;
      }
      if (updates.contractSigned !== undefined) {
        cleanUpdates.contractSigned = Boolean(updates.contractSigned);
      }
      if (updates.contractSignedAt !== undefined) {
        cleanUpdates.contractSignedAt = sanitizeString(updates.contractSignedAt, 40);
      }
      if (updates.leaveQuota !== undefined) {
        const q = Math.trunc(Number(updates.leaveQuota));
        if (Number.isFinite(q)) cleanUpdates.leaveQuota = Math.min(60, Math.max(0, q));
      }
      const sanitizeMoney = (raw: unknown, max: number) => {
        const num = Math.round(Number(raw));
        return Number.isFinite(num) ? Math.min(max, Math.max(0, num)) : null;
      };
      if (updates.baseSalary !== undefined) {
        const val = sanitizeMoney(updates.baseSalary, 500_000_000);
        if (val !== null) cleanUpdates.baseSalary = val;
      }
    }
    if (updates.photoUrl !== undefined) {
      const value = updates.photoUrl;
      const existingEmp = employees.find((e) => e.uid === uid);
      const oldPhoto = existingEmp?.photoUrl;
      if (value === '') {
        cleanUpdates.photoUrl = '';
        if (isR2ObjectKey(oldPhoto)) {
          void deleteFromR2(oldPhoto as string);
        }
      } else if (isR2ObjectKey(value)) {
        cleanUpdates.photoUrl = value;
      } else if (value.startsWith('data:image/')) {
        if (estimateDataUrlBytes(value) > MEDIA_MAX_BYTES) {
          throw new Error('Ukuran foto profil maksimal 250 KB.');
        }
        if (isR2StorageConfigured()) {
          try {
            const key = buildR2ObjectKey('profiles', uid, `avatar_${Date.now()}.jpg`);
            cleanUpdates.photoUrl = await uploadDataUrlToR2(value, key);
            if (isR2ObjectKey(oldPhoto) && oldPhoto !== cleanUpdates.photoUrl) {
              void deleteFromR2(oldPhoto as string);
            }
          } catch (err) {
            console.warn('Upload foto profil ke Cloudflare R2 gagal, memakai data lokal:', err);
            cleanUpdates.photoUrl =
              value.length <= MEDIA_MAX_DATA_URL_CHARS ? value : '';
          }
        } else {
          cleanUpdates.photoUrl =
            value.length <= MEDIA_MAX_DATA_URL_CHARS ? value : '';
        }
      } else {
        cleanUpdates.photoUrl = '';
      }
    }
    if (updates.ktpNumber !== undefined) cleanPersonal.ktpNumber = sanitizeSixteenDigits(updates.ktpNumber);
    if (updates.kkNumber !== undefined) cleanPersonal.kkNumber = sanitizeSixteenDigits(updates.kkNumber);
    if (updates.fullNameKtp !== undefined) {
      cleanPersonal.fullNameKtp = sanitizeString(updates.fullNameKtp, 100);
    }
    if (updates.birthPlace !== undefined) {
      cleanPersonal.birthPlace = sanitizeString(updates.birthPlace, 80);
    }
    if (updates.birthDate !== undefined) {
      const value = updates.birthDate.trim();
      cleanPersonal.birthDate = isValidIsoDateString(value) ? value : '';
    }
    if (updates.ktpAddress !== undefined) {
      cleanPersonal.ktpAddress = sanitizeString(updates.ktpAddress, 240);
    }
    if (updates.gender !== undefined) cleanPersonal.gender = sanitizeEnum(updates.gender, GENDERS);
    if (updates.motherName !== undefined) {
      cleanPersonal.motherName = sanitizeString(updates.motherName, 100);
    }
    if (updates.workRegion !== undefined) {
      cleanPersonal.workRegion = sanitizeString(updates.workRegion, 80);
    }
    if (updates.projectName !== undefined) {
      cleanPersonal.projectName = sanitizeString(updates.projectName, 100);
    }
    if (isHrdActor && updates.maritalStatus !== undefined) {
      cleanPersonal.maritalStatus = sanitizeEnum(updates.maritalStatus, MARITAL_STATUSES);
    }
    if (isHrdActor && updates.childrenCount !== undefined) {
      // null/NaN = jumlah anak belum diisi HRD (berbeda dari 0 anak).
      const value = updates.childrenCount === null ? NaN : Math.trunc(Number(updates.childrenCount));
      cleanPersonal.childrenCount = Number.isFinite(value) ? Math.min(20, Math.max(0, value)) : null;
    }
    if (isHrdActor && updates.dependentsOthers !== undefined) {
      const value = Math.trunc(Number(updates.dependentsOthers));
      cleanPersonal.dependentsOthers = Number.isFinite(value) ? Math.min(20, Math.max(0, value)) : 0;
    }
    if (isHrdActor && updates.ptkpScheme !== undefined) {
      cleanPersonal.ptkpScheme =
        updates.ptkpScheme === 'K' || updates.ptkpScheme === 'TK' || updates.ptkpScheme === 'MT'
          ? updates.ptkpScheme
          : 'otomatis';
    }
    if (isHrdActor && updates.taxEmploymentStatus !== undefined) {
      cleanPersonal.taxEmploymentStatus =
        updates.taxEmploymentStatus === 'tidak_tetap' ||
        updates.taxEmploymentStatus === 'bukan_pegawai'
          ? updates.taxEmploymentStatus
          : 'tetap';
    }
    if (isHrdActor && updates.familyVerifiedAt !== undefined) {
      cleanPersonal.familyVerifiedAt = sanitizeString(updates.familyVerifiedAt, 40);
    }
    if (isHrdActor && updates.bankName !== undefined) {
      cleanPersonal.bankName = sanitizeString(updates.bankName, 60);
    }
    if (isHrdActor && updates.bankAccountNumber !== undefined) {
      cleanPersonal.bankAccountNumber = updates.bankAccountNumber.replace(/[^0-9]/g, '').slice(0, 30);
    }
    if (isHrdActor && updates.bankAccountName !== undefined) {
      cleanPersonal.bankAccountName = sanitizeString(updates.bankAccountName, 100);
    }
    if (updates.emergencyContactName !== undefined) {
      cleanPersonal.emergencyContactName = sanitizeString(updates.emergencyContactName, 100);
    }
    if (updates.emergencyContactPhone !== undefined) {
      cleanPersonal.emergencyContactPhone = sanitizeString(
        updates.emergencyContactPhone,
        30
      ).replace(/[^0-9+\- ]/g, '');
    }
    if (updates.lastEducation !== undefined) {
      cleanPersonal.lastEducation = sanitizeEnum(updates.lastEducation, EDUCATION_LEVELS);
    }
    if (isHrdActor && updates.ptkpStatus !== undefined) {
      cleanPersonal.ptkpStatus = sanitizeEnum(updates.ptkpStatus, PTKP_STATUSES);
    }
    if (isHrdActor && updates.npwpNumber !== undefined) {
      cleanPersonal.npwpNumber = sanitizeNpwpDigits(updates.npwpNumber);
    }

    // Nomor HP, alamat, dan foto profil berada di tabel `employees`, yang tidak punya
    // policy UPDATE mandiri. Untuk karyawan non-HRD, pindahkan ke RPC yang hanya boleh
    // mengubah tiga kolom itu pada baris miliknya sendiri.
    const selfContactPatch: { phone?: string; address?: string; photoUrl?: string } = {};
    if (isFirebaseSynced && currentUser && currentUser.uid === uid && currentUser.role !== 'hrd') {
      if (cleanUpdates.phone !== undefined) {
        selfContactPatch.phone = cleanUpdates.phone;
        delete cleanUpdates.phone;
      }
      if (cleanUpdates.address !== undefined) {
        selfContactPatch.address = cleanUpdates.address;
        delete cleanUpdates.address;
      }
      if (cleanUpdates.photoUrl !== undefined) {
        selfContactPatch.photoUrl = cleanUpdates.photoUrl;
        delete cleanUpdates.photoUrl;
      }
    }

    // Shift harus sesuai divisi: bila divisi berubah (atau shift tak diizinkan), pakai shift bawaan divisi.
    const target = employees.find((e) => e.uid === uid);
    // Atasan langsung wajib di divisi yang sama: jika divisi pindah atau peran bukan karyawan, bersihkan supervisorUid.
    if (updates.division && updates.division !== target?.division && cleanUpdates.supervisorUid === undefined) {
      cleanUpdates.supervisorUid = '';
    }
    if (cleanUpdates.role && cleanUpdates.role !== 'employee') {
      cleanUpdates.supervisorUid = '';
    }
    const nextDivision = updates.division ?? target?.division;
    const nextShift = updates.shiftCode ?? target?.shiftCode;
    if (
      (updates.division !== undefined || updates.shiftCode !== undefined) &&
      target &&
      nextDivision &&
      nextShift &&
      !isShiftAllowedForDivision(nextDivision, nextShift, divisionShiftRules)
    ) {
      cleanUpdates.shiftCode = defaultShiftForDivision(nextDivision, divisionShiftRules);
    }

    // Absensi mengikuti jadwal harian (`effectiveShiftForDate`), bukan hanya profil: baris jadwal
    // hari ini & ke depan yang masih memakai shift profil lama (mis. penugasan awal otomatis)
    // ikut dipindah, supaya shift baru benar-benar terpakai saat absen.
    const mirroredShift = cleanUpdates.shiftCode;
    const mirroredSchedules = schedulesMirroringProfileShift({
      uid,
      previousShift: target?.shiftCode,
      nextShift: mirroredShift,
      fromDate: getWibComponents(new Date()).isoDate,
      schedules,
    });

    const supervisorInvalidated = Boolean(
      target?.role === 'supervisor' &&
        ((cleanUpdates.role !== undefined && cleanUpdates.role !== 'supervisor') ||
          (cleanUpdates.division !== undefined && cleanUpdates.division !== target.division))
    );
    const affectedSubordinates = supervisorInvalidated
      ? employees.filter((e) => e.supervisorUid === uid)
      : [];

    if (!isFirebaseSynced) {
      if (Object.keys(cleanUpdates).length > 0 || affectedSubordinates.length > 0) {
        const subUids = new Set(affectedSubordinates.map((s) => s.uid));
        setEmployees((prev) =>
          prev.map((e) => {
            if (e.uid === uid) return { ...e, ...cleanUpdates };
            if (subUids.has(e.uid)) return { ...e, supervisorUid: '' };
            return e;
          })
        );
      }
      if (Object.keys(cleanPersonal).length > 0) {
        setEmployeePersonal((prev) => ({
          ...prev,
          [uid]: { ...prev[uid], ...cleanPersonal },
        }));
      }
      if (mirroredShift) {
        const mirroredIds = new Set(mirroredSchedules.map((sch) => sch.id));
        setSchedules((prev) =>
          prev.map((sch) => (mirroredIds.has(sch.id) ? { ...sch, shiftCode: mirroredShift } : sch))
        );
      }
      return { syncedSchedules: mirroredSchedules.length };
    }

    if (Object.keys(selfContactPatch).length > 0) {
      if (!supabase) throw new Error('Supabase belum dikonfigurasi.');
      const { error } = await supabase.rpc('update_my_contact', {
        p_phone: selfContactPatch.phone ?? null,
        p_address: selfContactPatch.address ?? null,
        p_photo_url: selfContactPatch.photoUrl ?? null,
      });
      if (error) {
        console.error('Supabase RPC update_my_contact gagal:', error);
        const missingFunction =
          error.code === 'PGRST202' ||
          /could not find the function|update_my_contact.*does not exist/i.test(error.message ?? '');
        throw new Error(
          missingFunction
            ? 'Fungsi update_my_contact belum dipasang. Jalankan sql-produksi-tambahan-20-update-my-contact.sql di Supabase SQL Editor lalu coba lagi.'
            : 'Gagal memperbarui kontak/foto profil. Periksa koneksi lalu coba lagi.'
        );
      }
      setEmployees((prev) =>
        prev.map((e) => (e.uid === uid ? { ...e, ...selfContactPatch } : e))
      );
    }

    if (Object.keys(cleanUpdates).length > 0) {
      const path = `employees/${uid}`;
      try {
        await updateDoc(doc(db, 'employees', uid), {
          ...cleanUpdates,
          updatedAt: serverTimestamp(),
        });
        // Segera cerminkan perubahan di UI (tidak menunggu event realtime),
        // agar tombol seperti "Wajib/Bebas Absen" langsung berubah.
        setEmployees((prev) =>
          prev.map((e) => (e.uid === uid ? { ...e, ...cleanUpdates } : e))
        );
        if (cleanUpdates.role === 'hrd' && currentUser) {
          try {
            await setDoc(doc(db, 'admins', uid), {
              uid,
              email: target?.email ?? '',
              grantedBy: currentUser.uid,
              createdAt: serverTimestamp(),
            });
          } catch {
            // Abaikan bila grant sudah ada atau rules belum dideploy.
          }
        } else if (
          cleanUpdates.role !== undefined &&
          cleanUpdates.role !== 'hrd' &&
          isBootstrapAdmin
        ) {
          try {
            await deleteDoc(doc(db, 'admins', uid));
          } catch {
            // Abaikan bila dokumen admin memang tidak ada.
          }
        }
      } catch (err) {
        // supabase-js melempar objek PostgrestError (bukan selalu instanceof Error),
        // jadi pesan aslinya harus dibaca dari properti `message`.
        const rawMsg =
          err instanceof Error
            ? err.message
            : typeof err === 'object' && err !== null && 'message' in err
              ? String((err as { message: unknown }).message)
              : String(err);
        if (
          'attendanceExempt' in cleanUpdates &&
          /attendance_exempt|schema cache|column .* does not exist/i.test(rawMsg)
        ) {
          throw new Error(
            'Kolom "attendance_exempt" belum tersedia di Supabase. Jalankan migrasi layanan/supabase_migrasi_tanpa_absen.sql, lalu muat ulang skema (NOTIFY pgrst, \'reload schema\';).'
          );
        }
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    }

    if (Object.keys(cleanPersonal).length > 0) {
      const profilePath = `employeeProfiles/${uid}`;
      try {
        await setDoc(
          doc(db, 'employeeProfiles', uid),
          { ...cleanPersonal, uid, updatedAt: serverTimestamp() },
          { merge: true }
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, profilePath);
      }
    }

    const nextSupervisorUid =
      cleanUpdates.supervisorUid !== undefined ? cleanUpdates.supervisorUid : null;
    if (mirroredShift || nextSupervisorUid !== null) {
      const mirroredIds = new Set(mirroredSchedules.map((sch) => sch.id));
      const rowsToSync =
        nextSupervisorUid !== null
          ? schedules.filter((sch) => sch.uid === uid)
          : mirroredSchedules;
      for (const sch of rowsToSync) {
        const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (mirroredShift && mirroredIds.has(sch.id)) patch.shiftCode = mirroredShift;
        if (nextSupervisorUid !== null) patch.supervisorUid = nextSupervisorUid;
        if (Object.keys(patch).length <= 1) continue;
        try {
          await updateDoc(doc(db, 'schedules', sch.id), patch);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `schedules/${sch.id}`);
        }
      }
    }

    if (affectedSubordinates.length > 0) {
      for (const sub of affectedSubordinates) {
        try {
          await updateDoc(doc(db, 'employees', sub.uid), {
            supervisorUid: '',
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Best-effort subordinate supervisorUid cleanup
        }
      }
    }

    return { syncedSchedules: mirroredSchedules.length };
  };

  /** Menimpa/menghapus satu dokumen gambar karyawan di state (dipakai mode lokal & pantulan sesudah tulis). */
  const applyEmployeeDocument = (
    uid: string,
    kind: EmployeeDocumentKind,
    dataUrl: string | null
  ) => {
    setEmployeeDocuments((prev) => {
      const next = { ...prev };
      const kinds: Partial<Record<EmployeeDocumentKind, string>> = { ...next[uid] };
      if (dataUrl) kinds[kind] = dataUrl;
      else delete kinds[kind];
      // Simpan bila masih ada dokumen apa pun (KTP/KK maupun dokumen pendukung).
      if (Object.values(kinds).some(Boolean)) next[uid] = kinds;
      else delete next[uid];
      return next;
    });
  };

  const applyEmployeeDocumentMeta = (
    uid: string,
    kind: EmployeeDocumentKind,
    meta: EmployeeDocumentValidationMeta | null
  ) => {
    setEmployeeDocumentMeta((prev) => {
      const next = { ...prev };
      const kinds: Partial<Record<EmployeeDocumentKind, EmployeeDocumentValidationMeta>> = {
        ...next[uid],
      };
      if (meta) kinds[kind] = meta;
      else delete kinds[kind];
      if (kinds.ktp || kinds.kk) next[uid] = kinds;
      else delete next[uid];
      return next;
    });
  };

  const saveEmployeeDocument: HrisContextValue['saveEmployeeDocument'] = async (
    uid,
    kind,
    dataUrl
  ) => {
    const targetEmployee = employees.find((e) => e.uid === uid);
    const isSupervisorOfTarget =
      currentUser?.role === 'supervisor' &&
      (targetEmployee?.supervisorUid === currentUser.uid || !targetEmployee);
    if (
      isFirebaseSynced &&
      (!currentUser || (currentUser.uid !== uid && currentUser.role !== 'hrd' && !isSupervisorOfTarget))
    ) {
      throw new Error('Anda tidak berhak mengubah dokumen karyawan ini.');
    }
    const isJpegDataUrl = dataUrl.startsWith('data:image/jpeg;base64,');
    if (!isJpegDataUrl && !isR2ObjectKey(dataUrl)) {
      throw new Error('Dokumen harus berupa JPEG terkompresi atau file Cloudflare R2.');
    }
    if (isJpegDataUrl && estimateDataUrlBytes(dataUrl) > MEDIA_MAX_BYTES) {
      throw new Error('Ukuran dokumen KTP/KK maksimal 250 KB.');
    }

    let finalUrl = dataUrl;
    const oldVal = employeeDocuments[uid]?.[kind];

    if (isJpegDataUrl && isR2StorageConfigured()) {
      try {
        const key = buildR2ObjectKey('documents', uid, `${kind}_${Date.now()}.jpg`);
        finalUrl = await uploadDataUrlToR2(dataUrl, key);
        if (isR2ObjectKey(oldVal) && oldVal !== finalUrl) {
          void deleteFromR2(oldVal as string);
        }
      } catch (err) {
        console.warn('Upload dokumen karyawan ke Cloudflare R2 gagal, memakai data lokal:', err);
        if (dataUrl.length > MEDIA_MAX_DATA_URL_CHARS) {
          throw new Error('Ukuran dokumen KTP/KK maksimal 250 KB.');
        }
      }
    } else if (isJpegDataUrl && dataUrl.length > MEDIA_MAX_DATA_URL_CHARS) {
      throw new Error('Ukuran dokumen KTP/KK maksimal 250 KB.');
    }

    const uploadedByAdmin = currentUser?.role === 'hrd';
    const nowWib = getWibComponents(new Date());
    const initialMeta: EmployeeDocumentValidationMeta = uploadedByAdmin
      ? {
          validationStatus: 'Valid',
          validationNotes: '',
          validatedBy: sanitizeString(currentUser?.name ?? 'Admin HRD', 100),
          validatedAt: sanitizeString(`${nowWib.isoDate} ${nowWib.timeShort} WIB`, 40),
        }
      : {
          validationStatus: 'Menunggu',
          validationNotes: '',
          validatedBy: '',
          validatedAt: '',
        };

    if (!isFirebaseSynced) {
      applyEmployeeDocument(uid, kind, finalUrl);
      applyEmployeeDocumentMeta(uid, kind, initialMeta);
      return;
    }
    const documentId = `${uid}_${kind}`;
    try {
      // Satu dokumen per (karyawan, jenis): unggah ulang menimpa gambar/tautan lama tanpa riwayat.
      await setDoc(doc(db, 'employeeDocuments', documentId), {
        uid,
        kind,
        dataUrl: finalUrl,
        validationStatus: initialMeta.validationStatus,
        validationNotes: initialMeta.validationNotes ?? '',
        validatedBy: initialMeta.validatedBy ?? '',
        validatedAt: initialMeta.validatedAt ?? '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      applyEmployeeDocument(uid, kind, finalUrl);
      applyEmployeeDocumentMeta(uid, kind, initialMeta);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `employeeDocuments/${documentId}`);
    }
  };

  const validateEmployeeDocument: HrisContextValue['validateEmployeeDocument'] = async (
    uid,
    kind,
    status,
    notes = ''
  ) => {
    const targetEmp = employees.find((e) => e.uid === uid);
    const isSupervisorOfTarget =
      currentUser?.role === 'supervisor' && targetEmp?.supervisorUid === currentUser.uid;
    if (!currentUser || (currentUser.role !== 'hrd' && !isSupervisorOfTarget)) {
      throw new Error('Hanya Admin HRD atau Supervisor tim yang dapat memvalidasi dokumen karyawan.');
    }
    const dataUrl = employeeDocuments[uid]?.[kind];
    if (!dataUrl) {
      throw new Error('Dokumen belum diunggah oleh karyawan.');
    }
    const cleanNotes = sanitizeString(notes, 300);
    const nowWib = getWibComponents(new Date());
    const validatedAt = sanitizeString(`${nowWib.isoDate} ${nowWib.timeShort} WIB`, 40);
    const validatedBy = sanitizeString(currentUser.name, 100);
    const meta: EmployeeDocumentValidationMeta = {
      validationStatus: status,
      validationNotes: status === 'Valid' ? '' : cleanNotes,
      validatedBy,
      validatedAt,
    };

    if (!isFirebaseSynced) {
      applyEmployeeDocumentMeta(uid, kind, meta);
      return;
    }

    const documentId = `${uid}_${kind}`;
    try {
      await updateDoc(doc(db, 'employeeDocuments', documentId), {
        validationStatus: meta.validationStatus,
        validationNotes: meta.validationNotes ?? '',
        validatedBy: meta.validatedBy ?? '',
        validatedAt: meta.validatedAt ?? '',
        updatedAt: serverTimestamp(),
      });
      applyEmployeeDocumentMeta(uid, kind, meta);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `employeeDocuments/${documentId}`);
    }
  };

  const deleteEmployeeDocument: HrisContextValue['deleteEmployeeDocument'] = async (
    uid,
    kind
  ) => {
    const delTargetEmp = employees.find((e) => e.uid === uid);
    const isSupOfDelTarget =
      currentUser?.role === 'supervisor' && delTargetEmp?.supervisorUid === currentUser.uid;
    if (
      isFirebaseSynced &&
      (!currentUser || (currentUser.uid !== uid && currentUser.role !== 'hrd' && !isSupOfDelTarget))
    ) {
      throw new Error('Anda tidak berhak menghapus dokumen karyawan ini.');
    }
    const existingDoc = employeeDocuments[uid]?.[kind];
    if (isR2ObjectKey(existingDoc)) {
      void deleteFromR2(existingDoc as string);
    }
    if (!isFirebaseSynced) {
      applyEmployeeDocument(uid, kind, null);
      applyEmployeeDocumentMeta(uid, kind, null);
      return;
    }
    const documentId = `${uid}_${kind}`;
    try {
      await deleteDoc(doc(db, 'employeeDocuments', documentId));
      applyEmployeeDocument(uid, kind, null);
      applyEmployeeDocumentMeta(uid, kind, null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `employeeDocuments/${documentId}`);
    }
  };

  const signContract: HrisContextValue['signContract'] = async (uid, signatureDataUrl) => {
    const nowWib = getWibComponents(new Date());
    const signedAt = sanitizeString(`${nowWib.isoDate} ${nowWib.timeShort} WIB`, 40);
    const signature = signatureDataUrl.trim();

    const existingDoc = employeeContracts[uid];
    if (!existingDoc) {
      return {
        ok: false,
        error: 'Dokumen kontrak belum ditetapkan HRD. Hubungi Admin HRD terlebih dahulu.',
      };
    }
    if (
      signature.length === 0 ||
      signature.length > 700_000 ||
      !signature.startsWith('data:image/png;base64,')
    ) {
      return { ok: false, error: 'Tanda tangan tidak valid. Silakan coret ulang tanda tangan.' };
    }

    const nextDoc: EmployeeContractDocument = {
      ...existingDoc,
      signatureDataUrl: signature,
      consentAt: signedAt,
      signedAt,
      updatedAt: signedAt,
    };
    const applyLocalSignature = () => {
      setEmployeeContracts((prev) => {
        const updated = { ...prev, [uid]: nextDoc };
        saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, updated);
        return updated;
      });
      setEmployees((prev) =>
        prev.map((e) =>
          e.uid === uid ? { ...e, contractSigned: true, contractSignedAt: signedAt } : e
        )
      );
    };

    if (!isFirebaseSynced) {
      applyLocalSignature();
      return { ok: true };
    }

    // Karyawan tidak punya policy UPDATE pada tabel kontrak/employees. Tanda tangan
    // sendiri karena itu lewat RPC SECURITY DEFINER yang juga mencatat consent_at.
    if (currentUser && currentUser.uid === uid && currentUser.role !== 'hrd') {
      if (!supabase) return { ok: false, error: 'Supabase belum dikonfigurasi.' };
      const { error } = await supabase.rpc('submit_my_contract_signature', {
        p_signature_data: signature,
      });
      if (error) {
        console.error('Supabase RPC submit_my_contract_signature gagal:', error);
        const missingFunction = error.code === 'PGRST202' || /could not find the function/i.test(error.message);
        return {
          ok: false,
          error: missingFunction
            ? 'Fungsi tanda tangan belum dipasang. Jalankan sql-produksi-tambahan-05-17.sql lalu coba lagi.'
            : 'Gagal menyimpan tanda tangan kontrak. Periksa koneksi lalu coba lagi.',
        };
      }
      applyLocalSignature();
      return { ok: true };
    }

    try {
      await updateDoc(doc(db, 'employeeContracts', uid), {
        signatureDataUrl: signature,
        consentAt: signedAt,
        signedAt,
      });
      await updateDoc(doc(db, 'employees', uid), {
        contractSigned: true,
        contractSignedAt: signedAt,
        updatedAt: serverTimestamp(),
      });
      applyLocalSignature();
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (signContract):', err);
      return { ok: false, error: 'Gagal menyimpan tanda tangan kontrak. Periksa koneksi lalu coba lagi.' };
    }
  };

  const resetContractSignature: HrisContextValue['resetContractSignature'] = async (uid) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mereset tanda tangan kontrak.' };
    }
    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const existingDoc = employeeContracts[uid];

    if (existingDoc) {
      const nextDoc: EmployeeContractDocument = {
        ...existingDoc,
        signatureDataUrl: '',
        consentAt: '',
        signedAt: '',
        signedScanUrl: '',
        signedScanUploadedAt: '',
        signedScanReviewStatus: 'Belum',
        signedScanReviewNotes: '',
        signedScanReviewedBy: '',
        signedScanReviewedAt: '',
        signedScanUploadedBy: '',
        updatedAt: stamp,
      };
      setEmployeeContracts((prev) => {
        const updated = { ...prev, [uid]: nextDoc };
        saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, updated);
        return updated;
      });
    }
    setEmployees((prev) =>
      prev.map((e) => (e.uid === uid ? { ...e, contractSigned: false, contractSignedAt: '' } : e))
    );

    if (!isFirebaseSynced) {
      if (existingDoc && isR2ObjectKey(existingDoc.signedScanUrl)) {
        void deleteFromR2(existingDoc.signedScanUrl as string);
      }
      return { ok: true };
    }

    try {
      if (existingDoc) {
        await updateDoc(doc(db, 'employeeContracts', uid), {
          signatureDataUrl: '',
          consentAt: '',
          signedAt: '',
          signedScanUrl: '',
          signedScanUploadedAt: '',
          signedScanReviewStatus: 'Belum',
          signedScanReviewNotes: '',
          signedScanReviewedBy: '',
          signedScanReviewedAt: '',
          signedScanUploadedBy: '',
        });
      }
      await updateDoc(doc(db, 'employees', uid), {
        contractSigned: false,
        contractSignedAt: '',
        updatedAt: serverTimestamp(),
      });
      // Baru hapus berkas setelah kedua penulisan database berhasil; kalau gagal,
      // baris kontrak masih merujuk berkas yang ada.
      if (existingDoc && isR2ObjectKey(existingDoc.signedScanUrl)) {
        void deleteFromR2(existingDoc.signedScanUrl as string);
      }
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (resetContractSignature):', err);
      return { ok: false, error: 'Gagal mereset tanda tangan kontrak. Periksa koneksi lalu coba lagi.' };
    }
  };

  const saveEmployeeContractDocument: HrisContextValue['saveEmployeeContractDocument'] = async (
    uid,
    input
  ) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengubah isi perjanjian kerja.' };
    }
    const contractNumber = sanitizeString(input.contractNumber, 80);
    const introText = sanitizeString(input.introText, 600);
    const notes = sanitizeString(input.notes, 500);
    const clauses = input.clauses
      .map((c) => sanitizeString(c, 4000))
      .filter((c) => c.length >= 5)
      .slice(0, 40);
    const previous = employeeContracts[uid];
    const contractType =
      input.contractType ??
      previous?.contractType ??
      employees.find((employee) => employee.uid === uid)?.contractType ??
      'PKWT';

    if (contractNumber.length < 3) {
      return { ok: false, error: 'Nomor surat kontrak minimal 3 karakter.' };
    }
    if (contractType !== 'PKO' && introText.length < 5) {
      return { ok: false, error: 'Kalimat pembuka perjanjian minimal 5 karakter.' };
    }
    if (clauses.length === 0) {
      return { ok: false, error: 'Minimal harus ada 1 pasal perjanjian (minimal 5 karakter).' };
    }
    const contentChanged =
      Boolean(previous) &&
      (previous.contractNumber !== contractNumber ||
        previous.contractType !== contractType ||
        previous.introText !== introText ||
        previous.notes !== notes ||
        previous.clauses.length !== clauses.length ||
        previous.clauses.some((clause, idx) => clause !== clauses[idx]));
    const resetSigned = contentChanged && Boolean(previous?.signedAt);

    const nextDoc: EmployeeContractDocument = {
      ...(previous ?? {}),
      uid,
      contractNumber,
      contractType,
      introText: contractType === 'PKO' ? '' : introText,
      clauses,
      notes,
      signatureDataUrl: resetSigned ? '' : (previous?.signatureDataUrl ?? ''),
      consentAt: resetSigned ? '' : (previous?.consentAt ?? ''),
      signedAt: resetSigned ? '' : (previous?.signedAt ?? ''),
      signedScanUrl: resetSigned ? '' : (previous?.signedScanUrl ?? ''),
      signedScanUploadedAt: resetSigned ? '' : (previous?.signedScanUploadedAt ?? ''),
      signedScanReviewStatus: resetSigned
        ? 'Belum'
        : (previous?.signedScanReviewStatus ?? (previous?.signedScanUrl ? 'Menunggu' : 'Belum')),
      signedScanReviewNotes: resetSigned ? '' : (previous?.signedScanReviewNotes ?? ''),
      signedScanReviewedBy: resetSigned ? '' : (previous?.signedScanReviewedBy ?? ''),
      signedScanReviewedAt: resetSigned ? '' : (previous?.signedScanReviewedAt ?? ''),
      signedScanUploadedBy: resetSigned ? '' : (previous?.signedScanUploadedBy ?? ''),
    };
    setEmployeeContracts((prev) => {
      const updated = { ...prev, [uid]: nextDoc };
      saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, updated);
      return updated;
    });
    if (resetSigned) {
      setEmployees((prev) =>
        prev.map((e) => (e.uid === uid ? { ...e, contractSigned: false, contractSignedAt: '' } : e))
      );
    }

    if (!isFirebaseSynced) {
      if (resetSigned && isR2ObjectKey(previous?.signedScanUrl)) {
        void deleteFromR2(previous.signedScanUrl as string);
      }
      return { ok: true };
    }

    try {
      await setDoc(doc(db, 'employeeContracts', uid), {
        ...nextDoc,
        updatedAt: serverTimestamp(),
      });
      if (resetSigned) {
        await updateDoc(doc(db, 'employees', uid), {
          contractSigned: false,
          contractSignedAt: '',
          updatedAt: serverTimestamp(),
        });
        // Hapus hasil pindaian lama hanya setelah dokumen & status TTD tersimpan,
        // agar kegagalan jaringan tidak meninggalkan rujukan ke berkas yang hilang.
        if (isR2ObjectKey(previous?.signedScanUrl)) {
          void deleteFromR2(previous.signedScanUrl as string);
        }
      }
      return { ok: true };
    } catch (err) {
      console.warn('Simpan /employeeContracts ke Firestore gagal, tersimpan lokal:', err);
      return { ok: true, localOnly: true };
    }
  };

  const setContractSignedScan: HrisContextValue['setContractSignedScan'] = async (uid, objectKey) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengunggah dokumen kontrak bertanda tangan.' };
    }
    const existing = employeeContracts[uid];
    if (!existing) {
      return { ok: false, error: 'Simpan isi perjanjian kerja dulu sebelum mengunggah hasil pindaian.' };
    }
    const key = objectKey.trim();
    if (key && (!isR2ObjectKey(key) || !key.startsWith('contracts/'))) {
      return { ok: false, error: 'Berkas hasil pindaian harus tersimpan di Cloudflare R2 folder contracts.' };
    }
    const oldScan = existing.signedScanUrl;
    if (oldScan === key) return { ok: true };

    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const nextDoc: EmployeeContractDocument = {
      ...existing,
      signedScanUrl: key,
      signedScanUploadedAt: key ? stamp : '',
      signedScanReviewStatus: key ? 'Valid' : 'Belum',
      signedScanReviewNotes: '',
      signedScanReviewedBy: key ? sanitizeString(currentUser.name, 100) : '',
      signedScanReviewedAt: key ? stamp : '',
      signedScanUploadedBy: key ? 'Admin HRD' : '',
    };
    const applyScan = () => {
      setEmployeeContracts((prev) => {
        const updated = { ...prev, [uid]: nextDoc };
        saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, updated);
        return updated;
      });
      if (typeof oldScan === 'string' && isR2ObjectKey(oldScan) && oldScan !== key) {
        void deleteFromR2(oldScan);
      }
    };

    if (!isFirebaseSynced) {
      applyScan();
      return { ok: true };
    }

    try {
      await updateDoc(doc(db, 'employeeContracts', uid), {
        signedScanUrl: key,
        signedScanUploadedAt: key ? stamp : '',
        signedScanReviewStatus: nextDoc.signedScanReviewStatus ?? 'Belum',
        signedScanReviewNotes: '',
        signedScanReviewedBy: nextDoc.signedScanReviewedBy ?? '',
        signedScanReviewedAt: key ? stamp : '',
        signedScanUploadedBy: nextDoc.signedScanUploadedBy ?? '',
      });
      applyScan();
      return { ok: true };
    } catch (err) {
      console.error('Simpan hasil pindaian kontrak gagal:', err);
      const detail = err as { code?: string; message?: string };
      const schemaMissing =
        detail.code === '42703' ||
        detail.code === 'PGRST204' ||
        /signed_scan_(url|uploaded_at|review_status|review_notes|reviewed_by|reviewed_at|uploaded_by)/i.test(
          detail.message ?? ''
        );
      return {
        ok: false,
        error: schemaMissing
          ? 'Kolom verifikasi hasil pindaian belum ada. Jalankan migrasi sql-produksi-tambahan-18-19.sql.'
          : 'Gagal menyimpan hasil pindaian ke server. Periksa koneksi lalu coba lagi.',
      };
    }
  };

  const submitMyContractScan: HrisContextValue['submitMyContractScan'] = async (objectKey) => {
    if (!currentUser) {
      return { ok: false, error: 'Sesi login tidak aktif.' };
    }
    const existing = employeeContracts[currentUser.uid];
    if (!existing) {
      return { ok: false, error: 'Dokumen kontrak belum ditetapkan HRD.' };
    }
    const key = objectKey.trim();
    if (key && (!isR2ObjectKey(key) || !key.startsWith(`contracts/${currentUser.uid}/`))) {
      return {
        ok: false,
        error: 'Berkas harus tersimpan di Cloudflare R2 folder contracts/<uid> Anda.',
      };
    }
    if (key === (existing.signedScanUrl ?? '')) return { ok: true };
    if (existing.signedScanReviewStatus === 'Valid') {
      return {
        ok: false,
        error: 'Hasil pindaian sudah diverifikasi HRD. Hubungi Admin HRD untuk menggantinya.',
      };
    }

    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const nextDoc: EmployeeContractDocument = {
      ...existing,
      signedScanUrl: key,
      signedScanUploadedAt: key ? stamp : '',
      signedScanUploadedBy: key ? 'Karyawan' : '',
      signedScanReviewStatus: key ? 'Menunggu' : 'Belum',
      signedScanReviewNotes: '',
      signedScanReviewedBy: '',
      signedScanReviewedAt: '',
    };
    const applyLocal = () => {
      setEmployeeContracts((prev) => {
        const updated = { ...prev, [currentUser.uid]: nextDoc };
        saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, updated);
        return updated;
      });
      // Key berbeda: hapus berkas lama juga saat karyawan menghapus pindaiannya
      // sendiri, supaya tidak ada hasil pindai yatim di R2.
      if (existing.signedScanUrl && isR2ObjectKey(existing.signedScanUrl)) {
        void deleteFromR2(existing.signedScanUrl);
      }
    };

    if (!isFirebaseSynced) {
      applyLocal();
      return { ok: true };
    }
    if (!supabase) {
      return { ok: false, error: 'Supabase belum dikonfigurasi.' };
    }

    const { error } = await supabase.rpc('submit_my_contract_scan', { p_scan_url: key });
    if (error) {
      const message = error.message ?? '';
      const schemaMissing =
        error.code === 'PGRST202' ||
        /submit_my_contract_scan|schema cache|does not exist/i.test(message);
      return {
        ok: false,
        error: schemaMissing
          ? 'Fungsi unggah kontrak belum ada. Jalankan migrasi sql-produksi-tambahan-18-19.sql.'
          : message || 'Gagal menyimpan hasil pindaian ke server.',
      };
    }
    applyLocal();
    return { ok: true };
  };

  const reviewContractScan: HrisContextValue['reviewContractScan'] = async (
    uid,
    status,
    notes = ''
  ) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat memverifikasi kontrak.' };
    }
    const existing = employeeContracts[uid];
    if (!existing?.signedScanUrl) {
      return { ok: false, error: 'Belum ada hasil pindaian kontrak untuk diverifikasi.' };
    }
    const cleanNotes = status === 'Ditolak' ? sanitizeString(notes, 300) : '';
    if (status === 'Ditolak' && !cleanNotes) {
      return { ok: false, error: 'Isi catatan alasan penolakan terlebih dahulu.' };
    }

    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const reviewer = sanitizeString(currentUser.name, 100);
    const nextDoc: EmployeeContractDocument = {
      ...existing,
      signedScanReviewStatus: status,
      signedScanReviewNotes: cleanNotes,
      signedScanReviewedBy: reviewer,
      signedScanReviewedAt: stamp,
    };
    const applyLocal = () => {
      setEmployeeContracts((prev) => {
        const updated = { ...prev, [uid]: nextDoc };
        saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, updated);
        return updated;
      });
    };

    if (!isFirebaseSynced) {
      applyLocal();
      return { ok: true };
    }
    if (!supabase) {
      return { ok: false, error: 'Supabase belum dikonfigurasi.' };
    }

    const { error } = await supabase.rpc('review_contract_scan', {
      p_employee_uid: uid,
      p_status: status,
      p_notes: cleanNotes,
    });
    if (error) {
      const message = error.message ?? '';
      const schemaMissing =
        error.code === 'PGRST202' ||
        /review_contract_scan|schema cache|does not exist/i.test(message);
      return {
        ok: false,
        error: schemaMissing
          ? 'Fungsi verifikasi kontrak belum ada. Jalankan migrasi sql-produksi-tambahan-18-19.sql.'
          : message || 'Gagal menyimpan verifikasi kontrak.',
      };
    }
    applyLocal();
    return { ok: true };
  };

  const saveContractTemplate: HrisContextValue['saveContractTemplate'] = async (input) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat membuat template kontrak.' };
    }
    const title = sanitizeString(input.title, 160);
    const contractNumber = sanitizeString(input.contractNumber, 80);
    const introText = sanitizeString(input.introText, 600);
    const notes = sanitizeString(input.notes, 500);
    const clauses = input.clauses
      .map((c) => sanitizeString(c, 4000))
      .filter((c) => c.length >= 5)
      .slice(0, 40);
    const isPkoTemplate = input.contractType === 'PKO';
    if (title.length < 3) return { ok: false, error: 'Nama template minimal 3 karakter.' };
    if (contractNumber.length < 3) {
      return { ok: false, error: 'Nomor surat template minimal 3 karakter.' };
    }
    if (!isPkoTemplate && introText.length < 5) {
      return { ok: false, error: 'Kalimat pembuka template minimal 5 karakter.' };
    }
    if (clauses.length === 0) {
      return { ok: false, error: 'Minimal harus ada 1 pasal template (minimal 5 karakter).' };
    }

    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const id =
      input.id?.trim() ||
      (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `tpl-${crypto.randomUUID()}`
        : `tpl-${Date.now().toString(36)}`);
    const previous = contractTemplates.find((item) => item.id === id);
    const template: ContractTemplate = {
      id,
      title,
      contractType:
        input.contractType === 'PKO' || input.contractType === 'PKWTT'
          ? input.contractType
          : 'PKWT',
      contractNumber,
      introText: isPkoTemplate ? '' : introText,
      clauses,
      notes,
      createdBy: previous?.createdBy || currentUser.name || 'HRD',
      createdAt: previous?.createdAt || stamp,
      updatedAt: stamp,
    };

    setContractTemplates((prev) => {
      const exists = prev.some((item) => item.id === id);
      const updated = exists
        ? prev.map((item) => (item.id === id ? template : item))
        : [template, ...prev];
      saveStoredJson(LOCAL_CONTRACT_TEMPLATES_KEY, updated);
      return updated;
    });

    if (!isFirebaseSynced) return { ok: true, template };

    try {
      await setDoc(doc(db, 'contractTemplates', id), {
        ...template,
        updatedAt: serverTimestamp(),
      });
      return { ok: true, template };
    } catch (err) {
      console.warn('Simpan /contractTemplates ke Firestore gagal, tersimpan lokal:', err);
      return { ok: true, template, localOnly: true };
    }
  };

  const deleteContractTemplate: HrisContextValue['deleteContractTemplate'] = async (id) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menghapus template kontrak.' };
    }
    setContractTemplates((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      saveStoredJson(LOCAL_CONTRACT_TEMPLATES_KEY, updated);
      return updated;
    });
    if (!isFirebaseSynced) return { ok: true };
    try {
      await deleteDoc(doc(db, 'contractTemplates', id));
      return { ok: true };
    } catch (err) {
      console.error('Hapus /contractTemplates gagal:', err);
      return { ok: false, error: 'Gagal menghapus template dari server.' };
    }
  };

  const assignContractTemplate: HrisContextValue['assignContractTemplate'] = async (
    templateId,
    uids,
    options
  ) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menyebarkan template kontrak.' };
    }
    const template = contractTemplates.find((item) => item.id === templateId);
    if (!template) return { ok: false, error: 'Template tidak ditemukan.' };

    const targets = employees.filter(
      (emp) => emp.active !== false && uids.includes(emp.uid)
    );
    if (targets.length === 0) {
      return { ok: false, error: 'Pilih minimal satu karyawan aktif untuk menerima template.' };
    }

    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const assignedBy = currentUser.name || 'HRD';
    const resetSigned = Boolean(options?.resetSigned);
    const nextContracts: Record<string, EmployeeContractDocument> = { ...employeeContracts };
    const assignedUids: string[] = [];
    const resetUids: string[] = [];
    let skipped = 0;

    for (const emp of targets) {
      const existing = employeeContracts[emp.uid];
      const wasSigned = Boolean(existing?.signedAt) || emp.contractSigned;
      if (wasSigned && !resetSigned) {
        skipped += 1;
        continue;
      }
      if (wasSigned) resetUids.push(emp.uid);
      const baseNumber = template.contractNumber.trim();
      const contractNumber = sanitizeString(
        baseNumber.includes(emp.nik) ? baseNumber : `${baseNumber}/${emp.nik}`,
        80
      );
      nextContracts[emp.uid] = {
        uid: emp.uid,
        contractNumber,
        introText: template.introText,
        clauses: [...template.clauses],
        notes: template.notes,
        templateId: template.id,
        templateTitle: template.title,
        contractType: template.contractType,
        assignedAt: stamp,
        assignedBy,
        signatureDataUrl: '',
        consentAt: '',
        signedAt: '',
        signedScanUrl: '',
        signedScanUploadedAt: '',
        signedScanReviewStatus: 'Belum',
        signedScanReviewNotes: '',
        signedScanReviewedBy: '',
        signedScanReviewedAt: '',
        signedScanUploadedBy: '',
        updatedAt: stamp,
      };
      if (isR2ObjectKey(existing?.signedScanUrl)) {
        void deleteFromR2(existing.signedScanUrl as string);
      }
      assignedUids.push(emp.uid);
    }

    if (assignedUids.length === 0) {
      return {
        ok: false,
        error: 'Semua karyawan yang dipilih sudah menandatangani kontrak. Reset TTD mereka lebih dulu bila ingin menyebarkan ulang.',
      };
    }

    setEmployeeContracts(nextContracts);
    saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, nextContracts);
    if (resetUids.length > 0) {
      const resetSet = new Set(resetUids);
      setEmployees((prev) =>
        prev.map((emp) =>
          resetSet.has(emp.uid) ? { ...emp, contractSigned: false, contractSignedAt: '' } : emp
        )
      );
    }
    if (!isFirebaseSynced) {
      return {
        ok: true,
        assigned: assignedUids.length,
        skipped,
        reset: resetUids.length,
      };
    }

    try {
      for (const uid of assignedUids) {
        await setDoc(doc(db, 'employeeContracts', uid), {
          ...nextContracts[uid],
          updatedAt: serverTimestamp(),
        });
      }
      for (const uid of resetUids) {
        await updateDoc(doc(db, 'employees', uid), {
          contractSigned: false,
          contractSignedAt: '',
          updatedAt: serverTimestamp(),
        });
      }
      return {
        ok: true,
        assigned: assignedUids.length,
        skipped,
        reset: resetUids.length,
      };
    } catch (err) {
      console.error('Distribusi /contractTemplates gagal:', err);
      return {
        ok: false,
        error:
          'Sebagian kontrak gagal disimpan ke server. Jalankan migrasi 16 lalu sebarkan ulang; data yang sudah tersimpan lokal akan disinkronkan saat penyebaran ulang.',
      };
    }
  };

  const recordClockIn: HrisContextValue['recordClockIn'] = async (payload) => {
    if (!currentUser) return { ok: false, error: 'Anda belum login.' };
    if (currentUser.active === false) {
      return { ok: false, error: 'Akun Anda sedang dinonaktifkan oleh Admin HRD.' };
    }
    const docVerification = evaluateEmployeeDocumentVerification({
      documents: employeeDocuments[currentUser.uid],
      meta: employeeDocumentMeta[currentUser.uid],
    });
    if (!docVerification.isCompleteAndValidated) {
      return {
        ok: false,
        error:
          docVerification.blockReason ??
          'Scan KTP & KK wajib diunggah dan divalidasi Admin HRD sebelum presensi.',
      };
    }
    const nowWib = getWibComponents(new Date());
    // Izin/cuti disetujui otomatis memblokir absensi pada tanggal tersebut.
    const activeLeave = findApprovedLeaveOnDate(leaves, currentUser.uid, nowWib.isoDate);
    if (activeLeave) {
      return {
        ok: false,
        error: `Anda tercatat ${activeLeave.type} disetujui (${activeLeave.startDate} s/d ${activeLeave.endDate}), sehingga tidak dapat melakukan absensi.`,
      };
    }
    const existingToday = attendance.find(
      (a) => a.uid === currentUser.uid && a.date === nowWib.isoDate
    );
    if (existingToday?.clockInTime) {
      return { ok: false, error: 'Anda sudah melakukan Absen Masuk hari ini.' };
    }

    // Wajib memiliki jadwal masuk kerja hari ini yang diinput Admin HRD / Supervisor (untuk semua peran).
    const todaySchedule = schedules.find(
      (sch) => sch.uid === currentUser.uid && sch.date === nowWib.isoDate
    );
    if (!todaySchedule) {
      return { ok: false, error: NO_SCHEDULE_ATTENDANCE_NOTICE };
    }
    const todayShift = todaySchedule.shiftCode;
    const todayRule = resolveDivisionShiftRule(currentUser.division, effectiveDivisionShiftRules);
    const gate = validateClockIn(nowWib.timeFull, todayShift, todayRule);
    if (!gate.ok) {
      return { ok: false, error: gate.error };
    }
    const coordCheck = validateAttendanceCoordinates(payload.lat, payload.lng, attendanceLocation);
    if (!coordCheck.ok) {
      return { ok: false, error: coordCheck.error };
    }
    const computedDistance = coordCheck.distanceMeters;
    const lateMinutes = calculateLateMinutes(nowWib.timeFull, todayShift, todayRule);
    const id = `att_${currentUser.uid.slice(0, 12)}_${nowWib.isoDate.replace(/-/g, '')}`;
    const record: AttendanceRecord = {
      id,
      uid: currentUser.uid,
      nik: currentUser.nik,
      employeeName: sanitizeString(currentUser.name, 100),
      division: currentUser.division,
      date: nowWib.isoDate,
      shiftCode: todayShift,
      clockInTime: nowWib.timeFull,
      clockInPhotoVerified: true,
      clockInLat: Number(payload.lat.toFixed(6)),
      clockInLng: Number(payload.lng.toFixed(6)),
      clockInAddress: sanitizeString(payload.address, 200),
      clockInDistanceMeters: computedDistance,
      lateMinutes,
      clockOutTime: '',
      clockOutPhotoVerified: false,
      clockOutLat: 0,
      clockOutLng: 0,
      clockOutAddress: '',
      workMinutes: 0,
      status: lateMinutes > 0 ? 'Terlambat' : 'Tepat Waktu',
      supervisorUid: currentUser.supervisorUid ?? '',
      clockInPhotoUrl: '',
      adminValidationStatus: 'Menunggu',
    };

    if (!isFirebaseSynced) {
      setAttendance((prev) => [record, ...prev]);
      if (payload.photoDataUrl) saveLocalPhoto(id, 'in', payload.photoDataUrl);
      return { ok: true, record };
    }

    // Unggah foto absensi ke Cloudflare R2 bila terkonfigurasi, dengan fallback kompresi lokal.
    let photoInUrl = '';
    if (payload.photoDataUrl) {
      if (isR2StorageConfigured()) {
        try {
          const key = buildR2ObjectKey(
            'attendance',
            currentUser.uid,
            `${nowWib.isoDate}_in_${Date.now()}.jpg`
          );
          photoInUrl = await uploadAttendancePhoto(payload.photoDataUrl, key);
        } catch (err) {
          console.warn('Upload foto absen masuk ke Cloudflare R2 gagal, memakai kompresi lokal:', err);
          photoInUrl = await photoForFirestore(payload.photoDataUrl);
        }
      } else {
        photoInUrl = await photoForFirestore(payload.photoDataUrl);
      }
    }

    const {
      id: _docId,
      clockOutPhotoUrl: _photoOut,
      adminValidationStatus: _avStatus,
      adminValidationNotes: _avNotes,
      validatedBy: _valBy,
      validatedAt: _valAt,
      ...firestoreBody
    } = { ...record, clockInPhotoUrl: photoInUrl };
    const path = `attendance/${id}`;
    try {
      await setDoc(doc(db, 'attendance', id), {
        ...firestoreBody,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (payload.photoDataUrl) {
        saveLocalPhoto(id, 'in', payload.photoDataUrl);
      }
      return { ok: true, record: { ...record, clockInPhotoUrl: photoInUrl } };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    }
  };

  const recordClockOut: HrisContextValue['recordClockOut'] = async (payload) => {
    if (!currentUser) return { ok: false, error: 'Anda belum login.' };
    if (currentUser.active === false) {
      return { ok: false, error: 'Akun Anda sedang dinonaktifkan oleh Admin HRD.' };
    }
    const nowWib = getWibComponents(new Date());
    const activeLeave = findApprovedLeaveOnDate(leaves, currentUser.uid, nowWib.isoDate);
    if (activeLeave) {
      return {
        ok: false,
        error: `Anda tercatat ${activeLeave.type} disetujui (${activeLeave.startDate} s/d ${activeLeave.endDate}), sehingga tidak dapat melakukan absensi.`,
      };
    }
    const existingToday = findActiveAttendanceForDate({
      uid: currentUser.uid,
      isoDate: nowWib.isoDate,
      attendance,
      divisionShiftRules: effectiveDivisionShiftRules,
    });
    if (!existingToday || !existingToday.clockInTime) {
      return { ok: false, error: 'Anda belum melakukan Absen Masuk hari ini.' };
    }
    if (existingToday.clockOutTime) {
      return { ok: false, error: 'Anda sudah melakukan Absen Pulang hari ini.' };
    }
    const todaySchedule = schedules.find(
      (sch) => sch.uid === currentUser.uid && sch.date === existingToday.date
    );
    if (!todaySchedule) {
      return { ok: false, error: NO_SCHEDULE_ATTENDANCE_NOTICE };
    }
    const outRule = resolveDivisionShiftRule(existingToday.division, effectiveDivisionShiftRules);
    const outGate = validateClockOut(nowWib.timeFull, existingToday.shiftCode, outRule);
    if (!outGate.ok) {
      return { ok: false, error: outGate.error };
    }
    const outCoordCheck = validateAttendanceCoordinates(payload.lat, payload.lng, attendanceLocation);
    if (!outCoordCheck.ok) {
      return { ok: false, error: outCoordCheck.error };
    }

    const workMinutes = calculateWorkMinutes(
      existingToday.clockInTime,
      nowWib.timeFull,
      existingToday.shiftCode
    );
    const status = existingToday.lateMinutes > 0 ? 'Terlambat' : 'Selesai';
    const updatedRecord: AttendanceRecord = {
      ...existingToday,
      clockOutTime: nowWib.timeFull,
      clockOutPhotoVerified: true,
      clockOutLat: Number(payload.lat.toFixed(6)),
      clockOutLng: Number(payload.lng.toFixed(6)),
      clockOutAddress: sanitizeString(payload.address, 200),
      workMinutes,
      status,
      clockOutPhotoUrl: existingToday.clockOutPhotoUrl || '',
    };

    if (!isFirebaseSynced) {
      setAttendance((prev) => prev.map((a) => (a.id === existingToday.id ? updatedRecord : a)));
      if (payload.photoDataUrl) saveLocalPhoto(existingToday.id, 'out', payload.photoDataUrl);
      return { ok: true, record: updatedRecord };
    }

    const path = `attendance/${existingToday.id}`;
    let photoOutUrl = existingToday.clockOutPhotoUrl ?? '';
    if (payload.photoDataUrl) {
      if (isR2StorageConfigured()) {
        try {
          const key = buildR2ObjectKey(
            'attendance',
            currentUser.uid,
            `${nowWib.isoDate}_out_${Date.now()}.jpg`
          );
          photoOutUrl = await uploadAttendancePhoto(payload.photoDataUrl, key);
        } catch (err) {
          console.warn('Upload foto absen pulang ke Cloudflare R2 gagal, memakai kompresi lokal:', err);
          photoOutUrl = await photoForFirestore(payload.photoDataUrl);
        }
      } else {
        photoOutUrl = await photoForFirestore(payload.photoDataUrl);
      }
    }
    try {
      await updateDoc(doc(db, 'attendance', existingToday.id), {
        clockOutTime: updatedRecord.clockOutTime,
        clockOutPhotoVerified: true,
        clockOutLat: updatedRecord.clockOutLat,
        clockOutLng: updatedRecord.clockOutLng,
        clockOutAddress: updatedRecord.clockOutAddress,
        clockOutPhotoUrl: photoOutUrl,
        workMinutes,
        status,
        updatedAt: serverTimestamp(),
      });
      if (payload.photoDataUrl) {
        saveLocalPhoto(existingToday.id, 'out', payload.photoDataUrl);
      }
      return { ok: true, record: { ...updatedRecord, clockOutPhotoUrl: photoOutUrl } };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const recordAssistedAttendance: HrisContextValue['recordAssistedAttendance'] = async (
    payload
  ) => {
    if (!currentUser) return { ok: false, error: 'Anda belum login.' };
    if (currentUser.role !== 'hrd' && currentUser.role !== 'supervisor') {
      return {
        ok: false,
        error: 'Hanya Admin HRD atau Supervisor yang dapat membantu presensi staf.',
      };
    }
    if (currentUser.active === false) {
      return { ok: false, error: 'Akun Anda sedang dinonaktifkan.' };
    }
    const target = employees.find((e) => e.uid === payload.targetUid);
    if (!target) {
      return { ok: false, error: 'Karyawan tidak ditemukan.' };
    }
    if (target.active === false) {
      return { ok: false, error: `Akun ${target.name} sedang non-aktif.` };
    }
    if (currentUser.role === 'supervisor') {
      if (target.uid === currentUser.uid || target.supervisorUid !== currentUser.uid) {
        return {
          ok: false,
          error: 'Supervisor hanya dapat membantu presensi bawahan langsungnya.',
        };
      }
    }
    if (!payload.photoDataUrl || !payload.photoDataUrl.startsWith('data:image/')) {
      return {
        ok: false,
        error: 'Foto bukti presensi wajib dilampirkan atau diambil terlebih dahulu.',
      };
    }

    const nowWib = getWibComponents(new Date());
    const dateStr = isValidIsoDateString(payload.date) ? payload.date : nowWib.isoDate;
    const rawTime = (payload.time ?? '').trim();
    const timeStr = /^\d{2}:\d{2}:\d{2}$/.test(rawTime)
      ? rawTime
      : /^\d{2}:\d{2}$/.test(rawTime)
        ? `${rawTime}:00`
        : nowWib.timeFull;

    const activeLeave = findApprovedLeaveOnDate(leaves, target.uid, dateStr);
    if (activeLeave) {
      return {
        ok: false,
        error: `${target.name} tercatat ${activeLeave.type} disetujui (${activeLeave.startDate} s/d ${activeLeave.endDate}), sehingga presensi tidak dapat dicatat.`,
      };
    }

    const targetSchedule = schedules.find((s) => s.uid === target.uid && s.date === dateStr);
    if (!targetSchedule) {
      return {
        ok: false,
        error: `${target.name} belum memiliki jadwal kerja pada tanggal ${dateStr}. Tambahkan jadwal terlebih dahulu.`,
      };
    }

    const helperRoleLabel = currentUser.role === 'hrd' ? 'Admin HRD' : 'Supervisor';
    const cleanReason = sanitizeString(payload.reason ?? '', 100);
    const rule = resolveDivisionShiftRule(target.division, effectiveDivisionShiftRules);

    if (payload.mode === 'in') {
      const existing = attendance.find((a) => a.uid === target.uid && a.date === dateStr);
      if (existing?.clockInTime) {
        return {
          ok: false,
          error: `${target.name} sudah melakukan Absen Masuk pada tanggal ${dateStr}.`,
        };
      }

      const lateMinutes = calculateLateMinutes(timeStr, targetSchedule.shiftCode, rule);
      const id = `att_${target.uid.slice(0, 12)}_${dateStr.replace(/-/g, '')}`;
      const addressLabel = sanitizeString(
        `Dibantu ${helperRoleLabel} (${currentUser.name})${cleanReason ? `: ${cleanReason}` : ''}`,
        200
      );
      const record: AttendanceRecord = {
        id,
        uid: target.uid,
        nik: target.nik,
        employeeName: sanitizeString(target.name, 100),
        division: target.division,
        date: dateStr,
        shiftCode: targetSchedule.shiftCode,
        clockInTime: timeStr,
        clockInPhotoVerified: true,
        clockInLat: Number(attendanceLocation.lat.toFixed(6)),
        clockInLng: Number(attendanceLocation.lng.toFixed(6)),
        clockInAddress: addressLabel,
        clockInDistanceMeters: 0,
        lateMinutes,
        clockOutTime: '',
        clockOutPhotoVerified: false,
        clockOutLat: 0,
        clockOutLng: 0,
        clockOutAddress: '',
        workMinutes: 0,
        status: lateMinutes > 0 ? 'Terlambat' : 'Tepat Waktu',
        supervisorUid: target.supervisorUid ?? '',
        clockInPhotoUrl: '',
        adminValidationStatus: currentUser.role === 'hrd' ? 'Valid' : 'Menunggu',
      };

      if (!isFirebaseSynced) {
        setAttendance((prev) => [record, ...prev]);
        saveLocalPhoto(id, 'in', payload.photoDataUrl);
        return { ok: true, record };
      }

      let photoInUrl = '';
      if (isR2StorageConfigured()) {
        try {
          const key = buildR2ObjectKey(
            'attendance',
            target.uid,
            `${dateStr}_assist_in_${Date.now()}.jpg`
          );
          photoInUrl = await uploadAttendancePhoto(payload.photoDataUrl, key);
        } catch (err) {
          console.warn('Upload foto bantu absen masuk ke R2 gagal, fallback kompresi:', err);
          photoInUrl = await photoForFirestore(payload.photoDataUrl);
        }
      } else {
        photoInUrl = await photoForFirestore(payload.photoDataUrl);
      }

      const {
        id: _docId,
        clockOutPhotoUrl: _photoOut,
        adminValidationStatus: _avStatus,
        adminValidationNotes: _avNotes,
        validatedBy: _valBy,
        validatedAt: _valAt,
        ...firestoreBody
      } = { ...record, clockInPhotoUrl: photoInUrl };

      const path = `attendance/${id}`;
      try {
        await setDoc(doc(db, 'attendance', id), {
          ...firestoreBody,
          ...(currentUser.role === 'hrd'
            ? {
                adminValidationStatus: 'Valid',
                adminValidationNotes: cleanReason || `Dibantu ${helperRoleLabel}`,
                validatedBy: sanitizeString(currentUser.name, 100),
                validatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
              }
            : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        saveLocalPhoto(id, 'in', payload.photoDataUrl);
        return { ok: true, record: { ...record, clockInPhotoUrl: photoInUrl } };
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    }

    // Mode 'out' (Absen Pulang)
    const existing = attendance.find((a) => a.uid === target.uid && a.date === dateStr);
    if (!existing || !existing.clockInTime) {
      return {
        ok: false,
        error: `${target.name} belum memiliki catatan Absen Masuk pada tanggal ${dateStr}.`,
      };
    }
    if (existing.clockOutTime) {
      return {
        ok: false,
        error: `${target.name} sudah melakukan Absen Pulang pada tanggal ${dateStr}.`,
      };
    }

    const workMinutes = calculateWorkMinutes(existing.clockInTime, timeStr, existing.shiftCode);
    const status = existing.lateMinutes > 0 ? 'Terlambat' : 'Selesai';
    const outAddressLabel = sanitizeString(
      `Pulang dibantu ${helperRoleLabel} (${currentUser.name})${cleanReason ? `: ${cleanReason}` : ''}`,
      200
    );
    const updatedRecord: AttendanceRecord = {
      ...existing,
      clockOutTime: timeStr,
      clockOutPhotoVerified: true,
      clockOutLat: Number(attendanceLocation.lat.toFixed(6)),
      clockOutLng: Number(attendanceLocation.lng.toFixed(6)),
      clockOutAddress: outAddressLabel,
      workMinutes,
      status,
      clockOutPhotoUrl: existing.clockOutPhotoUrl || '',
    };

    if (!isFirebaseSynced) {
      setAttendance((prev) => prev.map((a) => (a.id === existing.id ? updatedRecord : a)));
      saveLocalPhoto(existing.id, 'out', payload.photoDataUrl);
      return { ok: true, record: updatedRecord };
    }

    let photoOutUrl = '';
    if (isR2StorageConfigured()) {
      try {
        const key = buildR2ObjectKey(
          'attendance',
          target.uid,
          `${dateStr}_assist_out_${Date.now()}.jpg`
        );
        photoOutUrl = await uploadAttendancePhoto(payload.photoDataUrl, key);
      } catch (err) {
        console.warn('Upload foto bantu absen pulang ke R2 gagal, fallback kompresi:', err);
        photoOutUrl = await photoForFirestore(payload.photoDataUrl);
      }
    } else {
      photoOutUrl = await photoForFirestore(payload.photoDataUrl);
    }

    const path = `attendance/${existing.id}`;
    try {
      await updateDoc(doc(db, 'attendance', existing.id), {
        clockOutTime: updatedRecord.clockOutTime,
        clockOutPhotoVerified: true,
        clockOutLat: updatedRecord.clockOutLat,
        clockOutLng: updatedRecord.clockOutLng,
        clockOutAddress: updatedRecord.clockOutAddress,
        clockOutPhotoUrl: photoOutUrl,
        workMinutes,
        status,
        updatedAt: serverTimestamp(),
      });
      saveLocalPhoto(existing.id, 'out', payload.photoDataUrl);
      return { ok: true, record: { ...updatedRecord, clockOutPhotoUrl: photoOutUrl } };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const submitLeave: HrisContextValue['submitLeave'] = async (input) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const days = calculateInclusiveDays(input.startDate, input.endDate);
    if (days <= 0) {
      return { ok: false, error: 'Tanggal selesai harus sama atau setelah tanggal mulai.' };
    }
    const reason = sanitizeString(input.reason, 500);
    if (reason.length < 3) {
      return { ok: false, error: 'Alasan izin / cuti minimal 3 karakter.' };
    }

    // Validasi sisa kuota cuti tahunan: cuti yang sudah 'Disetujui' sudah dipotong langsung dari
    // currentUser.leaveQuota saat reviewLeave, sehingga hanya pengajuan 'Menunggu' yang mengurangi sisa.
    const quota = currentUser.leaveQuota ?? 12;
    const pendingDays = leaves
      .filter((l) => l.uid === currentUser.uid && l.type === input.type && l.status === 'Menunggu')
      .reduce((sum, l) => sum + l.days, 0);
    if (input.type === 'Cuti Tahunan' && pendingDays + days > quota) {
      const sisa = Math.max(0, quota - pendingDays);
      return {
        ok: false,
        error: `Kuota izin/cuti tahunan tidak mencukupi (Tersisa: ${sisa} hari dari kuota ${quota} hari).`,
      };
    }

    const nowWib = getWibComponents(new Date());
    const id = `lv_${Date.now()}`;

    let finalAttachmentUrl = '';
    if (input.attachmentUrl) {
      if (isR2ObjectKey(input.attachmentUrl)) {
        finalAttachmentUrl = input.attachmentUrl;
      } else if (input.attachmentUrl.startsWith('data:image/')) {
        if (isR2StorageConfigured()) {
          try {
            const key = buildR2ObjectKey('leaves', currentUser.uid, `${id}.jpg`);
            finalAttachmentUrl = await uploadDataUrlToR2(input.attachmentUrl, key);
          } catch (err) {
            console.warn('Upload lampiran izin ke Cloudflare R2 gagal, memakai data lokal:', err);
            finalAttachmentUrl = input.attachmentUrl.length <= MEDIA_MAX_DATA_URL_CHARS ? input.attachmentUrl : '';
          }
        } else {
          finalAttachmentUrl = input.attachmentUrl.length <= MEDIA_MAX_DATA_URL_CHARS ? input.attachmentUrl : '';
        }
      }
    }

    const coverage = checkLeaveBackupCoverage({
      uid: currentUser.uid,
      division: currentUser.division,
      startDate: input.startDate,
      endDate: input.endDate,
      schedules,
      employees,
    });
    const requestedBackupUid = sanitizeString(input.backupUid ?? '', 128);
    const requestedBackupName = sanitizeString(input.backupName ?? '', 100);
    const resolvedBackupUid = requestedBackupUid || coverage.primaryBackupUid;
    const resolvedBackupName =
      requestedBackupName ||
      (resolvedBackupUid
        ? employees.find((e) => e.uid === resolvedBackupUid)?.name ?? coverage.primaryBackupName
        : '');
    const canWriteBackupScheduleNow =
      !isFirebaseSynced || currentUser.role === 'hrd' || currentUser.role === 'supervisor';
    const isSickImmediate =
      input.type === 'Izin Sakit' &&
      canWriteBackupScheduleNow &&
      Boolean(resolvedBackupUid || resolvedBackupName);

    if (days > 60) {
      return {
        ok: false,
        error: 'Rentang pengajuan maksimal 60 hari. Pecah pengajuan atau periksa kembali tanggalnya.',
      };
    }
    // Tolak pengajuan yang tanggalnya beririsan dengan pengajuan lain yang belum ditolak.
    const overlap = leaves.some(
      (leave) =>
        leave.uid === currentUser.uid &&
        leave.status !== 'Ditolak' &&
        input.startDate <= leave.endDate &&
        input.endDate >= leave.startDate
    );
    if (overlap) {
      return {
        ok: false,
        error: 'Tanggal pengajuan beririsan dengan izin/cuti lain yang masih berjalan.',
      };
    }

    const item: LeaveRequest = {
      id,
      uid: currentUser.uid,
      nik: currentUser.nik,
      employeeName: sanitizeString(currentUser.name, 100),
      division: currentUser.division,
      supervisorUid: currentUser.supervisorUid ?? '',
      type: input.type,
      startDate: input.startDate,
      endDate: input.endDate,
      days,
      reason,
      status: 'Menunggu',
      createdLabel: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      reviewedBy: '',
      ...(finalAttachmentUrl ? { attachmentUrl: finalAttachmentUrl } : {}),
      ...(resolvedBackupUid ? { backupUid: resolvedBackupUid } : {}),
      ...(resolvedBackupName ? { backupName: resolvedBackupName } : {}),
      ...(isSickImmediate ? { backupActivated: true } : {}),
    };

    const applyImmediateSickReplacement = async () => {
      if (input.type !== 'Izin Sakit') return;
      const daysCount = calculateInclusiveDays(input.startDate, input.endDate);
      const startDt = new Date(`${input.startDate}T00:00:00`);

      if (!isFirebaseSynced) {
        setSchedules((prev) => {
          let updated = [...prev];
          for (let i = 0; i < daysCount; i += 1) {
            const cursor = new Date(startDt.getTime() + i * 86_400_000);
            const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(
              cursor.getDate()
            ).padStart(2, '0')}`;
            const dutyEntry = updated.find((s) => s.uid === currentUser.uid && s.date === iso && !s.isBackup);
            const backupEntry = updated.find((s) => {
              if (s.date !== iso || !s.isBackup || s.uid === currentUser.uid) return false;
              if (resolvedBackupUid && s.uid === resolvedBackupUid) return true;
              const emp = employees.find((e) => e.uid === s.uid);
              return Boolean(emp && emp.division === currentUser.division);
            });
            if (backupEntry) {
              const backupEmp = employees.find((e) => e.uid === backupEntry.uid);
              updated = updated.map((s) => {
                if (s.id === backupEntry.id) {
                  return {
                    ...s,
                    isBackup: false,
                    replacedUid: currentUser.uid,
                    replacedName: currentUser.name,
                    notes: sanitizeString(
                      `[PENGGANTI SAKIT LANGSUNG] Menggantikan ${currentUser.name}`,
                      300
                    ),
                  };
                }
                if (dutyEntry && s.id === dutyEntry.id) {
                  return {
                    ...s,
                    notes: sanitizeString(
                      `[IZIN SAKIT] Tugas langsung dialihkan ke: ${backupEmp?.name ?? resolvedBackupName ?? 'pengganti'}`,
                      300
                    ),
                  };
                }
                return s;
              });
            } else if (resolvedBackupUid) {
              const backupEmp = employees.find((e) => e.uid === resolvedBackupUid);
              if (backupEmp) {
                const repId = `sch_${backupEmp.uid}_${iso.replace(/-/g, '')}`;
                const existingRep = updated.find((s) => s.id === repId);
                const shiftCode = dutyEntry?.shiftCode ?? currentUser.shiftCode;
                const replacementEntry: ScheduleEntry = {
                  id: repId,
                  uid: backupEmp.uid,
                  nik: backupEmp.nik,
                  date: iso,
                  shiftCode,
                  location: dutyEntry?.location ?? 'Kantor Pusat PT Sinar Bunga Mas',
                  notes: sanitizeString(
                    `[PENGGANTI SAKIT LANGSUNG] Menggantikan ${currentUser.name}`,
                    300
                  ),
                  patrolCompleted: false,
                  isBackup: false,
                  replacedUid: currentUser.uid,
                  replacedName: currentUser.name,
                };
                updated = existingRep
                  ? updated.map((s) => (s.id === repId ? replacementEntry : s))
                  : [replacementEntry, ...updated];
              }
            }
          }
          return updated;
        });
        return;
      }

      // Firebase: hanya HRD/Supervisor yang punya izin tulis ke dokumen jadwal karyawan lain.
      if (currentUser.role !== 'hrd' && currentUser.role !== 'supervisor') return;
      try {
        for (let i = 0; i < daysCount; i += 1) {
          const cursor = new Date(startDt.getTime() + i * 86_400_000);
          const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(
            cursor.getDate()
          ).padStart(2, '0')}`;
          const dutyEntry = schedules.find((s) => s.uid === currentUser.uid && s.date === iso && !s.isBackup);
          const backupEntry = schedules.find((s) => {
            if (s.date !== iso || !s.isBackup || s.uid === currentUser.uid) return false;
            if (resolvedBackupUid && s.uid === resolvedBackupUid) return true;
            const emp = employees.find((e) => e.uid === s.uid);
            return Boolean(emp && emp.division === currentUser.division);
          });
          if (backupEntry) {
            await updateDoc(doc(db, 'schedules', backupEntry.id), {
              isBackup: false,
              replacedUid: currentUser.uid,
              replacedName: currentUser.name,
              notes: sanitizeString(
                `[PENGGANTI SAKIT LANGSUNG] Menggantikan ${currentUser.name}`,
                300
              ),
              updatedAt: serverTimestamp(),
            });
          } else if (resolvedBackupUid) {
            const backupEmp = employees.find((e) => e.uid === resolvedBackupUid);
            if (backupEmp) {
              const repId = `sch_${backupEmp.uid}_${iso.replace(/-/g, '')}`;
              const existingRep = schedules.find((s) => s.id === repId);
              const repFields = {
                uid: backupEmp.uid,
                nik: backupEmp.nik,
                date: iso,
                shiftCode: dutyEntry?.shiftCode ?? currentUser.shiftCode ?? 'REGULER',
                location: dutyEntry?.location ?? 'Kantor Pusat PT Sinar Bunga Mas',
                notes: sanitizeString(
                  `[PENGGANTI SAKIT LANGSUNG] Menggantikan ${currentUser.name}`,
                  300
                ),
                patrolCompleted: false,
                supervisorUid: backupEmp.supervisorUid ?? '',
                isBackup: false,
                replacedUid: currentUser.uid,
                replacedName: currentUser.name,
              };
              if (existingRep) {
                await updateDoc(doc(db, 'schedules', repId), {
                  ...repFields,
                  updatedAt: serverTimestamp(),
                });
              } else {
                await setDoc(doc(db, 'schedules', repId), {
                  ...repFields,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            }
          }
          if (dutyEntry) {
            await updateDoc(doc(db, 'schedules', dutyEntry.id), {
              notes: sanitizeString(
                `[IZIN SAKIT] Tugas langsung dialihkan ke: ${resolvedBackupName || 'pengganti'}`,
                300
              ),
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        console.warn('Aktivasi jadwal pengganti langsung gagal disinkronkan:', err);
      }
    };

    if (!isFirebaseSynced) {
      setLeaves((prev) => [item, ...prev]);
      await applyImmediateSickReplacement();
      return { ok: true, backupName: resolvedBackupName, backupActivated: isSickImmediate };
    }

    try {
      const { id: _id, ...body } = item;
      await setDoc(doc(db, 'leaves', id), {
        ...body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await applyImmediateSickReplacement();
      return { ok: true, backupName: resolvedBackupName, backupActivated: isSickImmediate };
    } catch (err) {
      console.error('Firestore Error (submitLeave):', err);
      return { ok: false, error: 'Gagal mengirim pengajuan izin/cuti. Periksa koneksi lalu coba lagi.' };
    }
  };

  const submitOvertime: HrisContextValue['submitOvertime'] = async (input) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const reason = sanitizeString(input.reason, 500);
    if (!input.date || !input.startTime || !input.endTime || reason.length < 3) {
      return { ok: false, error: 'Semua kolom pengajuan lembur wajib diisi (alasan min. 3 karakter).' };
    }
    const { hours, estimatedPay } = calculateOvertimeEstimate(
      input.startTime,
      input.endTime,
      currentUser.baseSalary
    );
    if (hours < 0.5 || hours > 12) {
      return {
        ok: false,
        error: 'Durasi lembur minimal 0,5 jam (30 menit) dan maksimal 12 jam per pengajuan.',
      };
    }
    // Lembur yang dipecah menjadi beberapa pengajuan tetap harus <= 12 jam per tanggal.
    const sameDayHours = overtimes
      .filter((o) => o.uid === currentUser.uid && o.date === input.date && o.status !== 'Ditolak')
      .reduce((sum, o) => sum + (Number(o.hours) || 0), 0);
    if (sameDayHours + hours > 12) {
      return {
        ok: false,
        error: `Total lembur tanggal ${input.date} tidak boleh melebihi 12 jam (sudah diajukan ${sameDayHours} jam).`,
      };
    }
    const nowWib = getWibComponents(new Date());
    const id = `ot_${Date.now()}`;
    const item: OvertimeRequest = {
      id,
      uid: currentUser.uid,
      nik: currentUser.nik,
      employeeName: sanitizeString(currentUser.name, 100),
      division: currentUser.division,
      supervisorUid: currentUser.supervisorUid ?? '',
      date: input.date,
      startTime: sanitizeString(input.startTime, 8),
      endTime: sanitizeString(input.endTime, 8),
      hours,
      estimatedPay,
      reason,
      status: 'Menunggu',
      createdLabel: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      reviewedBy: '',
      ...(currentUser.supervisorUid ? { supervisorStatus: 'Menunggu' as ApprovalStatus } : {}),
    };

    if (!isFirebaseSynced) {
      setOvertimes((prev) => [item, ...prev]);
      return { ok: true };
    }

    try {
      const { id: _id, ...body } = item;
      await setDoc(doc(db, 'overtimes', id), {
        ...body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (submitOvertime):', err);
      return { ok: false, error: 'Gagal mengirim pengajuan lembur. Periksa koneksi lalu coba lagi.' };
    }
  };

  const submitShiftSwap: HrisContextValue['submitShiftSwap'] = async (input) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const reason = sanitizeString(input.reason, 500);
    if (!input.date || reason.length < 3) {
      return { ok: false, error: 'Tanggal dan alasan tukar shift wajib diisi (min. 3 karakter).' };
    }
    // Shift asal = shift efektif pada tanggal tersebut (jadwal/tukar shift sebelumnya), bukan hanya profil.
    const fromShift = effectiveShiftForDate(
      currentUser.uid,
      input.date,
      schedules,
      currentUser.shiftCode
    );
    // Tukar shift harus diizinkan untuk divisi pemohon, tidak bertabrakan dengan jadwal, dst.
    const swapCheck = validateShiftSwap({
      uid: currentUser.uid,
      division: currentUser.division,
      date: input.date,
      fromShift,
      toShift: input.toShift,
      schedules,
      shiftSwaps,
      rules: effectiveDivisionShiftRules,
      allowShiftSwap: isDivisionShiftSwapAllowedFn(currentUser.division),
      onApprovedLeave: Boolean(
        findApprovedLeaveOnDate(leaves, currentUser.uid, input.date)
      ),
    });
    if (!swapCheck.ok) {
      return { ok: false, error: swapCheck.error ?? 'Tukar shift tidak dapat diajukan.' };
    }
    const nowWib = getWibComponents(new Date());
    const id = `sw_${Date.now()}`;

    let targetEmployeeName: string | undefined;
    let targetShiftCode: ShiftCode | undefined = input.targetShiftCode;
    let peerStatus: 'Menunggu' | 'Disetujui' = 'Disetujui';

    if (input.targetUid) {
      const targetEmp = employees.find((e) => e.uid === input.targetUid);
      if (targetEmp) {
        targetEmployeeName = targetEmp.name;
        targetShiftCode =
          targetShiftCode ||
          effectiveShiftForDate(targetEmp.uid, input.date, schedules, targetEmp.shiftCode);
        peerStatus = 'Menunggu';
      }
    }

    const item: ShiftSwapRequest = {
      id,
      uid: currentUser.uid,
      nik: currentUser.nik,
      employeeName: sanitizeString(currentUser.name, 100),
      division: currentUser.division,
      supervisorUid: currentUser.supervisorUid ?? '',
      date: input.date,
      fromShift,
      toShift: input.toShift,
      reason,
      status: 'Menunggu',
      createdLabel: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      reviewedBy: '',
      ...(input.targetUid ? { targetUid: input.targetUid } : {}),
      ...(targetEmployeeName ? { targetEmployeeName } : {}),
      ...(targetShiftCode ? { targetShiftCode } : {}),
      peerStatus,
    };

    if (!isFirebaseSynced) {
      setShiftSwaps((prev) => [item, ...prev]);
      return { ok: true };
    }

    try {
      const { id: _id, ...body } = item;
      await setDoc(doc(db, 'shiftSwaps', id), {
        ...body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (submitShiftSwap):', err);
      return { ok: false, error: 'Gagal mengajukan tukar shift.' };
    }
  };

  const reviewShiftSwapPeer: HrisContextValue['reviewShiftSwapPeer'] = async (id, action) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const target = shiftSwaps.find((s) => s.id === id);
    if (!target) return { ok: false, error: 'Pengajuan tukar shift tidak ditemukan.' };
    if (target.targetUid && target.targetUid !== currentUser.uid) {
      return {
        ok: false,
        error: 'Hanya rekan yang diajak tukar yang dapat memutuskan tahap ini.',
      };
    }
    const nowWib = getWibComponents(new Date());
    const peerReviewedAt = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;

    if (action === 'Ditolak') {
      const updateData = {
        peerStatus: 'Ditolak' as const,
        peerReviewedAt,
        status: 'Ditolak' as const,
        reviewedBy: sanitizeString(`Ditolak oleh rekan (${currentUser.name})`, 100),
      };
      if (!isFirebaseSynced) {
        setShiftSwaps((prev) => prev.map((s) => (s.id === id ? { ...s, ...updateData } : s)));
        return { ok: true };
      }
      try {
        await updateDoc(doc(db, 'shiftSwaps', id), {
          ...updateData,
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (err) {
        console.error('Firestore Error (reviewShiftSwapPeer reject):', err);
        return { ok: false, error: 'Gagal menolak pengajuan tukar shift.' };
      }
    } else {
      const updateData = {
        peerStatus: 'Disetujui' as const,
        peerReviewedAt,
        status: 'Menunggu' as const,
      };
      if (!isFirebaseSynced) {
        setShiftSwaps((prev) => prev.map((s) => (s.id === id ? { ...s, ...updateData } : s)));
        return { ok: true };
      }
      try {
        await updateDoc(doc(db, 'shiftSwaps', id), {
          ...updateData,
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (err) {
        console.error('Firestore Error (reviewShiftSwapPeer approve):', err);
        return { ok: false, error: 'Gagal menyetujui pengajuan tukar shift.' };
      }
    }
  };

  const submitExitClearance: HrisContextValue['submitExitClearance'] = async (input) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const reason = sanitizeString(input.reason, 500);
    if (!input.lastWorkingDate || reason.length < 3) {
      return { ok: false, error: 'Tanggal kerja terakhir dan alasan wajib diisi (min. 3 karakter).' };
    }
    const nowWib = getWibComponents(new Date());
    const id = `ex_${Date.now()}`;
    const assets: ExitClearanceAsset[] = employeeInventory
      .filter((entry) => entry.uid === currentUser.uid && entry.status === 'Dipegang')
      .map((entry) => ({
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
      }));
    const item: ExitClearanceRequest = {
      id,
      uid: currentUser.uid,
      nik: currentUser.nik,
      employeeName: sanitizeString(currentUser.name, 100),
      position: sanitizeString(currentUser.position, 80),
      division: currentUser.division,
      supervisorUid: currentUser.supervisorUid ?? '',
      lastWorkingDate: input.lastWorkingDate,
      reason,
      assets,
      checklist: [
        { department: 'HRD', task: 'Pengembalian ID Card & dokumen kepegawaian', cleared: false },
        { department: 'Operasional', task: 'Serah terima tugas & berita acara area', cleared: false },
        { department: 'IT & Aset', task: 'Pengembalian seragam/perangkat & akses akun', cleared: false },
        { department: 'Keuangan', task: 'Verifikasi kasbon & pelunasan hak akhir', cleared: false },
      ],
      status: 'Menunggu',
      createdLabel: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      reviewedBy: '',
    };

    if (!isFirebaseSynced) {
      setExitClearances((prev) => [item, ...prev]);
      return { ok: true };
    }

    try {
      const { id: _id, ...body } = item;
      await setDoc(doc(db, 'exitClearances', id), {
        ...body,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (submitExitClearance):', err);
      return {
        ok: false,
        error:
          'Gagal mengirim pengajuan exit clearance. Pastikan migrasi sql-produksi-tambahan-05-17.sql sudah dijalankan, lalu coba lagi.',
      };
    }
  };

  const toggleExitChecklistItem: HrisContextValue['toggleExitChecklistItem'] = async (
    requestId,
    department
  ) => {
    const target = exitClearances.find((e) => e.id === requestId);
    if (!target) return;
    // Checklist serah-terima diisi HRD; policy Supabase juga admin-only.
    if (!currentUser || currentUser.role !== 'hrd') return;
    const nextChecklist = target.checklist.map((item) =>
      item.department === department ? { ...item, cleared: !item.cleared } : item
    );

    if (!isFirebaseSynced) {
      setExitClearances((prev) =>
        prev.map((e) => (e.id === requestId ? { ...e, checklist: nextChecklist } : e))
      );
      return;
    }

    const path = `exitClearances/${requestId}`;
    try {
      await updateDoc(doc(db, 'exitClearances', requestId), {
        checklist: nextChecklist,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const addInventoryItem: HrisContextValue['addInventoryItem'] = async (input) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menambah master barang.' };
    }
    const name = sanitizeString(input.name, 120);
    if (name.length < 2) {
      return { ok: false, error: 'Nama barang minimal 2 karakter.' };
    }
    const nowWib = getWibComponents(new Date());
    const item: InventoryItem = {
      id: `invi_${Date.now()}`,
      name,
      category: sanitizeString(input.category ?? 'Lainnya', 40) || 'Lainnya',
      unit: sanitizeString(input.unit ?? 'pcs', 20) || 'pcs',
      requiresReturn: input.requiresReturn !== false,
      active: true,
      notes: sanitizeString(input.notes ?? '', 300),
      createdBy: sanitizeString(currentUser.name, 120),
      createdLabel: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };

    if (!isFirebaseSynced) {
      setInventoryItems((prev) => [item, ...prev]);
      return { ok: true, item };
    }

    try {
      await setDoc(doc(db, 'inventoryItems', item.id), {
        ...item,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ok: true, item };
    } catch (err) {
      console.error('Supabase Error (addInventoryItem):', err);
      return { ok: false, error: 'Gagal menyimpan master barang. Periksa migrasi 17 lalu coba lagi.' };
    }
  };

  const updateInventoryItem: HrisContextValue['updateInventoryItem'] = async (id, patch) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengubah master barang.' };
    }
    const existing = inventoryItems.find((item) => item.id === id);
    if (!existing) return { ok: false, error: 'Barang tidak ditemukan.' };

    const clean: Partial<
      Pick<InventoryItem, 'name' | 'category' | 'unit' | 'requiresReturn' | 'active' | 'notes'>
    > = {};
    if (patch.name !== undefined) {
      const name = sanitizeString(patch.name, 120);
      if (name.length < 2) return { ok: false, error: 'Nama barang minimal 2 karakter.' };
      clean.name = name;
    }
    if (patch.category !== undefined) clean.category = sanitizeString(patch.category, 40) || 'Lainnya';
    if (patch.unit !== undefined) clean.unit = sanitizeString(patch.unit, 20) || 'pcs';
    if (patch.requiresReturn !== undefined) clean.requiresReturn = Boolean(patch.requiresReturn);
    if (patch.active !== undefined) clean.active = Boolean(patch.active);
    if (patch.notes !== undefined) clean.notes = sanitizeString(patch.notes, 300);

    if (!isFirebaseSynced) {
      setInventoryItems((prev) => prev.map((item) => (item.id === id ? { ...item, ...clean } : item)));
      return { ok: true };
    }

    try {
      await updateDoc(doc(db, 'inventoryItems', id), {
        ...clean,
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Supabase Error (updateInventoryItem):', err);
      return { ok: false, error: 'Gagal memperbarui master barang.' };
    }
  };

  const deleteInventoryItem: HrisContextValue['deleteInventoryItem'] = async (id) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menghapus master barang.' };
    }
    if (!isFirebaseSynced) {
      setInventoryItems((prev) => prev.filter((item) => item.id !== id));
      return { ok: true };
    }
    try {
      await deleteDoc(doc(db, 'inventoryItems', id));
      return { ok: true };
    } catch (err) {
      console.error('Supabase Error (deleteInventoryItem):', err);
      return { ok: false, error: 'Gagal menghapus master barang.' };
    }
  };

  const assignEmployeeInventory: HrisContextValue['assignEmployeeInventory'] = async (input) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mencatat serah terima barang.' };
    }
    const employee = employees.find((emp) => emp.uid === input.uid);
    if (!employee) return { ok: false, error: 'Karyawan tidak ditemukan.' };
    const master = inventoryItems.find((item) => item.id === input.itemId);
    if (!master) return { ok: false, error: 'Jenis barang tidak ditemukan pada master.' };
    const quantity = Math.trunc(input.quantity ?? 1);
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 999) {
      return { ok: false, error: 'Jumlah barang harus 1–999.' };
    }
    const condition: InventoryCondition =
      input.condition === 'Rusak Ringan' || input.condition === 'Rusak Berat'
        ? input.condition
        : 'Baik';
    const nowWib = getWibComponents(new Date());
    const issuedDate = /^\d{4}-\d{2}-\d{2}$/.test(input.issuedDate ?? '')
      ? String(input.issuedDate)
      : nowWib.isoDate;
    const entry: EmployeeInventory = {
      id: `empi_${input.uid}_${Date.now()}`,
      uid: employee.uid,
      nik: employee.nik,
      employeeName: employee.name,
      itemId: master.id,
      itemName: master.name,
      category: master.category,
      unit: master.unit,
      requiresReturn: master.requiresReturn,
      quantity,
      issuedDate,
      condition,
      status: 'Dipegang',
      returnedAt: '',
      notes: sanitizeString(input.notes ?? '', 300),
      recordedBy: sanitizeString(currentUser.name, 120),
      createdLabel: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };

    if (!isFirebaseSynced) {
      setEmployeeInventory((prev) => [entry, ...prev]);
      return { ok: true, entry };
    }

    try {
      await setDoc(doc(db, 'employeeInventory', entry.id), {
        ...entry,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ok: true, entry };
    } catch (err) {
      console.error('Supabase Error (assignEmployeeInventory):', err);
      return { ok: false, error: 'Gagal menyimpan serah terima barang.' };
    }
  };

  const updateEmployeeInventory: HrisContextValue['updateEmployeeInventory'] = async (id, patch) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengubah inventaris karyawan.' };
    }
    const existing = employeeInventory.find((entry) => entry.id === id);
    if (!existing) return { ok: false, error: 'Catatan inventaris tidak ditemukan.' };
    if (
      patch.status !== undefined &&
      patch.status !== 'Dipegang' &&
      patch.status !== 'Dikembalikan' &&
      patch.status !== 'Hilang' &&
      patch.status !== 'Rusak'
    ) {
      return { ok: false, error: 'Status barang tidak valid.' };
    }
    if (
      patch.condition !== undefined &&
      patch.condition !== 'Baik' &&
      patch.condition !== 'Rusak Ringan' &&
      patch.condition !== 'Rusak Berat'
    ) {
      return { ok: false, error: 'Kondisi barang tidak valid.' };
    }
    const quantity =
      patch.quantity === undefined ? existing.quantity : Math.trunc(Number(patch.quantity));
    if (!Number.isFinite(quantity) || quantity < 1 || quantity > 999) {
      return { ok: false, error: 'Jumlah barang harus 1–999.' };
    }
    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const nextStatus = patch.status ?? existing.status;
    const returnedAt =
      patch.status === undefined
        ? existing.returnedAt
        : nextStatus === 'Dipegang'
          ? ''
          : existing.returnedAt || stamp;
    const nextPatch = {
      ...(patch.quantity === undefined ? {} : { quantity }),
      ...(patch.condition === undefined ? {} : { condition: patch.condition }),
      ...(patch.status === undefined ? {} : { status: nextStatus }),
      ...(patch.notes === undefined ? {} : { notes: sanitizeString(patch.notes, 300) }),
      returnedAt,
    };

    if (!isFirebaseSynced) {
      setEmployeeInventory((prev) =>
        prev.map((entry) => (entry.id === id ? { ...entry, ...nextPatch } : entry))
      );
      return { ok: true };
    }

    try {
      await updateDoc(doc(db, 'employeeInventory', id), {
        ...nextPatch,
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Supabase Error (updateEmployeeInventory):', err);
      return { ok: false, error: 'Gagal memperbarui inventaris karyawan.' };
    }
  };

  const deleteEmployeeInventory: HrisContextValue['deleteEmployeeInventory'] = async (id) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menghapus inventaris karyawan.' };
    }
    if (!isFirebaseSynced) {
      setEmployeeInventory((prev) => prev.filter((entry) => entry.id !== id));
      return { ok: true };
    }
    try {
      await deleteDoc(doc(db, 'employeeInventory', id));
      return { ok: true };
    } catch (err) {
      console.error('Supabase Error (deleteEmployeeInventory):', err);
      return { ok: false, error: 'Gagal menghapus inventaris karyawan.' };
    }
  };

  const setExitAssetStatus: HrisContextValue['setExitAssetStatus'] = async (
    requestId,
    inventoryId,
    status
  ) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat memeriksa barang Exit Clearance.' };
    }
    const target = exitClearances.find((entry) => entry.id === requestId);
    if (!target) return { ok: false, error: 'Pengajuan Exit Clearance tidak ditemukan.' };
    if (target.status !== 'Menunggu') {
      return { ok: false, error: 'Exit Clearance ini sudah diputuskan dan tidak bisa diubah.' };
    }
    if (status !== 'Dipegang' && status !== 'Dikembalikan' && status !== 'Hilang' && status !== 'Rusak') {
      return { ok: false, error: 'Status barang tidak valid.' };
    }

    const entry = employeeInventory.find((item) => item.id === inventoryId);
    const currentAssets = Array.isArray(target.assets) ? target.assets : [];
    const existingAsset = currentAssets.find((asset) => asset.inventoryId === inventoryId);
    if (!existingAsset && !entry) {
      return { ok: false, error: 'Barang tidak ditemukan pada inventaris karyawan.' };
    }
    const nowWib = getWibComponents(new Date());
    const stamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const asset: ExitClearanceAsset = existingAsset
      ? {
          ...existingAsset,
          status,
          checkedAt: status === 'Dipegang' ? '' : stamp,
          checkedBy: status === 'Dipegang' ? '' : currentUser.name,
        }
      : {
          inventoryId: inventoryId,
          itemName: entry?.itemName ?? '',
          category: entry?.category ?? 'Lainnya',
          unit: entry?.unit ?? 'pcs',
          quantity: entry?.quantity ?? 1,
          requiresReturn: entry?.requiresReturn !== false,
          status,
          checkedAt: status === 'Dipegang' ? '' : stamp,
          checkedBy: status === 'Dipegang' ? '' : currentUser.name,
          note: entry?.notes ?? '',
        };
    const nextAssets = existingAsset
      ? currentAssets.map((item) => (item.inventoryId === inventoryId ? asset : item))
      : [...currentAssets, asset];

    if (!isFirebaseSynced) {
      setExitClearances((prev) =>
        prev.map((item) => (item.id === requestId ? { ...item, assets: nextAssets } : item))
      );
      if (entry) {
        setEmployeeInventory((prev) =>
          prev.map((item) =>
            item.id === entry.id
              ? {
                  ...item,
                  status,
                  returnedAt: status === 'Dipegang' ? '' : item.returnedAt || stamp,
                }
              : item
          )
        );
      }
      return { ok: true };
    }

    try {
      if (entry) {
        await updateDoc(doc(db, 'employeeInventory', entry.id), {
          status,
          returnedAt: status === 'Dipegang' ? '' : entry.returnedAt || stamp,
          updatedAt: serverTimestamp(),
        });
      }
      await updateDoc(doc(db, 'exitClearances', requestId), {
        assets: nextAssets,
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Supabase Error (setExitAssetStatus):', err);
      return { ok: false, error: 'Gagal menyimpan status barang Exit Clearance.' };
    }
  };

  const togglePatrolComplete = async (scheduleId: string) => {
    const target = schedules.find((s) => s.id === scheduleId);
    if (!target) return;
    if (target.date > wibNow.isoDate) return;

    if (!isFirebaseSynced) {
      setSchedules((prev) =>
        prev.map((s) => (s.id === scheduleId ? { ...s, patrolCompleted: !s.patrolCompleted } : s))
      );
      return;
    }

    const path = `schedules/${scheduleId}`;
    try {
      await updateDoc(doc(db, 'schedules', scheduleId), {
        patrolCompleted: !target.patrolCompleted,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const reviewLeaveInternal = async (
    id: string,
    status: ApprovalStatus,
    backupOverride?: { uid?: string; name?: string }
  ): Promise<void> => {
    const target = leaves.find((l) => l.id === id);
    if (!target) throw new Error('Pengajuan izin/cuti tidak ditemukan.');
    if (!canReview(target.uid, target.supervisorUid)) {
      throw new Error('Anda tidak berhak memutuskan pengajuan izin/cuti ini.');
    }
    const nowWib = getWibComponents(new Date());
    const nowStamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const isSup = currentUser?.role === 'supervisor';
    const isHrd = currentUser?.role === 'hrd';

    // Izin/Cuti: cukup disetujui HRD atau Supervisor langsung berstatus Disetujui / Ditolak.
    const overallStatus: ApprovalStatus = status;
    const reviewer = sanitizeString(
      `${currentUser?.name ?? 'Reviewer'} (${isHrd ? 'HRD Admin' : 'Supervisor'})`,
      100
    );

    const coverage = checkLeaveBackupCoverage({
      uid: target.uid,
      division: target.division,
      startDate: target.startDate,
      endDate: target.endDate,
      schedules,
      employees,
    });
    const resolvedBackupUid =
      sanitizeString(backupOverride?.uid ?? '', 128) ||
      target.backupUid ||
      coverage.primaryBackupUid;
    const resolvedBackupName =
      sanitizeString(backupOverride?.name ?? '', 100) ||
      (resolvedBackupUid
        ? employees.find((e) => e.uid === resolvedBackupUid)?.name ??
          target.backupName ??
          coverage.primaryBackupName
        : target.backupName ?? '');
    const backupActivated =
      overallStatus === 'Disetujui'
        ? Boolean(resolvedBackupUid || resolvedBackupName || target.backupActivated)
        : Boolean(target.backupActivated);

    const stagePatch: Partial<LeaveRequest> = isSup
      ? {
          supervisorStatus: status,
          supervisorReviewedBy: sanitizeString(currentUser?.name ?? 'Supervisor', 100),
          supervisorReviewedAt: nowStamp,
        }
      : {
          hrdStatus: status,
          hrdReviewedBy: sanitizeString(currentUser?.name ?? 'HRD', 100),
          hrdReviewedAt: nowStamp,
        };

    const updatedItem: Partial<LeaveRequest> = {
      status: overallStatus,
      reviewedBy: reviewer,
      ...stagePatch,
      ...(resolvedBackupUid ? { backupUid: resolvedBackupUid } : {}),
      ...(resolvedBackupName ? { backupName: resolvedBackupName } : {}),
      ...(backupActivated ? { backupActivated: true } : {}),
    };

    if (!isFirebaseSynced) {
      setLeaves((prev) => prev.map((l) => (l.id === id ? { ...l, ...updatedItem } : l)));
      if (target.status !== 'Disetujui' && overallStatus === 'Disetujui') {
        if (target.type === 'Cuti Tahunan') {
          setEmployees((prev) =>
            prev.map((e) =>
              e.uid === target.uid ? { ...e, leaveQuota: Math.max(0, e.leaveQuota - target.days) } : e
            )
          );
        }

        const daysCount = calculateInclusiveDays(target.startDate, target.endDate);
        const startDt = new Date(`${target.startDate}T00:00:00`);
        setSchedules((prev) => {
          let updated = [...prev];
          for (let i = 0; i < daysCount; i += 1) {
            const cursor = new Date(startDt.getTime() + i * 86_400_000);
            const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(
              cursor.getDate()
            ).padStart(2, '0')}`;
            const dutyEntry = updated.find((s) => s.uid === target.uid && s.date === iso && !s.isBackup);
            const backupEntry = updated.find((s) => {
              if (s.date !== iso || !s.isBackup || s.uid === target.uid) return false;
              if (resolvedBackupUid && s.uid === resolvedBackupUid) return true;
              const emp = employees.find((e) => e.uid === s.uid);
              return Boolean(emp && emp.division === target.division);
            });
            if (backupEntry) {
              const backupEmp = employees.find((e) => e.uid === backupEntry.uid);
              updated = updated.map((s) => {
                if (s.id === backupEntry.id) {
                  return {
                    ...s,
                    isBackup: false,
                    replacedUid: target.uid,
                    replacedName: target.employeeName,
                    notes: sanitizeString(
                      `[PENGGANTI CUTI] Menggantikan ${target.employeeName} (${target.type})`,
                      300
                    ),
                  };
                }
                if (dutyEntry && s.id === dutyEntry.id) {
                  return {
                    ...s,
                    notes: sanitizeString(
                      `[CUTI DISETUJUI] Tugas dialihkan ke backup: ${backupEmp?.name ?? resolvedBackupName ?? 'petugas cadangan'}`,
                      300
                    ),
                  };
                }
                return s;
              });
            } else if (resolvedBackupUid) {
              const backupEmp = employees.find((e) => e.uid === resolvedBackupUid);
              if (backupEmp) {
                const repId = `sch_${backupEmp.uid}_${iso.replace(/-/g, '')}`;
                const existingRep = updated.find((s) => s.id === repId);
                const targetEmp = employees.find((e) => e.uid === target.uid);
                const shiftCode = dutyEntry?.shiftCode ?? targetEmp?.shiftCode ?? 'REGULER';
                const replacementEntry: ScheduleEntry = {
                  id: repId,
                  uid: backupEmp.uid,
                  nik: backupEmp.nik,
                  date: iso,
                  shiftCode,
                  location: dutyEntry?.location ?? 'Kantor Pusat PT Sinar Bunga Mas',
                  notes: sanitizeString(
                    `[PENGGANTI CUTI] Menggantikan ${target.employeeName} (${target.type})`,
                    300
                  ),
                  patrolCompleted: false,
                  isBackup: false,
                  replacedUid: target.uid,
                  replacedName: target.employeeName,
                };
                updated = existingRep
                  ? updated.map((s) => (s.id === repId ? replacementEntry : s))
                  : [replacementEntry, ...updated];
              }
            }
          }
          return updated;
        });
      }
      return;
    }

    const path = `leaves/${id}`;
    try {
      await updateDoc(doc(db, 'leaves', id), {
        ...updatedItem,
        updatedAt: serverTimestamp(),
      });
      if (target.status !== 'Disetujui' && overallStatus === 'Disetujui') {
        if (target.type === 'Cuti Tahunan') {
          const emp = employees.find((e) => e.uid === target.uid);
          if (emp) {
            await updateDoc(doc(db, 'employees', emp.uid), {
              leaveQuota: Math.max(0, emp.leaveQuota - target.days),
              updatedAt: serverTimestamp(),
            });
          }
        }

        try {
          const daysCount = calculateInclusiveDays(target.startDate, target.endDate);
          const startDt = new Date(`${target.startDate}T00:00:00`);
          for (let i = 0; i < daysCount; i += 1) {
            const cursor = new Date(startDt.getTime() + i * 86_400_000);
            const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(
              cursor.getDate()
            ).padStart(2, '0')}`;

            const dutyEntry = schedules.find((s) => s.uid === target.uid && s.date === iso && !s.isBackup);
            const backupEntry = schedules.find((s) => {
              if (s.date !== iso || !s.isBackup || s.uid === target.uid) return false;
              if (resolvedBackupUid && s.uid === resolvedBackupUid) return true;
              const emp = employees.find((e) => e.uid === s.uid);
              return Boolean(emp && emp.division === target.division);
            });

            if (backupEntry) {
              const backupEmp = employees.find((e) => e.uid === backupEntry.uid);
              await updateDoc(doc(db, 'schedules', backupEntry.id), {
                isBackup: false,
                replacedUid: target.uid,
                replacedName: target.employeeName,
                notes: sanitizeString(
                  `[PENGGANTI CUTI] Menggantikan ${target.employeeName} (${target.type})`,
                  300
                ),
                updatedAt: serverTimestamp(),
              });
              if (dutyEntry) {
                await updateDoc(doc(db, 'schedules', dutyEntry.id), {
                  notes: sanitizeString(
                    `[CUTI DISETUJUI] Tugas dialihkan ke backup: ${backupEmp?.name ?? resolvedBackupName ?? 'petugas cadangan'}`,
                    300
                  ),
                  updatedAt: serverTimestamp(),
                });
              }
            } else if (resolvedBackupUid) {
              const backupEmp = employees.find((e) => e.uid === resolvedBackupUid);
              if (backupEmp) {
                const repId = `sch_${backupEmp.uid}_${iso.replace(/-/g, '')}`;
                const targetEmp = employees.find((e) => e.uid === target.uid);
                const shiftCode = dutyEntry?.shiftCode ?? targetEmp?.shiftCode ?? 'REGULER';
                const existingRep = schedules.find((s) => s.id === repId);
                const repFields = {
                  uid: backupEmp.uid,
                  nik: backupEmp.nik,
                  date: iso,
                  shiftCode,
                  location: dutyEntry?.location ?? 'Kantor Pusat PT Sinar Bunga Mas',
                  notes: sanitizeString(
                    `[PENGGANTI CUTI] Menggantikan ${target.employeeName} (${target.type})`,
                    300
                  ),
                  patrolCompleted: false,
                  supervisorUid: backupEmp.supervisorUid ?? '',
                  isBackup: false,
                  replacedUid: target.uid,
                  replacedName: target.employeeName,
                };
                if (existingRep) {
                  await updateDoc(doc(db, 'schedules', repId), {
                    ...repFields,
                    updatedAt: serverTimestamp(),
                  });
                } else {
                  await setDoc(doc(db, 'schedules', repId), {
                    ...repFields,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  });
                }
              }
            }
          }
        } catch (err) {
          console.warn('Aktivasi jadwal backup saat persetujuan izin gagal disinkronkan:', err);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const reviewLeave: HrisContextValue['reviewLeave'] = async (id, status, backupOverride) => {
    try {
      await reviewLeaveInternal(id, status, backupOverride);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menyimpan keputusan izin/cuti.',
      };
    }
  };

  const reviewOvertime: HrisContextValue['reviewOvertime'] = async (id, status) => {
    const target = overtimes.find((o) => o.id === id);
    if (!target) return { ok: false, error: 'Pengajuan lembur tidak ditemukan.' };
    if (!canReview(target.uid, target.supervisorUid)) {
      return { ok: false, error: 'Anda tidak berhak memutuskan pengajuan lembur ini.' };
    }
    const nowWib = getWibComponents(new Date());
    const nowStamp = `${nowWib.isoDate} ${nowWib.timeShort} WIB`;
    const isSup = currentUser?.role === 'supervisor';
    const isHrd = currentUser?.role === 'hrd';

    if (isHrd && target.supervisorUid && target.supervisorStatus !== 'Disetujui' && status === 'Disetujui') {
      return {
        ok: false,
        error: 'Lembur harus mendapatkan persetujuan Atasan/Supervisor terlebih dahulu sebelum disetujui HRD.',
      };
    }

    let overallStatus: ApprovalStatus = target.status;
    let reviewer = '';
    let patch: Partial<OvertimeRequest> = {};

    if (isSup) {
      const supName = sanitizeString(currentUser?.name ?? 'Supervisor', 100);
      overallStatus = status === 'Ditolak' ? 'Ditolak' : 'Menunggu';
      reviewer = sanitizeString(
        status === 'Ditolak' ? `${supName} (Supervisor)` : `Disetujui Atasan: ${supName}`,
        100
      );
      patch = {
        status: overallStatus,
        reviewedBy: reviewer,
        supervisorStatus: status,
        supervisorReviewedBy: supName,
        supervisorReviewedAt: nowStamp,
      };
    } else if (isHrd) {
      const hrdName = sanitizeString(currentUser?.name ?? 'HRD', 100);
      overallStatus = status;
      reviewer = sanitizeString(`${hrdName} (HRD Admin)`, 100);
      patch = {
        status: overallStatus,
        reviewedBy: reviewer,
        hrdStatus: status,
        hrdReviewedBy: hrdName,
        hrdReviewedAt: nowStamp,
      };
    }

    if (!isFirebaseSynced) {
      setOvertimes((prev) =>
        prev.map((o) => (o.id === id ? { ...o, ...patch } : o))
      );
      return { ok: true };
    }

    try {
      await updateDoc(doc(db, 'overtimes', id), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (reviewOvertime):', err);
      return { ok: false, error: 'Gagal menyimpan keputusan pengajuan lembur.' };
    }
  };

  const reviewShiftSwap = async (
    id: string,
    status: ApprovalStatus
  ): Promise<{ ok: boolean; error?: string }> => {
    const target = shiftSwaps.find((s) => s.id === id);
    if (!target) return { ok: false, error: 'Pengajuan tukar shift tidak ditemukan.' };
    if (!canReview(target.uid, target.supervisorUid)) {
      return { ok: false, error: 'Anda tidak berhak memutuskan pengajuan ini.' };
    }
    const reviewer = sanitizeString(currentUser?.name ?? 'HRD', 100);

    if (status === 'Disetujui' && target.targetUid && target.peerStatus === 'Menunggu') {
      return {
        ok: false,
        error: `Pengajuan ini belum disetujui oleh rekan (${target.targetEmployeeName ?? 'rekan kerja'}). Rekan harus menyetujui terlebih dahulu.`,
      };
    }

    // Tukar shift hanya berlaku pada tanggal pengajuan: shift profil karyawan tidak diubah.
    const scheduleId = `sch_${target.uid}_${target.date.replace(/-/g, '')}`;
    const employee = employees.find((e) => e.uid === target.uid);

    if (status === 'Disetujui') {
      if (!employee) {
        return { ok: false, error: 'Karyawan pengaju sudah tidak terdaftar.' };
      }
      const conflict = findScheduleConflict({
        uid: target.uid,
        date: target.date,
        shiftCode: target.toShift,
        schedules,
        ignoreId: scheduleId,
      });
      if (conflict) {
        return {
          ok: false,
          error: `Tukar shift bentrok dengan jadwal ${conflict.shiftCode} pada ${conflict.date}.`,
        };
      }
      if (target.targetUid) {
        const partnerScheduleId = `sch_${target.targetUid}_${target.date.replace(/-/g, '')}`;
        const partnerConflict = findScheduleConflict({
          uid: target.targetUid,
          date: target.date,
          shiftCode: target.fromShift,
          schedules,
          ignoreId: partnerScheduleId,
        });
        if (partnerConflict) {
          return {
            ok: false,
            error: `Tukar shift bentrok dengan jadwal rekan (${target.targetEmployeeName ?? 'rekan'}) pada ${partnerConflict.date}.`,
          };
        }
      }
    }

    const applyApprovedSwap = async () => {
      if (status !== 'Disetujui' || !employee) return;
      const existingEntry = schedules.find((s) => s.id === scheduleId);
      const entry: ScheduleEntry = {
        id: scheduleId,
        uid: target.uid,
        nik: target.nik,
        date: target.date,
        shiftCode: target.toShift,
        location: existingEntry?.location ?? 'Kantor PT Sinar Bunga Mas',
        notes: `Tukar shift ${target.fromShift} → ${target.toShift} (disetujui ${reviewer})`,
        patrolCompleted: false,
      };

      let partnerEntry: ScheduleEntry | null = null;
      if (target.targetUid) {
        const targetEmp = employees.find((e) => e.uid === target.targetUid);
        if (targetEmp) {
          const targetSchId = `sch_${target.targetUid}_${target.date.replace(/-/g, '')}`;
          const existingTargetEntry = schedules.find((s) => s.id === targetSchId);
          partnerEntry = {
            id: targetSchId,
            uid: target.targetUid,
            nik: targetEmp.nik,
            date: target.date,
            shiftCode: target.fromShift,
            location: existingTargetEntry?.location ?? 'Kantor PT Sinar Bunga Mas',
            notes: `Tukar shift ${target.toShift} → ${target.fromShift} dengan ${target.employeeName} (disetujui ${reviewer})`,
            patrolCompleted: false,
          };
        }
      }

      if (!isFirebaseSynced) {
        const replaceIds = new Set([scheduleId, ...(partnerEntry ? [partnerEntry.id] : [])]);
        const next = [entry, ...(partnerEntry ? [partnerEntry] : [])];
        setSchedules((prev) => [...next, ...prev.filter((s) => !replaceIds.has(s.id))]);
        return;
      }
      const writeSwappedEntry = async (item: ScheduleEntry) => {
        const empOwner = employees.find((e) => e.uid === item.uid);
        const fields = {
          uid: item.uid,
          nik: item.nik,
          date: item.date,
          shiftCode: item.shiftCode,
          location: item.location,
          notes: item.notes,
          patrolCompleted: item.patrolCompleted,
          supervisorUid: empOwner?.supervisorUid ?? '',
        };
        if (schedules.some((sch) => sch.id === item.id)) {
          await updateDoc(doc(db, 'schedules', item.id), {
            ...fields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, 'schedules', item.id), {
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      };
      await writeSwappedEntry(entry);
      if (partnerEntry) await writeSwappedEntry(partnerEntry);
    };

    if (!isFirebaseSynced) {
      setShiftSwaps((prev) =>
        prev.map((s) => (s.id === id ? { ...s, status, reviewedBy: reviewer } : s))
      );
      await applyApprovedSwap();
      return { ok: true };
    }

    const path = `shiftSwaps/${id}`;
    try {
      await updateDoc(doc(db, 'shiftSwaps', id), {
        status,
        reviewedBy: reviewer,
        updatedAt: serverTimestamp(),
      });
      await applyApprovedSwap();
      return { ok: true };
    } catch (err) {
      console.error('Firestore Error (reviewShiftSwap):', err);
      return { ok: false, error: 'Gagal menyimpan keputusan tukar shift.' };
    }
  };

  const reviewExitClearanceInternal = async (id: string, status: ApprovalStatus): Promise<void> => {
    const target = exitClearances.find((e) => e.id === id);
    if (!target) throw new Error('Pengajuan exit clearance tidak ditemukan.');
    if (!canReview(target.uid, target.supervisorUid)) {
      throw new Error('Anda tidak berhak memutuskan exit clearance ini.');
    }
    const reviewer = sanitizeString(currentUser?.name ?? 'HRD', 100);
    if (status === 'Disetujui') {
      const pendingReturns = new Map<string, string>();
      for (const asset of Array.isArray(target.assets) ? target.assets : []) {
        if (asset.requiresReturn && asset.status === 'Dipegang') {
          pendingReturns.set(asset.inventoryId, asset.itemName);
        }
      }
      for (const entry of employeeInventory) {
        if (entry.uid === target.uid && entry.requiresReturn && entry.status === 'Dipegang') {
          pendingReturns.set(entry.id, entry.itemName);
        }
      }
      if (pendingReturns.size > 0) {
        const examples = [...pendingReturns.values()].slice(0, 3).join(', ');
        throw new Error(
          `Masih ada ${pendingReturns.size} barang wajib dikembalikan${examples ? `: ${examples}` : ''}. Selesaikan inventaris terlebih dahulu.`
        );
      }
    }
    const nextChecklist =
      status === 'Disetujui'
        ? target.checklist.map((item) => ({ ...item, cleared: true }))
        : target.checklist;

    if (!isFirebaseSynced) {
      setExitClearances((prev) =>
        prev.map((e) =>
          e.id === id ? { ...e, status, reviewedBy: reviewer, checklist: nextChecklist } : e
        )
      );
      return;
    }

    const path = `exitClearances/${id}`;
    try {
      await updateDoc(doc(db, 'exitClearances', id), {
        status,
        reviewedBy: reviewer,
        checklist: nextChecklist,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  };

  const reviewExitClearance: HrisContextValue['reviewExitClearance'] = async (id, status) => {
    try {
      await reviewExitClearanceInternal(id, status);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal menyimpan keputusan exit clearance.',
      };
    }
  };

  // Validasi Absensi oleh HRD/Admin atau Supervisor tim (Foto & GPS)
  const validateAttendance: HrisContextValue['validateAttendance'] = async (recordId, status, notes) => {
    if (!currentUser) return;
    const targetRec = attendance.find((a) => a.id === recordId);
    const targetEmp = targetRec ? employees.find((e) => e.uid === targetRec.uid) : undefined;
    const isHrdActor = currentUser.role === 'hrd';
    const isSupervisorActor =
      currentUser.role === 'supervisor' &&
      Boolean(targetRec) &&
      targetRec?.uid !== currentUser.uid &&
      (targetRec?.supervisorUid === currentUser.uid || targetEmp?.supervisorUid === currentUser.uid);
    if (!isHrdActor && !isSupervisorActor) return;

    const nowWib = getWibComponents(new Date());
    const prevRecord = targetRec;
    // Foto selfie dihapus permanen setelah absensi dinyatakan Valid.
    // Status Ditolak menyimpan foto agar bisa ditinjau ulang.
    const mediaToPurge =
      status === 'Valid' && targetRec
        ? [targetRec.clockInPhotoUrl, targetRec.clockOutPhotoUrl].filter(
            (value): value is string => typeof value === 'string' && value.length > 0
          )
        : [];
    const photoClearPatch =
      mediaToPurge.length > 0
        ? { clockInPhotoUrl: '', clockOutPhotoUrl: '' }
        : {};
    const validationPatch = {
      adminValidationStatus: status,
      adminValidationNotes: notes ?? '',
      validatedBy: currentUser.name,
      validatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      ...photoClearPatch,
    };
    const applyLocalValidation = () => {
      setAttendance((prev) =>
        prev.map((a) => (a.id === recordId ? { ...a, ...validationPatch } : a))
      );
    };
    const purgeAttendanceMedia = async () => {
      for (const value of mediaToPurge) {
        await purgeMediaFile(value);
      }
      clearLocalPhotosForRecord(recordId);
    };

    if (!isFirebaseSynced) {
      // Mode lokal: hapus foto dulu; kalau gagal, record tetap Menunggu.
      if (mediaToPurge.length > 0) {
        try {
          await purgeAttendanceMedia();
        } catch (err) {
          console.error('Purge media absensi gagal:', err);
          throw new Error(
            err instanceof Error
              ? `Foto absensi gagal dihapus dari Cloudflare R2: ${err.message}`
              : 'Foto absensi gagal dihapus dari Cloudflare R2. Validasi dibatalkan; coba lagi.'
          );
        }
      }
      applyLocalValidation();
      return;
    }

    // Server: tulis keputusan + kosongkan rujukan foto lebih dulu. DB tidak
    // pernah menyimpan URL ke berkas yang dihapus, dan foto tetap ada bila
    // penulisan DB gagal.
    try {
      await updateDoc(doc(db, 'attendance', recordId), {
        adminValidationStatus: status,
        adminValidationNotes: sanitizeString(notes ?? '', 300),
        validatedBy: sanitizeString(currentUser.name, 100),
        validatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
        ...photoClearPatch,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (prevRecord) {
        setAttendance((prev) => prev.map((a) => (a.id === recordId ? prevRecord : a)));
      }
      handleFirestoreError(err, OperationType.UPDATE, `attendance/${recordId}`);
      return;
    }
    applyLocalValidation();

    if (mediaToPurge.length > 0) {
      try {
        await purgeAttendanceMedia();
      } catch (err) {
        console.error('Purge media absensi gagal setelah validasi:', err);
        // Keputusan tetap tersimpan dan DB sudah bebas rujukan foto. Sisa berkas
        // di R2 tanpa rujukan dibersihkan lewat endpoint /attendance-purge.
        throw new Error(
          err instanceof Error
            ? `Absensi sudah divalidasi, tetapi foto gagal dihapus dari Cloudflare R2: ${err.message}. Jalankan pembersihan media agar tidak ada foto yatim.`
            : 'Absensi sudah divalidasi, tetapi foto gagal dihapus dari Cloudflare R2. Jalankan pembersihan media agar tidak ada foto yatim.'
        );
      }
    }
  };

  // Pengaturan Kuota Izin / Cuti oleh HRD
  const updateLeaveQuota: HrisContextValue['updateLeaveQuota'] = async (uid, newQuota) => {
    if (!currentUser || currentUser.role !== 'hrd') return;
    // Batas kuota sama dengan editor kontrak (0-60 hari) supaya sisa cuti tidak mustahil.
    const cleanQuota = Math.min(60, Math.max(0, Math.floor(Number(newQuota) || 0)));
    const previousQuota = employees.find((e) => e.uid === uid)?.leaveQuota ?? 0;
    setEmployees((prev) =>
      prev.map((e) => (e.uid === uid ? { ...e, leaveQuota: cleanQuota } : e))
    );
    if (isFirebaseSynced) {
      try {
        await updateDoc(doc(db, 'employees', uid), {
          leaveQuota: cleanQuota,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        // Kembalikan nilai lama supaya UI tidak menampilkan kuota yang tidak tersimpan.
        setEmployees((prev) =>
          prev.map((e) => (e.uid === uid ? { ...e, leaveQuota: previousQuota } : e))
        );
        throw err instanceof Error ? err : new Error('Gagal menyimpan kuota izin/cuti.');
      }
    }
  };

  // Menonaktifkan / Mengaktifkan Karyawan oleh HRD
  const toggleEmployeeActive: HrisContextValue['toggleEmployeeActive'] = async (uid, active) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengubah status akun karyawan.' };
    }
    if (uid === firebaseUser?.uid) {
      return { ok: false, error: 'Akun Anda sendiri tidak bisa dinonaktifkan.' };
    }
    const emp = employees.find((e) => e.uid === uid);
    if (!emp) {
      return { ok: false, error: 'Karyawan tidak ditemukan pada direktori.' };
    }

    if (!isFirebaseSynced) {
      setEmployees((prev) => prev.map((e) => (e.uid === uid ? { ...e, active } : e)));
      return { ok: true, authLocked: false };
    }

    try {
      await updateDoc(doc(db, 'employees', uid), { active, updatedAt: serverTimestamp() });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `employees/${uid}`);
    }
    setEmployees((prev) => prev.map((e) => (e.uid === uid ? { ...e, active } : e)));

    // Kunci akun login (Firebase Auth). `false` = Cloud Function belum di-deploy: blokir
    // Firestore + gerbang sesi di aplikasi tetap berlaku, tapi akun masih bisa `signIn`.
    const authLocked = await setEmployeeActiveAccount(uid, active);
    return { ok: true, authLocked };
  };

  // Menghapus User / Karyawan oleh Admin HRD
  const deleteEmployee: HrisContextValue['deleteEmployee'] = async (uid) => {
    const target = employees.find((e) => e.uid === uid);
    const decision = evaluateEmployeeDeletion({
      actorUid: currentUser?.uid ?? firebaseUser?.uid ?? '',
      actorRole: currentUser?.role,
      target,
      bootstrapAdminEmail: BOOTSTRAP_ADMIN_EMAIL,
    });
    if (!decision.allowed) {
      return { ok: false, error: decision.message };
    }
    if (!target) {
      return { ok: false, error: 'User tidak ditemukan pada direktori.' };
    }

    const mediaCandidates = [
      target.photoUrl,
      employeeDocuments[uid]?.ktp,
      employeeDocuments[uid]?.kk,
      ...attendance
        .filter((a) => a.uid === uid)
        .flatMap((a) => [a.clockInPhotoUrl, a.clockOutPhotoUrl]),
      ...leaves.filter((l) => l.uid === uid).map((l) => l.attachmentUrl),
      ...todos
        .filter((t) => t.assignedToUid === uid)
        .flatMap((t) => [t.reportPhotoUrl, t.reportDocumentUrl]),
    ];
    for (const raw of mediaCandidates) {
      if (typeof raw === 'string' && isR2ObjectKey(raw)) {
        void deleteFromR2(raw);
      }
    }

    let authDeleted = false;
    if (isFirebaseSynced) {
      try {
        authDeleted = await deleteEmployeeAccount(uid);
      } catch (err) {
        const code = firebaseErrorCode(err);
        if (code === 'functions/permission-denied') {
          return { ok: false, error: 'Hanya HRD terverifikasi yang dapat menghapus user.' };
        }
        if (code === 'functions/failed-precondition') {
          return {
            ok: false,
            error: err instanceof Error ? err.message : 'User ini tidak bisa dihapus.',
          };
        }
        return { ok: false, error: mapFirebaseAuthError(err) };
      }

      if (!authDeleted) {
        const subordinates = employees.filter((e) => e.supervisorUid === uid);
        for (const sub of subordinates) {
          await updateDoc(doc(db, 'employees', sub.uid), {
            supervisorUid: '',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        const supSchedules = schedules.filter((s) => s.supervisorUid === uid);
        for (const sch of supSchedules) {
          await updateDoc(doc(db, 'schedules', sch.id), {
            supervisorUid: '',
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        const clearPendingSupervisor = async (colName: string, ids: string[]) => {
          await Promise.allSettled(
            ids.map((id) =>
              updateDoc(doc(db, colName, id), {
                supervisorUid: '',
                updatedAt: serverTimestamp(),
              })
            )
          );
        };
        await clearPendingSupervisor(
          'leaves',
          leaves.filter((l) => l.supervisorUid === uid && l.status === 'Menunggu').map((l) => l.id)
        );
        await clearPendingSupervisor(
          'overtimes',
          overtimes.filter((o) => o.supervisorUid === uid && o.status === 'Menunggu').map((o) => o.id)
        );
        await clearPendingSupervisor(
          'shiftSwaps',
          shiftSwaps.filter((s) => s.supervisorUid === uid && s.status === 'Menunggu').map((s) => s.id)
        );
        await clearPendingSupervisor(
          'exitClearances',
          exitClearances
            .filter((e) => e.supervisorUid === uid && e.status === 'Menunggu')
            .map((e) => e.id)
        );

        const deleteIds = async (colName: string, ids: string[]) => {
          if (ids.length === 0) return;
          await Promise.allSettled(ids.map((id) => deleteDoc(doc(db, colName, id))));
        };
        await deleteIds('employeeDocuments', [`${uid}_ktp`, `${uid}_kk`]);
        if (employeeContracts[uid]) {
          await deleteDoc(doc(db, 'employeeContracts', uid)).catch(() => undefined);
        }
        await deleteIds(
          'schedules',
          schedules.filter((s) => s.uid === uid).map((s) => s.id)
        );
        await deleteIds(
          'attendance',
          attendance.filter((a) => a.uid === uid).map((a) => a.id)
        );
        await deleteIds(
          'leaves',
          leaves.filter((l) => l.uid === uid).map((l) => l.id)
        );
        await deleteIds(
          'overtimes',
          overtimes.filter((o) => o.uid === uid).map((o) => o.id)
        );
        await deleteIds(
          'shiftSwaps',
          shiftSwaps.filter((s) => s.uid === uid || s.targetUid === uid).map((s) => s.id)
        );
        await deleteIds(
          'exitClearances',
          exitClearances.filter((e) => e.uid === uid).map((e) => e.id)
        );
        await deleteIds(
          'employeeInventory',
          employeeInventory.filter((entry) => entry.uid === uid).map((entry) => entry.id)
        );
        await deleteDoc(doc(db, 'userPayrollConfigs', uid)).catch(() => undefined);
        await deleteIds(
          'todos',
          todos.filter((t) => t.assignedToUid === uid).map((t) => t.id)
        );
        if (target.role === 'hrd') {
          await deleteDoc(doc(db, 'admins', uid)).catch(() => undefined);
        }
        try {
          await deleteDoc(doc(db, 'employees', uid));
        } catch (err) {
          console.warn(`Gagal menghapus dokumen employees/${uid}:`, err);
          return {
            ok: false,
            error:
              firebaseErrorCode(err) === 'permission-denied'
                ? 'Izin Firestore menolak penghapusan user. Deploy ulang firestore.rules atau Cloud Function deleteEmployee.'
                : 'Gagal menghapus dokumen user di Firestore. Periksa koneksi lalu coba lagi.',
          };
        }
      }
    }

    setEmployees((prev) =>
      prev
        .filter((e) => e.uid !== uid)
        .map((e) => (e.supervisorUid === uid ? { ...e, supervisorUid: '' } : e))
    );
    setEmployeePersonal((prev) => {
      if (!(uid in prev)) return prev;
      const next = { ...prev };
      delete next[uid];
      return next;
    });
    setEmployeeDocuments((prev) => {
      if (!(uid in prev)) return prev;
      const next = { ...prev };
      delete next[uid];
      return next;
    });
    setEmployeeContracts((prev) => {
      if (!(uid in prev)) return prev;
      const next = { ...prev };
      delete next[uid];
      saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, next);
      return next;
    });
    setSchedules((prev) =>
      prev
        .filter((s) => s.uid !== uid)
        .map((s) => (s.supervisorUid === uid ? { ...s, supervisorUid: '' } : s))
    );
    setAttendance((prev) => prev.filter((a) => a.uid !== uid));
    setLeaves((prev) => prev.filter((l) => l.uid !== uid));
    setOvertimes((prev) => prev.filter((o) => o.uid !== uid));
    setShiftSwaps((prev) => prev.filter((s) => s.uid !== uid && s.targetUid !== uid));
    setExitClearances((prev) => prev.filter((e) => e.uid !== uid));
    setEmployeeInventory((prev) => prev.filter((entry) => entry.uid !== uid));

    const nextComponents = payslipComponents.filter(
      (c) => !(c.scope === 'employee' && c.employeeUid === uid)
    );
    const hasPayrollConfig = uid in userPayrollConfigs;
    const payrollChanged = nextComponents.length !== payslipComponents.length || hasPayrollConfig;
    if (payrollChanged) {
      const nextConfigs = { ...userPayrollConfigs };
      delete nextConfigs[uid];
      setPayslipComponents(nextComponents);
      setUserPayrollConfigs(nextConfigs);
      saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, nextComponents);
      saveStoredJson(LOCAL_USER_PAYROLL_CONFIGS_KEY, nextConfigs);
      if (isFirebaseSynced && !authDeleted) {
        void syncPayrollConfigToFirestore(
          payrollSettings,
          nextComponents,
          nextConfigs,
          currentUser?.name
        );
      }
    }

    const nextTodos = todos.filter((t) => t.assignedToUid !== uid);
    if (nextTodos.length !== todos.length) {
      setTodos(nextTodos);
      saveStoredJson(LOCAL_TODOS_KEY, nextTodos);
    }
    return { ok: true, authDeleted };
  };

  // Tambah Divisi Baru oleh HRD
  const addDivision: HrisContextValue['addDivision'] = async (name) => {
    if (currentUser && currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menambah divisi.' };
    }
    const clean = name.trim();
    if (clean.length < 2) {
      return { ok: false, error: 'Nama divisi minimal 2 karakter.' };
    }
    if (divisions.some((d) => d.toLowerCase() === clean.toLowerCase())) {
      return { ok: false, error: 'Divisi dengan nama tersebut sudah ada.' };
    }
    const next = [...divisions, clean];
    setDivisions(next);
    saveStoredJson(LOCAL_DIVISIONS_KEY, next);
    // Divisi baru langsung punya aturan jam kerja (shift) sehingga bisa dipakai saat menambah karyawan.
    const nextRules = divisionShiftRules.some((rule) => rule.division === clean)
      ? divisionShiftRules
      : [...divisionShiftRules, resolveDivisionShiftRule(clean, divisionShiftRules)];
    setDivisionShiftRules(nextRules);
    saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, nextRules);
    if (isFirebaseSynced) {
      const syncRes = await syncShiftConfigToFirestore(
        { divisions: next, divisionShiftRules: nextRules },
        currentUser?.name
      );
      if (!syncRes.ok) {
        return { ok: false, error: syncRes.error ?? 'Gagal menyimpan divisi ke server.' };
      }
    }
    return { ok: true };
  };

  /** Aturan jam kerja per divisi: mis. Security 24 jam, Cleaning Service hanya sampai sore. */
  const updateDivisionShiftRule: HrisContextValue['updateDivisionShiftRule'] = async (
    division,
    patch
  ) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const isHrd = currentUser.role === 'hrd';
    const isSupervisor = currentUser.role === 'supervisor';
    if (!isHrd && (!isSupervisor || currentUser.division !== division)) {
      return {
        ok: false,
        error: `Hanya HRD atau Supervisor divisi ${division} yang berhak mengubah jam operasional divisi ini.`,
      };
    }

    const allowed = patch.allowedShiftCodes.filter(
      (code) => Boolean(findShiftTemplate(code)) && !isShiftTemplateHidden(code)
    );
    if (allowed.length === 0) {
      return { ok: false, error: 'Pilih minimal satu shift untuk divisi ini.' };
    }
    if (!allowed.includes(patch.defaultShiftCode)) {
      return { ok: false, error: 'Shift bawaan harus termasuk shift yang diizinkan.' };
    }
    const nowWib = getWibComponents(new Date());
    // shiftTimes tidak dikirim = jam lama dipertahankan; dikirim = diganti (hanya shift allowed & jam valid).
    let shiftTimes: DivisionShiftRule['shiftTimes'];
    if (patch.shiftTimes === undefined) {
      shiftTimes = divisionShiftRules.find((rule) => rule.division === division)?.shiftTimes;
    } else {
      const clean: NonNullable<DivisionShiftRule['shiftTimes']> = {};
      for (const code of allowed) {
        const startTime = normalizeShiftTime(patch.shiftTimes[code]?.startTime);
        const endTime = normalizeShiftTime(patch.shiftTimes[code]?.endTime);
        if (!startTime || !endTime) continue;
        clean[code] = { startTime, endTime };
      }
      shiftTimes = clean;
    }
    // shiftTolerances tidak dikirim = toleransi lama dipertahankan.
    let shiftTolerances: DivisionShiftRule['shiftTolerances'];
    if (patch.shiftTolerances === undefined) {
      shiftTolerances = divisionShiftRules.find((rule) => rule.division === division)?.shiftTolerances;
    } else {
      const clean: NonNullable<DivisionShiftRule['shiftTolerances']> = {};
      for (const code of allowed) {
        const raw = patch.shiftTolerances[code];
        if (!raw) continue;
        const toMinutes = (value: unknown, fallback: number) =>
          typeof value === 'number' && Number.isFinite(value)
            ? Math.min(720, Math.max(0, Math.round(value)))
            : fallback;
        clean[code] = {
          earlyInMinutes: toMinutes(raw.earlyInMinutes, DEFAULT_SHIFT_TOLERANCE.earlyInMinutes),
          lateInMinutes: toMinutes(raw.lateInMinutes, 10),
          earlyOutMinutes: toMinutes(raw.earlyOutMinutes, DEFAULT_SHIFT_TOLERANCE.earlyOutMinutes),
          lateOutMinutes: toMinutes(raw.lateOutMinutes, DEFAULT_SHIFT_TOLERANCE.lateOutMinutes),
        };
      }
      shiftTolerances = clean;
    }
    const existingRule = divisionShiftRules.find((rule) => rule.division === division);
    const allowShiftSwap =
      patch.allowShiftSwap !== undefined
        ? patch.allowShiftSwap
        : existingRule?.allowShiftSwap;
    const updated: DivisionShiftRule = {
      division,
      allowedShiftCodes: allowed,
      defaultShiftCode: patch.defaultShiftCode,
      shiftTimes: shiftTimes ?? {},
      shiftTolerances: shiftTolerances ?? {},
      ...(allowShiftSwap === false ? { allowShiftSwap: false } : {}),
      updatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };
    const nextRules = divisionShiftRules.some((rule) => rule.division === division)
      ? divisionShiftRules.map((rule) => (rule.division === division ? updated : rule))
      : [...divisionShiftRules, updated];
    setDivisionShiftRules(nextRules);
    saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, nextRules);
    await syncShiftConfigToFirestore(
      { divisionShiftRules: nextRules },
      currentUser.name,
      isSupervisor && !isHrd ? { scopedDivision: division } : undefined
    );
    if (patch.allowShiftSwap !== undefined) {
      await setDivisionShiftSwapAllowed(division, patch.allowShiftSwap);
    }
    return { ok: true };
  };

  /** Tambah/perbarui sesi custom (mis. Lembur) untuk divisi tertentu (Supervisor & Admin HRD). */
  const saveCustomDivisionSession: HrisContextValue['saveCustomDivisionSession'] = async (
    input
  ) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const isHrd = currentUser.role === 'hrd';
    const isSupervisor = currentUser.role === 'supervisor';
    if (!isHrd && (!isSupervisor || currentUser.division !== input.division)) {
      return {
        ok: false,
        error: `Hanya Admin HRD atau Supervisor divisi ${input.division} yang dapat mengatur sesi custom.`,
      };
    }

    const currentCustom = shiftConfigRef.current.customShiftTemplates;
    const currentRules = shiftConfigRef.current.divisionShiftRules;
    const cleanName = input.name.trim().replace(/\s+/g, ' ');

    const editingCustom =
      input.existingCode && currentCustom.some((tpl) => tpl.code === input.existingCode)
        ? currentCustom.find((tpl) => tpl.code === input.existingCode)!
        : currentCustom.find(
            (tpl) =>
              tpl.hidden !== true &&
              tpl.name.trim().toLowerCase() === cleanName.toLowerCase()
          );

    const takenCodes = Array.from(
      new Set([...BUILTIN_SHIFT_CODES, ...currentCustom.map((tpl) => tpl.code)])
    );
    const built = buildShiftTemplate(
      {
        name: cleanName,
        startTime: input.startTime,
        endTime: input.endTime,
        toleranceMinutes: input.toleranceMinutes ?? 10,
        earlyOutMinutes: input.earlyOutMinutes ?? 10,
        lateOutMinutes: input.lateOutMinutes ?? 10,
      },
      takenCodes,
      editingCustom?.code
    );
    if (!built.ok) return built;

    const template = built.template;
    const nextCustom = editingCustom
      ? currentCustom.map((tpl) =>
          tpl.code === template.code
            ? { ...template, ...(tpl.hidden === true ? { hidden: true } : {}) }
            : tpl
        )
      : [...currentCustom, template];

    registerShiftTemplates(nextCustom);
    saveStoredJson(LOCAL_SHIFT_TEMPLATES_KEY, nextCustom);
    setCustomShiftTemplates(nextCustom);

    const baseRule = resolveDivisionShiftRule(input.division, currentRules);
    const nextAllowed = baseRule.allowedShiftCodes.includes(template.code)
      ? baseRule.allowedShiftCodes
      : [...baseRule.allowedShiftCodes, template.code];

    // Kedatangan (earlyIn) divalidasi eksplisit: template shift tidak menyimpan nilainya.
    const rawEarlyIn = input.earlyInMinutes;
    const earlyInMinutes =
      rawEarlyIn === undefined || rawEarlyIn === null
        ? DEFAULT_SHIFT_TOLERANCE.earlyInMinutes
        : Number(rawEarlyIn);
    if (
      !Number.isFinite(earlyInMinutes) ||
      earlyInMinutes < 0 ||
      earlyInMinutes > MAX_TOLERANCE_MINUTES
    ) {
      return { ok: false, error: `Toleransi kedatangan harus 0-${MAX_TOLERANCE_MINUTES} menit.` };
    }

    const nowWib = getWibComponents(new Date());
    const updatedRule: DivisionShiftRule = {
      ...baseRule,
      division: input.division,
      allowedShiftCodes: nextAllowed,
      shiftTimes: {
        ...(baseRule.shiftTimes ?? {}),
        [template.code]: {
          startTime: template.startTime,
          endTime: template.endTime,
        },
      },
      shiftTolerances: {
        ...(baseRule.shiftTolerances ?? {}),
        [template.code]: {
          earlyInMinutes,
          lateInMinutes: template.toleranceMinutes,
          earlyOutMinutes: template.earlyOutMinutes,
          lateOutMinutes: template.lateOutMinutes,
        },
      },
      updatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };

    const nextRules = currentRules.some(
      (r) => r.division.trim().toLowerCase() === input.division.trim().toLowerCase()
    )
      ? currentRules.map((r) =>
          r.division.trim().toLowerCase() === input.division.trim().toLowerCase()
            ? updatedRule
            : r
        )
      : [...currentRules, updatedRule];

    setDivisionShiftRules(nextRules);
    saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, nextRules);
    shiftConfigRef.current = {
      ...shiftConfigRef.current,
      customShiftTemplates: nextCustom,
      divisionShiftRules: nextRules,
    };

    await syncShiftConfigToFirestore(
      { customShiftTemplates: nextCustom, divisionShiftRules: nextRules },
      currentUser.name,
      isSupervisor && !isHrd ? { scopedDivision: input.division } : undefined
    );

    return { ok: true, code: template.code, template };
  };


  const setDivisionShiftSwapAllowed: HrisContextValue['setDivisionShiftSwapAllowed'] = async (
    division,
    allowed
  ) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengatur izin tukar shift divisi.' };
    }
    const clean = division.trim().slice(0, 32);
    if (clean.length < 2) {
      return { ok: false, error: 'Nama divisi tidak valid.' };
    }
    const key = clean.toLowerCase();
    const nextDisabled = allowed
      ? shiftSwapDisabledDivisions.filter((item) => item.trim().toLowerCase() !== key)
      : normalizeShiftSwapPolicy({
          disabledDivisions: [...shiftSwapDisabledDivisions, clean],
        }).disabledDivisions;
    const nowWib = getWibComponents(new Date());
    const nextPolicy = normalizeShiftSwapPolicy({
      disabledDivisions: nextDisabled,
      updatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      updatedBy: sanitizeString(currentUser.name, 100),
    });

    setShiftSwapDisabledDivisions(nextPolicy.disabledDivisions);
    saveStoredJson(LOCAL_SHIFT_SWAP_POLICY_KEY, nextPolicy);
    setDivisionShiftRules((prev) => {
      const nextRules = prev.map((rule) =>
        rule.division.trim().toLowerCase() === key
          ? { ...rule, allowShiftSwap: allowed }
          : rule
      );
      saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, nextRules);
      return nextRules;
    });

    if (!isFirebaseSynced) {
      return { ok: true };
    }
    try {
      await setDoc(doc(db, 'appSettings', 'shift_swap_policy'), {
        disabledDivisions: nextPolicy.disabledDivisions,
        updatedBy: nextPolicy.updatedBy ?? '',
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.warn('Simpan /appSettings/shift_swap_policy ke Firestore gagal, tersimpan lokal:', err);
      return { ok: true, localOnly: true };
    }
  };
  const saveAttendanceLocation: HrisContextValue['saveAttendanceLocation'] = async (input) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat mengubah titik lokasi dan radius presensi.' };
    }
    const cleanName = sanitizeString(input.name, 160);
    if (cleanName.length < 2) {
      return { ok: false, error: 'Nama lokasi presensi minimal 2 karakter.' };
    }
    if (!Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) {
      return { ok: false, error: 'Latitude harus di antara -90 dan 90.' };
    }
    if (!Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) {
      return { ok: false, error: 'Longitude harus di antara -180 dan 180.' };
    }
    if (
      !Number.isFinite(input.radiusMeters) ||
      input.radiusMeters < MIN_ATTENDANCE_RADIUS_METERS ||
      input.radiusMeters > MAX_ATTENDANCE_RADIUS_METERS
    ) {
      return {
        ok: false,
        error: `Radius presensi harus antara ${MIN_ATTENDANCE_RADIUS_METERS} sampai ${MAX_ATTENDANCE_RADIUS_METERS} meter.`,
      };
    }

    const nowWib = getWibComponents(new Date());
    const next = normalizeAttendanceLocation({
      name: cleanName,
      lat: input.lat,
      lng: input.lng,
      radiusMeters: input.radiusMeters,
      enforceRadius: Boolean(input.enforceRadius),
      updatedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      updatedBy: sanitizeString(currentUser.name, 100),
    });

    setAttendanceLocation(next);
    saveStoredJson(LOCAL_ATTENDANCE_LOCATION_KEY, next);

    if (!isFirebaseSynced) {
      return { ok: true };
    }

    try {
      await setDoc(doc(db, 'appSettings', 'attendance_location'), {
        name: next.name,
        lat: next.lat,
        lng: next.lng,
        radiusMeters: next.radiusMeters,
        enforceRadius: next.enforceRadius,
        updatedBy: next.updatedBy ?? '',
        updatedAt: serverTimestamp(),
      });
      return { ok: true };
    } catch (err) {
      console.warn('Simpan /appSettings/attendance_location ke Firestore gagal, tersimpan lokal:', err);
      return { ok: true, localOnly: true };
    }
  };

  const resetAttendanceLocation: HrisContextValue['resetAttendanceLocation'] = async () => {
    return saveAttendanceLocation(DEFAULT_ATTENDANCE_LOCATION);
  };

  const shiftTemplates = useMemo(() => allShiftTemplates(), [customShiftTemplates, hiddenShiftCodes]);

  /** Template shift efektif sebuah divisi: jam khusus divisi bila HRD sudah mengubahnya. */
  const shiftTemplateFor: HrisContextValue['shiftTemplateFor'] = (code, division) =>
    division
      ? shiftTemplateForDivision(code, division, divisionShiftRules)
      : resolveShiftTemplate(code);

  /** Terapkan katalog shift kustom ke state & penyimpanan lokal tanpa langsung sync ke server. */
  const applyLocalShiftTemplates = (next: ShiftTemplate[]) => {
    registerShiftTemplates(next);
    saveStoredJson(LOCAL_SHIFT_TEMPLATES_KEY, next);
    setCustomShiftTemplates(next);
    shiftConfigRef.current = { ...shiftConfigRef.current, customShiftTemplates: next };
  };

  /** Simpan katalog shift kustom: state → localStorage → modul hrisLogic → Firestore. */
  const persistShiftTemplates = (next: ShiftTemplate[]) => {
    applyLocalShiftTemplates(next);
    void syncShiftConfigToFirestore({ customShiftTemplates: next }, currentUser?.name);
  };

  const requireHrd = (): { ok: false; error: string } | null =>
    currentUser?.role === 'hrd'
      ? null
      : { ok: false, error: 'Hanya Admin HRD yang dapat mengubah katalog shift.' };

  /** Tambah shift baru (mis. "Shift Sore 13:00-21:00") ke katalog shift. */
  const addShiftTemplate: HrisContextValue['addShiftTemplate'] = (input) => {
    const denied = requireHrd();
    if (denied) return denied;
    const built = buildShiftTemplate(
      input,
      customShiftTemplates.map((template) => template.code)
    );
    if (!built.ok) return built;
    persistShiftTemplates([...customShiftTemplates, built.template]);
    return { ok: true, code: built.template.code };
  };

  /** Ubah nama/jam/toleransi shift buatan HRD; kode shift tetap supaya data lama tidak putus. */
  const updateShiftTemplate: HrisContextValue['updateShiftTemplate'] = (code, input) => {
    const denied = requireHrd();
    if (denied) return denied;
    if (!customShiftTemplates.some((template) => template.code === code)) {
      return {
        ok: false,
        error: 'Shift bawaan tidak diubah dari katalog. Ubah jamnya per divisi di kartu divisi.',
      };
    }
    const built = buildShiftTemplate(
      input,
      customShiftTemplates.map((template) => template.code),
      code
    );
    if (!built.ok) return built;
    persistShiftTemplates(
      customShiftTemplates.map((template) =>
        template.code === code
          ? { ...built.template, ...(template.hidden === true ? { hidden: true } : {}) }
          : template
      )
    );
    return { ok: true, code };
  };

  /** Buang satu kode shift dari aturan jam kerja seluruh divisi (shift dianggap tidak ada lagi). */
  const detachShiftFromDivisionRules = (code: ShiftCode): DivisionShiftRule[] => {
    // Kandidat pengganti: shift yang masih ada di katalog setelah shift ini dibuang.
    const catalogCodes = allShiftTemplates()
      .map((template) => template.code)
      .filter((item) => item !== code);
    const remainingCodes = catalogCodes.length > 0 ? catalogCodes : ['REGULER'];
    let changed = false;
    const nextRules = divisionShiftRules.map((rule) => {
      if (!rule.allowedShiftCodes.includes(code)) return rule;
      changed = true;
      let allowedShiftCodes = rule.allowedShiftCodes.filter((item) => item !== code);
      if (allowedShiftCodes.length === 0) allowedShiftCodes = [...remainingCodes];
      return {
        ...rule,
        allowedShiftCodes,
        defaultShiftCode: allowedShiftCodes.includes(rule.defaultShiftCode)
          ? rule.defaultShiftCode
          : (allowedShiftCodes[0] ?? rule.defaultShiftCode),
        shiftTimes: omitShiftKey(rule.shiftTimes, code),
        shiftTolerances: omitShiftKey(rule.shiftTolerances, code),
      };
    });
    if (changed) {
      saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, nextRules);
      setDivisionShiftRules(nextRules);
      shiftConfigRef.current = { ...shiftConfigRef.current, divisionShiftRules: nextRules };
    }
    return changed ? nextRules : divisionShiftRules;
  };

  /** Pindahkan seluruh karyawan (serta jadwal hari ini & ke depan) dari shift yang dihapus. */
  const reassignEmployeesOffShift = async (
    code: ShiftCode,
    nextRules: DivisionShiftRule[],
    fallbackCode: ShiftCode
  ): Promise<number> => {
    const users = employees.filter((emp) => emp.shiftCode === code);
    if (users.length === 0) return 0;
    const todayIso = getWibComponents(new Date()).isoDate;
    const nextShiftByUid = new Map<string, ShiftCode>();
    const scheduleUpdates: Array<{ id: string; shiftCode: ShiftCode }> = [];

    for (const emp of users) {
      const divDefault = defaultShiftForDivision(emp.division, nextRules);
      const replacement =
        divDefault && divDefault !== code && !isShiftTemplateHidden(divDefault)
          ? divDefault
          : fallbackCode;
      nextShiftByUid.set(emp.uid, replacement);
      const mirrored = schedulesMirroringProfileShift({
        uid: emp.uid,
        previousShift: code,
        nextShift: replacement,
        fromDate: todayIso,
        schedules,
      });
      for (const sch of mirrored) {
        scheduleUpdates.push({ id: sch.id, shiftCode: replacement });
      }
    }

    if (isFirebaseSynced) {
      for (const emp of users) {
        const replacement = nextShiftByUid.get(emp.uid) ?? fallbackCode;
        await updateDoc(doc(db, 'employees', emp.uid), {
          shiftCode: replacement,
          updatedAt: serverTimestamp(),
        });
      }
      for (const item of scheduleUpdates) {
        await updateDoc(doc(db, 'schedules', item.id), {
          shiftCode: item.shiftCode,
          updatedAt: serverTimestamp(),
        });
      }
    }

    setEmployees((prev) =>
      prev.map((emp) => {
        const nextShift = nextShiftByUid.get(emp.uid);
        return nextShift ? { ...emp, shiftCode: nextShift } : emp;
      })
    );
    if (scheduleUpdates.length > 0) {
      const scheduleMap = new Map(scheduleUpdates.map((item) => [item.id, item.shiftCode]));
      setSchedules((prev) =>
        prev.map((sch) => {
          const nextShift = scheduleMap.get(sch.id);
          return nextShift ? { ...sch, shiftCode: nextShift } : sch;
        })
      );
    }
    return users.length;
  };

  /**
   * Hapus shift dari katalog (disembunyikan). Karyawan yang masih memakainya otomatis
   * dipindahkan ke shift bawaan divisinya agar tidak ada lagi jalan buntu saat menghapus,
   * sementara riwayat absensi/jadwal lama tetap terbaca dan shift bisa dipulihkan.
   */
  const deleteShiftTemplate: HrisContextValue['deleteShiftTemplate'] = async (code) => {
    const denied = requireHrd();
    if (denied) return denied;
    const custom = customShiftTemplates.find((template) => template.code === code);
    const builtin = SHIFT_TEMPLATES[code];
    if (!custom && !builtin) return { ok: false, error: 'Shift tidak ditemukan di katalog.' };
    if (isShiftTemplateHidden(code)) {
      return { ok: false, error: `Shift "${custom?.name ?? builtin.name}" sudah dihapus dari katalog.` };
    }
    const remainingCatalog = allShiftTemplates().filter((tpl) => tpl.code !== code);
    if (remainingCatalog.length === 0) {
      return {
        ok: false,
        error: 'Katalog harus menyisakan minimal satu shift. Tambah shift lain lebih dulu.',
      };
    }

    const nextCustom = custom
      ? customShiftTemplates.map((template) =>
          template.code === code ? { ...template, hidden: true } : template
        )
      : customShiftTemplates;
    const nextHidden = custom ? hiddenShiftCodes : [...hiddenShiftCodes, code];
    if (custom) {
      applyLocalShiftTemplates(nextCustom);
    } else {
      registerHiddenShiftTemplates(nextHidden);
      saveStoredJson(LOCAL_HIDDEN_SHIFT_TEMPLATES_KEY, nextHidden);
      setHiddenShiftCodes(nextHidden);
      shiftConfigRef.current = { ...shiftConfigRef.current, hiddenShiftCodes: nextHidden };
    }
    const nextRules = detachShiftFromDivisionRules(code);

    let movedEmployees = 0;
    try {
      movedEmployees = await reassignEmployeesOffShift(
        code,
        nextRules,
        remainingCatalog[0].code
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String(err.message)
            : 'Gagal memindahkan karyawan ke shift pengganti.';
      return { ok: false, error: msg };
    }

    const syncRes = await syncShiftConfigToFirestore(
      {
        customShiftTemplates: nextCustom,
        hiddenShiftCodes: nextHidden,
        divisionShiftRules: nextRules,
      },
      currentUser?.name
    );
    if (!syncRes.ok) {
      return { ok: false, error: `Gagal menyimpan perubahan ke server: ${syncRes.error}` };
    }
    return { ok: true, code, movedEmployees };
  };

  /**
   * Hapus permanen shift buatan HRD dari tabel `shift_templates` bila belum terikat
   * riwayat absensi/jadwal. Jika database menolak (FK RESTRICT), shift tetap disembunyikan.
   */
  const permanentDeleteShiftTemplate: HrisContextValue['permanentDeleteShiftTemplate'] = async (
    code
  ) => {
    const denied = requireHrd();
    if (denied) return denied;
    const custom = customShiftTemplates.find((template) => template.code === code);
    if (!custom) {
      return { ok: false, error: 'Hanya shift buatan HRD yang bisa dihapus permanen.' };
    }
    const remainingCatalog = allShiftTemplates().filter((tpl) => tpl.code !== code);
    if (remainingCatalog.length === 0) {
      return {
        ok: false,
        error: 'Katalog harus menyisakan minimal satu shift. Tambah shift lain lebih dulu.',
      };
    }
    const nextRules = detachShiftFromDivisionRules(code);
    let movedEmployees = 0;
    try {
      movedEmployees = await reassignEmployeesOffShift(
        code,
        nextRules,
        remainingCatalog[0].code
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String(err.message)
            : 'Gagal memindahkan karyawan ke shift pengganti.';
      return { ok: false, error: msg };
    }

    if (isFirebaseSynced) {
      // Pastikan aturan divisi terbaru sudah tersimpan sebelum DELETE `shift_templates`.
      const hiddenBackup = customShiftTemplates.map((template) =>
        template.code === code ? { ...template, hidden: true } : template
      );
      applyLocalShiftTemplates(hiddenBackup);
      await syncShiftConfigToFirestore(
        {
          customShiftTemplates: hiddenBackup,
          hiddenShiftCodes,
          divisionShiftRules: nextRules,
        },
        currentUser?.name
      );
      try {
        await deleteDoc(doc(db, 'shiftTemplates', code));
      } catch (err) {
        const rawCode =
          typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
        const rawMsg =
          err instanceof Error
            ? err.message
            : typeof err === 'object' && err !== null && 'message' in err
              ? String(err.message)
              : String(err);
        if (rawCode === '23503' || /foreign key|violates.*constraint|restrict/i.test(rawMsg)) {
          return {
            ok: false,
            error: `Shift "${custom.name}" masih tercatat di riwayat absensi/jadwal lama sehingga tidak bisa dihapus permanen, tetapi sudah disembunyikan dari katalog.`,
          };
        }
        return { ok: false, error: `Gagal menghapus shift dari server: ${rawMsg}` };
      }
    }

    const pruned = customShiftTemplates.filter((template) => template.code !== code);
    applyLocalShiftTemplates(pruned);
    return { ok: true, code, movedEmployees };
  };

  /** Pulihkan shift yang dihapus HRD (bawaan maupun buatan HRD) ke katalog & pilihan divisi. */
  const restoreShiftTemplate: HrisContextValue['restoreShiftTemplate'] = async (code) => {
    const denied = requireHrd();
    if (denied) return denied;
    const custom = customShiftTemplates.find(
      (template) => template.code === code && template.hidden === true
    );
    if (!custom && !hiddenShiftCodes.includes(code)) {
      return { ok: false, error: 'Hanya shift yang sudah dihapus yang bisa dipulihkan.' };
    }
    let nextCustom = customShiftTemplates;
    let nextHidden = hiddenShiftCodes;
    if (custom) {
      nextCustom = customShiftTemplates.map((template) =>
        template.code === code ? { ...template, hidden: false } : template
      );
      applyLocalShiftTemplates(nextCustom);
    } else {
      nextHidden = hiddenShiftCodes.filter((item) => item !== code);
      registerHiddenShiftTemplates(nextHidden);
      saveStoredJson(LOCAL_HIDDEN_SHIFT_TEMPLATES_KEY, nextHidden);
      setHiddenShiftCodes(nextHidden);
      shiftConfigRef.current = { ...shiftConfigRef.current, hiddenShiftCodes: nextHidden };
    }
    const syncRes = await syncShiftConfigToFirestore(
      { customShiftTemplates: nextCustom, hiddenShiftCodes: nextHidden },
      currentUser?.name
    );
    if (!syncRes.ok) {
      return { ok: false, error: `Gagal memulihkan shift ke server: ${syncRes.error}` };
    }
    return { ok: true, code };
  };

  /** Hapus satu divisi beserta aturan jam kerjanya. Label divisi pada karyawan lama tidak ikut diubah. */
  const deleteDivision: HrisContextValue['deleteDivision'] = async (division) => {
    if (currentUser && currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menghapus divisi.' };
    }
    const same = (value: Division) => value.trim().toLowerCase() === division.trim().toLowerCase();
    if (!divisions.some(same)) {
      return { ok: false, error: `Divisi "${division}" tidak ditemukan.` };
    }
    const next = divisions.filter((item) => !same(item));
    setDivisions(next);
    saveStoredJson(LOCAL_DIVISIONS_KEY, next);
    const nextRules = divisionShiftRules.filter((rule) => !same(rule.division));
    setDivisionShiftRules(nextRules);
    saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, nextRules);
    if (isFirebaseSynced) {
      const syncRes = await syncShiftConfigToFirestore(
        { divisions: next, divisionShiftRules: nextRules },
        currentUser?.name
      );
      if (!syncRes.ok) {
        return { ok: false, error: syncRes.error ?? 'Gagal menghapus divisi di server.' };
      }
    }
    if (shiftSwapDisabledDivisions.some(same)) {
      const nextDisabled = shiftSwapDisabledDivisions.filter((item) => !same(item));
      const nextPolicy = normalizeShiftSwapPolicy({ disabledDivisions: nextDisabled });
      setShiftSwapDisabledDivisions(nextPolicy.disabledDivisions);
      saveStoredJson(LOCAL_SHIFT_SWAP_POLICY_KEY, nextPolicy);
      if (isFirebaseSynced && currentUser?.role === 'hrd') {
        void setDoc(doc(db, 'appSettings', 'shift_swap_policy'), {
          disabledDivisions: nextPolicy.disabledDivisions,
          updatedBy: sanitizeString(currentUser.name, 100),
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
    }
    return { ok: true };
  };

  /** Hapus semua divisi beserta seluruh aturan jam kerjanya. */
  const clearAllDivisions: HrisContextValue['clearAllDivisions'] = async () => {
    if (currentUser && currentUser.role !== 'hrd') {
      return { ok: false, error: 'Hanya Admin HRD yang dapat menghapus semua divisi.' };
    }
    setDivisions([]);
    saveStoredJson(LOCAL_DIVISIONS_KEY, []);
    setDivisionShiftRules([]);
    saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, []);
    setShiftSwapDisabledDivisions([]);
    saveStoredJson(LOCAL_SHIFT_SWAP_POLICY_KEY, DEFAULT_SHIFT_SWAP_POLICY);
    if (isFirebaseSynced) {
      const syncRes = await syncShiftConfigToFirestore(
        { divisions: [], divisionShiftRules: [] },
        currentUser?.name
      );
      if (!syncRes.ok) {
        return {
          ok: false,
          error: syncRes.error ?? 'Gagal menghapus seluruh divisi di server.',
        };
      }
    }
    if (isFirebaseSynced && currentUser?.role === 'hrd') {
      void setDoc(doc(db, 'appSettings', 'shift_swap_policy'), {
        disabledDivisions: [],
        updatedBy: sanitizeString(currentUser.name, 100),
        updatedAt: serverTimestamp(),
      }).catch(() => undefined);
    }
    return { ok: true };
  };

  const saveShiftRoster: HrisContextValue['saveShiftRoster'] = async (input) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.' };
    const isSup = currentUser.role === 'supervisor';
    const isHrd = currentUser.role === 'hrd';

    if (!isSup && !isHrd) {
      return { ok: false, error: 'Hanya HRD dan Supervisor yang dapat mengatur jadwal.' };
    }
    if (isSup && input.division !== currentUser.division) {
      return {
        ok: false,
        error: `Supervisor hanya dapat mengatur jadwal untuk divisi ${currentUser.division}.`,
      };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) {
      return { ok: false, error: 'Tanggal jadwal tidak valid.' };
    }
    if (!isShiftAllowedForDivision(input.division, input.shiftCode, shiftConfigRef.current.divisionShiftRules)) {
      return {
        ok: false,
        error: `Shift ${shiftTemplateName(input.shiftCode)} tidak berlaku untuk divisi ${input.division}.`,
      };
    }
    if (input.primaryUids.length === 0) {
      return { ok: false, error: 'Pilih minimal 1 staf untuk bertugas jaga.' };
    }
    if (input.backupUid && input.primaryUids.includes(input.backupUid)) {
      return {
        ok: false,
        error: 'Staf cadangan (backup) tidak boleh sama dengan staf yang bertugas jaga utama.',
      };
    }

    const loc = sanitizeString(input.location || 'Kantor PT Sinar Bunga Mas', 160);
    const userNotes = sanitizeString(input.notes ?? '', 200);
    const entriesToSave: ScheduleEntry[] = [];

    // Tambah / perbarui entri staf jaga utama
    for (const uid of input.primaryUids) {
      const emp = employees.find((e) => e.uid === uid);
      if (!emp) continue;
      const id = `sch_${emp.uid}_${input.date.replace(/-/g, '')}`;
      entriesToSave.push({
        id,
        uid: emp.uid,
        nik: emp.nik,
        date: input.date,
        shiftCode: input.shiftCode,
        location: loc,
        notes: userNotes,
        patrolCompleted: false,
        supervisorUid: emp.supervisorUid ?? '',
        isBackup: false,
      });
    }

    // Tambah / perbarui entri staf backup (1 orang cadangan)
    if (input.backupUid) {
      const emp = employees.find((e) => e.uid === input.backupUid);
      if (emp) {
        const id = `sch_${emp.uid}_${input.date.replace(/-/g, '')}`;
        entriesToSave.push({
          id,
          uid: emp.uid,
          nik: emp.nik,
          date: input.date,
          shiftCode: input.shiftCode,
          location: loc,
          notes: sanitizeString(`[Petugas Cadangan / Backup] ${userNotes}`.trim(), 300),
          patrolCompleted: false,
          supervisorUid: emp.supervisorUid ?? '',
          isBackup: true,
        });
      }
    }

    if (!isFirebaseSynced) {
      const ids = new Set(entriesToSave.map((e) => e.id));
      setSchedules((prev) => [...entriesToSave, ...prev.filter((e) => !ids.has(e.id))]);
      return { ok: true, created: entriesToSave.length };
    }

    try {
      for (const entry of entriesToSave) {
        const fields = {
          uid: entry.uid,
          nik: entry.nik,
          date: entry.date,
          shiftCode: entry.shiftCode,
          location: entry.location,
          notes: entry.notes,
          patrolCompleted: entry.patrolCompleted,
          supervisorUid: entry.supervisorUid ?? '',
          isBackup: Boolean(entry.isBackup),
        };
        // Jadwal tanggal & karyawan yang sama sudah ada → perbarui tanpa menyentuh createdAt
        // (rules menolak createdAt yang berubah saat update). Cek juga Firestore bila belum termuat di state.
        const docRef = doc(db, 'schedules', entry.id);
        const alreadyExists =
          schedules.some((item) => item.id === entry.id) || (await getDoc(docRef)).exists();
        if (alreadyExists) {
          await updateDoc(docRef, {
            ...fields,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(docRef, {
            ...fields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      return { ok: true, created: entriesToSave.length };
    } catch (err) {
      console.error('Firestore Error (saveShiftRoster):', err);
      return { ok: false, error: 'Gagal menyimpan penugasan shift. Periksa koneksi lalu coba lagi.' };
    }
  };

  const deleteScheduleEntry: HrisContextValue['deleteScheduleEntry'] = async (scheduleId) => {
    if (!isFirebaseSynced) {
      setSchedules((prev) => prev.filter((item) => item.id !== scheduleId));
      return;
    }
    try {
      await deleteDoc(doc(db, 'schedules', scheduleId));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `schedules/${scheduleId}`);
    }
  };

  // Komponen gaji (BPJS, tunjangan, kasbon) — dapat diset global, per divisi, atau per karyawan
  const addPayslipComponent: HrisContextValue['addPayslipComponent'] = async (input) => {
    const name = sanitizeString(input.name, 80);
    if (name.length < 3) {
      return { ok: false, error: 'Nama komponen minimal 3 karakter.' };
    }
    if (!Number.isFinite(input.amount) || input.amount < 0) {
      return { ok: false, error: 'Nominal komponen tidak valid.' };
    }
    if (input.basis === 'persenGajiPokok' && input.amount > 100) {
      return { ok: false, error: 'Persentase gaji pokok maksimal 100%.' };
    }
    if (input.scope === 'division' && !input.division) {
      return { ok: false, error: 'Pilih divisi untuk komponen ini.' };
    }
    if (input.scope === 'employee' && !input.employeeUid) {
      return { ok: false, error: 'Pilih karyawan untuk komponen ini.' };
    }
    const nowWib = getWibComponents(new Date());
    const component: PayslipComponent = {
      ...input,
      name,
      id: `pc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      active: input.active ?? true,
      createdAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };
    const next = [component, ...payslipComponents];
    setPayslipComponents(next);
    saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, next);
    const changedUid = component.scope === 'employee' ? component.employeeUid : undefined;
    return syncPayrollConfigToFirestore(payrollSettings, next, userPayrollConfigs, currentUser?.name, changedUid);
  };

  const updatePayslipComponent: HrisContextValue['updatePayslipComponent'] = async (id, updates) => {
    if (updates.amount !== undefined && (!Number.isFinite(updates.amount) || updates.amount < 0)) {
      return { ok: false, error: 'Nominal komponen tidak valid.' };
    }
    if (updates.name !== undefined && sanitizeString(updates.name, 80).length < 3) {
      return { ok: false, error: 'Nama komponen minimal 3 karakter.' };
    }
    const existing = payslipComponents.find((item) => item.id === id);
    const next = payslipComponents.map((item) =>
      item.id === id
        ? { ...item, ...updates, name: updates.name ? sanitizeString(updates.name, 80) : item.name }
        : item
    );
    setPayslipComponents(next);
    saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, next);
    const changedUid =
      (updates.scope ?? existing?.scope) === 'employee'
        ? (updates.employeeUid ?? existing?.employeeUid)
        : undefined;
    return syncPayrollConfigToFirestore(payrollSettings, next, userPayrollConfigs, currentUser?.name, changedUid);
  };

  const deletePayslipComponent: HrisContextValue['deletePayslipComponent'] = async (id) => {
    const existing = payslipComponents.find((item) => item.id === id);
    const next = payslipComponents.filter((item) => item.id !== id);
    setPayslipComponents(next);
    saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, next);
    const changedUid = existing?.scope === 'employee' ? existing.employeeUid : undefined;
    await syncPayrollConfigToFirestore(payrollSettings, next, userPayrollConfigs, currentUser?.name, changedUid);
  };

  const updatePayrollSettings: HrisContextValue['updatePayrollSettings'] = async (patch) => {
    const mergedInvoice = patch.invoiceSettings
      ? { ...(payrollSettings.invoiceSettings ?? {}), ...patch.invoiceSettings }
      : payrollSettings.invoiceSettings;
    const next: PayrollSettings = mergePayrollSettings({
      ...payrollSettings,
      ...patch,
      ...(mergedInvoice ? { invoiceSettings: mergedInvoice } : {}),
    });
    const bounded: Array<[keyof PayrollSettings, number, number, string]> = [
      ['bpjsKesehatanRate', 0, 1, 'Fraksi BPJS Kesehatan harus antara 0 dan 1 (0-100%).'],
      ['bpjsKetenagakerjaanRate', 0, 1, 'Fraksi BPJS Ketenagakerjaan harus antara 0 dan 1 (0-100%).'],
      ['lateDeductionPerMinute', 0, 1_000_000, 'Potongan keterlambatan per menit 0-1.000.000.'],
      ['overtimeHourlyMultiplier', 0, 10, 'Pengali upah lembur per jam 0-10.'],
      ['overtimeSessionRate', 0, 10_000_000, 'Tarif lembur per sesi 0-10.000.000.'],
    ];
    for (const [key, min, max, message] of bounded) {
      const value = next[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        return { ok: false, error: message };
      }
    }
    if (next.overtimeRateMode !== 'perJam' && next.overtimeRateMode !== 'perSesi') {
      return { ok: false, error: 'Mode lembur tidak dikenal.' };
    }
    if (next.cutoffStartDay !== undefined && (next.cutoffStartDay < 1 || next.cutoffStartDay > 28)) {
      return { ok: false, error: 'Tanggal mulai cut-off harus antara tanggal 1 dan 28.' };
    }
    if (next.defaultWorkDaysTarget !== undefined && (next.defaultWorkDaysTarget < 1 || next.defaultWorkDaysTarget > 31)) {
      return { ok: false, error: 'Target hari kerja standar harus antara 1 dan 31.' };
    }
    if (next.holidaysCount !== undefined && (next.holidaysCount < 0 || next.holidaysCount > 15)) {
      return { ok: false, error: 'Jumlah hari libur nasional harus antara 0 dan 15.' };
    }
    if (next.invoiceSettings) {
      const inv = next.invoiceSettings;
      if (inv.managementFeeRate < 0 || inv.managementFeeRate > 1) {
        return { ok: false, error: 'Management Fee harus antara 0% dan 100%.' };
      }
      if (inv.ppnRate < 0 || inv.ppnRate > 1 || inv.pph23Rate < 0 || inv.pph23Rate > 1) {
        return { ok: false, error: 'Tarif PPN dan PPh 23 harus antara 0% dan 100%.' };
      }
      if (inv.employerBpjsKesRate < 0 || inv.employerBpjsKesRate > 1 || inv.employerBpjsTkRate < 0 || inv.employerBpjsTkRate > 1) {
        return { ok: false, error: 'Tarif BPJS Perusahaan harus antara 0% dan 100%.' };
      }
    }
    setPayrollSettings(next);
    saveStoredJson(LOCAL_PAYROLL_SETTINGS_KEY, next);
    return syncPayrollConfigToFirestore(next, payslipComponents, userPayrollConfigs, currentUser?.name);
  };

  const updateUserPayrollConfig: HrisContextValue['updateUserPayrollConfig'] = async (
    uid,
    patch
  ) => {
    const prev = userPayrollConfigs[uid] ?? { workDaysTarget: 0 };
    const rawTarget = patch.workDaysTarget ?? prev.workDaysTarget ?? 0;
    const parsedTarget = Math.round(Number(rawTarget));
    const workDaysTarget =
      Number.isFinite(parsedTarget) && parsedTarget >= 0 && parsedTarget <= 31 ? parsedTarget : 0;
    const next: UserPayrollConfig = {
      ...prev,
      ...patch,
      workDaysTarget,
      updatedAt: `${getWibComponents(new Date()).isoDate} ${getWibComponents(new Date()).timeShort} WIB`,
    };
    const boundedRates: Array<[number | undefined, number, number, string]> = [
      [next.bpjsKesehatanRate, 0, 1, 'BPJS Kesehatan harus 0–100%.'],
      [next.bpjsKetenagakerjaanRate, 0, 1, 'BPJS Ketenagakerjaan harus 0–100%.'],
      [next.bpjsJhtEmployeeRate, 0, 1, 'Iuran JHT karyawan harus 0–100%.'],
      [next.bpjsJpEmployeeRate, 0, 1, 'Iuran JP karyawan harus 0–100%.'],
      [next.bpjsJkkRate, 0, 1, 'Iuran JKK harus 0–100%.'],
      [next.bpjsJkmRate, 0, 1, 'Iuran JKM harus 0–100%.'],
      [next.lateDeductionPerMinute, 0, 1_000_000, 'Potongan telat per menit tidak valid.'],
      [next.overtimeHourlyMultiplier, 0, 10, 'Pengali lembur per jam harus 0–10.'],
      [next.overtimeSessionRate, 0, 10_000_000, 'Tarif lembur per sesi tidak valid.'],
      [next.bosAddition, 0, 500_000_000, 'Tambahan BOS tidak valid.'],
      [next.bosDeduction, 0, 500_000_000, 'Potongan BOS tidak valid.'],
      [next.bpjsCustomBase, 0, 500_000_000, 'Dasar pelaporan BPJS tidak valid.'],
      [next.bpjsBpuAmount, 0, 10_000_000, 'Premi BPU tidak valid.'],
      [next.employerBpjsKesRate, 0, 1, 'Tarif BPJS Kesehatan Perusahaan harus 0–100%.'],
      [next.employerBpjsTkRate, 0, 1, 'Tarif BPJS TK Perusahaan harus 0–100%.'],
    ];
    for (const [val, min, max, msg] of boundedRates) {
      if (val !== undefined && (!Number.isFinite(val) || val < min || val > max)) {
        return { ok: false, error: msg };
      }
    }
    const updated = { ...userPayrollConfigs, [uid]: next };
    setUserPayrollConfigs(updated);
    saveStoredJson(LOCAL_USER_PAYROLL_CONFIGS_KEY, updated);
    return syncPayrollConfigToFirestore(payrollSettings, payslipComponents, updated, currentUser?.name, uid);
  };

  const resetAllDataKeepAdminOnly: HrisContextValue['resetAllDataKeepAdminOnly'] = async () => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, deletedDocs: 0, error: 'Hanya Admin HRD yang dapat mereset semua data.' };
    }

    const defaultHidden: ShiftCode[] = [];
    let deletedDocs = 0;
    const failedCollections: string[] = [];

    if (isFirebaseSynced) {
      const wipeCollection = async (
        name: string,
        fallbackIds: string[],
        keepId?: string
      ) => {
        let ids = fallbackIds;
        try {
          const snap = await getDocs(collection(db, name));
          ids = snap.docs.map((d) => d.id);
        } catch {
          // Pakai daftar ID dari state bila query list dibatasi rules.
        }
        const targetIds = ids.filter((id) => id && id !== keepId);
        if (targetIds.length === 0) return;
        const results = await Promise.allSettled(
          targetIds.map((id) => deleteDoc(doc(db, name, id)))
        );
        for (const r of results) {
          if (r.status === 'fulfilled') deletedDocs += 1;
          else if (!failedCollections.includes(name)) failedCollections.push(name);
        }
      };

      await wipeCollection('attendance', attendance.map((a) => a.id));
      await wipeCollection('leaves', leaves.map((l) => l.id));
      await wipeCollection('overtimes', overtimes.map((o) => o.id));
      await wipeCollection('shiftSwaps', shiftSwaps.map((s) => s.id));
      await wipeCollection('exitClearances', exitClearances.map((e) => e.id));
      await wipeCollection('employeeInventory', employeeInventory.map((entry) => entry.id));
      await wipeCollection('inventoryItems', inventoryItems.map((item) => item.id));
      await wipeCollection('schedules', schedules.map((s) => s.id));
      const docIds = Object.entries(employeeDocuments).flatMap(([uid, kinds]) =>
        (['ktp', 'kk'] as const).filter((k) => Boolean(kinds[k])).map((k) => `${uid}_${k}`)
      );
      await wipeCollection('employeeDocuments', docIds);
      await wipeCollection('employeeContracts', Object.keys(employeeContracts));
      await wipeCollection('contractTemplates', contractTemplates.map((t) => t.id));
      await wipeCollection('employeeProfiles', Object.keys(employeePersonal));
      await wipeCollection('periodIncomes', []);
      await wipeCollection('payrollPayouts', []);
      await wipeCollection('todos', todos.map((t) => t.id));
      await wipeCollection('userPayrollConfigs', Object.keys(userPayrollConfigs));
      await deleteDoc(doc(db, 'payrollSettings', 'global')).catch(() => undefined);
      await deleteDoc(doc(db, 'payrollPublicConfig', 'global')).catch(() => undefined);
      await deleteDoc(doc(db, 'appSettings', 'payroll_config')).catch(() => undefined);
      await deleteDoc(doc(db, 'appSettings', 'todos_data')).catch(() => undefined);
      await wipeCollection(
        'employees',
        employees.map((e) => e.uid),
        currentUser.uid
      );
      if (isBootstrapAdmin) {
        await wipeCollection('admins', [], currentUser.uid);
      }
      try {
        await updateDoc(doc(db, 'employees', currentUser.uid), {
          division: 'HRD',
          role: 'hrd',
          shiftCode: 'REGULER',
          supervisorUid: '',
          active: true,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Abaikan bila dokumen admin sudah sesuai.
      }
    }

    saveStoredJson(LOCAL_DIVISIONS_KEY, []);
    saveStoredJson(LOCAL_DIVISION_SHIFT_RULES_KEY, []);
    saveStoredJson(LOCAL_SHIFT_SWAP_POLICY_KEY, DEFAULT_SHIFT_SWAP_POLICY);
    saveStoredJson(LOCAL_SHIFT_TEMPLATES_KEY, []);
    saveStoredJson(LOCAL_HIDDEN_SHIFT_TEMPLATES_KEY, defaultHidden);
    saveStoredJson(LOCAL_PAYSLIP_COMPONENTS_KEY, []);
    saveStoredJson(LOCAL_USER_PAYROLL_CONFIGS_KEY, {});
    saveStoredJson(LOCAL_EMPLOYEE_CONTRACTS_KEY, {});
    saveStoredJson(LOCAL_CONTRACT_TEMPLATES_KEY, []);
    saveStoredJson(LOCAL_TODOS_KEY, []);
    try {
      localStorage.removeItem(LOCAL_PAYROLL_SETTINGS_KEY);
      sessionStorage.removeItem(LOCAL_PHOTO_KEY);
    } catch {
      // Abaikan storage yang tidak tersedia.
    }

    setDivisions([]);
    setDivisionShiftRules([]);
    setShiftSwapDisabledDivisions([]);
    persistShiftTemplates([]);
    setHiddenShiftCodes(defaultHidden);
    void syncShiftConfigToFirestore(
      {
        divisions: [],
        divisionShiftRules: [],
        customShiftTemplates: [],
        hiddenShiftCodes: defaultHidden,
      },
      currentUser.name
    );
    setPayslipComponents([]);
    setPayrollSettings(DEFAULT_PAYROLL_SETTINGS);
    setUserPayrollConfigs({});
    setEmployeeContracts({});
    setContractTemplates([]);
    setTodos([]);
    setLocalPhotos({});
    setAttendance([]);
    setLeaves([]);
    setOvertimes([]);
    setShiftSwaps([]);
    setExitClearances([]);
    setInventoryItems([]);
    setEmployeeInventory([]);
    setSchedules([]);
    setEmployeeDocuments({});
    setEmployeePersonal({});
    setEmployees((prev) =>
      prev
        .filter((e) => e.uid === currentUser.uid)
        .map((e) => ({
          ...e,
          division: 'HRD',
          role: 'hrd',
          shiftCode: 'REGULER',
          supervisorUid: '',
          active: true,
        }))
    );

    if (failedCollections.length > 0) {
      return {
        ok: false,
        deletedDocs,
        error: `Sebagian data (${failedCollections.join(', ')}) belum terhapus oleh kebijakan RLS (pastikan login sebagai Bootstrap Admin).`,
      };
    }
    return { ok: true, deletedDocs };
  };

  const approvedLeaveFor = useCallback(
    (uid: string, isoDate: string) => findApprovedLeaveOnDate(leaves, uid, isoDate),
    [leaves]
  );

  const currentLeaveToday = useMemo(
    () => (currentUser ? findApprovedLeaveOnDate(leaves, currentUser.uid, wibNow.isoDate) : null),
    [currentUser, leaves, wibNow.isoDate]
  );

  const currentUserDocumentVerification = useMemo(() => {
    if (!currentUser) return null;
    return evaluateEmployeeDocumentVerification({
      documents: employeeDocuments[currentUser.uid],
      meta: employeeDocumentMeta[currentUser.uid],
    });
  }, [currentUser, employeeDocuments, employeeDocumentMeta]);

  const todayAttendanceAvailability = useMemo(() => {
    if (!currentUser) return null;
    const todayAttendance = findActiveAttendanceForDate({
      uid: currentUser.uid,
      isoDate: wibNow.isoDate,
      attendance,
      divisionShiftRules: effectiveDivisionShiftRules,
    });
    return evaluateAttendanceAvailability({
      uid: currentUser.uid,
      division: currentUser.division,
      isoDate: wibNow.isoDate,
      timeFull: wibNow.timeFull,
      schedules,
      divisionShiftRules: effectiveDivisionShiftRules,
      todayAttendance,
      approvedLeave: currentLeaveToday,
      active: currentUser.active !== false,
      documentVerification: currentUserDocumentVerification,
      attendanceExempt: currentUser.attendanceExempt === true,
    });
  }, [
    currentUser,
    attendance,
    wibNow.isoDate,
    wibNow.timeFull,
    schedules,
    effectiveDivisionShiftRules,
    currentLeaveToday,
    currentUserDocumentVerification,
  ]);

  // Input Todo List oleh Supervisor / Admin
  const addTodoTask: HrisContextValue['addTodoTask'] = async (taskInput) => {
    if (!currentUser || (currentUser.role !== 'hrd' && currentUser.role !== 'supervisor')) {
      throw new Error('Hanya Admin HRD atau Supervisor yang dapat membuat tugas.');
    }
    const assignee = employees.find((e) => e.uid === taskInput.assignedToUid);
    const nowWib = getWibComponents(new Date());
    const id = `todo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const supervisorUid = assignee?.supervisorUid ?? '';
    const newTask: TodoTask = {
      ...taskInput,
      title: sanitizeString(taskInput.title, 140),
      description: sanitizeString(taskInput.description, 1000),
      assignedToName: sanitizeString(taskInput.assignedToName, 100),
      assignedByUid: currentUser.uid,
      assignedByName: sanitizeString(currentUser.name, 100),
      assignedByRole: currentUser.role,
      supervisorUid,
      id,
      status: 'Belum Dikerjakan',
      createdAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };
    if (!isFirebaseSynced) {
      setTodos((prev) => {
        const next = [newTask, ...prev];
        saveStoredJson(LOCAL_TODOS_KEY, next);
        return next;
      });
      return;
    }
    await setDoc(doc(db, 'todos', id), {
      ...JSON.parse(JSON.stringify(newTask)),
      createdAtServer: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  };

  // Karyawan Mengirim Laporan Todo List
  const submitTodoReport: HrisContextValue['submitTodoReport'] = async (taskId, report) => {
    if (!currentUser) throw new Error('Sesi tidak aktif.');
    const target = todos.find((t) => t.id === taskId);
    if (!target) throw new Error('Tugas tidak ditemukan.');
    if (target.assignedToUid !== currentUser.uid && currentUser.role !== 'hrd') {
      throw new Error('Anda tidak berhak mengirim laporan untuk tugas ini.');
    }
    const nowWib = getWibComponents(new Date());
    let finalPhotoUrl = report.photoUrl;
    let finalDocumentUrl = report.documentUrl;

    if (finalPhotoUrl && !safeTodoMediaUrl(finalPhotoUrl, 'image')) {
      throw new Error('Format gambar laporan tidak valid.');
    }
    if (finalDocumentUrl && !safeTodoMediaUrl(finalDocumentUrl, 'document')) {
      throw new Error('Format dokumen laporan tidak diizinkan.');
    }

    if (isR2StorageConfigured()) {
      const uid = currentUser.uid || '';
      if (finalPhotoUrl && finalPhotoUrl.startsWith('data:')) {
        try {
          const key = buildR2ObjectKey(
            'todos',
            uid,
            `${taskId}_photo_${Date.now()}_${report.photoName || 'foto.jpg'}`
          );
          finalPhotoUrl = await uploadDataUrlToR2(finalPhotoUrl, key);
        } catch (err) {
          console.warn('Upload foto tugas ke Cloudflare R2 gagal, memakai data lokal:', err);
        }
      }
      if (finalDocumentUrl && finalDocumentUrl.startsWith('data:')) {
        try {
          const key = buildR2ObjectKey(
            'todos',
            uid,
            `${taskId}_doc_${Date.now()}_${report.documentName || 'dokumen'}`
          );
          finalDocumentUrl = await uploadDataUrlToR2(finalDocumentUrl, key);
        } catch (err) {
          console.warn('Upload dokumen tugas ke Cloudflare R2 gagal, memakai data lokal:', err);
        }
      }
    }

    const reportPatch = {
      status: 'Menunggu Review' as TodoStatus,
      reportText: sanitizeString(report.text ?? target.reportText ?? '', 2000),
      reportPhotoName: sanitizeString(report.photoName ?? target.reportPhotoName ?? '', 180),
      reportPhotoUrl: finalPhotoUrl ?? target.reportPhotoUrl ?? '',
      reportDocumentName: sanitizeString(report.documentName ?? target.reportDocumentName ?? '', 180),
      reportDocumentUrl: finalDocumentUrl ?? target.reportDocumentUrl ?? '',
      submittedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
    };

    if (!isFirebaseSynced) {
      setTodos((prev) => {
        const next = prev.map((t) => (t.id === taskId ? { ...t, ...reportPatch } : t));
        saveStoredJson(LOCAL_TODOS_KEY, next);
        return next;
      });
      return;
    }
    await updateDoc(doc(db, 'todos', taskId), {
      ...reportPatch,
      updatedAt: serverTimestamp(),
    });
  };

  // Supervisor / Admin Mereview Tugas Todo List
  const reviewTodoTask: HrisContextValue['reviewTodoTask'] = async (taskId, status, notes) => {
    if (!currentUser) return;
    if (currentUser.role !== 'hrd' && currentUser.role !== 'supervisor') return;
    const nowWib = getWibComponents(new Date());
    const target = todos.find((t) => t.id === taskId);
    // Bukti gambar dihapus permanen setelah tugas di-ACC (Selesai).
    // Status Ditolak menyimpan foto agar karyawan bisa meninjau dan memperbaiki.
    const photoToPurge =
      status === 'Selesai' && target?.reportPhotoUrl ? target.reportPhotoUrl : '';
    const reviewPatch = {
      status,
      reviewNotes: sanitizeString(notes ?? '', 1000),
      reviewedBy: sanitizeString(`${currentUser.name} (${currentUser.role})`, 120),
      reviewedAt: `${nowWib.isoDate} ${nowWib.timeShort} WIB`,
      ...(photoToPurge ? { reportPhotoUrl: '' } : {}),
    };
    if (!isFirebaseSynced) {
      setTodos((prev) => {
        const next = prev.map((t) => (t.id === taskId ? { ...t, ...reviewPatch } : t));
        saveStoredJson(LOCAL_TODOS_KEY, next);
        return next;
      });
      if (photoToPurge) await Promise.allSettled([purgeMediaFile(photoToPurge)]);
      return;
    }
    await updateDoc(doc(db, 'todos', taskId), {
      ...reviewPatch,
      updatedAt: serverTimestamp(),
    });
    if (photoToPurge) await Promise.allSettled([purgeMediaFile(photoToPurge)]);
  };

  // Hapus satu atau beberapa tugas Todo List oleh HRD / Supervisor
  const deleteTodoTasks: HrisContextValue['deleteTodoTasks'] = async (taskIds) => {
    if (!currentUser) return { ok: false, error: 'Sesi tidak aktif.', deleted: 0 };
    if (currentUser.role !== 'hrd' && currentUser.role !== 'supervisor') {
      return { ok: false, error: 'Hanya HRD atau Supervisor yang dapat menghapus tugas.', deleted: 0 };
    }
    const idSet = new Set(taskIds);
    const targets = todos.filter((t) => idSet.has(t.id));
    if (targets.length === 0) {
      return { ok: false, error: 'Tugas tidak ditemukan.', deleted: 0 };
    }
    if (currentUser.role === 'supervisor') {
      const unauthorized = targets.some((target) => {
        const assignee = employees.find((e) => e.uid === target.assignedToUid);
        return !(
          target.assignedByUid === currentUser.uid ||
          target.assignedToUid === currentUser.uid ||
          assignee?.supervisorUid === currentUser.uid ||
          target.assignedToDivision === currentUser.division
        );
      });
      if (unauthorized) {
        return { ok: false, error: 'Tidak dapat menghapus tugas di luar tim Anda.', deleted: 0 };
      }
    }
    const removeIds = new Set(targets.map((t) => t.id));
    if (isFirebaseSynced) {
      await Promise.all(targets.map((t) => deleteDoc(doc(db, 'todos', t.id))));
    }
    setTodos((prev) => {
      const next = prev.filter((t) => !removeIds.has(t.id));
      saveStoredJson(LOCAL_TODOS_KEY, next);
      return next;
    });
    return { ok: true, deleted: targets.length };
  };

  const migrateExistingMediaToStorage: HrisContextValue['migrateExistingMediaToStorage'] = async (
    onProgress
  ) => {
    if (!currentUser || currentUser.role !== 'hrd') {
      return { ok: false, migrated: 0, skipped: 0, failed: 0, error: 'Hanya Admin HRD yang dapat menjalankan migrasi.' };
    }
    if (!isR2StorageConfigured()) {
      return {
        ok: false,
        migrated: 0,
        skipped: 0,
        failed: 0,
        error: 'VITE_R2_GATEWAY_URL belum dikonfigurasi.',
      };
    }

    let migrated = 0;
    let skipped = 0;
    let failed = 0;

    // Ekstensi R2 harus mengikuti MIME data URL. Sebelumnya semua berkas dinamai .jpg,
    // sehingga scan yang tersimpan sebagai `data:image/svg+xml` (placeholder demo) ikut
    // diunggah sebagai .jpg padahal isinya SVG.
    const r2ExtensionFor = (dataUrl: string, fallback: string): string => {
      const match = /^data:image\/([a-z0-9.+-]+);base64,/i.exec(dataUrl);
      const subtype = (match?.[1] ?? '').toLowerCase();
      if (subtype === 'jpeg' || subtype === 'jpg') return 'jpg';
      if (/^[a-z0-9]{2,5}$/.test(subtype)) return subtype;
      return fallback;
    };

    // 1. Foto Profil Karyawan
    for (const emp of employees) {
      if (!emp.photoUrl) continue;
      if (!emp.photoUrl.startsWith('data:image/')) {
        skipped++;
        continue;
      }
      onProgress?.(`Mengunggah foto profil ${emp.name}...`);
      try {
        const nextUrl = await uploadDataUrlToR2(
          emp.photoUrl,
          buildR2ObjectKey('profiles', emp.uid, `avatar_${Date.now()}.${r2ExtensionFor(emp.photoUrl, 'jpg')}`)
        );
        if (isFirebaseSynced) {
          await updateDoc(doc(db, 'employees', emp.uid), {
            photoUrl: nextUrl,
            updatedAt: serverTimestamp(),
          });
        } else {
          setEmployees((prev) =>
            prev.map((e) => (e.uid === emp.uid ? { ...e, photoUrl: nextUrl } : e))
          );
        }
        migrated++;
      } catch {
        failed++;
      }
    }

    // 2. Dokumen Karyawan (KTP & KK)
    for (const [uid, kinds] of Object.entries(employeeDocuments)) {
      const emp = employees.find((e) => e.uid === uid);
      const nik = emp?.nik || uid;
      for (const kind of ['ktp', 'kk'] as const) {
        const val = kinds?.[kind];
        if (!val) continue;
        if (!val.startsWith('data:image/')) {
          skipped++;
          continue;
        }
        onProgress?.(`Mengunggah ${kind.toUpperCase()} ${emp?.name ?? nik}...`);
        try {
          const nextUrl = await uploadDataUrlToR2(
            val,
            buildR2ObjectKey('documents', uid, `${kind}_${Date.now()}.${r2ExtensionFor(val, 'jpg')}`)
          );
          if (isFirebaseSynced) {
            await setDoc(doc(db, 'employeeDocuments', `${uid}_${kind}`), {
              uid,
              kind,
              dataUrl: nextUrl,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          applyEmployeeDocument(uid, kind, nextUrl);
          migrated++;
        } catch {
          failed++;
        }
      }
    }

    // 3. Foto Presensi Masuk & Pulang
    for (const rec of attendance) {
      const hasInData = Boolean(rec.clockInPhotoUrl?.startsWith('data:image/'));
      const hasOutData = Boolean(rec.clockOutPhotoUrl?.startsWith('data:image/'));
      if (!hasInData && !hasOutData) {
        if (rec.clockInPhotoUrl || rec.clockOutPhotoUrl) skipped++;
        continue;
      }

      const updates: Record<string, unknown> = {};
      if (hasInData && rec.clockInPhotoUrl) {
        onProgress?.(`Mengunggah foto absen masuk ${rec.employeeName} (${rec.date})...`);
        try {
          updates.clockInPhotoUrl = await uploadAttendancePhoto(
            rec.clockInPhotoUrl,
            buildR2ObjectKey('attendance', rec.uid, `${rec.date}_in_${Date.now()}.${r2ExtensionFor(rec.clockInPhotoUrl ?? '', 'jpg')}`)
          );
          migrated++;
        } catch {
          failed++;
        }
      }
      if (hasOutData && rec.clockOutPhotoUrl) {
        onProgress?.(`Mengunggah foto absen pulang ${rec.employeeName} (${rec.date})...`);
        try {
          updates.clockOutPhotoUrl = await uploadAttendancePhoto(
            rec.clockOutPhotoUrl,
            buildR2ObjectKey('attendance', rec.uid, `${rec.date}_out_${Date.now()}.${r2ExtensionFor(rec.clockOutPhotoUrl ?? '', 'jpg')}`)
          );
          migrated++;
        } catch {
          failed++;
        }
      }

      if (Object.keys(updates).length > 0) {
        if (isFirebaseSynced) {
          await updateDoc(doc(db, 'attendance', rec.id), {
            ...updates,
            updatedAt: serverTimestamp(),
          });
        } else {
          setAttendance((prev) =>
            prev.map((a) => (a.id === rec.id ? { ...a, ...updates } : a))
          );
        }
      }
    }

    // 4. Lampiran Tugas (Todo)
    let todosChanged = false;
    const nextTodos = [...todos];
    for (let i = 0; i < nextTodos.length; i++) {
      const t = nextTodos[i];
      let updatedTask = t;

      if (t.reportPhotoUrl?.startsWith('data:')) {
        onProgress?.(`Mengunggah foto tugas "${t.title}"...`);
        try {
          const nextPhoto = await uploadDataUrlToR2(
            t.reportPhotoUrl,
            buildR2ObjectKey(
              'todos',
              t.assignedToUid,
              `${t.id}_photo_${Date.now()}_${t.reportPhotoName || 'foto.jpg'}`
            )
          );
          updatedTask = { ...updatedTask, reportPhotoUrl: nextPhoto };
          if (isFirebaseSynced) {
            await updateDoc(doc(db, 'todos', t.id), { reportPhotoUrl: nextPhoto });
          }
          todosChanged = true;
          migrated++;
        } catch {
          failed++;
        }
      }
      if (updatedTask.reportDocumentUrl?.startsWith('data:')) {
        onProgress?.(`Mengunggah dokumen tugas "${t.title}"...`);
        try {
          const nextDoc = await uploadDataUrlToR2(
            updatedTask.reportDocumentUrl,
            buildR2ObjectKey(
              'todos',
              t.assignedToUid,
              `${t.id}_doc_${Date.now()}_${updatedTask.reportDocumentName || 'dokumen'}`
            )
          );
          updatedTask = { ...updatedTask, reportDocumentUrl: nextDoc };
          if (isFirebaseSynced) {
            await updateDoc(doc(db, 'todos', t.id), { reportDocumentUrl: nextDoc });
          }
          todosChanged = true;
          migrated++;
        } catch {
          failed++;
        }
      }
      nextTodos[i] = updatedTask;
    }

    if (todosChanged) {
      setTodos(nextTodos);
      saveStoredJson(LOCAL_TODOS_KEY, nextTodos);
    }

    onProgress?.('Migrasi selesai.');
    return { ok: true, migrated, skipped, failed };
  };

  const value: HrisContextValue = {
    authReady,
    firebaseUser,
    isFirebaseSynced,
    needsEmailVerification: Boolean(firebaseUser && !firebaseUser.emailVerified),
    accountDisabledNotice,
    employees: employeesView,
    currentUser,
    attendance,
    leaves,
    overtimes,
    shiftSwaps,
    exitClearances,
    inventoryItems,
    employeeInventory,
    schedules,
    localPhotos,
    wibNow,
    theme,
    setTheme,
    toggleTheme,
    starDensity,
    setStarDensity,
    cardOpacity,
    setCardOpacity,
    glassBlur,
    setGlassBlur,
    bgStrength,
    setBgStrength,
    loginWithEmail,
    loginWithGoogle,
    sendResetPassword,
    resendVerificationEmail,
    refreshAuthUser,
    changePassword,
    resetUserPassword,
    isPasswordRecovery,
    completePasswordRecovery,
    logout,
    canReview,
    addEmployeeByHrd,
    updateEmployeeProfile,
    employeeDocuments,
    employeeDocumentMeta,
    currentUserDocumentVerification,
    saveEmployeeDocument,
    validateEmployeeDocument,
    deleteEmployeeDocument,
    signContract,
    resetContractSignature,
    employeeContracts,
    saveEmployeeContractDocument,
    setContractSignedScan,
    submitMyContractScan,
    reviewContractScan,
    contractTemplates,
    saveContractTemplate,
    deleteContractTemplate,
    assignContractTemplate,
    recordClockIn,
    recordClockOut,
    recordAssistedAttendance,
    submitLeave,
    submitOvertime,
    submitShiftSwap,
    reviewShiftSwapPeer,
    submitExitClearance,
    toggleExitChecklistItem,
    addInventoryItem,
    updateInventoryItem,
    deleteInventoryItem,
    assignEmployeeInventory,
    updateEmployeeInventory,
    deleteEmployeeInventory,
    setExitAssetStatus,
    togglePatrolComplete,
    reviewLeave,
    reviewOvertime,
    reviewShiftSwap,
    reviewExitClearance,
    todos,
    deleteTodoTasks,
    migrateExistingMediaToStorage,
    divisions,
    addDivision,
    deleteDivision,
    clearAllDivisions,
    divisionShiftRules: effectiveDivisionShiftRules,
    shiftSwapDisabledDivisions,
    isDivisionShiftSwapAllowed: isDivisionShiftSwapAllowedFn,
    setDivisionShiftSwapAllowed,
    updateDivisionShiftRule,
    shiftTemplates: allShiftTemplates(),
    shiftTemplateFor,
    hiddenShiftTemplates: hiddenShiftTemplates(),
    hiddenShiftCodes,
    addShiftTemplate,
    updateShiftTemplate,
    deleteShiftTemplate,
    permanentDeleteShiftTemplate,
    restoreShiftTemplate,
    saveCustomDivisionSession,
    saveShiftRoster,
    deleteScheduleEntry,
    payslipComponents,
    addPayslipComponent,
    updatePayslipComponent,
    deletePayslipComponent,
    payrollSettings,
    updatePayrollSettings,
    userPayrollConfigs,
    updateUserPayrollConfig,
    resetAllDataKeepAdminOnly,
    approvedLeaveFor,
    currentLeaveToday,
    todayAttendanceAvailability,
    attendanceLocation,
    saveAttendanceLocation,
    resetAttendanceLocation,
    addTodoTask,
    submitTodoReport,
    reviewTodoTask,
    validateAttendance,
    updateLeaveQuota,
    toggleEmployeeActive,
    deleteEmployee,
  };

  return <HrisContext.Provider value={value}>{children}</HrisContext.Provider>;
}

export function useHris() {
  const ctx = useContext(HrisContext);
  if (!ctx) throw new Error('useHris must be used within HrisProvider');
  return ctx;
}
