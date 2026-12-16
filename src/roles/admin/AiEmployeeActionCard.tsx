import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Sparkles, Trash2, UserPlus, XCircle } from 'lucide-react';
import type { ChatEmployeeAction } from '../../utils/aiRag';
import { summarizeActionRows } from '../../utils/aiActions';
import type { EmployeeImportRow } from '../../utils/employeeImport';

interface AiEmployeeActionCardProps {
  action: ChatEmployeeAction;
  /** Draft yang sudah divalidasi ulang (status bisa berubah bila email sudah dipakai). */
  rows: EmployeeImportRow[];
  /** Divisi terdaftar, untuk pilihan di formulir pengumpulan data. */
  divisions: string[];
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** Formulir "buatkan user": lanjutkan ke kartu konfirmasi dengan data yang diisi. */
  onStartConfirmation: (draft: Record<string, unknown>) => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Kartu aksi asisten AI untuk pembuatan akun karyawan.
 *
 * - `collecting`: formulir singkat — menanyakan data wajib (nama, email, divisi,
 *   jabatan) sekaligus menegaskan apakah orangnya HRD/Admin atau karyawan divisi lain.
 * - `pending`: daftar calon karyawan + tombol "Buat N Akun".
 * - `done` / `cancelled`: hasil akhir.
 *
 * Model AI tidak pernah menulis ke database sendiri — HRD yang menekan tombol, dan
 * setiap baris memakai validator yang sama dengan Impor Excel (email unik, divisi
 * terdaftar, jabatan wajib).
 */
export function AiEmployeeActionCard({
  action,
  rows,
  divisions,
  busy,
  onConfirm,
  onCancel,
  onStartConfirmation,
}: AiEmployeeActionCardProps) {
  // Formulir boleh terisi lebih dulu bila HRD sudah menyebut sebagian data di chat.
  const [draft, setDraft] = useState(() => {
    const seed = (action.drafts[0] ?? {}) as Record<string, unknown>;
    const asText = (value: unknown) => (value === undefined || value === null ? '' : String(value));
    const roleText = asText(seed.role).toLowerCase();
    const role = roleText.startsWith('super') || roleText === 'spv'
      ? 'Supervisor'
      : roleText.startsWith('hrd') || roleText.startsWith('admin')
        ? 'HRD'
        : 'Karyawan';
    return {
      name: asText(seed.name),
      email: asText(seed.email),
      division: asText(seed.division),
      position: asText(seed.position),
      role,
    };
  });
  const [formError, setFormError] = useState<string | null>(null);

  const summary = summarizeActionRows(rows);
  const isCollecting = action.state === 'collecting';
  const isPending = action.state === 'pending';
  const results = action.results ?? [];

  const submitForm = (event: React.FormEvent) => {
    event.preventDefault();
    const name = draft.name.trim();
    const email = draft.email.trim().toLowerCase();
    const division = draft.division.trim();
    const position = draft.position.trim();
    if (name.length < 2) {
      setFormError('Nama lengkap wajib diisi (minimal 2 huruf).');
      return;
    }
    if (!EMAIL_PATTERN.test(email)) {
      setFormError('Email belum valid, contoh: nama@sbm.local.');
      return;
    }
    if (!division) {
      setFormError('Divisi wajib dipilih — tentukan dulu dia HRD atau divisi lain.');
      return;
    }
    if (position.length < 2) {
      setFormError('Jabatan wajib diisi, mis. Staf Operasional.');
      return;
    }
    if (draft.role === 'HRD' && division !== 'HRD') {
      setFormError('Peran HRD hanya boleh untuk divisi HRD.');
      return;
    }
    setFormError(null);
    onStartConfirmation({ name, email, division, position, role: draft.role });
  };

  return (
    <div className="mt-2 rounded-2xl border border-[#C69214]/50 bg-[#FFFBEB] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#0B2453]">
          <Sparkles className="w-3.5 h-3.5 text-[#C69214]" />
          {isCollecting ? 'Buat akun karyawan — data wajib' : 'Usulan pembuatan akun karyawan'}
        </p>
        <span
          className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${
            action.state === 'done'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : action.state === 'cancelled'
                ? 'border-slate-200 bg-slate-100 text-slate-500'
                : isCollecting
                  ? 'border-sky-200 bg-sky-50 text-sky-700'
                  : 'border-amber-300 bg-amber-100 text-amber-900'
          }`}
        >
          {action.state === 'done'
            ? 'Selesai'
            : action.state === 'cancelled'
              ? 'Dibatalkan'
              : isCollecting
                ? 'Menunggu data'
                : 'Menunggu konfirmasi'}
        </span>
      </div>

      {isCollecting && (
        <form className="mt-2 space-y-2" onSubmit={submitForm}>
          <p className="text-[11px] leading-relaxed text-slate-700">
            Supaya hak aksesnya tidak salah: <strong>dia HRD/Admin atau karyawan?</strong> Kalau HRD,
            divisinya <strong>HRD</strong>; kalau bukan, pilih divisi tempat ia bekerja. Empat data wajib:
            <strong> nama lengkap, email, divisi, dan jabatan</strong>.
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="text-[11px] font-bold text-[#0B2453]">
              Nama lengkap <span className="text-rose-600">*</span>
              <input
                type="text"
                value={draft.name}
                onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
                placeholder="mis. Budi Santoso"
                className="mt-1 w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
              />
            </label>
            <label className="text-[11px] font-bold text-[#0B2453]">
              Email <span className="text-rose-600">*</span>
              <input
                type="email"
                value={draft.email}
                onChange={(event) => setDraft((prev) => ({ ...prev, email: event.target.value }))}
                placeholder="nama@sbm.local"
                className="mt-1 w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
              />
            </label>
            <label className="text-[11px] font-bold text-[#0B2453]">
              Divisi <span className="text-rose-600">*</span>
              <select
                value={draft.division}
                onChange={(event) => {
                  const division = event.target.value;
                  setDraft((prev) => ({
                    ...prev,
                    division,
                    role: division !== 'HRD' && prev.role === 'HRD' ? 'Karyawan' : prev.role,
                  }));
                }}
                className="mt-1 w-full h-9 rounded-xl border border-slate-300 bg-white px-2 text-[11px] font-semibold text-[#0B2453]"
              >
                <option value="">Pilih divisi…</option>
                {divisions.map((division) => (
                  <option key={division} value={division}>
                    {division === 'HRD' ? 'HRD (Admin/HRD)' : division}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[11px] font-bold text-[#0B2453]">
              Jabatan <span className="text-rose-600">*</span>
              <input
                type="text"
                value={draft.position}
                onChange={(event) => setDraft((prev) => ({ ...prev, position: event.target.value }))}
                placeholder="mis. Staf Operasional"
                className="mt-1 w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-[11px] font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40"
              />
            </label>
            <label className="text-[11px] font-bold text-[#0B2453] sm:col-span-2">
              Peran (hak akses)
              <select
                value={draft.role}
                onChange={(event) => setDraft((prev) => ({ ...prev, role: event.target.value }))}
                className="mt-1 w-full h-9 rounded-xl border border-slate-300 bg-white px-2 text-[11px] font-semibold text-[#0B2453]"
              >
                <option value="Karyawan">Karyawan</option>
                <option value="Supervisor">Supervisor (atasan langsung)</option>
                <option value="HRD">HRD / Admin</option>
              </select>
            </label>
          </div>

          {formError && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700">
              {formError}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="h-9 px-3 rounded-xl bg-[#C69214] hover:bg-[#b18212] text-[#0B2453] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Lanjut: siapkan konfirmasi
            </button>
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-600 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Batal
            </button>
            <span className="text-[10px] text-slate-500">Kata sandi awal dibuat otomatis setelah akun dibuat.</span>
          </div>
        </form>
      )}

      {!isCollecting && action.state !== 'done' && (
        <div className="mt-2 max-h-52 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white">
        <table className="w-full text-left text-[11px]">
          <thead className="sticky top-0 bg-slate-100 text-[10px] uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-2 py-1.5">Nama</th>
              <th className="px-2 py-1.5">Email</th>
              <th className="px-2 py-1.5">Divisi</th>
              <th className="px-2 py-1.5">Jabatan</th>
              <th className="px-2 py-1.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const ok = row.errors.length === 0;
              return (
                <tr key={row.rowNumber} className={ok ? 'bg-white' : 'bg-rose-50/70'}>
                  <td className="px-2 py-1.5 font-semibold text-[#0B2453]">{row.input.name || '-'}</td>
                  <td className="px-2 py-1.5 text-slate-600">{row.input.email || '-'}</td>
                  <td className="px-2 py-1.5 text-slate-600">{row.input.division || '-'}</td>
                  <td className="px-2 py-1.5 text-slate-600">{row.input.position || '-'}</td>
                  <td className="px-2 py-1.5">
                    {ok ? (
                      <span className="font-extrabold text-emerald-700">siap</span>
                    ) : (
                      <span className="font-semibold text-rose-700">{row.errors.join(' ')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}

      {isPending && (
        <>
          <p className="mt-2 text-[11px] text-slate-600">
            {summary.ready} siap dibuat{summary.invalid > 0 ? `, ${summary.invalid} perlu dilengkapi` : ''}.
            Kata sandi awal dibuat otomatis (12 karakter) dan ditampilkan setelah akun dibuat.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy || summary.ready === 0}
              className="h-9 px-3 rounded-xl bg-[#C69214] hover:bg-[#b18212] disabled:opacity-50 text-[#0B2453] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />}
              {busy ? 'Membuat akun…' : `Buat ${summary.ready} Akun`}
            </button>
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-50 text-[11px] font-bold text-slate-600 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Batal
            </button>
            {summary.invalid > 0 && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                <AlertTriangle className="w-3 h-3" />
                Lengkapi baris merah lewat chat, atau pakai Impor Excel
              </span>
            )}
          </div>
        </>
      )}

      {action.state === 'done' && results.length > 0 && (
        <div className="mt-2 space-y-1">
          {results.map((result, index) => (
            <p key={`${result.name}-${index}`} className="flex items-start gap-1.5 text-[11px] text-slate-700">
              {result.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>
                <strong className="text-[#0B2453]">{result.name || '(tanpa nama)'}</strong> — {result.message}
              </span>
            </p>
          ))}
        </div>
      )}

      {action.state === 'cancelled' && (
        <p className="mt-2 text-[11px] text-slate-500">Usulan ini dibatalkan; tidak ada akun yang dibuat.</p>
      )}
    </div>
  );
}
