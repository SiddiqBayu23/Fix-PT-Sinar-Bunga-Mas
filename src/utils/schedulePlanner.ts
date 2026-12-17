/**
 * Perencana jadwal shift dari chat AI.
 *
 * Prinsip: model hanya menyebut **parameter** (divisi + rentang tanggal). Baris
 * jadwal dihitung aplikasi dari data nyata (karyawan aktif, shift yang diizinkan
 * divisi, cuti yang sudah disetujui), lalu HRD menekan "Simpan Jadwal".
 *
 * Aturan rotasi: karyawan diurutkan per nama, lalu pada hari ke-d karyawan ke-i
 * mendapat shift `shifts[(i + d) % shifts.length]` — semua shift terisi merata dan
 * bergilir tiap hari, tanpa ada yang selalu kena shift malam.
 */

export interface SchedulePlanEmployee {
  uid: string;
  name: string;
  division: string;
  active: boolean;
}

export interface SchedulePlanEntry {
  date: string;
  shiftCode: string;
  primaryUids: string[];
}

/** Penugasan yang sudah ada di database (dipakai untuk mencegah jadwal dobel). */
export interface ExistingScheduleAssignment {
  uid: string;
  date: string;
  shiftCode: string;
}

export interface ScheduleConflict {
  uid: string;
  name: string;
  date: string;
  existingShift: string;
  plannedShift: string;
}

export interface SchedulePlan {
  division: string;
  startDate: string;
  endDate: string;
  /** Semua tanggal dalam rentang (YYYY-MM-DD). */
  dates: string[];
  /** Shift yang dipakai (kode). */
  shifts: string[];
  entries: SchedulePlanEntry[];
  /** Total penugasan (karyawan × hari, tanpa yang cuti atau bentrok). */
  assignments: number;
  /** Karyawan yang dilewati karena cuti/izin disetujui. */
  skipped: Array<{ uid: string; name: string; date: string }>;
  /**
   * Penugasan yang dilewati karena pada tanggal itu karyawan sudah punya shift
   * LAIN. Rencana tidak menimpa jadwal lama tanpa persetujuan HRD.
   */
  conflicts: ScheduleConflict[];
  /** Penugasan yang sudah ada dengan shift yang sama (simpan ulang = idempoten). */
  alreadyScheduled: number;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return toIso(date);
}

/** Senin = 1 ... Minggu = 7. */
function isoWeekday(iso: string): number {
  const [year, month, day] = iso.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

export function listDates(startDate: string, endDate: string): string[] {
  if (!ISO_DATE.test(startDate) || !ISO_DATE.test(endDate)) return [];
  if (startDate > endDate) return [];
  const dates: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 400) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return dates;
}

/** Akhir bulan untuk tanggal tertentu (YYYY-MM-DD). */
function endOfMonth(iso: string): string {
  const [year, month] = iso.split('-').map(Number);
  return toIso(new Date(Date.UTC(year, month, 0)));
}

function startOfMonth(iso: string): string {
  const [year, month] = iso.split('-').map(Number);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-01`;
}

/**
 * Terjemahkan rentang tanggal dari bahasa alami.
 * Didukung: "hari ini", "besok", "minggu ini", "minggu depan", "bulan ini",
 * "bulan depan", "N hari", "seminggu", serta tanggal ISO eksplisit
 * ("2026-12-15", "2026-12-15 s/d 2026-12-21").
 */
export function resolveDateRange(text: string, today: string): { startDate: string; endDate: string } | null {
  const source = (text ?? '').toLowerCase();
  const isoTokens = (text ?? '').match(/\d{4}-\d{2}-\d{2}/g) ?? [];
  if (isoTokens.length >= 2) {
    const first = String(isoTokens[0]);
    const second = String(isoTokens[1]);
    return first <= second ? { startDate: first, endDate: second } : { startDate: second, endDate: first };
  }
  if (isoTokens.length === 1) {
    const only = String(isoTokens[0]);
    return { startDate: only, endDate: only };
  }

  if (/besok/.test(source)) {
    const date = addDays(today, 1);
    return { startDate: date, endDate: date };
  }
  if (/hari ini/.test(source)) {
    return { startDate: today, endDate: today };
  }
  if (/minggu depan|pekan depan/.test(source)) {
    const weekday = isoWeekday(today);
    const monday = addDays(today, 8 - weekday);
    return { startDate: monday, endDate: addDays(monday, 6) };
  }
  if (/minggu ini|pekan ini/.test(source)) {
    const weekday = isoWeekday(today);
    const monday = addDays(today, 1 - weekday);
    return { startDate: monday, endDate: addDays(monday, 6) };
  }
  if (/bulan depan/.test(source)) {
    const firstNext = addDays(endOfMonth(today), 1);
    return { startDate: firstNext, endDate: endOfMonth(firstNext) };
  }
  if (/bulan ini/.test(source)) {
    return { startDate: startOfMonth(today), endDate: endOfMonth(today) };
  }
  const days = /(\d{1,2})\s*hari/.exec(source);
  if (days) {
    const count = Math.min(31, Math.max(1, Number(days[1])));
    return { startDate: today, endDate: addDays(today, count - 1) };
  }
  if (/seminggu/.test(source)) {
    return { startDate: today, endDate: addDays(today, 6) };
  }
  return null;
}

export interface BuildSchedulePlanParams {
  employees: SchedulePlanEmployee[];
  division: string;
  /** Shift yang diizinkan untuk divisi ini (urutan = urutan rotasi). */
  shifts: string[];
  startDate: string;
  endDate: string;
  /** Tanggal cuti/izin disetujui per uid (YYYY-MM-DD). */
  leaveDatesByUid?: Record<string, string[]>;
  /** Jadwal yang sudah tersimpan; bentrok shift dilewati, bukan ditimpa. */
  existingSchedules?: ExistingScheduleAssignment[];
  /** Batas jumlah hari yang direncanakan sekaligus (bawaan 31). */
  maxDays?: number;
}

/** Susun usulan jadwal: rotasi merata, lewati karyawan yang cuti. */
export function buildSchedulePlan(params: BuildSchedulePlanParams): SchedulePlan {
  const { employees, division, startDate, endDate, leaveDatesByUid = {} } = params;
  const maxDays = params.maxDays ?? 31;
  const dates = listDates(startDate, endDate).slice(0, maxDays);
  const shifts = params.shifts.filter((shift) => shift.trim().length > 0);
  const roster = employees
    .filter((employee) => employee.active && employee.division === division)
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  const plan: SchedulePlan = {
    division,
    startDate,
    endDate,
    dates,
    shifts,
    entries: [],
    assignments: 0,
    skipped: [],
    conflicts: [],
    alreadyScheduled: 0,
  };
  if (dates.length === 0 || shifts.length === 0 || roster.length === 0) return plan;

  const existingShiftByUidDate = new Map<string, string>();
  for (const item of params.existingSchedules ?? []) {
    existingShiftByUidDate.set(`${item.uid}|${item.date}`, item.shiftCode);
  }

  const byKey = new Map<string, string[]>();
  dates.forEach((date, dayIndex) => {
    roster.forEach((employee, employeeIndex) => {
      const onLeave = (leaveDatesByUid[employee.uid] ?? []).includes(date);
      if (onLeave) {
        plan.skipped.push({ uid: employee.uid, name: employee.name, date });
        return;
      }
      const shiftCode = shifts[(employeeIndex + dayIndex) % shifts.length];
      const existingShift = existingShiftByUidDate.get(`${employee.uid}|${date}`);
      if (existingShift) {
        if (existingShift !== shiftCode) {
          plan.conflicts.push({
            uid: employee.uid,
            name: employee.name,
            date,
            existingShift,
            plannedShift: shiftCode,
          });
          return;
        }
        plan.alreadyScheduled += 1;
      }
      const key = `${date}|${shiftCode}`;
      const bucket = byKey.get(key);
      if (bucket) bucket.push(employee.uid);
      else byKey.set(key, [employee.uid]);
      plan.assignments += 1;
    });
  });

  plan.entries = Array.from(byKey, ([key, primaryUids]) => {
    const [date, shiftCode] = key.split('|');
    return { date, shiftCode, primaryUids };
  }).sort((a, b) => (a.date === b.date ? a.shiftCode.localeCompare(b.shiftCode) : a.date.localeCompare(b.date)));

  plan.conflicts.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name, 'id') : a.date.localeCompare(b.date)));

  return plan;
}

/** Kumpulkan tanggal cuti yang sudah disetujui, per uid. */
export function collectApprovedLeaveDates(
  leaves: Array<{
    uid: string;
    startDate: string;
    endDate: string;
    status: string;
    hrdStatus?: string;
    supervisorStatus?: string;
  }>,
  startDate: string,
  endDate: string
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  const windowDates = listDates(startDate, endDate);
  for (const leave of leaves) {
    const approved =
      leave.status === 'Disetujui' ||
      leave.hrdStatus === 'Disetujui' ||
      (leave.status !== 'Ditolak' && leave.supervisorStatus === 'Disetujui' && leave.hrdStatus === 'Disetujui');
    if (!approved) continue;
    const overlap = windowDates.filter((date) => date >= leave.startDate && date <= leave.endDate);
    if (overlap.length === 0) continue;
    result[leave.uid] = [...(result[leave.uid] ?? []), ...overlap];
  }
  return result;
}

const SCHEDULE_VERB = /(buat|buatkan|susun|susunkan|atur|generate|jadwalkan|rencanakan|isi)/i;
const SCHEDULE_NOUN = /(jadwal|roster|shift|piket|giliran jaga)/i;

/** Deteksi permintaan pembuatan jadwal. Divisi wajib disebut agar tidak salah sasaran. */
export function detectScheduleIntent(
  text: string,
  divisions: string[],
  today: string
): { division: string; startDate: string; endDate: string } | null {
  const source = (text ?? '').trim();
  if (!source) return null;
  if (!SCHEDULE_NOUN.test(source) || !SCHEDULE_VERB.test(source)) return null;

  const division = divisions.find((item) =>
    new RegExp(`\\b${item.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(source)
  );
  if (!division) return null;

  const range = resolveDateRange(source, today);
  if (!range) return null;
  return { division, ...range };
}
