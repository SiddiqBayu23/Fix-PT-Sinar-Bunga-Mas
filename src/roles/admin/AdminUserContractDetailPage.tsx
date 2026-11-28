import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  FileBadge2,
  PenTool,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import {
  ROLE_LABELS,
  type Division,
  type Employee,
  type EmployeeContractDocument,
  type HrdEditableEmployeeFields,
  type ShiftCode,
} from '../../types/hris';
import {
  addMonthsToIsoDate,
  buildDefaultContractDocument,
  contractRemainingDays,
  contractTypeFullLabel,
  defaultShiftForDivision,
  formatRupiah,
  formatThousands,
  isShiftAllowedForDivision,
  isValidIsoDateString,
  resolveDivisionShiftRule,
  shiftTemplateName,
} from '../../utils/hrisLogic';

interface AdminUserContractDetailPageProps {
  employee: Employee;
  employees: Employee[];
  onSelectEmployee: (uid: string) => void;
  onBack: () => void;
  onShowToast: (message: string) => void;
}

interface ContractFormState {
  name: string;
  position: string;
  division: Division;
  shiftCode: ShiftCode;
  contractType: Employee['contractType'];
  joinDate: string;
  contractEnd: string;
  baseSalary: string;
  positionAllowance: string;
  mealTransportAllowance: string;
  leaveQuota: string;
  contractSigned: boolean;
  contractSignedAt: string;
  contractNumber: string;
  introText: string;
  clauses: string[];
  notes: string;
}

function buildInitialContractForm(
  emp: Employee,
  savedDoc?: EmployeeContractDocument
): ContractFormState {
  const doc = savedDoc ?? buildDefaultContractDocument(emp);
  return {
    name: emp.name,
    position: emp.position,
    division: emp.division,
    shiftCode: emp.shiftCode,
    contractType: emp.contractType,
    joinDate: emp.joinDate,
    contractEnd: emp.contractEnd,
    baseSalary: String(emp.baseSalary ?? 0),
    positionAllowance: String(emp.positionAllowance ?? 0),
    mealTransportAllowance: String(emp.mealTransportAllowance ?? 0),
    leaveQuota: String(emp.leaveQuota ?? 12),
    contractSigned: Boolean(emp.contractSigned),
    contractSignedAt: emp.contractSignedAt ?? '',
    contractNumber: doc.contractNumber,
    introText: doc.introText,
    clauses: [...doc.clauses],
    notes: doc.notes ?? '',
  };
}

function parseMoney(raw: string, max: number): number {
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return 0;
  const n = Math.round(Number(digits));
  return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0;
}

const inputClass =
  'w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800 focus:border-[#0B2453] focus:outline-none';
const selectClass = `${inputClass} font-semibold`;

/**
 * Halaman Editor PKO / PKWT per Karyawan (Admin HRD):
 * Mengedit jenis kontrak, masa berlaku, penempatan, gaji pokok/tunjangan,
 * hak cuti tahunan, serta status tanda tangan digital + pratinjau dokumen.
 */
export function AdminUserContractDetailPage({
  employee,
  employees,
  onSelectEmployee,
  onBack,
  onShowToast,
}: AdminUserContractDetailPageProps) {
  const {
    divisions,
    divisionShiftRules,
    employeeContracts,
    saveEmployeeContractDocument,
    shiftTemplateFor,
    updateEmployeeProfile,
    wibNow,
  } = useHris();

  const savedContractDoc = employeeContracts[employee.uid];
  const [form, setForm] = useState<ContractFormState>(() =>
    buildInitialContractForm(employee, savedContractDoc)
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(buildInitialContractForm(employee, savedContractDoc));
  }, [employee, savedContractDoc]);
  const divisionOptions = useMemo(() => {
    const list = [...divisions];
    if (!list.includes(form.division)) list.unshift(form.division);
    return list;
  }, [divisions, form.division]);

  const allowedShiftCodes = useMemo(
    () => resolveDivisionShiftRule(form.division, divisionShiftRules).allowedShiftCodes,
    [form.division, divisionShiftRules]
  );

  const sortedEmployees = useMemo(
    () => [...employees].sort((a, b) => a.name.localeCompare(b.name)),
    [employees]
  );

  const baseSalaryNum = parseMoney(form.baseSalary, 500_000_000);
  const positionAllowanceNum = parseMoney(form.positionAllowance, 200_000_000);
  const mealAllowanceNum = parseMoney(form.mealTransportAllowance, 100_000_000);
  const leaveQuotaNum = Math.min(60, Math.max(0, Math.trunc(Number(form.leaveQuota || '0')) || 0));

  const remainingDays = useMemo(
    () => contractRemainingDays(form.contractEnd, wibNow.isoDate),
    [form.contractEnd, wibNow.isoDate]
  );

  const baseDoc = useMemo(
    () => savedContractDoc ?? buildDefaultContractDocument(employee),
    [savedContractDoc, employee]
  );

  const isProfileDirty =
    form.name.trim() !== employee.name ||
    form.position.trim() !== employee.position ||
    form.division !== employee.division ||
    form.shiftCode !== employee.shiftCode ||
    form.contractType !== employee.contractType ||
    form.joinDate !== employee.joinDate ||
    form.contractEnd !== employee.contractEnd ||
    baseSalaryNum !== employee.baseSalary ||
    positionAllowanceNum !== employee.positionAllowance ||
    mealAllowanceNum !== employee.mealTransportAllowance ||
    leaveQuotaNum !== (employee.leaveQuota ?? 12) ||
    form.contractSigned !== Boolean(employee.contractSigned) ||
    form.contractSignedAt.trim() !== (employee.contractSignedAt ?? '');

  const isContractDocDirty =
    form.contractNumber.trim() !== baseDoc.contractNumber ||
    form.introText.trim() !== baseDoc.introText ||
    form.notes.trim() !== (baseDoc.notes ?? '') ||
    form.clauses.length !== baseDoc.clauses.length ||
    form.clauses.some((clause, idx) => clause.trim() !== (baseDoc.clauses[idx] ?? ''));

  const isDirty = isProfileDirty || isContractDocDirty;
  const handleDivisionChange = (nextDivision: Division) => {
    setForm((prev) => {
      const nextShift = isShiftAllowedForDivision(nextDivision, prev.shiftCode, divisionShiftRules)
        ? prev.shiftCode
        : defaultShiftForDivision(nextDivision, divisionShiftRules);
      return { ...prev, division: nextDivision, shiftCode: nextShift };
    });
  };

  const handleApplyDurationPreset = (months: number) => {
    const baseDate = isValidIsoDateString(form.joinDate) ? form.joinDate : wibNow.isoDate;
    setForm((prev) => ({
      ...prev,
      joinDate: baseDate,
      contractEnd: addMonthsToIsoDate(baseDate, months),
    }));
  };

  const handleResetSignature = () => {
    setForm((prev) => ({
      ...prev,
      contractSigned: false,
      contractSignedAt: '',
    }));
  };

  const handleMarkSigned = () => {
    const defaultStamp = `${wibNow.isoDate} ${wibNow.timeShort} WIB`;
    setForm((prev) => ({
      ...prev,
      contractSigned: true,
      contractSignedAt: prev.contractSignedAt.trim() || defaultStamp,
    }));
  };

  const handleResetForm = () => {
    setForm(buildInitialContractForm(employee, savedContractDoc));
  };

  const handleResetClausesToDefault = () => {
    const regenerated = buildDefaultContractDocument({
      nik: employee.nik,
      contractType: form.contractType,
      baseSalary: baseSalaryNum,
      leaveQuota: leaveQuotaNum,
    });
    setForm((prev) => ({
      ...prev,
      contractNumber: regenerated.contractNumber,
      introText: regenerated.introText,
      clauses: regenerated.clauses,
      notes: regenerated.notes,
    }));
  };
  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving) return;

    const cleanName = form.name.trim();
    const cleanPosition = form.position.trim();
    if (cleanName.length < 2) {
      onShowToast('Nama lengkap karyawan minimal 2 karakter.');
      return;
    }
    if (cleanPosition.length < 2) {
      onShowToast('Jabatan minimal 2 karakter.');
      return;
    }
    if (!isValidIsoDateString(form.joinDate) || !isValidIsoDateString(form.contractEnd)) {
      onShowToast('Tanggal mulai dan berakhir kontrak wajib diisi (format YYYY-MM-DD).');
      return;
    }
    if (form.contractEnd < form.joinDate) {
      onShowToast('Tanggal berakhir kontrak tidak boleh lebih awal dari tanggal mulai.');
      return;
    }

    const rawQuota = Math.trunc(Number(form.leaveQuota || '0'));
    if (!Number.isFinite(rawQuota) || rawQuota < 0 || rawQuota > 60) {
      onShowToast('Hak cuti tahunan harus antara 0 sampai 60 hari.');
      return;
    }

    if (employee.role === 'hrd' && form.division !== 'HRD') {
      onShowToast('Akun dengan peran Admin HRD harus berada di divisi HRD.');
      return;
    }

    const next: Partial<HrdEditableEmployeeFields> = {};
    if (cleanName !== employee.name) next.name = cleanName;
    if (cleanPosition !== employee.position) next.position = cleanPosition;
    if (form.division !== employee.division) next.division = form.division;
    if (form.shiftCode !== employee.shiftCode) next.shiftCode = form.shiftCode;
    if (form.contractType !== employee.contractType) next.contractType = form.contractType;
    if (form.joinDate !== employee.joinDate) next.joinDate = form.joinDate;
    if (form.contractEnd !== employee.contractEnd) next.contractEnd = form.contractEnd;
    if (baseSalaryNum !== employee.baseSalary) next.baseSalary = baseSalaryNum;
    if (positionAllowanceNum !== employee.positionAllowance) {
      next.positionAllowance = positionAllowanceNum;
    }
    if (mealAllowanceNum !== employee.mealTransportAllowance) {
      next.mealTransportAllowance = mealAllowanceNum;
    }
    if (rawQuota !== (employee.leaveQuota ?? 12)) next.leaveQuota = rawQuota;

    const signedAtClean = form.contractSigned
      ? form.contractSignedAt.trim() || `${wibNow.isoDate} ${wibNow.timeShort} WIB`
      : '';
    if (form.contractSigned !== Boolean(employee.contractSigned)) {
      next.contractSigned = form.contractSigned;
      next.contractSignedAt = signedAtClean;
    } else if (signedAtClean !== (employee.contractSignedAt ?? '')) {
      next.contractSignedAt = signedAtClean;
    }

    const cleanNumber = form.contractNumber.trim();
    const cleanIntro = form.introText.trim();
    const cleanClauses = form.clauses.map((c) => c.trim()).filter((c) => c.length > 0);
    if (cleanNumber.length < 3) {
      onShowToast('Nomor surat perjanjian minimal 3 karakter.');
      return;
    }
    if (cleanIntro.length < 5) {
      onShowToast('Kalimat pembuka perjanjian minimal 5 karakter.');
      return;
    }
    if (cleanClauses.length === 0 || cleanClauses.some((c) => c.length < 5)) {
      onShowToast('Setiap pasal perjanjian minimal 5 karakter (minimal 1 pasal).');
      return;
    }

    if (Object.keys(next).length === 0 && !isContractDocDirty) {
      onShowToast('Tidak ada perubahan PKO/PKWT untuk disimpan.');
      return;
    }

    setSaving(true);
    try {
      let syncedSchedules = 0;
      if (Object.keys(next).length > 0) {
        const res = await updateEmployeeProfile(employee.uid, next);
        syncedSchedules = res.syncedSchedules;
      }
      let localOnly = false;
      if (isContractDocDirty) {
        const docRes = await saveEmployeeContractDocument(employee.uid, {
          contractNumber: cleanNumber,
          introText: cleanIntro,
          clauses: cleanClauses,
          notes: form.notes.trim(),
        });
        if (!docRes.ok) {
          onShowToast(docRes.error ?? 'Gagal menyimpan teks perjanjian.');
          return;
        }
        localOnly = Boolean(docRes.localOnly);
      }
      onShowToast(
        `Perjanjian ${next.contractType ?? form.contractType} untuk ${cleanName} berhasil disimpan.${
          syncedSchedules > 0 ? ` ${syncedSchedules} jadwal harian ikut disesuaikan.` : ''
        }${localOnly ? ' (Teks perjanjian tersimpan lokal; deploy firestore.rules untuk sinkronisasi antar perangkat.)' : ''}`
      );
    } catch {
      onShowToast('Gagal menyimpan perubahan PKO/PKWT. Periksa koneksi atau izin Firestore.');
    } finally {
      setSaving(false);
    }
  };

  const previewShift = shiftTemplateFor(form.shiftCode, form.division);

  return (
    <div className="space-y-5">
      {/* Top Header Bar */}
      <section className="no-print rounded-3xl bg-[#0B2453] text-white p-4 sm:p-6 shadow-sm border-b-4 border-[#C69214]">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Kembali ke daftar PKO/PKWT"
              className="h-10 w-10 shrink-0 rounded-xl bg-white/10 hover:bg-white/20 inline-flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <EmployeeAvatar
              name={employee.name}
              photoUrl={employee.photoUrl}
              className="w-14 h-14 shrink-0"
              textClassName="text-base"
            />
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#F3CA62]">
                Editor Kontrak PKO / PKWT Per-User
              </div>
              <h2 className="text-lg sm:text-xl font-extrabold truncate">{employee.name}</h2>
              <p className="text-xs text-white/75 truncate">
                {employee.nik} &bull; {employee.position} ({employee.division}) &bull;{' '}
                {ROLE_LABELS[employee.role]}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-white">
                  {form.contractType}
                </span>
                <span
                  className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                    form.contractSigned
                      ? 'bg-emerald-400/15 border-emerald-300/40 text-emerald-100'
                      : 'bg-amber-400/15 border-amber-300/40 text-amber-100'
                  }`}
                >
                  {form.contractSigned ? 'TTD Digital Tercatat' : 'Belum TTD Digital'}
                </span>
                {remainingDays !== null && (
                  <span
                    className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                      remainingDays < 0
                        ? 'bg-rose-400/20 border-rose-300/40 text-rose-100'
                        : remainingDays <= 30
                          ? 'bg-amber-400/20 border-amber-300/40 text-amber-100'
                          : 'bg-sky-400/15 border-sky-300/40 text-sky-100'
                    }`}
                  >
                    {remainingDays < 0
                      ? `Berakhir ${Math.abs(remainingDays)} hr lalu`
                      : remainingDays === 0
                        ? 'Berakhir hari ini'
                        : `Sisa ${remainingDays} hari`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Pindah karyawan untuk edit PKO/PKWT"
              value={employee.uid}
              onChange={(e) => onSelectEmployee(e.target.value)}
              className="h-10 max-w-[230px] rounded-xl border border-white/25 bg-white/10 px-3 text-xs font-bold text-white focus:outline-none"
            >
              {sortedEmployees.map((emp) => (
                <option key={emp.uid} value={emp.uid} className="text-slate-900">
                  {emp.name} ({emp.contractType})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 px-3.5 rounded-xl border border-white/25 bg-white/10 hover:bg-white/20 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak</span>
            </button>

            <button
              type="button"
              disabled={saving || !isDirty}
              onClick={() => void handleSave()}
              className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#D4A424] to-[#B6810C] hover:brightness-105 text-[#0A1E46] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan'}</span>
            </button>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Left: Form Edit PKO/PKWT */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="no-print xl:col-span-6 space-y-4"
        >
          {/* Section 1: Jenis & Masa Berlaku Kontrak */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <FileBadge2 className="w-4 h-4 text-[#C69214]" />
                <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                  Jenis &amp; Masa Berlaku Kontrak
                </h3>
              </div>
              {isDirty && (
                <button
                  type="button"
                  onClick={handleResetForm}
                  className="text-[11px] font-bold text-slate-500 hover:text-[#0B2453] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Form</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['PKWT', 'PKO', 'PKWTT'] as const).map((type) => {
                const selected = form.contractType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, contractType: type }))}
                    className={`h-12 rounded-2xl border-2 px-3 text-xs font-extrabold transition-all cursor-pointer flex flex-col items-center justify-center ${
                      selected
                        ? 'border-[#C69214] bg-[#FFFBEB] text-[#0B2453] shadow-2xs'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    <span>{type}</span>
                    <span className="text-[10px] font-semibold opacity-75">
                      {type === 'PKO'
                        ? 'Operasional'
                        : type === 'PKWT'
                          ? 'Waktu Tertentu'
                          : 'Karyawan Tetap'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Tanggal Mulai Kontrak
                </span>
                <input
                  type="date"
                  required
                  value={form.joinDate}
                  onChange={(e) => setForm((prev) => ({ ...prev, joinDate: e.target.value }))}
                  className={`${inputClass} font-mono font-bold`}
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Tanggal Berakhir Kontrak
                </span>
                <input
                  type="date"
                  required
                  min={form.joinDate || undefined}
                  value={form.contractEnd}
                  onChange={(e) => setForm((prev) => ({ ...prev, contractEnd: e.target.value }))}
                  className={`${inputClass} font-mono font-bold`}
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-slate-500">Preset durasi:</span>
              {[
                { label: '+6 Bulan', months: 6 },
                { label: '+1 Tahun', months: 12 },
                { label: '+2 Tahun', months: 24 },
              ].map((preset) => (
                <button
                  key={preset.months}
                  type="button"
                  onClick={() => handleApplyDurationPreset(preset.months)}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-[#F8FAFD] hover:border-[#C69214] hover:bg-[#FFFBEB] text-[11px] font-bold text-[#0B2453] cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {form.contractType === 'PKWTT' && (
              <p className="text-[11px] text-slate-500">
                Untuk PKWTT (karyawan tetap), isi tanggal berakhir dengan tanggal evaluasi tahunan atau
                batas administratif (format YYYY-MM-DD).
              </p>
            )}
          </section>

          {/* Section 2: Identitas & Penempatan Kontrak */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
            <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453] pb-2 border-b border-slate-100">
              Identitas &amp; Penempatan di Dokumen Kontrak
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Nama Lengkap
                </span>
                <input
                  type="text"
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  className={inputClass}
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Jabatan / Posisi
                </span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={form.position}
                  onChange={(e) => setForm((prev) => ({ ...prev, position: e.target.value }))}
                  className={inputClass}
                />
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Divisi Penempatan
                </span>
                <select
                  value={form.division}
                  onChange={(e) => handleDivisionChange(e.target.value as Division)}
                  className={selectClass}
                >
                  {divisionOptions.map((div) => (
                    <option key={div} value={div}>
                      {div}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Shift Penempatan
                </span>
                <select
                  value={form.shiftCode}
                  onChange={(e) => setForm((prev) => ({ ...prev, shiftCode: e.target.value as ShiftCode }))}
                  className={selectClass}
                >
                  {allowedShiftCodes.map((code) => (
                    <option key={code} value={code}>
                      {shiftTemplateName(code)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          {/* Section 3: Kompensasi & Hak Cuti dalam Pasal Kontrak */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
            <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453] pb-2 border-b border-slate-100">
              Kompensasi &amp; Hak Cuti (Pasal 2 &amp; 3)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Gaji Pokok Bulanan (Pasal 2)
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(form.baseSalary)}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      baseSalary: e.target.value.replace(/[^0-9]/g, ''),
                    }))
                  }
                  className={`${inputClass} font-mono font-bold`}
                />
                <span className="block text-[10px] text-slate-500">{formatRupiah(baseSalaryNum)}</span>
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Hak Cuti Tahunan (Pasal 3)
                </span>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={form.leaveQuota}
                  onChange={(e) => setForm((prev) => ({ ...prev, leaveQuota: e.target.value }))}
                  className={`${inputClass} font-mono font-bold`}
                />
                <span className="block text-[10px] text-slate-500">0 sampai 60 hari kerja / tahun</span>
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Tunjangan Jabatan
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(form.positionAllowance)}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      positionAllowance: e.target.value.replace(/[^0-9]/g, ''),
                    }))
                  }
                  className={`${inputClass} font-mono font-bold`}
                />
                <span className="block text-[10px] text-slate-500">
                  {formatRupiah(positionAllowanceNum)}
                </span>
              </label>

              <label className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Uang Makan &amp; Transport
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatThousands(form.mealTransportAllowance)}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      mealTransportAllowance: e.target.value.replace(/[^0-9]/g, ''),
                    }))
                  }
                  className={`${inputClass} font-mono font-bold`}
                />
                <span className="block text-[10px] text-slate-500">
                  {formatRupiah(mealAllowanceNum)}
                </span>
              </label>
            </div>
          </section>

          {/* Section 4: Status Tanda Tangan Digital */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
            <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453] pb-2 border-b border-slate-100">
              Status Tanda Tangan Digital
            </h3>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                {form.contractSigned ? (
                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Sudah TTD Digital ({form.contractSignedAt || 'Tercatat'})</span>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-amber-700">
                    <ShieldAlert className="w-4 h-4" />
                    <span>Belum TTD Digital (menunggu tanda tangan karyawan)</span>
                  </div>
                )}
                <p className="text-[11px] text-slate-500 mt-1">
                  Reset TTD bila kontrak diperbarui agar karyawan menandatangani ulang dokumen terbaru.
                </p>
              </div>

              {form.contractSigned ? (
                <button
                  type="button"
                  onClick={handleResetSignature}
                  className="h-9 px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset TTD</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleMarkSigned}
                  className="h-9 px-3 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  <span>Tandai Sudah TTD</span>
                </button>
              )}
            </div>

            {form.contractSigned && (
              <label className="block space-y-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Waktu Tanda Tangan Tercatat
                </span>
                <input
                  type="text"
                  maxLength={40}
                  value={form.contractSignedAt}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, contractSignedAt: e.target.value }))
                  }
                  placeholder="mis. 2026-11-27 09:30 WIB"
                  className={`${inputClass} font-mono`}
                />
              </label>
            )}
          </section>

          {/* Section 5: Isi Perjanjian Kerja (Nomor Surat, Pembuka, Pasal-Pasal) */}
          <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                Isi Perjanjian &amp; Pasal-Pasal Kontrak
              </h3>
              <button
                type="button"
                onClick={handleResetClausesToDefault}
                className="text-[11px] font-bold text-[#0B2453] hover:text-[#C69214] inline-flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Muat Template Bawaan</span>
              </button>
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Nomor Surat Perjanjian
              </span>
              <input
                type="text"
                required
                maxLength={80}
                value={form.contractNumber}
                onChange={(e) => setForm((prev) => ({ ...prev, contractNumber: e.target.value }))}
                className={`${inputClass} font-mono`}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Kalimat Pembuka Perjanjian
              </span>
              <textarea
                rows={2}
                required
                maxLength={600}
                value={form.introText}
                onChange={(e) => setForm((prev) => ({ ...prev, introText: e.target.value }))}
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-800 focus:border-[#0B2453] focus:outline-none"
              />
            </label>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                  Pasal / Poin Perjanjian ({form.clauses.length}/15)
                </span>
                {form.clauses.length < 15 && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        clauses: [...prev.clauses, 'Ketentuan tambahan kesepakatan kerja...'],
                      }))
                    }
                    className="h-8 px-2.5 rounded-lg border border-slate-200 bg-[#F8FAFD] hover:border-[#C69214] text-[11px] font-bold text-[#0B2453] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Pasal</span>
                  </button>
                )}
              </div>

              {form.clauses.map((clause, index) => (
                <div key={index} className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-[#0B2453]">
                      Pasal {index + 1}
                    </span>
                    {form.clauses.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            clauses: prev.clauses.filter((_, idx) => idx !== index),
                          }))
                        }
                        className="text-[11px] font-bold text-rose-600 hover:text-rose-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Hapus</span>
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    maxLength={1000}
                    value={clause}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        clauses: prev.clauses.map((c, idx) => (idx === index ? e.target.value : c)),
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs sm:text-sm text-slate-800 focus:border-[#0B2453] focus:outline-none"
                  />
                </div>
              ))}
            </div>

            <label className="block space-y-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Catatan / Ketentuan Tambahan (Opsional)
              </span>
              <textarea
                rows={2}
                maxLength={500}
                value={form.notes}
                onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
                placeholder="Tambahkan catatan khusus bila diperlukan..."
                className="w-full rounded-xl border border-slate-300 bg-white p-3 text-sm text-slate-800 focus:border-[#0B2453] focus:outline-none"
              />
            </label>
          </section>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onBack}
              className="h-11 px-4 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
            >
              Kembali ke Daftar
            </button>
            <button
              type="submit"
              disabled={saving || !isDirty}
              className="h-11 px-5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Simpan Perubahan PKO/PKWT'}</span>
            </button>
          </div>
        </form>

        {/* Right: Live Preview Dokumen PKO / PKWT */}
        <section className="xl:col-span-6 rounded-3xl bg-white p-5 sm:p-7 shadow-[0_6px_24px_rgba(11,36,83,0.06)] border border-slate-200/70 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
            <div>
              <span className="no-print inline-block text-[10px] font-extrabold uppercase tracking-wider text-[#C69214]">
                Pratinjau Dokumen Karyawan (Real-Time)
              </span>
              <h3 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Dokumen Perjanjian Kerja ({form.contractType})
              </h3>
              <p className="text-xs text-slate-500">{form.contractNumber}</p>
            </div>
            {isDirty && (
              <span className="no-print text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 shrink-0">
                Draft belum disimpan
              </span>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-[#FAFBFD] p-5 space-y-4 text-xs sm:text-sm text-slate-700 leading-relaxed">
            <div className="text-center pb-3 border-b border-slate-200">
              <div className="text-sm sm:text-base font-extrabold text-[#0B2453]">
                {contractTypeFullLabel(form.contractType)}
              </div>
              <div className="text-xs font-semibold text-[#9A6F0B]">
                PT SINAR BUNGA MAS — ONE STOP BUSINESS SERVICES
              </div>
            </div>

            <p>{form.introText}</p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white rounded-xl border border-slate-200 p-4 text-xs">
              <div>
                <span className="text-slate-500">Nama Lengkap:</span>{' '}
                <strong className="text-[#0B2453]">{form.name || employee.name}</strong>
              </div>
              <div>
                <span className="text-slate-500">NIK / ID Karyawan:</span>{' '}
                <strong className="font-mono text-[#0B2453]">{employee.nik}</strong>
              </div>
              <div>
                <span className="text-slate-500">Email Akun:</span>{' '}
                <strong className="text-[#0B2453]">{employee.email}</strong>
              </div>
              <div>
                <span className="text-slate-500">Jabatan / Divisi:</span>{' '}
                <strong className="text-[#0B2453]">
                  {form.position || employee.position} — {form.division}
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Shift Penempatan:</span>{' '}
                <strong className="text-[#0B2453]">{previewShift.label}</strong>
              </div>
              <div>
                <span className="text-slate-500">Masa Kontrak:</span>{' '}
                <strong className="font-mono text-[#0B2453]">
                  {form.joinDate} s/d {form.contractEnd}
                </strong>
              </div>
            </div>

            <ol className="list-decimal pl-5 space-y-1.5 text-xs sm:text-sm">
              {form.clauses.map((clause, index) => (
                <li key={index}>{clause}</li>
              ))}
            </ol>

            {form.notes.trim() && (
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600">
                <strong className="text-[#0B2453]">Ketentuan Tambahan:</strong> {form.notes}
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-[#0B2453]">Status Tanda Tangan Digital</div>
                {form.contractSigned ? (
                  <div className="mt-1 inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      Telah Ditandatangani secara elektronik ({form.contractSignedAt || 'Tercatat'})
                    </span>
                  </div>
                ) : (
                  <div className="mt-1 text-xs font-bold text-amber-700">
                    Menunggu tanda tangan elektronik karyawan.
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
