import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Loader2,
  Search,
  XCircle,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type { ContractScanReviewStatus, EmployeeContractDocument } from '../../types/hris';
import { attachmentDisplayName, isImageAttachmentKey } from '../../utils/documentUpload';
import { fetchR2ObjectBlobUrl } from '../../utils/r2Storage';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { ImageZoomModal } from '../../shared/ImageZoomModal';

type ScanFilter = 'ALL' | 'MENUNGGU' | 'DITOLAK' | 'VALID' | 'BELUM';

interface ContractScanValidationPanelProps {
  onOpenDetail?: (uid: string) => void;
  onShowToast: (message: string) => void;
}

function scanStatusOf(doc: EmployeeContractDocument): ContractScanReviewStatus {
  return doc.signedScanReviewStatus ?? (doc.signedScanUrl ? 'Menunggu' : 'Belum');
}

const STATUS_BADGE: Record<ContractScanReviewStatus, string> = {
  Belum: 'border-slate-200 bg-slate-50 text-slate-500',
  Menunggu: 'border-amber-200 bg-amber-50 text-amber-800',
  Valid: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  Ditolak: 'border-rose-200 bg-rose-50 text-rose-700',
};

export function ContractScanValidationPanel({
  onOpenDetail,
  onShowToast,
}: ContractScanValidationPanelProps) {
  const { employees, employeeContracts, reviewContractScan } = useHris();
  const [filter, setFilter] = useState<ScanFilter>('MENUNGGU');
  const [search, setSearch] = useState('');
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; url: string } | null>(null);

  const rows = useMemo(
    () =>
      employees
        .filter((emp) => emp.active)
        .flatMap((emp) => {
          const doc = employeeContracts[emp.uid];
          if (!doc) return [];
          return [{ emp, doc, status: scanStatusOf(doc) }];
        })
        .sort((a, b) => a.emp.name.localeCompare(b.emp.name)),
    [employees, employeeContracts]
  );

  const counts = useMemo(() => {
    let menunggu = 0;
    let ditolak = 0;
    let valid = 0;
    let belum = 0;
    for (const row of rows) {
      if (row.status === 'Menunggu') menunggu += 1;
      else if (row.status === 'Ditolak') ditolak += 1;
      else if (row.status === 'Valid') valid += 1;
      else belum += 1;
    }
    return { all: rows.length, menunggu, ditolak, valid, belum };
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter(({ emp, status }) => {
      if (
        q &&
        !emp.name.toLowerCase().includes(q) &&
        !emp.nik.toLowerCase().includes(q) &&
        !emp.division.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (filter === 'ALL') return true;
      if (filter === 'MENUNGGU') return status === 'Menunggu';
      if (filter === 'DITOLAK') return status === 'Ditolak';
      if (filter === 'VALID') return status === 'Valid';
      return status === 'Belum';
    });
  }, [rows, search, filter]);

  const handleOpen = async (
    empName: string,
    doc: EmployeeContractDocument
  ): Promise<void> => {
    if (!doc.signedScanUrl) return;
    try {
      const blobUrl = await fetchR2ObjectBlobUrl(doc.signedScanUrl);
      if (isImageAttachmentKey(doc.signedScanUrl)) {
        setPreview({
          title: `Hasil Pindaian Kontrak — ${empName}`,
          url: blobUrl,
        });
        return;
      }
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = attachmentDisplayName(doc.signedScanUrl);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      onShowToast('Gagal membuka hasil pindaian kontrak.');
    }
  };

  const handleReview = async (
    uid: string,
    empName: string,
    status: 'Valid' | 'Ditolak'
  ): Promise<void> => {
    const doc = employeeContracts[uid];
    const note = (notesDraft[uid] ?? doc?.signedScanReviewNotes ?? '').trim();
    if (status === 'Ditolak' && !note) {
      onShowToast(
        `Isi catatan terlebih dahulu untuk menolak kontrak ${empName} (mis. buram / bukan berkas kontrak).`
      );
      return;
    }
    setBusyUid(uid);
    try {
      const result = await reviewContractScan(uid, status, status === 'Valid' ? '' : note);
      onShowToast(
        result.ok
          ? status === 'Valid'
            ? `Hasil pindaian kontrak ${empName} divalidasi.`
            : `Hasil pindaian kontrak ${empName} ditolak dengan catatan.`
          : (result.error ?? 'Gagal menyimpan verifikasi kontrak.')
      );
    } finally {
      setBusyUid(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
              <FileCheck2 className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Validasi Kontrak Bertanda Tangan
              </h2>
              <p className="text-xs text-slate-500">
                Periksa hasil pindaian PKO/PKWT/PKWTT yang diunggah karyawan. Pastikan
                <strong> tanda tangan basah Pihak Kedua</strong> dan{' '}
                <strong>materai Rp10.000</strong> terlihat jelas sebelum menekan{' '}
                <strong>Valid</strong>.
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
              { id: 'BELUM', label: 'Belum Unggah', count: counts.belum },
              { id: 'VALID', label: 'Sudah Valid', count: counts.valid },
              { id: 'ALL', label: 'Semua Kontrak', count: counts.all },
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
          Tidak ada kontrak pada filter ini.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map(({ emp, doc, status }) => {
            const isBusy = busyUid === emp.uid;
            const noteVal = notesDraft[emp.uid] ?? doc.signedScanReviewNotes ?? '';
            return (
              <article
                key={emp.uid}
                className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex items-center gap-3 min-w-0">
                    <EmployeeAvatar
                      name={emp.name}
                      photoUrl={emp.photoUrl}
                      className="w-11 h-11 shrink-0"
                      textClassName="text-sm"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-extrabold text-[#0B2453] truncate">
                          {emp.name}
                        </h3>
                        <span className="text-[11px] font-mono font-bold text-slate-500">
                          {emp.nik}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 truncate">
                        {emp.position} &bull; {emp.division} &bull; {doc.contractType ?? emp.contractType}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full border ${STATUS_BADGE[status]}`}
                    >
                      {status === 'Menunggu' ? 'Menunggu Validasi' : status}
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

                <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-3">
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-xs">
                    <div className="font-bold text-[#0B2453]">
                      {doc.contractNumber || 'Nomor kontrak belum diisi'}
                    </div>
                    {doc.signedScanUrl ? (
                      <>
                        <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                          <FileText className="w-3.5 h-3.5 shrink-0 text-[#C69214]" />
                          <span className="truncate">
                            {attachmentDisplayName(doc.signedScanUrl)}
                          </span>
                        </div>
                        {doc.signedScanUploadedAt && (
                          <div className="text-[11px] text-slate-500">
                            Diunggah {doc.signedScanUploadedAt}
                            {doc.signedScanUploadedBy
                              ? ` oleh ${doc.signedScanUploadedBy}`
                              : ''}
                          </div>
                        )}
                        {doc.signedScanReviewStatus === 'Valid' &&
                          doc.signedScanReviewedBy && (
                            <div className="text-[11px] font-semibold text-emerald-700">
                              Diverifikasi {doc.signedScanReviewedBy}
                              {doc.signedScanReviewedAt
                                ? ` • ${doc.signedScanReviewedAt}`
                                : ''}
                            </div>
                          )}
                      </>
                    ) : (
                      <div className="text-[11px] font-semibold text-slate-500">
                        Karyawan belum mengunggah hasil pindaian.
                      </div>
                    )}
                    {doc.signedScanReviewNotes && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-800">
                        Catatan: {doc.signedScanReviewNotes}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
                    {doc.signedScanUrl ? (
                      <>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleOpen(emp.name, doc)}
                            className="h-8 px-3 rounded-xl border border-slate-300 bg-white text-[11px] font-bold text-[#0B2453] hover:bg-slate-50 inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                          >
                            {isImageAttachmentKey(doc.signedScanUrl) ? (
                              <Eye className="w-3.5 h-3.5" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isImageAttachmentKey(doc.signedScanUrl)
                                ? 'Lihat Berkas'
                                : 'Unduh PDF'}
                            </span>
                          </button>
                        </div>

                        {status !== 'Valid' && (
                          <>
                            <input
                              type="text"
                              maxLength={300}
                              value={noteVal}
                              onChange={(e) =>
                                setNotesDraft((prev) => ({ ...prev, [emp.uid]: e.target.value }))
                              }
                              placeholder="Catatan bila berkas tidak benar (mis. buram / bukan kontrak bertanda tangan)"
                              className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs focus:border-[#0B2453] focus:outline-none"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleReview(emp.uid, emp.name, 'Valid')}
                                className="h-8 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                                <span>Valid</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleReview(emp.uid, emp.name, 'Ditolak')}
                                className="h-8 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Tolak + Catatan</span>
                              </button>
                            </div>
                          </>
                        )}
                      </>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        Tidak ada berkas untuk diverifikasi. Karyawan dapat mengunggah dari menu
                        Dokumen → PKO/PKWT.
                      </div>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {preview && (
        <ImageZoomModal
          src={preview.url}
          title={preview.title}
          alt={preview.title}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
