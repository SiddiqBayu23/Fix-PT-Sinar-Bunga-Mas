import React from 'react';
import { Building2, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import type { ChatCreateDivisionAction, ChatDivisionShiftAction } from '../../utils/aiRag';

interface AiAdminActionCardProps {
  action: ChatCreateDivisionAction | ChatDivisionShiftAction;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Kartu konfirmasi untuk aksi HRD yang mengubah konfigurasi: menambah divisi
 * atau menambah shift/jam kerja divisi. Model hanya mengusulkan; perubahan baru
 * terjadi setelah HRD menekan tombol di kartu ini.
 */
export function AiAdminActionCard({ action, busy, onConfirm, onCancel }: AiAdminActionCardProps) {
  const done = action.state === 'done';
  const cancelled = action.state === 'cancelled';
  const isDivision = action.kind === 'create_division';

  return (
    <div className="mt-2 rounded-2xl border border-[#0B2453]/15 bg-[#F7FAFF] p-3">
      <div className="flex items-start gap-2">
        <div className="mt-0.5 rounded-lg bg-[#0B2453] p-1.5 text-white">
          {isDivision ? <Building2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-extrabold text-[#0B2453]">
            {isDivision ? 'Tambah divisi baru' : `Tambah jam kerja — ${action.division}`}
          </p>
          {isDivision ? (
            <p className="text-[11px] font-semibold text-slate-600">
              Nama divisi: <span className="font-extrabold text-[#0B2453]">{action.name}</span>
            </p>
          ) : (
            <p className="text-[11px] font-semibold text-slate-600">
              {action.name} · {action.startTime}–{action.endTime} WIB · toleransi{' '}
              {action.toleranceMinutes} menit
            </p>
          )}
          <p className="mt-1 text-[10px] font-semibold text-slate-500">
            {isDivision
              ? 'Divisi baru langsung mendapat aturan shift bawaan dan bisa dipakai saat menambah karyawan.'
              : 'Shift baru ditambahkan ke katalog dan diizinkan untuk divisi ini, sehingga bisa dipakai di jadwal.'}
          </p>
        </div>
      </div>

      {action.error && (
        <p className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-700">
          {action.error}
        </p>
      )}

      {done && (
        <p className="mt-2 inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[10px] font-extrabold text-emerald-700">
          <CheckCircle2 className="h-3 w-3" />
          {isDivision ? 'Divisi tersimpan' : 'Shift tersimpan'}
        </p>
      )}

      {cancelled && (
        <p className="mt-2 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-extrabold text-slate-600">
          <XCircle className="h-3 w-3" /> Dibatalkan
        </p>
      )}

      {!done && !cancelled && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0B2453] px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#0B2453]/90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : isDivision ? (
              <Building2 className="h-3.5 w-3.5" />
            ) : (
              <Clock className="h-3.5 w-3.5" />
            )}
            {isDivision ? 'Tambah Divisi' : 'Simpan Shift'}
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
    </div>
  );
}
