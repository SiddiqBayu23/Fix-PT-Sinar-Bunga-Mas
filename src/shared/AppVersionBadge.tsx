import React from 'react';
import { APP_AUTHOR, APP_VERSION } from '../utils/appVersion';

interface AppVersionBadgeProps {
  /** Kelas tambahan untuk pembungkus. */
  className?: string;
  /** Tampilkan kredit "Dikembangkan oleh ..." di samping nomor versi. */
  showAuthor?: boolean;
  /** Gaya untuk latar gelap (panel navy / kartu login). */
  onDark?: boolean;
}

/**
 * Penanda versi aplikasi + kredit pengembang.
 * Dipakai bersama di halaman Login, Pengaturan, dan footer seluruh halaman
 * agar informasi versi tidak tersebar di banyak berkas.
 */
export function AppVersionBadge({
  className = '',
  showAuthor = true,
  onDark = false,
}: AppVersionBadgeProps) {
  return (
    <div
      className={`inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] font-semibold ${className}`}
    >
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
          onDark
            ? 'border-white/20 bg-white/10 text-white/85'
            : 'border-slate-200 bg-white/70 text-slate-500'
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 rounded-full ${onDark ? 'bg-[#F3CA62]' : 'bg-[#C69214]'}`}
        />
        <span>Versi {APP_VERSION}</span>
      </span>
      {showAuthor && (
        <span className={onDark ? 'text-white/60' : 'text-slate-500'}>
          Dikembangkan oleh{' '}
          <strong className={onDark ? 'text-white/85' : 'text-[#0B2453]'}>{APP_AUTHOR}</strong>
        </span>
      )}
    </div>
  );
}
