import React, { useMemo, useState } from 'react';
import {
  Building2,
  Download,
  FileText,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Save,
  Settings2,
  ShieldAlert,
  Shirt,
  Trash2,
  Users,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import type {
  EmployeePayoutStatus,
  InvoiceAdditionalCharge,
  InvoicePeriodExtras,
  InvoiceSettings,
  Pph23Basis,
} from '../../types/hris';
import { EXCEL_MIME, buildInvoiceExcel, downloadTextFile } from '../../utils/exportUtils';
import {
  DEFAULT_INVOICE_SETTINGS,
  PAYOUT_STATUS_LABELS,
  buildRecentPayslipPeriods,
  calculateClientInvoice,
  formatRupiah,
  mergePayrollSettings,
  normalizeInvoiceCharges,
  resolvePayrollPeriodRange,
} from '../../utils/hrisLogic';

interface AdminInvoicePanelProps {
  onShowToast: (message: string) => void;
}

type InvoiceSubTab = 'ringkasan' | 'rincian' | 'pengaturan';

function parsePercentInput(raw: string, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, n / 100));
}

/**
 * Halaman Invoice Klien Outsourcing (Khusus Admin HRD):
 * - Ringkasan Invoice Resmi (INV IMUN) siap cetak PDF
 * - Rincian Tagihan Per Karyawan (INV PAYROLL) + kontrol BPJS Perusahaan, BPU, & Status Payout
 * - Pengaturan lengkap Identitas Vendor/Klien, Manajemen Fee %, PPN/DPP Nilai Lain, & PPh 23
 */
export function AdminInvoicePanel({ onShowToast }: AdminInvoicePanelProps) {
  const {
    currentUser,
    employees,
    attendance,
    overtimes,
    leaves,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    updatePayrollSettings,
    updateUserPayrollConfig,
    wibNow,
  } = useHris();

  const mergedPayroll = useMemo(() => mergePayrollSettings(payrollSettings), [payrollSettings]);
  const savedInv = mergedPayroll.invoiceSettings ?? DEFAULT_INVOICE_SETTINGS;

  const periods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month + 1, 24),
    [wibNow.year, wibNow.month]
  );
  const [selectedPeriodKey, setSelectedPeriodKey] = useState(periods[0].key);
  const selectedPeriod =
    periods.find((p) => p.key === selectedPeriodKey) ?? {
      key: wibNow.periodKey,
      label: wibNow.periodLabel,
    };

  const [subTab, setSubTab] = useState<InvoiceSubTab>('ringkasan');
  const [branchFilter, setBranchFilter] = useState<string>('ALL');

  // Form Pengaturan Invoice (hanya Admin)
  const [draftInv, setDraftInv] = useState<InvoiceSettings>(() => ({
    ...savedInv,
    invoiceDate: savedInv.invoiceDate || wibNow.fullIndonesianDate.split(', ').slice(1).join(', '),
  }));
  const [mgmtFeePct, setMgmtFeePct] = useState(String(Number((savedInv.managementFeeRate * 100).toFixed(2))));
  const [ppnPct, setPpnPct] = useState(String(Number((savedInv.ppnRate * 100).toFixed(2))));
  const [pph23Pct, setPph23Pct] = useState(String(Number((savedInv.pph23Rate * 100).toFixed(2))));
  const [empKesPct, setEmpKesPct] = useState(String(Number((savedInv.employerBpjsKesRate * 100).toFixed(2))));
  const [empTkPct, setEmpTkPct] = useState(String(Number((savedInv.employerBpjsTkRate * 100).toFixed(2))));
  const [savingSettings, setSavingSettings] = useState(false);

  const periodRange = useMemo(
    () => resolvePayrollPeriodRange(selectedPeriod.key, selectedPeriod.label, mergedPayroll),
    [selectedPeriod.key, selectedPeriod.label, mergedPayroll]
  );

  const invoiceSummary = useMemo(
    () =>
      calculateClientInvoice({
        employees,
        periodKey: selectedPeriod.key,
        periodLabel: selectedPeriod.label,
        attendance,
        overtimes,
        components: payslipComponents,
        payrollSettings: mergedPayroll,
        userPayrollConfigs,
        leaves,
      }),
    [
      employees,
      selectedPeriod.key,
      selectedPeriod.label,
      attendance,
      overtimes,
      leaves,
      payslipComponents,
      mergedPayroll,
      userPayrollConfigs,
    ]
  );

  const branches = useMemo(() => {
    const set = new Set<string>();
    invoiceSummary.lines.forEach((l) => {
      if (l.workBranch) set.add(l.workBranch);
    });
    return Array.from(set).sort();
  }, [invoiceSummary.lines]);

  const visibleLines = useMemo(() => {
    if (branchFilter === 'ALL') return invoiceSummary.lines;
    return invoiceSummary.lines.filter((l) => l.workBranch === branchFilter);
  }, [invoiceSummary.lines, branchFilter]);

  if (!currentUser || currentUser.role !== 'hrd') return null;

  // Nota tambahan (mis. peminjaman seragam) hanya berlaku untuk periode invoice yang sedang dipilih.
  const draftExtras: InvoicePeriodExtras = draftInv.periodExtras?.[selectedPeriodKey] ?? {
    charges: [],
    note: '',
  };
  const draftChargeTotal = draftExtras.charges.reduce(
    (sum, c) => sum + Math.round((Number(c.qty) || 0) * (Number(c.unitPrice) || 0)),
    0
  );

  const setDraftExtras = (next: InvoicePeriodExtras) => {
    setDraftInv((prev) => {
      const periodExtras = { ...(prev.periodExtras ?? {}) };
      // Baris kosong tetap disimpan di draft (agar bisa diisi); penyaringan nilai dilakukan saat simpan.
      if (next.charges.length === 0 && !next.note.trim()) {
        delete periodExtras[selectedPeriodKey];
      } else {
        periodExtras[selectedPeriodKey] = next;
      }
      return { ...prev, periodExtras };
    });
  };

  const handleAddChargeRow = () => {
    setDraftExtras({
      ...draftExtras,
      charges: [
        ...draftExtras.charges,
        {
          id: `chg_${Date.now()}_${draftExtras.charges.length + 1}`,
          description: '',
          qty: 1,
          unit: 'pcs',
          unitPrice: 0,
        },
      ],
    });
  };

  const handleUpdateChargeRow = (id: string, patch: Partial<InvoiceAdditionalCharge>) => {
    setDraftExtras({
      ...draftExtras,
      charges: draftExtras.charges.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const handleRemoveChargeRow = (id: string) => {
    setDraftExtras({ ...draftExtras, charges: draftExtras.charges.filter((c) => c.id !== id) });
  };

  const handleSaveInvoiceSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingSettings) return;
    setSavingSettings(true);
    const periodExtras: Record<string, InvoicePeriodExtras> = {};
    for (const [key, extras] of Object.entries(draftInv.periodExtras ?? {})) {
      const charges = normalizeInvoiceCharges(extras?.charges).map(
        ({ id, description, qty, unit, unitPrice }) => ({ id, description, qty, unit, unitPrice })
      );
      const note = String(extras?.note ?? '').trim();
      if (charges.length > 0 || note) periodExtras[key] = { charges, note };
    }
    const nextInv: InvoiceSettings = {
      ...draftInv,
      periodExtras,
      managementFeeRate: parsePercentInput(mgmtFeePct, savedInv.managementFeeRate),
      ppnRate: parsePercentInput(ppnPct, savedInv.ppnRate),
      pph23Rate: parsePercentInput(pph23Pct, savedInv.pph23Rate),
      employerBpjsKesRate: parsePercentInput(empKesPct, savedInv.employerBpjsKesRate),
      employerBpjsTkRate: parsePercentInput(empTkPct, savedInv.employerBpjsTkRate),
      dppRatioNumerator: Math.max(1, Math.round(Number(draftInv.dppRatioNumerator) || 11)),
      dppRatioDenominator: Math.max(1, Math.round(Number(draftInv.dppRatioDenominator) || 12)),
    };
    const res = await updatePayrollSettings({ invoiceSettings: nextInv });
    setSavingSettings(false);
    if (!res.ok) {
      onShowToast(res.error ?? 'Gagal menyimpan pengaturan invoice.');
      return;
    }
    setDraftInv(nextInv);
    onShowToast('Pengaturan Invoice, Nota Tambahan & Pajak Klien berhasil disimpan.');
  };

  const handleResetNexaDefaults = () => {
    setDraftInv({ ...DEFAULT_INVOICE_SETTINGS, periodExtras: draftInv.periodExtras });
    setMgmtFeePct('8');
    setPpnPct('12');
    setPph23Pct('2');
    setEmpKesPct('4');
    setEmpTkPct('6.24');
    onShowToast(
      'Form diisi ulang dengan Template Project Nexa (Titan); nota tambahan tiap periode dibiarkan tetap. Klik Simpan untuk menerapkan.'
    );
  };

  const handleExportInvoiceExcel = () => {
    const xml = buildInvoiceExcel(invoiceSummary);
    const invNo = (invoiceSummary.settings.invoiceNumber || 'INVOICE').replace(/[^a-zA-Z0-9_-]/g, '');
    const file = `invoice-${invNo}-${selectedPeriod.key}.xls`;
    downloadTextFile(file, xml, EXCEL_MIME);
    onShowToast(`Excel Invoice 3 Sheet (INV IMUN, INV PAYROLL, Saltab BPJS) diunduh: ${file}`);
  };

  const s = invoiceSummary.settings;
  const mgmtPctLabel = Number((s.managementFeeRate * 100).toFixed(2));
  const ppnPctLabel = Number((s.ppnRate * 100).toFixed(2));
  const pph23PctLabel = Number((s.pph23Rate * 100).toFixed(2));

  return (
    <div className="space-y-5">
      {/* Header & KPI Ringkasan */}
      <section className="no-print rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
              <Receipt className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                  Invoice Tagihan Klien Outsourcing
                </h2>
                <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-[#0B2453] text-[#F4CE6A]">
                  Khusus Admin HRD
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Periode aktif: <strong className="text-[#0B2453]">{periodRange.rangeLabel}</strong> ({periodRange.standardSixDayWorkDays} hari kerja 6 HK) &bull; Mode:{' '}
                <strong>{mergedPayroll.periodMode === 'cutoff' ? `Cut-Off Tgl ${mergedPayroll.cutoffStartDay ?? 18}` : 'Bulan Kalender'}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Pilih periode invoice"
              value={selectedPeriod.key}
              onChange={(e) => setSelectedPeriodKey(e.target.value)}
              className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
            >
              {periods.map((p) => (
                <option key={p.key} value={p.key}>
                  Periode: {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={handleExportInvoiceExcel}
              className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs hover:brightness-105 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Export Excel Invoice</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak / PDF</span>
            </button>
          </div>
        </div>

        {/* 4 Kartu KPI Tagihan */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#FFF8E6] border border-[#F3D88B] p-3.5 col-span-2 lg:col-span-1">
            <div className="text-[11px] font-bold text-[#9B710D]">
              Grand Total Tagihan Klien
            </div>
            <div className="mt-1 text-xl sm:text-2xl font-extrabold font-mono text-[#9B710D] tabular-nums truncate">
              {formatRupiah(invoiceSummary.grandTotal)}
            </div>
            <div className="text-[11px] text-[#9B710D]/80 mt-0.5">
              {invoiceSummary.lines.length} tenaga kerja ditagihkan
              {invoiceSummary.totalAdditionalCharges > 0 &&
                ` • Nota tambahan ${formatRupiah(invoiceSummary.totalAdditionalCharges)}`}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Biaya TK + BPJS Perusahaan
            </div>
            <div className="mt-1 text-base sm:text-xl font-extrabold font-mono text-[#0B2453] tabular-nums truncate">
              {formatRupiah(invoiceSummary.totalBiayaTenagaKerja)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Ops {formatRupiah(invoiceSummary.totalOperationalCost)} + BPJS{' '}
              {formatRupiah(invoiceSummary.totalEmployerBpjsKes + invoiceSummary.totalEmployerBpjsTk)}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Management Fee ({mgmtPctLabel}%)
            </div>
            <div className="mt-1 text-base sm:text-xl font-extrabold font-mono text-emerald-700 tabular-nums truncate">
              +{formatRupiah(invoiceSummary.managementFee)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Subtotal TK + Fee: {formatRupiah(invoiceSummary.subtotalBiayaTenagaKerja)}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">
              Pajak (+PPN {ppnPctLabel}% / −PPh23 {pph23PctLabel}%)
            </div>
            <div className="mt-1 text-base sm:text-xl font-extrabold font-mono text-[#0B2453] tabular-nums truncate">
              +{formatRupiah(invoiceSummary.ppnAmount - invoiceSummary.pph23Amount)}
            </div>
            <div className="text-[10px] text-slate-500 mt-0.5">
              Transfer Karyawan: {formatRupiah(invoiceSummary.totalEmployeeNetPay)}
            </div>
          </div>
        </div>

        {/* Sub-tab Switcher */}
        <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-100 p-1">
          {(
            [
              { id: 'ringkasan', label: 'Ringkasan Invoice (INV IMUN)', icon: <FileText className="w-3.5 h-3.5" /> },
              { id: 'rincian', label: `Rincian Karyawan (${invoiceSummary.lines.length})`, icon: <Users className="w-3.5 h-3.5" /> },
              { id: 'pengaturan', label: 'Pengaturan Invoice & Pajak', icon: <Settings2 className="w-3.5 h-3.5" /> },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`h-10 rounded-xl px-2.5 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                subTab === t.id
                  ? 'bg-[#0B2453] text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#0B2453]'
              }`}
            >
              {t.icon}
              <span className="truncate">{t.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* TAB 1: RINGKASAN INVOICE RESMI (INV IMUN) */}
      {subTab === 'ringkasan' && (
        <section className="rounded-3xl bg-white p-6 sm:p-8 shadow-xs border border-slate-200/80 space-y-6 print:rounded-none print:border-0 print:shadow-none print:p-0">
          {/* Header Surat Invoice */}
          <div className="flex flex-col md:flex-row print:flex-row justify-between gap-6 border-b-2 border-[#0B2453] pb-5">
            <div className="space-y-1 text-xs text-slate-600 max-w-md">
              <div className="text-lg font-extrabold text-[#0B2453]">{s.vendorName}</div>
              <p>{s.vendorAddress}</p>
              <p>
                {s.vendorEmail} &bull; {s.vendorPhone}
              </p>
              <p className="font-mono font-semibold text-slate-700">NPWP/ID: {s.vendorNpwp}</p>
            </div>

            <div className="space-y-2 md:text-right print:text-right shrink-0">
              <div className="text-2xl font-extrabold tracking-widest text-[#0B2453]">INVOICE</div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs md:text-right print:text-right">
                <span className="text-slate-500 font-semibold">Nomor Invoice</span>
                <span className="font-mono font-bold text-[#0B2453]">{s.invoiceNumber || '-'}</span>
                <span className="text-slate-500 font-semibold">Tanggal Invoice</span>
                <span className="font-bold text-slate-800">{s.invoiceDate || wibNow.fullIndonesianDate}</span>
                <span className="text-slate-500 font-semibold">Term of Payment</span>
                <span className="font-bold text-slate-800">{s.termOfPayment || '-'}</span>
                <span className="text-slate-500 font-semibold">Job No / PKS</span>
                <span className="font-bold text-slate-800">{s.jobNumber || '-'}</span>
              </div>
            </div>
          </div>

          {/* Tagihan Kepada */}
          <div className="rounded-2xl bg-[#F8FAFD] border border-slate-200/80 p-4 text-xs space-y-1">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#9B710D]">
              Tagihan Kepada
            </div>
            <div className="text-sm font-extrabold text-[#0B2453]">{s.clientName}</div>
            <div className="font-semibold text-slate-700">{s.clientAttn}</div>
            <div className="text-slate-600">{s.clientAddress}</div>
            <div className="font-mono text-slate-600">NPWP: {s.clientNpwp}</div>
          </div>

          {/* Tabel Deskripsi Tagihan */}
          <div className="overflow-x-auto print:overflow-visible rounded-2xl border border-slate-200">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="bg-[#0B2453] text-white">
                  <th className="py-3 px-4 font-bold">DESKRIPSI</th>
                  <th className="py-3 px-4 font-bold text-right whitespace-nowrap">JUMLAH</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr>
                  <td className="py-3 px-4">
                    <div className="font-bold text-[#0B2453]">
                      Biaya Operasional Tenaga Kerja Periode {invoiceSummary.periodRangeLabel}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {invoiceSummary.lines.length} personel &bull; Biaya Operasional ({formatRupiah(invoiceSummary.totalOperationalCost)})
                      {invoiceSummary.totalEmployerBpjsKes + invoiceSummary.totalEmployerBpjsTk > 0 &&
                        ` + BPJS Perusahaan Kes ${Number((s.employerBpjsKesRate * 100).toFixed(2))}% & TK ${Number((s.employerBpjsTkRate * 100).toFixed(2))}% (${formatRupiah(invoiceSummary.totalEmployerBpjsKes + invoiceSummary.totalEmployerBpjsTk)})`}
                      {invoiceSummary.totalBpuInInvoice > 0 &&
                        ` + BPU (${formatRupiah(invoiceSummary.totalBpuInInvoice)})`}
                    </div>
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatRupiah(invoiceSummary.totalBiayaTenagaKerja)}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 px-4 font-bold text-[#0B2453]">
                    Manajemen Fee ({mgmtPctLabel}%)
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                    {formatRupiah(invoiceSummary.managementFee)}
                  </td>
                </tr>
                {invoiceSummary.additionalCharges.map((charge) => (
                  <tr key={charge.id}>
                    <td className="py-3 px-4">
                      <div className="font-bold text-[#0B2453]">{charge.description}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {charge.qty}
                        {charge.unit ? ` ${charge.unit}` : ' unit'} × {formatRupiah(charge.unitPrice)} &bull;
                        Nota tambahan non-payroll
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 whitespace-nowrap">
                      {formatRupiah(charge.amount)}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50/80">
                  <td className="py-2.5 px-4 text-right font-extrabold text-[#0B2453]">
                    Subtotal Tagihan
                    {invoiceSummary.totalAdditionalCharges > 0 && ' (Termasuk Nota Tambahan)'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-extrabold text-[#0B2453] whitespace-nowrap">
                    {formatRupiah(invoiceSummary.subtotalTagihan)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 text-right text-slate-600 font-semibold">
                    {s.useDppNilaiLain
                      ? `DPP Nilai Lain (${s.dppRatioNumerator}/${s.dppRatioDenominator} × Manajemen Fee)`
                      : 'DPP (100% Manajemen Fee)'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-semibold text-slate-700 whitespace-nowrap">
                    {formatRupiah(invoiceSummary.dppNilaiLain)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 text-right text-emerald-700 font-bold">
                    PPN {ppnPctLabel}% (+)
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-700 whitespace-nowrap">
                    +{formatRupiah(invoiceSummary.ppnAmount)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-4 text-right text-rose-700 font-bold">
                    PPh 23 {pph23PctLabel}% (dari {s.pph23Basis === 'subtotal' ? 'Subtotal' : 'Manajemen Fee'}) (−)
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono font-bold text-rose-700 whitespace-nowrap">
                    −{formatRupiah(invoiceSummary.pph23Amount)}
                  </td>
                </tr>
                <tr className="bg-gradient-to-r from-[#0B2453] to-[#163A7A] text-white">
                  <td className="py-3.5 px-4 text-right font-extrabold uppercase tracking-wide">
                    Grand Total Tagihan
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono text-lg font-extrabold text-[#F5D36C] whitespace-nowrap">
                    {formatRupiah(invoiceSummary.grandTotal)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {invoiceSummary.additionalNote && (
            <div className="rounded-2xl bg-[#F8FAFD] border border-slate-200/80 px-4 py-3 text-xs text-slate-700 break-inside-avoid">
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#9B710D]">
                Catatan Nota Tambahan
              </div>
              <p className="mt-1 whitespace-pre-line">{invoiceSummary.additionalNote}</p>
            </div>
          )}

          {invoiceSummary.totalBpuSeparate > 0 && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Catatan Saltab BPJS BPU: Terdapat premi BPU terpisah sebesar{' '}
                <strong className="font-mono">{formatRupiah(invoiceSummary.totalBpuSeparate)}</strong>{' '}
                yang belum digabung ke Invoice Utama (sesuai opsi pemisahan Saltab BPJS; bisa
                diekspor di sheet <strong>Saltab BPJS</strong> atau digabungkan di Pengaturan Invoice).
              </span>
            </div>
          )}

          {/* Blok Tanda Tangan */}
          <div className="pt-6 flex justify-end break-inside-avoid">
            <div className="text-center space-y-14 min-w-[200px]">
              <div className="text-xs text-slate-600">
                <div>Hormat Kami,</div>
                <div className="font-extrabold text-[#0B2453] mt-0.5">{s.vendorName}</div>
              </div>
              <div className="text-xs">
                <div className="font-extrabold text-[#0B2453] underline">{s.vendorSignatoryName}</div>
                <div className="text-slate-500">{s.vendorSignatoryTitle}</div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 2: RINCIAN PER KARYAWAN (INV PAYROLL) */}
      {subTab === 'rincian' && (
        <div className="space-y-5">
          <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-[#0B2453]">
                  Rincian Biaya Jasa Tenaga Kerja Per Karyawan (INV PAYROLL)
                </h3>
                <p className="text-xs text-slate-500">
                  Ubah status pencairan, aktifkan BPJS Perusahaan (4% Kes + 6,24% TK), atau atur BPU langsung di tabel ini.
                </p>
              </div>
              <select
                aria-label="Filter cabang invoice"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="no-print h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453]"
              >
                <option value="ALL">Semua Cabang ({invoiceSummary.lines.length})</option>
                {branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            {visibleLines.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                Belum ada karyawan yang masuk daftar penagihan invoice pada periode ini.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[1040px] text-left text-xs">
                  <thead>
                    <tr className="bg-[#F8FAFD] border-b border-slate-200 text-[#0B2453]">
                      <th className="py-2.5 px-3 font-extrabold">No</th>
                      <th className="py-2.5 px-3 font-extrabold">Karyawan &amp; Jabatan</th>
                      <th className="py-2.5 px-3 font-extrabold">Cabang</th>
                      <th className="py-2.5 px-3 font-extrabold">Status Payout</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">HK</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">Biaya Ops (Bruto)</th>
                      <th className="py-2.5 px-3 font-extrabold text-center">BPJS Perush.</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">BPJS Kes + TK</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">BPU</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">Total Biaya TK</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">Mgmt Fee ({mgmtPctLabel}%)</th>
                      <th className="py-2.5 px-3 font-extrabold text-right">Total Tagihan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleLines.map((line, idx) => {
                      const emp = line.employee;
                      const cfg = userPayrollConfigs[emp.uid];
                      return (
                        <tr key={emp.uid} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                          <td className="py-2.5 px-3">
                            <div className="font-bold text-[#0B2453]">{emp.name}</div>
                            <div className="text-[11px] text-slate-500">
                              {emp.position} &bull; {emp.nik}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-700">{line.workBranch}</td>
                          <td className="py-2.5 px-3">
                            <select
                              aria-label={`Status payout ${emp.name}`}
                              value={line.payoutStatus}
                              onChange={(e) => {
                                const nextStatus = e.target.value as EmployeePayoutStatus;
                                if (
                                  (nextStatus === 'resign_hold' || nextStatus === 'batal_join') &&
                                  !window.confirm(
                                    `Ubah status ${emp.name} menjadi "${nextStatus}"? Slip periode ini akan menjadi Rp 0 dan karyawan keluar dari invoice.`
                                  )
                                ) {
                                  e.target.value = line.payoutStatus;
                                  return;
                                }
                                void updateUserPayrollConfig(emp.uid, {
                                  workDaysTarget: cfg?.workDaysTarget ?? 0,
                                  payoutStatus: nextStatus,
                                }).then((res) => {
                                  if (res.ok) {
                                    onShowToast(`Status ${emp.name} diperbarui.`);
                                    return;
                                  }
                                  // Kembalikan pilihan ke status lama supaya UI tidak menampilkan
                                  // perubahan yang gagal tersimpan.
                                  e.target.value = line.payoutStatus;
                                  onShowToast(res.error ?? `Gagal memperbarui status ${emp.name}.`);
                                });
                              }}
                              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-bold text-[#0B2453]"
                            >
                              <option value="active">Aktif</option>
                              <option value="resign_paid">Resign — Dicairkan</option>
                              <option value="resign_hold">Resign — Hold</option>
                              <option value="batal_join">Batal Join</option>
                            </select>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {line.slip.attendanceDays}/{line.slip.workDaysTarget}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                            {formatRupiah(line.operationalCost)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                void updateUserPayrollConfig(emp.uid, {
                                  workDaysTarget: cfg?.workDaysTarget ?? 0,
                                  employerBpjsActive: !line.employerBpjsActive,
                                }).then(() =>
                                  onShowToast(
                                    `BPJS Perusahaan ${emp.name} ${!line.employerBpjsActive ? 'diaktifkan' : 'dinonaktifkan'}.`
                                  )
                                )
                              }
                              className={`h-7 px-2.5 rounded-full text-[10px] font-extrabold border cursor-pointer ${
                                line.employerBpjsActive
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-slate-100 text-slate-500 border-slate-200'
                              }`}
                            >
                              {line.employerBpjsActive ? 'Aktif' : 'Nonaktif'}
                            </button>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                            {formatRupiah(line.employerBpjsKes + line.employerBpjsTk)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-700 tabular-nums">
                            {formatRupiah(line.bpjsBpu)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-[#0B2453] tabular-nums">
                            {formatRupiah(line.totalEmployeeCost)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-700 tabular-nums">
                            {formatRupiah(line.managementFee)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-extrabold text-[#0B2453] tabular-nums">
                            {formatRupiah(line.totalBeforeTax)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#EEF3FA] border-t-2 border-[#0B2453] font-extrabold text-[#0B2453]">
                      <td colSpan={5} className="py-3 px-3 text-right">
                        TOTAL SELURUH BARIS ({invoiceSummary.lines.length} Personel)
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatRupiah(invoiceSummary.totalOperationalCost)}
                      </td>
                      <td />
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatRupiah(
                          invoiceSummary.totalEmployerBpjsKes + invoiceSummary.totalEmployerBpjsTk
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatRupiah(
                          invoiceSummary.totalBpuInInvoice + invoiceSummary.totalBpuSeparate
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatRupiah(invoiceSummary.totalBiayaTenagaKerja)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-emerald-700 tabular-nums">
                        {formatRupiah(invoiceSummary.managementFee)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {formatRupiah(invoiceSummary.subtotalBiayaTenagaKerja)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {/* Karyawan yang Dikecualikan (Hold / Batal Join) */}
          {invoiceSummary.excludedEmployees.length > 0 && (
            <section className="rounded-3xl bg-white p-5 border border-amber-200/80 shadow-xs space-y-3">
              <h4 className="text-sm font-extrabold text-[#0B2453] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                <span>
                  Karyawan Tidak Masuk Tagihan / Hold ({invoiceSummary.excludedEmployees.length})
                </span>
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {invoiceSummary.excludedEmployees.map(({ employee, payoutStatus, reason }) => {
                  const cfg = userPayrollConfigs[employee.uid];
                  return (
                    <div
                      key={employee.uid}
                      className="rounded-2xl bg-amber-50/70 border border-amber-200 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <div className="font-bold text-[#0B2453]">{employee.name}</div>
                        <div className="text-[11px] text-amber-900">
                          {employee.position} &bull; {reason}
                        </div>
                      </div>
                      <select
                        aria-label={`Ubah status ${employee.name}`}
                        value={payoutStatus}
                        onChange={(e) => {
                          const nextStatus = e.target.value as EmployeePayoutStatus;
                          void updateUserPayrollConfig(employee.uid, {
                            workDaysTarget: cfg?.workDaysTarget ?? 0,
                            payoutStatus: nextStatus,
                            // Pertahankan pilihan "dikecualikan dari invoice" milik HRD;
                            // jangan paksa karyawan kembali ke tagihan klien.
                            includeInInvoice: cfg?.includeInInvoice !== false,
                          }).then((res) => {
                            if (res.ok) {
                              onShowToast(
                                `Status ${employee.name} diubah ke ${PAYOUT_STATUS_LABELS[nextStatus]}.`
                              );
                              return;
                            }
                            e.target.value = payoutStatus;
                            onShowToast(res.error ?? `Gagal mengubah status ${employee.name}.`);
                          });
                        }}
                        className="h-8 rounded-lg border border-amber-300 bg-white px-2 text-[11px] font-bold text-[#0B2453]"
                      >
                        <option value="active">Aktifkan (Cairkan)</option>
                        <option value="resign_paid">Resign — Dicairkan</option>
                        <option value="resign_hold">Resign — Hold</option>
                        <option value="batal_join">Batal Join</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 3: PENGATURAN INVOICE, PAJAK & BPJS PERUSAHAAN */}
      {subTab === 'pengaturan' && (
        <form onSubmit={handleSaveInvoiceSettings} className="space-y-5">
          <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#C69214]" />
                <h3 className="text-base font-extrabold text-[#0B2453]">
                  Identitas Vendor (Pihak Kedua) &amp; Klien (Pihak Pertama)
                </h3>
              </div>
              <button
                type="button"
                onClick={handleResetNexaDefaults}
                className="h-9 px-3 rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Isi Template Project Nexa</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Vendor */}
              <div className="space-y-3 rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-4">
                <div className="text-xs font-extrabold uppercase tracking-wide text-[#0B2453]">
                  Data Perusahaan Outsourcing (Vendor)
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600">Nama Perusahaan</span>
                  <input
                    type="text"
                    value={draftInv.vendorName}
                    onChange={(e) => setDraftInv((p) => ({ ...p, vendorName: e.target.value }))}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600">Alamat Perusahaan</span>
                  <textarea
                    rows={2}
                    value={draftInv.vendorAddress}
                    onChange={(e) => setDraftInv((p) => ({ ...p, vendorAddress: e.target.value }))}
                    className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Email</span>
                    <input
                      type="text"
                      value={draftInv.vendorEmail}
                      onChange={(e) => setDraftInv((p) => ({ ...p, vendorEmail: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Telepon</span>
                    <input
                      type="text"
                      value={draftInv.vendorPhone}
                      onChange={(e) => setDraftInv((p) => ({ ...p, vendorPhone: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">NPWP/ID</span>
                    <input
                      type="text"
                      value={draftInv.vendorNpwp}
                      onChange={(e) => setDraftInv((p) => ({ ...p, vendorNpwp: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-mono"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Penandatangan</span>
                    <input
                      type="text"
                      value={draftInv.vendorSignatoryName}
                      onChange={(e) =>
                        setDraftInv((p) => ({ ...p, vendorSignatoryName: e.target.value }))
                      }
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Jabatan</span>
                    <input
                      type="text"
                      value={draftInv.vendorSignatoryTitle}
                      onChange={(e) =>
                        setDraftInv((p) => ({ ...p, vendorSignatoryTitle: e.target.value }))
                      }
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                    />
                  </label>
                </div>
              </div>

              {/* Client & Header Invoice */}
              <div className="space-y-3 rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-4">
                <div className="text-xs font-extrabold uppercase tracking-wide text-[#0B2453]">
                  Data Klien &amp; Dokumen Invoice
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Nama Klien</span>
                    <input
                      type="text"
                      value={draftInv.clientName}
                      onChange={(e) => setDraftInv((p) => ({ ...p, clientName: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Attn</span>
                    <input
                      type="text"
                      value={draftInv.clientAttn}
                      onChange={(e) => setDraftInv((p) => ({ ...p, clientAttn: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600">Alamat Klien</span>
                  <input
                    type="text"
                    value={draftInv.clientAddress}
                    onChange={(e) => setDraftInv((p) => ({ ...p, clientAddress: e.target.value }))}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">NPWP Klien</span>
                    <input
                      type="text"
                      value={draftInv.clientNpwp}
                      onChange={(e) => setDraftInv((p) => ({ ...p, clientNpwp: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Nomor Invoice</span>
                    <input
                      type="text"
                      value={draftInv.invoiceNumber}
                      onChange={(e) => setDraftInv((p) => ({ ...p, invoiceNumber: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Tanggal Invoice</span>
                    <input
                      type="text"
                      placeholder="mis. 18 September 2026"
                      value={draftInv.invoiceDate}
                      onChange={(e) => setDraftInv((p) => ({ ...p, invoiceDate: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-bold text-slate-600">Term of Payment</span>
                    <input
                      type="text"
                      value={draftInv.termOfPayment}
                      onChange={(e) => setDraftInv((p) => ({ ...p, termOfPayment: e.target.value }))}
                      className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] font-bold text-slate-600">Job No / Nomor PKS</span>
                  <input
                    type="text"
                    value={draftInv.jobNumber}
                    onChange={(e) => setDraftInv((p) => ({ ...p, jobNumber: e.target.value }))}
                    className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                  />
                </label>
              </div>
            </div>
          </section>

          {/* Nota Tambahan Non-Payroll per Periode (mis. peminjaman seragam) */}
          <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-start gap-2">
                <Shirt className="w-4 h-4 text-[#C69214] mt-0.5" />
                <div>
                  <h3 className="text-base font-extrabold text-[#0B2453]">
                    Nota Tambahan Periode {selectedPeriod.label}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Tagihan non-payroll, mis. <strong>peminjaman seragam</strong> oleh perusahaan klien. Baris
                    di sini hanya masuk ke invoice periode <strong>{selectedPeriod.key}</strong>, tanpa
                    Management Fee, tetapi ikut Subtotal Tagihan, DPP/PPN, dan PPh 23 bila basisnya Subtotal.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleAddChargeRow}
                className="h-9 px-3 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#F4CE6A]" />
                <span>Tambah Baris Nota</span>
              </button>
            </div>

            {draftExtras.charges.length === 0 ? (
              <p className="text-xs text-slate-500">
                Belum ada nota tambahan untuk periode ini. Klik <strong>Tambah Baris Nota</strong> bila
                perusahaan klien meminjam seragam atau ada tagihan non-payroll lain.
              </p>
            ) : (
              <div className="space-y-2">
                {draftExtras.charges.map((charge, idx) => (
                  <div
                    key={charge.id}
                    className="rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3 grid grid-cols-2 sm:grid-cols-12 gap-2 items-end"
                  >
                    <label className="col-span-2 sm:col-span-4 block space-y-1">
                      <span className="text-[11px] font-bold text-slate-600">Deskripsi Baris {idx + 1}</span>
                      <input
                        type="text"
                        placeholder="mis. Peminjaman Seragam (Sewa)"
                        value={charge.description}
                        onChange={(e) => handleUpdateChargeRow(charge.id, { description: e.target.value })}
                        className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold"
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-bold text-slate-600">Qty</span>
                      <input
                        type="number"
                        min={0}
                        step={0.01}
                        value={charge.qty}
                        onChange={(e) =>
                          handleUpdateChargeRow(charge.id, { qty: Number(e.target.value) || 0 })
                        }
                        className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold"
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-bold text-slate-600">Satuan</span>
                      <input
                        type="text"
                        placeholder="pcs"
                        value={charge.unit}
                        onChange={(e) => handleUpdateChargeRow(charge.id, { unit: e.target.value })}
                        className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs"
                      />
                    </label>
                    <label className="block space-y-1 sm:col-span-2">
                      <span className="text-[11px] font-bold text-slate-600">Harga Satuan (Rp)</span>
                      <input
                        type="number"
                        min={0}
                        step={1000}
                        value={charge.unitPrice}
                        onChange={(e) =>
                          handleUpdateChargeRow(charge.id, { unitPrice: Number(e.target.value) || 0 })
                        }
                        className="w-full h-9 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold"
                      />
                    </label>
                    <div className="sm:col-span-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold text-slate-500">Subtotal</div>
                        <div className="font-mono text-xs font-extrabold text-[#0B2453] truncate">
                          {formatRupiah(
                            Math.round((Number(charge.qty) || 0) * (Number(charge.unitPrice) || 0))
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveChargeRow(charge.id)}
                        aria-label={`Hapus baris nota ${idx + 1}`}
                        className="h-9 w-9 shrink-0 grid place-items-center rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
                <div className="rounded-2xl bg-[#EEF3FA] border border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#0B2453]">
                    Total Nota Tambahan ({draftExtras.charges.length} baris)
                  </span>
                  <span className="font-mono font-extrabold text-[#0B2453]">
                    {formatRupiah(draftChargeTotal)}
                  </span>
                </div>
              </div>
            )}

            <label className="block space-y-1">
              <span className="text-[11px] font-bold text-slate-600">
                Catatan Nota Tambahan (opsional, ikut tercetak di invoice)
              </span>
              <textarea
                rows={2}
                value={draftExtras.note}
                onChange={(e) => setDraftExtras({ ...draftExtras, note: e.target.value })}
                placeholder="mis. Seragam dipinjam 12 pcs sejak 1 November 2026 dan wajib dikembalikan paling lambat 30 November 2026."
                className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs"
              />
            </label>
          </section>

          {/* Tarif Fee, Pajak & BPJS Perusahaan */}
          <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
            <h3 className="text-base font-extrabold text-[#0B2453] border-b border-slate-100 pb-3">
              Tarif Management Fee, Pajak (PPN &amp; PPh 23) &amp; BPJS Perusahaan
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Mgmt Fee (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={mgmtFeePct}
                  onChange={(e) => setMgmtFeePct(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">PPN (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={ppnPct}
                  onChange={(e) => setPpnPct(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">PPh 23 (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.1}
                  value={pph23Pct}
                  onChange={(e) => setPph23Pct(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">Basis PPh 23</span>
                <select
                  value={draftInv.pph23Basis}
                  onChange={(e) =>
                    setDraftInv((p) => ({ ...p, pph23Basis: e.target.value as Pph23Basis }))
                  }
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-2 text-xs font-bold"
                >
                  <option value="managementFee">Dari Management Fee</option>
                  <option value="subtotal">Dari Subtotal Tagihan</option>
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">BPJS Kes Perush. (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={empKesPct}
                  onChange={(e) => setEmpKesPct(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] font-bold text-slate-600">BPJS TK Perush. (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.01}
                  value={empTkPct}
                  onChange={(e) => setEmpTkPct(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 px-3 text-xs font-mono font-bold"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftInv.useDppNilaiLain}
                  onChange={(e) =>
                    setDraftInv((p) => ({ ...p, useDppNilaiLain: e.target.checked }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[#0B2453]"
                />
                <div className="text-xs">
                  <div className="font-bold text-[#0B2453]">
                    Gunakan DPP Nilai Lain (Rasio {draftInv.dppRatioNumerator}/{draftInv.dppRatioDenominator})
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Sesuai PMK 131/2024: PPN 12% × (11/12 × Management Fee) = 11% efektif dari Management Fee.
                  </div>
                </div>
              </label>

              <label className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-[#F9FBFE] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draftInv.includeBpuInMainInvoice}
                  onChange={(e) =>
                    setDraftInv((p) => ({ ...p, includeBpuInMainInvoice: e.target.checked }))
                  }
                  className="mt-0.5 w-4 h-4 accent-[#0B2453]"
                />
                <div className="text-xs">
                  <div className="font-bold text-[#0B2453]">
                    Gabungkan Premi BPU DSE ke Invoice Utama
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Jika tidak dicentang, premi BPU dipisah ke sheet Rekap Saltab BPJS (sesuai template Excel).
                  </div>
                </div>
              </label>
            </div>

            <div className="pt-2 flex justify-end border-t border-slate-100">
              <button
                type="submit"
                disabled={savingSettings}
                className="h-10 px-5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4 text-[#F4CE6A]" />
                <span>{savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan Invoice'}</span>
              </button>
            </div>
          </section>
        </form>
      )}
    </div>
  );
}
