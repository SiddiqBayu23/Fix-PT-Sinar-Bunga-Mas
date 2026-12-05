import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, ChevronDown, Download, Info, Search, ShieldAlert } from 'lucide-react';
import type {
  AttendanceRecord,
  Employee,
  OvertimeRequest,
  PayrollSettings,
  PayslipComponent,
  PtkpStatus,
  UserPayrollConfig,
  WibComponents,
} from '../../types/hris';
import { useHris } from '../../context/HrisContext';
import { buildRecentPayslipPeriods, formatNominal, formatRupiah } from '../../utils/hrisLogic';
import {
  EXCEL_MIME,
  buildKertasKerjaPph21Excel,
  buildPph21GapExcel,
  downloadTextFile,
} from '../../utils/exportUtils';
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
  buildKertasKerjaPph21Rows,
  summarizeKertasKerjaPph21,
  type KertasKerjaPph21Row,
} from '../../utils/pph21KertasKerja';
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

function percentLabel(rate: number): string {
  return `${String(Number((rate * 100).toFixed(4))).replace('.', ',')}%`;
}

/* ---------------------------------------------------------------------------
 * Kelas tabel kertas kerja (19 kolom: kepala dua baris, kolom identitas dibekukan
 * saat digulir mendatar, baris total dibekukan di bawah saat digulir tegak).
 * ------------------------------------------------------------------------- */
const HEAD_GROUP =
  'pph21-sticky-group sticky top-0 z-20 h-8 border-b border-white/15 bg-[#0B2453] px-3 text-left text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#F4CE6A] whitespace-nowrap';
const HEAD_BASE =
  'sticky top-8 z-20 border-b border-white/15 bg-[#123163] px-3 py-2 align-bottom text-[10px] font-extrabold uppercase tracking-wide text-white';
const HEAD_LEFT = `${HEAD_BASE} text-left whitespace-nowrap`;
const HEAD_CENTER = `${HEAD_BASE} text-center whitespace-nowrap`;
const HEAD_RIGHT = `${HEAD_BASE} text-right`;
const HEAD_EDGE = 'border-l';
/** Z di atas sel kepala lain supaya tetap menutup kolom yang bergeser saat digulir mendatar. */
const HEAD_FROZEN_NO =
  'sticky left-0 top-8 z-30 w-12 min-w-12 border-b border-white/15 bg-[#123163] px-3 py-2 align-bottom text-left text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap text-white';
const HEAD_FROZEN_NAME =
  'sticky left-12 top-8 z-30 min-w-[168px] border-b border-r border-white/15 bg-[#123163] px-3 py-2 align-bottom text-left text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap text-white shadow-[7px_0_9px_-9px_rgba(0,0,0,0.55)]';

const ROW_TONE = 'odd:bg-white even:bg-[#F7FAFD] hover:bg-[#EFF5FE]';
const CELL = 'border-b border-slate-100 px-3 py-2.5 align-middle text-slate-700';
const CELL_CENTER = 'border-b border-slate-100 px-3 py-2.5 align-middle text-center';
const CELL_FROZEN =
  'sticky left-0 z-10 min-w-12 border-b border-slate-100 bg-inherit px-3 py-2.5 align-middle text-slate-500';
const CELL_FROZEN_NAME =
  'sticky left-12 z-10 border-b border-r border-slate-200 bg-inherit px-3 py-2.5 align-middle shadow-[7px_0_9px_-9px_rgba(15,23,42,0.6)]';

const FOOT =
  'pph21-sticky-foot sticky bottom-0 z-20 border-t-2 border-slate-300 bg-[#EEF3FA] px-3 py-3 align-middle whitespace-nowrap';

/**
 * Sel nominal: rata kanan, font mono, satu baris. `tone` menambah ketebalan/warna;
 * `edge` menambah garis pemisah kelompok kolom di sisi kiri.
 */
function moneyCell(tone: string, edge = false): string {
  const border = edge ? 'border-l border-slate-200' : 'border-slate-100';
  return `border-b ${border} px-3 py-2.5 align-middle text-right font-mono text-[11px] tabular-nums whitespace-nowrap ${tone}`;
}

/** Sel total (tfoot) yang mengikuti tinggi kolom nominal. */
function footCell(tone: string, edge = false): string {
  return `pph21-sticky-foot sticky bottom-0 z-20 border-t-2 ${edge ? 'border-l ' : ''}border-slate-300 bg-[#EEF3FA] px-3 py-3 align-middle text-right font-mono text-[11px] font-extrabold tabular-nums whitespace-nowrap ${tone}`;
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
}: KertasKerjaPph21ViewProps) {
  const [search, setSearch] = useState('');
  const [terFilter, setTerFilter] = useState<TerCategory | typeof ALL>(ALL);
  const [ptkpFilter, setPtkpFilter] = useState<PtkpStatus | typeof ALL>(ALL);
  const [showReference, setShowReference] = useState(false);
  const [showDataCheck, setShowDataCheck] = useState(true);

  const periods = useMemo(
    () => buildRecentPayslipPeriods(wibNow.year, wibNow.month + 1, 12),
    [wibNow.year, wibNow.month]
  );
  const [periodKey, setPeriodKey] = useState(periods[0].key);
  const period = periods.find((item) => item.key === periodKey) ?? periods[0];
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

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (terFilter !== ALL && row.ter !== terFilter) return false;
      if (ptkpFilter !== ALL && row.ptkp !== ptkpFilter) return false;
      if (!query) return true;
      return (
        row.emp.name.toLowerCase().includes(query) ||
        row.emp.nik.toLowerCase().includes(query) ||
        row.emp.position.toLowerCase().includes(query) ||
        row.emp.division.toLowerCase().includes(query)
      );
    });
  }, [rows, search, terFilter, ptkpFilter]);

  const totals = useMemo(() => summarizeKertasKerjaPph21(filteredRows), [filteredRows]);

  const handleExportExcel = () => {
    downloadTextFile(
      `Kertas Kerja PPh 21 ${period.label}.xls`,
      buildKertasKerjaPph21Excel(filteredRows, period.label),
      EXCEL_MIME
    );
  };

  const summaryCards = [
    { label: 'Karyawan', value: `${filteredRows.length} orang`, hint: `Data aplikasi, periode ${period.label}` },
    { label: 'Total Gaji Pokok (acuan)', value: formatRupiah(totals.gajiPokokBulan), hint: 'Gaji pokok bulanan per karyawan' },
    { label: 'Total Tunjangan (acuan)', value: formatRupiah(totals.tunjanganBulan), hint: 'Jabatan + makan & transport' },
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
              onClick={handleExportExcel}
              disabled={filteredRows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B2453] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-[#123163] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Excel
            </button>
          </div>
        </div>
        <p className="flex items-start gap-2 rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-[11px] sm:text-xs text-slate-600">
          <Info className="w-4 h-4 shrink-0 text-slate-400" />
          <span>
            Seluruh angka dihitung dari data aplikasi saat halaman dibuka: Data Karyawan
            (gaji pokok, tunjangan, PTKP), absensi dan lembur yang disetujui pada periode
            terpilih, komponen slip per karyawan, serta pengaturan payroll. Rumusnya sama
            dengan Slip Gaji, sehingga PPh 21 di sini identik dengan potongan pada slip
            periode yang sama. Gaji pokok dan tunjangan yang tampil adalah nilai acuan
            bulanan; bruto mengikuti kehadiran aktual.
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

      {/* Filter */}
      <section className="no-print rounded-3xl bg-white p-4 sm:p-5 shadow-xs border border-slate-200/80 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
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
          <select
            aria-label="Periode payroll"
            value={period.key}
            onChange={(e) => setPeriodKey(e.target.value)}
            className="h-10 w-full rounded-xl border border-slate-200 px-3 text-xs sm:text-sm font-semibold text-slate-700 focus:border-[#0B2453] focus:outline-none"
          >
            {periods.map((item) => (
              <option key={item.key} value={item.key}>
                {item.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Tabel kertas kerja */}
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
        <div className="overflow-auto max-h-[70vh] print:max-h-none print:overflow-visible">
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
                <tr key={row.emp.uid} className={ROW_TONE}>
                  <td className={CELL_FROZEN}>{row.no}</td>
                  <td className={CELL_FROZEN_NAME}>
                    <p className="font-bold text-[#0B2453] whitespace-nowrap">{row.emp.name}</p>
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
                          : 'bg-slate-100 text-slate-500'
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
                  Unduh Excel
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
    </div>
  );
}
