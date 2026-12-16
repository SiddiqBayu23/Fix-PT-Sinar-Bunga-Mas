import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare, Download, FileSpreadsheet, FileText, X } from 'lucide-react';
import {
  DEFAULT_KERTAS_KERJA_COLUMNS,
  KERTAS_KERJA_EXPORT_COLUMNS,
  KERTAS_KERJA_EXPORT_GROUPS,
  type KertasKerjaExportColumn,
  type KertasKerjaExportFormat,
  type KertasKerjaExportGroup,
} from '../../utils/kertasKerjaExport';
import { INDONESIAN_MONTHS } from '../../utils/hrisLogic';

/** Periode ekspor: satu bulan tertentu atau total 12 bulan penuh. */
export type KertasKerjaExportPeriod = { kind: 'month'; month: number } | { kind: 'year' };

export interface KertasKerjaExportConfig {
  format: KertasKerjaExportFormat;
  year: number;
  period: KertasKerjaExportPeriod;
  scope: 'all' | 'filtered';
  columnIds: string[];
  /** Lembar kedua di Excel: rekap per PTKP/TER. */
  ptkpTerSummary: boolean;
}

const ANNUAL_COLUMN_IDS = KERTAS_KERJA_EXPORT_COLUMNS.filter((c) => c.annualOnly).map((c) => c.id);

const FORMATS: Array<{ id: KertasKerjaExportFormat; label: string; hint: string; icon: typeof FileText }> = [
  { id: 'excel', label: 'Excel (.xls)', hint: 'Angka numerik, siap dihitung', icon: FileSpreadsheet },
  { id: 'csv', label: 'CSV (.csv)', hint: 'Pemisah titik koma', icon: FileText },
];

/**
 * Dialog ekspor Kertas Kerja PPh 21: pilih format, periode (bulan/tahun), cakupan
 * baris, lalu centang kolom yang ingin diunduh. Daftar kolom berasal dari katalog
 * `kertasKerjaExport`, jadi tidak ada kolom yang bisa diekspor tanpa terdaftar.
 */
export function KertasKerjaPph21ExportDialog({
  initial,
  defaultYear,
  totalEmployees,
  filteredEmployees,
  onDownload,
  onClose,
}: {
  initial: { year: number; period: KertasKerjaExportPeriod } | null;
  defaultYear: number;
  totalEmployees: number;
  filteredEmployees: number;
  onDownload: (config: KertasKerjaExportConfig) => void;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<KertasKerjaExportFormat>('excel');
  const [yearInput, setYearInput] = useState(String(initial?.year ?? defaultYear));
  const [year, setYear] = useState(initial?.year ?? defaultYear);
  const [period, setPeriod] = useState<KertasKerjaExportPeriod>(
    initial?.period ?? { kind: 'year' }
  );
  const [scope, setScope] = useState<'all' | 'filtered'>('all');
  const [ptkpTerSummary, setPtkpTerSummary] = useState(true);
  const [selected, setSelected] = useState<string[]>(() =>
    initial?.period.kind === 'year' ? [...DEFAULT_KERTAS_KERJA_COLUMNS, ...ANNUAL_COLUMN_IDS] : [
      ...DEFAULT_KERTAS_KERJA_COLUMNS,
    ]
  );

  const annual = period.kind === 'year';
  const rowCount = scope === 'all' ? totalEmployees : filteredEmployees;

  const visibleColumns = useMemo(
    () => KERTAS_KERJA_EXPORT_COLUMNS.filter((column) => annual || !column.annualOnly),
    [annual]
  );
  const selectedSet = new Set(selected);
  const activeColumns = visibleColumns.filter((column) => selectedSet.has(column.id));

  const byGroup = useMemo(() => {
    const map = new Map<KertasKerjaExportGroup, KertasKerjaExportColumn[]>();
    for (const group of KERTAS_KERJA_EXPORT_GROUPS) {
      const items = visibleColumns.filter((column) => column.group === group);
      if (items.length > 0) map.set(group, items);
    }
    return map;
  }, [visibleColumns]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleColumn = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const toggleGroup = (columns: KertasKerjaExportColumn[], checked: boolean) => {
    const ids = columns.map((column) => column.id);
    setSelected((prev) =>
      checked ? [...new Set([...prev, ...ids])] : prev.filter((id) => !ids.includes(id))
    );
  };

  const choosePeriod = (next: KertasKerjaExportPeriod) => {
    setPeriod(next);
    if (next.kind === 'year') {
      setSelected((prev) => (prev.some((id) => ANNUAL_COLUMN_IDS.includes(id)) ? prev : [...prev, ...ANNUAL_COLUMN_IDS]));
    }
  };

  const commitYear = (raw: string) => {
    setYearInput(raw);
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) setYear(parsed);
  };

  const periodLabel =
    period.kind === 'year' ? `Setahun ${year}` : `${INDONESIAN_MONTHS[period.month - 1]} ${year}`;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pph21-export-title"
      className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="modal-panel flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-[#0B2453] px-4 py-3.5 text-white sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Download className="h-4 w-4 shrink-0" />
            <h3 id="pph21-export-title" className="truncate text-sm font-extrabold">
              Ekspor Kertas Kerja PPh 21
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog ekspor"
            className="cursor-pointer rounded-lg p-1 text-white/80 hover:bg-white/15 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-4 sm:p-5">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Format berkas</p>
              <div className="grid grid-cols-2 gap-2">
                {FORMATS.map(({ id, label, hint, icon: Icon }) => {
                  const active = format === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setFormat(id)}
                      className={`flex cursor-pointer items-start gap-2 rounded-2xl border px-3 py-2 text-left transition-colors ${
                        active
                          ? 'border-[#0B2453] bg-[#EAF2FD] text-[#0B2453]'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block text-[11px] font-extrabold">{label}</span>
                        <span className="block text-[10px] leading-tight opacity-80">{hint}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Cakupan baris</p>
              <div className="grid grid-cols-2 gap-2">
                {([
                  { id: 'all', label: `Semua karyawan (${totalEmployees})` },
                  { id: 'filtered', label: `Sesuai filter aktif (${filteredEmployees})` },
                ] as const).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={scope === option.id}
                    onClick={() => setScope(option.id)}
                    className={`cursor-pointer rounded-2xl border px-3 py-2 text-[11px] font-extrabold transition-colors ${
                      scope === option.id
                        ? 'border-[#0B2453] bg-[#EAF2FD] text-[#0B2453]'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Periode</p>
                <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
                  Tahun
                  <input
                    type="number"
                    inputMode="numeric"
                    min={2000}
                    max={2100}
                    aria-label="Tahun ekspor"
                    value={yearInput}
                    onChange={(event) => commitYear(event.target.value)}
                    onBlur={() => setYearInput(String(year))}
                    className="h-8 w-20 rounded-xl border border-slate-200 px-2 text-center text-xs font-mono font-bold text-[#0B2453]"
                  />
                </label>
              </div>
              <select
                aria-label="Periode ekspor"
                value={period.kind === 'year' ? 'year' : String(period.month)}
                onChange={(event) => {
                  const value = event.target.value;
                  choosePeriod(
                    value === 'year' ? { kind: 'year' } : { kind: 'month', month: Number(value) }
                  );
                }}
                className="h-9 w-full cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-2 text-[11px] font-bold text-[#0B2453] hover:bg-slate-100 focus:border-[#0B2453] focus:outline-none"
              >
                {INDONESIAN_MONTHS.map((name, index) => (
                  <option key={name} value={String(index + 1)}>
                    {name}
                  </option>
                ))}
                <option value="year">Setahun penuh (12 bulan + rekap PPh 21)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                <CheckSquare className="h-3.5 w-3.5" />
                Data yang diekspor ({activeColumns.length} kolom)
              </p>
              <div className="flex gap-2 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setSelected(visibleColumns.map((column) => column.id))}
                  className="cursor-pointer rounded-lg border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
                >
                  Pilih semua
                </button>
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  className="cursor-pointer rounded-lg border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
                >
                  Kosongkan
                </button>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {[...byGroup.entries()].map(([group, columns]) => {
                const allChecked = columns.every((column) => selectedSet.has(column.id));
                return (
                  <div key={group} className="rounded-2xl border border-slate-200 bg-slate-50/70 p-2.5">
                    <label className="mb-1.5 flex cursor-pointer items-center gap-2 text-[11px] font-extrabold text-[#0B2453]">
                      <input
                        type="checkbox"
                        checked={allChecked}
                        onChange={(event) => toggleGroup(columns, event.target.checked)}
                        aria-label={`Pilih semua kolom ${group}`}
                        className="h-3.5 w-3.5 accent-[#0B2453]"
                      />
                      {group}
                      <span className="ml-auto text-[10px] font-bold text-slate-400">
                        {columns.filter((column) => selectedSet.has(column.id)).length}/{columns.length}
                      </span>
                    </label>
                    <div className="space-y-1">
                      {columns.map((column) => (
                        <label
                          key={column.id}
                          className="flex cursor-pointer items-start gap-2 rounded-lg px-1 py-0.5 text-[11px] text-slate-600 hover:bg-white"
                        >
                          <input
                            type="checkbox"
                            checked={selectedSet.has(column.id)}
                            onChange={() => toggleColumn(column.id)}
                            className="mt-0.5 h-3.5 w-3.5 accent-[#0B2453]"
                          />
                          <span className={column.numeric ? 'font-mono text-[10.5px]' : ''}>{column.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <label
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                format === 'excel'
                  ? 'cursor-pointer border-slate-200 bg-white text-slate-600'
                  : 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
              }`}
            >
              <input
                type="checkbox"
                checked={ptkpTerSummary && format === 'excel'}
                disabled={format !== 'excel'}
                onChange={(event) => setPtkpTerSummary(event.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-[#0B2453]"
              />
              <span>
                <span className="font-extrabold">Lembar rekap PTKP &amp; TER</span> — tambahkan sheet
                kedua berisi jumlah karyawan, bruto, dan PPh 21 per kombinasi PTKP/TER
                {format !== 'excel' && ' (khusus Excel, CSV hanya satu tabel)'}
              </span>
            </label>

            <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[10.5px] leading-relaxed text-slate-500">
              Kolom angka diekspor sebagai angka murni (tanpa titik ribuan) sehingga bisa langsung
              dijumlahkan di Excel, dan baris total otomatis ditambahkan di bawah tabel. Kolom
              &quot;Rekap Setahun&quot; hanya tersedia saat memilih <strong>Setahun penuh</strong>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">
          <span className="text-[11px] font-semibold text-slate-500">
            {activeColumns.length} kolom · {rowCount} baris · {periodLabel}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="cursor-pointer rounded-xl border border-slate-200 px-3 py-2 text-[11px] font-extrabold text-slate-600 hover:bg-slate-100"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={activeColumns.length === 0 || rowCount === 0}
              onClick={() =>
                onDownload({
                  format,
                  year,
                  period,
                  scope,
                  columnIds: activeColumns.map((column) => column.id),
                  ptkpTerSummary,
                })
              }
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[#0B2453] px-3.5 py-2 text-[11px] font-extrabold text-white hover:bg-[#123163] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Unduh {format === 'excel' ? 'Excel' : 'CSV'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}