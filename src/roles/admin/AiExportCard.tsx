import React, { useState } from 'react';
import { CheckCircle2, Download, FileSpreadsheet, FileText, Table2 } from 'lucide-react';
import type { ChatExportEmployeesAction, ChatExportTableAction } from '../../utils/aiRag';
import type { ExportFormat } from '../../utils/aiExport';

interface AiExportCardProps {
  action: ChatExportEmployeesAction | ChatExportTableAction;
  /** Tabel siap ekspor: baris sudah dibangun dari data HRIS asli / dari data pengguna. */
  headers: string[];
  rows: string[][];
  /** Keterangan konteks, mis. "Semua divisi · hanya karyawan aktif". */
  note?: string;
  onDownload: (format: ExportFormat) => void;
}

const FORMAT_LABEL: Record<ExportFormat, string> = {
  xlsx: 'Excel (.xlsx)',
  csv: 'CSV',
  md: 'Markdown (.md)',
};

const FORMAT_ICON: Record<ExportFormat, React.ReactNode> = {
  xlsx: <FileSpreadsheet className="h-3.5 w-3.5" />,
  csv: <Table2 className="h-3.5 w-3.5" />,
  md: <FileText className="h-3.5 w-3.5" />,
};

const PREVIEW_ROWS = 8;

/**
 * Kartu unduhan berkas dari chat AI.
 *
 * Dua sumber:
 * - `export_employees` — baris dibangun aplikasi dari data HRIS asli, jadi nama
 *   dan divisi dijamin benar (model tidak menuliskan data karyawan).
 * - `export_table` — tabel dari data yang ditempel pengguna, dirapikan model.
 *
 * Format yang tersedia: Excel (.xlsx), CSV (pemisah `;` + BOM agar rapi di Excel
 * Indonesia), dan Markdown. Unduhan dibuat di peramban — tidak ada unggahan data
 * keluar perangkat.
 */
export function AiExportCard({ action, headers, rows, note, onDownload }: AiExportCardProps) {
  const [downloaded, setDownloaded] = useState<ExportFormat | null>(null);
  const title =
    action.kind === 'export_table' ? action.title : 'Data Karyawan — siap diunduh';
  const preview = rows.slice(0, PREVIEW_ROWS);
  const remaining = rows.length - preview.length;

  const handle = (format: ExportFormat) => {
    onDownload(format);
    setDownloaded(format);
  };

  return (
    <div className="mt-2 rounded-2xl border border-[#0B2453]/15 bg-[#F7FAFF] p-3">
      <div className="flex items-start gap-2">
        <div className="mt-0.5 rounded-lg bg-[#0B2453] p-1.5 text-white">
          <FileSpreadsheet className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[12px] font-extrabold text-[#0B2453]">{title}</p>
          <p className="text-[11px] font-semibold text-slate-600">
            {rows.length} baris siap diunduh
            {note ? ` · ${note}` : ''}
          </p>
          {action.state === 'done' && (
            <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700">
              <CheckCircle2 className="h-3 w-3" /> Berkas sudah diunduh
            </p>
          )}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold text-amber-800">
          Tidak ada baris yang cocok dengan filter tersebut. Coba sebutkan divisi lain atau minta
          sertakan karyawan nonaktif.
        </p>
      ) : (
        <>
          <div className="mt-2 max-h-[180px] overflow-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-[10px]">
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {headers.map((header) => (
                    <th
                      key={header}
                      className="whitespace-nowrap border-b border-slate-200 px-2 py-1.5 font-extrabold text-slate-700"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.map((row, rowIndex) => (
                  <tr key={rowIndex} className={rowIndex % 2 === 1 ? 'bg-slate-50/60' : undefined}>
                    {row.map((cell, cellIndex) => (
                      <td
                        key={cellIndex}
                        className="whitespace-nowrap border-b border-slate-100 px-2 py-1 text-slate-700"
                      >
                        {cell || '—'}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {remaining > 0 && (
            <p className="mt-1 text-[10px] font-semibold text-slate-500">
              + {remaining} baris lainnya ikut terunduh.
            </p>
          )}
        </>
      )}

      <div className="mt-2 flex flex-wrap gap-1.5">
        {(['xlsx', 'csv', 'md'] as ExportFormat[]).map((format) => {
          const isDefault = action.format === format;
          return (
            <button
              key={format}
              type="button"
              onClick={() => handle(format)}
              disabled={rows.length === 0}
              className={[
                'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-40',
                isDefault
                  ? 'border-[#0B2453] bg-[#0B2453] text-white hover:bg-[#0B2453]/90'
                  : 'border-slate-300 bg-white text-[#0B2453] hover:border-[#0B2453]/40 hover:bg-[#0B2453]/5',
              ].join(' ')}
            >
              {FORMAT_ICON[format]}
              {FORMAT_LABEL[format]}
              {downloaded === format ? ' ✓' : ''}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 flex items-center gap-1 text-[10px] font-semibold text-slate-500">
        <Download className="h-3 w-3" /> Berkas dibuat di peramban ini — data tidak dikirim keluar
        perangkat.
      </p>
    </div>
  );
}
