import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  LogOut,
  Mail,
  Moon,
  RefreshCw,
  Search,
  ShieldCheck,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import {
  DEMO_ACCOUNTS,
  DEMO_PASSWORD,
  DEMO_ROLE_LABELS,
  DEMO_ROLE_ORDER,
  type DemoRole,
} from '../demo/demoAccounts';
import { DEMO_SEEDED_ACCOUNTS } from '../demo/demoSeededAccounts';
import { AppVersionBadge } from './AppVersionBadge';
import { LoginFormView } from './LoginFormView';
import { SbumFullLogo } from './SbumLogo';
import { StarryBackdrop } from './StarryBackdrop';

interface LoginViewProps {
  onLoginSuccess: () => void;
}

/** Aktifkan `VITE_DEMO_MODE=true` untuk pemilih 50 akun demo; default: formulir produksi. */
const IS_DEMO_MODE = (import.meta.env.VITE_DEMO_MODE ?? '').trim().toLowerCase() === 'true';

/**
 * Login satu pintu untuk produksi. Mode demo hanya dipakai bila
 * `VITE_DEMO_MODE=true`, karena daftar akun demo tidak ada di database produksi.
 */
export function LoginView(props: LoginViewProps) {
  return IS_DEMO_MODE ? <DemoAccountLoginView {...props} /> : <LoginFormView {...props} />;
}

type DemoRoleFilter = 'all' | DemoRole;

/**
 * Bentuk minimal yang dipakai kartu "Masuk cepat": 50 akun awal dari
 * `demoAccounts.ts` + 20 akun hasil seeder skenario 2 tahun. Tipe dibuat longgar
 * (`division: string`) supaya keduanya bisa dipakai tanpa saling memaksa.
 */
interface DemoLoginCard {
  email: string;
  name: string;
  role: DemoRole;
  division: string;
  position: string;
  nik: string;
  joinDate: string;
  active: boolean;
  resignDate: string | null;
}

const LOGIN_CARDS: DemoLoginCard[] = [...DEMO_ACCOUNTS, ...DEMO_SEEDED_ACCOUNTS];

/**
 * Login aplikasi DEMO: cari dan pilih salah satu akun demo
 * (kata sandi diisi otomatis).
 */
function DemoAccountLoginView({ onLoginSuccess }: LoginViewProps) {
  const {
    firebaseUser,
    needsEmailVerification,
    accountDisabledNotice,
    theme,
    toggleTheme,
    loginWithEmail,
    resendVerificationEmail,
    refreshAuthUser,
    logout,
  } = useHris();

  const [resending, setResending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [demoRole, setDemoRole] = useState<DemoRoleFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [demoBusy, setDemoBusy] = useState<string | null>(null);

  const filteredAccounts = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return LOGIN_CARDS.filter((account) => {
      if (demoRole !== 'all' && account.role !== demoRole) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        account.name.toLowerCase().includes(query) ||
        account.nik.toLowerCase().includes(query) ||
        account.position.toLowerCase().includes(query) ||
        account.division.toLowerCase().includes(query) ||
        account.email.toLowerCase().includes(query) ||
        DEMO_ROLE_LABELS[account.role].toLowerCase().includes(query) ||
        (!account.active && ('nonaktif'.includes(query) || 'resign'.includes(query) || 'keluar'.includes(query)))
      );
    });
  }, [demoRole, searchQuery]);

  /**
   * Login sekali klik: setiap tombol akun demo mengirim email akun + kata sandi
   * demo yang sama (DEMO_PASSWORD), jadi tidak ada yang perlu diketik.
   */
  const handleDemoLogin = async (account: DemoLoginCard) => {
    if (demoBusy) return;
    setError(null);
    setInfoMsg(null);
    setDemoBusy(account.email);
    const res = await loginWithEmail(account.email, DEMO_PASSWORD);
    setDemoBusy(null);
    if (!res.ok) {
      setError(`Gagal masuk sebagai ${account.name} (${account.email}): ${res.error}`);
      return;
    }
    onLoginSuccess();
  };
  const handleResendVerification = async () => {
    setError(null);
    setInfoMsg(null);
    setResending(true);
    const res = await resendVerificationEmail();
    setResending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setInfoMsg('Email verifikasi dikirim ulang. Klik tautannya, lalu tekan "Saya sudah verifikasi".');
  };

  const handleRefreshVerification = async () => {
    setError(null);
    setInfoMsg(null);
    setRefreshing(true);
    const res = await refreshAuthUser();
    setRefreshing(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    if (!res.verified) {
      setError('Email belum diverifikasi. Buka tautan di email Anda terlebih dahulu.');
    }
  };

  /**
   * Jalan keluar bila email salah ketik atau kotak masuk tak bisa diakses:
   * sesi Firebase ditutup, halaman kembali ke formulir masuk.
   */
  const handleSignOut = async () => {
    setError(null);
    setInfoMsg(null);
    setSigningOut(true);
    await logout();
    setSigningOut(false);
  };

  return (
    <div className="relative min-h-screen w-full bg-[#F4F7FB] flex items-center justify-center p-3 sm:p-6 lg:p-8">
      <StarryBackdrop />
      <main className="relative z-10 w-full max-w-5xl mx-auto space-y-3">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Ganti Light Mode atau Night Mode"
            className="h-9 px-3.5 rounded-full bg-white/95 border border-slate-200 text-xs font-extrabold text-[#0B2453] shadow-xs inline-flex items-center gap-1.5 hover:border-[#C69214] transition-colors cursor-pointer"
          >
            {theme === 'dark' ? (
              <Moon className="w-3.5 h-3.5 text-[#C69214]" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-[#C69214]" />
            )}
            <span>{theme === 'dark' ? 'Night Mode' : 'Light Mode'}</span>
          </button>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-stretch">
          <section className="lg:col-span-7 rounded-3xl bg-gradient-to-br from-[#0B2453] via-[#12305F] to-[#0B2453] text-white p-7 sm:p-9 flex flex-col justify-between gap-8 shadow-xl">
            <div className="space-y-5">
              <SbumFullLogo className="items-start" onDark />
              <div className="space-y-2">
                <h1 className="text-2xl sm:text-3xl font-extrabold leading-tight">
                  Absensi &amp; HRIS Terpadu
                </h1>
                <p className="text-sm text-white/70 max-w-md">
                  Presensi GPS + kamera live ber-watermark, QR pos/area, dan pengelolaan HR
                  dalam satu aplikasi untuk PT Sinar Bunga Mas.
                </p>
              </div>
            </div>

            <ul className="space-y-3 text-sm">
              <li className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 mt-0.5 text-[#C69214] shrink-0" />
                <span className="text-white/80">Data karyawan &amp; absensi terpusat di Supabase.</span>
              </li>
              <li className="flex items-start gap-3">
                <KeyRound className="w-4 h-4 mt-0.5 text-[#C69214] shrink-0" />
                <span className="text-white/80">Satu akun email untuk Admin HRD, Supervisor, dan Karyawan.</span>
              </li>
              <li className="flex items-start gap-3">
                <Zap className="w-4 h-4 mt-0.5 text-[#C69214] shrink-0" />
                <span className="text-white/80">Pengajuan izin, lembur, dan tukar shift langsung disetujui atasan.</span>
              </li>
            </ul>

            <div className="space-y-2.5">
              <div className="text-[11px] text-white/60">
                PT Sinar Bunga Mas &bull; One Stop Business Services
              </div>
              <AppVersionBadge onDark />
            </div>
          </section>

          {/* Auth card */}
          <section className="lg:col-span-5 rounded-3xl bg-white p-6 sm:p-8 shadow-xl border border-slate-100 flex flex-col">
            {accountDisabledNotice && accountDisabledNotice !== error && (
              <div className="mb-5">
                <Banner tone="error" text={accountDisabledNotice} />
              </div>
            )}
            {needsEmailVerification && firebaseUser ? (
              <div className="space-y-5">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center">
                    <Mail className="w-5 h-5 text-amber-700" />
                  </div>
                  <div>
                    <h2 className="text-lg font-extrabold text-[#0B2453]">Verifikasi Email</h2>
                    <p className="text-xs text-slate-500 truncate max-w-[220px]">{firebaseUser.email}</p>
                  </div>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Akun Anda terdaftar. Buka tautan verifikasi yang dikirim ke email tersebut,
                  lalu tekan tombol di bawah untuk masuk.
                </p>
                {error && <Banner tone="error" text={error} />}
                {infoMsg && <Banner tone="info" text={infoMsg} />}
                <button
                  type="button"
                  onClick={() => void handleRefreshVerification()}
                  disabled={refreshing}
                  className="w-full h-11 rounded-xl bg-[#0B2453] text-white text-sm font-bold hover:bg-[#143470] disabled:opacity-60 cursor-pointer"
                >
                  {refreshing ? 'Memeriksa...' : 'Saya sudah verifikasi'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleResendVerification()}
                  disabled={resending}
                  className="w-full h-11 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
                >
                  <RefreshCw className={`w-4 h-4 ${resending ? 'animate-spin' : ''}`} />
                  {resending ? 'Mengirim...' : 'Kirim ulang email verifikasi'}
                </button>
                <div className="pt-3 border-t border-slate-100 space-y-2">
                  <p className="text-[11px] text-slate-400">
                    Email salah atau kotak masuk tidak bisa dibuka? Keluar lalu masuk dengan akun
                    lain.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    disabled={signingOut}
                    className="w-full h-10 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-60 cursor-pointer flex items-center justify-center gap-2"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {signingOut ? 'Keluar...' : 'Keluar (ganti akun)'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-extrabold text-[#0B2453]">Masuk Aplikasi</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Cari dan pilih salah satu akun demo di bawah untuk masuk
                  </p>
                </div>

                {error && <Banner tone="error" text={error} />}
                {infoMsg && <Banner tone="info" text={infoMsg} />}

                <div className="space-y-3 rounded-2xl border border-[#C69214]/40 bg-amber-50/70 p-3.5">
                  <div className="flex items-start gap-2">
                    <Zap className="w-4 h-4 mt-0.5 text-[#C69214] shrink-0" />
                    <div>
                      <div className="text-xs font-extrabold text-[#0B2453]">
                        Masuk cepat sebagai akun demo
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Satu klik untuk masuk — tanpa perlu mengisi email atau kata sandi.
                      </p>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="demo-user-search" className="sr-only">
                      Cari user
                    </label>
                    <div className="relative">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="demo-user-search"
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Cari nama, NIK, jabatan, atau divisi..."
                        className="w-full h-10 rounded-xl border border-slate-200 bg-white pl-9 pr-9 text-xs text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          aria-label="Hapus pencarian user"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDemoRole('all')}
                      className={`h-8 px-3 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                        demoRole === 'all'
                          ? 'bg-[#0B2453] text-white border-[#0B2453]'
                          : 'bg-white text-[#0B2453] border-slate-200 hover:border-[#C69214]'
                      }`}
                    >
                      Semua ({LOGIN_CARDS.length})
                    </button>
                    {DEMO_ROLE_ORDER.map((role) => (
                      <button
                        key={role}
                        type="button"
                        onClick={() => setDemoRole(role)}
                        className={`h-8 px-3 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                          demoRole === role
                            ? 'bg-[#0B2453] text-white border-[#0B2453]'
                            : 'bg-white text-[#0B2453] border-slate-200 hover:border-[#C69214]'
                        }`}
                      >
                        {DEMO_ROLE_LABELS[role]} (
                        {LOGIN_CARDS.filter((account) => account.role === role).length})
                      </button>
                    ))}
                  </div>

                  {filteredAccounts.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-white/80 px-3 py-6 text-center text-xs text-slate-500">
                      User tidak ditemukan untuk &ldquo;{searchQuery.trim()}&rdquo;.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-80 overflow-y-auto pr-1">
                      {filteredAccounts.map((account) => (
                        <button
                          key={account.email}
                          type="button"
                          onClick={() => void handleDemoLogin(account)}
                          disabled={Boolean(demoBusy)}
                          title={account.active ? account.email : `${account.email} (Keluar ${account.resignDate})`}
                          className={`text-left rounded-xl border px-3 py-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                            account.active
                              ? 'border-slate-200 bg-white hover:border-[#C69214] hover:bg-amber-50/60'
                              : 'border-rose-200/80 bg-rose-50/40 hover:border-rose-300'
                          }`}
                        >
                          <span className="flex items-center justify-between gap-1.5">
                            <span className="text-[11px] font-bold text-[#0B2453] truncate">
                              {demoBusy === account.email ? 'Masuk…' : account.name}
                            </span>
                            {!account.active && (
                              <span className="shrink-0 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-700">
                                Keluar
                              </span>
                            )}
                          </span>
                          <span className="block text-[10px] text-slate-500 truncate">
                            {account.position} · {account.division} · {account.nik}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-400">
                  Aplikasi demo memakai proyek Supabase dan Cloudflare terpisah dari aplikasi
                  produksi.
                </div>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

function Banner({ tone, text }: { tone: 'error' | 'info'; text: string }) {
  const isError = tone === 'error';
  return (
    <div
      className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex items-start gap-2 ${
        isError
          ? 'bg-red-50 border-red-200 text-red-700'
          : 'bg-emerald-50 border-emerald-200 text-emerald-800'
      }`}
    >
      <CheckCircle2 className={`w-4 h-4 shrink-0 ${isError ? 'hidden' : ''}`} />
      <span>{text}</span>
    </div>
  );
}
