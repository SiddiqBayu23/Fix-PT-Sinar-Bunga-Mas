import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckSquare, Download, FileSpreadsheet, FileText, X } from 'lucide-react';
import {
  DEFAULT_EMPLOYEE_EXPORT_COLUMNS,
  EMPLOYEE_EXPORT_COLUMNS,
  EMPLOYEE_EXPORT_GROUPS,
  type EmployeeExportColumn,
  type EmployeeExportGroup,
} from '../../utils/exportUtils';

/** Format berkas ekspor Data Karyawan. */
export type EmployeeExportFormat = 'excel' | 'csv';

/**
 * Cakupan baris: karyawan aktif saja, hasil filter aktif di tabel, atau seluruh
 * akun termasuk karyawan non-aktif.
 */
export type EmployeeExportScope = 'active' | 'filtered' | 'all';

export interface EmployeeExportConfig {
  format: EmployeeExportFormat;
  scope: EmployeeExportScope;
  /** Id kolom katalog `EMPLOYEE_EXPORT_COLUMNS` yang ikut diekspor. */
  columnIds: string[];
}

export interface EmployeeExportDialogProps {
  /** Jumlah karyawan aktif (scope `active`). */
  activeCount: number;
  /** Jumlah baris yang lolos kata kunci + filter divisi (scope `filtered`). */
  filteredCount: number;
  /** Jumlah seluruh akun termasuk non-aktif (scope `all`). */
  totalCount: number;
  /** Keterangan filter tabel yang sedang aktif; '' bila tanpa filter. */
  filterLabel: string;
  onDownload: (config: EmployeeExportConfig) => void;
  onClose: () => void;
}

const FORMATS: Array<{ id: EmployeeExportFormat; label: string; hint: string; icon: typeof FileText }> = [
  { id: 'excel', label: 'Excel (.xls)', hint: 'Angka numerik, siap dihitung', icon: FileSpreadsheet },
  { id: 'csv', label: 'CSV (.csv)', hint: 'Pemisah titik koma', icon: FileText },
];

/**
 * Pop-up ekspor Data Karyawan: pilih format (Excel/CSV), cakupan baris, dan kolom
 * yang ingin diunduh. Daftar kolom berasal dari katalog `EMPLOYEE_EXPORT_COLUMNS`,
 * jadi Excel dan CSV tidak mungkin memuat kolom yang berbeda.
 */
export function EmployeeExportDialog({
  activeCount,
  filteredCount,
  totalCount,
  filterLabel,
  onDownload,
  onClose,
}: EmployeeExportDialogProps) {
  const [format, setFormat] = useState<EmployeeExportFormat>('excel');
  const [scope, setScope] = useState<EmployeeExportScope>('active');
  const [selected, setSelected] = useState<string[]>(() => [...DEFAULT_EMPLOYEE_EXPORT_COLUMNS]);

  const rowCount =
    scope === 'filtered' ? filteredCount : scope === 'all' ? totalCount : activeCount;

  const selectedSet = new Set(selected);
  const activeColumns = EMPLOYEE_EXPORT_COLUMNS.filter((column) => selectedSet.has(column.id));

  const byGroup = useMemo(() => {
    const map = new Map<EmployeeExportGroup, EmployeeExportColumn[]>();
    for (const group of EMPLOYEE_EXPORT_GROUPS) {
      const items = EMPLOYEE_EXPORT_COLUMNS.filter((column) => column.group === group);
      if (items.length > 0) map.set(group, items);
    }
    return map;
  }, []);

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

  const toggleGroup = (columns: EmployeeExportColumn[], checked: boolean) => {
    const ids = columns.map((column) => column.id);
    setSelected((prev) =>
      checked ? [...new Set([...prev, ...ids])] : prev.filter((id) => !ids.includes(id))
    );
  };

  const scopeOptions: Array<{ id: EmployeeExportScope; label: string; hint: string }> = [
    { id: 'active', label: `Karyawan aktif (${activeCount})`, hint: 'Direktori Data Karyawan' },
    {
      id: 'filtered',
      label: `Sesuai filter aktif (${filteredCount})`,
      hint: filterLabel || 'Belum ada kata kunci/divisi yang difilter',
    },
    { id: 'all', label: `Termasuk non-aktif (${totalCount})`, hint: 'Semua akun karyawan' },
  ];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="employee-export-title"
      className="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-slate-900/70 p-3 backdrop-blur-xs sm:p-4"
    >
      <div className="modal-panel flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-[#0B2453] px-4 py-3.5 text-white sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Download className="h-4 w-4 shrink-0" />
            <h3 id="employee-export-title" className="truncate text-sm font-extrabold">
              Ekspor Data Karyawan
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

              <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">Siapa yang diekspor</p>
              <div className="space-y-1.5">
                {scopeOptions.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={scope === option.id}
                    onClick={() => setScope(option.id)}
                    className={`flex w-full cursor-pointer items-start gap-2 rounded-2xl border px-3 py-2 text-left transition-colors ${
                      scope === option.id
                        ? 'border-[#0B2453] bg-[#EAF2FD] text-[#0B2453]'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-[11px] font-extrabold">{option.label}</span>
                      <span className="block text-[10px] leading-tight opacity-80">{option.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  <CheckSquare className="h-3.5 w-3.5" />
                  Kolom yang diekspor ({activeColumns.length})
                </p>
                <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setSelected(EMPLOYEE_EXPORT_COLUMNS.map((column) => column.id))}
                    className="cursor-pointer rounded-lg border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
                  >
                    Pilih semua
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelected([...DEFAULT_EMPLOYEE_EXPORT_COLUMNS])}
                    className="cursor-pointer rounded-lg border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
                  >
                    Kolom bawaan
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
                            <span>{column.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[10.5px] leading-relaxed text-slate-500">
                Gaji pokok, sisa cuti, dan angka lain diekspor sebagai angka murni (tanpa titik
                ribuan) sehingga bisa langsung dijumlahkan. Nama atasan langsung tetap terisi
                walau yang diekspor hanya sebagian karyawan.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-4 py-3 sm:px-5">
          <span className="text-[11px] font-semibold text-slate-500">
            {activeColumns.length} kolom · {rowCount} karyawan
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
                  scope,
                  columnIds: activeColumns.map((column) => column.id),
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
