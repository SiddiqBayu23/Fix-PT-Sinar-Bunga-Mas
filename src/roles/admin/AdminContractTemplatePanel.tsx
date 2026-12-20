import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  FilePlus2,
  FileText,
  Layers,
  Pencil,
  Plus,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type { ContractTemplate, ContractTemplateInput, Employee } from '../../types/hris';
import { buildPkoSampleClauses, PKO_INTRO } from '../../utils/contractText';

interface AdminContractTemplatePanelProps {
  onShowToast: (message: string) => void;
}

interface TemplateFormState {
  id?: string;
  title: string;
  contractType: Employee['contractType'];
  contractNumber: string;
  introText: string;
  clauses: string[];
  notes: string;
}

const DEFAULT_INTRO =
  'Pada hari ini dibuat kesepakatan hubungan kerja antara PT Sinar Bunga Mas (Pihak Pertama) dengan karyawan di bawah ini (Pihak Kedua):';

const DEFAULT_CLAUSES = [
  'Pihak Kedua wajib mematuhi SOP kehadiran digital PT Sinar Bunga Mas menggunakan Kamera Live ber-watermark GPS Timestamp sesuai jadwal shift yang ditetapkan.',
  'Kompensasi bulanan terdiri dari Gaji Pokok sebesar [Gaji Pokok] serta tunjangan jabatan dan operasional sesuai peraturan perusahaan.',
  'Hak cuti tahunan diberikan sebesar [Hak Cuti] hari kerja per tahun setelah memenuhi masa kerja ketentuan peraturan ketenagakerjaan.',
];

const inputClass =
  'w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:border-[#0B2453] focus:outline-none';
const textareaClass =
  'w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#0B2453] focus:outline-none';

function buildTemplateForm(year: number, contractType: Employee['contractType'] = 'PKWT'): TemplateFormState {
  return {
    title: '',
    contractType,
    contractNumber: `No. SBM/HRD/${contractType}/${year}`,
    introText: contractType === 'PKO' ? PKO_INTRO : DEFAULT_INTRO,
    clauses: contractType === 'PKO' ? buildPkoSampleClauses() : [...DEFAULT_CLAUSES],
    notes: '',
  };
}

function formFromTemplate(template: ContractTemplate): TemplateFormState {
  return {
    id: template.id,
    title: template.title,
    contractType: template.contractType,
    contractNumber: template.contractNumber,
    introText: template.introText,
    clauses: template.clauses.length > 0 ? [...template.clauses] : [''],
    notes: template.notes,
  };
}

/**
 * Panel HRD untuk membuat template PKO/PKWT/PKWTT dan menyebarkannya ke
 * banyak karyawan sekaligus. Kontrak yang dokumen bertanda tangannya sudah
 * diunggah dilewati agar hasil pindaian lama tidak hilang tanpa persetujuan.
 */
export function AdminContractTemplatePanel({ onShowToast }: AdminContractTemplatePanelProps) {
  const {
    employees,
    employeeContracts,
    contractTemplates,
    wibNow,
    saveContractTemplate,
    deleteContractTemplate,
    assignContractTemplate,
  } = useHris();

  const [form, setForm] = useState<TemplateFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [distributing, setDistributing] = useState<ContractTemplate | null>(null);
  const [selectedUids, setSelectedUids] = useState<string[]>([]);
  const [distributeSearch, setDistributeSearch] = useState('');
  const [distributeBusy, setDistributeBusy] = useState(false);
  const [overwriteSigned, setOverwriteSigned] = useState(false);

  const modalOpen = Boolean(form) || Boolean(distributing);
  useEffect(() => {
    if (!modalOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [modalOpen]);

  const activeEmployees = useMemo(
    () => employees.filter((emp) => emp.active !== false).sort((a, b) => a.name.localeCompare(b.name)),
    [employees]
  );

  const assignedCountByTemplate = useMemo(() => {
    const counts = new Map<string, number>();
    for (const doc of Object.values(employeeContracts)) {
      if (!doc.templateId) continue;
      counts.set(doc.templateId, (counts.get(doc.templateId) ?? 0) + 1);
    }
    return counts;
  }, [employeeContracts]);

  const openCreate = () => {
    setForm(buildTemplateForm(wibNow.year));
  };

  const openPkoCreate = () => {
    setForm({
      ...buildTemplateForm(wibNow.year, 'PKO'),
      title: 'PKO - Mitra Operasional Penjualan',
      introText: '',
    });
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!form || saving) return;
    const cleanClauses = form.clauses.map((c) => c.trim()).filter((c) => c.length > 0);
    if (form.title.trim().length < 3) {
      onShowToast('Nama template minimal 3 karakter.');
      return;
    }
    if (form.contractType !== 'PKO' && form.introText.trim().length < 5) {
      onShowToast('Kalimat pembuka template minimal 5 karakter.');
      return;
    }
    if (cleanClauses.length === 0 || cleanClauses.some((c) => c.length < 5)) {
      onShowToast('Setiap pasal template minimal 5 karakter (minimal 1 pasal).');
      return;
    }
    setSaving(true);
    try {
      const payload: ContractTemplateInput = {
        id: form.id,
        title: form.title.trim(),
        contractType: form.contractType,
        contractNumber: form.contractNumber.trim(),
        introText: form.contractType === 'PKO' ? '' : form.introText.trim(),
        clauses: cleanClauses,
        notes: form.notes.trim(),
      };
      const res = await saveContractTemplate(payload);
      if (!res.ok) {
        onShowToast(res.error);
        return;
      }
      onShowToast(
        `Template “${res.template.title}” berhasil disimpan.${
          res.localOnly ? ' Tersimpan lokal; periksa koneksi/migrasi Supabase.' : ''
        }`
      );
      setForm(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (template: ContractTemplate) => {
    if (
      !window.confirm(
        `Hapus template “${template.title}”? Kontrak yang sudah disebarkan tidak ikut terhapus.`
      )
    ) {
      return;
    }
    const res = await deleteContractTemplate(template.id);
    onShowToast(res.ok ? `Template “${template.title}” dihapus.` : (res.error ?? 'Gagal menghapus template.'));
  };

  const openDistribute = (template: ContractTemplate) => {
    setSelectedUids([]);
    setDistributeSearch('');
    setOverwriteSigned(false);
    setDistributing(template);
  };

  const filteredDistributionEmployees = useMemo(() => {
    const q = distributeSearch.trim().toLowerCase();
    if (!q) return activeEmployees;
    return activeEmployees.filter(
      (emp) =>
        emp.name.toLowerCase().includes(q) ||
        emp.nik.toLowerCase().includes(q) ||
        emp.position.toLowerCase().includes(q) ||
        emp.division.toLowerCase().includes(q)
    );
  }, [activeEmployees, distributeSearch]);

  const selectableUids = useMemo(
    () =>
      filteredDistributionEmployees
        .filter(
          (emp) => overwriteSigned || !employeeContracts[emp.uid]?.signedScanUrl
        )
        .map((emp) => emp.uid),
    [filteredDistributionEmployees, employeeContracts, overwriteSigned]
  );

  const toggleUid = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((item) => item !== uid) : [...prev, uid]
    );
  };

  const handleDistribute = async () => {
    if (!distributing || distributeBusy) return;
    if (selectedUids.length === 0) {
      onShowToast('Pilih minimal satu karyawan penerima template.');
      return;
    }
    setDistributeBusy(true);
    try {
      const res = await assignContractTemplate(distributing.id, selectedUids, {
        resetSigned: overwriteSigned,
      });
      if (!res.ok) {
        onShowToast(res.error);
        return;
      }
      onShowToast(
        `Template “${distributing.title}” disebarkan ke ${res.assigned} karyawan.${
          res.reset > 0 ? ` ${res.reset} dokumen bertanda tangan lama dihapus.` : ''
        }${res.skipped > 0 ? ` ${res.skipped} karyawan dilewati.` : ''}`
      );
      setDistributing(null);
      setSelectedUids([]);
    } finally {
      setDistributeBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
              <Layers className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Template PKO / PKWT
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Buat isi perjanjian sekali, lalu sebarkan ke karyawan yang dipilih. Karyawan
                mengunduh PDF, menandatangani basah + materai, lalu mengunggah hasil pindaian.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openPkoCreate}
              className="h-10 px-4 rounded-xl border border-[#C69214] bg-[#FFFBEB] hover:bg-[#FCEEC5] text-[#0B2453] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-4 h-4" />
              <span>Template PKO</span>
            </button>
            <button
              type="button"
              onClick={openCreate}
              className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>Buat Template</span>
            </button>
          </div>
        </div>

        {contractTemplates.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center">
            <Layers className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="mt-2 text-sm font-extrabold text-[#0B2453]">Belum ada template</div>
            <p className="text-xs text-slate-500 mt-1">
              Buat template PKO/PKWT terlebih dahulu, lalu pilih karyawan penerimanya.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {contractTemplates.map((template) => {
              const assigned = assignedCountByTemplate.get(template.id) ?? 0;
              return (
                <div
                  key={template.id}
                  className="rounded-2xl border border-slate-200 bg-[#F9FBFE] p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-extrabold uppercase tracking-wide rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[#0B2453]">
                          {template.contractType}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-500">
                          {template.clauses.length} pasal
                        </span>
                      </div>
                      <div className="mt-1.5 text-sm font-extrabold text-[#0B2453] truncate">
                        {template.title}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        {template.contractNumber}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Disebarkan
                      </div>
                      <div className="text-lg font-extrabold text-[#0B2453] tabular-nums">
                        {assigned}
                      </div>
                    </div>
                  </div>

                  {template.notes && (
                    <p className="text-[11px] text-slate-600 line-clamp-2">{template.notes}</p>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openDistribute(template)}
                      className="h-9 px-3 rounded-xl bg-[#C69214] hover:bg-[#A6760B] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Sebarkan</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm(formFromTemplate(template))}
                      className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0B2453] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(template)}
                      className="h-9 w-9 rounded-xl border border-rose-200 bg-white hover:bg-rose-50 text-rose-700 inline-flex items-center justify-center cursor-pointer ml-auto"
                      aria-label={`Hapus template ${template.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {form && createPortal(
        <div className="fixed inset-0 z-50 bg-slate-900/50 p-3 sm:p-6 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="mx-auto max-w-3xl rounded-3xl bg-white/95 p-5 sm:p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#0B2453]">
                  {form.id ? 'Edit Template Kontrak' : 'Buat Template Kontrak'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Isi ini akan disalin ke kontrak karyawan saat template disebarkan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setForm(null)}
                className="h-9 w-9 rounded-xl border border-slate-200 hover:bg-slate-50 inline-flex items-center justify-center cursor-pointer"
                aria-label="Tutup editor template"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Nama Template
                </span>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={form.title}
                  onChange={(e) => setForm((prev) => (prev ? { ...prev, title: e.target.value } : prev))}
                  placeholder="mis. Template PKWT Karyawan Operasional"
                  className={inputClass}
                />
              </label>
              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Jenis Kontrak
                </span>
                <select
                  value={form.contractType}
                  onChange={(e) => {
                    const contractType = e.target.value as Employee['contractType'];
                    setForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            contractType,
                            introText:
                              contractType === 'PKO'
                                ? ''
                                : prev.introText.trim() || DEFAULT_INTRO,
                          }
                        : prev
                    );
                  }}
                  className={`${inputClass} font-semibold`}
                >
                  <option value="PKWT">PKWT</option>
                  <option value="PKO">PKO</option>
                  <option value="PKWTT">PKWTT</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Nomor Surat (dasar)
              </span>
              <input
                type="text"
                required
                maxLength={80}
                value={form.contractNumber}
                onChange={(e) =>
                  setForm((prev) => (prev ? { ...prev, contractNumber: e.target.value } : prev))
                }
                className={`${inputClass} font-mono`}
              />
              <span className="block text-[10px] text-slate-500">
                Saat disebarkan, NIK karyawan otomatis ditambahkan agar nomor tetap unik.
              </span>
            </label>

            {form.contractType === 'PKO' ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] font-semibold text-amber-900">
                PKO tidak memakai kalimat pembuka. PDF langsung menampilkan identitas
                Pihak Kedua setelah judul, sesuai dokumen operasional.
              </p>
            ) : (
              <label className="block space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Kalimat Pembuka
                </span>
                <textarea
                  required
                  rows={3}
                  maxLength={600}
                  value={form.introText}
                  onChange={(e) =>
                    setForm((prev) => (prev ? { ...prev, introText: e.target.value } : prev))
                  }
                  className={textareaClass}
                />
              </label>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Pasal-Pasal Perjanjian ({form.clauses.length})
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        !window.confirm(
                          'Ganti seluruh pasal dengan contoh PKO lengkap (18 pasal)?'
                        )
                      ) {
                        return;
                      }
                      setForm((prev) =>
                        prev
                          ? {
                              ...prev,
                              contractType: 'PKO',
                              introText: PKO_INTRO,
                              clauses: buildPkoSampleClauses(),
                            }
                          : prev
                      );
                    }}
                    className="h-8 px-2.5 rounded-lg border border-[#C69214] bg-[#FFFBEB] hover:bg-[#FCEEC5] text-[11px] font-bold text-[#0B2453] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Muat Contoh PKO
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) =>
                        prev ? { ...prev, clauses: [...prev.clauses, ''] } : prev
                      )
                    }
                    className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-[#0B2453] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Pasal
                  </button>
                </div>
              </div>
              <p className="text-[10px] text-slate-500 leading-relaxed">
                Format tiap pasal: <strong>baris pertama = judul pasal</strong> (boleh diawali nomor,
                mis. <code>4A. TARGET DAN PRODUKTIVITAS</code>), baris berikutnya = isi. Baris yang
                diawali angka otomatis menjadi poin bernomor.
              </p>
              <div className="space-y-2">
                {form.clauses.map((clause, index) => (
                  <div key={index} className="flex items-start gap-2">
                    <span className="mt-2.5 w-6 text-center text-[11px] font-bold text-slate-500">
                      {index + 1}.
                    </span>
                    <textarea
                      rows={4}
                      maxLength={4000}
                      value={clause}
                      onChange={(e) =>
                        setForm((prev) =>
                          prev
                            ? {
                                ...prev,
                                clauses: prev.clauses.map((item, idx) =>
                                  idx === index ? e.target.value : item
                                ),
                              }
                            : prev
                        )
                      }
                      className={textareaClass}
                      placeholder={'JUDUL PASAL\n1. Poin pertama...\n2. Poin kedua...'}
                    />
                    <button
                      type="button"
                      disabled={form.clauses.length <= 1}
                      onClick={() =>
                        setForm((prev) =>
                          prev
                            ? {
                                ...prev,
                                clauses: prev.clauses.filter((_, idx) => idx !== index),
                              }
                            : prev
                        )
                      }
                      className="mt-1 h-9 w-9 shrink-0 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      aria-label={`Hapus pasal ${index + 1}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Ketentuan Tambahan (opsional)
              </span>
              <textarea
                rows={2}
                maxLength={500}
                value={form.notes}
                onChange={(e) =>
                  setForm((prev) => (prev ? { ...prev, notes: e.target.value } : prev))
                }
                className={textareaClass}
              />
            </label>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setForm(null)}
                className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{saving ? 'Menyimpan...' : 'Simpan Template'}</span>
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {distributing && createPortal(
        <div className="fixed inset-0 z-50 bg-slate-900/50 p-3 sm:p-6 overflow-y-auto">
          <div className="mx-auto max-w-3xl rounded-3xl bg-white/95 p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-[#0B2453]">
                  Sebarkan “{distributing.title}”
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pilih karyawan penerima. Kontrak yang dokumen bertanda tangannya sudah diunggah
                  otomatis dilewati.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDistributing(null)}
                className="h-9 w-9 rounded-xl border border-slate-200 hover:bg-slate-50 inline-flex items-center justify-center cursor-pointer"
                aria-label="Tutup distribusi template"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={distributeSearch}
                  onChange={(e) => setDistributeSearch(e.target.value)}
                  placeholder="Cari nama, NIK, jabatan, atau divisi..."
                  className={`${inputClass} pl-9`}
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  setSelectedUids((prev) =>
                    selectableUids.every((uid) => prev.includes(uid))
                      ? prev.filter((uid) => !selectableUids.includes(uid))
                      : Array.from(new Set([...prev, ...selectableUids]))
                  )
                }
                className="h-10 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-[#0B2453] cursor-pointer whitespace-nowrap"
              >
                Pilih semua yang belum unggah dokumen
              </button>
            </div>

            <div className="rounded-2xl border border-slate-200 divide-y divide-slate-100 max-h-[48vh] overflow-y-auto">
              {filteredDistributionEmployees.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-slate-500">
                  Tidak ada karyawan yang cocok dengan pencarian.
                </div>
              ) : (
                filteredDistributionEmployees.map((emp) => {
                  const doc = employeeContracts[emp.uid];
                  const signed = Boolean(doc?.signedScanUrl);
                  const hasDoc = Boolean(doc);
                  return (
                    <label
                      key={emp.uid}
                      className={`flex items-center gap-3 px-4 py-2.5 ${
                        signed && !overwriteSigned
                          ? 'opacity-60'
                          : 'hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={selectedUids.includes(emp.uid)}
                        disabled={signed && !overwriteSigned}
                        onChange={() => toggleUid(emp.uid)}
                        className="h-4 w-4 accent-[#0B2453]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-extrabold text-[#0B2453] truncate">
                          {emp.name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {emp.nik} &bull; {emp.position} &bull; {emp.division}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        {signed ? (
                          overwriteSigned ? (
                            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-amber-700">
                              <AlertTriangle className="w-3 h-3" />
                              Dokumen akan dihapus
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold text-emerald-700">
                              <CheckCircle2 className="w-3 h-3" />
                              Dokumen sudah diunggah
                            </span>
                          )
                        ) : hasDoc ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700">
                            <Clock3 className="w-3 h-3" />
                            Akan ditimpa
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-500">Belum ada</span>
                        )}
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-900 space-y-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Menyebarkan template akan mengganti isi kontrak karyawan yang dokumennya belum
                  diunggah. Kontrak yang dokumennya sudah diunggah tidak diubah kecuali opsi di
                  bawah dicentang.
                </span>
              </div>
              <label className="flex items-start gap-2 font-bold cursor-pointer">
                <input
                  type="checkbox"
                  checked={overwriteSigned}
                  onChange={(e) => {
                    setOverwriteSigned(e.target.checked);
                    if (!e.target.checked) {
                      setSelectedUids((prev) =>
                        prev.filter((uid) => {
                          const emp = employees.find((item) => item.uid === uid);
                          return Boolean(emp) && !employeeContracts[uid]?.signedScanUrl;
                        })
                      );
                    }
                  }}
                  className="mt-0.5 h-4 w-4 accent-[#0B2453]"
                />
                <span>
                  Timpa kontrak yang dokumennya sudah diunggah dan hapus hasil pindaian lamanya
                  agar dokumen template baru dapat diunggah.
                </span>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <span className="text-xs font-bold text-slate-600 inline-flex items-center gap-1.5">
                <Users className="w-4 h-4" />
                {selectedUids.length} karyawan dipilih
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setDistributing(null)}
                  className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={distributeBusy || selectedUids.length === 0}
                  onClick={() => void handleDistribute()}
                  className="h-10 px-5 rounded-xl bg-[#C69214] hover:bg-[#A6760B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  <span>{distributeBusy ? 'Menyebarkan...' : 'Sebarkan Template'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
