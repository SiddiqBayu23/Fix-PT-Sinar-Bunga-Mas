import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CalendarDays,
  CheckCircle2,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type { ChatSchedulePlanAction } from '../../utils/aiRag';
import type { SchedulePlan } from '../../utils/schedulePlanner';

interface AiScheduleCardProps {
  action: ChatSchedulePlanAction;
  /** Usulan yang dihitung ulang / dimuat dari hasil susunan AI. */
  plan: SchedulePlan;
  busy: boolean;
  /** Nama shift untuk ditampilkan (kode → nama). */
  shiftLabel: (code: string) => string;
  /** Peta uid → nama karyawan untuk menampilkan detail nama pada pratinjau. */
  employeeNames?: Record<string, string>;
  onConfirm: () => void;
  onCancel: () => void;
  onRegenerate?: () => void;
}

const PREVIEW_DAYS = 7;

/**
 * Kartu usulan jadwal dari chat AI.
 *
 * Menampilkan:
 * - Badge sumber penyusunan (Disusun AI / AI + Dilengkapi / Fallback Lokal) & alasan AI
 * - Pratinjau jadwal per tanggal × shift (jumlah atau daftar nama karyawan)
 * - Analisis keseimbangan shift per karyawan (anti-monoton & anti-Malam→Pagi)
 * - Daftar bentrok / cuti yang dilewati + tombol Simpan / Susun Ulang AI / Batal
 */
export function AiScheduleCard({
  action,
  plan,
  busy,
  shiftLabel,
  employeeNames = {},
  onConfirm,
  onCancel,
  onRegenerate,
}: AiScheduleCardProps) {
  const [showNames, setShowNames] = useState(true);
  const [showAllDays, setShowAllDays] = useState(false);

  const previewDates = showAllDays ? plan.dates : plan.dates.slice(0, PREVIEW_DAYS);
  const cellUids = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const entry of plan.entries) {
      map.set(`${entry.date}|${entry.shiftCode}`, entry.primaryUids);
    }
    return map;
  }, [plan.entries]);

  const perShiftTotals = plan.shifts.map((shift) => ({
    shift,
    total: plan.entries
      .filter((entry) => entry.shiftCode === shift)
      .reduce((sum, entry) => sum + entry.primaryUids.length, 0),
  }));

  const source = action.source ?? plan.source ?? 'local_fallback';
  const modelName = action.model ?? plan.model;
  const reasoning = action.reasoning ?? plan.reasoning;

  const done = action.state === 'done';
  const cancelled = action.state === 'cancelled';
  const canSave = plan.entries.length > 0 && !busy && !done && !cancelled;

  const shortName = (uid: string) => {
    const full = employeeNames[uid];
    if (!full) return uid.slice(0, 6);
    const parts = full.trim().split(/\s+/);
    return parts.length > 1 ? `${parts[0]} ${parts[1][0]}.` : parts[0];
  };

  return (
    <div className="mt-2 rounded-2xl border border-[#0B2453]/15 bg-[#F7FAFF] p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <div className="mt-0.5 rounded-lg bg-[#0B2453] p-1.5 text-white shrink-0">
            <CalendarDays className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-[12px] font-extrabold text-[#0B2453]">
                Usulan jadwal shift — {plan.division}
              </p>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-extrabold ${
                  source === 'ai'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : source === 'ai_repaired'
                      ? 'border-sky-200 bg-sky-50 text-sky-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <Bot className="h-2.5 w-2.5" />
                {source === 'ai'
                  ? `Disusun AI${modelName ? ` · ${modelName.split('/').pop()}` : ''}`
                  : source === 'ai_repaired'
                    ? `Disusun AI + Dilengkapi Sistem`
                    : 'Rotasi Lokal (AI tidak terjangkau)'}
              </span>
            </div>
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
      </div>

      {reasoning && (
        <div className="mt-2 rounded-xl border border-[#0B2453]/10 bg-white px-2.5 py-2 text-[10px] leading-relaxed text-slate-700">
          <span className="font-extrabold text-[#0B2453]">Strategi AI: </span>
          {reasoning}
        </div>
      )}

      {plan.entries.length > 0 && (
        <>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">
              Pratinjau Jadwal
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowNames((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-[#0B2453] hover:bg-slate-50 cursor-pointer"
              >
                <Eye className="h-3 w-3" />
                {showNames ? 'Tampilkan jumlah' : 'Tampilkan nama'}
              </button>
              {plan.dates.length > PREVIEW_DAYS && (
                <button
                  type="button"
                  onClick={() => setShowAllDays((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-[#0B2453] hover:bg-slate-50 cursor-pointer"
                >
                  {showAllDays ? 'Ringkas 7 hari' : `Lihat semua (${plan.dates.length} hari)`}
                </button>
              )}
            </div>
          </div>

          <div className="mt-1.5 max-h-64 overflow-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-[10px]">
              <thead className="sticky top-0 bg-slate-50">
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
                    <td className="whitespace-nowrap border-b border-slate-100 px-2 py-1 font-bold text-[#0B2453] align-top">
                      {date}
                    </td>
                    {plan.shifts.map((shift) => {
                      const uids = cellUids.get(`${date}|${shift}`) ?? [];
                      return (
                        <td
                          key={shift}
                          className={`border-b border-slate-100 px-2 py-1 align-top ${
                            uids.length > 0 ? 'text-slate-700' : 'text-slate-300'
                          }`}
                        >
                          {uids.length === 0
                            ? '—'
                            : showNames
                              ? uids.map(shortName).join(', ')
                              : `${uids.length} orang`}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] font-semibold text-slate-500">
            {perShiftTotals.map(({ shift, total }) => (
              <span key={shift}>
                {shiftLabel(shift)}: {total} penugasan
              </span>
            ))}
          </p>
        </>
      )}

      {/* Analisis Keseimbangan Shift per Karyawan */}
      {plan.fairness && plan.fairness.perEmployee.length > 0 && (
        <div className="mt-2.5 rounded-xl border border-slate-200 bg-white p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-[#0B2453]">
              {plan.fairness.balanced ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              )}
              Keseimbangan Shift per Karyawan
            </span>
            <span
              className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full border ${
                plan.fairness.balanced
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {plan.fairness.balanced
                ? 'Merata · 0 Malam→Pagi'
                : plan.fairness.warnings[0] ?? 'Periksa keseimbangan'}
            </span>
          </div>
          <div className="mt-1.5 max-h-40 overflow-auto">
            <table className="w-full border-collapse text-left text-[10px]">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="border-b border-slate-200 px-1.5 py-1 font-extrabold">Nama</th>
                  <th className="border-b border-slate-200 px-1.5 py-1 font-extrabold">Hari</th>
                  {plan.shifts.map((shift) => (
                    <th key={shift} className="border-b border-slate-200 px-1.5 py-1 font-extrabold">
                      {shift}
                    </th>
                  ))}
                  <th className="border-b border-slate-200 px-1.5 py-1 font-extrabold">Evaluasi</th>
                </tr>
              </thead>
              <tbody>
                {plan.fairness.perEmployee.map((row) => (
                  <tr key={row.uid} className="border-b border-slate-100 last:border-0">
                    <td className="px-1.5 py-1 font-semibold text-[#0B2453] whitespace-nowrap">
                      {row.name}
                    </td>
                    <td className="px-1.5 py-1 text-slate-600">{row.totalDays}</td>
                    {plan.shifts.map((shift) => (
                      <td key={shift} className="px-1.5 py-1 text-slate-700 font-semibold">
                        {row.byShift[shift] ?? 0}
                      </td>
                    ))}
                    <td className="px-1.5 py-1">
                      {row.warnings.length === 0 ? (
                        <span className="font-bold text-emerald-700">Seimbang</span>
                      ) : (
                        <span className="font-semibold text-amber-700">{row.warnings.join(', ')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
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
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2453] px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#0B2453]/90 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarDays className="h-3.5 w-3.5" />}
            Simpan Jadwal ({plan.entries.length} entri)
          </button>
          {onRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#C69214]/60 bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] font-bold text-[#0B2453] transition hover:bg-[#FFF4D6] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#C69214]" /> Susun Ulang AI
            </button>
          )}
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#0B2453] transition hover:border-[#0B2453]/40 hover:bg-[#0B2453]/5 disabled:opacity-40 cursor-pointer"
          >
            <XCircle className="h-3.5 w-3.5" /> Batal
          </button>
        </div>
      )}

      <p className="mt-1.5 text-[10px] font-semibold text-slate-500">
        Jadwal memperhatikan riwayat shift 14 hari terakhir, cuti yang disetujui, serta menjaga agar tidak ada
        transisi Malam→Pagi berturut-turut. Bentrok dengan jadwal lama dilewati otomatis.
      </p>
    </div>
  );
}
