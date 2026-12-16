import React, { useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeftRight,
  CalendarDays,
  Camera,
  CheckCircle2,
  Circle,
  Clock,
  MapPin,
  Shield,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type { SubmissionSubTab } from '../../types/hris';
import {
  formatIndonesianDateFromIso,
  getStaffDutyInfo,
  resolveDivisionShiftRule,
  resolveShiftTolerance,
} from '../../utils/hrisLogic';

interface ScheduleViewProps {
  onOpenShiftSwap: (sub: SubmissionSubTab) => void;
  focusDate?: string | null;
}

export function ScheduleView({ onOpenShiftSwap, focusDate }: ScheduleViewProps) {
  const {
    currentUser,
    employees,
    schedules,
    togglePatrolComplete,
    divisionShiftRules,
    isDivisionShiftSwapAllowed,
    shiftTemplateFor,
    todayAttendanceAvailability,
    wibNow,
  } = useHris();
  if (!currentUser) return null;

  const mySchedules = schedules
    .filter((s) => s.uid === currentUser.uid)
    .sort((a, b) => b.date.localeCompare(a.date));
  const focusRef = useRef<HTMLDivElement | null>(null);
  const focusCardPresent = Boolean(focusDate && mySchedules.some((item) => item.date === focusDate));
  const todaySchedule = todayAttendanceAvailability?.todaySchedule ?? null;
  const todayShiftCode = todaySchedule?.shiftCode ?? currentUser.shiftCode;
  const currentShift = todayAttendanceAvailability?.shiftTemplate ?? null;
  const currentTolerance = todayAttendanceAvailability?.tolerance ?? null;
  const currentWindow = todayAttendanceAvailability?.window ?? null;
  // Hanya shift yang memang berlaku untuk divisi karyawan ini.
  const divisionShiftCodes = resolveDivisionShiftRule(
    currentUser.division,
    divisionShiftRules
  ).allowedShiftCodes;
  const canSwapShift = isDivisionShiftSwapAllowed(currentUser.division);

  // Informasi siapa saja rekan jaga & petugas backup hari ini (Requirement 14)
  useEffect(() => {
    if (focusDate && focusCardPresent && focusRef.current) {
      focusRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusDate, focusCardPresent]);

  const todayDutyInfo = useMemo(() => {
    return getStaffDutyInfo({
      uid: currentUser.uid,
      date: wibNow.isoDate,
      schedules,
      employees,
      fallbackShift: currentUser.shiftCode,
    });
  }, [currentUser.uid, currentUser.shiftCode, wibNow.isoDate, schedules, employees]);

  return (
    <div className="space-y-5">
      {/* Shift Banner & Action */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/70">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
              <h1 className="text-lg font-extrabold text-[#0B2453]">Schedule &amp; Jadwal Shift</h1>
            </div>
            {todaySchedule && currentShift && currentTolerance && currentWindow ? (
              <p className="mt-1 text-xs sm:text-sm text-slate-600">
                Jadwal Hari Ini: <strong className="text-[#0B2453]">{currentShift.label}</strong> &bull;
                Batas masuk: {currentWindow.inOpensAt}&ndash;{currentWindow.inClosesAt} (awal{' '}
                {currentTolerance.earlyInMinutes} mnt, telat {currentTolerance.lateInMinutes} mnt) &bull;
                Pulang: {currentWindow.outOpensAt}&ndash;{currentWindow.outClosesAt}
              </p>
            ) : (
              <p className="mt-1 text-xs sm:text-sm font-semibold text-rose-700">
                Jadwal Hari Ini: Belum ada jadwal masuk kerja dari Supervisor / Admin HRD (menu absensi dinonaktifkan).
              </p>
            )}
            <p className="mt-0.5 text-[11px] text-slate-500">
              Jam kerja divisi {currentUser.division}:{' '}
              {divisionShiftCodes
                .map((code) => {
                  const tpl = shiftTemplateFor(code, currentUser.division);
                  return `${tpl.startTime}–${tpl.endTime}`;
                })
                .join(' • ')}
            </p>
          </div>
          {canSwapShift && (
            <button
              type="button"
              onClick={() => onOpenShiftSwap('shift')}
              className="h-11 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
            >
              <ArrowLeftRight className="w-4 h-4" />
              <span>Ajukan Tukar Shift</span>
            </button>
          )}
        </div>

        {/* Rekan Jaga & Petugas Backup Hari Ini (Requirement 14) */}
        <div className="mt-4 p-4 rounded-2xl bg-gradient-to-r from-blue-50 to-indigo-50/40 border border-blue-200/80 space-y-2.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0B2453]" />
            <h2 className="text-xs sm:text-sm font-extrabold text-[#0B2453]">
              Informasi Rekan Tugas &amp; Backup Hari Ini
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {/* Rekan Jaga Bersama */}
            <div className="p-3 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
              <span className="text-[11px] font-bold text-slate-500 block mb-1">
                👥 Rekan Jaga (Satu Shift):
              </span>
              {todayDutyInfo.isBackup ? (
                <div className="text-amber-800 font-bold flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-amber-600" />
                  <span>Anda adalah Petugas Cadangan (Backup)</span>
                </div>
              ) : todayDutyInfo.dutyPartners.length > 0 ? (
                <div className="space-y-0.5">
                  <div className="font-extrabold text-[#0B2453]">
                    {todayDutyInfo.dutyPartners.map((p) => p.name).join(', ')}
                  </div>
                  <span className="text-[10px] text-slate-500">
                    ({todayDutyInfo.dutyPartners.length} rekan bertugas bersama Anda)
                  </span>
                </div>
              ) : (
                <span className="text-slate-600 font-medium italic">
                  Bertugas mandiri / belum ada rekan tambahan terjadwal
                </span>
              )}
            </div>

            {/* Petugas Cadangan / Backup */}
            <div className="p-3 rounded-xl bg-white border border-slate-200/80 shadow-2xs">
              <span className="text-[11px] font-bold text-slate-500 block mb-1">
                🛡️ Petugas Cadangan (Backup Shift Ini):
              </span>
              {todayDutyInfo.replacedName ? (
                <div className="text-emerald-800 font-bold">
                  🔄 Anda aktif menggantikan <strong>{todayDutyInfo.replacedName}</strong> (Cuti/Izin)
                </div>
              ) : todayDutyInfo.backupStaff ? (
                <div className="font-extrabold text-amber-950">
                  {todayDutyInfo.backupStaff.name}{' '}
                  <span className="text-[10px] text-amber-800 font-mono">
                    ({todayDutyInfo.backupStaff.nik})
                  </span>
                </div>
              ) : (
                <span className="text-slate-500 italic">
                  Belum ada petugas cadangan yang ditentukan
                </span>
              )}
            </div>
          </div>
        </div>

        {/* All Shift Templates */}
        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3">
          {divisionShiftCodes.map((code) => {
          const tpl = shiftTemplateFor(code, currentUser.division);
          const isMine = Boolean(todaySchedule) && code === todayShiftCode;
          return (
              <div
                key={tpl.code}
                className={`rounded-2xl p-3.5 border transition-colors ${
                  isMine
                    ? 'border-[#C69214] bg-[#FFFBEB]'
                    : 'border-slate-200/80 bg-[#F8FAFD]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-extrabold text-[#0B2453]">{tpl.name}</span>
                  {isMine && (
                    <span className="text-[10px] font-extrabold text-[#9A6F0B] uppercase">
                      Aktif
                    </span>
                  )}
                </div>
                <div className="mt-1.5 text-sm font-bold font-mono tabular-nums text-slate-800">
                  {tpl.startTime} – {tpl.endTime} WIB
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Jadwal Kerja Mingguan */}
        <section className="lg:col-span-8 rounded-3xl bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/70">
          <div className="flex items-center gap-2.5 mb-4">
            <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
            <h2 className="text-base font-extrabold text-[#0B2453]">Jadwal Penugasan Anda</h2>
          </div>

          {mySchedules.length === 0 ? (
            <p className="text-sm text-slate-500">Belum ada jadwal penugasan khusus.</p>
          ) : (
            <div className="space-y-3">
              {mySchedules.map((sch) => {
                const tpl = shiftTemplateFor(sch.shiftCode, currentUser.division);
                const info = getStaffDutyInfo({
                  uid: currentUser.uid,
                  date: sch.date,
                  schedules,
                  employees,
                  fallbackShift: currentUser.shiftCode,
                });

                return (
                  <div
                    key={sch.id}
                    ref={sch.date === focusDate ? focusRef : undefined}
                    data-schedule-date={sch.date}
                    data-focused={sch.date === focusDate ? 'true' : undefined}
                    className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      sch.date === focusDate
                        ? 'border-[#C69214] bg-[#FFFBEB] ring-2 ring-[#C69214]/30'
                        : 'border-slate-200/80 bg-[#F9FBFE]'
                    }`}
                  >
                    <div className="space-y-2 flex-1">
                      <div className="flex items-center gap-2 text-sm font-bold text-[#0B2453]">
                        <CalendarDays className="w-4 h-4 text-[#C69214]" />
                        <span>{formatIndonesianDateFromIso(sch.date)}</span>
                        {sch.isBackup && (
                          <span className="text-[10px] font-extrabold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full border border-amber-300">
                            🛡️ Petugas Backup
                          </span>
                        )}
                        {sch.replacedName && (
                          <span className="text-[10px] font-extrabold bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full border border-emerald-300">
                            🔄 Gantikan {sch.replacedName}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums font-semibold text-slate-800">
                          <Clock className="w-3.5 h-3.5 text-[#0B2453]" />
                          {tpl.name} ({tpl.startTime}-{tpl.endTime})
                        </span>
                      </div>

                      {/* Info Rekan Jaga & Backup (Requirement 14) */}
                      <div className="text-xs text-slate-700 bg-white/80 p-2 rounded-xl border border-slate-200/80 flex flex-wrap items-center gap-3">
                        <div className="flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-[#0B2453]" />
                          <span className="text-slate-500">Jaga bersama:</span>{' '}
                          <strong className="text-[#0B2453]">
                            {info.dutyPartners.length > 0
                              ? info.dutyPartners.map((p) => p.name).join(', ')
                              : 'Mandiri'}
                          </strong>
                        </div>
                        {info.backupStaff && (
                          <div className="flex items-center gap-1 text-amber-800">
                            <Shield className="w-3 h-3 text-amber-600" />
                            <span className="text-slate-500">Backup:</span>{' '}
                            <strong>{info.backupStaff.name}</strong>
                          </div>
                        )}
                      </div>

                      {sch.notes && <p className="text-xs text-slate-500">{sch.notes}</p>}
                    </div>

                    <button
                      type="button"
                      disabled={sch.date > wibNow.isoDate}
                      title={sch.date > wibNow.isoDate ? 'Tugas belum bisa ditandai selesai sebelum tanggalnya tiba.' : undefined}
                      onClick={() => void togglePatrolComplete(sch.id)}
                      className={`shrink-0 h-10 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                        sch.patrolCompleted
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-white text-[#0B2453] border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {sch.patrolCompleted ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span>Tugas Selesai</span>
                        </>
                      ) : (
                        <>
                          <Circle className="w-4 h-4 text-slate-400" />
                          <span>Tandai Selesai</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Standar Kehadiran & Verifikasi GPS (replaces old QR checkpoint card) */}
        <section className="lg:col-span-4 rounded-3xl bg-white p-5 sm:p-6 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/70 space-y-3">
          <div className="flex items-center gap-2.5">
            <span className="w-1 h-5 rounded-full bg-[#C69214]" aria-hidden="true" />
            <h2 className="text-base font-extrabold text-[#0B2453]">Ketentuan Kehadiran</h2>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] p-3.5 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#0B2453]/10 text-[#0B2453] flex items-center justify-center shrink-0">
              <MapPin className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[#0B2453]">Verifikasi GPS Otomatis</div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Koordinat lokasi dikunci otomatis saat Absen Masuk &amp; Pulang tanpa perlu scan barcode.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] p-3.5 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-[#B6810C] flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[#0B2453]">Kamera Live Timestamp WIB</div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Setiap kehadiran dilengkapi cap waktu WIB dan koordinat GPS secara langsung.
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] p-3.5 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <div className="text-xs font-bold text-[#0B2453]">Batas Waktu &amp; Toleransi Absensi</div>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {(() => {
                  const tol =
                    currentTolerance ??
                    resolveShiftTolerance(
                      todayShiftCode,
                      resolveDivisionShiftRule(currentUser.division, divisionShiftRules)
                    );
                  return (
                    <>
                      Absen hanya dibuka bagi yang memiliki jadwal kerja: masuk {tol.earlyInMinutes}{' '}
                      menit sebelum hingga {tol.lateInMinutes} menit setelah jam masuk &bull; pulang{' '}
                      {tol.earlyOutMinutes} menit sebelum hingga {tol.lateOutMinutes} menit setelah
                      jam pulang.
                    </>
                  );
                })()}
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
