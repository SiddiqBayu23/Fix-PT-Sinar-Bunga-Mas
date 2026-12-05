import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import { consumeOAuthCallbackErrorFromUrl, verifyRecoveryTokenHash } from '../supabase';
import { SbumFullLogo } from './SbumLogo';
import { StarryBackdrop } from './StarryBackdrop';

/**
 * Halaman khusus atur ulang / buat kata sandi baru (`/reset-password` atau event PASSWORD_RECOVERY).
 * Mendukung tautan email Supabase (?code=... / #type=recovery) maupun tautan token_hash dari Admin HRD.
 */
export function ResetPasswordView() {
  const {
    firebaseUser,
    theme,
    toggleTheme,
    changePassword,
    sendResetPassword,
    completePasswordRecovery,
  } = useHris();

  const [verifyingToken, setVerifyingToken] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedSuccess, setSavedSuccess] = useState(false);

  // Mode kirim ulang email bila user membuka /reset-password tanpa sesi recovery aktif
  const [requestEmail, setRequestEmail] = useState('');
  const [requestSentInfo, setRequestSentInfo] = useState<string | null>(null);
  const [requestSending, setRequestSending] = useState(false);

  useEffect(() => {
    const urlErr = consumeOAuthCallbackErrorFromUrl();
    if (urlErr) {
      setTokenError(urlErr);
    }

    const params = new URLSearchParams(window.location.search);
    const tokenHash = params.get('token_hash')?.trim() ?? '';
    const type = params.get('type')?.trim().toLowerCase() ?? '';
    if (!tokenHash || (type && type !== 'recovery')) return;

    let cancelled = false;
    setVerifyingToken(true);
    setTokenError(null);
    void verifyRecoveryTokenHash(tokenHash)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          setTokenError(res.error);
        }
        try {
          window.history.replaceState({}, document.title, '/reset-password');
        } catch {
          // ignore
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setTokenError(err instanceof Error ? err.message : 'Gagal memverifikasi tautan reset.');
        }
      })
      .finally(() => {
        if (!cancelled) setVerifyingToken(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveNewPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (newPassword.length < 8) {
      setFormError('Kata sandi baru minimal 8 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setSubmitting(true);
    const res = await changePassword(newPassword);
    setSubmitting(false);
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setNewPassword('');
    setConfirmPassword('');
    setSavedSuccess(true);
  };

  const handleRequestResetEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setRequestSentInfo(null);
    if (!requestEmail.trim()) {
      setFormError('Masukkan email akun Anda.');
      return;
    }
    setRequestSending(true);
    const res = await sendResetPassword(requestEmail.trim());
    setRequestSending(false);
    if (!res.ok) {
      setFormError(res.error);
      return;
    }
    setRequestSentInfo(
      `Tautan reset kata sandi telah dikirim ke ${requestEmail.trim()}. Periksa kotak masuk atau folder spam email Anda.`
    );
  };

  const handleBackToApp = () => {
    completePasswordRecovery();
  };

  return (
    <div className="relative min-h-screen w-full bg-[#F4F7FB] flex items-center justify-center p-3 sm:p-6 lg:p-8">
      <StarryBackdrop />
      <button
        type="button"
        onClick={toggleTheme}
        aria-label="Ganti Light Mode atau Night Mode"
        className="fixed top-3 right-3 sm:top-5 sm:right-5 z-20 inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-white border border-slate-200 shadow-sm text-xs font-extrabold text-[#0B2453] hover:bg-slate-50 cursor-pointer"
      >
        {theme === 'dark' ? (
          <>
            <Sun className="w-4 h-4 text-[#F3CA62]" />
            <span>Light Mode</span>
          </>
        ) : (
          <>
            <Moon className="w-4 h-4 text-[#0B2453]" />
            <span>Night Mode</span>
          </>
        )}
      </button>

      <main className="relative z-10 w-full max-w-[480px] rounded-3xl bg-white shadow-xl border border-slate-200 overflow-hidden p-5 sm:p-8 space-y-5">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="rounded-2xl bg-[#0B2453] px-3.5 py-2.5">
            <SbumFullLogo className="items-start" onDark />
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#0B2453] bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5 text-[#C69214]" />
            <span>Reset Sandi</span>
          </span>
        </div>

        {verifyingToken ? (
          <div className="py-8 flex flex-col items-center text-center gap-3">
            <Loader2 className="w-7 h-7 animate-spin text-[#C69214]" />
            <p className="text-sm font-bold text-[#0B2453]">
              Memverifikasi tautan reset kata sandi...
            </p>
          </div>
        ) : savedSuccess ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-extrabold">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>Kata Sandi Berhasil Disimpan</span>
              </div>
              <p className="text-xs leading-relaxed">
                Kata sandi akun <strong>{firebaseUser?.email ?? ''}</strong> sudah diperbarui. Anda
                sekarang dapat masuk menggunakan email &amp; kata sandi baru tersebut.
              </p>
            </div>
            <button
              type="button"
              onClick={handleBackToApp}
              className="w-full h-11 rounded-xl bg-[#0B2453] text-white text-sm font-bold hover:bg-[#143470] cursor-pointer"
            >
              Lanjutkan ke Aplikasi
            </button>
          </div>
        ) : firebaseUser ? (
          <div className="space-y-4">
            <div>
              <h1 className="text-lg font-extrabold text-[#0B2453]">Buat Kata Sandi Baru</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Akun terverifikasi: <strong className="text-[#0B2453]">{firebaseUser.email}</strong>
              </p>
            </div>

            {formError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                {formError}
              </div>
            )}

            <form onSubmit={(e) => void handleSaveNewPassword(e)} className="space-y-3.5">
              <div>
                <label htmlFor="reset-new-password" className="block text-xs font-bold text-[#0B2453] mb-1">
                  Kata Sandi Baru (min. 8 karakter)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimal 8 karakter"
                    className="w-full h-11 rounded-xl border border-slate-200 pl-10 pr-11 text-sm focus:border-[#0B2453] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor="reset-confirm-password" className="block text-xs font-bold text-[#0B2453] mb-1">
                  Ulangi Kata Sandi Baru
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="reset-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ketik ulang kata sandi baru"
                    className="w-full h-11 rounded-xl border border-slate-200 pl-10 pr-3.5 text-sm focus:border-[#0B2453] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-11 rounded-xl bg-[#0B2453] text-white text-sm font-bold hover:bg-[#143470] disabled:opacity-60 cursor-pointer"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
              </button>
            </form>

            <button
              type="button"
              onClick={handleBackToApp}
              className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0B2453] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Batal &amp; kembali</span>
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h1 className="text-lg font-extrabold text-[#0B2453]">Reset Kata Sandi via Email</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Masukkan email akun Anda untuk menerima tautan pengaturan kata sandi baru.
              </p>
            </div>

            {tokenError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                {tokenError}
              </div>
            )}
            {formError && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-700">
                {formError}
              </div>
            )}
            {requestSentInfo && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{requestSentInfo}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleRequestResetEmail(e)} className="space-y-3.5">
              <div>
                <label htmlFor="reset-email-input" className="block text-xs font-bold text-[#0B2453] mb-1">
                  Email Akun
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="reset-email-input"
                    type="email"
                    required
                    autoComplete="email"
                    value={requestEmail}
                    onChange={(e) => setRequestEmail(e.target.value)}
                    placeholder="nama@sinarbungamas.co.id"
                    className="w-full h-11 rounded-xl border border-slate-200 pl-10 pr-3.5 text-sm focus:border-[#0B2453] focus:outline-none"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={requestSending}
                className="w-full h-11 rounded-xl bg-[#0B2453] text-white text-sm font-bold hover:bg-[#143470] disabled:opacity-60 cursor-pointer"
              >
                {requestSending ? 'Mengirim...' : 'Kirim Tautan Reset ke Email'}
              </button>
            </form>

            <button
              type="button"
              onClick={handleBackToApp}
              className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#0B2453] hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali ke Halaman Masuk</span>
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
