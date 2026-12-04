import { useMemo } from 'react';
import { Building2, Clock } from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { ScheduleCalendarView } from '../../shared/ScheduleCalendarView';
import { resolveDivisionShiftRule } from '../../utils/hrisLogic';

interface JadwalShiftPanelProps {
  onShowToast: (message: string) => void;
  onOpenDivisiTab: () => void;
}

/**
 * Tab "Jadwal & Shift": ringkasan jam kerja tiap divisi dan kalender penugasan
 * (staf jaga + backup). Rincian jadwal per tanggal tampil di panel
 * "Jadwal Tanggal Terpilih" di dalam kalender.
 */
export function JadwalShiftPanel({ onShowToast, onOpenDivisiTab }: JadwalShiftPanelProps) {
  const { divisions, schedules, divisionShiftRules, shiftTemplateFor, wibNow } = useHris();

  /** Batas akhir 7 hari ke depan (YYYY-MM-DD) dari hari ini WIB. */
  const weekEndIso = useMemo(() => {
    const [y, m, d] = wibNow.isoDate.split('-').map(Number);
    const end = new Date(Date.UTC(y, m - 1, d) + 6 * 86_400_000);
    return end.toISOString().slice(0, 10);
  }, [wibNow.isoDate]);

  const todayCount = schedules.filter((sch) => sch.date === wibNow.isoDate).length;
  const weekCount = schedules.filter(
    (sch) => sch.date >= wibNow.isoDate && sch.date <= weekEndIso
  ).length;

  return (
    <div className="space-y-5">
      {/* Ringkasan */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Total Baris Jadwal</div>
          <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
            {schedules.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Bertugas Hari Ini</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
            {todayCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">7 Hari ke Depan</div>
          <div className="mt-1 text-2xl font-extrabold text-[#C69214] tabular-nums">
            {weekCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Divisi Berjam Kerja</div>
          <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
            {divisions.length}
          </div>
        </div>
      </div>

      {/* Jam kerja per divisi */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#0B2453] flex items-center gap-2">
              <Building2 className="w-5 h-5 text-[#C69214]" />
              <span>Jam Kerja per Divisi</span>
            </h2>
            <p className="text-xs text-slate-500">
              Setiap divisi punya shift sendiri: Security bisa 24 jam, Cleaning Service sampai sore,
              divisi kantor memakai shift reguler.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenDivisiTab}
            className="h-9 px-3.5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold shrink-0 self-start cursor-pointer"
          >
            Atur Jam Kerja Divisi
          </button>
        </div>

        {divisions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-4 text-center text-xs text-slate-500">
            Belum ada divisi. Tambahkan divisi di tab Kelola Divisi.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {divisions.map((div) => {
              const rule = resolveDivisionShiftRule(div, divisionShiftRules);
              const defaultTpl = shiftTemplateFor(rule.defaultShiftCode, div);
              return (
                <div
                  key={div}
                  className="rounded-2xl border border-slate-200/80 bg-[#F8FAFD] p-3.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-extrabold text-[#0B2453] truncate">{div}</span>
                    <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full whitespace-nowrap">
                      Bawaan {defaultTpl.name}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {rule.allowedShiftCodes.map((code) => {
                      const tpl = shiftTemplateFor(code, div);
                      const isDefault = code === rule.defaultShiftCode;
                      return (
                        <div
                          key={code}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1 text-[11px] ${
                            isDefault
                              ? 'bg-white border-[#C69214]/60 font-bold text-[#0B2453]'
                              : 'bg-white/70 border-slate-200 text-slate-600'
                          }`}
                        >
                          <span className="truncate">{tpl.name}</span>
                          <span className="font-mono tabular-nums shrink-0">
                            {tpl.startTime}–{tpl.endTime}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-[10px] text-slate-500 inline-flex items-center gap-1 pt-1 border-t border-slate-100 w-full">
                    <Clock className="w-3 h-3" />
                    {rule.allowedShiftCodes.length} shift aktif
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Kalender & input penugasan */}
      <ScheduleCalendarView onShowToast={onShowToast} />
    </div>
  );
}
