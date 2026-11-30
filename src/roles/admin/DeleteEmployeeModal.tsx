import React from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import { ROLE_LABELS, type Employee } from '../../types/hris';

interface DeleteEmployeeModalProps {
  employee: Employee | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * Dialog konfirmasi sebelum Admin HRD menghapus permanen satu akun karyawan beserta
 * seluruh data kepegawaian, dokumen, kontrak, jadwal, absensi, dan pengajuannya.
 */
export function DeleteEmployeeModal({
  employee,
  busy,
  error,
  onCancel,
  onConfirm,
}: DeleteEmployeeModalProps) {
  if (!employee) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-employee-title"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200">
        <div className="bg-rose-700 p-4 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h3 id="delete-employee-title" className="text-sm font-extrabold truncate">
              Hapus User Permanen
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Tutup konfirmasi hapus user"
            className="p-1 rounded-lg text-white/80 hover:text-white hover:bg-white/15 disabled:opacity-50 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-xs sm:text-sm text-slate-700">
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div className="font-extrabold text-[#0B2453]">{employee.name}</div>
            <div className="text-[11px] text-slate-600">
              {employee.nik} &bull; {ROLE_LABELS[employee.role]} &bull; {employee.division}
            </div>
            <div className="text-[11px] font-mono text-slate-500 break-all">{employee.email}</div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            Tindakan ini akan menghapus akun login serta data kepegawaian, dokumen KTP/KK,
            kontrak, jadwal kerja, riwayat absensi, dan pengajuan milik user ini secara{' '}
            <strong className="text-rose-700">permanen</strong>.
          </p>

          {employee.role === 'supervisor' && (
            <p className="text-[11px] leading-relaxed rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 font-semibold">
              Bawahan yang sebelumnya dirutekan ke supervisor ini akan dialihkan langsung ke HRD.
            </p>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="h-10 px-4 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="h-10 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>{busy ? 'Menghapus...' : 'Ya, Hapus Permanen'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
