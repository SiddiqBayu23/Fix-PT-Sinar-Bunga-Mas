import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellOff,
  BellRing,
  Clock3,
  Loader2,
  MousePointerClick,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Users,
  XCircle,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import { supabase } from '../supabase';

interface PushDashboard {
  enabled: boolean;
  active_employees: number;
  active_subscriptions: number;
  opted_in_employees: number;
  opt_in_rate: number;
  pending: number;
  sent_24h: number;
  failed_24h: number;
  expired_24h: number;
  clicks_24h: number;
  last_sent_at: string | null;
}

function formatWib(iso: string | null): string {
  if (!iso) return 'Belum ada';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Belum ada';
  return date.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

/** `className` dipakai pemanggil (halaman Pengaturan) untuk menempatkan panel
 * di kisi kolomnya; tanpa itu panel tampil selebar kontainer induknya. */
export function PushOperationsPanel({ className = '' }: { className?: string }) {
  const { currentUser } = useHris();
  const isAdmin = currentUser?.role === 'hrd';
  const [dashboard, setDashboard] = useState<PushDashboard | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase) {
      setError('Supabase belum dikonfigurasi.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { data, error: rpcError } = await supabase.rpc('push_dashboard');
      if (rpcError) throw new Error(rpcError.message);
      setDashboard(data as PushDashboard);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Metrik notifikasi belum tersedia. Jalankan migrasi 11-push-hardening.sql. (${err.message})`
          : 'Metrik notifikasi belum tersedia.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void load();
  }, [isAdmin, load]);

  const toggle = async () => {
    if (!supabase || !dashboard || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = !dashboard.enabled;
      const { data, error: rpcError } = await supabase.rpc('set_push_enabled', {
        p_enabled: next,
      });
      if (rpcError) throw new Error(rpcError.message);
      setDashboard((current) => (current ? { ...current, enabled: Boolean(data) } : current));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah saklar notifikasi.');
    } finally {
      setBusy(false);
    }
  };

  if (!isAdmin) return null;

  const metrics = dashboard
    ? [
        {
          label: 'Perangkat aktif',
          value: String(dashboard.active_subscriptions),
          icon: <Smartphone className="h-4 w-4" />,
        },
        {
          label: 'Karyawan opt-in',
          value: `${dashboard.opted_in_employees} / ${dashboard.active_employees}`,
          icon: <Users className="h-4 w-4" />,
        },
        {
          label: 'Tingkat opt-in',
          value: `${dashboard.opt_in_rate}%`,
          icon: <ShieldCheck className="h-4 w-4" />,
        },
        {
          label: 'Terkirim 24 jam',
          value: String(dashboard.sent_24h),
          icon: <Send className="h-4 w-4" />,
        },
        {
          label: 'Gagal 24 jam',
          value: String(dashboard.failed_24h),
          icon: <XCircle className="h-4 w-4" />,
        },
        {
          label: 'Menunggu',
          value: String(dashboard.pending),
          icon: <Clock3 className="h-4 w-4" />,
        },
        {
          label: 'Langganan kedaluwarsa',
          value: String(dashboard.expired_24h),
          icon: <AlertTriangle className="h-4 w-4" />,
        },
        {
          label: 'Klik 24 jam',
          value: String(dashboard.clicks_24h),
          icon: <MousePointerClick className="h-4 w-4" />,
        },
      ]
    : [];

  return (
    <section
      aria-labelledby="settings-push-operations-heading"
      className={`rounded-3xl border border-slate-200/80 bg-white p-5 shadow-xs sm:p-6 space-y-4 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-[#0B2453]" />
          <div>
            <h2
              id="settings-push-operations-heading"
              className="text-base sm:text-lg font-extrabold text-[#0B2453]"
            >
              Operasional Notifikasi
            </h2>
            <p className="text-xs text-slate-600">
              Saklar pengiriman dan metrik Web Push. Khusus HRD.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#0B2453] transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          Muat ulang
        </button>
      </div>

      {error && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
          {error}
        </p>
      )}

      {dashboard && (
        <>
          <div
            className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 ${
              dashboard.enabled
                ? 'border-emerald-200 bg-emerald-50/60'
                : 'border-amber-200 bg-amber-50/60'
            }`}
          >
            <div className="flex items-center gap-2 text-sm font-bold">
              {dashboard.enabled ? (
                <BellRing className="h-4 w-4 text-emerald-700" />
              ) : (
                <BellOff className="h-4 w-4 text-amber-700" />
              )}
              <span className={dashboard.enabled ? 'text-emerald-800' : 'text-amber-800'}>
                {dashboard.enabled ? 'Pengiriman aktif' : 'Pengiriman dijeda'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void toggle()}
              disabled={busy}
              className={`inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-bold text-white transition disabled:cursor-not-allowed disabled:opacity-60 ${
                dashboard.enabled
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {dashboard.enabled ? 'Jeda pengiriman' : 'Aktifkan pengiriman'}
            </button>
          </div>

          {!dashboard.enabled && (
            <p className="text-xs text-amber-800">
              Outbox tetap tersimpan selama dijeda. Notifikasi yang lebih tua dari 24 jam akan
              ditandai kedaluwarsa saat pengiriman diaktifkan kembali.
            </p>
          )}

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {metrics.map((metric) => (
              <div
                key={metric.label}
                className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] px-3 py-2.5"
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                  {metric.icon}
                  {metric.label}
                </div>
                <p className="mt-1 text-lg font-extrabold text-[#0B2453]">{metric.value}</p>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-slate-500">
            Terakhir terkirim: {formatWib(dashboard.last_sent_at)} · Angka 24 jam dihitung dari
            waktu outbox dibuat.
          </p>
        </>
      )}

      {loading && !dashboard && (
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Memuat metrik notifikasi…
        </div>
      )}
    </section>
  );
}
