import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Info,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { resolveDivisionShiftRule } from '../../utils/hrisLogic';

interface ShiftSwapPolicyPanelProps {
  onShowToast: (message: string) => void;
  onOpenDivisiTab: () => void;
}

/**
 * Menu Admin "Aturan Tukar Shift": menentukan divisi mana saja yang diperbolehkan
 * atau tidak diperbolehkan mengajukan Tukar Shift.
 */
export function ShiftSwapPolicyPanel({
  onShowToast,
  onOpenDivisiTab,
}: ShiftSwapPolicyPanelProps) {
  const {
    divisions,
    employees,
    divisionShiftRules,
    shiftSwapDisabledDivisions,
    isDivisionShiftSwapAllowed,
    setDivisionShiftSwapAllowed,
    shiftTemplateFor,
  } = useHris();

  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'ALLOWED' | 'BLOCKED'>('ALL');
  const [busyDiv, setBusyDiv] = useState<string | null>(null);

  // Gabungkan divisi terdaftar, divisi milik karyawan, dan divisi yang pernah dibatasi.
  const allDivisions = useMemo(() => {
    const map = new Map<string, string>();
    const add = (raw?: string | null) => {
      const clean = (raw ?? '').trim();
      if (!clean) return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, clean);
    };
    divisions.forEach(add);
    employees.forEach((emp) => add(emp.division));
    shiftSwapDisabledDivisions.forEach(add);
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [divisions, employees, shiftSwapDisabledDivisions]);

  const rows = useMemo(() => {
    return allDivisions.map((div) => {
      const key = div.toLowerCase();
      const activeMembers = employees.filter(
        (e) => e.active && e.division.trim().toLowerCase() === key
      );
      const rule = resolveDivisionShiftRule(div, divisionShiftRules);
      const allowed = isDivisionShiftSwapAllowed(div);
      return {
        division: div,
        memberCount: activeMembers.length,
        rule,
        allowed,
      };
    });
  }, [allDivisions, employees, divisionShiftRules, isDivisionShiftSwapAllowed]);

  const allowedCount = rows.filter((r) => r.allowed).length;
  const blockedCount = rows.length - allowedCount;
  const affectedEmployees = rows
    .filter((r) => !r.allowed)
    .reduce((sum, r) => sum + r.memberCount, 0);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (filterMode === 'ALLOWED' && !row.allowed) return false;
      if (filterMode === 'BLOCKED' && row.allowed) return false;
      if (q && !row.division.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rows, filterMode, search]);

  const handleToggle = async (division: string, nextAllowed: boolean) => {
    setBusyDiv(division);
    const res = await setDivisionShiftSwapAllowed(division, nextAllowed);
    setBusyDiv(null);
    if (!res.ok) {
      onShowToast(res.error ?? 'Gagal memperbarui aturan tukar shift.');
      return;
    }
    const suffix = res.localOnly
      ? ' (tersimpan lokal; deploy firestore.rules untuk sinkron Cloud semua perangkat)'
      : '';
    onShowToast(
      nextAllowed
        ? `Divisi ${division} kini DIIZINKAN mengajukan Tukar Shift.${suffix}`
        : `Divisi ${division} kini TIDAK BISA mengajukan Tukar Shift.${suffix}`
    );
  };

  return (
    <div className="space-y-5">
      {/* Ringkasan */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Total Divisi</div>
          <div className="mt-1 text-2xl font-extrabold text-[#0B2453] tabular-nums">
            {rows.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Bisa Tukar Shift</div>
          <div className="mt-1 text-2xl font-extrabold text-emerald-700 tabular-nums">
            {allowedCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Tidak Bisa Tukar Shift</div>
          <div className="mt-1 text-2xl font-extrabold text-rose-700 tabular-nums">
            {blockedCount}
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 border border-slate-200/80 shadow-xs">
          <div className="text-xs font-semibold text-slate-500">Karyawan Terbatasi</div>
          <div className="mt-1 text-2xl font-extrabold text-[#9A6F0B] tabular-nums">
            {affectedEmployees}
          </div>
        </div>
      </div>

      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453] flex items-center gap-2">
              <ArrowLeftRight className="w-5 h-5 text-[#C69214]" />
              <span>Aturan Tukar Shift per Divisi</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tidak semua divisi perlu fitur Tukar Shift. Tentukan divisi mana yang boleh atau tidak
              boleh mengajukan tukar shift di menu Pengajuan.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenDivisiTab}
            className="h-9 px-3.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 self-start cursor-pointer transition-colors"
          >
            <Building2 className="w-3.5 h-3.5 text-[#C69214]" />
            <span>Kelola Divisi &amp; Jam Kerja</span>
          </button>
        </div>

        <div className="rounded-2xl bg-blue-50/70 border border-blue-200/80 p-3.5 text-xs text-slate-600 flex items-start gap-2.5 leading-relaxed">
          <Info className="w-4 h-4 text-[#0B2453] shrink-0 mt-0.5" />
          <span>
            Untuk divisi yang disetel <strong>Tidak Bisa Tukar Shift</strong>, menu/tab{' '}
            <strong>Tukar Shift</strong> akan otomatis disembunyikan dari navbar Pengajuan,
            tombol Ajukan Tukar Shift di Jadwal, dan menu cepat Beranda, serta tetap ditolak saat
            validasi kirim.
          </span>
        </div>

        {/* Pencarian & Filter */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold">
            {(
              [
                { id: 'ALL', label: `Semua (${rows.length})` },
                { id: 'ALLOWED', label: `Bisa Tukar Shift (${allowedCount})` },
                { id: 'BLOCKED', label: `Tidak Bisa (${blockedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`h-9 px-3 rounded-xl transition-colors cursor-pointer ${
                  filterMode === tab.id
                    ? tab.id === 'BLOCKED'
                      ? 'bg-rose-600 text-white'
                      : tab.id === 'ALLOWED'
                        ? 'bg-emerald-700 text-white'
                        : 'bg-[#0B2453] text-[#F4CE6A]'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama divisi..."
              aria-label="Cari divisi pada aturan tukar shift"
              className="w-full h-9 pl-8 pr-3 rounded-xl border border-slate-200 bg-white text-xs focus:border-[#0B2453] focus:outline-none"
            />
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
            {rows.length === 0
              ? 'Belum ada divisi terdaftar. Tambahkan divisi di menu Kelola Divisi terlebih dahulu.'
              : 'Tidak ada divisi yang sesuai dengan filter pencarian.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3.5">
            {filteredRows.map(({ division, memberCount, rule, allowed }) => {
              const isBusy = busyDiv === division;
              const singleShiftOnly = rule.allowedShiftCodes.length <= 1;
              return (
                <div
                  key={division}
                  className={`rounded-2xl border p-4 transition-all flex flex-col justify-between gap-3.5 ${
                    allowed
                      ? 'border-slate-200/80 bg-[#F9FBFE]'
                      : 'border-rose-200 bg-rose-50/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                          allowed
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                            : 'bg-rose-100 border-rose-200 text-rose-700'
                        }`}
                      >
                        {allowed ? (
                          <ShieldCheck className="w-5 h-5" />
                        ) : (
                          <ShieldAlert className="w-5 h-5" />
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-extrabold text-[#0B2453] truncate">
                            {division}
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                              allowed
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-rose-100 text-rose-800 border-rose-200'
                            }`}
                          >
                            {allowed ? 'Bisa Tukar Shift' : 'Tidak Bisa Tukar Shift'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                          <span className="inline-flex items-center gap-1">
                            <Users className="w-3 h-3" />
                            {memberCount} karyawan aktif
                          </span>
                          <span>&bull;</span>
                          <span>{rule.allowedShiftCodes.length} shift aktif</span>
                        </div>
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {rule.allowedShiftCodes.map((code) => {
                            const tpl = shiftTemplateFor(code, division);
                            return (
                              <span
                                key={code}
                                className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-600"
                              >
                                {tpl.name} ({tpl.startTime}–{tpl.endTime})
                              </span>
                            );
                          })}
                        </div>
                        {singleShiftOnly && allowed && (
                          <p className="text-[10px] text-[#9A6F0B] font-semibold pt-0.5">
                            Info: Divisi ini hanya punya 1 shift — umumnya tidak memakai tukar shift.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Pilihan 2 tombol jelas: Bisa / Tidak */}
                  <div
                    role="group"
                    aria-label={`Pengaturan tukar shift divisi ${division}`}
                    className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70"
                  >
                    <button
                      type="button"
                      disabled={isBusy || allowed}
                      onClick={() => void handleToggle(division, true)}
                      className={`h-9 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-default ${
                        allowed
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-200'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Bisa Tukar Shift</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || !allowed}
                      onClick={() => void handleToggle(division, false)}
                      className={`h-9 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:cursor-default ${
                        !allowed
                          ? 'bg-rose-600 text-white shadow-xs'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-rose-50 hover:text-rose-800 hover:border-rose-200'
                      }`}
                    >
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>Tidak Bisa</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
