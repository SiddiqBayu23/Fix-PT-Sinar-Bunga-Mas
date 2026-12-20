import type {
  AttendanceRecord,
  AttendanceLocationSetting,
  BuiltinShiftCode,
  Division,
  DivisionShiftRule,
  DocumentValidationStatus,
  Employee,
  EmployeeDocumentKind,
  EmployeeDocumentValidationMeta,
  EmployeePayoutStatus,
  InvoiceAdditionalCharge,
  InvoiceLineItem,
  InvoiceSettings,
  InvoiceSummary,
  LeaveRequest,
  OvertimeRequest,
  PayslipBreakdown,
  PayslipComponent,
  PayslipLineItem,
  PayrollSettings,
  ReportType,
  SalaryAcuanTemplate,
  ScheduleEntry,
  UserPayrollConfig,
  EmployeePeriodIncome,
  PeriodIncomeKind,
  ShiftCode,
  ShiftSwapPolicySetting,
  ShiftSwapRequest,
  ShiftTemplate,
  ShiftTemplateInput,
  ShiftTolerance,
  TodoTask,
  UserRole,
  WibComponents,
} from '../types/hris';
import { computeAnnualPph21, computeEmployeeMonthlyPph21, resolveEmployeePtkp } from './pph21';
import { MEDIA_MAX_BYTES, estimateDataUrlBytes } from './mediaCompression';
import { buildPkoSampleClauses, PKO_INTRO } from './contractText';

export const MIN_ATTENDANCE_RADIUS_METERS = 10;
export const MAX_ATTENDANCE_RADIUS_METERS = 1000;

export const OFFICE_COORDS = {
  lat: -6.208763,
  lng: 106.845599,
  name: 'Kantor Pusat PT Sinar Bunga Mas, Jakarta',
  maxRadiusMeters: 200,
};

export const DEFAULT_ATTENDANCE_LOCATION: AttendanceLocationSetting = {
  name: OFFICE_COORDS.name,
  lat: OFFICE_COORDS.lat,
  lng: OFFICE_COORDS.lng,
  radiusMeters: OFFICE_COORDS.maxRadiusMeters,
  enforceRadius: true,
};

export const DEFAULT_SHIFT_SWAP_POLICY: ShiftSwapPolicySetting = {
  disabledDivisions: [],
};

/**
 * Menormalkan daftar divisi yang tidak diperbolehkan tukar shift
 * (trim, hapus duplikat tanpa membedakan huruf besar/kecil, batas maks. 50 entri).
 */
export function normalizeShiftSwapPolicy(
  raw?: Partial<ShiftSwapPolicySetting> | null
): ShiftSwapPolicySetting {
  const source = Array.isArray(raw?.disabledDivisions) ? raw.disabledDivisions : [];
  const seen = new Set<string>();
  const disabledDivisions: Division[] = [];
  for (const item of source) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 32);
    if (clean.length < 2) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    disabledDivisions.push(clean);
    if (disabledDivisions.length >= 50) break;
  }
  return {
    disabledDivisions,
    ...(typeof raw?.updatedAt === 'string' && raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw?.updatedBy === 'string' && raw.updatedBy ? { updatedBy: raw.updatedBy } : {}),
  };
}

/**
 * Menormalkan pengaturan titik lokasi & radius presensi agar koordinat dan radius selalu berada di rentang sah.
 */
export function normalizeAttendanceLocation(
  raw?: Partial<AttendanceLocationSetting> | null
): AttendanceLocationSetting {
  const name =
    typeof raw?.name === 'string' && raw.name.trim().length >= 2
      ? raw.name.trim().slice(0, 160)
      : DEFAULT_ATTENDANCE_LOCATION.name;
  const lat =
    typeof raw?.lat === 'number' && Number.isFinite(raw.lat) && raw.lat >= -90 && raw.lat <= 90
      ? Number(raw.lat.toFixed(6))
      : DEFAULT_ATTENDANCE_LOCATION.lat;
  const lng =
    typeof raw?.lng === 'number' && Number.isFinite(raw.lng) && raw.lng >= -180 && raw.lng <= 180
      ? Number(raw.lng.toFixed(6))
      : DEFAULT_ATTENDANCE_LOCATION.lng;
  const radiusRaw =
    typeof raw?.radiusMeters === 'number' && Number.isFinite(raw.radiusMeters)
      ? Math.round(raw.radiusMeters)
      : DEFAULT_ATTENDANCE_LOCATION.radiusMeters;
  const radiusMeters = Math.min(
    MAX_ATTENDANCE_RADIUS_METERS,
    Math.max(MIN_ATTENDANCE_RADIUS_METERS, radiusRaw)
  );
  const enforceRadius =
    typeof raw?.enforceRadius === 'boolean'
      ? raw.enforceRadius
      : DEFAULT_ATTENDANCE_LOCATION.enforceRadius;
  return {
    name,
    lat,
    lng,
    radiusMeters,
    enforceRadius,
    ...(typeof raw?.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
    ...(typeof raw?.updatedBy === 'string' ? { updatedBy: raw.updatedBy } : {}),
  };
}

/**
 * Memvalidasi jarak karyawan terhadap radius titik lokasi presensi yang ditetapkan Admin.
 */
export function validateAttendanceRadius(
  distanceMeters: number,
  setting: AttendanceLocationSetting
): { ok: true } | { ok: false; error: string } {
  if (!setting.enforceRadius) return { ok: true };
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) {
    return { ok: false, error: 'Jarak lokasi GPS tidak valid.' };
  }
  if (distanceMeters > setting.radiusMeters) {
    return {
      ok: false,
      error: `Lokasi Anda berjarak ${Math.round(distanceMeters)} m dari ${setting.name} (maksimal radius ${setting.radiusMeters} m).`,
    };
  }
  return { ok: true };
}

/**
 * Memvalidasi koordinat GPS (lat/lng) dan jarak terhadap titik lokasi presensi yang ditetapkan Admin.
 */
export function validateAttendanceCoordinates(
  lat: number,
  lng: number,
  setting: AttendanceLocationSetting
): { ok: true; distanceMeters: number } | { ok: false; error: string } {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    return { ok: false, error: 'Koordinat GPS perangkat tidak valid.' };
  }
  if (setting.enforceRadius && lat === 0 && lng === 0) {
    return { ok: false, error: 'Koordinat GPS (0, 0) tidak sah. Aktifkan izin lokasi GPS perangkat.' };
  }
  const distanceMeters = calculateDistanceMeters(lat, lng, setting.lat, setting.lng);
  const check = validateAttendanceRadius(distanceMeters, setting);
  if (!check.ok) return check;
  return { ok: true, distanceMeters };
}

/**
 * Mengekstrak koordinat Latitude & Longitude serta nama tempat dari URL Google Maps
 * atau teks koordinat langsung (mis. "-6.208763, 106.845599").
 */
export function parseGoogleMapsCoordinateInput(
  raw: string
): { lat: number; lng: number; extractedName?: string } | null {
  const text = raw.trim();
  if (!text) return null;

  let extractedName: string | undefined;
  const placeMatch = /\/maps\/place\/([^/@?]+)/i.exec(text);
  if (placeMatch && placeMatch[1]) {
    try {
      const decoded = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
      if (decoded.length >= 2 && !/^[-+]?\d/.test(decoded)) {
        extractedName = decoded.slice(0, 160);
      }
    } catch {
      // Abaikan jika gagal decode URI
    }
  }

  // 1. Pola !3d<lat>!4d<lng> pada URL Google Maps (titik pin bangunan/tempat yang paling presisi)
  const bangMatch = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/i.exec(text);
  if (bangMatch) {
    const lat = Number(bangMatch[1]);
    const lng = Number(bangMatch[2]);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), extractedName };
    }
  }

  // 2. Pola @<lat>,<lng> pada URL Google Maps
  const atMatch = /@(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/i.exec(text);
  if (atMatch) {
    const lat = Number(atMatch[1]);
    const lng = Number(atMatch[2]);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), extractedName };
    }
  }

  // 3. Pola query parameter ?q=<lat>,<lng> atau ll=<lat>,<lng> atau center=<lat>,<lng> atau destination=<lat>,<lng>
  const queryMatch = /(?:[?&](?:q|query|ll|center|destination|sll)=)(-?\d+(?:\.\d+)?)(?:%2C|,)\s*(-?\d+(?:\.\d+)?)/i.exec(
    text
  );
  if (queryMatch) {
    const lat = Number(queryMatch[1]);
    const lng = Number(queryMatch[2]);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), extractedName };
    }
  }

  // 4. Pola koordinat langsung: "-6.208763, 106.845599" atau "(-6.208763, 106.845599)"
  const rawCoordMatch = /^\s*\(?(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\)?\s*$/.exec(text);
  if (rawCoordMatch) {
    const lat = Number(rawCoordMatch[1]);
    const lng = Number(rawCoordMatch[2]);
    if (Number.isFinite(lat) && lat >= -90 && lat <= 90 && Number.isFinite(lng) && lng >= -180 && lng <= 180) {
      return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
    }
  }

  return null;
}

export const SHIFT_TEMPLATES: Record<ShiftCode, ShiftTemplate> = {
  REGULER: {
    code: 'REGULER',
    name: 'Reguler (Default)',
    label: 'REGULER (DEFAULT) (08:00-17:00)',
    startTime: '08:00',
    endTime: '17:00',
    toleranceMinutes: 10,
    earlyOutMinutes: 15,
    lateOutMinutes: 15,
  },
  PAGI: {
    code: 'PAGI',
    name: 'Shift Pagi',
    label: 'SHIFT PAGI (07:00-15:00)',
    startTime: '07:00',
    endTime: '15:00',
    toleranceMinutes: 10,
    earlyOutMinutes: 15,
    lateOutMinutes: 15,
  },
  SIANG: {
    code: 'SIANG',
    name: 'Shift Siang',
    label: 'SHIFT SIANG (15:00-23:00)',
    startTime: '15:00',
    endTime: '23:00',
    toleranceMinutes: 10,
    earlyOutMinutes: 15,
    lateOutMinutes: 15,
  },
  MALAM: {
    code: 'MALAM',
    name: 'Shift Malam',
    label: 'SHIFT MALAM (23:00-07:00)',
    startTime: '23:00',
    endTime: '07:00',
    toleranceMinutes: 10,
    earlyOutMinutes: 15,
    lateOutMinutes: 15,
  },
  SECURITY24: {
    code: 'SECURITY24',
    name: 'Security 24 Jam',
    label: 'SHIFT SECURITY 24 JAM (07:00-07:00)',
    startTime: '07:00',
    endTime: '07:00',
    toleranceMinutes: 15,
    earlyOutMinutes: 15,
    lateOutMinutes: 15,
  },
};

/**
 * Jam kerja bawaan per divisi. Security bekerja 24 jam, Cleaning Service hanya
 * sampai sore (07:00-15:00), sementara divisi kantor memakai shift reguler.
 */
export const DEFAULT_DIVISION_SHIFT_RULES: DivisionShiftRule[] = [
  { division: 'HRD', allowedShiftCodes: ['REGULER'], defaultShiftCode: 'REGULER' },
  {
    division: 'Security',
    allowedShiftCodes: ['SECURITY24', 'PAGI', 'SIANG', 'MALAM'],
    defaultShiftCode: 'SECURITY24',
  },
  { division: 'Cleaning Service', allowedShiftCodes: ['PAGI'], defaultShiftCode: 'PAGI' },
  {
    division: 'Operasional',
    allowedShiftCodes: ['REGULER', 'PAGI', 'SIANG'],
    defaultShiftCode: 'REGULER',
  },
  { division: 'Keuangan', allowedShiftCodes: ['REGULER', 'PAGI'], defaultShiftCode: 'REGULER' },
];

/** Divisi buatan HRD yang belum punya aturan khusus memakai semua shift standar. */
export const FALLBACK_DIVISION_SHIFT_CODES: ShiftCode[] = ['REGULER', 'PAGI', 'SIANG', 'MALAM'];

/** Urutan tampil shift bawaan di seluruh layar. */
export const BUILTIN_SHIFT_CODES: BuiltinShiftCode[] = ['REGULER', 'PAGI', 'SIANG', 'MALAM', 'SECURITY24'];

/** Batas panjang kode shift — sama dengan `isValidShift` di firestore.rules. */
export const SHIFT_CODE_MAX_LENGTH = 16;

/** Batas panjang nama shift yang bisa diisi HRD. */
export const SHIFT_NAME_MAX_LENGTH = 32;

/**
 * Katalog shift buatan HRD yang aktif pada sesi ini (tersimpan di localStorage, dimuat
 * HrisContext saat aplikasi dibuka). Modul-level karena jam kerja shift dipakai juga oleh
 * fungsi murni di luar React (perhitungan telat, validasi absen, label jadwal).
 */
let customShiftTemplates: ShiftTemplate[] = [];

/**
 * Shift bawaan yang disembunyikan HRD dari katalog ("hapus shift"). Template tetap
 * bisa di-resolve lewat `findShiftTemplate` supaya absensi/jadwal lama tidak kehilangan
 * jam kerjanya — hanya tidak lagi ditawarkan untuk divisi/karyawan baru.
 */
let hiddenBuiltinShiftCodes: ShiftCode[] = [];

/** Daftarkan katalog shift buatan HRD (dipanggil HrisContext setiap katalog berubah). */
export function registerShiftTemplates(templates: readonly ShiftTemplate[]): void {
  customShiftTemplates = templates
    .filter(
      (template) =>
        Boolean(template) &&
        typeof template.code === 'string' &&
        template.code !== '' &&
        !SHIFT_TEMPLATES[template.code]
    )
    .map((template) => ({
      ...template,
      earlyOutMinutes: normalizeToleranceMinutes(
        template.earlyOutMinutes,
        DEFAULT_SHIFT_TOLERANCE.earlyOutMinutes
      ),
      lateOutMinutes: normalizeToleranceMinutes(
        template.lateOutMinutes,
        DEFAULT_SHIFT_TOLERANCE.lateOutMinutes
      ),
      custom: true,
      ...(template.hidden === true ? { hidden: true } : {}),
    }));
}

/** Daftarkan shift bawaan yang disembunyikan HRD (dipanggil HrisContext saat katalog berubah). */
export function registerHiddenShiftTemplates(codes: readonly string[]): void {
  hiddenBuiltinShiftCodes = Array.from(new Set(codes)).filter(
    (code): code is BuiltinShiftCode => Boolean(SHIFT_TEMPLATES[code])
  );
}

/** Apakah shift bawaan ini sudah dihapus (disembunyikan) HRD dari katalog. */
export function isBuiltinShiftHidden(code: ShiftCode | null | undefined): boolean {
  return typeof code === 'string' && hiddenBuiltinShiftCodes.includes(code);
}

/**
 * Apakah shift (bawaan maupun buatan HRD) sudah dihapus HRD dari katalog. Shift yang
 * dihapus tetap bisa di-resolve supaya absensi/jadwal lama tidak kehilangan jam kerjanya,
 * tetapi tidak lagi ditawarkan ke divisi maupun karyawan.
 */
export function isShiftTemplateHidden(code: ShiftCode | null | undefined): boolean {
  if (typeof code !== 'string' || code === '') return false;
  if (hiddenBuiltinShiftCodes.includes(code)) return true;
  return customShiftTemplates.some((template) => template.code === code && template.hidden === true);
}

/** Seluruh shift yang bisa dipakai karyawan: shift bawaan lebih dulu, lalu buatan HRD. */
export function allShiftTemplates(): ShiftTemplate[] {
  return [
    ...BUILTIN_SHIFT_CODES.filter((code) => !hiddenBuiltinShiftCodes.includes(code)).map(
      (code) => SHIFT_TEMPLATES[code]
    ),
    ...customShiftTemplates.filter((template) => template.hidden !== true),
  ];
}

/** Shift yang sudah dihapus HRD (bawaan maupun buatan HRD) — kandidat "Pulihkan". */
export function hiddenShiftTemplates(): ShiftTemplate[] {
  return [
    ...hiddenBuiltinShiftCodes
      .filter((code) => Boolean(SHIFT_TEMPLATES[code]))
      .map((code) => ({ ...SHIFT_TEMPLATES[code], hidden: true })),
    ...customShiftTemplates
      .filter((template) => template.hidden === true)
      .map((template) => ({ ...template, hidden: true })),
  ];
}

/** Template satu kode shift, atau null bila kode tidak ada di katalog. */
export function findShiftTemplate(code: ShiftCode | null | undefined): ShiftTemplate | null {
  if (typeof code !== 'string' || code === '') return null;
  return customShiftTemplates.find((template) => template.code === code) ?? SHIFT_TEMPLATES[code] ?? null;
}

/** Template shift tanpa aturan divisi; kode tak dikenal jatuh ke REGULER. */
export function shiftTemplate(code: ShiftCode | null | undefined): ShiftTemplate {
  return findShiftTemplate(code) ?? SHIFT_TEMPLATES.REGULER;
}

/** Nama tampilan shift; kode tak dikenal dikembalikan apa adanya agar tidak menyesatkan. */
export function shiftTemplateName(code: ShiftCode | null | undefined): string {
  const found = findShiftTemplate(code);
  if (found) return found.name;
  return typeof code === 'string' && code !== '' ? code : SHIFT_TEMPLATES.REGULER.name;
}

/** Kode shift dari nama, mis. "Shift Malam 2" → "SHIFT_MALAM_2" (unik, maks. 16 karakter). */
export function buildShiftCode(name: string, taken: readonly string[]): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, SHIFT_CODE_MAX_LENGTH);
  const seed = slug.length >= 2 ? slug : 'SHIFT';
  if (!taken.includes(seed)) return seed;
  for (let suffix = 2; suffix <= 99; suffix++) {
    const tail = `_${suffix}`;
    const candidate = `${seed.slice(0, SHIFT_CODE_MAX_LENGTH - tail.length)}${tail}`;
    if (!taken.includes(candidate)) return candidate;
  }
  // Praktis tak tercapai (butuh 99 shift bernama sama); tetap harus menghasilkan kode unik.
  let fallback = '';
  do {
    fallback = `SHIFT_${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  } while (taken.includes(fallback));
  return fallback;
}

/**
 * Template baru/terubah dari isian form HRD. Jam, nama, dan toleransi divalidasi supaya
 * nilai tidak masuk akal (mis. "25:00") tidak pernah ikut tersimpan.
 */
export function buildShiftTemplate(
  input: ShiftTemplateInput,
  taken: readonly string[],
  code?: ShiftCode
): { ok: true; template: ShiftTemplate } | { ok: false; error: string } {
  const name = input.name.trim().replace(/\s+/g, ' ');
  if (name.length < 2) return { ok: false, error: 'Nama shift minimal 2 karakter.' };
  if (name.length > SHIFT_NAME_MAX_LENGTH) {
    return { ok: false, error: `Nama shift maksimal ${SHIFT_NAME_MAX_LENGTH} karakter.` };
  }
  const startTime = normalizeShiftTime(input.startTime);
  const endTime = normalizeShiftTime(input.endTime);
  if (!startTime || !endTime) {
    return { ok: false, error: 'Jam shift harus format HH:mm, mis. 08:00 dan 17:00.' };
  }
  const toleranceMinutes = Number(input.toleranceMinutes);
  if (
    !Number.isFinite(toleranceMinutes) ||
    toleranceMinutes < 0 ||
    toleranceMinutes > MAX_TOLERANCE_MINUTES
  ) {
    return { ok: false, error: `Toleransi telat harus 0-${MAX_TOLERANCE_MINUTES} menit.` };
  }
  const rawEarlyOut = input.earlyOutMinutes;
  const earlyOutMinutes =
    rawEarlyOut === undefined || rawEarlyOut === null || (rawEarlyOut as unknown) === ''
      ? DEFAULT_SHIFT_TOLERANCE.earlyOutMinutes
      : Number(rawEarlyOut);
  if (
    !Number.isFinite(earlyOutMinutes) ||
    earlyOutMinutes < 0 ||
    earlyOutMinutes > MAX_TOLERANCE_MINUTES
  ) {
    return { ok: false, error: `Toleransi pulang harus 0-${MAX_TOLERANCE_MINUTES} menit.` };
  }
  const rawLateOut = input.lateOutMinutes;
  const lateOutMinutes =
    rawLateOut === undefined || rawLateOut === null || (rawLateOut as unknown) === ''
      ? DEFAULT_SHIFT_TOLERANCE.lateOutMinutes
      : Number(rawLateOut);
  if (
    !Number.isFinite(lateOutMinutes) ||
    lateOutMinutes < 0 ||
    lateOutMinutes > MAX_TOLERANCE_MINUTES
  ) {
    return { ok: false, error: `Toleransi telat pulang harus 0-${MAX_TOLERANCE_MINUTES} menit.` };
  }
  const shiftCode = code ?? buildShiftCode(name, taken);
  if (shiftCode !== code && taken.includes(shiftCode)) {
    return { ok: false, error: `Kode shift ${shiftCode} sudah dipakai shift lain.` };
  }
  return {
    ok: true,
    template: {
      code: shiftCode,
      name,
      label: `${name.toUpperCase()} (${startTime}-${endTime})`,
      startTime,
      endTime,
      toleranceMinutes: Math.round(toleranceMinutes),
      earlyOutMinutes: Math.round(earlyOutMinutes),
      lateOutMinutes: Math.round(lateOutMinutes),
      custom: true,
    },
  };
}

/** Muat ulang katalog shift kustom dari penyimpanan; entri rusak/duplikat dibuang. */
export function normalizeCustomShiftTemplates(raw: unknown): ShiftTemplate[] {
  if (!Array.isArray(raw)) return [];
  const templates: ShiftTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Partial<ShiftTemplateInput> & { code?: unknown; hidden?: unknown };
    if (typeof record.name !== 'string') continue;
    const code = typeof record.code === 'string' ? record.code : undefined;
    if (code && (templates.some((template) => template.code === code) || SHIFT_TEMPLATES[code])) continue;
    const built = buildShiftTemplate(
      {
        name: record.name,
        startTime: typeof record.startTime === 'string' ? record.startTime : '',
        endTime: typeof record.endTime === 'string' ? record.endTime : '',
        toleranceMinutes: Number(record.toleranceMinutes ?? 0),
        earlyOutMinutes:
          record.earlyOutMinutes === undefined || record.earlyOutMinutes === null
            ? undefined
            : Number(record.earlyOutMinutes),
        lateOutMinutes:
          record.lateOutMinutes === undefined || record.lateOutMinutes === null
            ? undefined
            : Number(record.lateOutMinutes),
      },
      templates.map((template) => template.code),
      code
    );
    if (built.ok) {
      templates.push(record.hidden === true ? { ...built.template, hidden: true } : built.template);
    }
  }
  return templates;
}

/**
 * Toleransi waktu absensi bawaan: absen masuk dibuka 60 menit sebelum jam masuk,
 * terlambat dianggap tepat waktu sesuai toleransi shift, absen pulang dibuka
 * 15 menit sebelum jam pulang, dan batas waktu absen pulang 15 menit setelah jam pulang.
 */
export const DEFAULT_SHIFT_TOLERANCE: Omit<ShiftTolerance, 'lateInMinutes'> = {
  earlyInMinutes: 60,
  earlyOutMinutes: 15,
  lateOutMinutes: 15,
};

/** Batas wajar nilai toleransi (menit) agar angka ekstrem tidak merusak logika. */
export const MAX_TOLERANCE_MINUTES = 720;

/** Normalisasi nilai menit toleransi: angka bulat 0..720, jatuh ke `fallback` bila tidak valid. */
function normalizeToleranceMinutes(value: unknown, fallback: number): number {
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return fallback;
  return Math.min(MAX_TOLERANCE_MINUTES, Math.max(0, Math.round(parsed)));
}

const INDONESIAN_DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
export const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

/**
 * Truncates and trims outgoing string fields to stay strictly synchronized with firebase-blueprint.json maxLength.
 */
export function sanitizeString(value: string, maxLength: number): string {
  return value.trim().slice(0, maxLength);
}

/**
 * Validates standard email format for admin-provisioned employee accounts.
 */
export function isValidEmailAddress(email: string): boolean {
  const clean = email.trim();
  if (clean.length < 5 || clean.length > 120) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
}

/** True hanya untuk tepat 16 digit angka (NIK pada KTP / nomor Kartu Keluarga). */
export function isSixteenDigits(value: string): boolean {
  return /^[0-9]{16}$/.test(value.trim());
}

/**
 * Menyaring masukan NIK KTP / nomor KK: buang spasi dan tanda hubung, terima hanya
 * bila hasilnya tepat 16 digit — selain itu '' (agar rules Firestore tetap lolos).
 */
export function sanitizeSixteenDigits(value: string): string {
  const digits = value.replace(/[^0-9]/g, '');
  return isSixteenDigits(digits) ? digits : '';
}

/** True untuk NPWP 15 digit (format lama) atau 16 digit (format baru/NIK). */
export function isValidNpwpDigits(value: string): boolean {
  return /^[0-9]{15,16}$/.test(value.trim());
}

/**
 * Menyaring masukan NPWP: buang titik/spasi/tanda hubung, terima hanya
 * bila hasilnya 15 atau 16 digit — selain itu '' (agar rules Firestore tetap lolos).
 */
export function sanitizeNpwpDigits(value: string): string {
  const digits = value.replace(/[^0-9]/g, '');
  return isValidNpwpDigits(digits) ? digits : '';
}

/**
 * Validasi ketat `YYYY-MM-DD`: format benar dan tanggalnya ada di kalender
 * (mis. `2026-02-30` ditolak), sehingga usia tidak pernah dihitung dari tanggal palsu.
 */
export function isValidIsoDateString(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/**
 * Usia penuh dalam tahun dari tanggal lahir `YYYY-MM-DD` terhadap `todayIso`.
 * `null` bila tanggal lahir tidak valid atau masih di masa depan.
 */
export function calculateAge(birthDate: string, todayIso: string): number | null {
  if (!isValidIsoDateString(birthDate) || !isValidIsoDateString(todayIso)) return null;
  const [birthYear, birthMonth, birthDay] = birthDate.trim().split('-').map(Number);
  const [todayYear, todayMonth, todayDay] = todayIso.trim().split('-').map(Number);
  let age = todayYear - birthYear;
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) age -= 1;
  return age < 0 ? null : age;
}

/** Prefix 3 huruf NIK menurut peran akun. */
export type EmployeeNikRole = 'hrd' | 'supervisor' | 'employee';

const EMPLOYEE_NIK_PREFIX: Record<EmployeeNikRole, string> = {
  hrd: 'HRD',
  supervisor: 'SPV',
  employee: 'KRY',
};

/**
 * Periode YYYYMM dari tanggal masuk (joinDate). Bila tanggal tidak valid,
 * pakai bulan berjalan WIB supaya NIK tetap terbentuk.
 */
export function employeeNikPeriod(joinDate: string): string {
  const match = /^(\d{4})-(\d{2})/.exec(joinDate.trim());
  if (match) return `${match[1]}${match[2]}`;
  const nowWib = new Date(Date.now() + 7 * 3600_000);
  return `${nowWib.getUTCFullYear()}${String(nowWib.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** NIK lengkap: PREFIX + YYYYMM (bulan masuk) + urutan 5 digit. */
export function buildEmployeeNik(role: EmployeeNikRole, joinDate: string, sequence: number): string {
  const seq = Number.isFinite(sequence) ? Math.max(1, Math.trunc(sequence)) : 1;
  return `${EMPLOYEE_NIK_PREFIX[role]}${employeeNikPeriod(joinDate)}${String(seq).padStart(5, '0')}`;
}

/** Urutan NIK berikutnya untuk prefix+periode, dihitung dari NIK yang sudah terpakai. */
export function nextEmployeeNikSequence(
  existingNiks: readonly string[],
  role: EmployeeNikRole,
  joinDate: string
): number {
  const base = `${EMPLOYEE_NIK_PREFIX[role]}${employeeNikPeriod(joinDate)}`;
  let max = 0;
  for (const nik of existingNiks) {
    if (!nik.startsWith(base)) continue;
    const seq = Number(nik.slice(base.length));
    if (Number.isFinite(seq) && seq > max) max = seq;
  }
  return max + 1;
}

/**
 * Default compensation and contract structure by division.
 */
export function getDivisionCompensationDefaults(division: Division): {
  contractType: 'PKWT' | 'PKO' | 'PKWTT';
  baseSalary: number;
} {
  if (division === 'HRD') {
    return {
      contractType: 'PKWTT',
      baseSalary: 8500000,
    };
  }
  if (division === 'Security' || division === 'Cleaning Service') {
    return {
      contractType: 'PKO',
      baseSalary: 5400000,
    };
  }
  return {
    contractType: 'PKWT',
    baseSalary: 6200000,
  };
}

/**
 * Converts a Date to Asia/Jakarta (WIB, UTC+7) calendar components deterministically.
 */
export function getWibComponents(date: Date = new Date()): WibComponents {
  const utcMs = date.getTime() + date.getTimezoneOffset() * 60_000;
  const wibDate = new Date(utcMs + 7 * 3600_000);
  const year = wibDate.getFullYear();
  const month = wibDate.getMonth();
  const day = wibDate.getDate();
  const dayOfWeek = wibDate.getDay();
  const hours = wibDate.getHours();
  const minutes = wibDate.getMinutes();
  const seconds = wibDate.getSeconds();

  const pad = (n: number) => String(n).padStart(2, '0');
  const timeFull = `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  const timeShort = `${pad(hours)}:${pad(minutes)}`;
  const isoDate = `${year}-${pad(month + 1)}-${pad(day)}`;
  const fullIndonesianDate = `${INDONESIAN_DAYS[dayOfWeek]}, ${day} ${INDONESIAN_MONTHS[month]} ${year}`;
  const periodKey = `${year}-${pad(month + 1)}`;
  const periodLabel = `${INDONESIAN_MONTHS[month]} ${year}`;

  return {
    year,
    month,
    day,
    dayOfWeek,
    hours,
    minutes,
    seconds,
    timeFull,
    timeShort,
    isoDate,
    fullIndonesianDate,
    periodKey,
    periodLabel,
  };
}

export function formatIndonesianDateFromIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(y, m - 1, d);
  return `${INDONESIAN_DAYS[dt.getDay()]}, ${d} ${INDONESIAN_MONTHS[m - 1]} ${y}`;
}

/** Label tarif pajak, mis. `2,5%` (koma sebagai pemisah desimal). */
export function percentLabel(rate: number): string {
  return `${String(Number((rate * 100).toFixed(4))).replace('.', ',')}%`;
}

/** Nominal bulat dengan pemisah ribuan dan tanda minus di depan, tanpa prefiks "Rp" (mis. "-5.000"). */
export function formatNominal(amount: number): string {
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '-' : '';
  const absStr = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${absStr}`;
}

/** Nominal dengan prefiks "Rp" (mis. "Rp 1.500.000", "-Rp 5.000"). */
export function formatRupiah(amount: number): string {
  const nominal = formatNominal(amount);
  return nominal.startsWith('-') ? `-Rp ${nominal.slice(1)}` : `Rp ${nominal}`;
}

/** Memformat angka/string digit dengan pemisah ribuan titik (mis. "5000000" -> "5.000.000") untuk input nominal. */
export function formatThousands(value: number | string): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '0';
    return Math.max(0, Math.round(value))
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  const digits = value.replace(/[^0-9]/g, '');
  if (!digits) return '';
  const normalized = digits.replace(/^0+(?=\d)/, '');
  return normalized.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Haversine distance between two WGS84 coordinates in meters.
 */
export function calculateDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

/**
 * Converts HH:mm or HH:mm:ss to minutes from midnight.
 */
export function timeToMinutes(timeStr: string): number {
  const parts = timeStr.split(':').map(Number);
  const h = parts[0] || 0;
  const m = parts[1] || 0;
  return h * 60 + m;
}

/** Normalisasi "H:mm"/"HH:mm" menjadi "HH:mm" (null bila tidak valid). */
export function normalizeShiftTime(value?: string | null): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, '0')}:${match[2]}`;
}

/** Label shift dengan jam terbaru, mis. "SHIFT PAGI (08:00-16:00)". */
function labelWithTimes(base: ShiftTemplate, startTime: string, endTime: string): string {
  const times = `(${startTime}-${endTime})`;
  const pattern = /\([0-2]\d:[0-5]\d-[0-2]\d:[0-5]\d\)$/;
  return pattern.test(base.label) ? base.label.replace(pattern, times) : `${base.label} ${times}`;
}

/**
 * Template shift efektif: jam bawaan SHIFT_TEMPLATES, atau jam khusus divisi
 * (rule.shiftTimes) bila HRD sudah mengubahnya. Jam tidak valid diabaikan.
 */
export function resolveShiftTemplate(
  code: ShiftCode,
  rule?: DivisionShiftRule | null
): ShiftTemplate {
  const base = shiftTemplate(code);
  const custom = rule?.shiftTimes?.[code];
  if (!custom) return base;
  const startTime = normalizeShiftTime(custom.startTime);
  const endTime = normalizeShiftTime(custom.endTime);
  if (!startTime || !endTime) return base;
  if (startTime === base.startTime && endTime === base.endTime) return base;
  return { ...base, startTime, endTime, label: labelWithTimes(base, startTime, endTime) };
}

/** Template shift menurut aturan jam kerja divisi karyawan. */
export function shiftTemplateForDivision(
  code: ShiftCode,
  division: Division,
  rules: DivisionShiftRule[] = DEFAULT_DIVISION_SHIFT_RULES
): ShiftTemplate {
  return resolveShiftTemplate(code, resolveDivisionShiftRule(division, rules));
}

/**
 * Toleransi absensi efektif sebuah shift: nilai khusus divisi bila HRD
 * mengubahnya, selain itu bawaan (masuk awal 60 menit, terlambat sesuai
 * toleransi shift, pulang awal dan telat pulang sesuai toleransi shift).
 */
export function resolveShiftTolerance(
  code: ShiftCode,
  rule?: DivisionShiftRule | null
): ShiftTolerance {
  const base = shiftTemplate(code);
  const custom = rule?.shiftTolerances?.[code];
  return {
    earlyInMinutes: normalizeToleranceMinutes(custom?.earlyInMinutes, DEFAULT_SHIFT_TOLERANCE.earlyInMinutes),
    lateInMinutes: normalizeToleranceMinutes(custom?.lateInMinutes, base.toleranceMinutes),
    earlyOutMinutes: normalizeToleranceMinutes(
      custom?.earlyOutMinutes,
      normalizeToleranceMinutes(base.earlyOutMinutes, DEFAULT_SHIFT_TOLERANCE.earlyOutMinutes)
    ),
    lateOutMinutes: normalizeToleranceMinutes(
      custom?.lateOutMinutes,
      normalizeToleranceMinutes(base.lateOutMinutes, DEFAULT_SHIFT_TOLERANCE.lateOutMinutes)
    ),
  };
}

/** Menit dari tengah malam menjadi label "HH:mm" (bisa melewati 24 jam). */
export function minutesToTimeLabel(minutes: number): string {
  const dayMinutes = ((minutes % 1440) + 1440) % 1440;
  const h = Math.floor(dayMinutes / 60);
  const m = dayMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Selisih menit `to - from` yang dipetakan ke rentang -720..720 sehingga
 * shift lintas tengah malam tetap terhitung benar (negatif = lebih awal).
 */
function clockDeltaMinutes(from: number, to: number): number {
  let diff = to - from;
  while (diff > 720) diff -= 1440;
  while (diff < -720) diff += 1440;
  return diff;
}

export type ClockGateResult = { ok: true } | { ok: false; error: string };

/**
 * Validasi waktu absen masuk:
 * - Ditolak bila lebih awal dari batas masuk awal (earlyInMinutes),
 *   mis. jam masuk 08:00 dengan batas masuk awal 10 menit → dibuka sejak 07:50.
 * - Ditolak bila melewati batas toleransi telat (lateInMinutes),
 *   mis. jam masuk 08:00 dengan batas telat 10 menit → ditutup setelah 08:10.
 */
export function validateClockIn(
  clockInTime: string,
  shiftCode: ShiftCode,
  rule?: DivisionShiftRule | null
): ClockGateResult {
  const template = resolveShiftTemplate(shiftCode, rule);
  const tolerance = resolveShiftTolerance(shiftCode, rule);
  const start = timeToMinutes(template.startTime);
  const delta = clockDeltaMinutes(start, timeToMinutes(clockInTime));
  if (-delta > tolerance.earlyInMinutes) {
    const opensAt = minutesToTimeLabel(start - tolerance.earlyInMinutes);
    return {
      ok: false,
      error: `Absen masuk dibuka mulai ${opensAt} (maksimal ${tolerance.earlyInMinutes} menit sebelum jam masuk ${template.startTime}).`,
    };
  }
  if (delta > tolerance.lateInMinutes) {
    const closesAt = minutesToTimeLabel(start + tolerance.lateInMinutes);
    return {
      ok: false,
      error: `Batas waktu absen masuk berakhir pada ${closesAt} (maksimal ${tolerance.lateInMinutes} menit setelah jam masuk ${template.startTime}).`,
    };
  }
  return { ok: true };
}

/**
 * Validasi waktu absen pulang: ditolak bila lebih awal dari toleransi pulang awal
 * (mis. jam pulang 17:00 dengan toleransi 15 menit → dibuka sejak 16:45) atau
 * melewati toleransi batas waktu pulang (mis. 15 menit setelah 17:00 → ditutup setelah 17:15).
 */
export function validateClockOut(
  clockOutTime: string,
  shiftCode: ShiftCode,
  rule?: DivisionShiftRule | null
): ClockGateResult {
  const tolerance = resolveShiftTolerance(shiftCode, rule);
  const { end } = shiftWindowMinutes(shiftCode, rule);
  const delta = clockDeltaMinutes(end, timeToMinutes(clockOutTime));
  if (-delta > tolerance.earlyOutMinutes) {
    const opensAt = minutesToTimeLabel(end - tolerance.earlyOutMinutes);
    return {
      ok: false,
      error: `Absen pulang dibuka mulai ${opensAt} (maksimal ${tolerance.earlyOutMinutes} menit sebelum jam pulang ${minutesToTimeLabel(end)}).`,
    };
  }
  if (delta > tolerance.lateOutMinutes) {
    const closesAt = minutesToTimeLabel(end + tolerance.lateOutMinutes);
    return {
      ok: false,
      error: `Batas waktu absen pulang berakhir pada ${closesAt} (maksimal ${tolerance.lateOutMinutes} menit setelah jam pulang ${minutesToTimeLabel(end)}).`,
    };
  }
  return { ok: true };
}

/**
 * Calculates lateness in minutes relative to shift start + tolerance.
 */
export function calculateLateMinutes(
  clockInTime: string,
  shiftCode: ShiftCode,
  rule?: DivisionShiftRule | null
): number {
  const shift = resolveShiftTemplate(shiftCode, rule);
  const tolerance = resolveShiftTolerance(shiftCode, rule);
  const delta = clockDeltaMinutes(
    timeToMinutes(shift.startTime),
    timeToMinutes(clockInTime)
  );
  if (delta <= tolerance.lateInMinutes) return 0;
  return delta;
}

/**
 * Calculates work duration in minutes (handles overnight shifts cleanly).
 * Untuk shift 24 jam (SECURITY24) jam masuk = jam pulang, sehingga durasi dipatok 24 jam.
 */
export function calculateWorkMinutes(
  clockInTime: string,
  clockOutTime: string,
  shiftCode?: ShiftCode
): number {
  const inMin = timeToMinutes(clockInTime);
  let outMin = timeToMinutes(clockOutTime);
  if (outMin < inMin) {
    outMin += 24 * 60;
  }
  const minutes = outMin - inMin;
  if (shiftCode) {
    const tpl = findShiftTemplate(shiftCode);
    const is24HourShift =
      shiftCode === 'SECURITY24' || (tpl !== null && tpl.startTime === tpl.endTime);
    if (is24HourShift && minutes <= 180) {
      return Math.min(1440, minutes + 24 * 60);
    }
  }
  return Math.min(1440, Math.max(0, minutes));
}

/** Rentang menit shift dari tengah malam (shift malam/24 jam melintasi hari berikutnya). */
export function shiftWindowMinutes(
  code: ShiftCode,
  rule?: DivisionShiftRule | null
): { start: number; end: number } {
  const template = resolveShiftTemplate(code, rule);
  const start = timeToMinutes(template.startTime);
  let end = timeToMinutes(template.endTime);
  if (end <= start) end += 24 * 60;
  return { start, end };
}

/** Dua shift bertabrakan bila rentang jamnya beririsan. */
export function shiftsOverlap(
  a: ShiftCode,
  b: ShiftCode,
  rule?: DivisionShiftRule | null
): boolean {
  const wa = shiftWindowMinutes(a, rule);
  const wb = shiftWindowMinutes(b, rule);
  return wa.start < wb.end && wb.start < wa.end;
}

/** Jarak hari kalender antara dua tanggal YYYY-MM-DD. */
function dayOffset(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00`);
  const to = new Date(`${toIso}T00:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000);
}

/**
 * Rentang absolut (menit dari 00:00 tanggal acuan) sebuah shift pada tanggal tertentu.
 * Shift malam/24 jam yang melewati tengah malam otomatis memanjang ke hari berikutnya,
 * sehingga tabrakan lintas hari (mis. MALAM kemarin vs PAGI hari ini) ikut terdeteksi.
 */
export function shiftWindowOnDate(
  code: ShiftCode,
  isoDate: string,
  referenceDate: string,
  rule?: DivisionShiftRule | null
): { start: number; end: number } {
  const base = dayOffset(referenceDate, isoDate) * 24 * 60;
  const { start, end } = shiftWindowMinutes(code, rule);
  return { start: base + start, end: base + end };
}

/** Dua jadwal shift pada tanggal masing-masing bertabrakan (termasuk lintas hari). */
export function shiftsConflictOnDates(
  a: { shiftCode: ShiftCode; date: string },
  b: { shiftCode: ShiftCode; date: string },
  referenceDate: string,
  rule?: DivisionShiftRule | null
): boolean {
  const wa = shiftWindowOnDate(a.shiftCode, a.date, referenceDate, rule);
  const wb = shiftWindowOnDate(b.shiftCode, b.date, referenceDate, rule);
  return wa.start < wb.end && wb.start < wa.end;
}

/**
 * Shift efektif karyawan pada satu tanggal: jadwal khusus (hasil penugasan /
 * tukar shift disetujui) bila ada, selain itu shift bawaan profil.
 */
export function effectiveShiftForDate(
  uid: string,
  isoDate: string,
  schedules: ScheduleEntry[],
  fallbackShift: ShiftCode
): ShiftCode {
  const entry = schedules.find((sch) => sch.uid === uid && sch.date === isoDate);
  return entry?.shiftCode ?? fallbackShift;
}

/**
 * Jadwal harian pada/atau setelah `fromDate` yang masih memakai shift profil lama.
 * Absensi mengikuti jadwal harian (`effectiveShiftForDate`), jadi saat HRD mengganti
 * shift profil, baris jadwal yang hanya mengikuti shift bawaan lama ikut dipindah —
 * kalau tidak, shift baru tidak akan pernah terpakai untuk absen.
 */
export function schedulesMirroringProfileShift(params: {
  uid: string;
  previousShift?: ShiftCode | null;
  nextShift?: ShiftCode | null;
  fromDate: string;
  schedules: ScheduleEntry[];
}): ScheduleEntry[] {
  const { uid, previousShift, nextShift, fromDate, schedules } = params;
  if (!previousShift || !nextShift || previousShift === nextShift) return [];
  return schedules.filter(
    (sch) => sch.uid === uid && sch.shiftCode === previousShift && sch.date >= fromDate
  );
}

/**
 * Jadwal lain milik karyawan yang bertabrakan dengan shift yang akan dipasang
 * pada tanggal tertentu (termasuk shift malam/24 jam lintas hari).
 */
export function findScheduleConflict(params: {
  uid: string;
  date: string;
  shiftCode: ShiftCode;
  schedules: ScheduleEntry[];
  /** Baris jadwal yang sedang diganti/dihapus (diabaikan saat pemeriksaan). */
  ignoreId?: string;
  /** Aturan jam kerja karyawan (jam shift khusus divisi) bila ada. */
  rule?: DivisionShiftRule | null;
}): ScheduleEntry | null {
  const candidate = { shiftCode: params.shiftCode, date: params.date };
  for (const schedule of params.schedules) {
    if (schedule.uid !== params.uid) continue;
    if (params.ignoreId && schedule.id === params.ignoreId) continue;
    if (Math.abs(dayOffset(params.date, schedule.date)) > 1) continue;
    if (shiftsConflictOnDates(schedule, candidate, params.date, params.rule)) return schedule;
  }
  return null;
}

/** Label jam kerja shift, mis. "07:00 - 07:00 (24 jam)". */
export function formatShiftWindow(
  code: ShiftCode,
  rule?: DivisionShiftRule | null
): string {
  const template = resolveShiftTemplate(code, rule);
  const { start, end } = shiftWindowMinutes(code, rule);
  const total = end - start;
  const h = Math.floor(total / 60);
  const m = total % 60;
  const dur = m === 0 ? `${h} jam` : `${h} jam ${m} menit`;
  return `${template.startTime} - ${template.endTime} (${dur})`;
}

/** Shift yang diizinkan untuk divisi tertentu (aturan bawaan bila belum diatur HRD). */
export function resolveDivisionShiftRule(
  division: Division,
  rules: DivisionShiftRule[] = DEFAULT_DIVISION_SHIFT_RULES
): DivisionShiftRule {
  const normalizedDiv = division.trim().toLowerCase();
  const found =
    rules.find((rule) => rule.division === division) ??
    rules.find((rule) => rule.division.trim().toLowerCase() === normalizedDiv);
  const source =
    found && found.allowedShiftCodes.length > 0
      ? found.allowedShiftCodes
      : FALLBACK_DIVISION_SHIFT_CODES;
  // Shift yang sudah dihapus HRD berhenti ditawarkan untuk divisi ini.
  const allowedShiftCodes = source.filter((code) => !isShiftTemplateHidden(code));
  if (found && allowedShiftCodes.length === source.length) return found;
  const swapFlag = found?.allowShiftSwap === false ? { allowShiftSwap: false } : {};
  if (allowedShiftCodes.length === 0) {
    // Semua shift divisi sudah dihapus HRD: pakai shift yang masih ada di katalog.
    const remaining = allShiftTemplates().map((template) => template.code);
    return {
      division,
      allowedShiftCodes: remaining,
      defaultShiftCode: remaining[0] ?? 'REGULER',
      shiftTimes: found?.shiftTimes,
      shiftTolerances: found?.shiftTolerances,
      ...swapFlag,
    };
  }
  return {
    division,
    allowedShiftCodes,
    defaultShiftCode:
      found && allowedShiftCodes.includes(found.defaultShiftCode)
        ? found.defaultShiftCode
        : allowedShiftCodes[0],
    shiftTimes: found?.shiftTimes,
    shiftTolerances: found?.shiftTolerances,
    ...swapFlag,
  };
}

/**
 * True bila divisi ini diperbolehkan mengajukan tukar shift (bawaan true kecuali
 * dinonaktifkan lewat `allowShiftSwap === false` atau terdaftar di `disabledDivisions`).
 */
export function isDivisionShiftSwapAllowed(
  division?: Division | null,
  rules: DivisionShiftRule[] = DEFAULT_DIVISION_SHIFT_RULES,
  disabledDivisions: readonly Division[] = []
): boolean {
  if (!division || !division.trim()) return true;
  const target = division.trim().toLowerCase();
  if (disabledDivisions.some((d) => d.trim().toLowerCase() === target)) return false;
  const rule = resolveDivisionShiftRule(division, rules);
  return rule.allowShiftSwap !== false;
}

export function isShiftAllowedForDivision(
  division: Division,
  code: ShiftCode,
  rules: DivisionShiftRule[] = DEFAULT_DIVISION_SHIFT_RULES
): boolean {
  return resolveDivisionShiftRule(division, rules).allowedShiftCodes.includes(code);
}

/** Shift bawaan divisi, dengan pengaman bila aturan divisi tidak menyertakannya. */
export function defaultShiftForDivision(
  division: Division,
  rules: DivisionShiftRule[] = DEFAULT_DIVISION_SHIFT_RULES
): ShiftCode {
  const rule = resolveDivisionShiftRule(division, rules);
  return rule.allowedShiftCodes.includes(rule.defaultShiftCode)
    ? rule.defaultShiftCode
    : (rule.allowedShiftCodes[0] ?? 'REGULER');
}

export function formatDuration(minutes: number): string {
  if (minutes <= 0) return '0j 0m';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}j ${m}m`;
}

/**
 * Calculates inclusive calendar days between two YYYY-MM-DD dates.
 */
export function calculateInclusiveDays(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 0;
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  const diffMs = end.getTime() - start.getTime();
  if (diffMs < 0) return 0;
  return Math.floor(diffMs / 86_400_000) + 1;
}

/** Apakah tanggal YYYY-MM-DD berada di dalam rentang izin/cuti. */
export function isIsoDateWithinRange(isoDate: string, startDate: string, endDate: string): boolean {
  if (!isoDate || !startDate || !endDate) return false;
  return isoDate >= startDate && isoDate <= endDate;
}

/**
 * Izin/cuti yang sudah DISETUJUI dan mencakup tanggal tertentu.
 * Karyawan dengan izin/cuti disetujui otomatis tidak dapat melakukan absensi.
 */
export function findApprovedLeaveOnDate(
  leaves: LeaveRequest[],
  uid: string,
  isoDate: string
): LeaveRequest | null {
  return (
    leaves.find(
      (leave) =>
        leave.uid === uid &&
        leave.status === 'Disetujui' &&
        isIsoDateWithinRange(isoDate, leave.startDate, leave.endDate)
    ) ?? null
  );
}

/** Jam kerja efektif yang ditanggung izin/cuti pada rentang tanggal. */
export function formatLeaveRange(leave: Pick<LeaveRequest, 'startDate' | 'endDate' | 'days'>): string {
  if (leave.startDate === leave.endDate) return `${leave.startDate} (${leave.days} hari)`;
  return `${leave.startDate} s/d ${leave.endDate} (${leave.days} hari)`;
}

export const TODO_REPORT_TYPE_LABELS: Record<ReportType, string> = {
  gambar: 'Gambar (Foto)',
  dokumen: 'Dokumen (File)',
  pesan: 'Pesan Teks',
  semua: 'Semua Format',
};

/**
 * Format laporan yang diwajibkan untuk sebuah tugas. Mendukung lebih dari satu
 * format sekaligus (mis. gambar + dokumen) dengan fallback data lama.
 */
export function resolveTodoReportTypes(
  task: Pick<TodoTask, 'reportTypes' | 'reportTypeRequired'>
): ReportType[] {
  const explicit = (task.reportTypes ?? []).filter((type) => type !== 'semua');
  if (explicit.length > 0) return Array.from(new Set(explicit));
  if (task.reportTypeRequired && task.reportTypeRequired !== 'semua') {
    return [task.reportTypeRequired];
  }
  return ['gambar', 'dokumen', 'pesan'];
}

export function formatTodoReportTypes(
  task: Pick<TodoTask, 'reportTypes' | 'reportTypeRequired'>
): string {
  return resolveTodoReportTypes(task)
    .map((type) => TODO_REPORT_TYPE_LABELS[type])
    .join(' + ');
}

export interface ShiftSwapValidationInput {
  date: string;
  fromShift: ShiftCode;
  toShift: ShiftCode;
  uid: string;
  division: Division;
  schedules: ScheduleEntry[];
  shiftSwaps: ShiftSwapRequest[];
  rules?: DivisionShiftRule[];
  /** Karyawan sedang izin/cuti disetujui pada tanggal tersebut. */
  onApprovedLeave?: boolean;
  /** Opsional: override eksplisit apakah divisi boleh tukar shift. */
  allowShiftSwap?: boolean;
}

/**
 * Validasi tukar shift agar tidak bertabrakan: divisi harus mengizinkan tukar shift,
 * shift tujuan harus tersedia untuk divisi, tidak bentrok jam dengan jadwal lain pada
 * hari yang sama, tidak menggandakan pengajuan, dan tidak dilakukan saat sedang izin/cuti.
 */
export function validateShiftSwap(
  input: ShiftSwapValidationInput
): { ok: true } | { ok: false; error: string } {
  const rule = resolveDivisionShiftRule(input.division, input.rules);
  if (rule.allowShiftSwap === false || input.allowShiftSwap === false) {
    return {
      ok: false,
      error: `Divisi ${input.division} tidak diizinkan mengajukan tukar shift oleh Admin HRD.`,
    };
  }
  const toShiftName = shiftTemplateName(input.toShift);
  if (input.toShift === input.fromShift) {
    return { ok: false, error: 'Pilih shift tujuan yang berbeda dari shift Anda saat ini.' };
  }
  if (!rule.allowedShiftCodes.includes(input.toShift)) {
    const allowed = rule.allowedShiftCodes.map((c) => shiftTemplateName(c));
    return {
      ok: false,
      error: `Shift ${toShiftName} tidak tersedia untuk divisi ${input.division}. Pilihan: ${allowed.join(', ')}.`,
    };
  }
  if (input.onApprovedLeave) {
    return {
      ok: false,
      error: 'Anda sedang menjalani izin/cuti yang disetujui pada tanggal tersebut, tukar shift tidak dapat diajukan.',
    };
  }

  // Jadwal ±1 hari ikut diperiksa agar shift malam/24 jam yang melewati tengah malam
  // tidak bertabrakan dengan shift tujuan.
  const nearby = input.schedules.filter(
    (s) => s.uid === input.uid && Math.abs(dayOffset(input.date, s.date)) <= 1
  );
  for (const schedule of nearby) {
    // Jadwal pada tanggal yang sama dengan shift asal = shift yang digantikan.
    if (schedule.date === input.date && schedule.shiftCode === input.fromShift) continue;
    if (
      shiftsConflictOnDates(
        { shiftCode: schedule.shiftCode, date: schedule.date },
        { shiftCode: input.toShift, date: input.date },
        input.date,
        rule
      )
    ) {
      return {
        ok: false,
        error: `Shift ${toShiftName} bertabrakan dengan jadwal ${schedule.shiftCode} Anda pada ${schedule.date}.`,
      };
    }
  }

  const duplicated = input.shiftSwaps.find(
    (swap) =>
      swap.uid === input.uid &&
      swap.date === input.date &&
      swap.status !== 'Ditolak' &&
      swap.toShift === input.toShift
  );
  if (duplicated) {
    return {
      ok: false,
      error: `Pengajuan tukar shift ke ${toShiftName} pada ${input.date} sudah ada (status: ${duplicated.status}).`,
    };
  }

  return { ok: true };
}

/**
 * Calculates overtime hours and estimated Rupiah pay (Indonesian Depnaker formula approximation: baseSalary / 173 * 1.5).
 */
export function calculateOvertimeEstimate(
  startTime: string,
  endTime: string,
  baseSalary: number
): { hours: number; estimatedPay: number } {
  const mins = calculateWorkMinutes(startTime, endTime);
  const hours = Math.round((mins / 60) * 10) / 10;
  const hourlyRate = baseSalary / 173;
  const estimatedPay = Math.round(hours * hourlyRate * 1.5);
  return { hours, estimatedPay };
}

/** Jumlah hari kerja standar per bulan untuk membagi target gaji bulanan menjadi gaji per absen. */
export const DEFAULT_WORK_DAYS_TARGET = 26;

const SHORT_INDONESIAN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export const DEFAULT_INVOICE_SETTINGS: InvoiceSettings = {
  vendorName: 'PT. Sinar Bunga Mas',
  vendorAddress: 'Kalibata Utara IV No 46 RT 006 RW 002 Kalibata Pancoran Jakarta Selatan DKI Jakarta 12760',
  vendorEmail: 'bussiness@sinarbungamas.co.id',
  vendorPhone: '0878-9996-4440 & 0813-1038-107',
  vendorNpwp: '1000000005792990',
  vendorSignatoryName: 'Farendra',
  vendorSignatoryTitle: 'Direktur',
  clientName: 'PT. Internet Mulia Untuk Negeri',
  clientAttn: 'Attn : Finance Dept',
  clientAddress: 'Jl. Jangli Dalam No. 29, Semarang',
  clientNpwp: '0423929769517000',
  invoiceNumber: 'SBUM004',
  invoiceDate: '',
  termOfPayment: '3 days',
  jobNumber: 'Nomor 165/12/PKS/IMUN/V/026 Tanggal 18/05/2026',
  managementFeeRate: 0.08,
  useDppNilaiLain: true,
  dppRatioNumerator: 11,
  dppRatioDenominator: 12,
  ppnRate: 0.12,
  pph23Rate: 0.02,
  pph23Basis: 'managementFee',
  employerBpjsKesRate: 0.04,
  employerBpjsTkRate: 0.0624,
  includeBpuInMainInvoice: false,
  periodExtras: {},
};

/** Template Acuan Gaji bawaan sesuai dokumen Acuan Gaji Project Nexa (Titan). */
export const DEFAULT_ACUAN_GAJI_TEMPLATES: SalaryAcuanTemplate[] = [
  {
    id: 'acuan_spv_srg',
    name: 'SPV Sales Semarang',
    branch: 'Semarang',
    baseSalary: 3454827,
    mealAllowance: 500000,
    positionAllowance: 100173,
    bpjsBaseAmount: 3701709,
    employeeBpjsKesRate: 0.01,
    employeeBpjsTkRate: 0.03,
    employerBpjsActive: true,
    bpjsBpuAmount: 0,
  },
  {
    id: 'acuan_spv_tgl',
    name: 'SPV Sales Tegal',
    branch: 'Tegal',
    baseSalary: 3354827,
    mealAllowance: 500000,
    positionAllowance: 100173,
    bpjsBaseAmount: 2484162,
    employeeBpjsKesRate: 0.01,
    employeeBpjsTkRate: 0.03,
    employerBpjsActive: true,
    bpjsBpuAmount: 0,
  },
  {
    id: 'acuan_spv_pkl',
    name: 'SPV Sales Pekalongan',
    branch: 'Pekalongan',
    baseSalary: 3354827,
    mealAllowance: 500000,
    positionAllowance: 100173,
    bpjsBaseAmount: 2633700,
    employeeBpjsKesRate: 0.01,
    employeeBpjsTkRate: 0.03,
    employerBpjsActive: true,
    bpjsBpuAmount: 0,
  },
  {
    id: 'acuan_spv_sltg',
    name: 'SPV Sales Salatiga',
    branch: 'Salatiga',
    baseSalary: 3254827,
    mealAllowance: 500000,
    positionAllowance: 100173,
    bpjsBaseAmount: 2698273,
    employeeBpjsKesRate: 0.01,
    employeeBpjsTkRate: 0.03,
    employerBpjsActive: true,
    bpjsBpuAmount: 0,
  },
  {
    id: 'acuan_spv_pati',
    name: 'SPV Sales Pati',
    branch: 'Pati',
    baseSalary: 3254827,
    mealAllowance: 500000,
    positionAllowance: 100173,
    bpjsBaseAmount: 2485000,
    employeeBpjsKesRate: 0.01,
    employeeBpjsTkRate: 0.03,
    employerBpjsActive: true,
    bpjsBpuAmount: 0,
  },
  {
    id: 'acuan_dse_srg',
    name: 'DSE Semarang',
    branch: 'Semarang',
    baseSalary: 2400000,
    mealAllowance: 0,
    positionAllowance: 0,
    bpjsBaseAmount: 1000000,
    employeeBpjsKesRate: 0,
    employeeBpjsTkRate: 0,
    employerBpjsActive: false,
    bpjsBpuAmount: 16800,
  },
  {
    id: 'acuan_dse_tgl_pkl',
    name: 'DSE Tegal & Pekalongan',
    branch: 'Tegal / Pekalongan',
    baseSalary: 2300000,
    mealAllowance: 0,
    positionAllowance: 0,
    bpjsBaseAmount: 1000000,
    employeeBpjsKesRate: 0,
    employeeBpjsTkRate: 0,
    employerBpjsActive: false,
    bpjsBpuAmount: 16800,
  },
  {
    id: 'acuan_dse_sltg_pati',
    name: 'DSE Salatiga & Pati',
    branch: 'Salatiga / Pati',
    baseSalary: 2200000,
    mealAllowance: 0,
    positionAllowance: 0,
    bpjsBaseAmount: 1000000,
    employeeBpjsKesRate: 0,
    employeeBpjsTkRate: 0,
    employerBpjsActive: false,
    bpjsBpuAmount: 16800,
  },
];

/** Menghasilkan daftar periode slip gaji terbaru (bulan berjalan + beberapa bulan sebelumnya). */
export function buildRecentPayslipPeriods(
  year: number,
  month: number,
  count = 6
): Array<{ key: string; label: string }> {
  const list: Array<{ key: string; label: string }> = [];
  for (let offset = 0; offset < count; offset += 1) {
    const d = new Date(Date.UTC(year, month - 1 - offset, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    list.push({
      key: `${y}-${String(m).padStart(2, '0')}`,
      label: `${INDONESIAN_MONTHS[m - 1]} ${y}`,
    });
  }
  return list;
}

/** Nilai bawaan pengaturan payroll (identik dengan perhitungan lama). */
export const DEFAULT_PAYROLL_SETTINGS: PayrollSettings = {
  bpjsKesehatanRate: 0.01,
  bpjsKetenagakerjaanRate: 0.02,
  lateDeductionPerMinute: 1000,
  overtimeRateMode: 'perJam',
  overtimeHourlyMultiplier: 1.5,
  overtimeSessionRate: 50000,
  periodMode: 'calendar',
  cutoffStartDay: 18,
  workDaysTargetMode: 'fixed',
  defaultWorkDaysTarget: DEFAULT_WORK_DAYS_TARGET,
  holidaysCount: 0,
  capAtTargetDays: true,
  excludeRejectedAttendance: true,
  requireValidatedAttendance: false,
  requireClockOutForPay: false,
  bpjsJhtEmployeeRate: 0.02,
  bpjsJpEmployeeRate: 0.01,
  bpjsJpSalaryCap: 0,
  bpjsJhtEmployerRate: 0.037,
  bpjsJpEmployerRate: 0.02,
  bpjsJkkRate: 0.0024,
  bpjsJkmRate: 0.003,
  employerBpjsKesRate: 0.04,
  employerBpjsTkRate: 0.0624,
  pph21IncludeEmployerPremiums: true,
  invoiceSettings: DEFAULT_INVOICE_SETTINGS,
  salaryTemplates: DEFAULT_ACUAN_GAJI_TEMPLATES,
};

/** Label jenis penghasilan periodik (THR/bonus/insentif) untuk baris slip gaji. */
const PERIOD_INCOME_LABELS: Record<PeriodIncomeKind, string> = {
  THR: 'THR',
  BONUS: 'Bonus',
  INSENTIF: 'Insentif',
  LAIN: 'Penghasilan Lain',
};

export interface ThrCalculationResult {
  eligible: boolean;
  /** Masa kerja penuh dalam bulan sejak `joinDate` s/d tanggal acuan. */
  tenureMonths: number;
  tenureLabel: string;
  /** Dasar upah bulanan THR (Gaji Pokok + Tunjangan Jabatan). */
  monthlyWage: number;
  /** Rasio THR terhadap 1 bulan upah (0..1). */
  ratio: number;
  amount: number;
  note: string;
}

/**
 * Menghitung THR keagamaan berdasarkan lama masa kerja karyawan (Permenaker 6/2016):
 * - Masa kerja < 1 bulan: Rp 0 (belum berhak THR).
 * - Masa kerja 1..11 bulan: proporsional `masaKerjaBulan / 12 × (gaji pokok + tunjangan tetap)`.
 * - Masa kerja ≥ 12 bulan: penuh 100% (1 bulan upah).
 * - Karyawan non-aktif / keluar sebelum tanggal acuan: Rp 0.
 *
 * `monthlyAllowance` adalah total komponen tunjangan (earning) yang berlaku untuk karyawan
 * tersebut — dipakai menggantikan tunjangan tetap yang dulu tersimpan di data karyawan.
 */
export function calculateEmployeeThr(
  employee: Pick<Employee, 'joinDate' | 'baseSalary' | 'active'>,
  referenceDateIso: string,
  userConfig?: Pick<UserPayrollConfig, 'payoutStatus' | 'resignDate'>,
  monthlyAllowance = 0
): ThrCalculationResult {
  const monthlyWage = Math.max(0, Math.round((employee.baseSalary || 0) + monthlyAllowance));
  if (!isValidIsoDateString(employee.joinDate) || !isValidIsoDateString(referenceDateIso)) {
    return {
      eligible: false,
      tenureMonths: 0,
      tenureLabel: 'Tanggal tidak valid',
      monthlyWage,
      ratio: 0,
      amount: 0,
      note: 'Tanggal masuk atau tanggal acuan THR tidak valid',
    };
  }

  const resignDate =
    userConfig?.resignDate && isValidIsoDateString(userConfig.resignDate)
      ? userConfig.resignDate
      : null;
  const payoutStatus = userConfig?.payoutStatus ?? 'active';
  const effectiveEnd =
    resignDate && resignDate < referenceDateIso ? resignDate : referenceDateIso;

  let tenureMonths = 0;
  if (effectiveEnd >= employee.joinDate) {
    const exclusiveEnd = addDaysToIsoDate(effectiveEnd, 1);
    while (tenureMonths < 1200 && addMonthsToIsoDate(employee.joinDate, tenureMonths + 1) <= exclusiveEnd) {
      tenureMonths += 1;
    }
  }

  const tenureLabel =
    tenureMonths === 0
      ? 'Kurang dari 1 bulan'
      : tenureMonths < 12
        ? `${tenureMonths} bulan`
        : tenureMonths % 12 === 0
          ? `${tenureMonths / 12} tahun`
          : `${Math.floor(tenureMonths / 12)} tahun ${tenureMonths % 12} bulan`;

  const isResignedOrInactive =
    !employee.active ||
    payoutStatus === 'batal_join' ||
    payoutStatus === 'resign_paid' ||
    payoutStatus === 'resign_hold' ||
    Boolean(resignDate && resignDate <= referenceDateIso);

  if (isResignedOrInactive) {
    return {
      eligible: false,
      tenureMonths,
      tenureLabel,
      monthlyWage,
      ratio: 0,
      amount: 0,
      note: resignDate
        ? `Karyawan keluar kerja (${resignDate}), masa kerja ${tenureLabel}`
        : `Karyawan non-aktif, masa kerja ${tenureLabel}`,
    };
  }

  if (tenureMonths < 1) {
    return {
      eligible: false,
      tenureMonths,
      tenureLabel,
      monthlyWage,
      ratio: 0,
      amount: 0,
      note: `Masa kerja < 1 bulan (masuk ${employee.joinDate})`,
    };
  }

  if (tenureMonths >= 12) {
    return {
      eligible: true,
      tenureMonths,
      tenureLabel,
      monthlyWage,
      ratio: 1,
      amount: monthlyWage,
      note: `THR penuh 100% (${tenureLabel}, masuk ${employee.joinDate})`,
    };
  }

  const ratio = tenureMonths / 12;
  return {
    eligible: true,
    tenureMonths,
    tenureLabel,
    monthlyWage,
    ratio,
    amount: Math.round((monthlyWage * tenureMonths) / 12),
    note: `THR proporsional ${tenureMonths}/12 bulan (masuk ${employee.joinDate})`,
  };
}

/** Menggabungkan pengaturan payroll dari penyimpanan agar field bersarang selalu lengkap. */
export function mergePayrollSettings(raw?: Partial<PayrollSettings> | null): PayrollSettings {
  const invoiceSettings: InvoiceSettings = {
    ...DEFAULT_INVOICE_SETTINGS,
    ...(raw?.invoiceSettings ?? {}),
  };
  const salaryTemplates =
    Array.isArray(raw?.salaryTemplates) && raw.salaryTemplates.length > 0
      ? raw.salaryTemplates
      : DEFAULT_ACUAN_GAJI_TEMPLATES;
  return {
    ...DEFAULT_PAYROLL_SETTINGS,
    ...(raw ?? {}),
    invoiceSettings,
    salaryTemplates,
    bpjsJhtEmployeeRate: raw?.bpjsJhtEmployeeRate ?? DEFAULT_PAYROLL_SETTINGS.bpjsJhtEmployeeRate,
    bpjsJpEmployeeRate: raw?.bpjsJpEmployeeRate ?? DEFAULT_PAYROLL_SETTINGS.bpjsJpEmployeeRate,
    bpjsJpSalaryCap: raw?.bpjsJpSalaryCap ?? DEFAULT_PAYROLL_SETTINGS.bpjsJpSalaryCap,
    bpjsJhtEmployerRate: raw?.bpjsJhtEmployerRate ?? DEFAULT_PAYROLL_SETTINGS.bpjsJhtEmployerRate,
    bpjsJpEmployerRate: raw?.bpjsJpEmployerRate ?? DEFAULT_PAYROLL_SETTINGS.bpjsJpEmployerRate,
    bpjsJkkRate: raw?.bpjsJkkRate ?? DEFAULT_PAYROLL_SETTINGS.bpjsJkkRate,
    bpjsJkmRate: raw?.bpjsJkmRate ?? DEFAULT_PAYROLL_SETTINGS.bpjsJkmRate,
    employerBpjsKesRate: raw?.employerBpjsKesRate ?? DEFAULT_PAYROLL_SETTINGS.employerBpjsKesRate,
    employerBpjsTkRate: raw?.employerBpjsTkRate ?? DEFAULT_PAYROLL_SETTINGS.employerBpjsTkRate,
    pph21IncludeEmployerPremiums:
      raw?.pph21IncludeEmployerPremiums ?? DEFAULT_PAYROLL_SETTINGS.pph21IncludeEmployerPremiums,
  };
}

/** Preset aturan payroll standar Project Nexa (Cut-Off tgl 18-17, 6 HK Senin-Sabtu, Cap 100%, tanpa denda telat). */
export function buildOutsourcingPayrollPreset(current?: PayrollSettings): Partial<PayrollSettings> {
  return {
    periodMode: 'cutoff',
    cutoffStartDay: 18,
    workDaysTargetMode: 'sixDaySchedule',
    defaultWorkDaysTarget: 26,
    holidaysCount: current?.holidaysCount ?? 0,
    capAtTargetDays: true,
    excludeRejectedAttendance: true,
    requireValidatedAttendance: false,
    requireClockOutForPay: false,
    bpjsKesehatanRate: 0,
    bpjsKetenagakerjaanRate: 0,
    bpjsJhtEmployeeRate: 0,
    bpjsJpEmployeeRate: 0,
    lateDeductionPerMinute: 0,
  };
}

/**
 * Menghitung jumlah hari kerja (Senin-Sabtu, Minggu libur) antara dua tanggal YYYY-MM-DD
 * inklusif — setara rumus Excel `=NETWORKDAYS.INTL(start, end, "0000001") - holidaysCount`.
 */
export function countSixDayWorkWeekDays(
  startDate: string,
  endDate: string,
  holidaysCount = 0
): number {
  if (!isValidIsoDateString(startDate) || !isValidIsoDateString(endDate)) {
    return DEFAULT_WORK_DAYS_TARGET;
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return DEFAULT_WORK_DAYS_TARGET;
  }
  let count = 0;
  for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
    const day = new Date(ms).getUTCDay();
    if (day !== 0) count += 1; // 0 = Minggu libur; Senin-Sabtu dihitung
  }
  const holidays = Math.max(0, Math.round(holidaysCount || 0));
  return Math.max(1, count - holidays);
}

function formatShortIndoDate(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  return `${d} ${SHORT_INDONESIAN_MONTHS[m - 1] ?? ''} ${y}`;
}

export interface PayrollPeriodRange {
  periodKey: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  rangeLabel: string;
  standardSixDayWorkDays: number;
}

/**
 * Menghitung rentang tanggal awal–akhir untuk suatu periode `YYYY-MM` berdasarkan mode
 * kalender (tgl 1 s.d. akhir bulan) atau cut-off (mis. tgl 18 bulan lalu s.d. tgl 17 bulan ini).
 */
export function resolvePayrollPeriodRange(
  periodKey: string,
  periodLabel: string,
  settings: Partial<PayrollSettings> = DEFAULT_PAYROLL_SETTINGS
): PayrollPeriodRange {
  const match = /^(\d{4})-(\d{2})$/.exec(periodKey.trim());
  const nowWib = getWibComponents();
  const year = match ? Number(match[1]) : nowWib.year;
  const month = match ? Number(match[2]) : nowWib.month + 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

  const mode = settings.periodMode ?? 'calendar';
  const rawCutoff = Math.round(Number(settings.cutoffStartDay ?? 18));
  const cutoffDay = Number.isFinite(rawCutoff) ? Math.min(28, Math.max(1, rawCutoff)) : 18;

  let startDate: string;
  let endDate: string;

  if (mode === 'cutoff' && cutoffDay > 1) {
    const prevDate = new Date(Date.UTC(year, month - 2, 1));
    const prevYear = prevDate.getUTCFullYear();
    const prevMonth = prevDate.getUTCMonth() + 1;
    const clampedStart = Math.min(cutoffDay, lastDayOfMonth(prevYear, prevMonth));
    const clampedEnd = Math.min(cutoffDay - 1, lastDayOfMonth(year, month));
    startDate = `${prevYear}-${pad(prevMonth)}-${pad(clampedStart)}`;
    endDate = `${year}-${pad(month)}-${pad(clampedEnd)}`;
  } else {
    startDate = `${year}-${pad(month)}-01`;
    endDate = `${year}-${pad(month)}-${pad(lastDayOfMonth(year, month))}`;
  }

  const standardSixDayWorkDays = countSixDayWorkWeekDays(
    startDate,
    endDate,
    settings.holidaysCount ?? 0
  );
  const rangeLabel = `${formatShortIndoDate(startDate)} – ${formatShortIndoDate(endDate)}`;

  return {
    periodKey,
    periodLabel,
    startDate,
    endDate,
    rangeLabel,
    standardSixDayWorkDays,
  };
}

/** Menggabungkan pengaturan payroll global dengan override khusus satu karyawan. */
export function resolveEffectivePayrollSettings(
  globalSettings: PayrollSettings = DEFAULT_PAYROLL_SETTINGS,
  userConfig?: Partial<UserPayrollConfig>,
  periodRange?: PayrollPeriodRange
): { settings: PayrollSettings; workDaysTarget: number } {
  const globalDefault =
    globalSettings.workDaysTargetMode === 'sixDaySchedule' && periodRange
      ? periodRange.standardSixDayWorkDays
      : Math.min(
          31,
          Math.max(1, Math.round(Number(globalSettings.defaultWorkDaysTarget ?? DEFAULT_WORK_DAYS_TARGET)))
        );

  const userRaw = userConfig?.workDaysTarget;
  const parsedUser = userRaw !== undefined && userRaw !== null ? Math.round(Number(userRaw)) : 0;
  const workDaysTarget =
    Number.isFinite(parsedUser) && parsedUser >= 1 && parsedUser <= 31 ? parsedUser : globalDefault;

  return {
    workDaysTarget,
    settings: {
      ...globalSettings,
      bpjsKesehatanRate: userConfig?.bpjsKesehatanRate ?? globalSettings.bpjsKesehatanRate,
      bpjsKetenagakerjaanRate:
        userConfig?.bpjsKetenagakerjaanRate ?? globalSettings.bpjsKetenagakerjaanRate,
      bpjsJhtEmployeeRate:
        userConfig?.bpjsJhtEmployeeRate ?? globalSettings.bpjsJhtEmployeeRate,
      bpjsJpEmployeeRate: userConfig?.bpjsJpEmployeeRate ?? globalSettings.bpjsJpEmployeeRate,
      bpjsJkkRate: userConfig?.bpjsJkkRate ?? globalSettings.bpjsJkkRate,
      bpjsJkmRate: userConfig?.bpjsJkmRate ?? globalSettings.bpjsJkmRate,
      lateDeductionPerMinute:
        userConfig?.lateDeductionPerMinute ?? globalSettings.lateDeductionPerMinute,
      overtimeRateMode: userConfig?.overtimeRateMode ?? globalSettings.overtimeRateMode,
      overtimeHourlyMultiplier:
        userConfig?.overtimeHourlyMultiplier ?? globalSettings.overtimeHourlyMultiplier,
      overtimeSessionRate: userConfig?.overtimeSessionRate ?? globalSettings.overtimeSessionRate,
    },
  };
}

/** Pengali jam lembur ke-2 dan seterusnya pada hari kerja (UU 13/2003 Pasal 78 ayat 2). */
export const OVERTIME_NEXT_HOUR_MULTIPLIER = 2;
/** Pengali lembur hari istirahat/libur: 7 jam pertama ×2, jam ke-8 ×3, jam ke-9 dst ×4. */
export const OVERTIME_RESTDAY_MULTIPLIERS = { first7: 2, eighth: 3, rest: 4 } as const;
/** Batas jam lembur hari kerja & hari libur per hari (Pasal 78 ayat 1 & 2). */
export const OVERTIME_MAX_HOURS_WEEKDAY = 4;
export const OVERTIME_MAX_HOURS_RESTDAY = 11;

/** true bila tanggal ISO jatuh pada hari Minggu (hari istirahat mingguan). */
export function isSundayIsoDate(isoDate: string | undefined): boolean {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return false;
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).getUTCDay() === 0;
}

/**
 * Insentif lembur satu pengajuan sesuai mode per jam / per sesi.
 *
 * Mode `perJam` mengikuti UU 13/2003 Pasal 78 ayat (2): upah sejam = 1/173 upah sebulan,
 * jam pertama ×1,5 (`overtimeHourlyMultiplier`) dan jam berikutnya ×2 pada hari kerja;
 * pada hari istirahat/libur 7 jam pertama ×2, jam ke-8 ×3, jam ke-9 dst ×4.
 */
export function calculateOvertimePayForRequest(
  request: Pick<OvertimeRequest, 'hours'> & { date?: string },
  baseSalary: number,
  settings: PayrollSettings = DEFAULT_PAYROLL_SETTINGS
): number {
  if (settings.overtimeRateMode === 'perSesi') {
    return Math.max(0, Math.round(settings.overtimeSessionRate));
  }
  const hours = Math.max(0, Number(request.hours) || 0);
  if (hours <= 0) return 0;
  const hourlyRate = baseSalary / 173;
  if (isSundayIsoDate(request.date)) {
    const capped = Math.min(OVERTIME_MAX_HOURS_RESTDAY, hours);
    const first7 = Math.min(capped, 7);
    const eighth = capped > 7 ? 1 : 0;
    const rest = Math.max(0, capped - 8);
    const weightedHours =
      first7 * OVERTIME_RESTDAY_MULTIPLIERS.first7 +
      eighth * OVERTIME_RESTDAY_MULTIPLIERS.eighth +
      rest * OVERTIME_RESTDAY_MULTIPLIERS.rest;
    return Math.round(hourlyRate * weightedHours);
  }
  const firstHour = Math.min(hours, 1) * settings.overtimeHourlyMultiplier;
  const nextHours = Math.max(0, hours - 1) * OVERTIME_NEXT_HOUR_MULTIPLIER;
  return Math.round(hourlyRate * (firstHour + nextHours));
}

/**
 * Format laporan yang wajib dikirim karyawan untuk satu tugas.
 * Mendukung lebih dari satu format sekaligus (mis. gambar + dokumen).
 */
export function requiredReportFormats(
  task: Pick<TodoTask, 'reportTypeRequired' | 'reportTypes'>
): Array<'pesan' | 'gambar' | 'dokumen'> {
  const raw =
    task.reportTypes && task.reportTypes.length > 0 ? task.reportTypes : [task.reportTypeRequired];
  if (raw.includes('semua')) return ['pesan', 'gambar', 'dokumen'];
  const chosen = new Set(raw);
  return (['pesan', 'gambar', 'dokumen'] as const).filter((format) => chosen.has(format));
}

/** Label manusiawi untuk daftar format laporan, mis. "Gambar + Dokumen". */
export function formatReportTypesLabel(formats: Array<'pesan' | 'gambar' | 'dokumen'>): string {
  const LABELS: Record<'pesan' | 'gambar' | 'dokumen', string> = {
    pesan: 'Pesan',
    gambar: 'Gambar',
    dokumen: 'Dokumen',
  };
  return formats.map((format) => LABELS[format]).join(' + ');
}

/** Nilai nominal satu komponen gaji untuk karyawan tertentu. */
export function resolvePayslipComponentAmount(
  component: PayslipComponent,
  employee: Employee
): number {
  if (component.basis === 'persenGajiPokok') {
    return Math.round((employee.baseSalary * component.amount) / 100);
  }
  return Math.round(component.amount);
}

/** Label ringkas basis komponen, mis. "1.5% gaji pokok" atau "Rp 250.000". */
export function formatPayslipComponentBasis(component: PayslipComponent): string {
  if (component.basis === 'persenGajiPokok') {
    const pct = Number(component.amount.toFixed(2));
    return `${pct}% gaji pokok`;
  }
  return formatRupiah(component.amount);
}

/**
 * Komponen gaji yang berlaku untuk seorang karyawan: global, divisi karyawan,
 * dan komponen khusus karyawan tersebut. Komponen nonaktif diabaikan.
 */
export function resolvePayslipComponents(
  employee: Employee,
  components: PayslipComponent[] = []
): { earnings: PayslipLineItem[]; deductions: PayslipLineItem[] } {
  const earnings: PayslipLineItem[] = [];
  const deductions: PayslipLineItem[] = [];

  for (const component of components) {
    if (!component.active) continue;
    if (component.scope === 'employee' && component.employeeUid !== employee.uid) continue;
    if (component.scope === 'division' && component.division !== employee.division) continue;

    const amount = resolvePayslipComponentAmount(component, employee);
    if (amount === 0) continue;
    const line: PayslipLineItem = {
      code: component.id,
      label: component.name,
      amount,
      kind: component.kind,
    };
    if (component.kind === 'earning') earnings.push(line);
    else deductions.push(line);
  }

  // Tunjangan lama (`employees.position_allowance`, `meal_transport_allowance`) tetap
  // dibayar selama migrasi 06 belum dijalankan. Setelah migrasi, kedua nilai itu sudah
  // menjadi komponen gaji dengan id `comp-jabatan-<uid>` / `comp-makan-<uid>`, jadi
  // baris lama di bawah ini otomatis berhenti agar tidak dobel.
  const componentIds = new Set(components.map((component) => component.id));
  const legacyPosition = componentIds.has(`comp-jabatan-${employee.uid}`)
    ? 0
    : Math.max(0, Math.round(Number(employee.positionAllowance ?? 0)));
  const legacyMeal = componentIds.has(`comp-makan-${employee.uid}`)
    ? 0
    : Math.max(0, Math.round(Number(employee.mealTransportAllowance ?? 0)));
  if (legacyPosition > 0) {
    earnings.push({
      code: 'LEGACY_JABATAN',
      label: 'Tunjangan Jabatan (data lama)',
      amount: legacyPosition,
      kind: 'earning',
    });
  }
  if (legacyMeal > 0) {
    earnings.push({
      code: 'LEGACY_MAKAN',
      label: 'Tunjangan Makan & Transport (data lama)',
      amount: legacyMeal,
      kind: 'earning',
    });
  }

  return { earnings, deductions };
}

/** Total komponen tunjangan (earning) bulanan yang berlaku untuk karyawan ini. */
export function resolveMonthlyAllowance(
  employee: Employee,
  components: PayslipComponent[] = []
): number {
  return resolvePayslipComponents(employee, components).earnings.reduce(
    (sum, line) => sum + line.amount,
    0
  );
}

/** Persentase potongan BPJS untuk label rincian slip. */
function formatRatePercent(rate: number): string {
  const percent = rate * 100;
  return `${Number(percent.toFixed(2))}%`;
}

/**
 * Menghitung nilai proporsional berdasar kehadiran: 0 bila tidak hadir,
 * dibatasi maksimal 100% (MIN(attendanceDays, workDaysTarget)) bila `capAtTargetDays = true`.
 */
function prorateByAttendance(
  monthlyAmount: number,
  attendanceDays: number,
  workDaysTarget: number,
  capAtTargetDays = true
): number {
  if (attendanceDays <= 0 || monthlyAmount <= 0 || workDaysTarget <= 0) return 0;
  const effectiveDays = capAtTargetDays ? Math.min(attendanceDays, workDaysTarget) : attendanceDays;
  if (effectiveDays === workDaysTarget) return Math.round(monthlyAmount);
  return Math.round((monthlyAmount * effectiveDays) / workDaysTarget);
}

/** Jenis izin/cuti yang tetap dibayar penuh (UU 13/2003 Pasal 79 & 93). */
export const PAID_LEAVE_TYPES: ReadonlyArray<LeaveRequest['type']> = [
  'Cuti Tahunan',
  'Izin Sakit',
  'Izin Khusus',
];

/** true bila jenis izin/cuti tetap dibayar; 'Izin Pribadi' sengaja tidak dibayar. */
export function isPaidLeaveType(type: LeaveRequest['type'] | ''): boolean {
  return (PAID_LEAVE_TYPES as readonly string[]).includes(type);
}

/**
 * Jumlah hari kerja (Senin–Sabtu) izin/cuti berbayar yang jatuh di dalam rentang periode
 * dan belum tercatat presensinya. Dipakai `calculatePayslip` supaya cuti yang disetujui
 * tidak memotong gaji.
 */
export function countPaidLeaveDays(params: {
  leaves: LeaveRequest[];
  uid: string;
  startDate: string;
  endDate: string;
  attendedDates?: ReadonlySet<string>;
}): number {
  const { leaves, uid, startDate, endDate, attendedDates } = params;
  if (!Array.isArray(leaves) || leaves.length === 0) return 0;
  if (!isValidIsoDateString(startDate) || !isValidIsoDateString(endDate)) return 0;
  const counted = new Set<string>();
  for (const leave of leaves) {
    if (leave.uid !== uid) continue;
    if (leave.status !== 'Disetujui') continue;
    if (!isPaidLeaveType(leave.type)) continue;
    const from = leave.startDate > startDate ? leave.startDate : startDate;
    const to = leave.endDate < endDate ? leave.endDate : endDate;
    if (!isValidIsoDateString(from) || !isValidIsoDateString(to) || to < from) continue;
    const fromMs = Date.parse(`${from}T00:00:00Z`);
    const toMs = Date.parse(`${to}T00:00:00Z`);
    for (let ms = fromMs; ms <= toMs; ms += 86_400_000) {
      const day = new Date(ms);
      if (day.getUTCDay() === 0) continue; // Minggu bukan hari kerja
      const isoDate = day.toISOString().slice(0, 10);
      if (attendedDates?.has(isoDate)) continue; // hari itu tetap dihitung dari presensi
      counted.add(isoDate);
    }
  }
  return counted.size;
}

/** Jumlah bulan masa kerja karyawan dalam satu tahun pajak (dasar batas biaya jabatan). */
export function employmentMonthsInYear(
  joinDate: string,
  resignDate: string | undefined,
  year: number
): number {
  const yearStart = `${year}-01`;
  const yearEnd = `${year}-12`;
  const joinMonth = joinDate?.slice(0, 7) ?? '';
  const resignMonth = resignDate?.slice(0, 7) ?? '';
  if (joinMonth && joinMonth > yearEnd) return 0;
  if (resignMonth && resignMonth < yearStart) return 0;
  const start = joinMonth.startsWith(String(year)) ? Number(joinMonth.slice(5, 7)) || 1 : 1;
  const end = resignMonth.startsWith(String(year)) ? Number(resignMonth.slice(5, 7)) || 12 : 12;
  const from = Math.min(12, Math.max(1, start));
  const to = Math.min(12, Math.max(0, end));
  return to >= from ? to - from + 1 : 0;
}

export const PAYOUT_STATUS_LABELS: Record<EmployeePayoutStatus, string> = {
  active: 'Aktif (Dibayarkan)',
  resign_paid: 'Resign — Dicairkan',
  resign_hold: 'Resign — Hold (Ditahan)',
  batal_join: 'Batal Join',
};

/**
 * Menghitung rincian slip gaji berdasarkan kehadiran aktual karyawan (sesuai periode
 * kalender atau cut-off mis. 18–17), validasi HRD, lembur disetujui, potongan BPJS,
 * keterlambatan, penyesuaian BOS, serta komponen khusus per karyawan.
 */
export function calculatePayslip(
  employee: Employee,
  periodKey: string,
  periodLabel: string,
  attendanceRecords: AttendanceRecord[],
  overtimeRequests: OvertimeRequest[],
  components: PayslipComponent[] = [],
  settings: PayrollSettings = DEFAULT_PAYROLL_SETTINGS,
  userConfig?: Partial<UserPayrollConfig>,
  /** Penghasilan periodik (THR/bonus/insentif) periode ini; hanya baris milik karyawan dipakai. */
  periodIncomes: EmployeePeriodIncome[] = [],
  /** Izin/cuti karyawan — cuti berbayar yang disetujui menambah hari dibayar. */
  leaves: LeaveRequest[] = [],
  /** Opsi perhitungan; `decemberReconciliation=false` memaksa TER bulanan (dipakai uji). */
  options: { decemberReconciliation?: boolean } = {}
): PayslipBreakdown {
  return calculatePayslipInternal(
    employee,
    periodKey,
    periodLabel,
    attendanceRecords,
    overtimeRequests,
    components,
    settings,
    userConfig,
    periodIncomes,
    leaves,
    options.decemberReconciliation !== false
  );
}

/**
 * Implementasi `calculatePayslip`. `allowDecemberReconciliation=false` hanya dipakai saat
 * menghitung slip Januari–November untuk rekonsiliasi masa pajak terakhir (mencegah rekursi).
 */
function calculatePayslipInternal(
  employee: Employee,
  periodKey: string,
  periodLabel: string,
  attendanceRecords: AttendanceRecord[],
  overtimeRequests: OvertimeRequest[],
  components: PayslipComponent[],
  settings: PayrollSettings,
  userConfig: Partial<UserPayrollConfig> | undefined,
  periodIncomes: EmployeePeriodIncome[],
  leaves: LeaveRequest[],
  allowDecemberReconciliation: boolean
): PayslipBreakdown {
  const periodRange = resolvePayrollPeriodRange(periodKey, periodLabel, settings);
  const { settings: effectiveSettings, workDaysTarget } = resolveEffectivePayrollSettings(
    settings,
    userConfig,
    periodRange
  );

  const excludeRejected = effectiveSettings.excludeRejectedAttendance ?? true;
  const requireValidated = effectiveSettings.requireValidatedAttendance ?? false;
  const requireClockOut = effectiveSettings.requireClockOutForPay ?? false;
  const capAtTarget = effectiveSettings.capAtTargetDays ?? true;

  const rawEmpAttendance = attendanceRecords.filter((r) => {
    if (r.uid !== employee.uid) return false;
    if (r.date < periodRange.startDate || r.date > periodRange.endDate) return false;
    if (excludeRejected && r.adminValidationStatus === 'Ditolak') return false;
    if (requireValidated && r.adminValidationStatus !== 'Valid') return false;
    if (requireClockOut && !r.clockOutTime) return false;
    return true;
  });

  const seenAttendanceDates = new Set<string>();
  const empAttendance = rawEmpAttendance.filter((r) => {
    if (seenAttendanceDates.has(r.date)) return false;
    seenAttendanceDates.add(r.date);
    return true;
  });

  const empOvertime = overtimeRequests.filter(
    (o) =>
      o.uid === employee.uid &&
      o.status === 'Disetujui' &&
      o.date >= periodRange.startDate &&
      o.date <= periodRange.endDate
  );

  const payoutStatus: EmployeePayoutStatus = userConfig?.payoutStatus ?? 'active';
  // Gaji ditahan/dibatalkan: slip sengaja dikosongkan.
  const isHeldOrCancelled = payoutStatus === 'resign_hold' || payoutStatus === 'batal_join';
  // Karyawan "resign — dicairkan" hanya dibayar sampai periode resign-nya. Periode
  // sesudah tanggal resign tidak boleh lagi membayar gaji/tunjangan/deduction apa pun;
  // kalau tidak, slip & Kertas Kerja PPh 21 bulan-bulan berikutnya terus berisi
  // tunjangan hantu dan potongan komponen global.
  const resignDate = userConfig?.resignDate;
  const isAfterResignation = Boolean(
    resignDate && isValidIsoDateString(resignDate) && periodRange.startDate > resignDate
  );
  const isPayrollSuspended = isHeldOrCancelled || isAfterResignation;

  const attendedDates = new Set(empAttendance.map((record) => record.date));
  // Cuti/izin berbayar yang disetujui (Cuti Tahunan, Izin Sakit, Izin Khusus) menambah
  // hari dibayar — sebelumnya hari cuti hanya memblokir presensi sehingga gaji terpotong.
  const paidLeaveDays =
    employee.attendanceExempt || isPayrollSuspended
      ? 0
      : countPaidLeaveDays({
          leaves,
          uid: employee.uid,
          startDate: periodRange.startDate,
          endDate: periodRange.endDate,
          attendedDates,
        });
  const attendanceDays = employee.attendanceExempt
    ? workDaysTarget
    : empAttendance.length + paidLeaveDays;
  const dailyBaseRate = Math.round(employee.baseSalary / workDaysTarget);

  const earnedBasePay = isPayrollSuspended
    ? 0
    : prorateByAttendance(employee.baseSalary, attendanceDays, workDaysTarget, capAtTarget);

  const overtimeHours = empOvertime.reduce((sum, item) => sum + item.hours, 0);
  const overtimePay = isPayrollSuspended
    ? 0
    : empOvertime.reduce(
        (sum, item) => sum + calculateOvertimePayForRequest(item, employee.baseSalary, effectiveSettings),
        0
      );
  const lateMinutesTotal = empAttendance.reduce((sum, item) => sum + (item.lateMinutes || 0), 0);
  const lateDeduction = isPayrollSuspended
    ? 0
    : lateMinutesTotal * effectiveSettings.lateDeductionPerMinute;

  const bosAddition = isPayrollSuspended ? 0 : Math.max(0, Math.round(userConfig?.bosAddition ?? 0));
  const bosDeduction = isPayrollSuspended ? 0 : Math.max(0, Math.round(userConfig?.bosDeduction ?? 0));
  const bosNote = userConfig?.bosNote?.trim() || undefined;

  const hasActivity = !isPayrollSuspended && (attendanceDays > 0 || overtimePay > 0 || bosAddition > 0);
  const bpjsBaseForEmployee =
    userConfig?.bpjsBaseMode === 'custom' && (userConfig.bpjsCustomBase ?? 0) > 0
      ? Number(userConfig.bpjsCustomBase)
      : employee.baseSalary;

  const bpjsKesehatan = hasActivity
    ? Math.round(bpjsBaseForEmployee * effectiveSettings.bpjsKesehatanRate)
    : 0;
  // Iuran karyawan dihitung terpisah: JHT 2% penuh, JP 1% dibatasi batas upah JP.
  const jhtEmployeeRate = effectiveSettings.bpjsJhtEmployeeRate ?? 0.02;
  const jpEmployeeRate = effectiveSettings.bpjsJpEmployeeRate ?? 0.01;
  const jpSalaryCap = Math.max(0, Number(effectiveSettings.bpjsJpSalaryCap ?? 0));
  const bpjsJht = hasActivity ? Math.round(bpjsBaseForEmployee * jhtEmployeeRate) : 0;
  const bpjsJp = hasActivity
    ? Math.round((jpSalaryCap > 0 ? Math.min(bpjsBaseForEmployee, jpSalaryCap) : bpjsBaseForEmployee) * jpEmployeeRate)
    : 0;
  const bpjsKetenagakerjaan = bpjsJht + bpjsJp;
  // Premi pemberi kerja (JKK/JKM/Kes) menambah dasar PPh 21, bukan take home karyawan.
  const employerPremiumsActive =
    effectiveSettings.pph21IncludeEmployerPremiums !== false && (userConfig?.employerBpjsActive ?? false);
  const employerKesRate = userConfig?.employerBpjsKesRate ?? effectiveSettings.employerBpjsKesRate ?? 0.04;
  const employerTkSplitRate =
    (effectiveSettings.bpjsJhtEmployerRate ?? 0.037) +
    (effectiveSettings.bpjsJpEmployerRate ?? 0.02) +
    (effectiveSettings.bpjsJkkRate ?? 0.0024) +
    (effectiveSettings.bpjsJkmRate ?? 0.003);
  const employerTkRate =
    userConfig?.employerBpjsTkRate ??
    (employerTkSplitRate > 0 ? employerTkSplitRate : effectiveSettings.employerBpjsTkRate ?? 0.0624);
  const employerBpjsKes =
    employerPremiumsActive && hasActivity ? Math.round(bpjsBaseForEmployee * employerKesRate) : 0;
  const employerBpjsTk =
    employerPremiumsActive && hasActivity ? Math.round(bpjsBaseForEmployee * employerTkRate) : 0;
  // Rincian premi JKK & JKM (bagian dari BPJS TK pemberi kerja) untuk kertas kerja PPh 21.
  const employerBpjsJkk =
    employerPremiumsActive && hasActivity
      ? Math.round(bpjsBaseForEmployee * (effectiveSettings.bpjsJkkRate ?? 0.0024))
      : 0;
  const employerBpjsJkm =
    employerPremiumsActive && hasActivity
      ? Math.round(bpjsBaseForEmployee * (effectiveSettings.bpjsJkmRate ?? 0.003))
      : 0;
  // Yang menjadi penghasilan bruto pajak karyawan hanyalah premi JKK, JKM, dan
  // Kesehatan pemberi kerja. Iuran JHT/JP pemberi kerja bukan penghasilan saat
  // disetor (baru taxed saat manfaatnya dibayar), jadi tidak boleh menambah dasar PPh 21.
  const employerPremiums = employerBpjsKes + employerBpjsJkk + employerBpjsJkm;
  const { earnings: extraEarnings, deductions: extraDeductions } = isPayrollSuspended
    ? { earnings: [], deductions: [] }
    : resolvePayslipComponents(employee, components);

  const earnings: PayslipLineItem[] = [
    {
      code: 'BASE',
      label: `Gaji Kehadiran (${attendanceDays}/${workDaysTarget} hari${
        paidLeaveDays > 0 ? ` • ${paidLeaveDays} hari cuti dibayar` : ''
      } • ${formatRupiah(dailyBaseRate)}/hadir)`,
      amount: earnedBasePay,
      kind: 'earning',
    },
  ];
  if (overtimePay > 0) {
    earnings.push({
      code: 'OVERTIME',
      label:
        effectiveSettings.overtimeRateMode === 'perSesi'
          ? `Insentif Lembur (${empOvertime.length} sesi)`
          : `Insentif Lembur (${overtimeHours} jam)`,
      amount: overtimePay,
      kind: 'earning',
    });
  }
  if (bosAddition > 0) {
    earnings.push({
      code: 'BOS_ADD',
      label: bosNote ? `Tambahan BOS (${bosNote})` : 'Tambahan BOS (Refund / Kurang Bayar)',
      amount: bosAddition,
      kind: 'earning',
    });
  }
  const periodIncomeRows = isPayrollSuspended
    ? []
    : periodIncomes.filter(
        (item) =>
          item.uid === employee.uid &&
          item.periodKey === periodKey &&
          Number(item.amount) > 0
      );
  const periodIncomeTotal = periodIncomeRows.reduce((sum, item) => sum + Math.round(Number(item.amount)), 0);
  periodIncomeRows.forEach((item) => {
    earnings.push({
      code: `PERIOD_${item.kind}`,
      label: item.note ? `${PERIOD_INCOME_LABELS[item.kind]} (${item.note})` : PERIOD_INCOME_LABELS[item.kind],
      amount: Math.round(Number(item.amount)),
      kind: 'earning',
    });
  });

  earnings.push(...extraEarnings);
  // Seluruh tunjangan (Tunjangan Jabatan, Makan & Transport, dsb.) kini berupa komponen
  // gaji yang dikelola Admin HRD, bukan kolom tetap pada data karyawan.
  const allowanceTotal = extraEarnings.reduce((sum, line) => sum + line.amount, 0);

  const grossPay = earnings.reduce((sum, line) => sum + line.amount, 0);
  // PPh 21 (PP 58/2023 jo. PMK 168/2023): dasar pemotongan = penghasilan bruto bulan ini,
  // termasuk premi JKK/JKM/Kes yang dibayar perusahaan. Premi itu bukan uang yang diterima
  // karyawan (tidak menambah bruto tunai/take home), tetapi pajaknya dipotong dari gaji.
  const pph21TaxableGross = grossPay + employerPremiums;
  const pph21Result = computeEmployeeMonthlyPph21(employee, pph21TaxableGross);
  const pph21Ptkp = pph21Result.ptkp;
  const pph21Ter = pph21Result.category;
  const pph21Method = pph21Result.method;
  // PPh 21 dihitung dari bruto kena pajak yang benar-benar ada. Tunjangan tetap
  // dibayar penuh tanpa melihat kehadiran, jadi bruto > 0 harus tetap kena pajak
  // walau periode itu tanpa absen/lembur (mis. cuti panjang atau bulan berjalan).
  const hasTaxableIncome = pph21TaxableGross > 0;
  let pph21 = hasTaxableIncome ? Math.round(pph21Result.amount) : 0;
  let pph21DecemberReconciliation = false;
  let pph21SetahunTerutang = 0;
  let pph21WithheldBefore = 0;

  // Masa pajak terakhir (Desember): PPh 21 = PPh setahun (Pasal 17) − yang sudah dipotong
  // Jan–Nov (PP 58/2023). Tanpa ini slip Desember memakai TER bulanan sehingga total
  // setahun tidak pernah sama dengan kewajiban pada Kertas Kerja PPh 21.
  const periodYearMonth = /^(\d{4})-(\d{2})$/.exec(periodKey.trim());
  if (allowDecemberReconciliation && pph21Method === 'ter' && periodYearMonth?.[2] === '12' && !isPayrollSuspended) {
    const year = Number(periodYearMonth[1]);
    let brutoSetahun = pph21TaxableGross;
    let iuranSetahun = (bpjsJht ?? 0) + (bpjsJp ?? 0);
    let withheldBefore = 0;
    for (let month = 1; month <= 11; month += 1) {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      const previous = calculatePayslipInternal(
        employee,
        key,
        periodLabel,
        attendanceRecords,
        overtimeRequests,
        components,
        settings,
        userConfig,
        periodIncomes,
        leaves,
        false
      );
      brutoSetahun += previous.pph21TaxableGross ?? 0;
      iuranSetahun += (previous.bpjsJht ?? 0) + (previous.bpjsJp ?? 0);
      withheldBefore += previous.pph21;
    }
    const months = Math.max(1, employmentMonthsInYear(employee.joinDate, resignDate, year));
    const annual = computeAnnualPph21({
      brutoSetahun,
      iuranJhtJpSetahun: iuranSetahun,
      months,
      ptkp: pph21Ptkp,
      hasNpwp: Boolean(employee.npwpNumber?.trim()),
    });
    pph21SetahunTerutang = annual.pphTerutang;
    pph21WithheldBefore = withheldBefore;
    // Negatif = PPh setahun lebih kecil dari yang sudah dipotong → dikembalikan ke karyawan.
    pph21 = pph21SetahunTerutang - withheldBefore;
    pph21DecemberReconciliation = true;
  }

  const deductions: PayslipLineItem[] = [];
  if (bpjsKesehatan > 0) {
    deductions.push({
      code: 'BPJS_KES',
      label: `BPJS Kesehatan (${formatRatePercent(effectiveSettings.bpjsKesehatanRate)})`,
      amount: bpjsKesehatan,
      kind: 'deduction',
    });
  }
  if (bpjsJht > 0) {
    deductions.push({
      code: 'BPJS_JHT',
      label: `BPJS JHT (${formatRatePercent(jhtEmployeeRate)})`,
      amount: bpjsJht,
      kind: 'deduction',
    });
  }
  if (bpjsJp > 0) {
    deductions.push({
      code: 'BPJS_JP',
      label: `BPJS JP (${formatRatePercent(jpEmployeeRate)})`,
      amount: bpjsJp,
      kind: 'deduction',
    });
  }
  deductions.push({
    code: 'PPH21',
    label: pph21DecemberReconciliation
      ? `PPh 21 Desember (setahun Pasal 17 − Jan–Nov, PTKP ${pph21Ptkp})`
      : pph21Method === 'pasal17'
        ? `PPh 21 (Pasal 17 · 50% bruto, PTKP ${pph21Ptkp})`
        : `PPh 21 (${pph21Ter ?? 'TER'}, PTKP ${pph21Ptkp})`,
    amount: pph21,
    kind: 'deduction',
  });
  if (lateDeduction > 0) {
    deductions.push({
      code: 'LATE',
      label: `Potongan Keterlambatan (${lateMinutesTotal} menit)`,
      amount: lateDeduction,
      kind: 'deduction',
    });
  }
  if (bosDeduction > 0) {
    deductions.push({
      code: 'BOS_DED',
      label: bosNote ? `Potongan BOS (${bosNote})` : 'Potongan BOS',
      amount: bosDeduction,
      kind: 'deduction',
    });
  }
  deductions.push(...extraDeductions);

  const totalDeductions = deductions.reduce((sum, line) => sum + line.amount, 0);
  const netPay = Math.max(0, grossPay - totalDeductions);

  return {
    periodLabel,
    periodKey,
    periodRangeLabel: periodRange.rangeLabel,
    periodStartDate: periodRange.startDate,
    periodEndDate: periodRange.endDate,
    baseSalary: employee.baseSalary,
    allowanceTotal,
    workDaysTarget,
    dailyBaseRate,
    earnedBasePay,
    overtimeHours,
    overtimePay,
    grossPay,
    bpjsKesehatan,
    bpjsKetenagakerjaan,
    bpjsJht,
    bpjsJp,
    employerBpjsKes,
    employerBpjsTk,
    employerBpjsJkk,
    employerBpjsJkm,
    employerPremiums,
    periodIncomeTotal,
    pph21TaxableGross,
    pph21Method,
    pph21,
    pph21Ter,
    pph21Ptkp,
    paidLeaveDays,
    pph21DecemberReconciliation,
    pph21SetahunTerutang,
    pph21WithheldBefore,
    lateMinutesTotal,
    lateDeduction,
    totalDeductions,
    netPay,
    attendanceDays,
    payoutStatus,
    bosAddition,
    bosDeduction,
    bosNote,
    earnings,
    deductions,
    overtimeRateMode: effectiveSettings.overtimeRateMode,
  };
}

/**
 * Membersihkan baris nota tambahan invoice: buang baris tanpa deskripsi, kuantitas, atau harga satuan,
 * lalu hitung nilai per baris. Dipakai form Admin (sebelum simpan) dan perhitungan invoice.
 */
export function normalizeInvoiceCharges(raw: unknown): Array<InvoiceAdditionalCharge & { amount: number }> {
  if (!Array.isArray(raw)) return [];
  const cleaned: Array<InvoiceAdditionalCharge & { amount: number }> = [];
  raw.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') return;
    const item = entry as Partial<InvoiceAdditionalCharge>;
    const description = String(item.description ?? '').trim();
    const qty = Number(item.qty);
    const unitPrice = Math.max(0, Math.round(Number(item.unitPrice) || 0));
    if (!description || !Number.isFinite(qty) || qty <= 0 || unitPrice <= 0) return;
    const roundedQty = Math.round(qty * 100) / 100;
    cleaned.push({
      id: String(item.id || `chg_${idx + 1}`),
      description,
      qty: roundedQty,
      unit: String(item.unit ?? '').trim(),
      unitPrice,
      amount: Math.round(roundedQty * unitPrice),
    });
  });
  return cleaned;
}

/**
 * Menghitung rekap tagihan Invoice Klien Outsourcing (INV PAYROLL & INV IMUN) khusus Admin HRD.
 * Mengikuti rumus panduan Nexa Titan:
 * Total Biaya TK = Biaya Operasional Bruto + BPJS Kes Perusahaan (4%) + BPJS TK Perusahaan (6,24%) (+ BPU opsional)
 * Management Fee = Total Biaya TK * managementFeeRate (8%)
 * Subtotal = Total Biaya TK + Management Fee + Nota Tambahan (mis. peminjaman seragam, tanpa Management Fee)
 * DPP Nilai Lain = Management Fee * (11/12) -> PPN 12% = DPP * 12%
 * PPh 23 (2%) = Management Fee (atau Subtotal) * 2%
 * Grand Total = Subtotal + PPN - PPh 23
 */
export function calculateClientInvoice(params: {
  employees: Employee[];
  periodKey: string;
  periodLabel: string;
  attendance: AttendanceRecord[];
  overtimes: OvertimeRequest[];
  components?: PayslipComponent[];
  payrollSettings?: PayrollSettings;
  userPayrollConfigs?: Record<string, Partial<UserPayrollConfig>>;
  leaves?: LeaveRequest[];
}): InvoiceSummary {
  const {
    employees,
    periodKey,
    periodLabel,
    attendance,
    overtimes,
    components = [],
    payrollSettings = DEFAULT_PAYROLL_SETTINGS,
    userPayrollConfigs = {},
    leaves = [],
  } = params;

  const mergedSettings = mergePayrollSettings(payrollSettings);
  const invSettings = mergedSettings.invoiceSettings ?? DEFAULT_INVOICE_SETTINGS;
  const periodRange = resolvePayrollPeriodRange(periodKey, periodLabel, mergedSettings);

  const lines: InvoiceLineItem[] = [];
  const excludedEmployees: InvoiceSummary['excludedEmployees'] = [];

  for (const employee of employees) {
    const cfg = userPayrollConfigs[employee.uid];
    const payoutStatus: EmployeePayoutStatus = cfg?.payoutStatus ?? (employee.active ? 'active' : 'resign_hold');
    const includeFlag = cfg?.includeInInvoice;

    if (payoutStatus === 'resign_hold' || payoutStatus === 'batal_join') {
      excludedEmployees.push({
        employee,
        payoutStatus,
        reason: PAYOUT_STATUS_LABELS[payoutStatus],
      });
      continue;
    }
    if (includeFlag === false) {
      excludedEmployees.push({
        employee,
        payoutStatus,
        reason: 'Dikecualikan manual dari Invoice',
      });
      continue;
    }

    const slip = calculatePayslip(
      employee,
      periodKey,
      periodLabel,
      attendance,
      overtimes,
      components,
      mergedSettings,
      cfg,
      [],
      leaves
    );

    const bosDeduction = Math.max(0, Math.round(cfg?.bosDeduction ?? 0));
    // Biaya Operasional di INV PAYROLL = total penerimaan bruto dikurangi potongan BOS (sebelum BPJS karyawan).
    const operationalCost = Math.max(0, slip.grossPay - bosDeduction);

    const employerBpjsActive = cfg?.employerBpjsActive ?? false;
    const bpjsBaseAmount =
      cfg?.bpjsBaseMode === 'custom' && (cfg.bpjsCustomBase ?? 0) > 0
        ? Math.round(Number(cfg.bpjsCustomBase))
        : employee.baseSalary;

    const kesRate = cfg?.employerBpjsKesRate ?? invSettings.employerBpjsKesRate;
    const tkRate = cfg?.employerBpjsTkRate ?? invSettings.employerBpjsTkRate;

    const hasPayActivity = operationalCost > 0 || employerBpjsActive;
    const employerBpjsKes =
      employerBpjsActive && hasPayActivity ? Math.round(bpjsBaseAmount * kesRate) : 0;
    const employerBpjsTk =
      employerBpjsActive && hasPayActivity ? Math.round(bpjsBaseAmount * tkRate) : 0;
    const bpjsBpu = Math.max(0, Math.round(cfg?.bpjsBpuAmount ?? 0));

    const bpuInLine = invSettings.includeBpuInMainInvoice ? bpjsBpu : 0;
    const totalEmployeeCost = operationalCost + employerBpjsKes + employerBpjsTk + bpuInLine;
    const managementFee = Math.round(totalEmployeeCost * invSettings.managementFeeRate);
    const totalBeforeTax = totalEmployeeCost + managementFee;

    const dppLine = invSettings.useDppNilaiLain
      ? (managementFee * invSettings.dppRatioNumerator) / Math.max(1, invSettings.dppRatioDenominator)
      : managementFee;
    const ppnAllocated = Math.round(dppLine * invSettings.ppnRate);
    const pph23LineBase = invSettings.pph23Basis === 'subtotal' ? totalBeforeTax : managementFee;
    const pph23Allocated = Math.round(pph23LineBase * invSettings.pph23Rate);
    const totalLineInvoice = totalBeforeTax + ppnAllocated - pph23Allocated;

    lines.push({
      employee,
      slip,
      payoutStatus,
      resignDate: cfg?.resignDate ?? '',
      workBranch: cfg?.workBranch || employee.workRegion || employee.division,
      poNumber: cfg?.poNumber ?? '',
      operationalCost,
      employerBpjsActive,
      bpjsBaseAmount,
      employerBpjsKes,
      employerBpjsTk,
      bpjsBpu,
      totalEmployeeCost,
      managementFee,
      totalBeforeTax,
      ppnAllocated,
      pph23Allocated,
      totalLineInvoice,
    });
  }

  const totalOperationalCost = lines.reduce((sum, l) => sum + l.operationalCost, 0);
  const totalEmployerBpjsKes = lines.reduce((sum, l) => sum + l.employerBpjsKes, 0);
  const totalEmployerBpjsTk = lines.reduce((sum, l) => sum + l.employerBpjsTk, 0);
  const totalBpuAll = lines.reduce((sum, l) => sum + l.bpjsBpu, 0);
  const totalBpuInInvoice = invSettings.includeBpuInMainInvoice ? totalBpuAll : 0;
  const totalBpuSeparate = invSettings.includeBpuInMainInvoice ? 0 : totalBpuAll;
  const totalBiayaTenagaKerja =
    totalOperationalCost + totalEmployerBpjsKes + totalEmployerBpjsTk + totalBpuInInvoice;

  const managementFee = Math.round(totalBiayaTenagaKerja * invSettings.managementFeeRate);
  const subtotalBiayaTenagaKerja = totalBiayaTenagaKerja + managementFee;

  // Nota tambahan periode ini (mis. peminjaman seragam): tanpa Management Fee, ikut Subtotal Tagihan & PPN.
  const periodExtras = invSettings.periodExtras?.[periodKey];
  const additionalCharges = normalizeInvoiceCharges(periodExtras?.charges);
  const additionalNote = String(periodExtras?.note ?? '').trim();
  const totalAdditionalCharges = additionalCharges.reduce((sum, c) => sum + c.amount, 0);

  const subtotalTagihan = subtotalBiayaTenagaKerja + totalAdditionalCharges;
  const dppNilaiLain = invSettings.useDppNilaiLain
    ? Math.round(
        (managementFee * invSettings.dppRatioNumerator) / Math.max(1, invSettings.dppRatioDenominator)
      )
    : managementFee;
  const dppAdditionalCharges = invSettings.useDppNilaiLain
    ? Math.round(
        (totalAdditionalCharges * invSettings.dppRatioNumerator) /
          Math.max(1, invSettings.dppRatioDenominator)
      )
    : totalAdditionalCharges;
  const ppnAmount = Math.round((dppNilaiLain + dppAdditionalCharges) * invSettings.ppnRate);
  const pph23Base = invSettings.pph23Basis === 'subtotal' ? subtotalTagihan : managementFee;
  const pph23Amount = Math.round(pph23Base * invSettings.pph23Rate);
  const grandTotal = subtotalTagihan + ppnAmount - pph23Amount;
  const totalEmployeeNetPay = lines.reduce((sum, l) => sum + l.slip.netPay, 0);

  return {
    periodKey,
    periodLabel,
    periodRangeLabel: periodRange.rangeLabel,
    startDate: periodRange.startDate,
    endDate: periodRange.endDate,
    standardWorkDays: periodRange.standardSixDayWorkDays,
    settings: invSettings,
    lines,
    excludedEmployees,
    totalOperationalCost,
    totalEmployerBpjsKes,
    totalEmployerBpjsTk,
    totalBpuInInvoice,
    totalBpuSeparate,
    totalBiayaTenagaKerja,
    managementFee,
    subtotalBiayaTenagaKerja,
    additionalCharges,
    totalAdditionalCharges,
    dppAdditionalCharges,
    additionalNote,
    subtotalTagihan,
    dppNilaiLain,
    ppnAmount,
    pph23Amount,
    grandTotal,
    totalEmployeeNetPay,
  };
}

/**
 * Renders a GPS + Timestamp watermarked attendance snapshot onto an HTMLCanvasElement.
 */
export function renderWatermarkedPhoto(params: {
  video?: HTMLVideoElement | null;
  employeeName: string;
  nik: string;
  division: string;
  mode: 'MASUK' | 'PULANG';
  timestampLabel: string;
  lat: number;
  lng: number;
  locationLabel: string;
}): string {
  const canvas = document.createElement('canvas');
  const width = 640;
  const height = 480;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const hasLiveVideo =
    params.video && params.video.readyState >= 2 && params.video.videoWidth > 0;

  if (hasLiveVideo && params.video) {
    ctx.drawImage(params.video, 0, 0, width, height);
  } else {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, '#0B2453');
    grad.addColorStop(0.6, '#163A7A');
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(226, 179, 60, 0.16)';
    ctx.beginPath();
    ctx.arc(width / 2, 178, 72, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#D4A017';
    ctx.lineWidth = 3;
    ctx.stroke();

    const initials = params.employeeName
      .split(' ')
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase();
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 46px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials || 'SB', width / 2, 180);

    ctx.fillStyle = '#E2B33C';
    ctx.font = '600 14px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('VERIFIKASI KAMERA LIVE • PT SINAR BUNGA MAS', width / 2, 278);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  ctx.fillStyle = 'rgba(11, 36, 83, 0.85)';
  ctx.fillRect(16, 16, 250, 34);
  ctx.fillStyle = '#E2B33C';
  ctx.fillRect(16, 16, 5, 34);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`SBUM LIVE • ABSEN ${params.mode}`, 30, 38);

  const scrimY = height - 134;
  const scrimGrad = ctx.createLinearGradient(0, scrimY - 20, 0, height);
  scrimGrad.addColorStop(0, 'rgba(6, 18, 43, 0)');
  scrimGrad.addColorStop(0.2, 'rgba(6, 18, 43, 0.86)');
  scrimGrad.addColorStop(1, 'rgba(6, 18, 43, 0.96)');
  ctx.fillStyle = scrimGrad;
  ctx.fillRect(0, scrimY - 20, width, 154);

  ctx.fillStyle = '#D4A017';
  ctx.fillRect(20, scrimY + 8, width - 40, 2);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 18px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`${params.employeeName} (${params.nik})`, 20, scrimY + 34);

  ctx.fillStyle = '#E2B33C';
  ctx.font = '600 14px "JetBrains Mono", monospace';
  ctx.fillText(`WIB: ${params.timestampLabel}`, 20, scrimY + 58);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '13px "JetBrains Mono", monospace';
  ctx.fillText(`GPS: ${params.lat.toFixed(6)}, ${params.lng.toFixed(6)}`, 20, scrimY + 80);

  ctx.font = '13px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`Lokasi: ${params.locationLabel}`, 20, scrimY + 102);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '12px "Plus Jakarta Sans", sans-serif';
  ctx.fillText(`Divisi: ${params.division} • PT Sinar Bunga Mas`, 20, scrimY + 122);

  // Jaga ukuran hasil di bawah batas aplikasi (250 KB) dengan menurunkan kualitas JPEG.
  for (let quality = 0.84; quality >= 0.3; quality -= 0.06) {
    const encoded = canvas.toDataURL('image/jpeg', quality);
    if (estimateDataUrlBytes(encoded) <= MEDIA_MAX_BYTES) return encoded;
  }
  return canvas.toDataURL('image/jpeg', 0.3);
}

/**
 * Mengubah gambar sumber menjadi data URL JPEG persegi (crop tengah 1:1)
 * berukuran `size`px. Dipakai untuk foto profil karyawan agar selalu kotak
 * dan ukurannya kecil (aman disimpan pada dokumen Firestore).
 */
export function renderSquareAvatar(image: HTMLImageElement, size = 256): string {
  const srcW = image.naturalWidth || image.width;
  const srcH = image.naturalHeight || image.height;
  const side = Math.min(srcW, srcH);
  if (!side) throw new Error('Ukuran gambar tidak valid.');

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia di peramban ini.');

  const sx = (srcW - side) / 2;
  const sy = (srcH - side) / 2;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(image, sx, sy, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export interface StaffDutyInfo {
  mySchedule: ScheduleEntry | null;
  shiftCode: ShiftCode;
  isBackup: boolean;
  replacedName?: string;
  dutyPartners: Employee[];
  backupStaff: Employee | null;
}

/**
 * Mencari informasi tugas jaga untuk staf tertentu pada suatu tanggal:
 * - Rekan kerja yang bertugas bersama di shift yang sama.
 * - Staf cadangan (backup) untuk shift tersebut.
 * - Status apakah staf login bertugas sebagai staf utama atau backup.
 */
export function getStaffDutyInfo(params: {
  uid: string;
  date: string;
  schedules: ScheduleEntry[];
  employees: Employee[];
  fallbackShift: ShiftCode;
}): StaffDutyInfo {
  const { uid, date, schedules, employees, fallbackShift } = params;
  const user = employees.find((e) => e.uid === uid);
  const mySchedule = schedules.find((s) => s.uid === uid && s.date === date) ?? null;
  const shiftCode = mySchedule?.shiftCode ?? fallbackShift;
  const isBackup = Boolean(mySchedule?.isBackup);
  const division = user?.division;

  // Jadwal di shift & tanggal yang sama (divisi sama jika ada)
  const sameShiftSchedules = schedules.filter((s) => {
    if (s.date !== date || s.shiftCode !== shiftCode) return false;
    if (division) {
      const emp = employees.find((e) => e.uid === s.uid);
      if (emp && emp.division !== division) return false;
    }
    return true;
  });

  const dutyPartners: Employee[] = [];
  let backupStaff: Employee | null = null;

  for (const s of sameShiftSchedules) {
    const emp = employees.find((e) => e.uid === s.uid);
    if (!emp) continue;
    if (s.isBackup) {
      if (!backupStaff) backupStaff = emp;
    } else {
      if (s.uid !== uid) {
        dutyPartners.push(emp);
      }
    }
  }

  return {
    mySchedule,
    shiftCode,
    isBackup,
    replacedName: mySchedule?.replacedName,
    dutyPartners,
    backupStaff,
  };
}

export interface ShiftRoster {
  shiftCode: ShiftCode;
  division: string;
  primaryStaff: Employee[];
  backupStaff: Employee | null;
  entries: ScheduleEntry[];
}

/**
 * Mengelompokkan seluruh penugasan jaga pada suatu tanggal per shift & divisi.
 */
export function getShiftRostersForDate(params: {
  date: string;
  division?: string;
  schedules: ScheduleEntry[];
  employees: Employee[];
}): ShiftRoster[] {
  const { date, division, schedules, employees } = params;
  const relevant = schedules.filter((s) => {
    if (s.date !== date) return false;
    if (division) {
      const emp = employees.find((e) => e.uid === s.uid);
      if (emp && emp.division !== division) return false;
    }
    return true;
  });

  const groups = new Map<string, { shiftCode: ShiftCode; division: string; entries: ScheduleEntry[] }>();

  for (const s of relevant) {
    const emp = employees.find((e) => e.uid === s.uid);
    const div = emp?.division || division || 'Umum';
    const key = `${div}__${s.shiftCode}`;
    if (!groups.has(key)) {
      groups.set(key, { shiftCode: s.shiftCode, division: div, entries: [] });
    }
    groups.get(key)!.entries.push(s);
  }

  const rosters: ShiftRoster[] = [];
  for (const group of groups.values()) {
    const primaryStaff: Employee[] = [];
    let backupStaff: Employee | null = null;
    for (const ent of group.entries) {
      const emp = employees.find((e) => e.uid === ent.uid);
      if (!emp) continue;
      if (ent.isBackup) {
        if (!backupStaff) backupStaff = emp;
      } else {
        primaryStaff.push(emp);
      }
    }
    rosters.push({
      shiftCode: group.shiftCode,
      division: group.division,
      primaryStaff,
      backupStaff,
      entries: group.entries,
    });
  }

  return rosters;
}

export interface ScheduleGapWarning {
  date: string;
  division: string;
  shiftCode?: ShiftCode;
  type: 'no_schedule' | 'no_backup';
  message: string;
}

/**
 * Memeriksa peringatan bila ada jadwal yang belum dibuat atau belum ada staf backup:
 * - Divisi tidak memiliki satupun jadwal kerja pada tanggal tertentu.
 * - Shift pada tanggal tertentu memiliki staf jaga tetapi belum ada staf backup (cadangan).
 */
export function checkScheduleGaps(params: {
  divisions: string[];
  employees: Employee[];
  schedules: ScheduleEntry[];
  startDate: string; // YYYY-MM-DD
  daysCount?: number; // bawaan: 7 hari ke depan
}): ScheduleGapWarning[] {
  const { divisions, employees, schedules, startDate, daysCount = 7 } = params;
  const warnings: ScheduleGapWarning[] = [];
  const start = new Date(`${startDate}T00:00:00`);

  for (let i = 0; i < daysCount; i += 1) {
    const d = new Date(start.getTime() + i * 86_400_000);
    const isoDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;

    for (const div of divisions) {
      const activeDivEmployees = employees.filter((e) => e.division === div && e.active);
      if (activeDivEmployees.length === 0) continue;

      const divSchedulesOnDate = schedules.filter((s) => {
        if (s.date !== isoDate) return false;
        const emp = employees.find((e) => e.uid === s.uid);
        return emp && emp.division === div;
      });

      if (divSchedulesOnDate.length === 0) {
        warnings.push({
          date: isoDate,
          division: div,
          type: 'no_schedule',
          message: `Divisi ${div} belum memiliki jadwal kerja untuk ${isoDate}.`,
        });
      } else {
        // Cek apakah ada shift yang tidak memiliki backup
        const shiftMap = new Map<ShiftCode, ScheduleEntry[]>();
        for (const s of divSchedulesOnDate) {
          if (!shiftMap.has(s.shiftCode)) shiftMap.set(s.shiftCode, []);
          shiftMap.get(s.shiftCode)!.push(s);
        }
        for (const [code, entries] of shiftMap.entries()) {
          const hasBackup = entries.some((e) => e.isBackup === true);
          if (!hasBackup) {
            warnings.push({
              date: isoDate,
              division: div,
              shiftCode: code,
              type: 'no_backup',
              message: `Jadwal shift ${code} divisi ${div} pada ${isoDate} belum memiliki staf backup (cadangan).`,
            });
          }
        }
      }
    }
  }

  return warnings;
}

/** Judul lengkap dokumen perjanjian kerja berdasarkan tipe kontrak karyawan. */
export function contractTypeFullLabel(contractType: Employee['contractType']): string {
  if (contractType === 'PKO') return 'PERJANJIAN KEMITRAAN OPERASIONAL (PKO)';
  if (contractType === 'PKWTT') return 'PERJANJIAN KERJA WAKTU TIDAK TERTENTU (PKWTT)';
  return 'PERJANJIAN KERJA WAKTU TERTENTU (PKWT)';
}

/** Menambah `months` bulan kalender ke tanggal ISO `YYYY-MM-DD` (aman untuk akhir bulan). */
export function addMonthsToIsoDate(isoDate: string, months: number): string {
  if (!isValidIsoDateString(isoDate) || !Number.isFinite(months)) return isoDate;
  const [yearStr, monthStr, dayStr] = isoDate.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr) - 1;
  const day = Number(dayStr);
  const targetMonthIndex = month + Math.trunc(months);
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, normalizedMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayOfTargetMonth);
  return `${targetYear}-${String(normalizedMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}
/** Menambah `days` hari kalender ke tanggal ISO `YYYY-MM-DD` secara deterministik (UTC). */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  if (!isValidIsoDateString(isoDate) || !Number.isFinite(days)) return isoDate;
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + Math.trunc(days) * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Mencari catatan absensi aktif seorang karyawan untuk tanggal `isoDate`:
 * 1. Catatan absensi dengan `date === isoDate` bila sudah ada.
 * 2. Bila belum ada, catatan absensi kemarin (`isoDate - 1 hari`) yang belum absen pulang
 *    (`clockOutTime === ''`) dan shift-nya melintasi tengah malam (`MALAM` / `SECURITY24`).
 */
export function findActiveAttendanceForDate(params: {
  uid: string;
  isoDate: string;
  attendance: AttendanceRecord[];
  divisionShiftRules?: DivisionShiftRule[];
}): AttendanceRecord | null {
  const { uid, isoDate, attendance, divisionShiftRules = DEFAULT_DIVISION_SHIFT_RULES } = params;
  const exact = attendance.find((a) => a.uid === uid && a.date === isoDate);
  if (exact) return exact;
  const yesterdayIso = addDaysToIsoDate(isoDate, -1);
  const yesterdayOpen = attendance.find(
    (a) => a.uid === uid && a.date === yesterdayIso && Boolean(a.clockInTime) && !a.clockOutTime
  );
  if (!yesterdayOpen) return null;
  const rule = resolveDivisionShiftRule(yesterdayOpen.division, divisionShiftRules);
  const { end } = shiftWindowMinutes(yesterdayOpen.shiftCode, rule);
  return end > 1440 ? yesterdayOpen : null;
}

/** Selisih hari dari `todayIso` sampai `contractEnd` (<0 = berakhir, 0 = hari ini). */
export function contractRemainingDays(contractEnd: string, todayIso: string): number | null {
  if (!isValidIsoDateString(contractEnd) || !isValidIsoDateString(todayIso)) return null;
  const endMs = Date.parse(`${contractEnd}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  return Math.round((endMs - todayMs) / 86_400_000);
}

export interface ContractNotificationDraft {
  id:
    | 'contract-unuploaded'
    | 'contract-pending'
    | 'contract-rejected'
    | 'contract-verified'
    | 'contract-expiring';
  severity: 'warning' | 'success' | 'error';
  title: string;
  description: string;
  dismissible: boolean;
}

/**
 * Notifikasi kontrak kerja untuk karyawan: pengingat unggah dokumen bertanda
 * tangan, status verifikasi HRD, dan pengingat masa kontrak hampir berakhir.
 * `hrdReviewed` = dokumen perjanjian sudah diperiksa/disiapkan HRD.
 */
export function buildContractNotifications(input: {
  contractType: string;
  contractEnd: string;
  documentStatus: 'Belum' | 'Menunggu' | 'Valid' | 'Ditolak';
  reviewNotes?: string;
  hrdReviewed: boolean;
  isoDate: string;
  expiryWarningDays?: number;
}): ContractNotificationDraft[] {
  const {
    contractType,
    contractEnd,
    documentStatus,
    reviewNotes = '',
    hrdReviewed,
    isoDate,
    expiryWarningDays = 30,
  } = input;

  if (documentStatus === 'Belum') {
    return [
      {
        id: 'contract-unuploaded',
        severity: 'warning',
        title: hrdReviewed
          ? `Perjanjian Kerja (${contractType}) Sudah Diperiksa HRD — Unggah Dokumen Bertanda Tangan`
          : `Dokumen Perjanjian Kerja (${contractType}) Belum Diunggah`,
        description: hrdReviewed
          ? 'HRD sudah memeriksa isi perjanjian kerja Anda. Unduh PDF, minta Pihak Kedua menandatangani basah + materai Rp10.000, lalu unggah hasil pindaian di menu Dokumen.'
          : 'Dokumen perjanjian kerja sudah tersedia. Unduh PDF, tanda tangani basah + materai Rp10.000, lalu unggah hasil pindaian di menu Dokumen.',
        dismissible: false,
      },
    ];
  }

  if (documentStatus === 'Ditolak') {
    return [
      {
        id: 'contract-rejected',
        severity: 'error',
        title: `Dokumen Kontrak (${contractType}) Ditolak HRD — Unggah Ulang`,
        description: reviewNotes
          ? `Catatan HRD: ${reviewNotes}. Unggah hasil pindaian pengganti di menu Dokumen.`
          : 'Unggah hasil pindaian pengganti di menu Dokumen.',
        dismissible: false,
      },
    ];
  }

  const drafts: ContractNotificationDraft[] = [
    documentStatus === 'Menunggu'
      ? {
          id: 'contract-pending',
          severity: 'warning',
          title: `Dokumen Kontrak (${contractType}) Menunggu Verifikasi HRD`,
          description:
            'Dokumen bertanda tangan basah & bermaterai sudah diunggah dan sedang diperiksa Admin HRD.',
          dismissible: true,
        }
      : {
          id: 'contract-verified',
          severity: 'success',
          title: `Dokumen Kontrak (${contractType}) Sudah Diverifikasi HRD`,
          description: [
            'Dokumen bertanda tangan basah & bermaterai sudah diverifikasi HRD.',
            isValidIsoDateString(contractEnd) ? `Masa kerja tercatat hingga ${contractEnd}.` : '',
            'Tidak ada tindakan lanjutan.',
          ]
            .filter(Boolean)
            .join(' '),
          dismissible: true,
        },
  ];

  const daysLeft = contractRemainingDays(contractEnd, isoDate);
  if (daysLeft !== null && daysLeft <= expiryWarningDays) {
    drafts.push({
      id: 'contract-expiring',
      severity: daysLeft < 0 ? 'error' : 'warning',
      title:
        daysLeft < 0
          ? 'Masa Kontrak Kerja Telah Berakhir'
          : `Kontrak Kerja Berakhir dalam ${daysLeft} Hari`,
      description: `Tanggal akhir kontrak tercatat ${contractEnd}. Hubungi Admin HRD untuk perpanjangan.`,
      dismissible: true,
    });
  }
  return drafts;
}

/** Menghasilkan nomor surat, pembuka, dan pasal-pasal bawaan kontrak kerja bila belum dikustomisasi HRD. */
export function buildDefaultContractDocument(
  employee: Pick<Employee, 'nik' | 'contractType' | 'baseSalary' | 'leaveQuota'>,
  year = 2026
): { contractNumber: string; introText: string; clauses: string[]; notes: string } {
  if (employee.contractType === 'PKO') {
    return {
      contractNumber: `No. SBM/HRD/PKO/${employee.nik}/${year}`,
      introText: PKO_INTRO,
      clauses: buildPkoSampleClauses(),
      notes: '',
    };
  }
  return {
    contractNumber: `No. SBM/HRD/${employee.contractType}/${employee.nik}/${year}`,
    introText:
      'Pada hari ini dibuat kesepakatan hubungan kerja antara PT Sinar Bunga Mas (Pihak Pertama) dengan karyawan di bawah ini (Pihak Kedua):',
    clauses: [
      'Pihak Kedua wajib mematuhi SOP kehadiran digital PT Sinar Bunga Mas menggunakan Kamera Live ber-watermark GPS Timestamp sesuai jadwal shift yang ditetapkan.',
      `Kompensasi bulanan terdiri dari Gaji Pokok sebesar ${formatRupiah(employee.baseSalary)} serta tunjangan jabatan dan operasional sesuai peraturan perusahaan.`,
      `Hak cuti tahunan diberikan sebesar ${employee.leaveQuota} hari kerja per tahun setelah memenuhi masa kerja ketentuan peraturan ketenagakerjaan.`,
    ],
    notes: '',
  };
}

export interface LeaveBackupCandidate {
  uid: string;
  name: string;
  nik: string;
  date: string;
  shiftCode: ShiftCode;
}

export interface LeaveBackupCoverage {
  dates: string[];
  scheduledDutyDates: string[];
  scheduledBackupStaff: LeaveBackupCandidate[];
  primaryBackupUid: string;
  primaryBackupName: string;
  hasScheduledBackup: boolean;
}

/**
 * Mengecek apakah terdapat petugas backup / pengganti terjadwal di divisi yang sama
 * pada rentang tanggal pengajuan izin/cuti (`startDate` s/d `endDate`).
 */
export function checkLeaveBackupCoverage(params: {
  uid: string;
  division: Division;
  startDate: string;
  endDate: string;
  schedules: ScheduleEntry[];
  employees: Employee[];
}): LeaveBackupCoverage {
  const { uid, division, startDate, endDate, schedules, employees } = params;
  const days = calculateInclusiveDays(startDate, endDate);
  if (days <= 0 || !isValidIsoDateString(startDate)) {
    return {
      dates: [],
      scheduledDutyDates: [],
      scheduledBackupStaff: [],
      primaryBackupUid: '',
      primaryBackupName: '',
      hasScheduledBackup: false,
    };
  }

  const dates: string[] = [];
  const scheduledDutyDates: string[] = [];
  const scheduledBackupStaff: LeaveBackupCandidate[] = [];
  const startMs = Date.parse(`${startDate}T00:00:00Z`);

  for (let i = 0; i < Math.min(days, 60); i += 1) {
    const iso = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
    dates.push(iso);

    const myDuty = schedules.find((s) => s.uid === uid && s.date === iso && !s.isBackup);
    if (myDuty) scheduledDutyDates.push(iso);

    const backupEntries = schedules.filter((s) => {
      if (s.date !== iso || !s.isBackup || s.uid === uid) return false;
      if (myDuty && s.shiftCode !== myDuty.shiftCode) return false;
      const emp = employees.find((e) => e.uid === s.uid);
      return Boolean(emp && emp.active && emp.division === division);
    });

    for (const entry of backupEntries) {
      const emp = employees.find((e) => e.uid === entry.uid);
      if (!emp) continue;
      scheduledBackupStaff.push({
        uid: emp.uid,
        name: emp.name,
        nik: emp.nik,
        date: iso,
        shiftCode: entry.shiftCode,
      });
    }
  }

  const first = scheduledBackupStaff[0];
  return {
    dates,
    scheduledDutyDates,
    scheduledBackupStaff,
    primaryBackupUid: first?.uid ?? '',
    primaryBackupName: first?.name ?? '',
    hasScheduledBackup: scheduledBackupStaff.length > 0,
  };
}

export const UNREGISTERED_ACCOUNT_NOTICE =
  'Akun ini belum terdaftar di sistem HRD. Hubungi Admin HRD untuk mendaftarkan akun Anda lewat menu Data Karyawan.';

export function buildDeactivatedAccountNotice(employeeName?: string): string {
  return `Akun${employeeName ? ` ${employeeName}` : ' ini'} dinonaktifkan oleh Admin HRD, jadi tidak bisa dipakai masuk. Hubungi Admin HRD untuk mengaktifkan kembali.`;
}

export type EmployeeLoginAccessDecision =
  | { allowed: true; autoCreateBootstrapProfile: boolean }
  | { allowed: false; reason: 'unverified' | 'unregistered' | 'deactivated'; message: string };

/**
 * Gerbang otorisasi login karyawan/admin: hanya akun yang sudah terdaftar di
 * koleksi `employees/{uid}` (status aktif) atau Bootstrap Admin yang boleh masuk.
 * User baru yang login memakai Google tanpa didaftarkan Admin HRD wajib ditolak.
 */
export function evaluateEmployeeLoginAccess(params: {
  emailVerified: boolean;
  isBootstrapAdmin: boolean;
  employeeRecord: Pick<Employee, 'active' | 'name'> | null;
}): EmployeeLoginAccessDecision {
  if (!params.emailVerified) {
    return {
      allowed: false,
      reason: 'unverified',
      message: 'Email akun Anda belum diverifikasi. Periksa kotak masuk email lalu verifikasi terlebih dahulu.',
    };
  }
  if (params.employeeRecord) {
    if (params.employeeRecord.active === false) {
      return {
        allowed: false,
        reason: 'deactivated',
        message: buildDeactivatedAccountNotice(params.employeeRecord.name),
      };
    }
    return { allowed: true, autoCreateBootstrapProfile: false };
  }
  if (params.isBootstrapAdmin) {
    return { allowed: true, autoCreateBootstrapProfile: true };
  }
  return {
    allowed: false,
    reason: 'unregistered',
    message: UNREGISTERED_ACCOUNT_NOTICE,
  };
}

export type EmployeeDeletionDecision =
  | { allowed: true }
  | { allowed: false; reason: 'forbidden' | 'self' | 'bootstrap' | 'not_found'; message: string };

/**
 * Aturan penghapusan user oleh Admin HRD: hanya HRD yang boleh menghapus, dan akun
 * sendiri serta administrator utama (bootstrap admin) tidak boleh dihapus.
 */
export function evaluateEmployeeDeletion(params: {
  actorUid: string;
  actorRole: UserRole | null | undefined;
  target: Pick<Employee, 'uid' | 'email'> | null | undefined;
  bootstrapAdminEmail: string;
}): EmployeeDeletionDecision {
  if (params.actorRole !== 'hrd') {
    return {
      allowed: false,
      reason: 'forbidden',
      message: 'Hanya Admin HRD yang dapat menghapus user.',
    };
  }
  if (!params.target) {
    return {
      allowed: false,
      reason: 'not_found',
      message: 'User tidak ditemukan pada direktori.',
    };
  }
  if (params.target.uid === params.actorUid) {
    return {
      allowed: false,
      reason: 'self',
      message: 'Akun Anda sendiri tidak bisa dihapus.',
    };
  }
  if (
    params.bootstrapAdminEmail &&
    params.target.email.trim().toLowerCase() === params.bootstrapAdminEmail.trim().toLowerCase()
  ) {
    return {
      allowed: false,
      reason: 'bootstrap',
      message: 'Akun administrator utama tidak bisa dihapus.',
    };
  }
  return { allowed: true };
}

export const NO_SCHEDULE_ATTENDANCE_NOTICE =
  'Anda belum memiliki jadwal masuk kerja hari ini. Jadwal harus diinput oleh Supervisor atau Admin HRD terlebih dahulu.';

/** Ditampilkan untuk karyawan yang ditandai "bebas presensi" oleh Admin HRD. */
export const ATTENDANCE_EXEMPT_NOTICE =
  'Anda tidak diwajibkan melakukan presensi (bebas absen). Hubungi Admin HRD bila status ini perlu diubah.';

export interface AttendanceWindowInfo {
  inOpensAt: string;
  inClosesAt: string;
  outOpensAt: string;
  outClosesAt: string;
  earlyInMinutes: number;
  lateInMinutes: number;
  earlyOutMinutes: number;
  lateOutMinutes: number;
}

/**
 * Jendela absensi masuk & pulang dari menit shift + toleransi.
 * `endMinutes` wajib sudah dinormalkan melewati tengah malam (end <= start → +1440).
 * Dipakai mesin absensi (evaluateAttendanceAvailability) dan pratinjau UI agar keduanya sama.
 */
export function buildAttendanceWindow(
  startMinutes: number,
  endMinutes: number,
  tolerance: ShiftTolerance
): AttendanceWindowInfo {
  return {
    inOpensAt: minutesToTimeLabel(startMinutes - tolerance.earlyInMinutes),
    inClosesAt: minutesToTimeLabel(startMinutes + tolerance.lateInMinutes),
    outOpensAt: minutesToTimeLabel(endMinutes - tolerance.earlyOutMinutes),
    outClosesAt: minutesToTimeLabel(endMinutes + tolerance.lateOutMinutes),
    earlyInMinutes: tolerance.earlyInMinutes,
    lateInMinutes: tolerance.lateInMinutes,
    earlyOutMinutes: tolerance.earlyOutMinutes,
    lateOutMinutes: tolerance.lateOutMinutes,
  };
}

export type DocumentKindVerificationStatus = DocumentValidationStatus | 'Belum Diunggah';

export interface DocumentVerificationSummary {
  ktpUploaded: boolean;
  kkUploaded: boolean;
  ktpStatus: DocumentKindVerificationStatus;
  kkStatus: DocumentKindVerificationStatus;
  ktpNotes: string;
  kkNotes: string;
  isCompleteAndValidated: boolean;
  missingOrInvalidReasons: string[];
  blockReason: string | null;
}

/**
 * Mengevaluasi kelengkapan dan status validasi Admin HRD atas scan KTP dan KK karyawan.
 * Karyawan wajib mengunggah KTP dan KK serta divalidasi 'Valid' oleh Admin HRD sebelum
 * dapat melakukan presensi masuk.
 */
export function evaluateEmployeeDocumentVerification(params: {
  documents?: Partial<Record<EmployeeDocumentKind, string>>;
  meta?: Partial<Record<EmployeeDocumentKind, EmployeeDocumentValidationMeta>>;
}): DocumentVerificationSummary {
  const { documents = {}, meta = {} } = params;
  const ktpUploaded = Boolean(documents.ktp?.trim());
  const kkUploaded = Boolean(documents.kk?.trim());

  const ktpStatus: DocumentKindVerificationStatus = !ktpUploaded
    ? 'Belum Diunggah'
    : (meta.ktp?.validationStatus ?? 'Menunggu');
  const kkStatus: DocumentKindVerificationStatus = !kkUploaded
    ? 'Belum Diunggah'
    : (meta.kk?.validationStatus ?? 'Menunggu');

  const ktpNotes = (meta.ktp?.validationNotes ?? '').trim();
  const kkNotes = (meta.kk?.validationNotes ?? '').trim();

  const missingOrInvalidReasons: string[] = [];
  if (!ktpUploaded) {
    missingOrInvalidReasons.push('Scan/foto KTP belum diunggah.');
  } else if (ktpStatus === 'Ditolak') {
    missingOrInvalidReasons.push(
      `Foto KTP ditolak Admin HRD${ktpNotes ? `: ${ktpNotes}` : '. Unggah ulang foto KTP yang jelas & benar.'}`
    );
  } else if (ktpStatus !== 'Valid') {
    missingOrInvalidReasons.push('Scan/foto KTP sedang menunggu validasi Admin HRD.');
  }

  if (!kkUploaded) {
    missingOrInvalidReasons.push('Scan/foto Kartu Keluarga (KK) belum diunggah.');
  } else if (kkStatus === 'Ditolak') {
    missingOrInvalidReasons.push(
      `Foto KK ditolak Admin HRD${kkNotes ? `: ${kkNotes}` : '. Unggah ulang foto KK yang jelas & benar.'}`
    );
  } else if (kkStatus !== 'Valid') {
    missingOrInvalidReasons.push('Scan/foto Kartu Keluarga (KK) sedang menunggu validasi Admin HRD.');
  }

  const isCompleteAndValidated =
    ktpUploaded && kkUploaded && ktpStatus === 'Valid' && kkStatus === 'Valid';
  const blockReason = isCompleteAndValidated
    ? null
    : `Presensi belum dibuka karena data dokumen belum lengkap/divalidasi: ${missingOrInvalidReasons.join(' ')}`;

  return {
    ktpUploaded,
    kkUploaded,
    ktpStatus,
    kkStatus,
    ktpNotes,
    kkNotes,
    isCompleteAndValidated,
    missingOrInvalidReasons,
    blockReason,
  };
}

export interface AttendanceAvailability {
  todaySchedule: ScheduleEntry | null;
  hasSchedule: boolean;
  shiftCode: ShiftCode | null;
  shiftTemplate: ShiftTemplate | null;
  tolerance: ShiftTolerance | null;
  window: AttendanceWindowInfo | null;
  hasClockedIn: boolean;
  hasClockedOut: boolean;
  clockInGate: ClockGateResult;
  clockOutGate: ClockGateResult;
  canClockIn: boolean;
  canClockOut: boolean;
  clockInBlockReason: string | null;
  clockOutBlockReason: string | null;
  /** true = karyawan bebas presensi (tidak diwajibkan absen). */
  attendanceExempt: boolean;
}

/**
 * Mengevaluasi kelayakan presensi (Absen Masuk & Absen Pulang) untuk semua peran
 * (karyawan, supervisor, maupun admin HRD):
 * 1. Dokumen KTP & KK wajib diunggah dan berstatus Valid oleh Admin HRD (jika dicek).
 * 2. Wajib memiliki jadwal masuk kerja pada tanggal bersangkutan (diinput Admin/Supervisor).
 * 3. Tidak sedang menjalani izin/cuti disetujui dan akun berstatus aktif.
 * 4. Waktu saat ini berada di dalam rentang batas waktu masuk/pulang sesuai pengaturan divisi/shift.
 */
export function evaluateAttendanceAvailability(params: {
  uid: string;
  division: Division;
  isoDate: string;
  timeFull: string;
  schedules: ScheduleEntry[];
  divisionShiftRules?: DivisionShiftRule[];
  todayAttendance?: AttendanceRecord | null;
  approvedLeave?: LeaveRequest | null;
  active?: boolean;
  documentVerification?: DocumentVerificationSummary | null;
  /** true = karyawan bebas presensi; absen masuk/pulang selalu diblokir dengan pesan informatif. */
  attendanceExempt?: boolean;
}): AttendanceAvailability {
  const {
    uid,
    division,
    isoDate,
    timeFull,
    schedules,
    divisionShiftRules = DEFAULT_DIVISION_SHIFT_RULES,
    todayAttendance = null,
    approvedLeave = null,
    active = true,
    documentVerification = null,
    attendanceExempt = false,
  } = params;

  const rawTodaySchedule =
    schedules.find((sch) => sch.uid === uid && sch.date === isoDate) ?? null;
  const isOvernightCarryover = Boolean(
    todayAttendance &&
      todayAttendance.date !== isoDate &&
      todayAttendance.clockInTime &&
      !todayAttendance.clockOutTime
  );
  const carryoverSchedule: ScheduleEntry | null =
    isOvernightCarryover && todayAttendance
      ? schedules.find((sch) => sch.uid === uid && sch.date === todayAttendance.date) ?? {
          id: `sch_${uid}_${todayAttendance.date.replace(/-/g, '')}`,
          uid,
          nik: todayAttendance.nik,
          date: todayAttendance.date,
          shiftCode: todayAttendance.shiftCode,
          location: todayAttendance.clockInAddress || 'Kantor Pusat PT Sinar Bunga Mas',
          notes: '',
          patrolCompleted: false,
        }
      : null;
  const todaySchedule = isOvernightCarryover ? carryoverSchedule : rawTodaySchedule;
  const hasSchedule = Boolean(todaySchedule);
  const hasClockedIn = Boolean(todayAttendance?.clockInTime);
  const hasClockedOut = Boolean(todayAttendance?.clockOutTime);

  const shiftCode = todaySchedule?.shiftCode ?? null;
  const rule = resolveDivisionShiftRule(division, divisionShiftRules);
  const resolvedShift = shiftCode
    ? shiftTemplateForDivision(shiftCode, division, divisionShiftRules)
    : null;
  const tolerance = shiftCode ? resolveShiftTolerance(shiftCode, rule) : null;

  let windowInfo: AttendanceWindowInfo | null = null;
  if (shiftCode && tolerance) {
    const { start, end } = shiftWindowMinutes(shiftCode, rule);
    windowInfo = buildAttendanceWindow(start, end, tolerance);
  }

  const docsBlocked = Boolean(documentVerification && !documentVerification.isCompleteAndValidated);

  const clockInGate: ClockGateResult = !active
    ? { ok: false, error: 'Akun Anda sedang dinonaktifkan oleh Admin HRD.' }
    : attendanceExempt
      ? { ok: false, error: ATTENDANCE_EXEMPT_NOTICE }
      : docsBlocked
      ? {
          ok: false,
          error:
            documentVerification?.blockReason ??
            'Scan KTP & KK wajib diunggah dan divalidasi Admin HRD sebelum presensi.',
        }
      : approvedLeave
        ? {
            ok: false,
            error: `Anda tercatat ${approvedLeave.type} disetujui (${approvedLeave.startDate} s/d ${approvedLeave.endDate}), sehingga tidak dapat melakukan absensi.`,
          }
        : !shiftCode
          ? { ok: false, error: NO_SCHEDULE_ATTENDANCE_NOTICE }
          : validateClockIn(timeFull, shiftCode, rule);

  const outShiftCode = shiftCode ?? todayAttendance?.shiftCode ?? null;
  const outRule = todayAttendance?.division
    ? resolveDivisionShiftRule(todayAttendance.division, divisionShiftRules)
    : rule;

  const clockOutGate: ClockGateResult = !active
    ? { ok: false, error: 'Akun Anda sedang dinonaktifkan oleh Admin HRD.' }
    : attendanceExempt
      ? { ok: false, error: ATTENDANCE_EXEMPT_NOTICE }
      : approvedLeave
      ? {
          ok: false,
          error: `Anda tercatat ${approvedLeave.type} disetujui (${approvedLeave.startDate} s/d ${approvedLeave.endDate}), sehingga tidak dapat melakukan absensi.`,
        }
      : !hasSchedule
        ? { ok: false, error: NO_SCHEDULE_ATTENDANCE_NOTICE }
        : !hasClockedIn || !outShiftCode
          ? { ok: false, error: 'Anda belum melakukan Absen Masuk hari ini.' }
          : validateClockOut(timeFull, outShiftCode, outRule);

  const canClockIn =
    active &&
    !attendanceExempt &&
    !docsBlocked &&
    !approvedLeave &&
    hasSchedule &&
    !hasClockedIn &&
    clockInGate.ok;
  const canClockOut =
    active &&
    !attendanceExempt &&
    !approvedLeave &&
    hasSchedule &&
    hasClockedIn &&
    !hasClockedOut &&
    clockOutGate.ok;

  const clockInBlockReason = attendanceExempt
    ? ATTENDANCE_EXEMPT_NOTICE
    : canClockIn
      ? null
      : hasClockedIn
        ? 'Anda sudah melakukan Absen Masuk hari ini.'
        : !clockInGate.ok
          ? clockInGate.error
          : NO_SCHEDULE_ATTENDANCE_NOTICE;

  const clockOutBlockReason = attendanceExempt
    ? ATTENDANCE_EXEMPT_NOTICE
    : canClockOut
      ? null
      : hasClockedOut
        ? 'Anda sudah melakukan Absen Pulang hari ini.'
        : !clockOutGate.ok
          ? clockOutGate.error
          : NO_SCHEDULE_ATTENDANCE_NOTICE;

  return {
    todaySchedule,
    hasSchedule,
    shiftCode,
    shiftTemplate: resolvedShift,
    tolerance,
    window: windowInfo,
    hasClockedIn,
    hasClockedOut,
    clockInGate,
    clockOutGate,
    canClockIn,
    canClockOut,
    clockInBlockReason,
    clockOutBlockReason,
    attendanceExempt,
  };
}

export interface ShiftConfigSnapshot {
  divisions: string[];
  divisionShiftRules: DivisionShiftRule[];
  customShiftTemplates: ShiftTemplate[];
  hiddenShiftCodes: ShiftCode[];
}

/**
 * Menormalkan konfigurasi divisi, jam kerja, batas toleransi, dan katalog shift
 * agar bebas field `undefined` saat disimpan/disinkronkan lewat Firestore `/appSettings/shift_config`.
 */
export function normalizeShiftConfigSetting(
  raw?: Partial<ShiftConfigSnapshot> | null
): ShiftConfigSnapshot {
  const seenDiv = new Set<string>();
  const divisions: string[] = [];
  if (Array.isArray(raw?.divisions)) {
    for (const item of raw.divisions) {
      if (typeof item !== 'string') continue;
      const clean = item.trim().slice(0, 32);
      if (clean.length < 2) continue;
      const key = clean.toLowerCase();
      if (seenDiv.has(key)) continue;
      seenDiv.add(key);
      divisions.push(clean);
      if (divisions.length >= 50) break;
    }
  }

  const customShiftTemplates = normalizeCustomShiftTemplates(raw?.customShiftTemplates ?? []).map(
    (tpl) => ({
      code: tpl.code,
      name: tpl.name,
      label: tpl.label,
      startTime: tpl.startTime,
      endTime: tpl.endTime,
      toleranceMinutes: tpl.toleranceMinutes,
      earlyOutMinutes: tpl.earlyOutMinutes,
      lateOutMinutes: tpl.lateOutMinutes,
      custom: true as const,
      ...(tpl.hidden === true ? { hidden: true as const } : {}),
    })
  );

  const hiddenShiftCodes: ShiftCode[] = [];
  if (Array.isArray(raw?.hiddenShiftCodes)) {
    for (const code of raw.hiddenShiftCodes) {
      if (typeof code === 'string' && SHIFT_TEMPLATES[code] && !hiddenShiftCodes.includes(code)) {
        hiddenShiftCodes.push(code);
        if (hiddenShiftCodes.length >= 20) break;
      }
    }
  }

  const divisionShiftRules: DivisionShiftRule[] = [];
  if (Array.isArray(raw?.divisionShiftRules)) {
    for (const item of raw.divisionShiftRules) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Partial<DivisionShiftRule>;
      const divName = typeof rec.division === 'string' ? rec.division.trim().slice(0, 32) : '';
      if (divName.length < 2) continue;
      const allowedShiftCodes = Array.isArray(rec.allowedShiftCodes)
        ? Array.from(
            new Set(
              rec.allowedShiftCodes.filter(
                (c): c is ShiftCode => typeof c === 'string' && /^[A-Z0-9][A-Z0-9_]{0,14}[A-Z0-9]$/.test(c)
              )
            )
          )
        : [];
      if (allowedShiftCodes.length === 0) continue;
      const defaultShiftCode =
        typeof rec.defaultShiftCode === 'string' && allowedShiftCodes.includes(rec.defaultShiftCode)
          ? rec.defaultShiftCode
          : allowedShiftCodes[0];

      const shiftTimes: NonNullable<DivisionShiftRule['shiftTimes']> = {};
      if (rec.shiftTimes && typeof rec.shiftTimes === 'object') {
        for (const code of allowedShiftCodes) {
          const entry = rec.shiftTimes[code];
          const startTime = normalizeShiftTime(entry?.startTime);
          const endTime = normalizeShiftTime(entry?.endTime);
          if (startTime && endTime) {
            shiftTimes[code] = { startTime, endTime };
          }
        }
      }

      const shiftTolerances: NonNullable<DivisionShiftRule['shiftTolerances']> = {};
      if (rec.shiftTolerances && typeof rec.shiftTolerances === 'object') {
        for (const code of allowedShiftCodes) {
          const entry = rec.shiftTolerances[code];
          if (!entry || typeof entry !== 'object') continue;
          shiftTolerances[code] = {
            earlyInMinutes: normalizeToleranceMinutes(
              entry.earlyInMinutes,
              DEFAULT_SHIFT_TOLERANCE.earlyInMinutes
            ),
            lateInMinutes: normalizeToleranceMinutes(entry.lateInMinutes, 10),
            earlyOutMinutes: normalizeToleranceMinutes(
              entry.earlyOutMinutes,
              DEFAULT_SHIFT_TOLERANCE.earlyOutMinutes
            ),
            lateOutMinutes: normalizeToleranceMinutes(
              entry.lateOutMinutes,
              DEFAULT_SHIFT_TOLERANCE.lateOutMinutes
            ),
          };
        }
      }

      divisionShiftRules.push({
        division: divName,
        allowedShiftCodes,
        defaultShiftCode,
        shiftTimes,
        shiftTolerances,
        ...(rec.allowShiftSwap === false ? { allowShiftSwap: false } : {}),
        ...(typeof rec.updatedAt === 'string' && rec.updatedAt ? { updatedAt: rec.updatedAt } : {}),
      });
      if (divisionShiftRules.length >= 50) break;
    }
  }

  return {
    divisions,
    divisionShiftRules,
    customShiftTemplates,
    hiddenShiftCodes,
  };
}

const ALLOWED_TODO_IMAGE_MIMES: Record<string, true> = {
  'image/jpeg': true,
  'image/png': true,
  'image/webp': true,
};
const ALLOWED_TODO_DOC_MIMES: Record<string, true> = {
  'application/pdf': true,
  'application/msword': true,
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': true,
  'application/vnd.ms-excel': true,
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': true,
  'application/vnd.ms-powerpoint': true,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': true,
  'text/plain': true,
  'text/csv': true,
  'image/jpeg': true,
  'image/png': true,
  'image/webp': true,
};
const BLOCKED_TODO_EXTENSIONS = /\.(html?|svg|xhtml|js|mjs|cjs|ts|bat|cmd|ps1|sh|exe|dll|msi|vbs)$/i;
const ALLOWED_TODO_DOC_EXTENSIONS = /\.(pdf|docx?|xlsx?|pptx?|txt|csv|jpe?g|png|webp)$/i;

export function isAllowedTodoAttachmentFile(
  fileName: string,
  mimeType: string,
  kind: 'image' | 'document'
): boolean {
  const cleanName = fileName.trim();
  if (!cleanName || BLOCKED_TODO_EXTENSIONS.test(cleanName)) return false;
  const cleanMime = mimeType.trim().toLowerCase();
  if (kind === 'image') {
    return ALLOWED_TODO_IMAGE_MIMES[cleanMime] === true;
  }
  if (cleanMime) {
    return ALLOWED_TODO_DOC_MIMES[cleanMime] === true;
  }
  return ALLOWED_TODO_DOC_EXTENSIONS.test(cleanName);
}

export function safeTodoMediaUrl(
  url: string | undefined | null,
  kind: 'image' | 'document'
): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^(profiles|documents|attendance|todos|leaves)\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9._-]{1,160}$/.test(trimmed)) {
    const filePart = trimmed.split('/').pop() ?? '';
    if (/\.(svg|html?|js|mjs|exe|bat|cmd|sh)$/i.test(filePart)) return null;
    return trimmed;
  }
  const dataMatch = trimmed.match(/^data:([^;]+);base64,[A-Za-z0-9+/=]+$/);
  if (!dataMatch) return null;
  const mime = dataMatch[1].toLowerCase();
  if (kind === 'image') {
    return ALLOWED_TODO_IMAGE_MIMES[mime] === true ? trimmed : null;
  }
  return ALLOWED_TODO_DOC_MIMES[mime] === true ? trimmed : null;
}
