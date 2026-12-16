import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, ChevronDown, Download, Info, Search, ShieldAlert } from 'lucide-react';
import type {
  AttendanceRecord,
  Employee,
  LeaveRequest,
  OvertimeRequest,
  PayrollSettings,
  PayslipComponent,
  PtkpStatus,
  UserPayrollConfig,
  WibComponents,
} from '../../types/hris';
import { useHris } from '../../context/HrisContext';
import { INDONESIAN_MONTHS, formatNominal, formatRupiah, percentLabel } from '../../utils/hrisLogic';
import { EXCEL_MIME, buildPph21GapExcel, downloadTextFile } from '../../utils/exportUtils';
import {
  APP_DATA_NOTES,
  APP_DATA_REQUIREMENTS,
  DATA_GAP_LABELS,
  checkEmployeeData,
  summarizeGaps,
} from '../../utils/pph21DataCheck';
import {
  PTKP_ANNUAL,
  TER_BRACKETS,
  type TerCategory,
} from '../../utils/pph21';
import {
  CELL,
  CELL_CENTER,
  CELL_FROZEN,
  CELL_FROZEN_NAME,
  FOOT,
  HEAD_CENTER,
  HEAD_EDGE,
  HEAD_FROZEN_NAME,
  HEAD_FROZEN_NO,
  HEAD_GROUP,
  HEAD_LEFT,
  HEAD_RIGHT,
  ROW_TONE,
  ROW_TONE_FORMER,
  footCell,
  moneyCell,
} from './kertasKerjaTableStyles';
import {
  buildKertasKerjaBulananRows,
  buildKertasKerjaPph21Rows,
  buildKertasKerjaTahunanRows,
  summarizeKertasKerjaBulanan,
  summarizeKertasKerjaPph21,
  summarizeKertasKerjaTahunan,
  type KertasKerjaPph21Row,
  type KertasKerjaTahunanRow,
} from '../../utils/pph21KertasKerja';
import {
  columnsForScope,
  renderKertasKerjaExport,
  type KertasKerjaExportRow,
} from '../../utils/kertasKerjaExport';
import {
  KertasKerjaPph21ExportDialog,
  type KertasKerjaExportConfig,
  type KertasKerjaExportPeriod,
} from './KertasKerjaPph21ExportDialog';
import { AnnualRecapTable, MonthlyRecapTable } from './KertasKerjaPph21RecapTables';
import { loadPeriodIncomes } from '../../utils/periodIncomeStore';
import type { EmployeePeriodIncome } from '../../types/hris';

/**
 * Kertas Kerja PPh 21 (halaman HRD).
 *
 * Seluruh angka dihitung dari data aplikasi saat halaman dibuka:
 * karyawan + profil (PTKP, NPWP), absensi & lembur periode terpilih, komponen
 * slip per karyawan, serta pengaturan payroll global/per user. Rumusnya sama
 * dengan Slip Gaji (`calculatePayslip`), jadi PPh 21 di sini identik dengan
 * potongan pada slip periode yang sama.
 */

const ALL = 'SEMUA';

/** Penghasilan periodik 12 bulan satu tahun (kunci `YYYY-MM`) untuk rekap/ekspor setahun. */
async function loadYearPeriodIncomes(year: number): Promise<Record<string, EmployeePeriodIncome[]>> {
  const entries = await Promise.all(
    INDONESIAN_MONTHS.map(async (_name, index) => {
      const key = `${year}-${String(index + 1).padStart(2, '0')}`;
      try {
        return [key, await loadPeriodIncomes(key)] as const;
      } catch {
        return [key, [] as EmployeePeriodIncome[]] as const;
      }
    })
  );
  return Object.fromEntries(entries);
}

/** Filter bersama untuk ketiga tampilan (detail, rekap bulanan, rekap setahun). */
function matchesRowFilters(
  emp: Employee,
  ptkp: PtkpStatus,
  ter: TerCategory,
  query: string,
  terFilter: TerCategory | typeof ALL,
  ptkpFilter: PtkpStatus | typeof ALL
): boolean {
  if (terFilter !== ALL && ter !== terFilter) return false;
  if (ptkpFilter !== ALL && ptkp !== ptkpFilter) return false;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    emp.name.toLowerCase().includes(needle) ||
    emp.nik.toLowerCase().includes(needle) ||
    emp.position.toLowerCase().includes(needle) ||
    emp.division.toLowerCase().includes(needle)
  );
}

const TER_CATEGORIES: TerCategory[] = ['TER A', 'TER B', 'TER C'];

export interface KertasKerjaPph21ViewProps {
  employees: Employee[];
  attendance: AttendanceRecord[];
  overtimes: OvertimeRequest[];
  payslipComponents: PayslipComponent[];
  payrollSettings: PayrollSettings;
  userPayrollConfigs: Record<string, UserPayrollConfig>;
  wibNow: WibComponents;
  /** Izin/cuti karyawan: cuti berbayar menambah hari dibayar pada baris PPh 21. */
  leaves: LeaveRequest[];
}

/** Halaman HRD "Kertas Kerja PPh 21": perhitungan PPh 21 dari data aplikasi. */
export function KertasKerjaPph21Panel() {
  const {
    employees,
    attendance,
    overtimes,
    payslipComponents,
    payrollSettings,
    userPayrollConfigs,
    wibNow,
    leaves,
  } = useHris();
  return (
    <KertasKerjaPph21View
      employees={employees}
      attendance={attendance}
      overtimes={overtimes}
      payslipComponents={payslipComponents}
      payrollSettings={payrollSettings}
      userPayrollConfigs={userPayrollConfigs}
      wibNow={wibNow}
      leaves={leaves}
    />
  );
}

/** Isi halaman; data aplikasi diterima lewat prop agar bisa dirender dengan data uji. */
export function KertasKerjaPph21View({
  employees,
  attendance,
  overtimes,
  payslipComponents,
  payrollSettings,
  userPayrollConfigs,
  wibNow,
  leaves,
}: KertasKerjaPph21ViewProps) {
  /**
   * Mode tampilan: rekap bulanan (format 1721), total setahun penuh, atau tabel
   * detail lama (proyeksi setahun, BPJS rinci, take home).
   */
  const [viewMode, setViewMode] = useState<'bulanan' | 'tahunan' | 'detail'>('bulanan');
  const [search, setSearch] = useState('');
  const [terFilter, setTerFilter] = useState<TerCategory | typeof ALL>(ALL);
  const [ptkpFilter, setPtkpFilter] = useState<PtkpStatus | typeof ALL>(ALL);
  const [showReference, setShowReference] = useState(false);
  const [showDataCheck, setShowDataCheck] = useState(true);

  // Periode dipilih lewat tahun + tombol bulan, sehingga riwayat gaji beberapa
  // tahun ke belakang tetap bisa dibuka tanpa daftar dropdown yang terbatas.
  const [periodYear, setPeriodYear] = useState(wibNow.year);
  const [periodMonth, setPeriodMonth] = useState(wibNow.month + 1);
  const [yearInput, setYearInput] = useState(String(wibNow.year));
  const period = useMemo(
    () => ({
      key: `${periodYear}-${String(periodMonth).padStart(2, '0')}`,
      label: `${INDONESIAN_MONTHS[periodMonth - 1]} ${periodYear}`,
    }),
    [periodYear, periodMonth]
  );
  const viewModes: Array<{ id: 'bulanan' | 'tahunan' | 'detail'; label: string; hint: string }> = [
    { id: 'bulanan', label: 'Rekap Bulanan', hint: `Seluruh karyawan — ${period.label}` },
    { id: 'tahunan', label: 'Total Setahun', hint: `Total 1 tahun penuh — ${periodYear}` },
    { id: 'detail', label: 'Detail Proyeksi', hint: 'Tabel rinci + proyeksi setahun' },
  ];

  const handleYearInput = (raw: string) => {
    setYearInput(raw);
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) setPeriodYear(parsed);
  };
  const [periodIncomes, setPeriodIncomes] = useState<EmployeePeriodIncome[]>([]);

  // Penghasilan periodik (THR/bonus/insentif) dimuat dari tabel employee_period_incomes
  // setiap kali periode berganti; kegagalan baca tidak menghalangi sisa halaman.
  useEffect(() => {
    let active = true;
    loadPeriodIncomes(period.key)
      .then((rows) => {
        if (active) setPeriodIncomes(rows);
      })
      .catch(() => {
        if (active) setPeriodIncomes([]);
      });
    return () => {
      active = false;
    };
  }, [period.key]);

  const rows = useMemo(
    () =>
      buildKertasKerjaPph21Rows({
        employees,
        attendance,
        overtimes,
        payslipComponents,
        payrollSettings,
        userPayrollConfigs,
        leaves,
        periodIncomes,
        periodKey: period.key,
        periodLabel: period.label,
      }),
    [
      employees,
      period.key,
      period.label,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodIncomes,
    ]
  );

  const dataCheck = useMemo(() => {
    const gaps = employees
      .map((emp) => ({ emp, gaps: checkEmployeeData(emp) }))
      .filter((item) => item.gaps.length > 0)
      .sort(
        (a, b) => b.gaps.length - a.gaps.length || a.emp.name.localeCompare(b.emp.name)
      );
    return {
      rows: gaps,
      summary: summarizeGaps(employees),
      checked: employees.length,
      total: gaps.length,
    };
  }, [employees]);

  const handleDownloadGaps = () =>
    downloadTextFile(
      'Kelengkapan Data PPh 21 (aplikasi).xls',
      buildPph21GapExcel(employees),
      EXCEL_MIME
    );

  const filteredRows = useMemo(
    () =>
      rows.filter((row) =>
        matchesRowFilters(row.emp, row.ptkp, row.ter, search, terFilter, ptkpFilter)
      ),
    [rows, search, terFilter, ptkpFilter]
  );

  const totals = useMemo(() => summarizeKertasKerjaPph21(filteredRows), [filteredRows]);

  // Penghasilan periodik 12 bulan dipakai rekap setahun (THR/bonus per bulan).
  const [yearIncomes, setYearIncomes] = useState<Record<string, EmployeePeriodIncome[]>>({});
  const [loadingYearIncomes, setLoadingYearIncomes] = useState(false);
  useEffect(() => {
    if (viewMode !== 'tahunan') return;
    let active = true;
    setLoadingYearIncomes(true);
    void loadYearPeriodIncomes(periodYear)
      .then((entries) => {
        if (active) setYearIncomes(entries);
      })
      .finally(() => {
        if (active) setLoadingYearIncomes(false);
      });
    return () => {
      active = false;
    };
  }, [viewMode, periodYear]);

  /** Rekap bulanan format 1721 untuk periode terpilih. */
  const monthlyRows = useMemo(
    () =>
      viewMode !== 'bulanan'
        ? []
        : buildKertasKerjaBulananRows({
            employees,
            attendance,
            overtimes,
            payslipComponents,
            payrollSettings,
            userPayrollConfigs,
        leaves,
            periodIncomes,
            periodKey: period.key,
            periodLabel: period.label,
          }).filter((row) =>
            matchesRowFilters(row.emp, row.ptkp, row.ter, search, terFilter, ptkpFilter)
          ),
    [
      viewMode,
      employees,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodIncomes,
      period.key,
      period.label,
      search,
      terFilter,
      ptkpFilter,
    ]
  );
  const monthlyTotals = useMemo(() => summarizeKertasKerjaBulanan(monthlyRows), [monthlyRows]);

  /** Rekap total 1 tahun penuh (12 bulan) untuk tahun terpilih. */
  const annualRows = useMemo(
    () =>
      viewMode !== 'tahunan'
        ? []
        : buildKertasKerjaTahunanRows({
            employees,
            attendance,
            overtimes,
            payslipComponents,
            payrollSettings,
            userPayrollConfigs,
        leaves,
            year: periodYear,
            periodIncomesByPeriod: yearIncomes,
          }).filter((row) =>
            matchesRowFilters(row.emp, row.ptkp, row.ter, search, terFilter, ptkpFilter)
          ),
    [
      viewMode,
      employees,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodYear,
      yearIncomes,
      search,
      terFilter,
      ptkpFilter,
    ]
  );
  const annualTotals = useMemo(() => summarizeKertasKerjaTahunan(annualRows), [annualRows]);

  /** Dialog ekspor: preset periode mengikuti tampilan yang sedang dibuka. */
  const [exportPreset, setExportPreset] = useState<{
    year: number;
    period: KertasKerjaExportPeriod;
  } | null>(null);

  /**
   * Susun baris ekspor (bulanan atau setahun) lalu unduh sebagai Excel/CSV sesuai
   * centang di dialog. Cakupan "sesuai filter" memakai filter pencarian/PTKP/TER.
   */
  const handleExport = async (config: KertasKerjaExportConfig) => {
    try {
      await handleExportUnsafe(config);
    } catch (err) {
      window.alert(
        err instanceof Error
          ? `Ekspor gagal: ${err.message}`
          : 'Ekspor gagal. Periksa koneksi lalu coba lagi.'
      );
    }
  };

  const handleExportUnsafe = async (config: KertasKerjaExportConfig) => {
    const { year, period: exportPeriod, scope, format, columnIds, ptkpTerSummary } = config;
    const periodKey =
      exportPeriod.kind === 'year'
        ? `${year}-12`
        : `${year}-${String(exportPeriod.month).padStart(2, '0')}`;
    const periodLabel =
      exportPeriod.kind === 'year'
        ? `Setahun ${year}`
        : `${INDONESIAN_MONTHS[exportPeriod.month - 1]} ${year}`;

    let monthlyIncomes: EmployeePeriodIncome[] = [];
    let annualRowsOfYear: KertasKerjaTahunanRow[] | null = null;
    if (exportPeriod.kind === 'year') {
      const byPeriod =
        year === periodYear && Object.keys(yearIncomes).length > 0
          ? yearIncomes
          : await loadYearPeriodIncomes(year);
      monthlyIncomes = byPeriod[periodKey] ?? [];
      annualRowsOfYear = buildKertasKerjaTahunanRows({
        employees,
        attendance,
        overtimes,
        payslipComponents,
        payrollSettings,
        userPayrollConfigs,
        leaves,
        year,
        periodIncomesByPeriod: byPeriod,
      });
    } else {
      monthlyIncomes = periodKey === period.key ? periodIncomes : await loadPeriodIncomes(periodKey);
    }

    const monthlyRowsOfPeriod = buildKertasKerjaPph21Rows({
      employees,
      attendance,
      overtimes,
      payslipComponents,
      payrollSettings,
      userPayrollConfigs,
      periodIncomes: monthlyIncomes,
      periodKey,
      periodLabel,
    });

    const rows: KertasKerjaExportRow[] = monthlyRowsOfPeriod
      .filter(
        (row) =>
          scope === 'all' ||
          matchesRowFilters(row.emp, row.ptkp, row.ter, search, terFilter, ptkpFilter)
      )
      .map((row, index) => ({
        no: index + 1,
        emp: row.emp,
        monthly: row,
        annual: annualRowsOfYear?.find((item) => item.emp.uid === row.emp.uid) ?? null,
      }));

    const file = renderKertasKerjaExport(
      rows,
      columnsForScope(columnIds, exportPeriod.kind === 'year'),
      {
        title: 'Kertas Kerja PPh 21',
        periodLabel,
        scopeLabel: scope === 'filtered' ? 'Sesuai filter aktif' : 'Semua karyawan',
        exportedAt: `${wibNow.fullIndonesianDate} ${wibNow.timeFull} WIB`,
      },
      format,
      { ptkpTerSummary }
    );
    downloadTextFile(file.filename, file.content, file.mimeType);
    setExportPreset(null);
  };

  const summaryCards = [
    { label: 'Karyawan', value: `${filteredRows.length} orang`, hint: `Data aplikasi, periode ${period.label}` },
    { label: 'Total Gaji Pokok (acuan)', value: formatRupiah(totals.gajiPokokBulan), hint: 'Gaji pokok bulanan per karyawan' },
    { label: 'Total Tunjangan (acuan)', value: formatRupiah(totals.tunjanganBulan), hint: 'Komponen tunjangan (earning) bulan ini' },
    { label: 'Penghasilan Bruto (bulan)', value: formatRupiah(totals.brutoBulan), hint: 'Nilai slip periode ini, termasuk THR/bonus' },
    { label: 'Penghasilan Bruto (setahun)', value: formatRupiah(totals.brutoSetahun), hint: 'Penghasilan rutin x 12 + THR/bonus' },
    { label: 'Premi Pemberi Kerja (bulan)', value: formatRupiah(totals.premiPemberiKerjaBulan), hint: 'JKK/JKM/Kes perusahaan; menambah dasar pajak' },
    { label: 'Total PPh 21 (bulan)', value: formatRupiah(totals.pphBulan), hint: 'TER bulanan (atau Pasal 17) atas bruto + premi' },
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-2xl bg-[#0B2453] text-[#F4CE6A] inline-flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Kertas Kerja PPh 21
              </h2>
              <p className="text-xs text-slate-500">
                Rekap penghasilan dan PPh 21 metode Tarif Efektif Rata-rata (TER).
                Periode acuan: {period.label}.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 self-start">
            <span className="rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-extrabold text-emerald-700">
              DATA APLIKASI
            </span>
            <button
              type="button"
              onClick={() =>
                setExportPreset({
                  year: periodYear,
                  period:
                    viewMode === 'tahunan' ? { kind: 'year' } : { kind: 'month', month: periodMonth },
                })
              }
              title="Pilih format (Excel/CSV), periode, dan kolom yang diekspor"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B2453] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-[#123163] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor
            </button>
          </div>
        </div>
        <p className="flex items-start gap-2 rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[11px] sm:text-xs text-slate-600">
          <Info className="w-4 h-4 shrink-0 text-slate-400" />
          <span>
            Seluruh angka dihitung dari data aplikasi saat halaman dibuka: Data Karyawan
            (gaji pokok, PTKP), absensi dan lembur yang disetujui pada periode terpilih,
            komponen tunjangan/potongan gaji, serta pengaturan payroll. Rumusnya sama
            dengan Slip Gaji, sehingga PPh 21 di sini identik dengan potongan pada slip
            periode yang sama. Gaji pokok dan tunjangan yang tampil adalah nilai acuan
            bulanan; bruto mengikuti kehadiran aktual. Karyawan yang sudah keluar
            (nonaktif/resign) tetap tampil di baris paling bawah dengan latar merah muda
            karena bukti potong tahun berjalan masih perlu dilaporkan.
          </span>
        </p>
      </section>

      {/* Ringkasan */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        {summaryCards.map((card) => (
          <div
            key={card.label}
            className="rounded-2xl bg-white p-4 shadow-xs border border-slate-200/80 space-y-1"
          >
            <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-500">
              {card.label}
            </p>
            <p className="text-sm font-extrabold text-[#0B2453] tabular-nums">{card.value}</p>
            <p className="text-[10px] text-slate-400">{card.hint}</p>
          </div>
        ))}
      </div>

      {/* Pemilih periode: tahun + tombol 12 bulan */}
      <section className="no-print rounded-3xl bg-white p-4 sm:p-5 shadow-xs border border-slate-200/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[#0B2453]">Riwayat Gaji per Bulan</h3>
            <p className="text-[11px] text-slate-500">
              Isi tahun, lalu klik bulan: seluruh karyawan bulan itu tampil di satu halaman.
              Tombol Ekspor mengunduh bulan terpilih (atau setahun penuh).
            </p>
          </div>
          <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600">
            Tahun
            <input
              type="number"
              inputMode="numeric"
              min={2000}
              max={2100}
              step={1}
              aria-label="Tahun kertas kerja PPh 21"
              value={yearInput}
              onChange={(e) => handleYearInput(e.target.value)}
              onBlur={() => setYearInput(String(periodYear))}
              className="h-9 w-24 rounded-xl border border-slate-200 bg-white px-3 text-sm font-mono font-extrabold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
            />
          </label>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-12 gap-1.5">
          {INDONESIAN_MONTHS.map((monthName, index) => {
            const month = index + 1;
            const active = month === periodMonth;
            return (
              <button
                key={monthName}
                type="button"
                aria-pressed={active}
                onClick={() => setPeriodMonth(month)}
                className={`h-9 rounded-xl border text-[11px] font-extrabold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B2453] border-[#0B2453] text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                {monthName}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-slate-50 border border-slate-200 p-1.5">
          {viewModes.map((mode) => {
            const active = viewMode === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                aria-pressed={active}
                onClick={() => setViewMode(mode.id)}
                title={mode.hint}
                className={`h-9 rounded-xl px-3 text-[11px] font-extrabold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#0B2453] text-white shadow-xs'
                    : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
                }`}
              >
                {mode.label}
              </button>
            );
          })}
          <span className="ml-auto pr-1 text-[10px] text-slate-500">
            {viewModes.find((mode) => mode.id === viewMode)?.hint}
          </span>
        </div>
      </section>

      {/* Filter */}
      <section className="no-print rounded-3xl bg-white p-4 sm:p-5 shadow-xs border border-slate-200/80 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Cari karyawan"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama, NIK, jabatan, atau divisi..."
              className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
            />
          </div>
          <select
            aria-label="Filter PTKP"
            value={ptkpFilter}
            onChange={(e) => setPtkpFilter(e.target.value as PtkpStatus | typeof ALL)}
            className="h-10 w-full rounded-xl border border-slate-200 px-3 text-xs sm:text-sm font-semibold text-slate-700 focus:border-[#0B2453] focus:outline-none"
          >
            <option value={ALL}>Semua PTKP</option>
            {(Object.keys(PTKP_ANNUAL) as PtkpStatus[]).map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 p-1">
            {([ALL, ...TER_CATEGORIES] as const).map((ter) => (
              <button
                key={ter}
                type="button"
                onClick={() => setTerFilter(ter)}
                className={`flex-1 h-8 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
                  terFilter === ter
                    ? 'bg-[#0B2453] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {ter === ALL ? 'Semua TER' : ter}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Rekap bulanan format 1721 */}
      {viewMode === 'bulanan' && (
        <section className="rounded-3xl bg-white shadow-xs border border-slate-200/80 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#0B2453]">
                Rekap Gaji &amp; PPh 21 Bulanan — {period.label}
              </h3>
              <p className="text-[11px] text-slate-500">
                Seluruh karyawan pada periode terpilih. Gaji pokok &amp; total tunjangan adalah
                nilai yang dibayarkan bulan ini; premi = JKK + JKM + Kesehatan pemberi kerja;
                bruto = dasar PPh 21 (gaji + tunjangan + lembur/THR/bonus + premi).
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
              {monthlyRows.length} baris
            </span>
          </div>
          <MonthlyRecapTable
            rows={monthlyRows}
            totals={monthlyTotals}
            periodLabel={period.label}
          />
        </section>
      )}

      {/* Rekap total 1 tahun penuh */}
      {viewMode === 'tahunan' && (
        <section className="rounded-3xl bg-white shadow-xs border border-slate-200/80 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-[#0B2453]">
                Total Gaji &amp; PPh 21 Setahun Penuh — {periodYear}
              </h3>
              <p className="text-[11px] text-slate-500">
                Total 12 bulan per karyawan: gaji pokok, tunjangan, premi, THR/bonus, bruto,
                biaya jabatan, iuran JHT/JP, PTKP, PKP, dan PPh Pasal 21 setahun (Desember =
                setahun − Jan s.d. Nop). Kolom Desember menampilkan slip Desember {periodYear}.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {loadingYearIncomes && (
                <span className="text-[10px] font-bold text-slate-500">Memuat THR/bonus…</span>
              )}
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
                {annualRows.length} baris
              </span>
            </div>
          </div>
          <AnnualRecapTable rows={annualRows} totals={annualTotals} year={periodYear} />
        </section>
      )}

      {/* Tabel kertas kerja (detail) */}
      {viewMode === 'detail' && (
      <section className="rounded-3xl bg-white shadow-xs border border-slate-200/80 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-[#0B2453]">
              Daftar Perhitungan per Karyawan
            </h3>
            <p className="text-[11px] text-slate-500">
              Nominal dalam Rupiah. Bruto/bln termasuk THR/bonus; premi pemberi kerja (JKK/JKM/Kes)
              menambah dasar pajak tetapi bukan take home. Kolom setahun = penghasilan rutin x 12 +
              THR/bonus. NPWP/NIK ada di ekspor Excel. Judul kolom dan kolom karyawan tetap terlihat
              saat tabel digulir.
            </p>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
            {filteredRows.length} baris
          </span>
        </div>
        <div className="overflow-auto max-h-[calc(100dvh-9rem)] print:max-h-none print:overflow-visible">
          <table className="w-full min-w-[1720px] border-separate border-spacing-0 text-left text-xs print:min-w-0">
            <thead>
              <tr>
                <th colSpan={8} className={HEAD_GROUP}>
                  Identitas &amp; PTKP
                </th>
                <th colSpan={5} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
                  Penghasilan
                </th>
                <th colSpan={4} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
                  PPh 21 (TER) &amp; Premi
                </th>
                <th colSpan={5} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
                  Potongan &amp; Penerimaan
                </th>
              </tr>
              <tr>
                <th className={HEAD_FROZEN_NO}>No</th>
                <th className={HEAD_FROZEN_NAME}>Nama / NIK</th>
                <th className={`${HEAD_LEFT} min-w-[132px]`}>Jabatan</th>
                <th className={`${HEAD_LEFT} min-w-[120px]`}>Divisi</th>
                <th className={HEAD_CENTER}>Status</th>
                <th className={HEAD_CENTER}>PTKP</th>
                <th className={HEAD_CENTER}>TER</th>
                <th className={HEAD_CENTER}>Hadir</th>
                <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Gaji Pokok (Rp)</th>
                <th className={HEAD_RIGHT}>Tunjangan (Rp)</th>
                <th className={HEAD_RIGHT}>THR/Bonus (Rp)</th>
                <th className={HEAD_RIGHT}>Bruto/bln (Rp)</th>
                <th className={HEAD_RIGHT}>Bruto/thn (Rp)</th>
                <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Tarif TER</th>
                <th className={HEAD_RIGHT}>Premi Pemberi Kerja (Rp)</th>
                <th className={HEAD_RIGHT}>PPh 21/bln (Rp)</th>
                <th className={HEAD_RIGHT}>PPh 21/thn (Rp)</th>
                <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>BPJS Kes (Rp)</th>
                <th className={HEAD_RIGHT}>JHT (Rp)</th>
                <th className={HEAD_RIGHT}>JP (Rp)</th>
                <th className={HEAD_RIGHT}>Pot. Lain (Rp)</th>
                <th className={HEAD_RIGHT}>Take Home (Rp)</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={row.emp.uid} className={row.isFormer ? ROW_TONE_FORMER : ROW_TONE}>
                  <td className={CELL_FROZEN}>{row.no}</td>
                  <td className={CELL_FROZEN_NAME}>
                    <p className="font-bold text-[#0B2453] whitespace-nowrap">
                      {row.emp.name}
                      {row.isFormer && (
                        <span className="ml-1 rounded-full bg-rose-100 px-1.5 py-px align-middle text-[9px] font-extrabold uppercase tracking-wide text-rose-700">
                          Keluar
                        </span>
                      )}
                    </p>
                    <p className="font-mono text-[10px] text-slate-400">{row.emp.nik || '—'}</p>
                  </td>
                  <td className={CELL}>
                    <span className="block max-w-[180px] truncate" title={row.emp.position}>
                      {row.emp.position}
                    </span>
                  </td>
                  <td className={CELL}>
                    <span className="block max-w-[150px] truncate" title={row.emp.division}>
                      {row.emp.division}
                    </span>
                  </td>
                  <td className={CELL_CENTER}>
                    <span
                      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                        row.emp.active
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {row.emp.active ? 'Aktif' : 'Nonaktif'}
                    </span>
                  </td>
                  <td className={CELL_CENTER}>
                    <span className="inline-block whitespace-nowrap rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-extrabold text-slate-700">
                      {row.ptkp}
                    </span>
                  </td>
                  <td className={CELL_CENTER}>
                    <span
                      className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                        row.metode === 'pasal17'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-[#EAF2FD] text-[#1B3F82]'
                      }`}
                      title={
                        row.metode === 'pasal17'
                          ? 'Pegawai tidak tetap: tarif Pasal 17'
                          : `TER kategori ${row.ter}`
                      }
                    >
                      {row.metode === 'pasal17' ? 'Pasal 17' : row.ter}
                    </span>
                  </td>
                  <td className={`${CELL_CENTER} font-mono text-[11px] tabular-nums text-slate-600`}>
                    {row.attendanceDays}/{row.workDaysTarget}
                  </td>
                  <td className={moneyCell('text-slate-700', true)}>{formatNominal(row.gajiPokokBulan)}</td>
                  <td className={moneyCell('text-slate-700')}>{formatNominal(row.tunjanganBulan)}</td>
                  <td className={moneyCell('text-slate-700')}>{formatNominal(row.penghasilanLainBulan)}</td>
                  <td className={moneyCell('font-bold text-slate-900')}>{formatNominal(row.brutoBulan)}</td>
                  <td className={moneyCell('font-bold text-slate-900')}>{formatNominal(row.brutoSetahun)}</td>
                  <td className={moneyCell('font-bold text-[#8A5E00]', true)}>
                    {row.metode === 'pasal17' ? '—' : percentLabel(row.rate)}
                  </td>
                  <td className={moneyCell('text-slate-700')}>{formatNominal(row.premiPemberiKerjaBulan)}</td>
                  <td className={moneyCell('font-bold text-rose-700')}>{formatNominal(row.pphBulan)}</td>
                  <td className={moneyCell('font-bold text-rose-700')}>{formatNominal(row.pphSetahun)}</td>
                  <td className={moneyCell('text-slate-700', true)}>{formatNominal(row.bpjsKesBulan)}</td>
                  <td className={moneyCell('text-slate-700')}>{formatNominal(row.jhtBulan)}</td>
                  <td className={moneyCell('text-slate-700')}>{formatNominal(row.jpBulan)}</td>
                  <td className={moneyCell('text-slate-700')}>{formatNominal(row.potonganLainBulan)}</td>
                  <td className={moneyCell('font-bold text-emerald-700')}>{formatNominal(row.diterimaBulan)}</td>
                </tr>
              ))}
              {filteredRows.length === 0 && (
                <tr>
                  <td colSpan={22} className="px-3 py-10 text-center text-xs text-slate-500">
                    Tidak ada karyawan yang cocok dengan filter.
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td
                  colSpan={8}
                  className={`${FOOT} text-[11px] font-extrabold uppercase tracking-wide text-[#0B2453]`}
                >
                  Total ({filteredRows.length} karyawan)
                </td>
                <td className={footCell('text-slate-900', true)}>{formatNominal(totals.gajiPokokBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.tunjanganBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.penghasilanLainBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.brutoBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.brutoSetahun)}</td>
                <td className={footCell('text-slate-400', true)}>—</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.premiPemberiKerjaBulan)}</td>
                <td className={footCell('text-rose-700')}>{formatNominal(totals.pphBulan)}</td>
                <td className={footCell('text-rose-700')}>{formatNominal(totals.pphSetahun)}</td>
                <td className={footCell('text-slate-900', true)}>{formatNominal(totals.bpjsKesBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.jhtBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.jpBulan)}</td>
                <td className={footCell('text-slate-900')}>{formatNominal(totals.potonganLainBulan)}</td>
                <td className={footCell('text-emerald-700')}>{formatNominal(totals.diterimaBulan)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
      )}

      {/* Kelengkapan data karyawan aplikasi */}
      <section className="no-print rounded-3xl bg-white shadow-xs border border-slate-200/80 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowDataCheck((value) => !value)}
          className="w-full px-5 py-4 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-50"
        >
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 inline-flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-[#0B2453]">
                Kelengkapan Data Karyawan (aplikasi)
              </h3>
              <p className="text-[11px] text-slate-500">
                {dataCheck.checked === 0
                  ? 'Belum ada data karyawan yang dapat dibaca dari aplikasi'
                  : `${dataCheck.total} dari ${dataCheck.checked} karyawan perlu dilengkapi/diverifikasi sebelum dihitung PPh 21-nya`}
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-slate-500 transition-transform ${showDataCheck ? 'rotate-180' : ''}`}
          />
        </button>
        {showDataCheck && (
          <div className="border-t border-slate-200 p-5 space-y-5">
            <p className="text-[11px] text-slate-500">
              Sumber: menu Data Karyawan (tabel employees + employee_profiles), kondisi saat
              halaman dibuka. Lengkapi lewat Detail Karyawan lalu buka ulang halaman ini.
            </p>
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-600 mb-2">
                Kekurangan per field
              </h4>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                {dataCheck.summary.map((gap) => (
                  <div
                    key={gap.key}
                    className={`rounded-xl border px-3 py-2 ${
                      gap.jumlah > 0
                        ? 'border-amber-200 bg-amber-50/60'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <p
                      className={`text-[10px] font-extrabold uppercase tracking-wide ${
                        gap.jumlah > 0 ? 'text-amber-700' : 'text-slate-500'
                      }`}
                    >
                      {gap.label}
                    </p>
                    <p className="text-sm font-extrabold text-[#0B2453] tabular-nums">
                      {gap.jumlah} karyawan
                    </p>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  Karyawan yang perlu dilengkapi
                </h4>
                <button
                  type="button"
                  onClick={handleDownloadGaps}
                  disabled={dataCheck.checked === 0}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-extrabold text-[#0B2453] hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh daftar
                </button>
              </div>
              {dataCheck.rows.length === 0 ? (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] font-bold text-emerald-700">
                  {dataCheck.checked === 0
                    ? 'Belum ada karyawan di aplikasi.'
                    : 'Semua karyawan sudah punya data PPh 21 yang lengkap.'}
                </p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full min-w-[760px] text-left text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide">
                          Nama / NIK
                        </th>
                        <th className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide">
                          Jabatan
                        </th>
                        <th className="px-3 py-2 text-center text-[10px] font-extrabold uppercase tracking-wide">
                          PTKP
                        </th>
                        <th className="px-3 py-2 text-[10px] font-extrabold uppercase tracking-wide">
                          Kekurangan
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {dataCheck.rows.map(({ emp, gaps }) => (
                        <tr key={emp.uid} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2">
                            <p className="font-bold text-[#0B2453] whitespace-nowrap">{emp.name}</p>
                            <p className="font-mono text-[10px] text-slate-400">
                              {emp.nik || '—'}
                              {emp.active ? '' : ' (nonaktif)'}
                            </p>
                          </td>
                          <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                            {emp.position}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-extrabold text-slate-700">
                              {emp.ptkpStatus || '—'}
                            </span>
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1">
                              {gaps.map((key) => (
                                <span
                                  key={key}
                                  className="rounded-md border border-amber-200 bg-amber-50 px-1.5 py-px text-[9px] font-bold text-amber-700"
                                >
                                  {DATA_GAP_LABELS[key]}
                                </span>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-600 mb-2">
                Yang belum ada di aplikasi
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {APP_DATA_REQUIREMENTS.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 space-y-1"
                  >
                    <p className="text-[11px] font-extrabold text-[#0B2453]">{item.label}</p>
                    <p className="text-[11px] text-slate-600">{item.alasan}</p>
                    <p className="text-[10px] text-slate-400">{item.tempat}</p>
                  </div>
                ))}
              </div>
            </div>
            <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-500">
              {APP_DATA_NOTES.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Acuan tarif */}
      <section className="no-print rounded-3xl bg-white shadow-xs border border-slate-200/80 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowReference((value) => !value)}
          className="w-full px-5 py-4 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-slate-50"
        >
          <div>
            <h3 className="text-sm font-extrabold text-[#0B2453]">Acuan PTKP &amp; Tarif TER</h3>
            <p className="text-[11px] text-slate-500">
              Pemetaan status PTKP ke kategori TER dan lapisan tarif efektif bulanan
            </p>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-slate-500 transition-transform ${showReference ? 'rotate-180' : ''}`}
          />
        </button>
        {showReference && (
          <div className="border-t border-slate-200 p-5 space-y-5">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-600 mb-2">
                PTKP Setahun
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(Object.keys(PTKP_ANNUAL) as PtkpStatus[]).map((status) => (
                  <div key={status} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <p className="text-[11px] font-extrabold text-[#0B2453]">{status}</p>
                    <p className="font-mono text-[11px] text-slate-600">{formatRupiah(PTKP_ANNUAL[status])}</p>
                  </div>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {TER_CATEGORIES.map((category) => (
                <div key={category} className="rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="bg-[#0B2453] text-white px-3 py-2 text-[11px] font-extrabold uppercase tracking-wide">
                    {category}
                  </div>
                  <div className="max-h-72 overflow-y-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-3 py-1.5 text-left font-bold">Lapisan Bruto/bln</th>
                          <th className="px-3 py-1.5 text-right font-bold">Tarif</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {TER_BRACKETS[category].map((bracket, index) => {
                          const lowerBound =
                            index === 0 ? 0 : TER_BRACKETS[category][index - 1].upTo + 1;
                          return (
                            <tr key={`${category}-${index}`}>
                              <td className="px-3 py-1.5 font-mono text-slate-600">
                                {formatRupiah(lowerBound)}{' '}
                                {Number.isFinite(bracket.upTo)
                                  ? `s.d ${formatRupiah(bracket.upTo)}`
                                  : 'ke atas'}
                              </td>
                              <td className="px-3 py-1.5 text-right font-mono font-bold text-slate-800">
                                {percentLabel(bracket.rate)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {exportPreset && (
        <KertasKerjaPph21ExportDialog
          initial={exportPreset}
          defaultYear={periodYear}
          totalEmployees={employees.length}
          filteredEmployees={filteredRows.length}
          onDownload={(config) => void handleExport(config)}
          onClose={() => setExportPreset(null)}
        />
      )}
    </div>
  );
}
