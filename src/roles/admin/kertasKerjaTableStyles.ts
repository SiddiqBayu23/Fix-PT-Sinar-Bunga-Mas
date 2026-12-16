/**
 * Kelas tabel bersama untuk halaman Kertas Kerja PPh 21 (detail, rekap bulanan,
 * rekap setahun).
 *
 * Kepala tabel dua baris: baris kelompok (`HEAD_GROUP`, sticky `top-0`) dan baris
 * judul kolom (`HEAD_*`, sticky `top-8`). Kolom No/Nama dibekukan saat digulir
 * mendatar, baris total dibekukan di bawah saat digulir tegak. Kelas penanda
 * `pph21-sticky-group`, `pph21-sticky-foot`, dan `pph21-sticky-col` wajib ada
 * supaya latar kepala, baris total, dan kolom yang dibekukan tetap pekat
 * di mode gelap: tanpa itu latar navy/baris jadi transparan sehingga isi tabel yang
 * digulir terlihat menembus kepala dan kolom No/Nama.
 */

export const HEAD_GROUP =
  'pph21-sticky-group sticky top-0 z-20 h-8 border-b border-white/15 bg-[#0B2453] px-3 text-left text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#F4CE6A] whitespace-nowrap';
export const HEAD_BASE =
  'sticky top-8 z-20 border-b border-white/15 bg-[#123163] px-3 py-2 align-bottom text-[10px] font-extrabold uppercase tracking-wide text-white';
export const HEAD_LEFT = `${HEAD_BASE} text-left whitespace-nowrap`;
export const HEAD_CENTER = `${HEAD_BASE} text-center whitespace-nowrap`;
export const HEAD_RIGHT = `${HEAD_BASE} text-right`;
export const HEAD_EDGE = 'border-l';
/** Z di atas sel kepala lain supaya tetap menutup kolom yang bergeser saat digulir mendatar. */
export const HEAD_FROZEN_NO =
  'sticky left-0 top-8 z-30 w-12 min-w-12 border-b border-white/15 bg-[#123163] px-3 py-2 align-bottom text-left text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap text-white';
export const HEAD_FROZEN_NAME =
  'sticky left-12 top-8 z-30 min-w-[168px] border-b border-r border-white/15 bg-[#123163] px-3 py-2 align-bottom text-left text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap text-white shadow-[7px_0_9px_-9px_rgba(0,0,0,0.55)]';

export const ROW_TONE = 'odd:bg-white even:bg-[#F7FAFD] hover:bg-[#EFF5FE]';
/**
 * Baris karyawan yang sudah keluar (nonaktif/resign): latar merah muda tipis.
 * Warnanya didefinisikan di `src/index.css` (`.pph21-former-row`) supaya mode gelap
 * dan kolom No/Nama yang dibekukan tetap ikut, tidak memakai utility terang.
 */
export const ROW_TONE_FORMER = 'pph21-former-row';
export const CELL = 'border-b border-slate-100 px-3 py-2.5 align-middle text-slate-700';
export const CELL_CENTER = 'border-b border-slate-100 px-3 py-2.5 align-middle text-center';
export const CELL_FROZEN =
  'pph21-sticky-col sticky left-0 z-10 min-w-12 border-b border-slate-100 bg-inherit px-3 py-2.5 align-middle text-slate-500';
export const CELL_FROZEN_NAME =
  'pph21-sticky-col sticky left-12 z-10 border-b border-r border-slate-200 bg-inherit px-3 py-2.5 align-middle shadow-[7px_0_9px_-9px_rgba(15,23,42,0.6)]';

export const FOOT =
  'pph21-sticky-foot sticky bottom-0 z-20 border-t-2 border-slate-300 bg-[#EEF3FA] px-3 py-3 align-middle whitespace-nowrap';
export const EMPTY_CELL = 'px-3 py-10 text-center text-xs text-slate-500';

/**
 * Sel nominal: rata kanan, font mono, satu baris. `tone` menambah ketebalan/warna;
 * `edge` menambah garis pemisah kelompok kolom di sisi kiri.
 */
export function moneyCell(tone: string, edge = false): string {
  const border = edge ? 'border-l border-slate-200' : 'border-slate-100';
  return `border-b ${border} px-3 py-2.5 align-middle text-right font-mono text-[11px] tabular-nums whitespace-nowrap ${tone}`;
}

/** Sel total (tfoot) yang mengikuti tinggi kolom nominal. */
export function footCell(tone: string, edge = false): string {
  return `pph21-sticky-foot sticky bottom-0 z-20 border-t-2 ${edge ? 'border-l ' : ''}border-slate-300 bg-[#EEF3FA] px-3 py-3 align-middle text-right font-mono text-[11px] font-extrabold tabular-nums whitespace-nowrap ${tone}`;
}

