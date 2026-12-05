import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Pencil,
  Plus,
  RotateCcw,
  Shield,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { DivisionOperatingHoursEditor } from './DivisionOperatingHoursEditor';
import { useHris } from '../context/HrisContext';
import type { Division, ShiftCode } from '../types/hris';
import {
  buildAttendanceWindow,
  checkScheduleGaps,
  formatIndonesianDateFromIso,
  getShiftRostersForDate,
  resolveDivisionShiftRule,
  resolveShiftTolerance,
  timeToMinutes,
} from '../utils/hrisLogic';

const CUSTOM_SESSION_PRESETS = [
  { label: 'Lembur Sore', name: 'Lembur', startTime: '17:00', endTime: '21:00' },
  { label: 'Lembur Malam', name: 'Lembur Malam', startTime: '20:00', endTime: '23:00' },
  { label: 'Sesi Khusus', name: 'Sesi Khusus', startTime: '09:00', endTime: '15:00' },
] as const;

/**
 * Toleransi bawaan sesi custom (menit): kedatangan 10, telat masuk 10,
 * pulang awal 10, dan telat pulang 10 — sama untuk sesi baru maupun preset.
 */
const CUSTOM_SESSION_TOLERANCE = {
  earlyInMinutes: 10,
  lateInMinutes: 10,
  earlyOutMinutes: 10,
  lateOutMinutes: 10,
} as const;

interface ScheduleCalendarViewProps {
  /** Jika diberikan, batasi divisi ke divisi ini (untuk peran supervisor). HRD dapat memilih semua. */
  forcedDivision?: Division;
  onShowToast?: (msg: string) => void;
}

export function ScheduleCalendarView({ forcedDivision, onShowToast }: ScheduleCalendarViewProps) {
  const {
    currentUser,
    divisions,
    employees,
    schedules,
    divisionShiftRules,
    shiftTemplates,
    shiftTemplateFor,
    wibNow,
    saveCustomDivisionSession,
    saveShiftRoster,
    deleteScheduleEntry,
  } = useHris();

  const isHrd = currentUser?.role === 'hrd';
  const supervisorDivision = forcedDivision ?? (currentUser?.role === 'supervisor' ? currentUser.division : undefined);

  // Filter divisi: jika supervisor terkunci ke divisinya, jika HRD bisa 'all' atau per divisi
  const [selectedDivision, setSelectedDivision] = useState<string>(
    supervisorDivision ?? 'all'
  );
  const [formDivisionOverride, setFormDivisionOverride] = useState<Division>('');

  // Navigasi kalender bulanan
  const [currentYear, setCurrentYear] = useState<number>(() => {
    const [y] = wibNow.isoDate.split('-').map(Number);
    return y;
  });
  const [currentMonth, setCurrentMonth] = useState<number>(() => {
    const [, m] = wibNow.isoDate.split('-').map(Number);
    return m; // 1-12
  });

  // Tanggal yang dipilih untuk melihat detail & input tugas
  const [selectedDate, setSelectedDate] = useState<string>(wibNow.isoDate);

  // Form input jadwal shift untuk tanggal terpilih
  const [formShiftCode, setFormShiftCode] = useState<ShiftCode>('PAGI');
  const [sessionMode, setSessionMode] = useState<'preset' | 'custom'>('preset');
  const [customSessionEditingCode, setCustomSessionEditingCode] = useState<ShiftCode | null>(null);
  const [customSessionName, setCustomSessionName] = useState('Lembur');
  const [customStartTime, setCustomStartTime] = useState('17:00');
  const [customEndTime, setCustomEndTime] = useState('21:00');
  const [customLateInMin, setCustomLateInMin] = useState<number>(CUSTOM_SESSION_TOLERANCE.lateInMinutes);
  const [customEarlyInMin, setCustomEarlyInMin] = useState<number>(
    CUSTOM_SESSION_TOLERANCE.earlyInMinutes
  );
  const [customEarlyOutMin, setCustomEarlyOutMin] = useState<number>(
    CUSTOM_SESSION_TOLERANCE.earlyOutMinutes
  );
  const [customLateOutMin, setCustomLateOutMin] = useState<number>(
    CUSTOM_SESSION_TOLERANCE.lateOutMinutes
  );
  const [formNotes, setFormNotes] = useState('');
  const [formPrimaryUids, setFormPrimaryUids] = useState<string[]>([]);
  const [formBackupUid, setFormBackupUid] = useState<string>('');
  /** Rincian peringatan jadwal dibuka manual agar banner tidak menutupi kalender. */
  const [showGapWarnings, setShowGapWarnings] = useState(false);
  const [editingRoster, setEditingRoster] = useState<{
    date: string;
    division: Division;
    shiftCode: ShiftCode;
    entryIdsByUid: Record<string, string>;
    /** Lokasi asli roster; dipertahankan saat edit meski kolomnya dihapus dari form. */
    location: string;
  } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const rosterFormRef = useRef<HTMLElement | null>(null);
  // Daftar divisi yang tersedia: divisi terdaftar HRD + divisi dari karyawan aktif (termasuk HRD sendiri).
  const availableDivisions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const d of divisions) {
      const clean = d.trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        list.push(clean);
      }
    }
    for (const emp of employees) {
      if (!emp.active) continue;
      const clean = emp.division.trim();
      if (clean && !seen.has(clean.toLowerCase())) {
        seen.add(clean.toLowerCase());
        list.push(clean);
      }
    }
    return list;
  }, [divisions, employees]);

  // Divisi efektif saat menambah jadwal: jika dipilih spesifik atau default divisi pertama
  const effectiveDivisionForForm = useMemo(() => {
    if (supervisorDivision) return supervisorDivision;
    if (selectedDivision !== 'all') return selectedDivision;
    if (formDivisionOverride && availableDivisions.includes(formDivisionOverride)) {
      return formDivisionOverride;
    }
    return availableDivisions[0] ?? 'HRD';
  }, [supervisorDivision, selectedDivision, formDivisionOverride, availableDivisions]);

  // Daftar shift yang diizinkan untuk divisi form
  const allowedShifts = useMemo(() => {
    return resolveDivisionShiftRule(effectiveDivisionForForm, divisionShiftRules).allowedShiftCodes;
  }, [effectiveDivisionForForm, divisionShiftRules]);

  // Shift terpilih bisa saja sudah dihapus HRD dari divisi ini; pakai shift pertama yang valid.
  const activeFormShiftCode: ShiftCode = allowedShifts.includes(formShiftCode)
    ? formShiftCode
    : (allowedShifts[0] ?? formShiftCode);

  // Kode sesi custom yang akan dipakai saat menyimpan: sesi yang sedang diedit, atau
  // sesi lama dengan nama sama (saveCustomDivisionSession memakai ulang kodenya).
  const pendingTargetShiftCode: ShiftCode | null =
    sessionMode === 'custom'
      ? (customSessionEditingCode ??
        shiftTemplates.find(
          (t) =>
            t.custom &&
            t.name.trim().toLowerCase() === customSessionName.trim().toLowerCase()
        )?.code ??
        null)
      : activeFormShiftCode;

  // Karyawan aktif di divisi form
  const eligibleStaff = useMemo(() => {
    return employees.filter(
      (e) => e.division === effectiveDivisionForForm && e.active
    );
  }, [employees, effectiveDivisionForForm]);

  /**
   * Jadwal yang sudah dipegang tiap staf pada tanggal terpilih.
   * Model data: satu staf hanya punya satu baris jadwal per tanggal
   * (`uq_schedule_emp_date` + id `sch_<uid>_<tanggal>`), sehingga menyimpan
   * shift lain untuk staf yang sama akan MEMINDAHKAN, bukan menambah jadwal.
   */
  const dutyByUidOnSelectedDate = useMemo(() => {
    const map = new Map<string, (typeof schedules)[number]>();
    for (const s of schedules) {
      if (s.date !== selectedDate) continue;
      map.set(s.uid, s);
    }
    return map;
  }, [schedules, selectedDate]);

  // Hitung peringatan jadwal kosong / belum ada backup untuk 14 hari ke depan
  const gapWarnings = useMemo(() => {
    const divList = supervisorDivision ? [supervisorDivision] : divisions;
    return checkScheduleGaps({
      divisions: divList,
      employees,
      schedules,
      startDate: wibNow.isoDate,
      daysCount: 14,
    });
  }, [supervisorDivision, divisions, employees, schedules, wibNow.isoDate]);

  // Hari-hari dalam bulan yang sedang dibuka
  const monthDays = useMemo(() => {
    const firstDay = new Date(currentYear, currentMonth - 1, 1);
    const lastDay = new Date(currentYear, currentMonth, 0);
    const totalDays = lastDay.getDate();
    // 0 = Minggu, ubah agar Senin = 0 s/d Minggu = 6
    let startingDayOfWeek = firstDay.getDay() - 1;
    if (startingDayOfWeek < 0) startingDayOfWeek = 6;

    const days: Array<{
      dayNumber: number;
      isoDate: string;
      isCurrentMonth: boolean;
    }> = [];

    // Hari padding dari bulan sebelumnya
    const prevMonthLastDay = new Date(currentYear, currentMonth - 1, 0).getDate();
    for (let i = startingDayOfWeek - 1; i >= 0; i -= 1) {
      const d = prevMonthLastDay - i;
      const prevM = currentMonth === 1 ? 12 : currentMonth - 1;
      const prevY = currentMonth === 1 ? currentYear - 1 : currentYear;
      days.push({
        dayNumber: d,
        isoDate: `${prevY}-${String(prevM).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        isCurrentMonth: false,
      });
    }

    // Hari bulan ini
    for (let d = 1; d <= totalDays; d += 1) {
      days.push({
        dayNumber: d,
        isoDate: `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        isCurrentMonth: true,
      });
    }

    // Padding penutup s/d kelipatan 7
    const remaining = 7 - (days.length % 7);
    if (remaining < 7) {
      const nextM = currentMonth === 12 ? 1 : currentMonth + 1;
      const nextY = currentMonth === 12 ? currentYear + 1 : currentYear;
      for (let d = 1; d <= remaining; d += 1) {
        days.push({
          dayNumber: d,
          isoDate: `${nextY}-${String(nextM).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
          isCurrentMonth: false,
        });
      }
    }

    return days;
  }, [currentYear, currentMonth]);

  const handlePrevMonth = () => {
    if (currentMonth === 1) {
      setCurrentMonth(12);
      setCurrentYear((y) => y - 1);
    } else {
      setCurrentMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (currentMonth === 12) {
      setCurrentMonth(1);
      setCurrentYear((y) => y + 1);
    } else {
      setCurrentMonth((m) => m + 1);
    }
  };

  const handleGoToday = () => {
    const [y, m] = wibNow.isoDate.split('-').map(Number);
    setCurrentYear(y);
    setCurrentMonth(m);
    setSelectedDate(wibNow.isoDate);
    setEditingRoster(null);
  };
  const togglePrimaryStaff = (uid: string) => {
    setFormPrimaryUids((prev) => {
      if (prev.includes(uid)) {
        return prev.filter((id) => id !== uid);
      }
      // Jika dijadikan staf jaga, lepaskan dari backup bila sebelumnya dipilih
      if (formBackupUid === uid) {
        setFormBackupUid('');
      }
      return [...prev, uid];
    });
  };

  const openCustomSessionBuilder = (editCode?: ShiftCode) => {
    if (editCode) {
      const tpl = shiftTemplateFor(editCode, effectiveDivisionForForm);
      const rule = resolveDivisionShiftRule(effectiveDivisionForForm, divisionShiftRules);
      const tol = resolveShiftTolerance(editCode, rule);
      setCustomSessionEditingCode(editCode);
      setCustomSessionName(tpl.name);
      setCustomStartTime(tpl.startTime);
      setCustomEndTime(tpl.endTime);
      setCustomLateInMin(tol.lateInMinutes);
      setCustomEarlyInMin(tol.earlyInMinutes);
      setCustomEarlyOutMin(tol.earlyOutMinutes);
      setCustomLateOutMin(tol.lateOutMinutes);
    } else {
      setCustomSessionEditingCode(null);
      setCustomSessionName('Lembur');
      setCustomStartTime('17:00');
      setCustomEndTime('21:00');
      setCustomLateInMin(CUSTOM_SESSION_TOLERANCE.lateInMinutes);
      setCustomEarlyInMin(CUSTOM_SESSION_TOLERANCE.earlyInMinutes);
      setCustomEarlyOutMin(CUSTOM_SESSION_TOLERANCE.earlyOutMinutes);
      setCustomLateOutMin(CUSTOM_SESSION_TOLERANCE.lateOutMinutes);
    }
    setSessionMode('custom');
  };

  /** Kembalikan keempat toleransi sesi custom ke bawaan 10 menit. */
  const resetCustomSessionTolerance = () => {
    setCustomLateInMin(CUSTOM_SESSION_TOLERANCE.lateInMinutes);
    setCustomEarlyInMin(CUSTOM_SESSION_TOLERANCE.earlyInMinutes);
    setCustomEarlyOutMin(CUSTOM_SESSION_TOLERANCE.earlyOutMinutes);
    setCustomLateOutMin(CUSTOM_SESSION_TOLERANCE.lateOutMinutes);
  };

  const startEditRoster = (roster: (typeof rostersOnSelectedDate)[number]) => {
    if (isHrd && !forcedDivision) {
      setSelectedDivision(roster.division);
    }
    setSessionMode('preset');
    setCustomSessionEditingCode(null);
    setFormShiftCode(roster.shiftCode);
    setFormPrimaryUids(roster.primaryStaff.map((s) => s.uid));
    setFormBackupUid(roster.backupStaff?.uid ?? '');
    setFormNotes(roster.entries.find((ent) => !ent.isBackup)?.notes ?? roster.entries[0]?.notes ?? '');
    setEditingRoster({
      date: selectedDate,
      division: roster.division,
      shiftCode: roster.shiftCode,
      entryIdsByUid: Object.fromEntries(roster.entries.map((e) => [e.uid, e.id])),
      location:
        roster.entries.find((ent) => !ent.isBackup)?.location ?? roster.entries[0]?.location ?? '',
    });
    rosterFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const cancelEditRoster = () => {
    setEditingRoster(null);
    setSessionMode('preset');
    setCustomSessionEditingCode(null);
    setFormPrimaryUids([]);
    setFormBackupUid('');
    setFormNotes('');
  };

  const handleSaveRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formPrimaryUids.length === 0) {
      onShowToast?.('Pilih minimal 1 staf untuk bertugas jaga.');
      return;
    }
    if (sessionMode === 'custom') {
      if (customSessionName.trim().length < 2) {
        onShowToast?.('Nama sesi custom minimal 2 karakter (mis. Lembur).');
        return;
      }
      if (!customStartTime || !customEndTime) {
        onShowToast?.('Jam mulai dan jam selesai sesi custom wajib diisi.');
        return;
      }
      if (customStartTime === customEndTime) {
        onShowToast?.('Jam mulai dan jam selesai sesi custom tidak boleh sama.');
        return;
      }
      if (customEarlyInMin + customLateInMin === 0 && customEarlyOutMin + customLateOutMin === 0) {
        onShowToast?.('Isi minimal satu toleransi absensi (kedatangan/telat masuk/pulang awal/telat pulang).');
        return;
      }
    }
    if (!formBackupUid) {
      const confirmNoBackup = window.confirm(
        'Perhatian: Anda belum memilih staf cadangan (backup). Apakah tetap ingin menyimpan?'
      );
      if (!confirmNoBackup) return;
    }

    // Staf yang sudah terjadwal di shift lain pada tanggal ini akan DIPINDAHKAN,
    // bukan ditambahkan. Beri tahu eksplisit supaya jadwal lama tidak hilang diam-diam.
    if (!editingRoster) {
      const targetShiftCode = pendingTargetShiftCode;
      const movers: Array<{ uid: string; duty: (typeof schedules)[number] }> = [];
      for (const uid of [...formPrimaryUids, ...(formBackupUid ? [formBackupUid] : [])]) {
        const duty = dutyByUidOnSelectedDate.get(uid);
        if (duty && duty.shiftCode !== targetShiftCode) movers.push({ uid, duty });
      }
      if (movers.length > 0) {
        const lines = movers.map(({ uid, duty }) => {
          const emp = employees.find((e) => e.uid === uid);
          const tpl = shiftTemplateFor(duty.shiftCode, effectiveDivisionForForm);
          return `• ${emp?.name ?? uid} — sudah di ${tpl.name} (${tpl.startTime}–${tpl.endTime})`;
        });
        const proceed = window.confirm(
          `Staf berikut sudah punya jadwal pada ${selectedDate}:\n\n${lines.join(
            '\n'
          )}\n\nMenyimpan akan MEMINDAHKAN mereka ke shift ini dan menghapus jadwal lamanya.\n\n` +
            'Ingin menambah shift lain di tanggal yang sama? Pilih staf yang belum terjadwal hari itu (1 staf hanya bisa 1 shift per tanggal).'
        );
        if (!proceed) return;
      }
    }

    setIsSaving(true);
    let shiftCodeToSave = activeFormShiftCode;
    let savedSessionLabel = shiftTemplateFor(activeFormShiftCode, effectiveDivisionForForm).name;

    if (sessionMode === 'custom') {
      const sessionRes = await saveCustomDivisionSession({
        division: effectiveDivisionForForm,
        name: customSessionName,
        startTime: customStartTime,
        endTime: customEndTime,
        toleranceMinutes: customLateInMin,
        earlyInMinutes: customEarlyInMin,
        earlyOutMinutes: customEarlyOutMin,
        lateOutMinutes: customLateOutMin,
        existingCode: customSessionEditingCode ?? undefined,
      });
      if (!sessionRes.ok) {
        setIsSaving(false);
        onShowToast?.(sessionRes.error);
        return;
      }
      shiftCodeToSave = sessionRes.code;
      savedSessionLabel = `${sessionRes.template.name} (${sessionRes.template.startTime}–${sessionRes.template.endTime})`;
      setFormShiftCode(sessionRes.code);
    }

    const res = await saveShiftRoster({
      date: selectedDate,
      division: effectiveDivisionForForm,
      shiftCode: shiftCodeToSave,
      primaryUids: formPrimaryUids,
      backupUid: formBackupUid || undefined,
      location: editingRoster?.location || undefined,
      notes: formNotes.trim() || undefined,
    });

    if (res.ok && editingRoster && editingRoster.date === selectedDate) {
      const keptUids = new Set([...formPrimaryUids, ...(formBackupUid ? [formBackupUid] : [])]);
      const removedIds = Object.entries(editingRoster.entryIdsByUid)
        .filter(([uid]) => !keptUids.has(uid))
        .map(([, entryId]) => entryId);
      const failedDeletes: string[] = [];
      for (const entryId of removedIds) {
        try {
          await deleteScheduleEntry(entryId);
        } catch (err) {
          console.error('Gagal menghapus jadwal lama saat menyimpan roster:', err);
          failedDeletes.push(entryId);
        }
      }
      if (failedDeletes.length > 0) {
        onShowToast?.(
          `${failedDeletes.length} jadwal lama gagal dihapus. Periksa koneksi lalu hapus manual dari daftar jadwal.`
        );
      }
    }
    setIsSaving(false);

    if (res.ok) {
      const actionLabel = editingRoster ? 'diperbarui' : 'disimpan';
      onShowToast?.(
        `Jadwal ${savedSessionLabel} tanggal ${selectedDate} berhasil ${actionLabel} (${res.created} staf).`
      );
      setEditingRoster(null);
      setSessionMode('preset');
      setCustomSessionEditingCode(null);
      setFormPrimaryUids([]);
      setFormBackupUid('');
      setFormNotes('');
    } else {
      onShowToast?.(res.error ?? 'Gagal menyimpan jadwal.');
    }
  };
  // Roster pada tanggal yang dipilih
  const rostersOnSelectedDate = useMemo(() => {
    return getShiftRostersForDate({
      date: selectedDate,
      division: selectedDivision !== 'all' ? selectedDivision : undefined,
      schedules,
      employees,
    });
  }, [selectedDate, selectedDivision, schedules, employees]);

  const monthNames = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  /** Pratinjau jendela absensi sesi custom — memakai rumus mesin absensi yang sama. */
  const customWindowPreview = useMemo(() => {
    if (!customStartTime || !customEndTime) return null;
    const start = timeToMinutes(customStartTime);
    let end = timeToMinutes(customEndTime);
    if (end <= start) end += 24 * 60; // sesi lintas tengah malam
    return buildAttendanceWindow(start, end, {
      earlyInMinutes: customEarlyInMin,
      lateInMinutes: customLateInMin,
      earlyOutMinutes: customEarlyOutMin,
      lateOutMinutes: customLateOutMin,
    });
  }, [customStartTime, customEndTime, customEarlyInMin, customLateInMin, customEarlyOutMin, customLateOutMin]);

  return (
    <div className="space-y-5">
      {/* HEADER SECTION: Judul & Filter Kalender */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 rounded-3xl border border-slate-200/80 shadow-xs">
        <div>
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
            <h1 className="text-base sm:text-lg font-extrabold text-[#0B2453] flex items-center gap-2">
              <CalendarIcon className="w-5 h-5 text-[#C69214]" />
              <span>Kalender Jadwal Kerja &amp; Shift</span>
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            {isHrd
              ? 'Kelola jadwal seluruh divisi: tentukan staf jaga (bisa 2 orang atau lebih) dan 1 staf backup cadangan.'
              : `Atur jadwal shift khusus Divisi ${supervisorDivision ?? currentUser?.division}.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Filter Divisi (hanya untuk HRD) */}
          {isHrd && !forcedDivision && (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="font-bold text-slate-500">Divisi:</span>
              <select
                aria-label="Filter Divisi Kalender"
                value={selectedDivision}
                onChange={(e) => {
                  setSelectedDivision(e.target.value);
                  setEditingRoster(null);
                }}
                className="h-9 rounded-xl border border-slate-200 bg-white px-3 font-semibold text-[#0B2453] text-xs focus:border-[#0B2453] focus:outline-none"
              >
                <option value="all">Semua Divisi ({availableDivisions.length})</option>
                {availableDivisions.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}

          {supervisorDivision && (
            <span className="px-3 py-1 rounded-xl bg-blue-50 border border-blue-200 text-[#0B2453] text-xs font-bold">
              Divisi: {supervisorDivision}
            </span>
          )}

          {/* Kontrol Navigasi Bulan */}
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Bulan sebelumnya"
              className="p-1.5 rounded-lg hover:bg-white text-slate-700 cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-3 text-xs font-bold font-mono text-[#0B2453]">
              {monthNames[currentMonth - 1]} {currentYear}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Bulan berikutnya"
              className="p-1.5 rounded-lg hover:bg-white text-slate-700 cursor-pointer transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleGoToday}
            className="h-9 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold cursor-pointer transition-colors"
          >
            Hari Ini
          </button>
        </div>
      </div>

      {/* WARNING BANNER: Jadwal Belum Dibuat / Belum Ada Backup (Requirement 9) */}
      {gapWarnings.length > 0 && (
        <section
          aria-label="Peringatan Jadwal Kerja"
          className="rounded-3xl border border-amber-300 bg-amber-50/70 p-4 sm:p-5 text-amber-950 shadow-xs space-y-2.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h2 className="text-sm font-extrabold text-amber-900">
                  {gapWarnings.length} jadwal belum lengkap (14 hari ke depan)
                </h2>
                <p className="text-[11px] text-amber-800">
                  {gapWarnings.filter((w) => w.type === 'no_schedule').length} tanggal tanpa jadwal •{' '}
                  {gapWarnings.filter((w) => w.type === 'no_backup').length} shift tanpa staf backup
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-expanded={showGapWarnings}
              onClick={() => setShowGapWarnings((open) => !open)}
              className="shrink-0 h-8 px-3 rounded-lg bg-white/90 border border-amber-300 text-[11px] font-extrabold text-amber-900 hover:bg-white cursor-pointer"
            >
              {showGapWarnings ? 'Sembunyikan' : 'Lihat rincian'}
            </button>
          </div>
          {showGapWarnings && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-72 overflow-y-auto pr-1">
              {gapWarnings.map((warn, idx) => (
                <button
                  key={`${warn.date}-${warn.division}-${warn.shiftCode ?? ''}-${idx}`}
                  type="button"
                  onClick={() => {
                    setSelectedDate(warn.date);
                    const [y, m] = warn.date.split('-').map(Number);
                    setCurrentYear(y);
                    setCurrentMonth(m);
                  }}
                  className="text-left p-2.5 rounded-xl bg-white/90 border border-amber-200 hover:border-amber-400 hover:bg-white transition-all text-xs cursor-pointer shadow-2xs space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1 font-bold">
                    <span className="text-[#0B2453]">{formatIndonesianDateFromIso(warn.date)}</span>
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded-md font-extrabold ${
                        warn.type === 'no_schedule'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {warn.type === 'no_schedule' ? 'Kosong' : 'Tanpa Backup'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 line-clamp-1">{warn.message}</p>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Jam operasional: supervisor mengatur divisinya di sini; HRD memakainya dari tab Kelola Divisi. */}
      {!isHrd && (
        <DivisionOperatingHoursEditor
          division={effectiveDivisionForForm}
          onShowToast={onShowToast}
        />
      )}

      {/* KALENDER GRID */}
      <section className="rounded-3xl bg-white p-4 sm:p-6 shadow-xs border border-slate-200/80">
        {/* Nama-nama hari */}
        <div className="grid grid-cols-7 text-center font-bold text-xs text-slate-500 mb-2 border-b border-slate-100 pb-2">
          {['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'].map((d) => (
            <div key={d} className="py-1">
              {d}
            </div>
          ))}
        </div>

        {/* Kotak-kotak tanggal */}
        <div className="grid grid-cols-7 gap-1 sm:gap-2">
          {monthDays.map((cell) => {
            const isToday = cell.isoDate === wibNow.isoDate;
            const isSelected = cell.isoDate === selectedDate;

            // Roster jadwal di hari ini
            const cellRosters = getShiftRostersForDate({
              date: cell.isoDate,
              division: selectedDivision !== 'all' ? selectedDivision : undefined,
              schedules,
              employees,
            });

            // Cek apakah tanggal ini ada warning gap
            const hasGap = gapWarnings.some((w) => w.date === cell.isoDate);

            return (
              <button
                key={cell.isoDate}
                type="button"
                onClick={() => {
                  setSelectedDate(cell.isoDate);
                  setEditingRoster(null);
                }}
                className={`min-h-[90px] sm:min-h-[115px] p-1.5 sm:p-2 rounded-2xl text-left flex flex-col justify-between transition-all cursor-pointer border ${
                  isSelected
                    ? 'border-[#0B2453] bg-blue-50/50 shadow-sm ring-2 ring-[#0B2453]/20'
                    : isToday
                      ? 'border-[#C69214] bg-[#FFFBEB]/40'
                      : cell.isCurrentMonth
                        ? 'border-slate-200/80 bg-white hover:bg-slate-50'
                        : 'border-slate-100 bg-slate-50/50 opacity-50'
                }`}
              >
                {/* Header sel: tanggal & badge gap */}
                <div className="flex items-center justify-between w-full">
                  <span
                    className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-mono font-bold ${
                      isToday
                        ? 'bg-[#C69214] text-white'
                        : isSelected
                          ? 'bg-[#0B2453] text-white'
                          : 'text-slate-700'
                    }`}
                  >
                    {cell.dayNumber}
                  </span>
                  {hasGap && cell.isCurrentMonth && (
                    <span
                      title="Ada jadwal yang belum lengkap / belum ada backup"
                      className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"
                    />
                  )}
                </div>

                {/* Konten jadwal ringkas di dalam sel kalender */}
                <div className="mt-1 flex-1 space-y-1 overflow-hidden w-full">
                  {cellRosters.length === 0 ? (
                    cell.isCurrentMonth && (
                      <span className="text-[10px] text-slate-300 block mt-1">—</span>
                    )
                  ) : (
                    cellRosters.slice(0, 2).map((rost, idx) => (
                      <div
                        key={`${rost.division}-${rost.shiftCode}-${idx}`}
                        className="rounded-md bg-slate-100 p-1 text-[10px] leading-tight space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-1 text-[#0B2453] font-extrabold">
                          <span className="truncate">
                            {shiftTemplateFor(rost.shiftCode, rost.division).name}
                          </span>
                          <span className="text-[9px] text-slate-500 shrink-0">
                            {rost.primaryStaff.length}
                          </span>
                        </div>
                        <div className="text-slate-600 truncate font-medium">
                          {rost.primaryStaff.map((s) => s.name.split(' ')[0]).join(', ')}
                        </div>
                        {rost.backupStaff && (
                          <div className="text-[9px] text-amber-800 font-bold flex items-center gap-0.5 truncate">
                            <Shield className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                            <span>Bkp: {rost.backupStaff.name.split(' ')[0]}</span>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                  {cellRosters.length > 2 && (
                    <span className="text-[9px] font-bold text-slate-500 block text-right">
                      +{cellRosters.length - 2} shift lagi
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* DETAIL DAN FORM PENJADWALAN TANGGAL TERPILIH */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Kolom Kiri: Daftar Roster Jadwal yang Sudah Dibuat pada Tanggal Ini */}
        <section className="lg:col-span-6 rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div>
              <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                Jadwal Tanggal Terpilih
              </div>
              <h2 className="text-base font-extrabold text-[#0B2453]">
                {formatIndonesianDateFromIso(selectedDate)}
              </h2>
            </div>
            <div className="text-xs font-bold text-[#0B2453] bg-blue-50 px-3 py-1.5 rounded-xl border border-blue-200">
              {rostersOnSelectedDate.length} Shift ·{' '}
              {rostersOnSelectedDate.reduce((total, roster) => total + roster.entries.length, 0)} Staf
            </div>
          </div>

          {rostersOnSelectedDate.length === 0 ? (
            <div className="py-8 text-center text-slate-500 space-y-2">
              <CalendarIcon className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-xs sm:text-sm font-medium">
                Belum ada jadwal yang dibuat pada tanggal ini.
              </p>
              <p className="text-[11px] text-slate-400">
                Gunakan formulir di samping untuk menentukan staf jaga dan staf backup.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {rostersOnSelectedDate.map((roster, idx) => {
                const tpl = shiftTemplateFor(roster.shiftCode, roster.division);
                const isEditingThis =
                  editingRoster?.date === selectedDate &&
                  editingRoster.division === roster.division &&
                  editingRoster.shiftCode === roster.shiftCode;
                return (
                  <div
                    key={`${roster.division}-${roster.shiftCode}-${idx}`}
                    className={`rounded-2xl border p-4 space-y-3 transition-all ${
                      isEditingThis
                        ? 'border-[#C69214] bg-amber-50/30 ring-2 ring-[#C69214]/25'
                        : 'border-slate-200 bg-[#F9FBFE]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#C69214]" />
                        <span className="text-sm font-extrabold text-[#0B2453]">
                          {tpl.name} ({tpl.startTime}–{tpl.endTime} WIB)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-bold text-slate-600 bg-white px-2.5 py-0.5 rounded-full border border-slate-200">
                          Divisi: {roster.division}
                        </span>
                        <button
                          type="button"
                          onClick={() => startEditRoster(roster)}
                          aria-label={`Edit jadwal ${roster.shiftCode} divisi ${roster.division}`}
                          className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-lg text-[11px] font-extrabold border cursor-pointer transition-colors ${
                            isEditingThis
                              ? 'bg-[#0B2453] text-white border-[#0B2453]'
                              : 'bg-white text-[#0B2453] border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <Pencil className="w-3 h-3" />
                          <span>{isEditingThis ? 'Sedang Diedit' : 'Edit'}</span>
                        </button>
                      </div>
                    </div>
                    {/* Staf Jaga Utama (2 orang atau lebih) */}
                    <div>
                      <div className="text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#0B2453]" />
                        <span>Petugas Jaga ({roster.primaryStaff.length} Staf):</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {roster.primaryStaff.map((staff) => {
                          const entry = roster.entries.find((e) => e.uid === staff.uid);
                          return (
                            <div
                              key={staff.uid}
                              className="flex items-center justify-between p-2 rounded-xl bg-white border border-slate-200 text-xs"
                            >
                              <div className="space-y-0.5">
                                <span className="font-extrabold text-[#0B2453]">{staff.name}</span>
                                <div className="text-[10px] text-slate-500 font-mono">
                                  {staff.nik}
                                </div>
                                {entry?.notes && (
                                  <div className="text-[10px] text-amber-700 italic">
                                    {entry.notes}
                                  </div>
                                )}
                              </div>
                              {entry && (
                                <button
                                  type="button"
                                  title="Hapus dari jadwal"
                                  onClick={async () => {
                                    if (window.confirm(`Hapus jadwal ${staff.name}?`)) {
                                      try {
                                        await deleteScheduleEntry(entry.id);
                                        onShowToast?.(`Jadwal ${staff.name} dihapus.`);
                                      } catch {
                                        onShowToast?.('Gagal menghapus jadwal. Periksa koneksi lalu coba lagi.');
                                      }
                                    }
                                  }}
                                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Staf Cadangan / Backup (1 orang) */}
                    <div>
                      <div className="text-xs font-bold text-amber-800 mb-1 flex items-center gap-1.5">
                        <Shield className="w-3.5 h-3.5 text-amber-600" />
                        <span>Petugas Cadangan (Backup 1 Orang):</span>
                      </div>
                      {roster.backupStaff ? (
                        <div className="flex items-center justify-between p-2 rounded-xl bg-amber-50 border border-amber-200 text-xs">
                          <div>
                            <span className="font-extrabold text-amber-950">
                              {roster.backupStaff.name}
                            </span>
                            <span className="ml-2 text-[10px] font-mono text-amber-800">
                              ({roster.backupStaff.nik})
                            </span>
                            <div className="text-[10px] text-amber-800">
                              Siap otomatis aktif bila ada staf jaga yang cuti/izin.
                            </div>
                          </div>
                          {(() => {
                            const bEntry = roster.entries.find((e) => e.uid === roster.backupStaff?.uid);
                            return (
                              bEntry && (
                                <button
                                  type="button"
                                  title="Hapus backup"
                                  onClick={async () => {
                                    if (window.confirm(`Hapus status backup ${roster.backupStaff?.name}?`)) {
                                      try {
                                        await deleteScheduleEntry(bEntry.id);
                                        onShowToast?.('Backup dihapus.');
                                      } catch {
                                        onShowToast?.('Gagal menghapus backup. Periksa koneksi lalu coba lagi.');
                                      }
                                    }
                                  }}
                                  className="p-1 text-amber-600 hover:text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )
                            );
                          })()}
                        </div>
                      ) : (
                        <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <ShieldAlert className="w-4 h-4 shrink-0 text-rose-500" />
                            <span>
                              Belum ada staf backup pada shift ini! Tentukan backup agar otomatis aktif bila ada yang cuti.
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => startEditRoster(roster)}
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white border border-rose-300 text-rose-700 hover:bg-rose-100 text-[11px] font-extrabold shrink-0 cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Tambah Backup</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Kolom Kanan: Form Input Staf Jaga + 1 Backup (Requirement 6, 7, 8) */}
        <section
          ref={rosterFormRef}
          className="lg:col-span-6 rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <span className="w-1.5 h-5 rounded-full bg-[#0B2453]" />
              <h2 className="text-base font-extrabold text-[#0B2453] flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-[#C69214]" />
                <span>
                  {editingRoster ? 'Edit Jadwal Staf & Backup' : 'Input Jadwal Staf & Backup'}
                </span>
              </h2>
            </div>
            {editingRoster && (
              <button
                type="button"
                onClick={cancelEditRoster}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 text-[11px] font-bold cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Batal</span>
              </button>
            )}
          </div>

          {editingRoster && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900 font-semibold">
              Mengubah jadwal shift <strong>{editingRoster.shiftCode}</strong> divisi{' '}
              <strong>{editingRoster.division}</strong> ({formatIndonesianDateFromIso(editingRoster.date)}).
              Ubah petugas jaga atau pilih 1 staf backup, lalu simpan.
            </div>
          )}
          <form onSubmit={handleSaveRoster} className="space-y-4">
            {isHrd && !forcedDivision && availableDivisions.length > 0 && (
              <div>
                <label className="block text-xs font-bold text-[#0B2453] mb-1">
                  Divisi Penugasan
                </label>
                <select
                  aria-label="Divisi Penugasan"
                  value={effectiveDivisionForForm}
                  onChange={(e) => {
                    const nextDiv = e.target.value;
                    setFormDivisionOverride(nextDiv);
                    if (selectedDivision !== 'all') setSelectedDivision(nextDiv);
                    setFormPrimaryUids([]);
                    setFormBackupUid('');
                    setEditingRoster(null);
                  }}
                  className="w-full h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                >
                  {availableDivisions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#0B2453] mb-1">
                  Tanggal Penugasan
                </label>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => {
                    setSelectedDate(e.target.value);
                    setEditingRoster(null);
                  }}
                  className="w-full h-10 rounded-xl border border-slate-200 px-3 text-xs font-bold focus:border-[#0B2453] focus:outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-bold text-[#0B2453]">
                    Pilih Shift / Sesi ({effectiveDivisionForForm})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (sessionMode === 'custom') {
                        setSessionMode('preset');
                        setCustomSessionEditingCode(null);
                      } else {
                        openCustomSessionBuilder();
                      }
                    }}
                    className={`inline-flex items-center gap-1 text-[11px] font-extrabold px-2 py-0.5 rounded-lg border cursor-pointer transition-colors ${
                      sessionMode === 'custom'
                        ? 'bg-slate-100 text-slate-700 border-slate-300'
                        : 'bg-amber-50 text-[#9B710D] border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    {sessionMode === 'custom' ? (
                      <>
                        <X className="w-3 h-3" />
                        <span>Pakai Shift Standar</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3 h-3" />
                        <span>Sesi Custom</span>
                      </>
                    )}
                  </button>
                </div>

                {sessionMode === 'preset' ? (
                  <div className="flex items-center gap-1.5">
                    <select
                      aria-label="Pilih Shift atau Sesi"
                      value={activeFormShiftCode}
                      onChange={(e) => setFormShiftCode(e.target.value as ShiftCode)}
                      className="flex-1 h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold focus:border-[#0B2453] focus:outline-none"
                    >
                      {allowedShifts.map((code) => {
                        const tpl = shiftTemplateFor(code, effectiveDivisionForForm);
                        const isCustomTpl = shiftTemplates.some((t) => t.code === code && t.custom);
                        return (
                          <option key={code} value={code}>
                            {tpl.name} ({tpl.startTime}–{tpl.endTime})
                            {isCustomTpl ? ' • Custom' : ''}
                          </option>
                        );
                      })}
                    </select>
                    {shiftTemplates.some((t) => t.code === activeFormShiftCode && t.custom) && (
                      <button
                        type="button"
                        title="Ubah jam sesi custom ini"
                        onClick={() => openCustomSessionBuilder(activeFormShiftCode)}
                        className="h-10 px-2.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-[#9B710D] text-[11px] font-extrabold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Ubah</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="h-10 rounded-xl border border-amber-300 bg-amber-50/70 px-3 flex items-center justify-between text-xs font-extrabold text-amber-900">
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <Clock className="w-3.5 h-3.5 text-[#C69214] shrink-0" />
                      {customSessionEditingCode
                        ? `Edit Sesi: ${customSessionName}`
                        : `Sesi Custom Baru (${customStartTime}–${customEndTime})`}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {sessionMode === 'custom' && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50/50 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-extrabold text-[#0B2453] flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-[#C69214]" />
                    <span>
                      {customSessionEditingCode
                        ? 'Ubah Pengaturan Sesi Custom'
                        : 'Buat Sesi Custom (Contoh: Lembur / Sesi Khusus)'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {CUSTOM_SESSION_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setCustomSessionName(preset.name);
                          setCustomStartTime(preset.startTime);
                          setCustomEndTime(preset.endTime);
                          resetCustomSessionTolerance();
                        }}
                        className="px-2 py-1 rounded-lg bg-white border border-amber-200 hover:border-[#C69214] text-[10px] font-bold text-[#0B2453] cursor-pointer"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Nama Sesi *
                    </label>
                    <input
                      type="text"
                      maxLength={32}
                      value={customSessionName}
                      onChange={(e) => setCustomSessionName(e.target.value)}
                      placeholder="mis. Lembur"
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Jam Mulai *
                    </label>
                    <input
                      type="time"
                      value={customStartTime}
                      onChange={(e) => setCustomStartTime(e.target.value)}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 font-mono text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Jam Selesai *
                    </label>
                    <input
                      type="time"
                      value={customEndTime}
                      onChange={(e) => setCustomEndTime(e.target.value)}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 font-mono text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                    Batas Waktu Absensi (menit)
                  </span>
                  <button
                    type="button"
                    onClick={resetCustomSessionTolerance}
                    className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#9B710D] hover:text-[#0B2453] cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Kembalikan ke 10 menit</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-amber-200 bg-white/70 p-2.5 space-y-2">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#0B2453]">
                      Jam Masuk
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                          Kedatangan
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={720}
                          value={customEarlyInMin}
                          onChange={(e) =>
                            setCustomEarlyInMin(Math.min(720, Math.max(0, Math.round(Number(e.target.value) || 0))))
                          }
                          className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold"
                        />
                        <p className="mt-0.5 text-[9px] leading-tight text-slate-500">
                          Dibuka {customEarlyInMin} menit sebelum jam mulai
                        </p>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                          Telat Masuk
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={720}
                          value={customLateInMin}
                          onChange={(e) =>
                            setCustomLateInMin(Math.min(720, Math.max(0, Math.round(Number(e.target.value) || 0))))
                          }
                          className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold"
                        />
                        <p className="mt-0.5 text-[9px] leading-tight text-slate-500">
                          Masih dihitung tepat waktu sampai {customLateInMin} menit
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="rounded-xl border border-amber-200 bg-white/70 p-2.5 space-y-2">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#0B2453]">
                      Jam Selesai
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                          Pulang Awal
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={720}
                          value={customEarlyOutMin}
                          onChange={(e) =>
                            setCustomEarlyOutMin(Math.min(720, Math.max(0, Math.round(Number(e.target.value) || 0))))
                          }
                          className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold"
                        />
                        <p className="mt-0.5 text-[9px] leading-tight text-slate-500">
                          Dibuka {customEarlyOutMin} menit sebelum jam selesai
                        </p>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                          Telat Pulang
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={720}
                          value={customLateOutMin}
                          onChange={(e) =>
                            setCustomLateOutMin(Math.min(720, Math.max(0, Math.round(Number(e.target.value) || 0))))
                          }
                          className="w-full h-8 rounded-lg border border-slate-300 bg-white px-2 text-xs font-bold"
                        />
                        <p className="mt-0.5 text-[9px] leading-tight text-slate-500">
                          Masih diterima sampai {customLateOutMin} menit setelah jam selesai
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {customWindowPreview && (
                  <div className="rounded-xl border border-amber-200 bg-white/70 px-3 py-2 text-[11px] font-bold text-[#0B2453] space-y-1">
                    <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Ringkasan Jendela Absensi
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 font-mono tabular-nums">
                      <div>
                        Masuk: {customWindowPreview.inOpensAt}–{customWindowPreview.inClosesAt} WIB
                      </div>
                      <div>
                        Pulang: {customWindowPreview.outOpensAt}–{customWindowPreview.outClosesAt} WIB
                      </div>
                    </div>
                    <div className="text-[10px] font-semibold text-slate-500">
                      Durasi {customStartTime}–{customEndTime}
                      {timeToMinutes(customEndTime) <= timeToMinutes(customStartTime)
                        ? ' (lintas tengah malam)'
                        : ''}
                      {' • '}
                      Toleransi {customEarlyInMin}/{customLateInMin}/{customEarlyOutMin}/
                      {customLateOutMin} menit
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-amber-900/90 leading-relaxed">
                  Sesi custom ini akan disimpan untuk Divisi <strong>{effectiveDivisionForForm}</strong>{' '}
                  dan langsung dipakai staf terjadwal saat melakukan absensi masuk &amp; pulang.
                </p>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Catatan Sesi (Opsional)
              </label>
              <input
                type="text"
                maxLength={200}
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="mis. Lembur tutup buku / event"
                className="w-full h-9 rounded-xl border border-slate-200 px-3 text-xs focus:border-[#0B2453] focus:outline-none"
              />
            </div>

            {/* Pemilihan Staf Jaga Utama (Checklist: Bisa 2 orang atau lebih) */}
            <div className="space-y-1.5">
              <div className="flex items-end justify-between gap-2">
                <label className="block text-xs font-bold text-[#0B2453]">
                  1. Pilih Staf Jaga Utama (Bisa 2 Orang atau Lebih) *
                </label>
                <div className="text-right shrink-0">
                  <span className="block text-[11px] font-bold text-slate-500">
                    {formPrimaryUids.length} dipilih
                  </span>
                  <span className="block text-[10px] text-slate-400">
                    {eligibleStaff.filter((s) => !dutyByUidOnSelectedDate.has(s.uid)).length} dari{' '}
                    {eligibleStaff.length} staf belum terjadwal tgl ini
                  </span>
                </div>
              </div>
              <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 p-2 space-y-1 bg-slate-50/50">
                {eligibleStaff.length === 0 ? (
                  <p className="text-xs text-slate-500 p-2">
                    Belum ada staf aktif pada divisi {effectiveDivisionForForm}.
                  </p>
                ) : (
                  eligibleStaff.map((staff) => {
                    const isChecked = formPrimaryUids.includes(staff.uid);
                    const duty = dutyByUidOnSelectedDate.get(staff.uid);
                    const dutyTemplate = duty
                      ? shiftTemplateFor(duty.shiftCode, effectiveDivisionForForm)
                      : null;
                    const willMove = Boolean(duty && duty.shiftCode !== pendingTargetShiftCode);
                    return (
                      <label
                        key={staff.uid}
                        className={`flex items-center justify-between p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                          isChecked
                            ? 'bg-blue-100/70 border border-blue-300 font-bold text-[#0B2453]'
                            : 'bg-white hover:bg-slate-100 border border-slate-200/70 text-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => togglePrimaryStaff(staff.uid)}
                            className="rounded text-[#0B2453] focus:ring-[#0B2453] w-4 h-4 cursor-pointer"
                          />
                          <span className="truncate">{staff.name}</span>
                        </div>
                        <div className="text-right shrink-0 pl-2">
                          <span className="block text-[10px] text-slate-400 font-mono">
                            {staff.position}
                          </span>
                          {dutyTemplate && (
                            <span
                              className={`inline-flex items-center gap-0.5 text-[9px] font-extrabold ${
                                willMove ? 'text-amber-700' : 'text-blue-700'
                              }`}
                            >
                              {duty?.isBackup ? 'Backup' : 'Sudah'}: {dutyTemplate.name}
                              {willMove ? ' ⇄ pindah' : ''}
                            </span>
                          )}
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
              <p className="text-[11px] text-slate-500">
                Satu staf hanya dapat memegang <strong>1 jadwal per tanggal</strong>. Untuk membuat
                shift baru di tanggal yang sama, pilih staf yang belum terjadwal hari itu (maksimal
                sebanyak jumlah staf aktif divisi; cadangan/backup juga memakai satu slot).
              </p>
            </div>

            {/* Pemilihan Staf Cadangan / Backup (1 Orang) */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-amber-600" />
                <span>2. Tambahkan Backup (1 Orang Cadangan)</span>
              </label>
              <select
                value={formBackupUid}
                onChange={(e) => setFormBackupUid(e.target.value)}
                className="w-full h-10 rounded-xl border border-amber-300 bg-amber-50/50 px-3 text-xs font-bold text-amber-950 focus:border-amber-500 focus:outline-none"
              >
                <option value="">-- Pilih 1 Staf Cadangan (Backup) --</option>
                {eligibleStaff
                  .filter((s) => !formPrimaryUids.includes(s.uid))
                  .map((staff) => {
                    const duty = dutyByUidOnSelectedDate.get(staff.uid);
                    const dutyLabel = duty
                      ? ` — sudah ${shiftTemplateFor(duty.shiftCode, effectiveDivisionForForm).name}`
                      : '';
                    return (
                      <option key={staff.uid} value={staff.uid}>
                        {staff.name} ({staff.position}){dutyLabel}
                      </option>
                    );
                  })}
              </select>
              <p className="text-[11px] text-slate-500">
                Jika staf jaga tiba-tiba mengajukan cuti dan disetujui, staf backup ini akan langsung
                dialihkan menjadi petugas jaga utama.
              </p>
            </div>

            <button
              type="submit"
              disabled={isSaving || formPrimaryUids.length === 0}
              className="w-full h-11 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] disabled:opacity-50 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors shadow-sm"
            >
              <UserCheck className="w-4 h-4" />
              <span>
                {isSaving
                  ? 'Menyimpan...'
                  : editingRoster
                    ? 'Simpan Perubahan Jadwal'
                    : 'Simpan Jadwal Staf & Backup'}
              </span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
