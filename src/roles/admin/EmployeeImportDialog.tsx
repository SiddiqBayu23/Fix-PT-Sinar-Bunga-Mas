import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  EMPLOYEE_IMPORT_COLUMNS,
  EMPLOYEE_IMPORT_HEADERS,
  buildEmployeeImportRows,
  buildImportTemplateExampleRow,
  buildImportTemplateGuideRows,
  parseImportTable,
  summarizeImport,
  summarizeImportGaps,
  type EmployeeImportRow,
  type EmployeeImportRowInput,
} from '../../utils/employeeImport';
import { downloadSpreadsheet, readSpreadsheetRows } from '../../utils/xlsxIo';

interface EmployeeImportDialogProps {
  /** Divisi yang terdaftar (untuk validasi kolom Divisi). */
  divisions: string[];
  /** Email yang sudah ada di direktori. */
  existingEmails: string[];
  /** Tanggal hari ini (YYYY-MM-DD WIB) untuk default Tanggal Masuk. */
  today: string;
  /** Dipanggil per baris valid; hasilnya ditampilkan di daftar hasil. */
  onImport: (
    input: EmployeeImportRowInput
  ) => Promise<{ ok: boolean; error?: string; note?: string }>;
  onClose: () => void;
}

type Step = 'choose' | 'preview' | 'running' | 'done';

interface ImportOutcome {
  rowNumber: number;
  name: string;
  ok: boolean;
  message: string;
}

/**
 * Pop-up "Impor Excel" di Data Karyawan: unduh template, unggah berkas, tinjau
 * hasil validasi per baris, lalu buat karyawan massal. Modal memakai portal
 * karena kartu `.bg-white` aplikasi memakai backdrop-filter (containing block).
 */
export function EmployeeImportDialog({
  divisions,
  existingEmails,
  today,
  onImport,
  onClose,
}: EmployeeImportDialogProps) {
  const [step, setStep] = useState<Step>('choose');
  const [fileName, setFileName] = useState('');
  const [sheetName, setSheetName] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [missingHeaders, setMissingHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<EmployeeImportRow[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [outcomes, setOutcomes] = useState<ImportOutcome[]>([]);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const summary = useMemo(() => summarizeImport(rows), [rows]);
  /**
   * Kekurangan data pada berkas yang baru diunggah: kolom wajib yang hilang atau
   * nilai wajib yang kosong/tidak valid. Ditampilkan sebagai pesan eksplisit
   * "Data untuk membuat user kurang lengkap" + ajakan kirim ulang Excel.
   */
  const gapReport = useMemo(() => summarizeImportGaps(rows, missingHeaders), [rows, missingHeaders]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const downloadTemplate = async () => {
    setTemplateBusy(true);
    setTemplateNotice(null);
    try {
      await downloadSpreadsheet(`sbum-template-impor-karyawan-${today}.xlsx`, [
        {
          name: 'Data Karyawan',
          rows: [EMPLOYEE_IMPORT_HEADERS, buildImportTemplateExampleRow()],
        },
        { name: 'Petunjuk Kolom', rows: buildImportTemplateGuideRows() },
      ]);
      setTemplateNotice('Template terunduh. Isi sheet "Data Karyawan" lalu unggah kembali di sini.');
    } catch (error) {
      setTemplateNotice(
        error instanceof Error ? `Gagal membuat template: ${error.message}` : 'Gagal membuat template Excel.'
      );
    } finally {
      setTemplateBusy(false);
    }
  };

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setParseError(null);
    setMissingHeaders([]);
    setRows([]);
    setOutcomes([]);
    setFileName(file.name);
    setSheetName('');

    const lower = file.name.toLowerCase();
    if (!/\.(xlsx|xls|csv)$/.test(lower)) {
      setParseError('Format berkas harus .xlsx, .xls, atau .csv.');
      return;
    }

    try {
      const parsed = await readSpreadsheetRows(file);
      setSheetName(parsed.sheetName);
      const table = parseImportTable(parsed.rows);
      setMissingHeaders(table.missingHeaders);
      if (table.missingHeaders.length > 0) {
        // Kolom wajib ada yang hilang → panel "kurang lengkap" yang menjelaskan,
        // jadi tidak perlu pesan galat terpisah.
        setParseError(null);
        setRows([]);
        setStep('choose');
        return;
      }
      const built = buildEmployeeImportRows(table, { existingEmails, divisions, today });
      if (built.length === 0) {
        setParseError('Berkas terbaca tetapi tidak ada baris data (selain header).');
        return;
      }
      setRows(built);
      setStep('preview');
    } catch (error) {
      setParseError(
        error instanceof Error
          ? `Berkas tidak bisa dibaca: ${error.message}`
          : 'Berkas tidak bisa dibaca. Pastikan berkas Excel yang valid.'
      );
    }
  };

  const runImport = async () => {
    const valid = rows.filter((row) => row.errors.length === 0);
    if (valid.length === 0) return;
    setStep('running');
    setProgress({ done: 0, total: valid.length });
    const collected: ImportOutcome[] = [];
    for (const row of valid) {
      const result = await onImport(row.input);
      collected.push({
        rowNumber: row.rowNumber,
        name: row.input.name || '(tanpa nama)',
        ok: result.ok,
        message: result.ok ? result.note ?? 'Karyawan dibuat' : result.error ?? 'Gagal dibuat',
      });
      setProgress((previous) => ({ ...previous, done: previous.done + 1 }));
    }
    setOutcomes(collected);
    setStep('done');
  };

  const invalidRows = rows.filter((row) => row.errors.length > 0);
  const created = outcomes.filter((outcome) => outcome.ok).length;

  const dialog = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="employee-import-heading"
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-950/50 p-3 sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal-panel w-full max-w-4xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain rounded-3xl bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl grid place-items-center bg-[#0B2453] text-[#F3CA62] shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </span>
            <div>
              <h2 id="employee-import-heading" className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Impor Data Karyawan dari Excel
              </h2>
              <p className="text-xs text-slate-600 mt-0.5 max-w-xl">
                Unduh template, isi satu baris per karyawan, lalu unggah. Baris yang bermasalah dilewati
                dengan keterangan, baris lain tetap dibuat.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup impor Excel"
            className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Langkah 1 — template */}
        <section className="mt-4 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-4 space-y-2">
          <p className="text-xs font-extrabold text-[#0B2453]">1. Template (format .xlsx)</p>
          <p className="text-[11px] text-slate-600">
            Kolom: {EMPLOYEE_IMPORT_COLUMNS.map((column) => column.header).join(' · ')}.
          </p>
          <button
            type="button"
            onClick={() => void downloadTemplate()}
            disabled={templateBusy}
            className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {templateBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4 text-[#F3CA62]" />}
            Unduh Template Excel
          </button>
          {templateNotice && (
            <p className="text-[11px] font-semibold text-slate-700">{templateNotice}</p>
          )}
        </section>

        {/* Langkah 2 — unggah */}
        <section className="mt-3 rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
          <p className="text-xs font-extrabold text-[#0B2453]">2. Unggah berkas terisi</p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
              className="hidden"
              onChange={(event) => {
                void handleFile(event.target.files?.[0]);
                event.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-10 px-4 rounded-xl border border-[#0B2453]/25 bg-white hover:bg-[#EAF2FD] text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              Pilih Berkas Excel
            </button>
            {fileName && (
              <span className="text-[11px] font-semibold text-slate-600 truncate max-w-[280px]">
                {fileName}
                {sheetName ? ` · sheet "${sheetName}"` : ''}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            Maksimal 1.000 baris per unggahan. Kolom <strong>Kata Sandi Awal</strong> boleh dikosongkan
            &mdash; kata sandi acak akan dibuat dan ditampilkan di hasil impor (minimal 8 karakter bila diisi).
          </p>
        </section>

        {parseError && (
          <p className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
            {parseError}
          </p>
        )}

        {!gapReport.complete &&
          (gapReport.missingColumns.length > 0 || gapReport.fieldGaps.length > 0) && (
            <section className="mt-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-extrabold text-amber-900">
                    Data untuk membuat user kurang lengkap
                  </p>
                  <p className="mt-0.5 text-[11px] font-semibold text-amber-800">{gapReport.headline}</p>

                  {gapReport.missingColumns.length > 0 && (
                    <div className="mt-2 rounded-xl border border-amber-200 bg-white/80 p-2.5">
                      <p className="text-[11px] font-extrabold text-amber-900">
                        Kolom wajib belum ada di berkas
                      </p>
                      <ul className="mt-1 space-y-1">
                        {gapReport.missingColumns.map((header) => {
                          const column = EMPLOYEE_IMPORT_COLUMNS.find(
                            (item) => item.header === header
                          );
                          return (
                            <li key={header} className="text-[11px] text-amber-900">
                              <strong>{header}</strong>
                              {column ? ` — ${column.hint} (contoh: ${column.example || '—'})` : ''}
                            </li>
                          );
                        })}
                      </ul>
                      <p className="mt-1 text-[10px] font-semibold text-amber-800">
                        Nama kolom di baris pertama harus sama dengan template (mis. "Nama Lengkap",
                        "Email", "Divisi", "Jabatan").
                      </p>
                    </div>
                  )}

                  {gapReport.fieldGaps.length > 0 && (
                    <div className="mt-2 rounded-xl border border-amber-200 bg-white/80 p-2.5">
                      <p className="text-[11px] font-extrabold text-amber-900">
                        Data yang kurang per kolom
                      </p>
                      <ul className="mt-1 space-y-1.5">
                        {gapReport.fieldGaps.map((gap) => (
                          <li key={gap.field} className="text-[11px] leading-snug text-amber-900">
                            <span className="inline-flex flex-wrap items-center gap-1">
                              <strong>{gap.label}</strong>
                              <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-800">
                                {gap.required ? 'wajib' : 'opsional'} · {gap.count} baris
                              </span>
                              {gap.rows.length > 0 && (
                                <span className="text-[10px] font-semibold text-amber-700">
                                  baris {gap.rows.join(', ')}
                                  {gap.count > gap.rows.length ? ', …' : ''}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block text-[10px] font-semibold text-amber-800">
                              {gap.message}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <p className="mt-2 text-[11px] font-extrabold text-amber-900">
                    Silakan perbaiki berkasnya, lalu kirim ulang Excel-nya.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Kirim Ulang Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => void downloadTemplate()}
                      disabled={templateBusy}
                      className="h-9 px-3 rounded-xl border border-[#0B2453]/25 bg-white hover:bg-[#EAF2FD] disabled:opacity-60 text-[#0B2453] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {templateBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      Unduh Template
                    </button>
                    {summary.ready > 0 && step === 'preview' && (
                      <button
                        type="button"
                        onClick={() => void runImport()}
                        className="h-9 px-3 rounded-xl bg-[#C69214] hover:bg-[#b18212] text-[#0B2453] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        Tetap impor {summary.ready} baris valid
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}

        {(step === 'preview' || step === 'running' || step === 'done') && rows.length > 0 && (
          <section className="mt-3 space-y-3">
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-[#F9FBFE] px-4 py-3">
              <span className="text-xs font-extrabold text-[#0B2453]">
                Pratinjau: {summary.total} baris
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-700">
                <CheckCircle2 className="w-3 h-3" />
                {summary.ready} siap
              </span>
              {summary.invalid > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-extrabold text-amber-700">
                  <AlertTriangle className="w-3 h-3" />
                  {summary.invalid} dilewati
                </span>
              )}
              {step === 'running' && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[#0B2453]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Memproses {progress.done}/{progress.total}…
                </span>
              )}
            </div>

            <div className="max-h-72 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200">
              <table className="w-full text-left text-[11px]">
                <thead className="sticky top-0 bg-slate-100 text-[10px] uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-2 py-2">Baris</th>
                    <th className="px-2 py-2">Nama</th>
                    <th className="px-2 py-2">Email</th>
                    <th className="px-2 py-2">Divisi</th>
                    <th className="px-2 py-2">Peran</th>
                    <th className="px-2 py-2">Masuk</th>
                    <th className="px-2 py-2">Gaji Pokok</th>
                    <th className="px-2 py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const ok = row.errors.length === 0;
                    return (
                      <tr key={row.rowNumber} className={ok ? 'bg-white' : 'bg-rose-50/60'}>
                        <td className="px-2 py-1.5 font-bold text-slate-500">{row.rowNumber}</td>
                        <td className="px-2 py-1.5 font-semibold text-[#0B2453]">
                          {row.input.name || '-'}
                          {row.passwordGenerated && (
                            <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-800">
                              sandi otomatis
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-1.5 text-slate-600">{row.input.email || '-'}</td>
                        <td className="px-2 py-1.5 text-slate-600">{row.input.division || '-'}</td>
                        <td className="px-2 py-1.5 text-slate-600">{row.input.role}</td>
                        <td className="px-2 py-1.5 text-slate-600">{row.input.joinDate}</td>
                        <td className="px-2 py-1.5 text-slate-600">
                          {row.input.baseSalary ? row.input.baseSalary.toLocaleString('id-ID') : '-'}
                        </td>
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

            {invalidRows.length > 0 && step === 'preview' && (
              <p className="text-[11px] text-slate-500">
                {invalidRows.length} baris akan dilewati. Perbaiki di Excel lalu unggah ulang, atau lanjutkan
                untuk mengimpor {summary.ready} baris yang valid.
              </p>
            )}

            {step === 'preview' && (
              <button
                type="button"
                onClick={() => void runImport()}
                disabled={summary.ready === 0}
                className="h-11 px-4 rounded-xl bg-[#C69214] hover:bg-[#b18212] disabled:opacity-50 text-[#0B2453] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Impor {summary.ready} Karyawan
              </button>
            )}

            {step === 'done' && (
              <div className="space-y-2">
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-extrabold text-emerald-800">
                  Selesai: {created} karyawan dibuat, {outcomes.length - created} gagal.
                </p>
                <div className="max-h-40 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 divide-y divide-slate-100">
                  {outcomes.map((outcome) => (
                    <p
                      key={`${outcome.rowNumber}-${outcome.name}`}
                      className="px-3 py-1.5 text-[11px] flex items-start gap-2"
                    >
                      {outcome.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                      )}
                      <span className="text-slate-600">
                        <strong className="text-[#0B2453]">Baris {outcome.rowNumber}</strong> — {outcome.name}:{' '}
                        {outcome.message}
                      </span>
                    </p>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );

  return createPortal(dialog, document.body);
}
