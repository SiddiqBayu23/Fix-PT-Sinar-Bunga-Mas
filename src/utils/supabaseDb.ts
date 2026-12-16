import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import type { InvoiceSettings } from '../types/hris';
import { SHIFT_TEMPLATES } from './hrisLogic';
import {
  MEDIA_MAX_BYTES,
  MEDIA_MAX_DATA_URL_CHARS,
  MEDIA_MAX_LABEL,
  estimateDataUrlBytes,
} from './mediaCompression';
import { dbErrorMessage, describeDbFailure } from './dbErrors';

function assertPermanentMediaWithinLimit(value: unknown, label: string): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length > MEDIA_MAX_DATA_URL_CHARS) {
    throw new Error(`${label} melebihi batas maksimal ${MEDIA_MAX_LABEL}.`);
  }
  if (trimmed.startsWith('data:') && estimateDataUrlBytes(trimmed) > MEDIA_MAX_BYTES) {
    throw new Error(`${label} melebihi batas maksimal ${MEDIA_MAX_LABEL}.`);
  }
  return trimmed;
}

export interface DocRef {
  __kind: 'doc';
  col: string;
  id: string;
}

export interface ColRef {
  __kind: 'col';
  col: string;
}

export interface WhereFilter {
  field: string;
  op: '==' | '!=' | 'in';
  value: unknown;
}

export interface QueryRef {
  __kind: 'query';
  col: string;
  filters: WhereFilter[];
}

export interface DocSnapshot {
  id: string;
  exists: () => boolean;
  data: () => Record<string, any> | undefined;
}

export interface QuerySnapshot {
  docs: DocSnapshot[];
  empty: boolean;
  size: number;
  forEach: (cb: (d: DocSnapshot) => void) => void;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  // Pesan asli diteruskan lewat describeDbFailure (tabel/kolom yang belum ada
  // mengarahkan pengguna ke migrasi SQL) supaya tidak berhenti di "Operasi
  // database gagal" tanpa sebab.
  console.error('Supabase DB Error:', operationType, path, dbErrorMessage(error));
  throw new Error(describeDbFailure(error));
}

export const db = { __supabase: true } as const;

export function doc(_db: unknown, col: string, id: string): DocRef {
  return { __kind: 'doc', col, id };
}

export function collection(_db: unknown, col: string): ColRef {
  return { __kind: 'col', col };
}

export function where(field: string, op: '==' | '!=' | 'in', value: unknown): WhereFilter {
  return { field, op, value };
}

export function query(colRef: ColRef, ...filters: WhereFilter[]): QueryRef {
  return { __kind: 'query', col: colRef.col, filters };
}

export function serverTimestamp(): string {
  return new Date().toISOString();
}

function requireClient() {
  if (!supabase) {
    throw new Error(
      'Supabase belum dikonfigurasi. Periksa VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}

function makeDocSnap(id: string, row: Record<string, unknown> | null): DocSnapshot {
  return {
    id,
    exists: () => row !== null,
    data: () => (row ? { ...row } : undefined),
  };
}

function makeQuerySnap(rows: Array<{ id: string; data: Record<string, unknown> }>): QuerySnapshot {
  const docs = rows.map((r) => makeDocSnap(r.id, r.data));
  return {
    docs,
    empty: docs.length === 0,
    size: docs.length,
    forEach: (cb) => docs.forEach(cb),
  };
}

// Cache division id <-> name
let divisionIdToName = new Map<string, string>([
  ['div-hrd', 'HRD'],
  ['div-sec', 'Security'],
  ['div-cs', 'Cleaning Service'],
  ['div-ops', 'Operasional'],
  ['div-fin', 'Keuangan'],
]);
let divisionNameToId = new Map<string, string>([
  ['HRD', 'div-hrd'],
  ['Security', 'div-sec'],
  ['Cleaning Service', 'div-cs'],
  ['Operasional', 'div-ops'],
  ['Keuangan', 'div-fin'],
]);

/**
 * `getDoc`/`getDocs` memanggil refresh ini sebelum setiap query (≈40 query per
 * wave listener), sehingga tanpa TTL tabel `divisions` diambil ulang puluhan kali
 * per kunjungan. Umur cache 5 menit + dedupe in-flight membuat seluruh wave
 * berbagi satu request; penulisan divisi memakai `refreshDivisionCache(true)`.
 */
const DIVISION_CACHE_TTL_MS = 5 * 60_000;
let divisionCacheLoadedAt = 0;
let divisionCacheInflight: Promise<void> | null = null;

async function refreshDivisionCache(force = false): Promise<void> {
  const fresh = divisionCacheLoadedAt !== 0 && Date.now() - divisionCacheLoadedAt < DIVISION_CACHE_TTL_MS;
  if (!force && fresh) return;
  if (divisionCacheInflight) return divisionCacheInflight;

  divisionCacheInflight = (async () => {
    const client = requireClient();
    const { data } = await client.from('divisions').select('id, name');
    // `data` null berarti request gagal (RLS/jaringan): jangan distempel, biar
    // percobaan berikutnya mengulang tanpa mengubah perilaku lama (error diabaikan).
    if (data) {
      if (data.length > 0) {
        divisionIdToName = new Map(data.map((d) => [String(d.id), String(d.name)]));
        divisionNameToId = new Map(data.map((d) => [String(d.name), String(d.id)]));
      }
      divisionCacheLoadedAt = Date.now();
    }
  })();

  try {
    await divisionCacheInflight;
  } finally {
    divisionCacheInflight = null;
  }
}

function divisionSlug(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28);
  return `div-${base || 'custom'}`;
}

async function resolveDivisionId(nameOrId: string): Promise<string> {
  const clean = (nameOrId || 'Operasional').trim();
  if (divisionIdToName.has(clean)) return clean;
  if (divisionNameToId.has(clean)) return divisionNameToId.get(clean)!;
  await refreshDivisionCache(true);
  if (divisionNameToId.has(clean)) return divisionNameToId.get(clean)!;
  const slug = divisionSlug(clean);
  const client = requireClient();
  await client
    .from('divisions')
    .upsert({ id: slug, name: clean, allow_shift_swap: true, is_active: true }, { onConflict: 'name' });
  await refreshDivisionCache(true);
  return divisionNameToId.get(clean) ?? slug;
}

function resolveDivisionName(idOrName: string | null | undefined): string {
  if (!idOrName) return 'Operasional';
  return divisionIdToName.get(idOrName) ?? idOrName;
}

function nullIfEmpty(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
}

function emptyIfNull(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Converts `"YYYY-MM-DD HH:mm WIB"` or ISO string to valid TIMESTAMPTZ string (or null). */
function wibStampToIso(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const trimmed = v.trim();
  if (!trimmed) return null;
  const wibMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*(?:WIB)?$/i);
  if (wibMatch) {
    const sec = wibMatch[3] ?? '00';
    return `${wibMatch[1]}T${wibMatch[2]}:${sec}+07:00`;
  }
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString();
  }
  return null;
}

/** Converts PostgreSQL TIMESTAMPTZ string back to `"YYYY-MM-DD HH:mm WIB"`. */
function isoToWibStamp(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) return '';
  const parsed = Date.parse(v);
  if (Number.isNaN(parsed)) return v.trim();
  const wibMs = parsed + 7 * 3600_000;
  const d = new Date(wibMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())} WIB`;
}

function normalizeTimeStr(v: unknown): string {
  if (typeof v !== 'string') return '';
  const trimmed = v.trim();
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  return trimmed;
}

// ============================================================================
// ROW MAPPERS (PostgreSQL snake_case <-> App camelCase)
// ============================================================================

function mapEmployeeFromDb(r: Record<string, unknown>): Record<string, unknown> {
  return {
    uid: r.uid,
    nik: r.nik,
    name: r.name,
    email: r.email,
    phone: emptyIfNull(r.phone),
    address: emptyIfNull(r.address),
    position: r.position,
    division: resolveDivisionName(r.division_id as string),
    role: r.role,
    supervisorUid: emptyIfNull(r.supervisor_uid),
    shiftCode: r.shift_code,
    joinDate: r.join_date,
    contractType: r.contract_type,
    contractEnd: r.contract_end,
    contractSigned: Boolean(r.contract_signed),
    contractSignedAt: isoToWibStamp(r.contract_signed_at),
    baseSalary: num(r.base_salary),
    // Kolom tunjangan lama (pra-komponen). Tetap dibaca supaya tunjangan tidak hilang
    // dari slip pada database yang belum menjalankan migrasi 06.
    positionAllowance: num(r.position_allowance),
    mealTransportAllowance: num(r.meal_transport_allowance),
    leaveQuota: num(r.leave_quota, 12),
    photoUrl: emptyIfNull(r.photo_url),
    active: r.is_active !== false,
    attendanceExempt: r.attendance_exempt === true,
  };
}

async function mapEmployeeToDb(d: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if ('uid' in d) out.uid = d.uid;
  if ('nik' in d) out.nik = d.nik;
  if ('name' in d) out.name = d.name;
  if ('email' in d) out.email = d.email;
  if ('phone' in d) out.phone = d.phone ?? '';
  if ('address' in d) out.address = d.address ?? '';
  if ('position' in d) out.position = d.position;
  if ('division' in d && typeof d.division === 'string') {
    out.division_id = await resolveDivisionId(d.division);
  }
  if ('role' in d) out.role = d.role;
  if ('supervisorUid' in d) out.supervisor_uid = nullIfEmpty(d.supervisorUid);
  if ('shiftCode' in d) out.shift_code = d.shiftCode;
  if ('joinDate' in d) out.join_date = d.joinDate;
  if ('contractType' in d) out.contract_type = d.contractType;
  if ('contractEnd' in d) out.contract_end = d.contractEnd;
  if ('contractSigned' in d) out.contract_signed = Boolean(d.contractSigned);
  if ('contractSignedAt' in d) out.contract_signed_at = wibStampToIso(d.contractSignedAt);
  if ('baseSalary' in d) out.base_salary = num(d.baseSalary);
  if ('leaveQuota' in d) out.leave_quota = num(d.leaveQuota, 12);
  if ('photoUrl' in d) out.photo_url = assertPermanentMediaWithinLimit(d.photoUrl, 'Foto profil');
  if ('active' in d) out.is_active = Boolean(d.active);
  if ('attendanceExempt' in d) out.attendance_exempt = Boolean(d.attendanceExempt);
  return out;
}

function mapProfileFromDb(r: Record<string, unknown>): Record<string, unknown> {
  return {
    uid: r.uid,
    ktpNumber: emptyIfNull(r.ktp_number),
    kkNumber: emptyIfNull(r.kk_number),
    fullNameKtp: emptyIfNull(r.full_name_ktp),
    birthPlace: emptyIfNull(r.birth_place),
    birthDate: emptyIfNull(r.birth_date),
    ktpAddress: emptyIfNull(r.ktp_address),
    gender: emptyIfNull(r.gender),
    motherName: emptyIfNull(r.mother_name),
    workRegion: emptyIfNull(r.work_region),
    projectName: emptyIfNull(r.project_name),
    maritalStatus: emptyIfNull(r.marital_status),
    childrenCount:
      r.children_count === null || r.children_count === undefined ? null : num(r.children_count),
    dependentsOthers: num(r.dependents_others),
    familyVerifiedAt: isoToWibStamp(r.family_verified_at),
    ptkpScheme: emptyIfNull(r.ptkp_scheme) || 'otomatis',
    taxEmploymentStatus: emptyIfNull(r.tax_employment_status) || 'tetap',
    bankName: emptyIfNull(r.bank_name),
    bankAccountNumber: emptyIfNull(r.bank_account_number),
    bankAccountName: emptyIfNull(r.bank_account_name),
    emergencyContactName: emptyIfNull(r.emergency_contact_name),
    emergencyContactPhone: emptyIfNull(r.emergency_contact_phone),
    lastEducation: emptyIfNull(r.last_education),
    ptkpStatus: emptyIfNull(r.ptkp_status),
    npwpNumber: emptyIfNull(r.npwp_number),
    updatedAt: emptyIfNull(r.updated_at),
  };
}

function mapProfileToDb(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('uid' in d) out.uid = d.uid;
  if ('ktpNumber' in d) out.ktp_number = d.ktpNumber ?? '';
  if ('kkNumber' in d) out.kk_number = d.kkNumber ?? '';
  if ('fullNameKtp' in d) out.full_name_ktp = d.fullNameKtp ?? '';
  if ('birthPlace' in d) out.birth_place = d.birthPlace ?? '';
  if ('birthDate' in d) out.birth_date = nullIfEmpty(d.birthDate);
  if ('ktpAddress' in d) out.ktp_address = d.ktpAddress ?? '';
  if ('gender' in d) out.gender = d.gender ?? '';
  if ('motherName' in d) out.mother_name = d.motherName ?? '';
  if ('workRegion' in d) out.work_region = d.workRegion ?? '';
  if ('projectName' in d) out.project_name = d.projectName ?? '';
  if ('maritalStatus' in d) out.marital_status = d.maritalStatus ?? '';
  if ('childrenCount' in d) {
    out.children_count =
      d.childrenCount === null || d.childrenCount === '' || d.childrenCount === undefined
        ? null
        : num(d.childrenCount);
  }
  if ('dependentsOthers' in d) out.dependents_others = num(d.dependentsOthers);
  if ('familyVerifiedAt' in d) out.family_verified_at = wibStampToIso(d.familyVerifiedAt);
  if ('ptkpScheme' in d) out.ptkp_scheme = d.ptkpScheme ?? 'otomatis';
  if ('taxEmploymentStatus' in d) out.tax_employment_status = d.taxEmploymentStatus ?? 'tetap';
  if ('bankName' in d) out.bank_name = d.bankName ?? '';
  if ('bankAccountNumber' in d) out.bank_account_number = d.bankAccountNumber ?? '';
  if ('bankAccountName' in d) out.bank_account_name = d.bankAccountName ?? '';
  if ('emergencyContactName' in d) out.emergency_contact_name = d.emergencyContactName ?? '';
  if ('emergencyContactPhone' in d) out.emergency_contact_phone = d.emergencyContactPhone ?? '';
  if ('lastEducation' in d) out.last_education = d.lastEducation ?? '';
  if ('ptkpStatus' in d) out.ptkp_status = d.ptkpStatus ?? '';
  if ('npwpNumber' in d) out.npwp_number = d.npwpNumber ?? '';
  return out;
}

function mapAttendanceFromDb(r: Record<string, unknown>): Record<string, unknown> {
  const emp = (r.employees as Record<string, unknown> | null) ?? null;
  const divName = emp?.division_id ? resolveDivisionName(emp.division_id as string) : 'Operasional';
  return {
    id: r.id,
    uid: r.employee_uid,
    nik: emp?.nik ?? '',
    employeeName: emp?.name ?? '',
    division: divName,
    date: r.attendance_date,
    shiftCode: r.shift_code,
    supervisorUid: emptyIfNull(r.supervisor_uid),
    clockInTime: normalizeTimeStr(r.clock_in_time),
    clockInPhotoVerified: Boolean(r.clock_in_photo_verified),
    clockInPhotoUrl: emptyIfNull(r.clock_in_photo_url),
    clockInLat: num(r.clock_in_lat),
    clockInLng: num(r.clock_in_lng),
    clockInAddress: emptyIfNull(r.clock_in_address),
    clockInDistanceMeters: num(r.clock_in_distance_meters),
    lateMinutes: num(r.late_minutes),
    clockOutTime: normalizeTimeStr(r.clock_out_time),
    clockOutPhotoVerified: Boolean(r.clock_out_photo_verified),
    clockOutPhotoUrl: emptyIfNull(r.clock_out_photo_url),
    clockOutLat: num(r.clock_out_lat),
    clockOutLng: num(r.clock_out_lng),
    clockOutAddress: emptyIfNull(r.clock_out_address),
    workMinutes: num(r.work_minutes),
    status: r.status,
    adminValidationStatus: r.admin_validation_status ?? 'Menunggu',
    adminValidationNotes: emptyIfNull(r.admin_validation_notes),
    validatedBy: emptyIfNull(r.validated_by),
    validatedAt: isoToWibStamp(r.validated_at),
  };
}

function mapAttendanceToDb(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('id' in d) out.id = d.id;
  if ('uid' in d) out.employee_uid = d.uid;
  if ('date' in d) out.attendance_date = d.date;
  if ('shiftCode' in d) out.shift_code = d.shiftCode;
  if ('supervisorUid' in d) out.supervisor_uid = nullIfEmpty(d.supervisorUid);
  if ('clockInTime' in d) out.clock_in_time = d.clockInTime;
  if ('clockInPhotoVerified' in d) out.clock_in_photo_verified = Boolean(d.clockInPhotoVerified);
  if ('clockInPhotoUrl' in d) out.clock_in_photo_url = d.clockInPhotoUrl ?? '';
  if ('clockInLat' in d) out.clock_in_lat = num(d.clockInLat);
  if ('clockInLng' in d) out.clock_in_lng = num(d.clockInLng);
  if ('clockInAddress' in d) out.clock_in_address = d.clockInAddress ?? '';
  if ('clockInDistanceMeters' in d) out.clock_in_distance_meters = num(d.clockInDistanceMeters);
  if ('lateMinutes' in d) out.late_minutes = num(d.lateMinutes);
  if ('clockOutTime' in d) out.clock_out_time = nullIfEmpty(d.clockOutTime);
  if ('clockOutPhotoVerified' in d) out.clock_out_photo_verified = Boolean(d.clockOutPhotoVerified);
  if ('clockOutPhotoUrl' in d) out.clock_out_photo_url = d.clockOutPhotoUrl ?? '';
  if ('clockOutLat' in d) out.clock_out_lat = d.clockOutLat === undefined ? null : num(d.clockOutLat);
  if ('clockOutLng' in d) out.clock_out_lng = d.clockOutLng === undefined ? null : num(d.clockOutLng);
  if ('clockOutAddress' in d) out.clock_out_address = d.clockOutAddress ?? '';
  if ('workMinutes' in d) out.work_minutes = num(d.workMinutes);
  if ('status' in d) out.status = d.status;
  if ('adminValidationStatus' in d) out.admin_validation_status = d.adminValidationStatus ?? 'Menunggu';
  if ('adminValidationNotes' in d) out.admin_validation_notes = d.adminValidationNotes ?? '';
  if ('validatedBy' in d) out.validated_by = emptyIfNull(d.validatedBy);
  if ('validatedAt' in d) out.validated_at = wibStampToIso(d.validatedAt);
  return out;
}

function mapScheduleFromDb(r: Record<string, unknown>): Record<string, unknown> {
  const emp = (r.employees as Record<string, unknown> | null) ?? null;
  const rep = (r.replaced_emp as Record<string, unknown> | null) ?? null;
  return {
    id: r.id,
    uid: r.employee_uid,
    nik: emp?.nik ?? '',
    date: r.schedule_date,
    shiftCode: r.shift_code,
    location: r.location,
    notes: emptyIfNull(r.notes),
    patrolCompleted: Boolean(r.patrol_completed),
    supervisorUid: emptyIfNull(r.supervisor_uid),
    isBackup: Boolean(r.is_backup),
    replacedUid: emptyIfNull(r.replaced_uid),
    replacedName: emptyIfNull(rep?.name),
  };
}

function mapScheduleToDb(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('id' in d) out.id = d.id;
  if ('uid' in d) out.employee_uid = d.uid;
  if ('date' in d) out.schedule_date = d.date;
  if ('shiftCode' in d) out.shift_code = d.shiftCode;
  if ('location' in d) out.location = d.location ?? '';
  if ('notes' in d) out.notes = d.notes ?? '';
  if ('patrolCompleted' in d) out.patrol_completed = Boolean(d.patrolCompleted);
  if ('supervisorUid' in d) out.supervisor_uid = nullIfEmpty(d.supervisorUid);
  if ('isBackup' in d) out.is_backup = Boolean(d.isBackup);
  if ('replacedUid' in d) out.replaced_uid = nullIfEmpty(d.replacedUid);
  return out;
}

function mapLeaveFromDb(r: Record<string, unknown>): Record<string, unknown> {
  const emp = (r.employees as Record<string, unknown> | null) ?? null;
  const backupEmp = (r.backup_emp as Record<string, unknown> | null) ?? null;
  return {
    id: r.id,
    uid: r.employee_uid,
    nik: emp?.nik ?? '',
    employeeName: emp?.name ?? '',
    division: emp?.division_id ? resolveDivisionName(emp.division_id as string) : 'Operasional',
    supervisorUid: emptyIfNull(r.supervisor_uid),
    type: r.type,
    startDate: r.start_date,
    endDate: r.end_date,
    days: num(r.days, 1),
    reason: r.reason,
    attachmentUrl: emptyIfNull(r.attachment_url),
    backupUid: emptyIfNull(r.backup_uid),
    backupName: emptyIfNull(backupEmp?.name),
    backupActivated: Boolean(r.backup_activated),
    status: r.status,
    supervisorStatus: emptyIfNull(r.supervisor_status) || undefined,
    supervisorReviewedBy: emptyIfNull(r.supervisor_reviewed_by) || undefined,
    supervisorReviewedAt: isoToWibStamp(r.supervisor_reviewed_at) || undefined,
    hrdStatus: emptyIfNull(r.hrd_status) || undefined,
    hrdReviewedBy: emptyIfNull(r.hrd_reviewed_by) || undefined,
    hrdReviewedAt: isoToWibStamp(r.hrd_reviewed_at) || undefined,
    reviewedBy: emptyIfNull(r.reviewed_by),
    createdLabel: isoToWibStamp(r.created_at) || String(r.created_at ?? '').slice(0, 10),
  };
}

function mapLeaveToDb(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('id' in d) out.id = d.id;
  if ('uid' in d) out.employee_uid = d.uid;
  if ('supervisorUid' in d) out.supervisor_uid = nullIfEmpty(d.supervisorUid);
  if ('type' in d) out.type = d.type;
  if ('startDate' in d) out.start_date = d.startDate;
  if ('endDate' in d) out.end_date = d.endDate;
  if ('days' in d) out.days = num(d.days, 1);
  if ('reason' in d) out.reason = d.reason ?? '';
  if ('attachmentUrl' in d) out.attachment_url = d.attachmentUrl ?? '';
  if ('backupUid' in d) out.backup_uid = nullIfEmpty(d.backupUid);
  if ('backupActivated' in d) out.backup_activated = Boolean(d.backupActivated);
  if ('status' in d) out.status = d.status;
  if ('supervisorStatus' in d) out.supervisor_status = d.supervisorStatus ?? '';
  if ('supervisorReviewedBy' in d) out.supervisor_reviewed_by = d.supervisorReviewedBy ?? '';
  if ('supervisorReviewedAt' in d) out.supervisor_reviewed_at = wibStampToIso(d.supervisorReviewedAt);
  if ('hrdStatus' in d) out.hrd_status = d.hrdStatus ?? '';
  if ('hrdReviewedBy' in d) out.hrd_reviewed_by = d.hrdReviewedBy ?? '';
  if ('hrdReviewedAt' in d) out.hrd_reviewed_at = wibStampToIso(d.hrdReviewedAt);
  if ('reviewedBy' in d) out.reviewed_by = d.reviewedBy ?? '';
  return out;
}

function mapOvertimeFromDb(r: Record<string, unknown>): Record<string, unknown> {
  const emp = (r.employees as Record<string, unknown> | null) ?? null;
  return {
    id: r.id,
    uid: r.employee_uid,
    nik: emp?.nik ?? '',
    employeeName: emp?.name ?? '',
    division: emp?.division_id ? resolveDivisionName(emp.division_id as string) : 'Operasional',
    supervisorUid: emptyIfNull(r.supervisor_uid),
    date: r.overtime_date,
    startTime: String(r.start_time ?? '').slice(0, 5),
    endTime: String(r.end_time ?? '').slice(0, 5),
    hours: num(r.hours),
    estimatedPay: num(r.estimated_pay),
    reason: r.reason,
    status: r.status,
    supervisorStatus: emptyIfNull(r.supervisor_status) || undefined,
    supervisorReviewedBy: emptyIfNull(r.supervisor_reviewed_by) || undefined,
    supervisorReviewedAt: isoToWibStamp(r.supervisor_reviewed_at) || undefined,
    hrdStatus: emptyIfNull(r.hrd_status) || undefined,
    hrdReviewedBy: emptyIfNull(r.hrd_reviewed_by) || undefined,
    hrdReviewedAt: isoToWibStamp(r.hrd_reviewed_at) || undefined,
    reviewedBy: emptyIfNull(r.reviewed_by),
    createdLabel: isoToWibStamp(r.created_at) || String(r.created_at ?? '').slice(0, 10),
  };
}

function mapOvertimeToDb(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('id' in d) out.id = d.id;
  if ('uid' in d) out.employee_uid = d.uid;
  if ('supervisorUid' in d) out.supervisor_uid = nullIfEmpty(d.supervisorUid);
  if ('date' in d) out.overtime_date = d.date;
  if ('startTime' in d) out.start_time = d.startTime;
  if ('endTime' in d) out.end_time = d.endTime;
  if ('hours' in d) out.hours = num(d.hours);
  if ('estimatedPay' in d) out.estimated_pay = num(d.estimatedPay);
  if ('reason' in d) out.reason = d.reason ?? '';
  if ('status' in d) out.status = d.status;
  if ('supervisorStatus' in d) out.supervisor_status = d.supervisorStatus ?? '';
  if ('supervisorReviewedBy' in d) out.supervisor_reviewed_by = d.supervisorReviewedBy ?? '';
  if ('supervisorReviewedAt' in d) out.supervisor_reviewed_at = wibStampToIso(d.supervisorReviewedAt);
  if ('hrdStatus' in d) out.hrd_status = d.hrdStatus ?? '';
  if ('hrdReviewedBy' in d) out.hrd_reviewed_by = d.hrdReviewedBy ?? '';
  if ('hrdReviewedAt' in d) out.hrd_reviewed_at = wibStampToIso(d.hrdReviewedAt);
  if ('reviewedBy' in d) out.reviewed_by = d.reviewedBy ?? '';
  return out;
}

function mapSwapFromDb(r: Record<string, unknown>): Record<string, unknown> {
  const emp = (r.employees as Record<string, unknown> | null) ?? null;
  const targetEmp = (r.target_emp as Record<string, unknown> | null) ?? null;
  return {
    id: r.id,
    uid: r.employee_uid,
    nik: emp?.nik ?? '',
    employeeName: emp?.name ?? '',
    division: emp?.division_id ? resolveDivisionName(emp.division_id as string) : 'Operasional',
    supervisorUid: emptyIfNull(r.supervisor_uid),
    date: r.swap_date,
    fromShift: r.from_shift,
    toShift: r.to_shift,
    targetUid: emptyIfNull(r.target_uid) || undefined,
    targetEmployeeName: emptyIfNull(targetEmp?.name) || undefined,
    targetShiftCode: emptyIfNull(r.target_shift_code) || undefined,
    reason: r.reason,
    peerStatus: r.peer_status ?? 'Menunggu',
    peerReviewedAt: isoToWibStamp(r.peer_reviewed_at) || undefined,
    supervisorStatus: emptyIfNull(r.supervisor_status) || undefined,
    hrdStatus: emptyIfNull(r.hrd_status) || undefined,
    status: r.status,
    reviewedBy: emptyIfNull(r.reviewed_by),
    createdLabel: isoToWibStamp(r.created_at) || String(r.created_at ?? '').slice(0, 10),
  };
}

function mapSwapToDb(d: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if ('id' in d) out.id = d.id;
  if ('uid' in d) out.employee_uid = d.uid;
  if ('supervisorUid' in d) out.supervisor_uid = nullIfEmpty(d.supervisorUid);
  if ('date' in d) out.swap_date = d.date;
  if ('fromShift' in d) out.from_shift = d.fromShift;
  if ('toShift' in d) out.to_shift = d.toShift;
  if ('targetUid' in d) out.target_uid = nullIfEmpty(d.targetUid);
  if ('targetShiftCode' in d) out.target_shift_code = nullIfEmpty(d.targetShiftCode);
  if ('reason' in d) out.reason = d.reason ?? '';
  if ('peerStatus' in d) out.peer_status = d.peerStatus ?? 'Menunggu';
  if ('peerReviewedAt' in d) out.peer_reviewed_at = wibStampToIso(d.peerReviewedAt);
  if ('supervisorStatus' in d) out.supervisor_status = d.supervisorStatus ?? '';
  if ('hrdStatus' in d) out.hrd_status = d.hrdStatus ?? '';
  if ('status' in d) out.status = d.status;
  if ('reviewedBy' in d) out.reviewed_by = d.reviewedBy ?? '';
  return out;
}

/** Baris Supabase diterima sebagai `unknown`; guard ini hanya menerima objek. */
function asDbRow(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function contractScanReviewStatus(
  value: unknown,
  hasScan: boolean
): 'Belum' | 'Menunggu' | 'Valid' | 'Ditolak' {
  const raw = String(value ?? '');
  if (raw === 'Belum' || raw === 'Menunggu' || raw === 'Valid' || raw === 'Ditolak') return raw;
  return hasScan ? 'Menunggu' : 'Belum';
}

function mapContractDocumentFromDb(input: unknown): Record<string, unknown> {
  const row = asDbRow(input);
  const signedScanUrl = emptyIfNull(row.signed_scan_url);
  return {
    uid: row.employee_uid,
    contractNumber: row.contract_number,
    introText: row.intro_text,
    clauses: row.clauses ?? [],
    notes: row.notes ?? '',
    templateId: emptyIfNull(row.template_id),
    templateTitle: emptyIfNull(row.template_title),
    contractType:
      row.contract_type === 'PKO' || row.contract_type === 'PKWTT'
        ? row.contract_type
        : 'PKWT',
    assignedAt: isoToWibStamp(row.assigned_at),
    assignedBy: emptyIfNull(row.assigned_by),
    signatureDataUrl: emptyIfNull(row.signature_data_url),
    consentAt: isoToWibStamp(row.consent_at),
    signedAt: isoToWibStamp(row.signed_at),
    signedScanUrl,
    signedScanUploadedAt: isoToWibStamp(row.signed_scan_uploaded_at),
    signedScanReviewStatus: contractScanReviewStatus(
      row.signed_scan_review_status,
      Boolean(signedScanUrl)
    ),
    signedScanReviewNotes: emptyIfNull(row.signed_scan_review_notes),
    signedScanReviewedBy: emptyIfNull(row.signed_scan_reviewed_by),
    signedScanReviewedAt: isoToWibStamp(row.signed_scan_reviewed_at),
    signedScanUploadedBy: emptyIfNull(row.signed_scan_uploaded_by),
    updatedAt: emptyIfNull(row.updated_at),
  };
}

function mapContractTemplateFromDb(input: unknown): Record<string, unknown> {
  const row = asDbRow(input);
  return {
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    contractType:
      row.contract_type === 'PKO' || row.contract_type === 'PKWTT'
        ? row.contract_type
        : 'PKWT',
    contractNumber: String(row.contract_number ?? ''),
    introText: String(row.intro_text ?? ''),
    clauses: Array.isArray(row.clauses)
      ? row.clauses.filter((c: unknown): c is string => typeof c === 'string')
      : [],
    notes: String(row.notes ?? ''),
    createdBy: emptyIfNull(row.created_by),
    createdAt: isoToWibStamp(row.created_at),
    updatedAt: isoToWibStamp(row.updated_at),
  };
}

// ============================================================================
// CORE OPERATIONS: getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot
// ============================================================================

export async function getDoc(ref: DocRef): Promise<DocSnapshot> {
  const client = requireClient();
  await refreshDivisionCache();

  if (ref.col === 'employees') {
    const { data, error } = await client.from('employees').select('*').eq('uid', ref.id).maybeSingle();
    if (error) throw error;
    return makeDocSnap(ref.id, data ? mapEmployeeFromDb(data) : null);
  }
  if (ref.col === 'employeeProfiles') {
    const { data, error } = await client
      .from('employee_profiles')
      .select('*')
      .eq('uid', ref.id)
      .maybeSingle();
    if (error) throw error;
    return makeDocSnap(ref.id, data ? mapProfileFromDb(data) : null);
  }
  if (ref.col === 'employeeDocuments') {
    const { data, error } = await client
      .from('employee_documents')
      .select('*')
      .eq('id', ref.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return makeDocSnap(ref.id, null);
    return makeDocSnap(ref.id, {
      uid: data.employee_uid,
      kind: data.kind,
      dataUrl: data.file_url,
      validationStatus: data.validation_status,
      validationNotes: data.validation_notes,
      validatedBy: emptyIfNull(data.validated_by),
      validatedAt: isoToWibStamp(data.validated_at),
    });
  }
  if (ref.col === 'employeeContracts') {
    const { data, error } = await client
      .from('employee_contracts')
      .select('*')
      .eq('employee_uid', ref.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return makeDocSnap(ref.id, null);
    return makeDocSnap(ref.id, mapContractDocumentFromDb(data));
  }
  if (ref.col === 'contractTemplates') {
    const { data, error } = await client
      .from('contract_templates')
      .select('*')
      .eq('id', ref.id)
      .maybeSingle();
    if (error) throw error;
    return makeDocSnap(ref.id, data ? mapContractTemplateFromDb(data) : null);
  }
  if (ref.col === 'schedules') {
    const { data, error } = await client
      .from('schedules')
      .select(
        '*, employees!schedules_employee_uid_fkey(nik), replaced_emp:employees!schedules_replaced_uid_fkey(name)'
      )
      .eq('id', ref.id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return makeDocSnap(ref.id, null);
    return makeDocSnap(ref.id, mapScheduleFromDb(data));
  }
  if (ref.col === 'appSettings' && ref.id === 'attendance_location') {
    const { data, error } = await client
      .from('attendance_locations')
      .select('*')
      .eq('id', 'loc-default')
      .maybeSingle();
    if (error) throw error;
    if (!data) return makeDocSnap(ref.id, null);
    return makeDocSnap(ref.id, {
      name: data.name,
      lat: num(data.lat),
      lng: num(data.lng),
      radiusMeters: num(data.radius_meters, 100),
      enforceRadius: Boolean(data.enforce_radius),
      updatedBy: emptyIfNull(data.updated_by),
      updatedAt: emptyIfNull(data.updated_at),
    });
  }
  if (ref.col === 'appSettings' && ref.id === 'shift_swap_policy') {
    const { data, error } = await client
      .from('divisions')
      .select('name, allow_shift_swap, is_active');
    if (error) throw error;
    const disabled = (data ?? [])
      .filter((d) => d.is_active !== false && d.allow_shift_swap === false)
      .map((d) => d.name);
    return makeDocSnap(ref.id, { disabledDivisions: disabled });
  }
  if (ref.col === 'appSettings' && ref.id === 'shift_config') {
    const [{ data: divs }, { data: shifts }, { data: rules }] = await Promise.all([
      client.from('divisions').select('*'),
      client.from('shift_templates').select('*'),
      client.from('division_shift_rules').select('*'),
    ]);
    const customDivisions = (divs ?? [])
      .filter((d) => d.is_active !== false)
      .map((d) => d.name);
    const customShiftTemplates = (shifts ?? [])
      .filter((s) => s.is_custom)
      .map((s) => ({
        code: s.code,
        name: s.name,
        label: s.label,
        startTime: String(s.start_time).slice(0, 5),
        endTime: String(s.end_time).slice(0, 5),
        toleranceMinutes: num(s.tolerance_minutes, 15),
        earlyOutMinutes: num(s.early_out_minutes, 15),
        lateOutMinutes: num(s.late_out_minutes, 15),
        custom: true,
        ...(s.is_hidden === true ? { hidden: true } : {}),
      }));
    // Kode shift bawaan yang dihapus; shift buatan HRD membawa statusnya sendiri di `hidden`.
    const hiddenShiftCodes = (shifts ?? [])
      .filter((s) => s.is_hidden && !s.is_custom)
      .map((s) => s.code);
    const rulesByDiv = new Map<string, Record<string, unknown>>();
    for (const r of rules ?? []) {
      const divName = resolveDivisionName(r.division_id);
      const existing = (rulesByDiv.get(divName) as Record<string, unknown> | undefined) ?? {
        division: divName,
        allowedShiftCodes: [] as string[],
        defaultShiftCode: r.shift_code,
        shiftTimes: {} as Record<string, unknown>,
        shiftTolerances: {} as Record<string, unknown>,
      };
      (existing.allowedShiftCodes as string[]).push(r.shift_code);
      if (r.is_default) existing.defaultShiftCode = r.shift_code;
      if (r.custom_start_time && r.custom_end_time) {
        (existing.shiftTimes as Record<string, unknown>)[r.shift_code] = {
          startTime: String(r.custom_start_time).slice(0, 5),
          endTime: String(r.custom_end_time).slice(0, 5),
        };
      }
      if (
        r.early_in_minutes !== null ||
        r.late_in_minutes !== null ||
        r.early_out_minutes !== null ||
        r.late_out_minutes !== null
      ) {
        (existing.shiftTolerances as Record<string, unknown>)[r.shift_code] = {
          earlyInMinutes: num(r.early_in_minutes, 60),
          lateInMinutes: num(r.late_in_minutes, 15),
          earlyOutMinutes: num(r.early_out_minutes, 15),
          lateOutMinutes: num(r.late_out_minutes, 15),
        };
      }
      rulesByDiv.set(divName, existing);
    }
    return makeDocSnap(ref.id, {
      divisions: customDivisions,
      customShiftTemplates,
      hiddenShiftCodes,
      divisionShiftRules: Array.from(rulesByDiv.values()),
    });
  }
  if (ref.col === 'payrollSettings' || ref.col === 'payrollPublicConfig') {
    const [{ data: ps }, { data: inv }, { data: comps }, { data: acuan }] = await Promise.all([
      client.from('payroll_settings').select('*').eq('id', 1).maybeSingle(),
      ref.col === 'payrollSettings'
        ? client.from('invoice_settings').select('*').eq('id', 1).maybeSingle()
        : Promise.resolve({ data: null }),
      client.from('payslip_components').select('*'),
      client.from('salary_acuan_templates').select('*'),
    ]);
    if (!ps) return makeDocSnap(ref.id, null);
    const payrollSettings: Record<string, unknown> = {
      bpjsKesehatanRate: num(ps.bpjs_kesehatan_rate, 0.01),
      bpjsKetenagakerjaanRate: num(ps.bpjs_ketenagakerjaan_rate, 0.02),
      bpjsJhtEmployeeRate: num(ps.bpjs_jht_employee_rate, 0.02),
      bpjsJpEmployeeRate: num(ps.bpjs_jp_employee_rate, 0.01),
      bpjsJpSalaryCap: num(ps.bpjs_jp_salary_cap, 0),
      bpjsJhtEmployerRate: num(ps.bpjs_jht_employer_rate, 0.037),
      bpjsJpEmployerRate: num(ps.bpjs_jp_employer_rate, 0.02),
      bpjsJkkRate: num(ps.bpjs_jkk_rate, 0.0024),
      bpjsJkmRate: num(ps.bpjs_jkm_rate, 0.003),
      employerBpjsKesRate: num(ps.employer_bpjs_kes_rate, 0.04),
      employerBpjsTkRate: num(ps.employer_bpjs_tk_rate, 0.0624),
      pph21IncludeEmployerPremiums: ps.pph21_include_employer_premiums !== false,
      lateDeductionPerMinute: num(ps.late_deduction_per_minute, 0),
      overtimeRateMode: ps.overtime_rate_mode ?? 'perJam',
      overtimeHourlyMultiplier: num(ps.overtime_hourly_multiplier, 1.5),
      overtimeSessionRate: num(ps.overtime_session_rate, 0),
      periodMode: ps.period_mode ?? 'calendar',
      cutoffStartDay: num(ps.cutoff_start_day, 18),
      workDaysTargetMode: ps.work_days_target_mode ?? 'fixed',
      defaultWorkDaysTarget: num(ps.default_work_days_target, 26),
      holidaysCount: num(ps.holidays_count, 0),
      capAtTargetDays: ps.cap_at_target_days !== false,
      excludeRejectedAttendance: ps.exclude_rejected_attendance !== false,
      requireValidatedAttendance: Boolean(ps.require_validated_attendance),
      requireClockOutForPay: Boolean(ps.require_clock_out_for_pay),
      salaryTemplates: (acuan ?? []).map((a) => ({
        id: a.id,
        name: a.name,
        branch: a.branch,
        baseSalary: num(a.base_salary),
        mealAllowance: num(a.meal_allowance),
        positionAllowance: num(a.position_allowance),
        bpjsBaseAmount: num(a.bpjs_base_amount),
        employeeBpjsKesRate: num(a.employee_bpjs_kes_rate, 0.01),
        employeeBpjsTkRate: num(a.employee_bpjs_tk_rate, 0.03),
        employerBpjsActive: a.employer_bpjs_active !== false,
        bpjsBpuAmount: num(a.bpjs_bpu_amount),
      })),
    };
    if (inv && ref.col === 'payrollSettings') {
      payrollSettings.invoiceSettings = {
        vendorName: inv.vendor_name ?? '',
        vendorAddress: inv.vendor_address ?? '',
        vendorEmail: inv.vendor_email ?? '',
        vendorPhone: inv.vendor_phone ?? '',
        vendorNpwp: inv.vendor_npwp ?? '',
        vendorSignatoryName: inv.vendor_signatory_name ?? '',
        vendorSignatoryTitle: inv.vendor_signatory_title ?? '',
        clientName: inv.client_name ?? '',
        clientAttn: inv.client_attn ?? '',
        clientAddress: inv.client_address ?? '',
        clientNpwp: inv.client_npwp ?? '',
        invoiceNumber: inv.invoice_number ?? '',
        invoiceDate: emptyIfNull(inv.invoice_date),
        termOfPayment: inv.term_of_payment ?? '',
        jobNumber: inv.job_number ?? '',
        managementFeeRate: num(inv.management_fee_rate, 0.08),
        useDppNilaiLain: inv.use_dpp_nilai_lain !== false,
        dppRatioNumerator: num(inv.dpp_ratio_numerator, 11),
        dppRatioDenominator: num(inv.dpp_ratio_denominator, 12),
        ppnRate: num(inv.ppn_rate, 0.12),
        pph23Rate: num(inv.pph23_rate, 0.02),
        pph23Basis: inv.pph23_basis ?? 'managementFee',
        employerBpjsKesRate: num(inv.employer_bpjs_kes_rate, 0.04),
        employerBpjsTkRate: num(inv.employer_bpjs_tk_rate, 0.0624),
        includeBpuInMainInvoice: inv.include_bpu_in_main_invoice !== false,
        periodExtras:
          inv.period_extras && typeof inv.period_extras === 'object'
            ? (inv.period_extras as InvoiceSettings['periodExtras'])
            : {},
      };
    }
    const payslipComponents = (comps ?? []).map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.kind,
      basis: c.basis,
      amount: num(c.amount),
      scope: c.scope,
      division: c.division_id ? resolveDivisionName(c.division_id) : undefined,
      employeeUid: emptyIfNull(c.employee_uid) || undefined,
      active: c.is_active !== false,
    }));
    return makeDocSnap(ref.id, { payrollSettings, payslipComponents });
  }
  if (ref.col === 'userPayrollConfigs') {
    const [{ data: cfg, error }, { data: empComps }] = await Promise.all([
      client.from('user_payroll_configs').select('*').eq('employee_uid', ref.id).maybeSingle(),
      client
        .from('payslip_components')
        .select('*')
        .eq('scope', 'employee')
        .eq('employee_uid', ref.id),
    ]);
    if (error) throw error;
    if (!cfg && (!empComps || empComps.length === 0)) return makeDocSnap(ref.id, null);
    return makeDocSnap(ref.id, {
      uid: ref.id,
      workDaysTarget: num(cfg?.work_days_target, 26),
      bpjsKesehatanRate: cfg?.bpjs_kesehatan_rate === null || cfg?.bpjs_kesehatan_rate === undefined ? undefined : num(cfg.bpjs_kesehatan_rate),
      bpjsKetenagakerjaanRate:
        cfg?.bpjs_ketenagakerjaan_rate === null || cfg?.bpjs_ketenagakerjaan_rate === undefined
          ? undefined
          : num(cfg.bpjs_ketenagakerjaan_rate),
      bpjsJhtEmployeeRate:
        cfg?.bpjs_jht_employee_rate === null || cfg?.bpjs_jht_employee_rate === undefined
          ? undefined
          : num(cfg.bpjs_jht_employee_rate),
      bpjsJpEmployeeRate:
        cfg?.bpjs_jp_employee_rate === null || cfg?.bpjs_jp_employee_rate === undefined
          ? undefined
          : num(cfg.bpjs_jp_employee_rate),
      bpjsJkkRate:
        cfg?.bpjs_jkk_rate === null || cfg?.bpjs_jkk_rate === undefined
          ? undefined
          : num(cfg.bpjs_jkk_rate),
      bpjsJkmRate:
        cfg?.bpjs_jkm_rate === null || cfg?.bpjs_jkm_rate === undefined
          ? undefined
          : num(cfg.bpjs_jkm_rate),
      lateDeductionPerMinute:
        cfg?.late_deduction_per_minute === null || cfg?.late_deduction_per_minute === undefined
          ? undefined
          : num(cfg.late_deduction_per_minute),
      overtimeRateMode: cfg?.overtime_rate_mode ?? undefined,
      overtimeHourlyMultiplier:
        cfg?.overtime_hourly_multiplier === null || cfg?.overtime_hourly_multiplier === undefined
          ? undefined
          : num(cfg.overtime_hourly_multiplier),
      overtimeSessionRate:
        cfg?.overtime_session_rate === null || cfg?.overtime_session_rate === undefined
          ? undefined
          : num(cfg.overtime_session_rate),
      payoutStatus: cfg?.payout_status ?? 'active',
      resignDate: emptyIfNull(cfg?.resign_date) || undefined,
      workBranch: emptyIfNull(cfg?.work_branch),
      bosAddition: num(cfg?.bos_addition),
      bosDeduction: num(cfg?.bos_deduction),
      bosNote: emptyIfNull(cfg?.bos_note),
      includeInInvoice: cfg ? cfg.include_in_invoice !== false : true,
      employerBpjsActive: cfg ? cfg.employer_bpjs_active !== false : true,
      bpjsBaseMode: cfg?.bpjs_base_mode ?? 'baseSalary',
      bpjsCustomBase: num(cfg?.bpjs_custom_base),
      employerBpjsKesRate:
        cfg?.employer_bpjs_kes_rate === null || cfg?.employer_bpjs_kes_rate === undefined
          ? undefined
          : num(cfg.employer_bpjs_kes_rate),
      employerBpjsTkRate:
        cfg?.employer_bpjs_tk_rate === null || cfg?.employer_bpjs_tk_rate === undefined
          ? undefined
          : num(cfg.employer_bpjs_tk_rate),
      bpjsBpuAmount: num(cfg?.bpjs_bpu_amount),
      poNumber: emptyIfNull(cfg?.po_number),
      employeeComponents: (empComps ?? []).map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind,
        basis: c.basis,
        amount: num(c.amount),
        scope: c.scope,
        employeeUid: emptyIfNull(c.employee_uid) || undefined,
        active: c.is_active !== false,
      })),
    });
  }
  return makeDocSnap(ref.id, null);
}

/**
 * PostgREST membalas maksimal 1000 baris per permintaan. Tanpa paginasi, tabel
 * besar (attendance_records ±4 ribu baris, schedules ±4 ribu baris) terpotong
 * diam-diam sehingga menu Gaji hanya melihat sebagian riwayat presensi dan
 * hitungan hari kehadiran/upah menjadi salah. Helper ini menarik seluruh
 * halaman memakai urutan kolom primer agar hasilnya pasti lengkap.
 */
const ROWS_PER_PAGE = 1000;

/** Bagian builder PostgREST yang dibutuhkan paginasi. */
interface PageableQuery<T> {
  order(column: string): PageableQuery<T>;
  range(from: number, to: number): PromiseLike<{ data: T[] | null; error: unknown }>;
}

async function fetchAllPages<T>(orderBy: string, build: () => PageableQuery<T>): Promise<T[]> {
  // Halaman diambil berurutan: tabel besar (presensi, jadwal) dibaca bersamaan
  // oleh dua wave listener dan keduanya sudah memakai jatah koneksi browser,
  // sehingga mengirim beberapa halaman sekaligus hanya memindahkan antrean —
  // hasil ukur di aplikasi ini tidak lebih cepat dan menambah permintaan kosong.
  const rows: T[] = [];
  for (let from = 0; ; from += ROWS_PER_PAGE) {
    const { data, error } = await build()
      .order(orderBy)
      .range(from, from + ROWS_PER_PAGE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < ROWS_PER_PAGE) return rows;
  }
}

/**
 * Dua wave listener aplikasi membaca koleksi yang sama nyaris bersamaan saat
 * halaman dimuat. Tanpa penggabungan, setiap tabel besar (±4 ribu baris)
 * diunduh dua kali sehingga muat awal aplikasi menjadi dua kali lebih lama.
 * Pembacaan identik yang masih berjalan dibagikan; pembacaan pemicu realtime
 * selalu diambil baru (`fresh`) supaya perubahan terbaru tidak terlewat, dan
 * setiap penulisan membatalkan pembacaan yang masih berjalan.
 */
const inFlightReads = new Map<string, Promise<QuerySnapshot>>();

function readCacheKey(target: ColRef | QueryRef): string {
  return target.__kind === 'query'
    ? `${target.col}|${JSON.stringify(target.filters)}`
    : target.col;
}

/** Batalkan pembacaan yang masih berjalan; dipanggil setiap kali ada penulisan. */
function invalidateInFlightReads(): void {
  inFlightReads.clear();
}

export async function getDocs(
  target: ColRef | QueryRef,
  options?: { fresh?: boolean }
): Promise<QuerySnapshot> {
  const key = readCacheKey(target);
  if (!options?.fresh) {
    const pending = inFlightReads.get(key);
    if (pending) return pending;
  }
  const promise = readDocs(target);
  inFlightReads.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inFlightReads.get(key) === promise) inFlightReads.delete(key);
  }
}

async function readDocs(target: ColRef | QueryRef): Promise<QuerySnapshot> {
  const client = requireClient();
  await refreshDivisionCache();
  const col = target.col;
  const filters = target.__kind === 'query' ? target.filters : [];

  const applyFilters = (q: any) => {
    for (const f of filters) {
      let colName = f.field;
      if (f.field === 'uid' && col !== 'employees' && col !== 'employeeProfiles') {
        colName = 'employee_uid';
      } else if (f.field === 'assignedToUid') {
        colName = 'assigned_to_uid';
      } else if (f.field === 'assignedByUid') {
        colName = 'assigned_by_uid';
      } else if (f.field === 'supervisorUid') {
        colName = 'supervisor_uid';
      } else if (f.field === 'targetUid') {
        colName = 'target_uid';
      } else if (f.field === 'periodKey') {
        colName = 'period_key';
      }
      if (f.op === '==') q = q.eq(colName, f.value);
      else if (f.op === '!=') q = q.neq(colName, f.value);
      else if (f.op === 'in' && Array.isArray(f.value)) q = q.in(colName, f.value);
    }
    return q;
  };

  if (col === 'employees') {
    const data = await fetchAllPages('uid', () =>
      applyFilters(client.from('employees').select('*'))
    );
    return makeQuerySnap(data.map((r: any) => ({ id: r.uid, data: mapEmployeeFromDb(r) })));
  }
  if (col === 'employeeProfiles') {
    const data = await fetchAllPages('uid', () =>
      applyFilters(client.from('employee_profiles').select('*'))
    );
    return makeQuerySnap(data.map((r: any) => ({ id: r.uid, data: mapProfileFromDb(r) })));
  }
  if (col === 'employeeDocuments') {
    const data = await fetchAllPages('id', () =>
      applyFilters(client.from('employee_documents').select('*'))
    );
    return makeQuerySnap(
      data.map((r: any) => ({
        id: r.id,
        data: {
          uid: r.employee_uid,
          kind: r.kind,
          dataUrl: r.file_url,
          validationStatus: r.validation_status,
          validationNotes: r.validation_notes,
          validatedBy: emptyIfNull(r.validated_by),
          validatedAt: isoToWibStamp(r.validated_at),
        },
      }))
    );
  }
  if (col === 'employeeContracts') {
    const data = await fetchAllPages('employee_uid', () =>
      applyFilters(client.from('employee_contracts').select('*'))
    );
    return makeQuerySnap(
      data.map((r) => ({
        id: String(asDbRow(r).employee_uid ?? ''),
        data: mapContractDocumentFromDb(r),
      }))
    );
  }
  if (col === 'contractTemplates') {
    const data = await fetchAllPages('id', () =>
      applyFilters(client.from('contract_templates').select('*'))
    );
    return makeQuerySnap(
      data.map((r) => ({
        id: String(asDbRow(r).id ?? ''),
        data: mapContractTemplateFromDb(r),
      }))
    );
  }
  if (col === 'inventoryItems') {
    const data = await fetchAllPages<Record<string, unknown>>('id', () =>
      applyFilters(client.from('inventory_items').select('*'))
    );
    return makeQuerySnap(
      data.map((r) => ({
        id: String(r.id ?? ''),
        data: {
          id: String(r.id ?? ''),
          name: String(r.name ?? ''),
          category: String(r.category ?? 'Lainnya'),
          unit: String(r.unit ?? 'pcs'),
          requiresReturn: r.requires_return !== false,
          active: r.is_active !== false,
          notes: String(r.notes ?? ''),
          createdBy: emptyIfNull(r.created_by),
          createdLabel: isoToWibStamp(r.created_at),
        },
      }))
    );
  }
  if (col === 'employeeInventory') {
    const data = await fetchAllPages<Record<string, unknown>>('id', () =>
      applyFilters(
        client
          .from('employee_inventory')
          .select('*, employees!employee_inventory_employee_uid_fkey(nik, name)')
      )
    );
    return makeQuerySnap(
      data.map((r) => {
        const emp = (r.employees as Record<string, unknown> | null) ?? {};
        return {
          id: String(r.id ?? ''),
          data: {
            id: String(r.id ?? ''),
            uid: String(r.employee_uid ?? ''),
            nik: String(emp.nik ?? ''),
            employeeName: String(emp.name ?? ''),
            itemId: emptyIfNull(r.item_id),
            itemName: String(r.item_name ?? ''),
            category: String(r.category ?? 'Lainnya'),
            unit: String(r.unit ?? 'pcs'),
            requiresReturn: r.requires_return !== false,
            quantity: num(r.quantity, 1),
            issuedDate: String(r.issued_date ?? ''),
            condition: r.condition ?? 'Baik',
            status: r.status ?? 'Dipegang',
            returnedAt: isoToWibStamp(r.returned_at),
            notes: String(r.notes ?? ''),
            recordedBy: String(r.recorded_by ?? ''),
            createdLabel: isoToWibStamp(r.created_at),
          },
        };
      })
    );
  }
  if (col === 'schedules') {
    const data = await fetchAllPages('id', () =>
      applyFilters(
        client
          .from('schedules')
          .select(
            '*, employees!schedules_employee_uid_fkey(nik), replaced_emp:employees!schedules_replaced_uid_fkey(name)'
          )
      )
    );
    return makeQuerySnap((data ?? []).map((r: any) => ({ id: r.id, data: mapScheduleFromDb(r) })));
  }
  if (col === 'attendance') {
    const data = await fetchAllPages('id', () =>
      applyFilters(
        client
          .from('attendance_records')
          .select('*, employees!attendance_records_employee_uid_fkey(nik, name, division_id)')
      )
    );
    return makeQuerySnap((data ?? []).map((r: any) => ({ id: r.id, data: mapAttendanceFromDb(r) })));
  }
  if (col === 'leaves') {
    const data = await fetchAllPages('id', () =>
      applyFilters(
        client
          .from('leave_requests')
          .select(
            '*, employees!leave_requests_employee_uid_fkey(nik, name, division_id), backup_emp:employees!leave_requests_backup_uid_fkey(name)'
          )
      )
    );
    return makeQuerySnap((data ?? []).map((r: any) => ({ id: r.id, data: mapLeaveFromDb(r) })));
  }
  if (col === 'overtimes') {
    const data = await fetchAllPages('id', () =>
      applyFilters(
        client
          .from('overtime_requests')
          .select('*, employees!overtime_requests_employee_uid_fkey(nik, name, division_id)')
      )
    );
    return makeQuerySnap((data ?? []).map((r: any) => ({ id: r.id, data: mapOvertimeFromDb(r) })));
  }
  if (col === 'shiftSwaps') {
    const data = await fetchAllPages('id', () =>
      applyFilters(
        client
          .from('shift_swap_requests')
          .select(
            '*, employees!shift_swap_requests_employee_uid_fkey(nik, name, division_id), target_emp:employees!shift_swap_requests_target_uid_fkey(name)'
          )
      )
    );
    return makeQuerySnap((data ?? []).map((r: any) => ({ id: r.id, data: mapSwapFromDb(r) })));
  }
  if (col === 'exitClearances') {
    const data = await fetchAllPages('id', () =>
      applyFilters(
        client
          .from('exit_clearance_requests')
          .select(
            '*, employees!exit_clearance_requests_employee_uid_fkey(nik, name, position, division_id), exit_clearance_items(*)'
          )
      )
    );
    return makeQuerySnap(
      (data ?? []).map((r: any) => {
        const emp = r.employees ?? {};
        return {
          id: r.id,
          data: {
            id: r.id,
            uid: r.employee_uid,
            nik: emp.nik ?? '',
            employeeName: emp.name ?? '',
            position: emp.position ?? '',
            division: emp.division_id ? resolveDivisionName(emp.division_id) : 'Operasional',
            supervisorUid: emptyIfNull(r.supervisor_uid),
            lastWorkingDate: r.last_working_date,
            reason: r.reason,
            checklist: (r.exit_clearance_items ?? []).map((it: any) => ({
              department: it.department,
              task: it.task,
              cleared: Boolean(it.cleared),
            })),
            assets: Array.isArray(r.asset_checklist) ? r.asset_checklist : [],
            status: r.status,
            reviewedBy: emptyIfNull(r.reviewed_by),
            createdLabel: isoToWibStamp(r.created_at) || String(r.created_at ?? '').slice(0, 10),
          },
        };
      })
    );
  }
  if (col === 'todos') {
    // Support query filter on `supervisorUid` via joined assignee or fallback
    const hasSupervisorFilter = filters.some((f) => f.field === 'supervisorUid');
    const supUidVal = filters.find((f) => f.field === 'supervisorUid')?.value;
    let queryBuilder: any = client
      .from('todo_tasks')
      .select(
        '*, assignee:employees!todo_tasks_assigned_to_uid_fkey(name, supervisor_uid), assigner:employees!todo_tasks_assigned_by_uid_fkey(name, role)'
      );
    if (!hasSupervisorFilter) {
      queryBuilder = applyFilters(queryBuilder);
    }
    const data = await fetchAllPages('id', () => queryBuilder);
    const rows = (data ?? []).filter((r: any) => {
      if (!hasSupervisorFilter) return true;
      return r.assignee?.supervisor_uid === supUidVal;
    });
    return makeQuerySnap(
      rows.map((r: any) => ({
        id: r.id,
        data: {
          id: r.id,
          title: r.title,
          description: r.description ?? '',
          assignedToUid: r.assigned_to_uid,
          assignedToName: emptyIfNull(r.assignee?.name),
          assignedToDivision: resolveDivisionName(r.assigned_to_division),
          assignedByUid: r.assigned_by_uid,
          assignedByName: emptyIfNull(r.assigner?.name),
          assignedByRole: r.assigner?.role ?? 'hrd',
          supervisorUid: emptyIfNull(r.assignee?.supervisor_uid),
          dueDate: r.due_date,
          reportTypes: r.report_types ?? ['pesan'],
          reportTypeRequired:
            Array.isArray(r.report_types) && r.report_types[0] ? r.report_types[0] : 'pesan',
          status: r.status,
          reportText: emptyIfNull(r.report_text),
          reportPhotoName: emptyIfNull(r.report_photo_name),
          reportPhotoUrl: emptyIfNull(r.report_photo_url),
          reportDocumentName: emptyIfNull(r.report_document_name),
          reportDocumentUrl: emptyIfNull(r.report_document_url),
          submittedAt: isoToWibStamp(r.submitted_at),
          reviewNotes: emptyIfNull(r.review_notes),
          reviewedBy: emptyIfNull(r.reviewed_by),
          reviewedAt: isoToWibStamp(r.reviewed_at),
          createdAt: isoToWibStamp(r.created_at) || emptyIfNull(r.created_at),
        },
      }))
    );
  }
  if (col === 'userPayrollConfigs') {
    const data = await fetchAllPages('employee_uid', () =>
      applyFilters(client.from('user_payroll_configs').select('*'))
    );
    return makeQuerySnap(
      (data ?? []).map((r: any) => ({
        id: r.employee_uid,
        data: {
          uid: r.employee_uid,
          workDaysTarget: num(r.work_days_target, 26),
          bpjsKesehatanRate: r.bpjs_kesehatan_rate === null ? undefined : num(r.bpjs_kesehatan_rate),
          bpjsKetenagakerjaanRate:
            r.bpjs_ketenagakerjaan_rate === null ? undefined : num(r.bpjs_ketenagakerjaan_rate),
          bpjsJhtEmployeeRate:
            r.bpjs_jht_employee_rate === null ? undefined : num(r.bpjs_jht_employee_rate),
          bpjsJpEmployeeRate:
            r.bpjs_jp_employee_rate === null ? undefined : num(r.bpjs_jp_employee_rate),
          bpjsJkkRate: r.bpjs_jkk_rate === null ? undefined : num(r.bpjs_jkk_rate),
          bpjsJkmRate: r.bpjs_jkm_rate === null ? undefined : num(r.bpjs_jkm_rate),
          lateDeductionPerMinute:
            r.late_deduction_per_minute === null ? undefined : num(r.late_deduction_per_minute),
          overtimeRateMode: r.overtime_rate_mode ?? undefined,
          overtimeHourlyMultiplier:
            r.overtime_hourly_multiplier === null ? undefined : num(r.overtime_hourly_multiplier),
          overtimeSessionRate:
            r.overtime_session_rate === null ? undefined : num(r.overtime_session_rate),
          payoutStatus: r.payout_status ?? 'active',
          resignDate: emptyIfNull(r.resign_date) || undefined,
          workBranch: emptyIfNull(r.work_branch),
          bosAddition: num(r.bos_addition),
          bosDeduction: num(r.bos_deduction),
          bosNote: emptyIfNull(r.bos_note),
          includeInInvoice: r.include_in_invoice !== false,
          employerBpjsActive: r.employer_bpjs_active !== false,
          bpjsBaseMode: r.bpjs_base_mode ?? 'baseSalary',
          bpjsCustomBase: num(r.bpjs_custom_base),
          employerBpjsKesRate:
            r.employer_bpjs_kes_rate === null ? undefined : num(r.employer_bpjs_kes_rate),
          employerBpjsTkRate:
            r.employer_bpjs_tk_rate === null ? undefined : num(r.employer_bpjs_tk_rate),
          bpjsBpuAmount: num(r.bpjs_bpu_amount),
          poNumber: emptyIfNull(r.po_number),
        },
      }))
    );
  }
  if (col === 'periodIncomes') {
    // Helper paginasi mengembalikan `unknown[]`; baris DB sudah pasti objek kolom.
    const data = (await fetchAllPages('id', () =>
      applyFilters(client.from('employee_period_incomes').select('*'))
    )) as Record<string, unknown>[];
    return makeQuerySnap(
      (data ?? []).map((r: Record<string, unknown>) => ({
        id: String(r.id),
        data: {
          uid: r.employee_uid,
          periodKey: r.period_key,
          kind: r.kind,
          amount: num(r.amount),
          note: emptyIfNull(r.note),
          createdBy: emptyIfNull(r.created_by),
          createdAt: isoToWibStamp(r.created_at),
          updatedAt: isoToWibStamp(r.updated_at),
        },
      }))
    );
  }
  if (col === 'payrollPayouts') {
    // Helper paginasi mengembalikan `unknown[]`; baris DB sudah pasti objek kolom.
    const data = (await fetchAllPages('id', () =>
      applyFilters(client.from('payroll_payouts').select('*'))
    )) as Record<string, unknown>[];
    return makeQuerySnap(
      (data ?? []).map((r: Record<string, unknown>) => ({
        id: String(r.id),
        data: {
          uid: r.employee_uid,
          periodKey: r.period_key,
          amount: num(r.amount),
          bankName: emptyIfNull(r.bank_name),
          bankAccountNumber: emptyIfNull(r.bank_account_number),
          bankAccountName: emptyIfNull(r.bank_account_name),
          paidDate: emptyIfNull(r.paid_date),
          transferRef: emptyIfNull(r.transfer_ref),
          proofUrl: emptyIfNull(r.proof_url),
          note: emptyIfNull(r.note),
          recordedBy: emptyIfNull(r.recorded_by),
          recordedByUid: emptyIfNull(r.recorded_by_uid),
          createdAt: isoToWibStamp(r.created_at),
          updatedAt: isoToWibStamp(r.updated_at),
        },
      }))
    );
  }
  if (col === 'payrollPayoutAudit') {
    // Riwayat hanya dibaca; trigger database yang menulis.
    const data = (await fetchAllPages('id', () =>
      applyFilters(client.from('payroll_payout_audit').select('*'))
    )) as Record<string, unknown>[];
    return makeQuerySnap(
      (data ?? []).map((r: Record<string, unknown>) => ({
        id: String(r.id),
        data: {
          payoutId: String(r.payout_id ?? ''),
          uid: String(r.employee_uid ?? ''),
          periodKey: String(r.period_key ?? ''),
          action: String(r.action ?? 'INSERT'),
          actorUid: emptyIfNull(r.actor_uid),
          actorName: emptyIfNull(r.actor_name),
          oldRow: (r.old_row as Record<string, unknown> | null) ?? null,
          newRow: (r.new_row as Record<string, unknown> | null) ?? null,
          createdAt: isoToWibStamp(r.created_at),
        },
      }))
    );
  }
  if (col === 'admins') {
    // Helper paginasi mengembalikan `unknown[]`; baris DB sudah pasti objek kolom.
    const data = (await fetchAllPages('uid', () =>
      client.from('admin_grants').select('*')
    )) as Record<string, unknown>[];
    return makeQuerySnap(
      (data ?? []).map((r: Record<string, unknown>) => ({
        id: String(r.uid),
        data: {
          uid: r.uid,
          email: r.email,
          grantedBy: r.granted_by,
          createdAt: isoToWibStamp(r.created_at),
        },
      }))
    );
  }
  throw new Error(`Koleksi database tidak dikenal: ${col}`);
}

export async function setDoc(
  ref: DocRef,
  data: Record<string, unknown>,
  _options?: { merge?: boolean }
): Promise<void> {
  invalidateInFlightReads();
  const client = requireClient();
  if (ref.col === 'employees') {
    const row = await mapEmployeeToDb({ ...data, uid: ref.id });
    const { error } = await client.from('employees').upsert(row, { onConflict: 'uid' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'contractTemplates') {
    const { error } = await client.from('contract_templates').upsert(
      {
        id: ref.id,
        title: String(data.title ?? ''),
        contract_type:
          data.contractType === 'PKO' || data.contractType === 'PKWTT'
            ? data.contractType
            : 'PKWT',
        contract_number: String(data.contractNumber ?? ''),
        intro_text: String(data.introText ?? ''),
        clauses: data.clauses ?? [],
        notes: String(data.notes ?? ''),
        created_by: String(data.createdBy ?? ''),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'inventoryItems') {
    const { error } = await client.from('inventory_items').upsert(
      {
        id: ref.id,
        name: String(data.name ?? ''),
        category: String(data.category ?? 'Lainnya'),
        unit: String(data.unit ?? 'pcs'),
        requires_return: data.requiresReturn !== false,
        is_active: data.active !== false,
        notes: String(data.notes ?? ''),
        created_by: String(data.createdBy ?? ''),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeInventory') {
    const { error } = await client.from('employee_inventory').upsert(
      {
        id: ref.id,
        employee_uid: String(data.uid ?? ''),
        item_id: nullIfEmpty(data.itemId),
        item_name: String(data.itemName ?? ''),
        category: String(data.category ?? 'Lainnya'),
        unit: String(data.unit ?? 'pcs'),
        requires_return: data.requiresReturn !== false,
        quantity: num(data.quantity, 1),
        issued_date: String(data.issuedDate ?? ''),
        condition: String(data.condition ?? 'Baik'),
        status: String(data.status ?? 'Dipegang'),
        returned_at: wibStampToIso(data.returnedAt),
        notes: String(data.notes ?? ''),
        recorded_by: String(data.recordedBy ?? ''),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'admins') {
    const { error } = await client.from('admin_grants').upsert(
      {
        uid: ref.id,
        email: String(data.email ?? ''),
        granted_by: String(data.grantedBy ?? ref.id),
      },
      { onConflict: 'uid' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeProfiles') {
    const row = mapProfileToDb({ ...data, uid: ref.id });
    const { error } = await client.from('employee_profiles').upsert(row, { onConflict: 'uid' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeDocuments') {
    const fileUrl = assertPermanentMediaWithinLimit(data.dataUrl, 'Dokumen KTP/KK');
    const { error } = await client.from('employee_documents').upsert(
      {
        id: ref.id,
        employee_uid: data.uid,
        kind: data.kind,
        file_url: fileUrl,
        validation_status: data.validationStatus ?? 'Menunggu',
        validation_notes: data.validationNotes ?? '',
        validated_by: emptyIfNull(data.validatedBy),
        validated_at: wibStampToIso(data.validatedAt),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'payrollPayouts') {
    const { error } = await client.from('payroll_payouts').upsert(
      {
        id: ref.id,
        employee_uid: String(data.uid ?? ''),
        period_key: String(data.periodKey ?? ''),
        amount: num(data.amount),
        bank_name: String(data.bankName ?? ''),
        bank_account_number: String(data.bankAccountNumber ?? '').replace(/[^0-9]/g, ''),
        bank_account_name: String(data.bankAccountName ?? ''),
        paid_date: String(data.paidDate ?? ''),
        transfer_ref: String(data.transferRef ?? ''),
        proof_url: String(data.proofUrl ?? ''),
        note: String(data.note ?? ''),
        recorded_by: String(data.recordedBy ?? ''),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeContracts') {
    const { error } = await client.from('employee_contracts').upsert(
      {
        employee_uid: ref.id,
        contract_number: data.contractNumber ?? '',
        intro_text: data.introText ?? '',
        clauses: data.clauses ?? [],
        notes: data.notes ?? '',
        template_id: emptyIfNull(data.templateId),
        template_title: String(data.templateTitle ?? ''),
        contract_type:
          data.contractType === 'PKO' || data.contractType === 'PKWTT'
            ? data.contractType
            : 'PKWT',
        assigned_at: wibStampToIso(data.assignedAt),
        assigned_by: String(data.assignedBy ?? ''),
        signature_data_url: String(data.signatureDataUrl ?? ''),
        consent_at: wibStampToIso(data.consentAt),
        signed_at: wibStampToIso(data.signedAt),
        signed_scan_url: String(data.signedScanUrl ?? ''),
        signed_scan_uploaded_at: wibStampToIso(data.signedScanUploadedAt),
        signed_scan_review_status:
          data.signedScanReviewStatus ??
          (data.signedScanUrl ? 'Menunggu' : 'Belum'),
        signed_scan_review_notes: String(data.signedScanReviewNotes ?? ''),
        signed_scan_reviewed_by: String(data.signedScanReviewedBy ?? ''),
        signed_scan_reviewed_at: wibStampToIso(data.signedScanReviewedAt),
        signed_scan_uploaded_by: String(data.signedScanUploadedBy ?? ''),
      },
      { onConflict: 'employee_uid' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'schedules') {
    const row = mapScheduleToDb({ ...data, id: ref.id });
    const { error } = await client.from('schedules').upsert(row, { onConflict: 'id' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'attendance') {
    const row = mapAttendanceToDb({ ...data, id: ref.id });
    const { error } = await client.from('attendance_records').upsert(row, { onConflict: 'id' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'leaves') {
    const row = mapLeaveToDb({ ...data, id: ref.id });
    const { error } = await client.from('leave_requests').upsert(row, { onConflict: 'id' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'overtimes') {
    const row = mapOvertimeToDb({ ...data, id: ref.id });
    const { error } = await client.from('overtime_requests').upsert(row, { onConflict: 'id' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'shiftSwaps') {
    const row = mapSwapToDb({ ...data, id: ref.id });
    const { error } = await client.from('shift_swap_requests').upsert(row, { onConflict: 'id' });
    if (error) throw error;
    return;
  }
  if (ref.col === 'exitClearances') {
    const { error } = await client.from('exit_clearance_requests').upsert(
      {
        id: ref.id,
        employee_uid: data.uid,
        supervisor_uid: nullIfEmpty(data.supervisorUid),
        last_working_date: data.lastWorkingDate,
        reason: data.reason ?? '',
        status: data.status ?? 'Menunggu',
        reviewed_by: data.reviewedBy ?? '',
        asset_checklist: Array.isArray(data.assets) ? data.assets : [],
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    const checklist = Array.isArray(data.checklist) ? data.checklist : [];
    await client.from('exit_clearance_items').delete().eq('exit_request_id', ref.id);
    if (checklist.length > 0) {
      await client.from('exit_clearance_items').insert(
        checklist.map((item: any, idx: number) => ({
          id: `${ref.id}_item_${idx}`,
          exit_request_id: ref.id,
          department: item.department,
          task: item.task,
          cleared: Boolean(item.cleared),
        }))
      );
    }
    return;
  }
  if (ref.col === 'todos') {
    const divId = await resolveDivisionId(String(data.assignedToDivision ?? 'Operasional'));
    const { error } = await client.from('todo_tasks').upsert(
      {
        id: ref.id,
        title: data.title,
        description: data.description ?? '',
        assigned_to_uid: data.assignedToUid,
        assigned_to_division: divId,
        assigned_by_uid: data.assignedByUid,
        due_date: data.dueDate,
        report_types: data.reportTypes ?? [data.reportTypeRequired ?? 'pesan'],
        status: data.status ?? 'Belum Dikerjakan',
        report_text: data.reportText ?? '',
        report_photo_name: data.reportPhotoName ?? '',
        report_photo_url: data.reportPhotoUrl ?? '',
        report_document_name: data.reportDocumentName ?? '',
        report_document_url: data.reportDocumentUrl ?? '',
        submitted_at: wibStampToIso(data.submittedAt),
        review_notes: data.reviewNotes ?? '',
        reviewed_by: emptyIfNull(data.reviewedBy),
        reviewed_at: wibStampToIso(data.reviewedAt),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'userPayrollConfigs') {
    const { error } = await client.from('user_payroll_configs').upsert(
      {
        employee_uid: ref.id,
        work_days_target: num(data.workDaysTarget, 26),
        bpjs_kesehatan_rate: data.bpjsKesehatanRate ?? null,
        bpjs_ketenagakerjaan_rate: data.bpjsKetenagakerjaanRate ?? null,
        bpjs_jht_employee_rate: data.bpjsJhtEmployeeRate ?? null,
        bpjs_jp_employee_rate: data.bpjsJpEmployeeRate ?? null,
        bpjs_jkk_rate: data.bpjsJkkRate ?? null,
        bpjs_jkm_rate: data.bpjsJkmRate ?? null,
        late_deduction_per_minute: data.lateDeductionPerMinute ?? null,
        overtime_rate_mode: data.overtimeRateMode ?? null,
        overtime_hourly_multiplier: data.overtimeHourlyMultiplier ?? null,
        overtime_session_rate: data.overtimeSessionRate ?? null,
        payout_status: data.payoutStatus ?? 'active',
        resign_date: nullIfEmpty(data.resignDate),
        work_branch: data.workBranch ?? '',
        bos_addition: num(data.bosAddition),
        bos_deduction: num(data.bosDeduction),
        bos_note: data.bosNote ?? '',
        include_in_invoice: data.includeInInvoice !== false,
        employer_bpjs_active: data.employerBpjsActive !== false,
        bpjs_base_mode: data.bpjsBaseMode ?? 'baseSalary',
        bpjs_custom_base: num(data.bpjsCustomBase),
        employer_bpjs_kes_rate: data.employerBpjsKesRate ?? null,
        employer_bpjs_tk_rate: data.employerBpjsTkRate ?? null,
        bpjs_bpu_amount: num(data.bpjsBpuAmount),
        po_number: data.poNumber ?? '',
      },
      { onConflict: 'employee_uid' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'appSettings' && ref.id === 'attendance_location') {
    const { error } = await client.from('attendance_locations').upsert(
      {
        id: 'loc-default',
        name: data.name ?? 'Kantor Pusat',
        lat: num(data.lat),
        lng: num(data.lng),
        radius_meters: num(data.radiusMeters, 100),
        enforce_radius: data.enforceRadius !== false,
        updated_by: data.updatedBy ?? 'HRD',
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  if (ref.col === 'appSettings' && ref.id === 'shift_swap_policy') {
    const disabled = Array.isArray(data.disabledDivisions)
      ? new Set((data.disabledDivisions as string[]).map((d) => d.trim().toLowerCase()))
      : new Set<string>();
    const { data: existingDivs, error } = await client.from('divisions').select('id, name');
    if (error) throw error;
    for (const d of existingDivs ?? []) {
      const shouldAllow = !disabled.has(String(d.name).trim().toLowerCase());
      await client.from('divisions').update({ allow_shift_swap: shouldAllow }).eq('id', d.id);
    }
    return;
  }
  if (ref.col === 'appSettings' && ref.id === 'shift_config') {
    const scopedDivision =
      typeof data.scopedDivision === 'string' && data.scopedDivision.trim()
        ? data.scopedDivision.trim()
        : null;
    const divisionsList = Array.isArray(data.divisions) ? (data.divisions as string[]) : [];
    const customTemplates = Array.isArray(data.customShiftTemplates)
      ? (data.customShiftTemplates as Array<Record<string, unknown>>)
      : [];
    const hiddenCodes = Array.isArray(data.hiddenShiftCodes)
      ? new Set(data.hiddenShiftCodes as string[])
      : new Set<string>();
    const rules = Array.isArray(data.divisionShiftRules)
      ? (data.divisionShiftRules as Array<Record<string, unknown>>)
      : [];

    // 1. Sync shift_templates lebih dulu (custom + status hidden bawaan) supaya onSnapshot
    // tidak pernah membaca status `is_hidden` lama sebelum update divisi selesai.
    const { data: existingShifts, error: shiftReadErr } = await client
      .from('shift_templates')
      .select('code, is_custom');
    if (shiftReadErr) throw shiftReadErr;
    const customCodes = new Set(customTemplates.map((t) => String(t.code)));
    for (const tpl of customTemplates) {
      const code = String(tpl.code ?? '');
      if (!code) continue;
      const { error: tplErr } = await client.from('shift_templates').upsert(
        {
          code,
          name: String(tpl.name ?? code),
          label: String(tpl.label ?? tpl.name ?? code),
          start_time: String(tpl.startTime ?? '08:00'),
          end_time: String(tpl.endTime ?? '17:00'),
          tolerance_minutes: num(tpl.toleranceMinutes, 15),
          early_out_minutes: num(tpl.earlyOutMinutes, 15),
          late_out_minutes: num(tpl.lateOutMinutes, 15),
          is_custom: true,
          is_hidden: tpl.hidden === true,
        },
        { onConflict: 'code' }
      );
      if (tplErr) throw tplErr;
    }
    if (!scopedDivision) {
      for (const s of existingShifts ?? []) {
        if (s.is_custom && !customCodes.has(s.code)) {
          // Shift buatan HRD yang tidak lagi ada di katalog klien: sembunyikan, jangan hapus.
          const { error: hideCustomErr } = await client
            .from('shift_templates')
            .update({ is_hidden: true })
            .eq('code', s.code);
          if (hideCustomErr) throw hideCustomErr;
        } else if (!s.is_custom) {
          const { error: hideBuiltinErr } = await client
            .from('shift_templates')
            .update({ is_hidden: hiddenCodes.has(s.code) })
            .eq('code', s.code);
          if (hideBuiltinErr) throw hideBuiltinErr;
        }
      }
      // Shift bawaan yang dihapus harus punya baris `is_hidden = true`; bila barisnya belum
      // pernah dibuat (seed tidak lengkap), UPDATE di atas tidak berefek dan status hapus hilang.
      for (const code of hiddenCodes) {
        if ((existingShifts ?? []).some((s) => s.code === code)) continue;
        const base = SHIFT_TEMPLATES[code];
        if (!base) continue;
        const { error: seedHiddenErr } = await client.from('shift_templates').upsert(
          {
            code: base.code,
            name: base.name,
            label: base.label,
            start_time: base.startTime,
            end_time: base.endTime,
            tolerance_minutes: base.toleranceMinutes,
            early_out_minutes: base.earlyOutMinutes,
            late_out_minutes: base.lateOutMinutes,
            is_custom: false,
            is_hidden: true,
          },
          { onConflict: 'code' }
        );
        if (seedHiddenErr) throw seedHiddenErr;
      }
    }

    // 2. Sync divisions (hanya untuk full admin sync, bukan saat supervisor update divisinya sendiri)
    if (!scopedDivision) {
      const { data: existingDivs, error: divReadErr } = await client
        .from('divisions')
        .select('id, name');
      if (divReadErr) throw divReadErr;
      const activeNamesLower = new Set(divisionsList.map((n) => n.trim().toLowerCase()));
      for (const divName of divisionsList) {
        const clean = divName.trim();
        if (!clean) continue;
        const existing = (existingDivs ?? []).find(
          (d) => String(d.name).trim().toLowerCase() === clean.toLowerCase()
        );
        const { error: divUpsertErr } = await client.from('divisions').upsert(
          {
            id: existing?.id ?? divisionSlug(clean),
            name: clean,
            is_active: true,
          },
          { onConflict: 'name' }
        );
        if (divUpsertErr) throw divUpsertErr;
      }
      for (const d of existingDivs ?? []) {
        if (!activeNamesLower.has(String(d.name).trim().toLowerCase())) {
          const { error: divDeactErr } = await client
            .from('divisions')
            .update({ is_active: false })
            .eq('id', d.id);
          if (divDeactErr) throw divDeactErr;
        }
      }
      await refreshDivisionCache(true);
    } else {
      await refreshDivisionCache(true);
    }
    // 3. Sync division_shift_rules
    const validShiftCodes = new Set([
      ...(existingShifts ?? []).map((s) => String(s.code)),
      ...Array.from(customCodes),
    ]);
    const targetRules = scopedDivision
      ? rules.filter(
          (r) => String(r.division ?? '').trim().toLowerCase() === scopedDivision.toLowerCase()
        )
      : rules;
    for (const rule of targetRules) {
      const divName = String(rule.division ?? '').trim();
      if (!divName) continue;
      const divId = await resolveDivisionId(divName);
      const allowed = Array.isArray(rule.allowedShiftCodes)
        ? (rule.allowedShiftCodes as string[]).filter((c) => validShiftCodes.has(c))
        : [];
      const defaultCode = String(rule.defaultShiftCode ?? allowed[0] ?? 'REGULER');
      const shiftTimes = (rule.shiftTimes ?? {}) as Record<
        string,
        { startTime?: string; endTime?: string }
      >;
      const shiftTolerances = (rule.shiftTolerances ?? {}) as Record<
        string,
        {
          earlyInMinutes?: number;
          lateInMinutes?: number;
          earlyOutMinutes?: number;
          lateOutMinutes?: number;
        }
      >;

      const { error: delRuleErr } = await client
        .from('division_shift_rules')
        .delete()
        .eq('division_id', divId);
      if (delRuleErr) throw delRuleErr;
      if (allowed.length > 0) {
        const rows = allowed.map((code) => {
          const times = shiftTimes[code];
          const tol = shiftTolerances[code];
          return {
            id: `${divId}_${code}`,
            division_id: divId,
            shift_code: code,
            is_default: code === defaultCode,
            custom_start_time: times?.startTime ?? null,
            custom_end_time: times?.endTime ?? null,
            early_in_minutes: tol?.earlyInMinutes ?? null,
            late_in_minutes: tol?.lateInMinutes ?? null,
            early_out_minutes: tol?.earlyOutMinutes ?? null,
            late_out_minutes: tol?.lateOutMinutes ?? null,
          };
        });
        const { error: insRuleErr } = await client.from('division_shift_rules').insert(rows);
        if (insRuleErr) throw insRuleErr;
      }
    }
    return;
  }
  if (ref.col === 'payrollPublicConfig') {
    // Di Supabase, konfigurasi publik dibaca langsung dari `payroll_settings` + `payslip_components` (dibatasi RLS).
    return;
  }
  if (ref.col === 'payrollSettings' && ref.id === 'global') {
    const ps = (data.payrollSettings ?? {}) as Record<string, unknown>;
    const { error: psErr } = await client.from('payroll_settings').upsert(
      {
        id: 1,
        bpjs_kesehatan_rate: num(ps.bpjsKesehatanRate, 0.01),
        bpjs_ketenagakerjaan_rate: num(ps.bpjsKetenagakerjaanRate, 0.02),
        bpjs_jht_employee_rate: num(ps.bpjsJhtEmployeeRate, 0.02),
        bpjs_jp_employee_rate: num(ps.bpjsJpEmployeeRate, 0.01),
        bpjs_jp_salary_cap: num(ps.bpjsJpSalaryCap, 0),
        bpjs_jht_employer_rate: num(ps.bpjsJhtEmployerRate, 0.037),
        bpjs_jp_employer_rate: num(ps.bpjsJpEmployerRate, 0.02),
        bpjs_jkk_rate: num(ps.bpjsJkkRate, 0.0024),
        bpjs_jkm_rate: num(ps.bpjsJkmRate, 0.003),
        employer_bpjs_kes_rate: num(ps.employerBpjsKesRate, 0.04),
        employer_bpjs_tk_rate: num(ps.employerBpjsTkRate, 0.0624),
        pph21_include_employer_premiums: ps.pph21IncludeEmployerPremiums !== false,
        late_deduction_per_minute: num(ps.lateDeductionPerMinute, 0),
        overtime_rate_mode: ps.overtimeRateMode ?? 'perJam',
        overtime_hourly_multiplier: num(ps.overtimeHourlyMultiplier, 1.5),
        overtime_session_rate: num(ps.overtimeSessionRate, 0),
        period_mode: ps.periodMode ?? 'calendar',
        cutoff_start_day: num(ps.cutoffStartDay, 18),
        work_days_target_mode: ps.workDaysTargetMode ?? 'fixed',
        default_work_days_target: num(ps.defaultWorkDaysTarget, 26),
        holidays_count: num(ps.holidaysCount, 0),
        cap_at_target_days: ps.capAtTargetDays !== false,
        exclude_rejected_attendance: ps.excludeRejectedAttendance !== false,
        require_validated_attendance: Boolean(ps.requireValidatedAttendance),
        require_clock_out_for_pay: Boolean(ps.requireClockOutForPay),
      },
      { onConflict: 'id' }
    );
    if (psErr) throw psErr;

    if (Array.isArray(ps.salaryTemplates)) {
      const tpls = ps.salaryTemplates as Array<Record<string, unknown>>;
      const tplIds = new Set(tpls.map((t) => String(t.id)));
      const { data: existingTpls, error: tplFetchErr } = await client
        .from('salary_acuan_templates')
        .select('id');
      if (tplFetchErr) throw tplFetchErr;
      for (const old of existingTpls ?? []) {
        if (!tplIds.has(old.id)) {
          const { error: tplDelErr } = await client
            .from('salary_acuan_templates')
            .delete()
            .eq('id', old.id);
          if (tplDelErr) throw tplDelErr;
        }
      }
      if (tpls.length > 0) {
        const { error: tplUpsertErr } = await client.from('salary_acuan_templates').upsert(
          tpls.map((t) => ({
            id: String(t.id),
            name: String(t.name ?? ''),
            branch: String(t.branch ?? 'Umum'),
            base_salary: num(t.baseSalary),
            meal_allowance: num(t.mealAllowance),
            position_allowance: num(t.positionAllowance),
            bpjs_base_amount: num(t.bpjsBaseAmount),
            employee_bpjs_kes_rate: num(t.employeeBpjsKesRate, 0.01),
            employee_bpjs_tk_rate: num(t.employeeBpjsTkRate, 0.03),
            employer_bpjs_active: t.employerBpjsActive !== false,
            bpjs_bpu_amount: num(t.bpjsBpuAmount),
          })),
          { onConflict: 'id' }
        );
        if (tplUpsertErr) throw tplUpsertErr;
      }
    }

    if (ps.invoiceSettings && typeof ps.invoiceSettings === 'object') {
      const inv = ps.invoiceSettings as Record<string, unknown>;
      const { error: invErr } = await client.from('invoice_settings').upsert(
        {
          id: 1,
          vendor_name: inv.vendorName ?? 'PT Sinar Bunga Emas',
          vendor_address: inv.vendorAddress ?? '',
          vendor_email: inv.vendorEmail ?? '',
          vendor_phone: inv.vendorPhone ?? '',
          vendor_npwp: inv.vendorNpwp ?? '',
          vendor_signatory_name: inv.vendorSignatoryName ?? '',
          vendor_signatory_title: inv.vendorSignatoryTitle ?? '',
          client_name: inv.clientName ?? '',
          client_attn: inv.clientAttn ?? '',
          client_address: inv.clientAddress ?? '',
          client_npwp: inv.clientNpwp ?? '',
          invoice_number: inv.invoiceNumber ?? '',
          invoice_date: emptyIfNull(inv.invoiceDate),
          term_of_payment: inv.termOfPayment ?? '',
          job_number: inv.jobNumber ?? '',
          management_fee_rate: num(inv.managementFeeRate, 0.08),
          use_dpp_nilai_lain: inv.useDppNilaiLain !== false,
          dpp_ratio_numerator: num(inv.dppRatioNumerator, 11),
          dpp_ratio_denominator: num(inv.dppRatioDenominator, 12),
          ppn_rate: num(inv.ppnRate, 0.12),
          pph23_rate: num(inv.pph23Rate, 0.02),
          pph23_basis: inv.pph23Basis ?? 'managementFee',
          employer_bpjs_kes_rate: num(inv.employerBpjsKesRate, 0.04),
          employer_bpjs_tk_rate: num(inv.employerBpjsTkRate, 0.0624),
          include_bpu_in_main_invoice: inv.includeBpuInMainInvoice !== false,
          period_extras: inv.periodExtras ?? {},
        },
        { onConflict: 'id' }
      );
      if (invErr) throw invErr;
    }

    if (Array.isArray(data.payslipComponents)) {
      await refreshDivisionCache();
      const comps = data.payslipComponents as Array<Record<string, unknown>>;
      const compIds = new Set(comps.map((c) => String(c.id)));
      const { data: existingComps, error: compFetchErr } = await client
        .from('payslip_components')
        .select('id');
      if (compFetchErr) throw compFetchErr;
      for (const old of existingComps ?? []) {
        if (!compIds.has(old.id)) {
          const { error: compDelErr } = await client
            .from('payslip_components')
            .delete()
            .eq('id', old.id);
          if (compDelErr) throw compDelErr;
        }
      }
      if (comps.length > 0) {
        const rows = [];
        for (const c of comps) {
          const scope = String(c.scope ?? 'global');
          const divId =
            scope === 'division' && typeof c.division === 'string' && c.division
              ? await resolveDivisionId(c.division)
              : null;
          const empUid =
            scope === 'employee' && typeof c.employeeUid === 'string' && c.employeeUid
              ? c.employeeUid
              : null;
          rows.push({
            id: String(c.id),
            name: String(c.name ?? ''),
            kind: String(c.kind ?? 'earning'),
            basis: String(c.basis ?? 'nominal'),
            amount: num(c.amount),
            scope,
            division_id: scope === 'division' ? divId : null,
            employee_uid: scope === 'employee' ? empUid : null,
            is_active: c.active !== false,
          });
        }
        const { error: compUpsertErr } = await client
          .from('payslip_components')
          .upsert(rows, { onConflict: 'id' });
        if (compUpsertErr) throw compUpsertErr;
      }
    }
    return;
  }
  if (ref.col === 'periodIncomes') {
    const { error } = await client.from('employee_period_incomes').upsert(
      {
        id: ref.id,
        employee_uid: data.uid,
        period_key: data.periodKey,
        kind: data.kind ?? 'LAIN',
        amount: Math.max(0, Math.round(num(data.amount))),
        note: String(data.note ?? '').slice(0, 300),
        created_by: String(data.createdBy ?? '').slice(0, 120),
      },
      { onConflict: 'id' }
    );
    if (error) throw error;
    return;
  }
  // Koleksi tak dikenal tidak boleh "sukses" diam-diam: itu menyebabkan data hilang
  // tanpa error (mis. THR/bonus sebelum cabang periodIncomes ditambahkan).
  throw new Error(`Koleksi database tidak dikenal: ${ref.col}`);
}

export async function updateDoc(ref: DocRef, patchData: Record<string, unknown>): Promise<void> {
  invalidateInFlightReads();
  const client = requireClient();
  if (ref.col === 'employees') {
    const row = await mapEmployeeToDb(patchData);
    const { error } = await client.from('employees').update(row).eq('uid', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeProfiles') {
    const row = mapProfileToDb(patchData);
    const { error } = await client.from('employee_profiles').update(row).eq('uid', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeDocuments') {
    const out: Record<string, unknown> = {};
    if ('dataUrl' in patchData) {
      out.file_url = assertPermanentMediaWithinLimit(patchData.dataUrl, 'Dokumen KTP/KK');
    }
    if ('validationStatus' in patchData) out.validation_status = patchData.validationStatus;
    if ('validationNotes' in patchData) out.validation_notes = patchData.validationNotes ?? '';
    if ('validatedBy' in patchData) out.validated_by = emptyIfNull(patchData.validatedBy);
    if ('validatedAt' in patchData) out.validated_at = wibStampToIso(patchData.validatedAt);
    const { error } = await client.from('employee_documents').update(out).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'employeeContracts') {
    const out: Record<string, unknown> = {};
    if ('contractNumber' in patchData) out.contract_number = patchData.contractNumber ?? '';
    if ('introText' in patchData) out.intro_text = patchData.introText ?? '';
    if ('clauses' in patchData) out.clauses = patchData.clauses ?? [];
    if ('notes' in patchData) out.notes = patchData.notes ?? '';
    if ('templateId' in patchData) out.template_id = emptyIfNull(patchData.templateId);
    if ('templateTitle' in patchData) out.template_title = String(patchData.templateTitle ?? '');
    if ('contractType' in patchData) {
      out.contract_type =
        patchData.contractType === 'PKO' || patchData.contractType === 'PKWTT'
          ? patchData.contractType
          : 'PKWT';
    }
    if ('assignedAt' in patchData) out.assigned_at = wibStampToIso(patchData.assignedAt);
    if ('assignedBy' in patchData) out.assigned_by = String(patchData.assignedBy ?? '');
    if ('signatureDataUrl' in patchData) {
      out.signature_data_url = String(patchData.signatureDataUrl ?? '');
    }
    if ('consentAt' in patchData) out.consent_at = wibStampToIso(patchData.consentAt);
    if ('signedAt' in patchData) out.signed_at = wibStampToIso(patchData.signedAt);
    if ('signedScanUrl' in patchData) out.signed_scan_url = String(patchData.signedScanUrl ?? '');
    if ('signedScanUploadedAt' in patchData) {
      out.signed_scan_uploaded_at = wibStampToIso(patchData.signedScanUploadedAt);
    }
    if ('signedScanReviewStatus' in patchData) {
      const hasScan =
        'signedScanUrl' in patchData ? Boolean(patchData.signedScanUrl) : true;
      out.signed_scan_review_status = contractScanReviewStatus(
        patchData.signedScanReviewStatus,
        hasScan
      );
    }
    if ('signedScanReviewNotes' in patchData) {
      out.signed_scan_review_notes = String(patchData.signedScanReviewNotes ?? '');
    }
    if ('signedScanReviewedBy' in patchData) {
      out.signed_scan_reviewed_by = String(patchData.signedScanReviewedBy ?? '');
    }
    if ('signedScanReviewedAt' in patchData) {
      out.signed_scan_reviewed_at = wibStampToIso(patchData.signedScanReviewedAt);
    }
    if ('signedScanUploadedBy' in patchData) {
      out.signed_scan_uploaded_by = String(patchData.signedScanUploadedBy ?? '');
    }
    const { error } = await client.from('employee_contracts').update(out).eq('employee_uid', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'contractTemplates') {
    const out: Record<string, unknown> = {};
    if ('title' in patchData) out.title = String(patchData.title ?? '');
    if ('contractType' in patchData) {
      out.contract_type =
        patchData.contractType === 'PKO' || patchData.contractType === 'PKWTT'
          ? patchData.contractType
          : 'PKWT';
    }
    if ('contractNumber' in patchData) out.contract_number = String(patchData.contractNumber ?? '');
    if ('introText' in patchData) out.intro_text = String(patchData.introText ?? '');
    if ('clauses' in patchData) out.clauses = patchData.clauses ?? [];
    if ('notes' in patchData) out.notes = String(patchData.notes ?? '');
    if ('createdBy' in patchData) out.created_by = String(patchData.createdBy ?? '');
    const { error } = await client.from('contract_templates').update(out).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'attendance') {
    const row = mapAttendanceToDb(patchData);
    const { error } = await client.from('attendance_records').update(row).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'schedules') {
    const row = mapScheduleToDb(patchData);
    const { error } = await client.from('schedules').update(row).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'leaves') {
    const row = mapLeaveToDb(patchData);
    const { error } = await client.from('leave_requests').update(row).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'overtimes') {
    const row = mapOvertimeToDb(patchData);
    const { error } = await client.from('overtime_requests').update(row).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'shiftSwaps') {
    const row = mapSwapToDb(patchData);
    const { error } = await client.from('shift_swap_requests').update(row).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  if (ref.col === 'inventoryItems') {
    const out: Record<string, unknown> = {};
    if ('name' in patchData) out.name = patchData.name;
    if ('category' in patchData) out.category = patchData.category;
    if ('unit' in patchData) out.unit = patchData.unit;
    if ('requiresReturn' in patchData) out.requires_return = Boolean(patchData.requiresReturn);
    if ('active' in patchData) out.is_active = Boolean(patchData.active);
    if ('notes' in patchData) out.notes = patchData.notes ?? '';
    if (Object.keys(out).length > 0) {
      const { error } = await client.from('inventory_items').update(out).eq('id', ref.id);
      if (error) throw error;
    }
    return;
  }
  if (ref.col === 'employeeInventory') {
    const out: Record<string, unknown> = {};
    if ('itemId' in patchData) out.item_id = nullIfEmpty(patchData.itemId);
    if ('itemName' in patchData) out.item_name = patchData.itemName;
    if ('category' in patchData) out.category = patchData.category;
    if ('unit' in patchData) out.unit = patchData.unit;
    if ('requiresReturn' in patchData) out.requires_return = Boolean(patchData.requiresReturn);
    if ('quantity' in patchData) out.quantity = num(patchData.quantity, 1);
    if ('issuedDate' in patchData) out.issued_date = patchData.issuedDate;
    if ('condition' in patchData) out.condition = patchData.condition;
    if ('status' in patchData) out.status = patchData.status;
    if ('returnedAt' in patchData) out.returned_at = wibStampToIso(patchData.returnedAt);
    if ('notes' in patchData) out.notes = patchData.notes ?? '';
    if (Object.keys(out).length > 0) {
      const { error } = await client.from('employee_inventory').update(out).eq('id', ref.id);
      if (error) throw error;
    }
    return;
  }
  if (ref.col === 'exitClearances') {
    const out: Record<string, unknown> = {};
    if ('status' in patchData) out.status = patchData.status;
    if ('reviewedBy' in patchData) out.reviewed_by = patchData.reviewedBy ?? '';
    if ('assets' in patchData) out.asset_checklist = Array.isArray(patchData.assets) ? patchData.assets : [];
    if (Object.keys(out).length > 0) {
      const { error } = await client.from('exit_clearance_requests').update(out).eq('id', ref.id);
      if (error) throw error;
    }
    if (Array.isArray(patchData.checklist)) {
      await client.from('exit_clearance_items').delete().eq('exit_request_id', ref.id);
      if (patchData.checklist.length > 0) {
        await client.from('exit_clearance_items').insert(
          patchData.checklist.map((item: any, idx: number) => ({
            id: `${ref.id}_item_${idx}`,
            exit_request_id: ref.id,
            department: item.department,
            task: item.task,
            cleared: Boolean(item.cleared),
          }))
        );
      }
    }
    return;
  }
  if (ref.col === 'todos') {
    const out: Record<string, unknown> = {};
    if ('status' in patchData) out.status = patchData.status;
    if ('reportText' in patchData) out.report_text = patchData.reportText ?? '';
    if ('reportPhotoName' in patchData) out.report_photo_name = patchData.reportPhotoName ?? '';
    if ('reportPhotoUrl' in patchData) out.report_photo_url = patchData.reportPhotoUrl ?? '';
    if ('reportDocumentName' in patchData)
      out.report_document_name = patchData.reportDocumentName ?? '';
    if ('reportDocumentUrl' in patchData) out.report_document_url = patchData.reportDocumentUrl ?? '';
    if ('submittedAt' in patchData) out.submitted_at = wibStampToIso(patchData.submittedAt);
    if ('reviewNotes' in patchData) out.review_notes = patchData.reviewNotes ?? '';
    if ('reviewedBy' in patchData) out.reviewed_by = emptyIfNull(patchData.reviewedBy);
    if ('reviewedAt' in patchData) out.reviewed_at = wibStampToIso(patchData.reviewedAt);
    const { error } = await client.from('todo_tasks').update(out).eq('id', ref.id);
    if (error) throw error;
    return;
  }
  throw new Error(`Koleksi database tidak dikenal: ${ref.col}`);
}

export async function deleteDoc(ref: DocRef): Promise<void> {
  invalidateInFlightReads();
  const client = requireClient();
  if (ref.col === 'shiftTemplates') {
    const { error: ruleDelErr } = await client
      .from('division_shift_rules')
      .delete()
      .eq('shift_code', ref.id);
    if (ruleDelErr) throw ruleDelErr;
    const { error: tplDelErr } = await client.from('shift_templates').delete().eq('code', ref.id);
    if (tplDelErr) throw tplDelErr;
    return;
  }
  if (ref.col === 'payrollSettings' || ref.col === 'payrollPublicConfig') {
    // Pengaturan payroll bukan satu dokumen tunggal di Supabase: reset harus
    // membersihkan baris global, komponen gaji, template acuan, dan invoice.
    await client.from('payslip_components').delete().neq('id', '');
    await client.from('salary_acuan_templates').delete().neq('id', '');
    await client.from('payroll_settings').delete().eq('id', 1);
    await client.from('invoice_settings').delete().eq('id', 1);
    return;
  }
  const tableMap: Record<string, { table: string; pk: string }> = {
    employees: { table: 'employees', pk: 'uid' },
    employeeProfiles: { table: 'employee_profiles', pk: 'uid' },
    employeeDocuments: { table: 'employee_documents', pk: 'id' },
    employeeContracts: { table: 'employee_contracts', pk: 'employee_uid' },
    contractTemplates: { table: 'contract_templates', pk: 'id' },
    inventoryItems: { table: 'inventory_items', pk: 'id' },
    employeeInventory: { table: 'employee_inventory', pk: 'id' },
    schedules: { table: 'schedules', pk: 'id' },
    attendance: { table: 'attendance_records', pk: 'id' },
    leaves: { table: 'leave_requests', pk: 'id' },
    overtimes: { table: 'overtime_requests', pk: 'id' },
    shiftSwaps: { table: 'shift_swap_requests', pk: 'id' },
    exitClearances: { table: 'exit_clearance_requests', pk: 'id' },
    todos: { table: 'todo_tasks', pk: 'id' },
    userPayrollConfigs: { table: 'user_payroll_configs', pk: 'employee_uid' },
    periodIncomes: { table: 'employee_period_incomes', pk: 'id' },
    payrollPayouts: { table: 'payroll_payouts', pk: 'id' },
    admins: { table: 'admin_grants', pk: 'uid' },
  };
  const target = tableMap[ref.col];
  if (!target) return;
  const { error } = await client.from(target.table).delete().eq(target.pk, ref.id);
  if (error) throw error;
}

function getRealtimeTables(target: DocRef | ColRef | QueryRef): string[] {
  if (target.col === 'appSettings') {
    if (target.__kind === 'doc' && target.id === 'shift_config') {
      return ['divisions', 'shift_templates', 'division_shift_rules'];
    }
    if (target.__kind === 'doc' && target.id === 'shift_swap_policy') {
      return ['divisions'];
    }
    return ['attendance_locations'];
  }
  if (target.col === 'payrollSettings' || target.col === 'payrollPublicConfig') {
    return ['payroll_settings', 'payslip_components', 'salary_acuan_templates', 'invoice_settings'];
  }
  if (target.col === 'userPayrollConfigs') {
    return ['user_payroll_configs', 'payslip_components'];
  }
  if (target.col === 'exitClearances') {
    return ['exit_clearance_requests', 'exit_clearance_items'];
  }
  const singleMap: Record<string, string> = {
    employees: 'employees',
    employeeProfiles: 'employee_profiles',
    employeeDocuments: 'employee_documents',
    employeeContracts: 'employee_contracts',
    contractTemplates: 'contract_templates',
    inventoryItems: 'inventory_items',
    employeeInventory: 'employee_inventory',
    schedules: 'schedules',
    attendance: 'attendance_records',
    leaves: 'leave_requests',
    overtimes: 'overtime_requests',
    shiftSwaps: 'shift_swap_requests',
    todos: 'todo_tasks',
    periodIncomes: 'employee_period_incomes',
    payrollPayouts: 'payroll_payouts',
  };
  const pgTable = singleMap[target.col];
  return pgTable ? [pgTable] : [];
}

export function onSnapshot(
  target: DocRef,
  onNext: (snap: DocSnapshot) => void,
  onError?: (err: unknown) => void
): () => void;
export function onSnapshot(
  target: ColRef | QueryRef,
  onNext: (snap: QuerySnapshot) => void,
  onError?: (err: unknown) => void
): () => void;
export function onSnapshot(
  target: DocRef | ColRef | QueryRef,
  onNext: ((snap: DocSnapshot) => void) | ((snap: QuerySnapshot) => void),
  onError?: (err: unknown) => void
): () => void {
  const client = requireClient();
  let disposed = false;
  let debounceTimer: number | null = null;

  const fetchLatest = async (fresh = false) => {
    try {
      if (target.__kind === 'doc') {
        const snap = await getDoc(target);
        if (!disposed) (onNext as (snap: DocSnapshot) => void)(snap);
      } else {
        const snap = await getDocs(target, { fresh });
        if (!disposed) (onNext as (snap: QuerySnapshot) => void)(snap);
      }
    } catch (err) {
      if (!disposed && onError) {
        try {
          onError(err);
        } catch (handlerErr) {
          // onError dari pemanggil bisa throw (mis. handleFirestoreError); jangan
          // sampai menjadi unhandled rejection tanpa UI.
          console.error('onSnapshot onError handler gagal:', handlerErr);
        }
      }
    }
  };

  const scheduleFetch = () => {
    if (disposed) return;
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      void fetchLatest(true);
    }, 80);
  };

  void fetchLatest();

  const pgTables = getRealtimeTables(target);
  let channel: RealtimeChannel | null = null;
  if (pgTables.length > 0) {
    let ch = client.channel(
      `rt-${target.col}-${target.__kind === 'doc' ? target.id : 'col'}-${Math.random()
        .toString(36)
        .slice(2, 8)}`
    );
    for (const tbl of pgTables) {
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: tbl }, scheduleFetch);
    }
    channel = ch.subscribe();
  }

  return () => {
    disposed = true;
    if (debounceTimer !== null) window.clearTimeout(debounceTimer);
    if (channel) {
      void client.removeChannel(channel);
    }
  };
}
