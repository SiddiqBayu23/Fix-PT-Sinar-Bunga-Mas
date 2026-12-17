import React from 'react';
import { CalendarDays, CheckCircle2, Loader2, Users, XCircle } from 'lucide-react';
import type { ChatSchedulePlanAction } from '../../utils/aiRag';
import type { SchedulePlan } from '../../utils/schedulePlanner';

interface AiScheduleCardProps {
  action: ChatSchedulePlanAction;
  /** Usulan yang dihitung ulang dari data terkini (karyawan, shift, cuti). */
  plan: SchedulePlan;
  busy: boolean;
  /** Nama shift untuk ditampilkan (kode → nama). */
  shiftLabel: (code: string) => string;
  onConfirm: () => void;
  onCancel: () => void;
}

const PREVIEW_DAYS = 7;

/**
 * Kartu usulan jadwal dari chat AI.
 *
 * Baris jadwal **tidak** ditulis model: `schedulePlanner` menyusun rotasi dari
 * karyawan aktif divisi, shift yang diizinkan, dan cuti yang disetujui. Kartu ini
 * hanya menampilkan pratinjau + tombol simpan, sehingga HRD tetap pemegang
 * keputusan terakhir.
 */
export function AiScheduleCard({
  action,
  plan,
  busy,
  shiftLabel,
  onConfirm,
  onCancel,
}: AiScheduleCardProps) {
  const previewDates = plan.dates.slice(0, PREVIEW_DAYS);
  const cells = new Map<string, number>();
  for (const entry of plan.entries) {
    cells.set(`${entry.date}|${entry.shiftCode}`, entry.primaryUids.length);
  }
  const perShiftTotals = plan.shifts.map((shift) => ({
    shift,
    total: plan.entries
      .filter((entry) => entry.shiftCode === shift)
      .reduce((sum, entry) => sum + entry.primaryUids.length, 0),
  }));

  const done = action.state === 'done';
  const cancelled = action.state === 'cancelled';
  const canSave = plan.entries.length > 0 && !busy && !done && !cancelled;

  return (
    <div className="mt-2 rounded-2xl border border-[#0B2453]/15 bg-[#F7FAFF] p-3">
      <div className="flex items-start gap-2">
        <div className="mt-0.5 rounded-lg bg-[#0B2453] p-1.5 text-white">
          <CalendarDays className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-extrabold text-[#0B2453]">
            Usulan jadwal shift — {plan.division}
          </p>
          <p className="text-[11px] font-semibold text-slate-600">
            {plan.startDate} s/d {plan.endDate} · {plan.dates.length} hari · {plan.shifts.length} shift
          </p>
          {plan.assignments > 0 ? (
            <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-slate-500">
              <Users className="h-3 w-3" /> {plan.assignments} penugasan · {plan.entries.length} entri jadwal
              {plan.skipped.length > 0 ? ` · ${plan.skipped.length} dilewati (cuti)` : ''}
              {plan.conflicts.length > 0 ? ` · ${plan.conflicts.length} bentrok dilewati` : ''}
            </p>
          ) : (
            <p className="mt-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-800">
              Belum ada karyawan aktif atau shift yang cocok untuk divisi ini.
            </p>
          )}
        </div>
      </div>

      {plan.entries.length > 0 && (
        <>
          <div className="mt-2 overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-[10px]">
              <thead className="bg-slate-50">
                <tr>
                  <th className="whitespace-nowrap border-b border-slate-200 px-2 py-1.5 font-extrabold text-slate-700">
                    Tanggal
                  </th>
                  {plan.shifts.map((shift) => (
                    <th
                      key={shift}
                      className="whitespace-nowrap border-b border-slate-200 px-2 py-1.5 font-extrabold text-slate-700"
                    >
                      {shiftLabel(shift)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {previewDates.map((date) => (
                  <tr key={date}>
                    <td className="whitespace-nowrap border-b border-slate-100 px-2 py-1 font-bold text-[#0B2453]">
                      {date}
                    </td>
                    {plan.shifts.map((shift) => {
                      const count = cells.get(`${date}|${shift}`) ?? 0;
                      return (
                        <td
                          key={shift}
                          className={`whitespace-nowrap border-b border-slate-100 px-2 py-1 ${
                            count > 0 ? 'text-slate-700' : 'text-slate-300'
                          }`}
                        >
                          {count > 0 ? `${count} orang` : '—'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.dates.length > previewDates.length && (
            <p className="mt-1 text-[10px] font-semibold text-slate-500">
              Pratinjau 7 hari pertama dari {plan.dates.length} hari yang direncanakan.
            </p>
          )}
          <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] font-semibold text-slate-500">
            {perShiftTotals.map(({ shift, total }) => (
              <span key={shift}>
                {shiftLabel(shift)}: {total} penugasan
              </span>
            ))}
          </p>
        </>
      )}

      {plan.conflicts.length > 0 && (
        <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-2.5 py-1.5">
          <p className="text-[10px] font-extrabold text-amber-900">
            {plan.conflicts.length} penugasan dilewati karena sudah ada jadwal lain pada tanggal yang sama
          </p>
          <ul className="mt-0.5 space-y-0.5 text-[10px] font-semibold text-amber-800">
            {plan.conflicts.slice(0, 5).map((conflict) => (
              <li key={`${conflict.uid}-${conflict.date}`}>
                {conflict.name} · {conflict.date}: sudah {shiftLabel(conflict.existingShift)}, usulan{' '}
                {shiftLabel(conflict.plannedShift)}
              </li>
            ))}
            {plan.conflicts.length > 5 && <li>…dan {plan.conflicts.length - 5} lainnya.</li>}
          </ul>
          <p className="mt-1 text-[10px] font-semibold text-amber-800">
            Hapus/ubah jadwal lama di menu Jadwal &amp; Shift bila ingin menggantinya. Tidak ada jadwal lama
            yang ditimpa.
          </p>
        </div>
      )}

      {action.state === 'done' && (
        <p className="mt-2 inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-extrabold text-emerald-700">
          <CheckCircle2 className="h-3 w-3" />
          Tersimpan: {action.created ?? plan.entries.length} entri jadwal
          {action.skippedConflicts ? ` · ${action.skippedConflicts} bentrok dilewati` : ''}
        </p>
      )}

      {cancelled && (
        <p className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-extrabold text-slate-600">
          <XCircle className="h-3 w-3" /> Usulan dibatalkan
        </p>
      )}

      {!done && !cancelled && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onConfirm}
            disabled={!canSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2453] px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#0B2453]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarDays className="h-3.5 w-3.5" />}
            Simpan Jadwal ({plan.entries.length} entri)
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#0B2453] transition hover:border-[#0B2453]/40 hover:bg-[#0B2453]/5 disabled:opacity-40"
          >
            <XCircle className="h-3.5 w-3.5" /> Batal
          </button>
        </div>
      )}

      <p className="mt-1.5 text-[10px] font-semibold text-slate-500">
        Rotasi disusun aplikasi dari karyawan aktif divisi, shift yang diizinkan, dan cuti yang sudah
        disetujui. Penugasan yang bentrok dengan jadwal lama dilewati agar tidak ada jadwal dobel.
      </p>
    </div>
  );
}
