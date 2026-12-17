import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';

interface AiReauthDialogProps {
  open: boolean;
  /** Jumlah akun yang akan dibuat dalam satu aksi. */
  count: number;
  userName: string;
  email: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (password: string) => void;
}

/**
 * Dialog verifikasi ulang sebelum pembuatan akun massal.
 *
 * Kata sandi diketik di sini dan langsung diteruskan ke Supabase Auth; tidak
 * pernah masuk ke pesan chat, histori, atau konteks model AI.
 */
export function AiReauthDialog({
  open,
  count,
  userName,
  email,
  busy,
  error,
  onCancel,
  onSubmit,
}: AiReauthDialogProps) {
  const [password, setPassword] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setPassword('');
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Verifikasi kata sandi pembuatan akun massal"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/55 p-3 sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !password) return;
          onSubmit(password);
        }}
        className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <span className="w-10 h-10 rounded-2xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-[#0B2453]">Konfirmasi kata sandi</h2>
              <p className="text-[11px] text-slate-600 mt-0.5">
                Aksi ini membuat <strong>{count} akun</strong> sekaligus.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Tutup verifikasi"
            className="h-8 w-8 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 grid place-items-center text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-3 rounded-2xl border border-slate-200 bg-[#F9FBFE] px-3 py-2 text-[11px] text-slate-700">
          <p>
            Akun yang memerintah: <strong className="text-[#0B2453]">{userName || 'Pengguna'}</strong>
          </p>
          <p className="text-slate-500">{email}</p>
        </div>

        <label className="mt-3 block text-[11px] font-extrabold text-[#0B2453]" htmlFor="ai-reauth-password">
          Kata sandi akun ini
        </label>
        <div className="relative mt-1">
          <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={inputRef}
            id="ai-reauth-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={busy}
            placeholder="Masukkan kata sandi login Anda"
            className="w-full h-10 rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs font-semibold text-[#0B2453] focus:outline-none focus:ring-2 focus:ring-[#C69214]/40 disabled:bg-slate-50"
          />
        </div>

        {error && (
          <p className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
            {error}
          </p>
        )}

        <p className="mt-2 text-[10px] font-semibold text-slate-500">
          Kata sandi diverifikasi langsung ke Supabase Auth dan tidak dikirim ke model AI, tidak disimpan,
          serta tidak muncul di histori chat.
        </p>

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-extrabold text-[#0B2453] disabled:opacity-40 cursor-pointer"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={busy || !password}
            className="h-9 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5 text-[#F3CA62]" />}
            Verifikasi &amp; Buat {count} Akun
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
