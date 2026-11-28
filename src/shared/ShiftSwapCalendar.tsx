import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Palmtree,
  Search,
  Shield,
  Users,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import type { Employee, ShiftCode } from '../types/hris';
import {
  findApprovedLeaveOnDate,
  formatIndonesianDateFromIso,
  getShiftRostersForDate,
  isValidIsoDateString,
} from '../utils/hrisLogic';
import { EmployeeAvatar } from './EmployeeAvatar';

const INDONESIAN_MONTHS = [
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

const DAY_HEADERS = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'];

interface ShiftSwapCalendarProps {
  /** Tanggal terpilih (tersinkron dengan input Tanggal Efektif pada form Tukar Shift). */
  selectedDate: string;
  onSelectDate: (isoDate: string) => void;
  /** UID rekan yang sedang dipilih pada form Tukar Shift (opsional). */
  selectedPartnerUid?: string;
  /** Dipanggil saat user memilih rekan dari daftar shift tanggal terpilih untuk diajak tukar. */
  onSelectPartner?: (params: {
    date: string;
    colleagueUid: string;
    targetShift: ShiftCode;
  }) => void;
  /** Daftar kode shift yang valid untuk divisi user saat ini. */
  allowedShiftCodes: ShiftCode[];
  /** Shift efektif user saat ini pada `selectedDate`. */
  myEffectiveShift: ShiftCode;
  /** false bila divisi user saat ini dinonaktifkan tukar shift oleh HRD. */
  canSubmitShiftSwap?: boolean;
}

interface EffectiveEmployeeShift {
  employee: Employee;
  shiftCode: ShiftCode;
  isExplicitSchedule: boolean;
  isBackup: boolean;
  replacedName?: string;
  onLeave: boolean;
  leaveType?: string;
}

/**
 * Kalender Shift Karyawan untuk halaman Pengajuan Tukar Shift:
 * menampilkan ringkasan shift bulanan serta daftar shift efektif setiap orang
 * pada tanggal terpilih agar karyawan/supervisor/HRD mudah mengecek jadwal
 * sebelum mengajukan pertukaran shift.
 */
export function ShiftSwapCalendar({
  selectedDate,
  onSelectDate,
  selectedPartnerUid,
  onSelectPartner,
  allowedShiftCodes,
  myEffectiveShift,
  canSubmitShiftSwap = true,
}: ShiftSwapCalendarProps) {
  const {
    currentUser,
    divisions,
    employees,
    schedules,
    leaves,
    shiftSwaps,
    shiftTemplateFor,
    wibNow,
  } = useHris();

  const initialParts = isValidIsoDateString(selectedDate) ? selectedDate : wibNow.isoDate;
  const [viewYear, setViewYear] = useState<number>(() => Number(initialParts.slice(0, 4)));
  const [viewMonth, setViewMonth] = useState<number>(() => Number(initialParts.slice(5, 7))); // 1..12

  const [selectedDivision, setSelectedDivision] = useState<string>('all');
  const [selectedShiftFilter, setSelectedShiftFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Jika user mengubah input tanggal di form Tukar Shift, ikut arahkan bulan kalender ke tanggal tersebut.
  useEffect(() => {
    if (!isValidIsoDateString(selectedDate)) return;
    const [y, m] = selectedDate.split('-').map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m);
    }
  }, [selectedDate]);

  const activeEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.active)
        .sort((a, b) => a.division.localeCompare(b.division) || a.name.localeCompare(b.name)),
    [employees]
  );

  const visibleDivisions = useMemo(() => {
    const set = new Set<string>();
    for (const emp of activeEmployees) set.add(emp.division);
    if (currentUser?.role === 'hrd') {
      for (const div of divisions) set.add(div);
    }
    return Array.from(set);
  }, [activeEmployees, divisions, currentUser?.role]);

  const effectiveDivision =
    selectedDivision !== 'all' && visibleDivisions.includes(selectedDivision)
      ? selectedDivision
      : 'all';

  const divisionFilteredEmployees = useMemo(() => {
    if (effectiveDivision === 'all') return activeEmployees;
    return activeEmployees.filter((e) => e.division === effectiveDivision);
  }, [activeEmployees, effectiveDivision]);

  const searchedEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return divisionFilteredEmployees;
    return divisionFilteredEmployees.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.nik.toLowerCase().includes(q) ||
        e.position.toLowerCase().includes(q)
    );
  }, [divisionFilteredEmployees, searchQuery]);

  // Kumpulan kode shift yang muncul pada karyawan atau jadwal terlihat untuk dropdown filter shift.
  const shiftFilterOptions = useMemo(() => {
    const codes = new Set<ShiftCode>();
    for (const emp of divisionFilteredEmployees) codes.add(emp.shiftCode);
    for (const sch of schedules) {
      const emp = divisionFilteredEmployees.find((e) => e.uid === sch.uid);
      if (emp) codes.add(sch.shiftCode);
    }
    return Array.from(codes);
  }, [divisionFilteredEmployees, schedules]);

  const allowedUidSet = useMemo(
    () => new Set(searchedEmployees.map((e) => e.uid)),
    [searchedEmployees]
  );

  const visibleSchedules = useMemo(() => {
    return schedules.filter((s) => {
      if (!allowedUidSet.has(s.uid)) return false;
      if (selectedShiftFilter !== 'all' && s.shiftCode !== selectedShiftFilter) return false;
      return true;
    });
  }, [schedules, allowedUidSet, selectedShiftFilter]);

  // Tanggal pengajuan tukar shift milik user atau yang masuk ke user (untuk penanda di grid).
  const mySwapDates = useMemo(() => {
    const set = new Set<string>();
    if (!currentUser) return set;
    for (const sw of shiftSwaps) {
      if (sw.status === 'Ditolak') continue;
      if (sw.uid === currentUser.uid || sw.targetUid === currentUser.uid) {
        set.add(sw.date);
      }
    }
    return set;
  }, [shiftSwaps, currentUser]);

  // Grid hari dalam bulan yang dibuka (Senin..Minggu).
  const monthDays = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth - 1, 1);
    const totalDays = new Date(viewYear, viewMonth, 0).getDate();
    let startOffset = firstDay.getDay() - 1;
    if (startOffset < 0) startOffset = 6;

    const days: Array<{ dayNumber: number; isoDate: string; isCurrentMonth: boolean }> = [];
    const prevMonthLastDay = new Date(viewYear, viewMonth - 1, 0).getDate();
    for (let i = startOffset - 1; i >= 0; i -= 1) {
      const d = prevMonthLastDay - i;
      const prevM = viewMonth === 1 ? 12 : viewMonth - 1;
      const prevY = viewMonth === 1 ? viewYear - 1 : viewYear;
      days.push({
        dayNumber: d,
        isoDate: `${prevY}-${String(prevM).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        isCurrentMonth: false,
      });
    }
    for (let d = 1; d <= totalDays; d += 1) {
      days.push({
        dayNumber: d,
        isoDate: `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        isCurrentMonth: true,
      });
    }
    const remaining = 7 - (days.length % 7);
    if (remaining < 7) {
      const nextM = viewMonth === 12 ? 1 : viewMonth + 1;
      const nextY = viewMonth === 12 ? viewYear + 1 : viewYear;
      for (let d = 1; d <= remaining; d += 1) {
        days.push({
          dayNumber: d,
          isoDate: `${nextY}-${String(nextM).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
          isCurrentMonth: false,
        });
      }
    }
    return days;
  }, [viewYear, viewMonth]);

  // Ringkasan shift bawaan (dipakai sebagai fallback visual bila suatu tanggal belum punya entri jadwal khusus).
  const defaultShiftSummary = useMemo(() => {
    const counts = new Map<ShiftCode, { code: ShiftCode; names: string[]; count: number }>();
    for (const emp of searchedEmployees) {
      if (selectedShiftFilter !== 'all' && emp.shiftCode !== selectedShiftFilter) continue;
      const existing = counts.get(emp.shiftCode);
      const firstName = emp.name.split(' ')[0] || emp.name;
      if (existing) {
        existing.count += 1;
        if (existing.names.length < 2) existing.names.push(firstName);
      } else {
        counts.set(emp.shiftCode, { code: emp.shiftCode, names: [firstName], count: 1 });
      }
    }
    return Array.from(counts.values());
  }, [searchedEmployees, selectedShiftFilter]);

  // Detail shift efektif semua orang pada tanggal terpilih, dikelompokkan per kode shift.
  const selectedDateGroups = useMemo(() => {
    const items: EffectiveEmployeeShift[] = [];
    for (const emp of searchedEmployees) {
      const explicit = schedules.find((s) => s.uid === emp.uid && s.date === selectedDate);
      const shiftCode = explicit?.shiftCode ?? emp.shiftCode;
      if (selectedShiftFilter !== 'all' && shiftCode !== selectedShiftFilter) continue;
      const approvedLeave = findApprovedLeaveOnDate(leaves, emp.uid, selectedDate);
      items.push({
        employee: emp,
        shiftCode,
        isExplicitSchedule: Boolean(explicit),
        isBackup: Boolean(explicit?.isBackup),
        replacedName: explicit?.replacedName,
        onLeave: Boolean(approvedLeave),
        leaveType: approvedLeave?.type,
      });
    }

    const grouped = new Map<ShiftCode, EffectiveEmployeeShift[]>();
    for (const item of items) {
      const list = grouped.get(item.shiftCode);
      if (list) list.push(item);
      else grouped.set(item.shiftCode, [item]);
    }
    return Array.from(grouped.entries()).map(([code, members]) => ({
      shiftCode: code,
      members,
    }));
  }, [searchedEmployees, schedules, leaves, selectedDate, selectedShiftFilter]);

  const totalPeopleOnSelectedDate = useMemo(
    () => selectedDateGroups.reduce((acc, g) => acc + g.members.length, 0),
    [selectedDateGroups]
  );

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewMonth(12);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewMonth(1);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleJumpToday = () => {
    const [y, m] = wibNow.isoDate.split('-').map(Number);
    setViewYear(y);
    setViewMonth(m);
    onSelectDate(wibNow.isoDate);
  };

  const isSingleEmployeeScope = currentUser?.role === 'employee' && activeEmployees.length <= 1;

  return (
    <section
      aria-labelledby="shift-swap-calendar-heading"
      className="rounded-3xl bg-white border border-slate-200/80 shadow-[0_6px_24px_rgba(11,36,83,0.06)] overflow-hidden"
    >
      {/* Header Kalender */}
      <div className="bg-gradient-to-r from-[#0B2453] via-[#12316C] to-[#0B2453] p-4 sm:p-5 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CalendarIcon className="w-5 h-5 text-[#F4CE6A] shrink-0" />
          <div>
            <h2
              id="shift-swap-calendar-heading"
              className="text-base sm:text-lg font-extrabold tracking-tight"
            >
              Kalender Shift Karyawan
            </h2>
            <p className="text-[11px] text-slate-300">
              Klik tanggal untuk melihat siapa yang bertugas di tiap shift dan memilih rekan tukar shift
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleJumpToday}
            className="h-8 px-3 rounded-lg bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-bold transition-all cursor-pointer"
          >
            Hari Ini
          </button>
          <div className="flex items-center gap-1 bg-white/10 rounded-xl p-1 border border-white/15">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Bulan sebelumnya"
              className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-bold px-2 whitespace-nowrap tabular-nums">
              {INDONESIAN_MONTHS[viewMonth - 1]} {viewYear}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Bulan berikutnya"
              className="p-1.5 rounded-lg hover:bg-white/15 text-slate-200 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Bar Filter Divisi / Shift / Pencarian Nama */}
      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-2.5 bg-[#F9FBFE]">
        <div className="flex flex-wrap items-center gap-2">
          {visibleDivisions.length > 1 ? (
            <label className="inline-flex items-center gap-1.5 text-xs">
              <span className="font-bold text-slate-600">Divisi:</span>
              <select
                aria-label="Filter Divisi Kalender Shift"
                value={effectiveDivision}
                onChange={(e) => setSelectedDivision(e.target.value)}
                className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
              >
                <option value="all">Semua Divisi ({visibleDivisions.length})</option>
                {visibleDivisions.map((div) => (
                  <option key={div} value={div}>
                    {div}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            visibleDivisions[0] && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-[#0B2453] text-xs font-bold">
                <Users className="w-3.5 h-3.5 text-[#0B2453]" />
                Divisi: {visibleDivisions[0]}
              </span>
            )
          )}

          <label className="inline-flex items-center gap-1.5 text-xs">
            <span className="font-bold text-slate-600">Shift:</span>
            <select
              aria-label="Filter Shift Kalender"
              value={selectedShiftFilter}
              onChange={(e) => setSelectedShiftFilter(e.target.value)}
              className="h-9 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
            >
              <option value="all">Semua Shift</option>
              {shiftFilterOptions.map((code) => (
                <option key={code} value={code}>
                  {shiftTemplateFor(code, effectiveDivision !== 'all' ? effectiveDivision : currentUser?.division).name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="relative w-full md:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama / NIK karyawan..."
            aria-label="Cari karyawan di kalender shift"
            className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs focus:border-[#0B2453] focus:outline-none"
          />
        </div>
      </div>

      {/* Konten Utama: Grid Kalender (Kiri) + Rincian Shift Orang-Orang Tanggal Terpilih (Kanan) */}
      <div className="p-4 sm:p-5 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Grid Bulanan */}
        <div className="xl:col-span-7 space-y-3">
          <div className="grid grid-cols-7 gap-1 text-center">
            {DAY_HEADERS.map((d, idx) => (
              <div
                key={d}
                className={`text-[11px] font-extrabold py-1 ${
                  idx >= 5 ? 'text-[#9A6F0B]' : 'text-slate-600'
                }`}
              >
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {monthDays.map((cell) => {
              const isToday = cell.isoDate === wibNow.isoDate;
              const isSelected = cell.isoDate === selectedDate;

              const cellRosters = getShiftRostersForDate({
                date: cell.isoDate,
                division: effectiveDivision !== 'all' ? effectiveDivision : undefined,
                schedules: visibleSchedules,
                employees: searchedEmployees,
              });

              const leaveCount = searchedEmployees.filter((emp) =>
                Boolean(findApprovedLeaveOnDate(leaves, emp.uid, cell.isoDate))
              ).length;
              const hasMySwap = mySwapDates.has(cell.isoDate);

              return (
                <button
                  key={cell.isoDate}
                  type="button"
                  onClick={() => onSelectDate(cell.isoDate)}
                  className={`min-h-[76px] sm:min-h-[94px] p-1 sm:p-1.5 rounded-2xl border text-left flex flex-col justify-between transition-all cursor-pointer ${
                    isSelected
                      ? 'border-[#0B2453] bg-[#EEF4FF] shadow-xs ring-2 ring-[#0B2453]/20'
                      : isToday
                        ? 'border-[#C69214] bg-[#FFFBEB]/60'
                        : cell.isCurrentMonth
                          ? 'border-slate-200/80 bg-white hover:bg-slate-50'
                          : 'border-slate-100 bg-slate-50/50 opacity-55'
                  }`}
                >
                  <div className="flex items-center justify-between gap-0.5 w-full">
                    <span
                      className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-mono font-extrabold ${
                        isToday
                          ? 'bg-[#C69214] text-[#0B2453]'
                          : isSelected
                            ? 'bg-[#0B2453] text-[#F4CE6A]'
                            : cell.isCurrentMonth
                              ? 'text-slate-800'
                              : 'text-slate-400'
                      }`}
                    >
                      {cell.dayNumber}
                    </span>
                    {hasMySwap && (
                      <span
                        title="Ada pengajuan tukar shift di tanggal ini"
                        className="inline-flex items-center px-1 py-0.5 rounded bg-indigo-100 text-indigo-800 text-[8px] font-extrabold leading-none"
                      >
                        Tukar
                      </span>
                    )}
                  </div>

                  <div className="mt-1 flex-1 space-y-0.5 overflow-hidden w-full">
                    {cellRosters.length > 0 ? (
                      <>
                        {cellRosters.slice(0, 2).map((rost, idx) => {
                          const total = rost.primaryStaff.length + (rost.backupStaff ? 1 : 0);
                          const firstNames = rost.primaryStaff
                            .slice(0, 2)
                            .map((s) => s.name.split(' ')[0])
                            .join(', ');
                          return (
                            <div
                              key={`${rost.division}-${rost.shiftCode}-${idx}`}
                              className="rounded-md bg-[#EEF4FC] border border-blue-200/70 px-1 py-0.5 text-[9px] leading-tight"
                            >
                              <div className="flex items-center justify-between gap-1 font-extrabold text-[#0B2453]">
                                <span className="truncate">{rost.shiftCode}</span>
                                <span className="shrink-0 font-mono">{total}</span>
                              </div>
                              {firstNames && (
                                <div className="text-[9px] text-slate-600 truncate">
                                  {firstNames}
                                </div>
                              )}
                            </div>
                          );
                        })}
                        {cellRosters.length > 2 && (
                          <div className="text-[9px] font-bold text-slate-500 text-right">
                            +{cellRosters.length - 2} shift
                          </div>
                        )}
                      </>
                    ) : (
                      cell.isCurrentMonth &&
                      defaultShiftSummary.slice(0, 2).map((item) => (
                        <div
                          key={item.code}
                          className="rounded-md border border-dashed border-slate-200 bg-slate-50/70 px-1 py-0.5 text-[9px] leading-tight"
                        >
                          <div className="flex items-center justify-between gap-1 font-bold text-slate-600">
                            <span className="truncate">{item.code}</span>
                            <span className="shrink-0 font-mono">{item.count}</span>
                          </div>
                        </div>
                      ))
                    )}

                    {leaveCount > 0 && (
                      <div className="inline-flex items-center gap-0.5 rounded bg-amber-100 text-amber-800 px-1 py-0.5 text-[8px] font-extrabold max-w-full truncate">
                        <Palmtree className="w-2.5 h-2.5 shrink-0" />
                        <span>{leaveCount} Izin</span>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-1 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-[#EEF4FC] border border-blue-200 inline-block" />
              Jadwal khusus terjadwal
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-slate-50 border border-dashed border-slate-300 inline-block" />
              Shift bawaan profil
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded bg-amber-100 border border-amber-300 inline-block" />
              Izin / Cuti
            </span>
          </div>
        </div>

        {/* Detail Shift Orang-Orang pada Tanggal Terpilih */}
        <div className="xl:col-span-5 rounded-2xl bg-[#F8FAFD] border border-slate-200/90 p-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Daftar Shift Tanggal Terpilih
              </div>
              <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                {formatIndonesianDateFromIso(selectedDate)}
              </h3>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0B2453] bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-xl">
              <Users className="w-3.5 h-3.5" />
              {totalPeopleOnSelectedDate} Orang
            </span>
          </div>

          {isSingleEmployeeScope && (
            <div className="rounded-xl bg-blue-50/70 border border-blue-200/80 p-3 text-[11px] text-slate-600 flex items-start gap-2 leading-relaxed">
              <Info className="w-4 h-4 text-[#0B2453] shrink-0 mt-0.5" />
              <span>
                Akun Karyawan saat ini hanya menyinkronkan jadwal pribadi Anda sesuai aturan privasi
                data Firestore. Supervisor dan HRD dapat melihat jadwal tim/divisi pada kalender ini.
              </span>
            </div>
          )}

          {selectedDateGroups.length === 0 ? (
            <div className="py-8 text-center text-slate-500 space-y-1.5">
              <CalendarIcon className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="text-xs font-semibold">
                Tidak ada karyawan yang cocok dengan filter pada tanggal ini.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[430px] overflow-y-auto pr-1">
              {selectedDateGroups.map((group) => {
                const tpl = shiftTemplateFor(
                  group.shiftCode,
                  effectiveDivision !== 'all'
                    ? effectiveDivision
                    : (group.members[0]?.employee.division ?? currentUser?.division)
                );
                return (
                  <div
                    key={group.shiftCode}
                    className="rounded-2xl bg-white border border-slate-200/80 p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Clock className="w-4 h-4 text-[#9A6F0B] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-[#0B2453] truncate">
                            {tpl.name} ({group.shiftCode})
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {tpl.startTime} – {tpl.endTime} WIB
                          </div>
                        </div>
                      </div>
                      <span className="shrink-0 text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#EEF4FC] text-[#0B2453]">
                        {group.members.length} org
                      </span>
                    </div>

                    <div className="space-y-2">
                      {group.members.map((item) => {
                        const emp = item.employee;
                        const isSelf = emp.uid === currentUser?.uid;
                        const sameDivision = emp.division === currentUser?.division;
                        const isChosenPartner = selectedPartnerUid === emp.uid;
                        const canSwapWith =
                          canSubmitShiftSwap &&
                          Boolean(onSelectPartner) &&
                          !isSelf &&
                          sameDivision &&
                          !item.onLeave &&
                          allowedShiftCodes.length > 0;
                        const suggestedTargetShift =
                          allowedShiftCodes.includes(item.shiftCode) &&
                          item.shiftCode !== myEffectiveShift
                            ? item.shiftCode
                            : (allowedShiftCodes.find((c) => c !== myEffectiveShift) ??
                              myEffectiveShift);

                        return (
                          <div
                            key={emp.uid}
                            className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 transition-colors ${
                              isChosenPartner
                                ? 'border-emerald-300 bg-emerald-50/70'
                                : 'border-slate-200/80 bg-[#F9FBFE]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <EmployeeAvatar
                                name={emp.name}
                                photoUrl={emp.photoUrl}
                                className="w-8 h-8"
                                textClassName="text-[10px]"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-xs font-extrabold text-[#0B2453] truncate">
                                    {emp.name}
                                  </span>
                                  {isSelf && (
                                    <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-[#0B2453] text-[#F4CE6A]">
                                      Anda
                                    </span>
                                  )}
                                  {item.isBackup && (
                                    <span className="inline-flex items-center gap-0.5 text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                      <Shield className="w-2.5 h-2.5" />
                                      Backup
                                    </span>
                                  )}
                                  {item.onLeave && (
                                    <span className="inline-flex items-center gap-0.5 text-[9px] font-extrabold px-1.5 py-0.5 rounded bg-rose-100 text-rose-800">
                                      <Palmtree className="w-2.5 h-2.5" />
                                      {item.leaveType || 'Izin/Cuti'}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[10px] text-slate-500 truncate">
                                  <span className="font-mono">{emp.nik}</span> &bull; {emp.division}{' '}
                                  &bull; {item.isExplicitSchedule ? 'Jadwal Khusus' : 'Shift Bawaan'}
                                </div>
                                {item.replacedName && (
                                  <div className="text-[10px] font-semibold text-emerald-700 truncate">
                                    Menggantikan {item.replacedName}
                                  </div>
                                )}
                              </div>
                            </div>

                            {canSwapWith && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSelectPartner?.({
                                    date: selectedDate,
                                    colleagueUid: emp.uid,
                                    targetShift: suggestedTargetShift,
                                  })
                                }
                                className={`shrink-0 h-8 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                  isChosenPartner
                                    ? 'bg-emerald-700 text-white'
                                    : 'bg-[#0B2453] hover:bg-[#163A7A] text-white'
                                }`}
                              >
                                <ArrowLeftRight className="w-3 h-3" />
                                <span>{isChosenPartner ? 'Dipilih' : 'Ajak Tukar'}</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
