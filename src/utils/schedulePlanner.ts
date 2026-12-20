/**
 * Perencana jadwal shift dari chat AI.
 *
 * Mendukung dua lapis terintegrasi:
 * 1. **Penjadwalan oleh AI (LLM)** — `buildAiSchedulePrompt()` memberi model AI
 *    daftar karyawan beralias (`E1..En`), riwayat shift 14 hari terakhir, jam kerja
 *    tiap shift, cuti disetujui, jadwal yang sudah terkunci, serta instruksi khusus
 *    HRD (mis. "jangan malam terus", "Budi jangan malam dulu").
 * 2. **Validasi, Perbaikan & Audit Keadilan** — `finalizeAiSchedulePlan()` memetakan
 *    alias kembali ke `uid`, menolak bentrok/cuti/shift terlarang, melengkapi tanggal
 *    yang terlewat dengan rotasi sadar-riwayat & anti-`MALAM->PAGI`, lalu menghitung
 *    `ScheduleFairnessReport` agar HRD bisa melihat pembagian shift tiap karyawan.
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

/** Penugasan yang sudah ada di database (dipakai untuk mencegah jadwal dobel & membaca riwayat). */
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

export interface ScheduleShiftInfo {
  code: string;
  name: string;
  startTime: string;
  endTime: string;
}

export interface EmployeeShiftFairness {
  uid: string;
  name: string;
  totalDays: number;
  byShift: Record<string, number>;
  recentByShift: Record<string, number>;
  maxConsecutiveSameShift: number;
  /** Jumlah transisi berat (mis. MALAM langsung diikuti PAGI keesokan harinya). */
  clopeningCount: number;
  warnings: string[];
}

export interface ScheduleFairnessReport {
  perEmployee: EmployeeShiftFairness[];
  clopeningTotal: number;
  maxConsecutiveAny: number;
  balanced: boolean;
  warnings: string[];
}

export type SchedulePlanSource = 'ai' | 'ai_repaired' | 'local_fallback';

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
  /** Asal usulan jadwal (AI murni, AI + dilengkapi sistem, atau fallback lokal). */
  source?: SchedulePlanSource;
  /** Model AI yang menyusun jadwal (bila disusun AI). */
  model?: string;
  /** Penjelasan strategi rotasi dari AI. */
  reasoning?: string;
  /** Evaluasi keadilan & kesehatan rotasi shift per karyawan. */
  fairness?: ScheduleFairnessReport;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ACTION_FENCE = /```(?:json)?\s*([\s\S]*?)```/gi;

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
 * "bulan depan", "N hari", "N minggu", "seminggu", serta tanggal ISO eksplisit.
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
  const weeks = /(\d{1,2})\s*(?:minggu|pekan)/.exec(source);
  if (weeks) {
    const count = Math.min(4, Math.max(1, Number(weeks[1])));
    return { startDate: today, endDate: addDays(today, count * 7 - 1) };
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

/**
 * Pisahkan shift 24 jam (`SECURITY24`) dari rotasi 8 jam (`PAGI/SIANG/MALAM`)
 * kecuali diminta eksplisit di instruksi atau memang hanya itu yang tersedia.
 */
export function selectPlanningShifts(allowedShifts: string[], instruction = ''): string[] {
  const clean = allowedShifts.map((s) => s.trim()).filter(Boolean);
  if (clean.length <= 1) return clean;
  const wants24 = /\b(24\s*jam|security24|24h)\b/i.test(instruction);
  const non24 = clean.filter((code) => code !== 'SECURITY24');
  const pool = !wants24 && non24.length > 0 ? non24 : clean;
  const ORDER: Record<string, number> = { REGULER: 0, PAGI: 1, SIANG: 2, MALAM: 3, SECURITY24: 4 };
  return [...pool].sort((a, b) => (ORDER[a] ?? 99) - (ORDER[b] ?? 99) || a.localeCompare(b));
}

function isNightShift(code: string): boolean {
  return /MALAM|NIGHT|24/i.test(code);
}

function isMorningShift(code: string): boolean {
  return /PAGI|REGULER|MORNING/i.test(code);
}

function isSevereTransition(prevShift: string | undefined, nextShift: string): boolean {
  if (!prevShift) return false;
  return isNightShift(prevShift) && isMorningShift(nextShift);
}

/** Hitung ringkasan shift 14 hari sebelum `startDate` per uid. */
export function collectRecentShiftHistory(
  existingSchedules: ExistingScheduleAssignment[] | undefined,
  startDate: string,
  lookbackDays = 14
): {
  countsByUid: Map<string, Record<string, number>>;
  /** Shift tepat sehari sebelum `startDate` (`startDate - 1 hari`), agar transisi Malam→Pagi akurat. */
  lastShiftBeforeStart: Map<string, string>;
} {
  const countsByUid = new Map<string, Record<string, number>>();
  const lastShiftBeforeStart = new Map<string, string>();
  if (!existingSchedules?.length || !ISO_DATE.test(startDate)) {
    return { countsByUid, lastShiftBeforeStart };
  }
  const windowStart = addDays(startDate, -lookbackDays);
  const yesterday = addDays(startDate, -1);
  for (const item of existingSchedules) {
    if (item.date < windowStart || item.date >= startDate) continue;
    const map = countsByUid.get(item.uid) ?? {};
    map[item.shiftCode] = (map[item.shiftCode] ?? 0) + 1;
    countsByUid.set(item.uid, map);
    if (item.date === yesterday) {
      lastShiftBeforeStart.set(item.uid, item.shiftCode);
    }
  }
  return { countsByUid, lastShiftBeforeStart };
}

/** Evaluasi keadilan & kesehatan rotasi jadwal per karyawan. */
export function evaluateScheduleFairness(
  plan: Pick<SchedulePlan, 'dates' | 'shifts' | 'entries'>,
  roster: SchedulePlanEmployee[],
  existingSchedules?: ExistingScheduleAssignment[],
  startDate?: string
): ScheduleFairnessReport {
  const historyStart = startDate ?? plan.dates[0] ?? '';
  const { countsByUid: recentCounts, lastShiftBeforeStart } = collectRecentShiftHistory(
    existingSchedules,
    historyStart
  );

  const shiftByUidDate = new Map<string, string>();
  for (const entry of plan.entries) {
    for (const uid of entry.primaryUids) {
      shiftByUidDate.set(`${uid}|${entry.date}`, entry.shiftCode);
    }
  }

  const perEmployee: EmployeeShiftFairness[] = roster.map((employee) => {
    const byShift: Record<string, number> = {};
    for (const shift of plan.shifts) byShift[shift] = 0;

    let totalDays = 0;
    let maxConsecutiveSameShift = 0;
    let currentStreak = 0;
    let prevShift = lastShiftBeforeStart.get(employee.uid);
    let prevDate = prevShift && historyStart ? addDays(historyStart, -1) : undefined;
    let clopeningCount = 0;

    for (const date of plan.dates) {
      const shift = shiftByUidDate.get(`${employee.uid}|${date}`);
      if (!shift) {
        currentStreak = 0;
        prevShift = undefined;
        prevDate = undefined;
        continue;
      }
      const isNextDay = Boolean(prevDate && addDays(prevDate, 1) === date);
      totalDays += 1;
      byShift[shift] = (byShift[shift] ?? 0) + 1;

      if (isNextDay && shift === prevShift) {
        currentStreak += 1;
      } else {
        currentStreak = 1;
      }
      if (currentStreak > maxConsecutiveSameShift) maxConsecutiveSameShift = currentStreak;

      if (isNextDay && isSevereTransition(prevShift, shift)) {
        clopeningCount += 1;
      }
      prevShift = shift;
      prevDate = date;
    }

    const empWarnings: string[] = [];
    if (clopeningCount > 0) {
      empWarnings.push(`${clopeningCount}x transisi Malam→Pagi`);
    }
    if (plan.shifts.length > 1 && totalDays >= 4 && maxConsecutiveSameShift >= Math.min(totalDays, 4)) {
      empWarnings.push(`${maxConsecutiveSameShift} hari berturut-turut di shift sama`);
    }
    if (plan.shifts.length > 1 && totalDays >= 3) {
      const counts = plan.shifts.map((s) => byShift[s] ?? 0);
      const maxC = Math.max(...counts);
      const minC = Math.min(...counts);
      if (maxC - minC > Math.max(2, Math.ceil(totalDays / 3))) {
        empWarnings.push('Sebaran shift belum seimbang');
      }
    }

    return {
      uid: employee.uid,
      name: employee.name,
      totalDays,
      byShift,
      recentByShift: recentCounts.get(employee.uid) ?? {},
      maxConsecutiveSameShift,
      clopeningCount,
      warnings: empWarnings,
    };
  });

  const clopeningTotal = perEmployee.reduce((sum, item) => sum + item.clopeningCount, 0);
  const maxConsecutiveAny = perEmployee.reduce(
    (max, item) => Math.max(max, item.maxConsecutiveSameShift),
    0
  );
  const warnings: string[] = [];
  if (clopeningTotal > 0) {
    warnings.push(`Ada ${clopeningTotal} transisi berat (Shift Malam langsung diikuti Pagi).`);
  }
  const imbalanced = perEmployee.filter((item) => item.warnings.length > 0);
  if (imbalanced.length > 0 && clopeningTotal === 0) {
    warnings.push(`${imbalanced.length} karyawan perlu diperhatikan keseimbangan shift-nya.`);
  }

  return {
    perEmployee,
    clopeningTotal,
    maxConsecutiveAny,
    balanced: clopeningTotal === 0 && imbalanced.length === 0,
    warnings,
  };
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
    source: 'local_fallback',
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
  plan.fairness = evaluateScheduleFairness(plan, roster, params.existingSchedules, startDate);

  return plan;
}

/**
 * Susun jadwal sadar-riwayat & anti-clopening (dipakai saat AI tidak tersedia
 * atau untuk melengkapi tanggal yang belum diisi model AI).
 */
export function buildFairSchedulePlan(params: BuildSchedulePlanParams): SchedulePlan {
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
    source: 'local_fallback',
  };
  if (dates.length === 0 || shifts.length === 0 || roster.length === 0) return plan;

  const existingShiftByUidDate = new Map<string, string>();
  for (const item of params.existingSchedules ?? []) {
    existingShiftByUidDate.set(`${item.uid}|${item.date}`, item.shiftCode);
  }

  const { countsByUid: recentCounts, lastShiftBeforeStart } = collectRecentShiftHistory(
    params.existingSchedules,
    startDate
  );

  const cumulativeCount = new Map<string, Record<string, number>>();
  const prevShiftByUid = new Map<string, string>();
  const streakByUid = new Map<string, number>();
  for (const emp of roster) {
    cumulativeCount.set(emp.uid, { ...(recentCounts.get(emp.uid) ?? {}) });
    const prev = lastShiftBeforeStart.get(emp.uid);
    if (prev) {
      prevShiftByUid.set(emp.uid, prev);
      streakByUid.set(emp.uid, 1);
    }
  }

  const byKey = new Map<string, string[]>();
  dates.forEach((date) => {
    const available: SchedulePlanEmployee[] = [];
    for (const emp of roster) {
      if ((leaveDatesByUid[emp.uid] ?? []).includes(date)) {
        plan.skipped.push({ uid: emp.uid, name: emp.name, date });
        streakByUid.set(emp.uid, 0);
        prevShiftByUid.delete(emp.uid);
        continue;
      }
      const existing = existingShiftByUidDate.get(`${emp.uid}|${date}`);
      if (existing && shifts.includes(existing)) {
        // Jadwal lama tetap dipertahankan di database tanpa ditulis ulang agar notes/isBackup tidak tertimpa.
        const counts = cumulativeCount.get(emp.uid)!;
        counts[existing] = (counts[existing] ?? 0) + 1;
        streakByUid.set(emp.uid, prevShiftByUid.get(emp.uid) === existing ? (streakByUid.get(emp.uid) ?? 0) + 1 : 1);
        prevShiftByUid.set(emp.uid, existing);
        plan.alreadyScheduled += 1;
        continue;
      }
      if (existing && !shifts.includes(existing)) {
        plan.conflicts.push({
          uid: emp.uid,
          name: emp.name,
          date,
          existingShift: existing,
          plannedShift: shifts[0],
        });
        continue;
      }
      available.push(emp);
    }

    const perShiftHeadcount = new Map<string, number>();
    for (const shift of shifts) perShiftHeadcount.set(shift, 0);

    // Urutkan karyawan dengan shift paling sedikit / berisiko clopening paling dulu agar mendapat pilihan terbaik.
    for (const emp of available) {
      const counts = cumulativeCount.get(emp.uid)!;
      const prev = prevShiftByUid.get(emp.uid);
      const streak = streakByUid.get(emp.uid) ?? 0;

      let bestShift = shifts[0];
      let bestCost = Number.POSITIVE_INFINITY;

      for (let shiftIdx = 0; shiftIdx < shifts.length; shiftIdx += 1) {
        const shift = shifts[shiftIdx];
        const countOnShift = counts[shift] ?? 0;
        const dayLoad = perShiftHeadcount.get(shift) ?? 0;
        let cost = dayLoad * 40 + countOnShift * 12;
        if (isSevereTransition(prev, shift)) cost += 1000;
        if (prev === shift && streak >= 2 && shifts.length > 1) cost += 35 * streak;
        // Dorong rotasi maju PAGI -> SIANG -> MALAM bila memungkinkan.
        if (prev && shifts.length > 1) {
          const prevIdx = shifts.indexOf(prev);
          if (prevIdx >= 0) {
            const forwardIdx = (prevIdx + 1) % shifts.length;
            if (shiftIdx === forwardIdx && streak >= 2) cost -= 8;
          }
        }
        if (cost < bestCost) {
          bestCost = cost;
          bestShift = shift;
        }
      }

      perShiftHeadcount.set(bestShift, (perShiftHeadcount.get(bestShift) ?? 0) + 1);
      counts[bestShift] = (counts[bestShift] ?? 0) + 1;
      streakByUid.set(emp.uid, prev === bestShift ? streak + 1 : 1);
      prevShiftByUid.set(emp.uid, bestShift);

      const key = `${date}|${bestShift}`;
      const bucket = byKey.get(key) ?? [];
      bucket.push(emp.uid);
      byKey.set(key, bucket);
      plan.assignments += 1;
    }
  });

  plan.entries = Array.from(byKey, ([key, primaryUids]) => {
    const [date, shiftCode] = key.split('|');
    return { date, shiftCode, primaryUids };
  }).sort((a, b) => (a.date === b.date ? a.shiftCode.localeCompare(b.shiftCode) : a.date.localeCompare(b.date)));

  plan.conflicts.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name, 'id') : a.date.localeCompare(b.date)));
  plan.fairness = evaluateScheduleFairness(plan, roster, params.existingSchedules, startDate);

  return plan;
}

export interface AiSchedulePromptPayload {
  system: string;
  user: string;
  aliasToUid: Record<string, string>;
  uidToAlias: Record<string, string>;
  effectiveShifts: string[];
  roster: SchedulePlanEmployee[];
  dates: string[];
}

export interface BuildAiSchedulePromptParams {
  employees: SchedulePlanEmployee[];
  division: string;
  shifts: ScheduleShiftInfo[];
  startDate: string;
  endDate: string;
  leaveDatesByUid?: Record<string, string[]>;
  existingSchedules?: ExistingScheduleAssignment[];
  userInstruction?: string;
  maxDays?: number;
}

/**
 * Bangun prompt khusus agar model AI menyusun jadwal shift yang adil,
 * mempertimbangkan riwayat 14 hari terakhir dan menghindari Malam→Pagi.
 */
export function buildAiSchedulePrompt(params: BuildAiSchedulePromptParams): AiSchedulePromptPayload {
  const maxDays = params.maxDays ?? 31;
  const dates = listDates(params.startDate, params.endDate).slice(0, maxDays);
  const roster = params.employees
    .filter((employee) => employee.active && employee.division === params.division)
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  const effectiveShifts = selectPlanningShifts(
    params.shifts.map((s) => s.code),
    params.userInstruction ?? ''
  );
  const shiftInfoMap = new Map(params.shifts.map((s) => [s.code, s]));

  const aliasToUid: Record<string, string> = {};
  const uidToAlias: Record<string, string> = {};
  roster.forEach((emp, index) => {
    const alias = `E${index + 1}`;
    aliasToUid[alias] = emp.uid;
    uidToAlias[emp.uid] = alias;
  });

  const { countsByUid, lastShiftBeforeStart } = collectRecentShiftHistory(
    params.existingSchedules,
    params.startDate
  );

  const shiftLines = effectiveShifts.map((code) => {
    const info = shiftInfoMap.get(code);
    return info ? `- ${code} (${info.name}): ${info.startTime}-${info.endTime} WIB` : `- ${code}`;
  });

  const employeeLines = roster.map((emp) => {
    const alias = uidToAlias[emp.uid];
    const recent = countsByUid.get(emp.uid) ?? {};
    const recentText =
      Object.keys(recent).length > 0
        ? Object.entries(recent)
            .map(([code, count]) => `${code}:${count}`)
            .join(', ')
        : 'belum ada riwayat';
    const last = lastShiftBeforeStart.get(emp.uid);
    const leaves = (params.leaveDatesByUid?.[emp.uid] ?? []).filter((d) => dates.includes(d));
    const locked = (params.existingSchedules ?? [])
      .filter((s) => s.uid === emp.uid && dates.includes(s.date))
      .map((s) => `${s.date}=${s.shiftCode}`);
    return [
      `- ${alias} = ${emp.name}`,
      `  riwayat 14h terakhir: ${recentText}${last ? ` (terakhir: ${last})` : ''}`,
      leaves.length > 0 ? `  cuti disetujui (WAJIB dilewati): ${leaves.join(', ')}` : '',
      locked.length > 0 ? `  jadwal sudah ada: ${locked.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
  });

  const system = [
    'Anda adalah Perencana Jadwal Shift HRD PT Sinar Bunga Mas.',
    'Tugas Anda: menyusun jadwal shift yang ADIL, SEHAT, dan TERATUR.',
    '',
    'ATURAN KETAT PENJADWALAN:',
    '1. Pemerataan: setiap karyawan HARUS mendapat porsi shift yang seimbang (jangan ada yang kena SIANG terus atau MALAM terus).',
    '2. Perhatikan riwayat 14 hari terakhir: karyawan yang baru banyak mendapat MALAM/SIANG diprioritaskan ke shift lain.',
    '3. Anti-clopening: DILARANG menempatkan MALAM langsung diikuti PAGI keesokan harinya pada karyawan yang sama. Gunakan urutan alami PAGI -> SIANG -> MALAM atau beri jeda.',
    '4. Setiap karyawan yang tidak cuti harus masuk tepat 1 shift per hari pada rentang tanggal (atau sesuai instruksi HRD jika minta hari libur).',
    '5. Gunakan HANYA kode alias karyawan (E1, E2, ...) dan kode shift yang tersedia.',
    '6. Patuhi cuti disetujui (jangan jadwalkan pada tanggal cuti) dan jadwal yang sudah terkunci.',
    '',
    'FORMAT JAWABAN:',
    '- Tulis penjelasan singkat (2-4 kalimat) tentang strategi rotasi yang Anda pilih.',
    '- Lalu akhiri dengan SATU blok JSON persis format ini (untuk SETIAP tanggal di rentang):',
    '```json',
    '{"action":"ai_schedule_plan","division":"' + params.division + '","startDate":"' + params.startDate + '","endDate":"' + params.endDate + '","reasoning":"Ringkasan strategi rotasi adil","assignments":[{"date":"YYYY-MM-DD","shiftCode":"PAGI","employees":["E1"]}]}',
    '```',
  ].join('\n');

  const user = [
    `Divisi: ${params.division}`,
    `Rentang tanggal (${dates.length} hari): ${dates[0] ?? params.startDate} s/d ${dates[dates.length - 1] ?? params.endDate}`,
    `Daftar tanggal: ${dates.join(', ')}`,
    '',
    'Shift tersedia:',
    ...shiftLines,
    '',
    'Karyawan aktif & riwayat:',
    ...employeeLines,
    '',
    params.userInstruction?.trim()
      ? `Instruksi tambahan dari HRD: "${params.userInstruction.trim()}"`
      : 'Instruksi HRD: Susun jadwal rotasi yang adil agar tidak ada karyawan yang mendapat shift yang sama terus-menerus.',
  ].join('\n');

  return { system, user, aliasToUid, uidToAlias, effectiveShifts, roster, dates };
}

export interface ParsedAiScheduleReply {
  text: string;
  division?: string;
  startDate?: string;
  endDate?: string;
  reasoning?: string;
  assignments: Array<{ date: string; shiftCode: string; employees: string[] }>;
}

/** Baca blok `ai_schedule_plan` atau `schedule_plan` berisi assignments dari jawaban model AI. */
export function parseAiScheduleReply(reply: string): ParsedAiScheduleReply | null {
  const source = reply ?? '';
  ACTION_FENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ACTION_FENCE.exec(source)) !== null) {
    const body = (match[1] ?? '').trim();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(body);
    } catch {
      parsed = null;
    }
    if (!parsed || typeof parsed !== 'object') continue;
    const candidate = parsed as Record<string, unknown>;
    if (candidate.action !== 'ai_schedule_plan' && candidate.action !== 'schedule_plan') continue;
    if (!Array.isArray(candidate.assignments)) continue;

    const assignments: Array<{ date: string; shiftCode: string; employees: string[] }> = [];
    for (const item of candidate.assignments) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const date = typeof row.date === 'string' ? row.date.trim() : '';
      const shiftCode = typeof (row.shiftCode ?? row.shift) === 'string'
        ? String(row.shiftCode ?? row.shift).trim().toUpperCase()
        : '';
      const rawEmps = Array.isArray(row.employees)
        ? row.employees
        : Array.isArray(row.uids)
          ? row.uids
          : [];
      const employees = rawEmps.map((v) => String(v ?? '').trim()).filter(Boolean);
      if (ISO_DATE.test(date) && shiftCode && employees.length > 0) {
        assignments.push({ date, shiftCode, employees });
      }
    }

    const keptText = `${source.slice(0, match.index)}${source.slice(match.index + match[0].length)}`
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    return {
      text: keptText,
      division: typeof candidate.division === 'string' ? candidate.division.trim() : undefined,
      startDate: typeof candidate.startDate === 'string' ? candidate.startDate.trim() : undefined,
      endDate: typeof candidate.endDate === 'string' ? candidate.endDate.trim() : undefined,
      reasoning: typeof candidate.reasoning === 'string' ? candidate.reasoning.trim() : undefined,
      assignments,
    };
  }
  return null;
}

export interface FinalizeAiScheduleParams extends BuildSchedulePlanParams {
  parsed: ParsedAiScheduleReply | null;
  aliasToUid: Record<string, string>;
  model?: string;
}

/**
 * Validasi jawaban jadwal dari AI terhadap aturan keras HRIS (divisi, shift sah,
 * cuti disetujui, bentrok jadwal lama, tidak dobel di hari sama), lalu lengkapi
 * tanggal/karyawan yang terlewat dengan algoritma adil sadar-riwayat.
 */
export function finalizeAiSchedulePlan(params: FinalizeAiScheduleParams): SchedulePlan {
  const { parsed, aliasToUid, model, ...baseParams } = params;
  const maxDays = baseParams.maxDays ?? 31;
  const dates = listDates(baseParams.startDate, baseParams.endDate).slice(0, maxDays);
  const shifts = baseParams.shifts.filter((s) => s.trim().length > 0);
  const roster = baseParams.employees
    .filter((employee) => employee.active && employee.division === baseParams.division)
    .sort((a, b) => a.name.localeCompare(b.name, 'id'));

  if (!parsed || parsed.assignments.length === 0 || dates.length === 0 || shifts.length === 0 || roster.length === 0) {
    return buildFairSchedulePlan({ ...baseParams, shifts });
  }

  const leaveDatesByUid = baseParams.leaveDatesByUid ?? {};
  const allowedShiftSet = new Set(shifts);
  const dateSet = new Set(dates);
  const empByUid = new Map(roster.map((e) => [e.uid, e]));
  const uidByNameLower = new Map(roster.map((e) => [e.name.trim().toLowerCase(), e.uid]));

  const resolveUid = (token: string): string | null => {
    const trimmed = token.trim();
    if (aliasToUid[trimmed]) return aliasToUid[trimmed];
    if (aliasToUid[trimmed.toUpperCase()]) return aliasToUid[trimmed.toUpperCase()];
    if (empByUid.has(trimmed)) return trimmed;
    const byName = uidByNameLower.get(trimmed.toLowerCase());
    return byName ?? null;
  };

  const existingShiftByUidDate = new Map<string, string>();
  for (const item of baseParams.existingSchedules ?? []) {
    existingShiftByUidDate.set(`${item.uid}|${item.date}`, item.shiftCode);
  }

  const plan: SchedulePlan = {
    division: baseParams.division,
    startDate: baseParams.startDate,
    endDate: baseParams.endDate,
    dates,
    shifts,
    entries: [],
    assignments: 0,
    skipped: [],
    conflicts: [],
    alreadyScheduled: 0,
    source: 'ai',
    model,
    reasoning: parsed.reasoning || parsed.text || undefined,
  };

  const assignedShiftByUidDate = new Map<string, string>();
  const skipSet = new Set<string>();
  const conflictSet = new Set<string>();

  for (const item of parsed.assignments) {
    if (!dateSet.has(item.date) || !allowedShiftSet.has(item.shiftCode)) continue;
    for (const token of item.employees) {
      const uid = resolveUid(token);
      if (!uid) continue;
      const emp = empByUid.get(uid);
      if (!emp) continue;
      const key = `${uid}|${item.date}`;
      if (assignedShiftByUidDate.has(key)) continue;

      if ((leaveDatesByUid[uid] ?? []).includes(item.date)) {
        if (!skipSet.has(key)) {
          skipSet.add(key);
          plan.skipped.push({ uid, name: emp.name, date: item.date });
        }
        continue;
      }

      const existing = existingShiftByUidDate.get(key);
      if (existing && existing !== item.shiftCode) {
        if (!conflictSet.has(key)) {
          conflictSet.add(key);
          plan.conflicts.push({
            uid,
            name: emp.name,
            date: item.date,
            existingShift: existing,
            plannedShift: item.shiftCode,
          });
        }
        continue;
      }
      if (existing === item.shiftCode) {
        plan.alreadyScheduled += 1;
      }
      assignedShiftByUidDate.set(key, item.shiftCode);
    }
  }

  // Lengkapi tanggal atau karyawan yang belum terisi oleh output AI (mis. rentang panjang / terpotong).
  let repairedSlots = 0;
  const fallback = buildFairSchedulePlan({ ...baseParams, shifts });
  const fallbackByUidDate = new Map<string, string>();
  for (const entry of fallback.entries) {
    for (const uid of entry.primaryUids) {
      fallbackByUidDate.set(`${uid}|${entry.date}`, entry.shiftCode);
    }
  }

  for (const date of dates) {
    for (const emp of roster) {
      const key = `${emp.uid}|${date}`;
      if (assignedShiftByUidDate.has(key) || skipSet.has(key) || conflictSet.has(key)) continue;
      if ((leaveDatesByUid[emp.uid] ?? []).includes(date)) {
        skipSet.add(key);
        plan.skipped.push({ uid: emp.uid, name: emp.name, date });
        continue;
      }
      const fallbackShift = fallbackByUidDate.get(key);
      if (fallbackShift) {
        assignedShiftByUidDate.set(key, fallbackShift);
        repairedSlots += 1;
      }
    }
  }

  const byDateShift = new Map<string, string[]>();
  for (const [key, shiftCode] of assignedShiftByUidDate) {
    const [uid, date] = key.split('|');
    const bucketKey = `${date}|${shiftCode}`;
    const bucket = byDateShift.get(bucketKey) ?? [];
    bucket.push(uid);
    byDateShift.set(bucketKey, bucket);
    plan.assignments += 1;
  }

  plan.entries = Array.from(byDateShift, ([key, primaryUids]) => {
    const [date, shiftCode] = key.split('|');
    return { date, shiftCode, primaryUids: primaryUids.sort() };
  }).sort((a, b) => (a.date === b.date ? a.shiftCode.localeCompare(b.shiftCode) : a.date.localeCompare(b.date)));

  plan.conflicts.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name, 'id') : a.date.localeCompare(b.date)));
  if (plan.assignments === 0) {
    return fallback;
  }
  plan.source = repairedSlots > 0 ? 'ai_repaired' : 'ai';
  plan.fairness = evaluateScheduleFairness(plan, roster, baseParams.existingSchedules, baseParams.startDate);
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

const SCHEDULE_VERB = /(buat|buatkan|susun|susunkan|atur|generate|jadwalkan|rencanakan|isi|rancang|optimalkan)/i;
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
