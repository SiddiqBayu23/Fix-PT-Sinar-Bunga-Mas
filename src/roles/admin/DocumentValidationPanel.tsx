import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  FileCheck2,
  ImagePlus,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type { EmployeeDocumentKind } from '../../types/hris';
import { evaluateEmployeeDocumentVerification } from '../../utils/hrisLogic';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { R2Image } from '../../shared/R2Image';

type DocFilter = 'ALL' | 'MENUNGGU' | 'DITOLAK' | 'BELUM_UNGGAH' | 'VALID';

interface DocumentValidationPanelProps {
  onOpenDetail?: (uid: string) => void;
  onShowToast: (message: string) => void;
  /** Jika diisi (mode Supervisor), hanya menampilkan dokumen bawahan supervisor tersebut. */
  supervisorUid?: string;
}

export function DocumentValidationPanel({
  onOpenDetail,
  onShowToast,
  supervisorUid,
}: DocumentValidationPanelProps) {
  const {
    employees,
    employeeDocuments,
    employeeDocumentMeta,
    validateEmployeeDocument,
  } = useHris();

  const [filter, setFilter] = useState<DocFilter>('MENUNGGU');
  const [search, setSearch] = useState('');
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; url: string } | null>(null);

  const rows = useMemo(() => {
    return employees
      .filter((emp) => {
        if (!emp.active) return false;
        if (supervisorUid) return emp.supervisorUid === supervisorUid;
        return true;
      })
      .map((emp) => {
        const docs = employeeDocuments[emp.uid] ?? {};
        const meta = employeeDocumentMeta[emp.uid] ?? {};
        const summary = evaluateEmployeeDocumentVerification({ documents: docs, meta });
        return { emp, docs, meta, summary };
      })
      .sort((a, b) => a.emp.name.localeCompare(b.emp.name));
  }, [employees, employeeDocuments, employeeDocumentMeta, supervisorUid]);

  const counts = useMemo(() => {
    let menunggu = 0;
    let ditolak = 0;
    let belum = 0;
    let valid = 0;
    for (const r of rows) {
      if (r.summary.isCompleteAndValidated) {
        valid += 1;
      } else if (r.summary.ktpStatus === 'Ditolak' || r.summary.kkStatus === 'Ditolak') {
        ditolak += 1;
      } else if (r.summary.ktpStatus === 'Menunggu' || r.summary.kkStatus === 'Menunggu') {
        menunggu += 1;
      } else {
        belum += 1;
      }
    }
    return { all: rows.length, menunggu, ditolak, belum, valid };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(({ emp, summary }) => {
      const matchQuery =
        !q ||
        emp.name.toLowerCase().includes(q) ||
        emp.nik.toLowerCase().includes(q) ||
        emp.division.toLowerCase().includes(q);
      if (!matchQuery) return false;
      if (filter === 'ALL') return true;
      if (filter === 'VALID') return summary.isCompleteAndValidated;
      if (filter === 'MENUNGGU') {
        return summary.ktpStatus === 'Menunggu' || summary.kkStatus === 'Menunggu';
      }
      if (filter === 'DITOLAK') {
        return summary.ktpStatus === 'Ditolak' || summary.kkStatus === 'Ditolak';
      }
      return !summary.ktpUploaded || !summary.kkUploaded;
    });
  }, [rows, search, filter]);

  const handleValidate = async (
    uid: string,
    empName: string,
    kind: EmployeeDocumentKind,
    status: 'Valid' | 'Ditolak'
  ) => {
    const key = `${uid}_${kind}`;
    const existingNote = employeeDocumentMeta[uid]?.[kind]?.validationNotes ?? '';
    const note = (notesDraft[key] ?? existingNote).trim();
    if (status === 'Ditolak' && !note) {
      onShowToast(
        `Isi catatan terlebih dahulu untuk menolak ${kind.toUpperCase()} ${empName} (mis. foto buram / terpotong).`
      );
      return;
    }
    setBusyKey(key);
    try {
      await validateEmployeeDocument(uid, kind, status, status === 'Valid' ? '' : note);
      onShowToast(
        status === 'Valid'
          ? `${kind.toUpperCase()} ${empName} divalidasi (Benar).`
          : `${kind.toUpperCase()} ${empName} ditolak dengan catatan.`
      );
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Gagal menyimpan validasi dokumen.');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-200 grid place-items-center shrink-0">
              <FileCheck2 className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Validasi Dokumen KTP &amp; KK Karyawan
              </h2>
              <p className="text-xs text-slate-500">
                Periksa foto KTP dan KK yang diunggah karyawan. Karyawan belum bisa presensi masuk
                sebelum KTP &amp; KK divalidasi &ldquo;Valid&rdquo;.
              </p>
            </div>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, NIK, divisi..."
              className="w-full h-10 rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs focus:border-[#0B2453] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'MENUNGGU', label: 'Menunggu Validasi', count: counts.menunggu },
              { id: 'DITOLAK', label: 'Ditolak', count: counts.ditolak },
              { id: 'BELUM_UNGGAH', label: 'Belum Unggah', count: counts.belum },
              { id: 'VALID', label: 'Sudah Valid', count: counts.valid },
              { id: 'ALL', label: 'Semua Aktif', count: counts.all },
            ] as const
          ).map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setFilter(item.id)}
                className={`h-9 px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B2453] text-white border-[#0B2453]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-[#0B2453]'
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-3xl bg-white p-8 text-center border border-slate-200/80 text-xs text-slate-500">
          Tidak ada karyawan pada filter ini.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map(({ emp, docs, meta, summary }) => (
            <article
              key={emp.uid}
              className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-3 min-w-0">
                  <EmployeeAvatar
                    name={emp.name}
                    photoUrl={emp.photoUrl}
                    className="w-11 h-11 shrink-0"
                    textClassName="text-sm"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-extrabold text-[#0B2453] truncate">{emp.name}</h3>
                      <span className="text-[11px] font-mono font-bold text-slate-500">
                        {emp.nik}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 truncate">
                      {emp.position} &bull; {emp.division}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-[11px] font-extrabold px-3 py-1 rounded-full border ${
                      summary.isCompleteAndValidated
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {summary.isCompleteAndValidated
                      ? 'Siap Presensi (Valid)'
                      : 'Presensi Terkunci'}
                  </span>
                  {onOpenDetail && (
                    <button
                      type="button"
                      onClick={() => onOpenDetail(emp.uid)}
                      className="h-8 px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-[#0B2453] cursor-pointer"
                    >
                      Buka Profil
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(['ktp', 'kk'] as const).map((kind) => {
                  const dataUrl = docs[kind];
                  const docMeta = meta[kind];
                  const status = !dataUrl
                    ? 'Belum Diunggah'
                    : (docMeta?.validationStatus ?? 'Menunggu');
                  const key = `${emp.uid}_${kind}`;
                  const noteVal = notesDraft[key] ?? docMeta?.validationNotes ?? '';
                  const isBusy = busyKey === key;
                  const label = kind === 'ktp' ? 'Scan / Foto KTP' : 'Scan / Foto Kartu Keluarga (KK)';

                  const badgeCls =
                    status === 'Valid'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : status === 'Ditolak'
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : status === 'Menunggu'
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200';

                  return (
                    <div
                      key={kind}
                      className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-[#0B2453]">{label}</span>
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${badgeCls}`}>
                          {status}
                        </span>
                      </div>

                      {dataUrl ? (
                        <div className="relative group">
                          <R2Image
                            src={dataUrl}
                            alt={`${label} - ${emp.name}`}
                            className="w-full h-44 object-contain rounded-xl bg-white border border-slate-200"
                          />
                          <button
                            type="button"
                            onClick={() => setPreview({ title: `${label} — ${emp.name}`, url: dataUrl })}
                            className="absolute bottom-2 right-2 h-7 px-2.5 rounded-lg bg-[#0B2453]/85 hover:bg-[#0B2453] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Perbesar</span>
                          </button>
                        </div>
                      ) : (
                        <div className="h-36 rounded-xl border border-dashed border-slate-300 bg-white flex flex-col items-center justify-center gap-1.5 text-slate-400">
                          <ImagePlus className="w-6 h-6" />
                          <span className="text-[11px] font-semibold">
                            Belum diunggah oleh {emp.name}
                          </span>
                        </div>
                      )}

                      {dataUrl && status === 'Menunggu' && (
                        <div className="space-y-2">
                          <input
                            type="text"
                            maxLength={300}
                            value={noteVal}
                            onChange={(e) =>
                              setNotesDraft((prev) => ({ ...prev, [key]: e.target.value }))
                            }
                            placeholder="Catatan bila foto tidak benar (mis. buram, terpotong, bukan KTP)"
                            className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-[#0B2453] focus:outline-none"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleValidate(emp.uid, emp.name, kind, 'Valid')}
                              className="h-8 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Valid (Benar)</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleValidate(emp.uid, emp.name, kind, 'Ditolak')}
                              className="h-8 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Tolak + Catatan</span>
                            </button>
                            {docMeta?.validatedBy && (
                              <span className="text-[10px] text-slate-500 ml-auto">
                                Oleh {docMeta.validatedBy}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      {dataUrl && status === 'Valid' && (
                        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] font-bold text-emerald-800">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            Sudah divalidasi
                            {docMeta?.validatedBy ? ` oleh ${docMeta.validatedBy}` : ''}
                            {docMeta?.validatedAt ? ` • ${docMeta.validatedAt}` : ''}
                          </span>
                        </div>
                      )}

                      {dataUrl && status === 'Ditolak' && (
                        <div className="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-[11px] font-bold text-rose-800">
                          <div className="inline-flex items-center gap-1.5">
                            <XCircle className="w-3.5 h-3.5" />
                            <span>
                              Sudah ditolak
                              {docMeta?.validatedBy ? ` oleh ${docMeta.validatedBy}` : ''}
                              {docMeta?.validatedAt ? ` • ${docMeta.validatedAt}` : ''}
                            </span>
                          </div>
                          {docMeta?.validationNotes ? (
                            <p className="font-semibold text-rose-700">{docMeta.validationNotes}</p>
                          ) : null}
                          <p className="font-semibold text-rose-700/80">
                            Menunggu karyawan mengunggah ulang dokumen.
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </article>
          ))}
        </div>
      )}

      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreview(null)}
        >
          <div
            className="max-w-2xl w-full rounded-3xl bg-white p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-[#0B2453] truncate">{preview.title}</h3>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 grid place-items-center text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <R2Image
              src={preview.url}
              alt={preview.title}
              className="w-full max-h-[75vh] object-contain rounded-2xl bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
