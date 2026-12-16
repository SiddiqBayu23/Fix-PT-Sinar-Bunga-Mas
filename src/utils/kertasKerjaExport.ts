import type { Employee } from '../types/hris';
import { PAYOUT_STATUS_LABELS, percentLabel } from './hrisLogic';
import type { KertasKerjaPph21Row, KertasKerjaTahunanRow } from './pph21KertasKerja';
import { EXCEL_MIME, renderCsvRows, renderExcelWorkbook } from './exportUtils';

/**
 * Ekspor Kertas Kerja PPh 21 (Excel .xls atau CSV) dengan kolom pilihan HRD.
 *
 * Satu baris ekspor menggabungkan data karyawan, angka slip periode terpilih
 * (`monthly`), dan rekap setahun (`annual`, hanya saat ekspor setahun penuh).
 * Daftar kolom di bawah adalah satu-satunya sumber header/nilai untuk kedua
 * format, sehingga isi Excel dan CSV selalu sama.
 */

export type KertasKerjaExportFormat = 'excel' | 'csv';

export const KERTAS_KERJA_EXPORT_GROUPS = [
  'Identitas & REG',
  'Kepegawaian',
  'Pajak (PTKP/TER)',
  'Penghasilan Periode',
  'Potongan & Penerimaan',
  'Rekap Setahun',
] as const;

export type KertasKerjaExportGroup = (typeof KERTAS_KERJA_EXPORT_GROUPS)[number];

/** Satu baris ekspor: identitas + angka bulanan + (opsional) angka setahun. */
export interface KertasKerjaExportRow {
  no: number;
  emp: Employee;
  monthly: KertasKerjaPph21Row | null;
  annual: KertasKerjaTahunanRow | null;
}

export interface KertasKerjaExportColumn {
  id: string;
  label: string;
  group: KertasKerjaExportGroup;
  /** Kolom rekap setahun: hanya bermakna saat mengekspor 12 bulan penuh. */
  annualOnly?: boolean;
  /** Nilai berupa angka murni (tanpa pemisah ribuan) dan ikut dijumlahkan di baris total. */
  numeric?: boolean;
  value: (row: KertasKerjaExportRow) => string | number;
}

const monthlyValue = (row: KertasKerjaExportRow, pick: (m: KertasKerjaPph21Row) => number): number =>
  row.monthly ? pick(row.monthly) : 0;

const annualValue = (row: KertasKerjaExportRow, pick: (a: KertasKerjaTahunanRow) => number): number =>
  row.annual ? pick(row.annual) : 0;

/** Katalog kolom ekspor (urutan = urutan kolom di berkas). */
export const KERTAS_KERJA_EXPORT_COLUMNS: KertasKerjaExportColumn[] = [
  { id: 'no', label: 'No', group: 'Identitas & REG', numeric: true, value: (r) => r.no },
  { id: 'nama', label: 'Nama', group: 'Identitas & REG', value: (r) => r.emp.name },
  {
    id: 'namaReg',
    label: 'Nama REG (sesuai KTP)',
    group: 'Identitas & REG',
    value: (r) => r.emp.fullNameKtp?.trim() || r.emp.name,
  },
  {
    id: 'nomorReg',
    label: 'Nomor REG (NIK KTP)',
    group: 'Identitas & REG',
    value: (r) => r.emp.ktpNumber?.trim() || '',
  },
  { id: 'nik', label: 'NIK Karyawan', group: 'Identitas & REG', value: (r) => r.emp.nik },
  { id: 'npwp', label: 'NPWP', group: 'Identitas & REG', value: (r) => r.emp.npwpNumber?.trim() || '' },
  {
    id: 'statusNpwp',
    label: 'Status NPWP',
    group: 'Identitas & REG',
    value: (r) => (r.emp.npwpNumber?.trim() ? 'NPWP' : 'Non NPWP'),
  },
  { id: 'kk', label: 'Nomor KK', group: 'Identitas & REG', value: (r) => r.emp.kkNumber?.trim() || '' },

  { id: 'jabatan', label: 'Jabatan', group: 'Kepegawaian', value: (r) => r.emp.position },
  { id: 'divisi', label: 'Divisi', group: 'Kepegawaian', value: (r) => r.emp.division },
  {
    id: 'gender',
    label: 'L/P',
    group: 'Kepegawaian',
    value: (r) => (r.emp.gender === 'Laki-laki' ? 'L' : r.emp.gender === 'Perempuan' ? 'P' : '—'),
  },
  {
    id: 'statusKaryawan',
    label: 'Status Karyawan',
    group: 'Kepegawaian',
    // Nonaktif disertai status payroll agar jelas bila slipnya sengaja dikosongkan.
    value: (r) => {
      const status = r.emp.active ? 'Aktif' : 'Nonaktif';
      const payout = r.annual?.payoutStatus ?? 'active';
      return payout === 'active' ? status : `${status} · ${PAYOUT_STATUS_LABELS[payout]}`;
    },
  },
  { id: 'tipeKontrak', label: 'Tipe Kontrak', group: 'Kepegawaian', value: (r) => r.emp.contractType },
  { id: 'tanggalMasuk', label: 'Tanggal Masuk', group: 'Kepegawaian', value: (r) => r.emp.joinDate },
  {
    id: 'masaKerjaBulan',
    label: 'Masa Kerja (bln)',
    group: 'Kepegawaian',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.masaKerjaBulan),
  },
  { id: 'kodeShift', label: 'Kode Shift', group: 'Kepegawaian', value: (r) => r.emp.shiftCode },
  { id: 'wilayahKerja', label: 'Wilayah Kerja', group: 'Kepegawaian', value: (r) => r.emp.workRegion?.trim() || '' },
  { id: 'project', label: 'Project', group: 'Kepegawaian', value: (r) => r.emp.projectName?.trim() || '' },
  { id: 'bank', label: 'Bank', group: 'Kepegawaian', value: (r) => r.emp.bankName?.trim() || '' },
  {
    id: 'noRekening',
    label: 'No. Rekening',
    group: 'Kepegawaian',
    value: (r) => r.emp.bankAccountNumber?.trim() || '',
  },
  { id: 'email', label: 'Email', group: 'Kepegawaian', value: (r) => r.emp.email },
  { id: 'telepon', label: 'Telepon', group: 'Kepegawaian', value: (r) => r.emp.phone },

  { id: 'ptkp', label: 'PTKP', group: 'Pajak (PTKP/TER)', value: (r) => r.monthly?.ptkp ?? r.annual?.ptkp ?? '' },
  { id: 'ter', label: 'TER', group: 'Pajak (PTKP/TER)', value: (r) => r.monthly?.ter ?? r.annual?.ter ?? '' },
  {
    id: 'metode',
    label: 'Metode PPh 21',
    group: 'Pajak (PTKP/TER)',
    value: (r) => (r.monthly ? (r.monthly.metode === 'pasal17' ? 'Pasal 17' : 'TER') : 'TER'),
  },
  {
    id: 'tarifTer',
    label: 'Tarif TER',
    group: 'Pajak (PTKP/TER)',
    value: (r) => (r.monthly && r.monthly.metode !== 'pasal17' ? percentLabel(r.monthly.rate) : '—'),
  },
  {
    id: 'identitasPajak',
    label: 'NPWP/NIK untuk Bukti Potong',
    group: 'Pajak (PTKP/TER)',
    value: (r) => r.monthly?.identitasPajak ?? r.emp.npwpNumber?.trim() ?? '',
  },

  {
    id: 'kehadiran',
    label: 'Kehadiran (hari)',
    group: 'Penghasilan Periode',
    value: (r) => (r.monthly ? `${r.monthly.attendanceDays}/${r.monthly.workDaysTarget}` : ''),
  },
  {
    id: 'gajiPokok',
    label: 'Gaji Pokok',
    group: 'Penghasilan Periode',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.gajiPokokBulan),
  },
  {
    id: 'tunjangan',
    label: 'Total Tunjangan',
    group: 'Penghasilan Periode',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.tunjanganBulan),
  },
  {
    id: 'premi',
    label: 'Premi JKK, JKM, Kes',
    group: 'Penghasilan Periode',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.premiPemberiKerjaBulan),
  },
  {
    id: 'penghasilanLain',
    label: 'THR/Bonus/Insentif Periode',
    group: 'Penghasilan Periode',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.penghasilanLainBulan),
  },
  {
    id: 'bruto',
    label: 'Penghasilan Bruto',
    group: 'Penghasilan Periode',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.brutoBulan),
  },
  {
    id: 'brutoPajak',
    label: 'Bruto Dasar PPh 21',
    group: 'Penghasilan Periode',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.brutoPajakBulan),
  },

  {
    id: 'pphBulan',
    label: 'PPh 21 Periode',
    group: 'Potongan & Penerimaan',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.pphBulan),
  },
  {
    id: 'bpjsKes',
    label: 'BPJS Kesehatan (karyawan)',
    group: 'Potongan & Penerimaan',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.bpjsKesBulan),
  },
  {
    id: 'jht',
    label: 'JHT (karyawan)',
    group: 'Potongan & Penerimaan',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.jhtBulan),
  },
  {
    id: 'jp',
    label: 'JP (karyawan)',
    group: 'Potongan & Penerimaan',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.jpBulan),
  },
  {
    id: 'potonganLain',
    label: 'Potongan Lain',
    group: 'Potongan & Penerimaan',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.potonganLainBulan),
  },
  {
    id: 'takeHome',
    label: 'Take Home Pay',
    group: 'Potongan & Penerimaan',
    numeric: true,
    value: (r) => monthlyValue(r, (m) => m.diterimaBulan),
  },

  {
    id: 'desGajiPokok',
    label: 'Desember: Gaji Pokok',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.desGajiPokok),
  },
  {
    id: 'desTunjangan',
    label: 'Desember: Total Tunjangan',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.desTunjangan),
  },
  {
    id: 'desPremi',
    label: 'Desember: Premi JKK/JKM/Kes',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.desPremi),
  },
  {
    id: 'desBruto',
    label: 'Desember: Penghasilan Bruto',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.desBruto),
  },
  {
    id: 'desThr',
    label: 'Desember: THR',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.desThr),
  },
  {
    id: 'desBonus',
    label: 'Desember: Bonus',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.desBonus),
  },
  {
    id: 'totalGajiPokok',
    label: 'Total Gaji Pokok Setahun',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.totalGajiPokok),
  },
  {
    id: 'totalTunjangan',
    label: 'Total Tunjangan Setahun',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.totalTunjangan),
  },
  {
    id: 'totalPremi',
    label: 'Total Premi Asuransi',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.totalPremi),
  },
  {
    id: 'totalNatura',
    label: 'Total Natura/Kenikmatan',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.totalNatura),
  },
  {
    id: 'totalThrBonus',
    label: 'Total THR/Bonus/Tantiem',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.totalThr + a.totalBonus),
  },
  {
    id: 'brutoSetahun',
    label: 'Penghasilan Bruto Setahun',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.brutoSetahun),
  },
  {
    id: 'biayaJabatan',
    label: 'Biaya Jabatan',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.biayaJabatan),
  },
  {
    id: 'totalIuran',
    label: 'Total Iuran JHT/THT/JP',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.totalIuranJhtJp),
  },
  {
    id: 'nettoSetahun',
    label: 'Penghasilan Netto Setahun',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.nettoSetahun),
  },
  {
    id: 'ptkpSetahun',
    label: 'PTKP Setahun',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.ptkpSetahun),
  },
  {
    id: 'pkp',
    label: 'PKP',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.pkp),
  },
  {
    id: 'pphSetahun',
    label: 'PPh 21 Setahun',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.pphSetahun),
  },
  {
    id: 'pphNonNpwp',
    label: 'PPh 21 Setahun (Non NPWP)',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.pphSetahunNonNpwp),
  },
  {
    id: 'pphJanNov',
    label: 'PPh 21 Jan s.d. Nop',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.pphJanNov),
  },
  {
    id: 'pphDesember',
    label: 'PPh 21 Desember',
    group: 'Rekap Setahun',
    annualOnly: true,
    numeric: true,
    value: (r) => annualValue(r, (a) => a.pphDesember),
  },
];

/** Pilihan awal: seluruh kolom periode (kolom setahun baru ditawarkan saat ekspor 12 bulan). */
export const DEFAULT_KERTAS_KERJA_COLUMNS = KERTAS_KERJA_EXPORT_COLUMNS.filter(
  (column) => !column.annualOnly
).map((column) => column.id);

export function columnsForScope(columns: string[], annual: boolean): KertasKerjaExportColumn[] {
  const chosen = new Set(columns);
  return KERTAS_KERJA_EXPORT_COLUMNS.filter(
    (column) => chosen.has(column.id) && (annual || !column.annualOnly)
  );
}

export interface KertasKerjaExportOptions {
  /**
   * Lembar kedua (khusus Excel): rekap jumlah karyawan, bruto, dan PPh 21 per
   * kombinasi PTKP/TER — sama seperti lembar "Rekap PTKP dan TER" versi lama.
   */
  ptkpTerSummary?: boolean;
}

export interface KertasKerjaExportMeta {
  /** Judul berkas, mis. "Kertas Kerja PPh 21". */
  title: string;
  /** Label periode, mis. "Desember 2026" atau "Setahun 2026". */
  periodLabel: string;
  /** Keterangan cakupan baris, mis. "Semua karyawan" atau "Sesuai filter". */
  scopeLabel: string;
  /** Waktu ekspor (stempel WIB) untuk catatan di berkas. */
  exportedAt: string;
}

export interface KertasKerjaExportTable {
  headers: string[];
  rows: Array<Array<string | number>>;
  totals: Array<string | number>;
}

/** Susun header + baris + baris total (hanya kolom angka yang dijumlahkan). */
export function buildKertasKerjaExportTable(
  rows: KertasKerjaExportRow[],
  columns: KertasKerjaExportColumn[]
): KertasKerjaExportTable {
  const headers = columns.map((column) => column.label);
  const body = rows.map((row) => columns.map((column) => column.value(row)));
  const totals = columns.map((column, index) => {
    if (!column.numeric || column.id === 'no') return '';
    return body.reduce<number>((sum, line) => sum + (Number(line[index]) || 0), 0);
  });
  return { headers, rows: body, totals };
}

/** CSV siap dibuka Excel Indonesia: pemisah `;`, BOM UTF-8, angka tanpa pemisah ribuan. */
export function renderKertasKerjaCsv(
  table: KertasKerjaExportTable,
  meta: KertasKerjaExportMeta
): string {
  return renderCsvRows([
    [meta.title],
    [`Periode: ${meta.periodLabel}`],
    [`Cakupan: ${meta.scopeLabel}`],
    [`Diekspor: ${meta.exportedAt}`],
    [],
    table.headers,
    ...table.rows,
    table.totals,
  ]);
}

/** Nama berkas aman untuk Windows/macOS. */
export function exportFileName(meta: KertasKerjaExportMeta, format: KertasKerjaExportFormat): string {
  const base = `${meta.title} - ${meta.periodLabel}`
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  return `${base}.${format === 'excel' ? 'xls' : 'csv'}`;
}

/**
 * Berkas siap unduh untuk format terpilih. Excel memakai SpreadsheetML (.xls)
 * supaya angka tetap numerik; CSV memakai pemisah `;` agar langsung rapi di
 * Excel berlokal Indonesia.
 */
export function renderKertasKerjaExport(
  rows: KertasKerjaExportRow[],
  columns: KertasKerjaExportColumn[],
  meta: KertasKerjaExportMeta,
  format: KertasKerjaExportFormat,
  options: KertasKerjaExportOptions = {}
): { filename: string; content: string; mimeType: string } {
  const table = buildKertasKerjaExportTable(rows, columns);
  if (format === 'csv') {
    return {
      filename: exportFileName(meta, 'csv'),
      content: renderKertasKerjaCsv(table, meta),
      mimeType: 'text/csv;charset=utf-8;',
    };
  }
  const note = `Periode ${meta.periodLabel} • ${meta.scopeLabel} • Diekspor ${meta.exportedAt}`;
  const sheets = [
    {
      name: 'Kertas Kerja PPh 21',
      title: `${meta.title} — ${note}`,
      headers: table.headers,
      rows: [...table.rows, table.totals],
    },
  ];
  if (options.ptkpTerSummary) {
    const annual = rows.some((row) => row.annual !== null);
    const grouped = new Map<string, { jumlah: number; bruto: number; pph: number }>();
    for (const row of rows) {
      const key = `${row.monthly?.ptkp ?? row.annual?.ptkp ?? ''} / ${
        row.monthly?.ter ?? row.annual?.ter ?? ''
      }`;
      const current = grouped.get(key) ?? { jumlah: 0, bruto: 0, pph: 0 };
      current.jumlah += 1;
      current.bruto += row.annual?.brutoSetahun ?? row.monthly?.brutoBulan ?? 0;
      current.pph += row.annual?.pphSetahun ?? row.monthly?.pphBulan ?? 0;
      grouped.set(key, current);
    }
    const lines = [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    sheets.push({
      name: 'Rekap PTKP dan TER',
      title: `Rekap PTKP & TER — ${meta.periodLabel}${annual ? ' (setahun)' : ''}`,
      headers: ['PTKP / TER', 'Jumlah Karyawan', annual ? 'Bruto Setahun' : 'Bruto Periode', 'PPh 21'],
      rows: [
        ...lines.map(([key, value]) => [key, value.jumlah, value.bruto, value.pph]),
        [
          'TOTAL',
          rows.length,
          lines.reduce((sum, [, value]) => sum + value.bruto, 0),
          lines.reduce((sum, [, value]) => sum + value.pph, 0),
        ],
      ],
    });
  }
  return {
    filename: exportFileName(meta, 'excel'),
    content: renderExcelWorkbook(sheets),
    mimeType: EXCEL_MIME,
  };
}

