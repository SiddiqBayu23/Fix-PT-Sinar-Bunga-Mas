import type {
  AttendanceRecord,
  Employee,
  EmployeeContractDocument,
  EmployeePeriodIncome,
  ExitClearanceRequest,
  InvoiceSummary,
  LeaveRequest,
  OvertimeRequest,
  PayrollPayout,
  PayrollSettings,
  PayslipComponent,
  ScheduleEntry,
  ShiftSwapRequest,
  UserPayrollConfig,
  UserRole,
} from '../types/hris';
import {
  DEFAULT_PAYROLL_SETTINGS,
  PAYOUT_STATUS_LABELS,
  calculatePayslip,
  formatRupiah,
} from './hrisLogic';
import { DATA_GAP_LABELS, checkEmployeeData } from './pph21DataCheck';
import { resolveEmployeePtkp } from './pph21';
import { formatPayrollPayoutStatus } from './payrollPayout';

/** MIME SpreadsheetML; dipakai semua unduhan agar Excel langsung membuka berkas .xls. */
export const EXCEL_MIME = 'application/vnd.ms-excel;charset=utf-8;';

/** Jumlah worksheet pada ekspor lengkap; label UI mengikuti angka ini. */
export const FULL_WORKBOOK_SHEET_COUNT = 8;

/** Label peran pada berkas ekspor (3 peran aplikasi). */
const ROLE_EXPORT_LABELS: Record<UserRole, string> = {
  hrd: 'HRD Admin',
  supervisor: 'Supervisor',
  employee: 'Karyawan',
};

export interface ExcelSheet {
  name: string;
  title?: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  columnWidths?: number[];
}

/**
 * Buang karakter yang tidak sah di XML 1.0 (mis. kontrol dari copy-paste)
 * supaya Excel tidak menolak berkas sebagai rusak. Surrogate pair valid
 * (emoji) tetap dipertahankan.
 */
function stripInvalidXmlChars(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (
      code === 0x9 ||
      code === 0xa ||
      code === 0xd ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd) ||
      (code >= 0x10000 && code <= 0x10ffff)
    ) {
      out += char;
    }
  }
  return out;
}

const PLAIN_NEGATIVE_NUM = /^-\d+(?:[.,]\d+)?$/;

/**
 * Cegah CSV / Spreadsheet Formula Injection (`=`, `+`, `@`, `\t`, `\r`, atau `-`
 * yang bukan angka negatif biasa) saat berkas dibuka di Excel / LibreOffice.
 */
export function neutralizeSpreadsheetFormula(value: string): string {
  const trimmed = value.trimStart();
  if (!trimmed) return value;
  const first = trimmed[0];
  if (first === '=' || first === '+' || first === '@' || first === '\t' || first === '\r') {
    return `'${value}`;
  }
  if (first === '-' && !PLAIN_NEGATIVE_NUM.test(trimmed)) {
    return `'${value}`;
  }
  return value;
}

function xmlEscape(val: string | number | boolean | undefined | null): string {
  return stripInvalidXmlChars(String(val ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function estimateColumnWidths(sheet: ExcelSheet): number[] {
  return sheet.headers.map((header, colIdx) => {
    if (sheet.columnWidths && typeof sheet.columnWidths[colIdx] === 'number') {
      return sheet.columnWidths[colIdx];
    }
    let maxLen = header.length;
    for (const row of sheet.rows) {
      const cell = row[colIdx];
      if (cell === undefined || cell === null) continue;
      const text =
        typeof cell === 'number' && Number.isFinite(cell)
          ? cell.toLocaleString('en-US')
          : String(cell);
      if (text.length > maxLen) maxLen = text.length;
    }
    return Math.min(340, Math.max(58, maxLen * 7.2 + 20));
  });
}

function detectRowKind(row: Array<string | number>): 'grand' | 'total' | 'normal' {
  const joined = row
    .slice(0, 4)
    .map((c) => String(c ?? '').trim().toUpperCase())
    .join(' ');
  if (joined.includes('GRAND TOTAL')) return 'grand';
  if (joined.startsWith('TOTAL') || joined.includes(' TOTAL') || joined.includes('SUBTOTAL')) {
    return 'total';
  }
  return 'normal';
}

function renderExcelWorksheet(sheet: ExcelSheet): string {
  const safeName = xmlEscape(sheet.name.slice(0, 31));
  const widths = estimateColumnWidths(sheet);
  const columnsXml = widths
    .map((w) => `<Column ss:AutoFitWidth="0" ss:Width="${w.toFixed(1)}"/>`)
    .join('\n');

  const titleRowXml = sheet.title
    ? `<Row ss:Height="24"><Cell ss:MergeAcross="${Math.max(0, sheet.headers.length - 1)}" ss:StyleID="Title"><Data ss:Type="String">${xmlEscape(sheet.title)}</Data></Cell></Row>\n`
    : '';

  const headerCells = sheet.headers
    .map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${xmlEscape(h)}</Data></Cell>`)
    .join('');

  const bodyRows = sheet.rows
    .map((row) => {
      const kind = detectRowKind(row);
      const cells = row
        .map((cell) => {
          const isNum = typeof cell === 'number' && Number.isFinite(cell);
          const styleId =
            kind === 'grand'
              ? isNum
                ? 'GrandTotalNum'
                : 'GrandTotalLabel'
              : kind === 'total'
                ? isNum
                  ? 'TotalNum'
                  : 'TotalLabel'
                : isNum
                  ? 'CellNum'
                  : 'Cell';
          const safeCell = isNum ? cell : neutralizeSpreadsheetFormula(String(cell ?? ''));
          return `<Cell ss:StyleID="${styleId}"><Data ss:Type="${isNum ? 'Number' : 'String'}">${xmlEscape(safeCell)}</Data></Cell>`;
        })
        .join('');
      return `<Row ss:Height="${kind === 'grand' ? '22' : '19'}">${cells}</Row>`;
    })
    .join('\n');

  return `<Worksheet ss:Name="${safeName}">
<Table>
${columnsXml}
${titleRowXml}<Row ss:Height="24">${headerCells}</Row>
${bodyRows}
</Table>
</Worksheet>`;
}

/**
 * Membungkus satu atau beberapa worksheet menjadi workbook SpreadsheetML (.xls)
 * yang dapat dibuka Microsoft Excel / Google Sheets tanpa dialog impor.
 */
export function renderExcelWorkbook(sheets: ExcelSheet[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Styles>
  <Style ss:ID="Title">
    <Alignment ss:Vertical="Center"/>
    <Font ss:Bold="1" ss:Size="12" ss:Color="#0B2453"/>
  </Style>
  <Style ss:ID="Header">
    <Alignment ss:Horizontal="Center" ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1E3A8A"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#1E3A8A"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
    </Borders>
    <Font ss:Bold="1" ss:Size="10" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#0B2453" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="Cell">
    <Alignment ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    </Borders>
    <Font ss:Size="10" ss:Color="#0F172A"/>
  </Style>
  <Style ss:ID="CellNum">
    <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#CBD5E1"/>
    </Borders>
    <Font ss:Size="10" ss:Color="#0F172A"/>
    <NumberFormat ss:Format="#,##0"/>
  </Style>
  <Style ss:ID="TotalLabel">
    <Alignment ss:Vertical="Center" ss:WrapText="1"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    </Borders>
    <Font ss:Bold="1" ss:Size="10" ss:Color="#0B2453"/>
    <Interior ss:Color="#EEF3FA" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="TotalNum">
    <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#94A3B8"/>
    </Borders>
    <Font ss:Bold="1" ss:Size="10" ss:Color="#0B2453"/>
    <Interior ss:Color="#EEF3FA" ss:Pattern="Solid"/>
    <NumberFormat ss:Format="#,##0"/>
  </Style>
  <Style ss:ID="GrandTotalLabel">
    <Alignment ss:Vertical="Center"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
    </Borders>
    <Font ss:Bold="1" ss:Size="11" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#0B2453" ss:Pattern="Solid"/>
  </Style>
  <Style ss:ID="GrandTotalNum">
    <Alignment ss:Horizontal="Right" ss:Vertical="Center"/>
    <Borders>
      <Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Left" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Right" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
      <Border ss:Position="Top" ss:LineStyle="Continuous" ss:Weight="1" ss:Color="#0B2453"/>
    </Borders>
    <Font ss:Bold="1" ss:Size="11" ss:Color="#F5D36C"/>
    <Interior ss:Color="#0B2453" ss:Pattern="Solid"/>
    <NumberFormat ss:Format="#,##0"/>
  </Style>
</Styles>
${sheets.map(renderExcelWorksheet).join('\n')}
</Workbook>`;
}

/** Bungkus nilai sel CSV: cegah formula injection & kutip bila mengandung pemisah/kutip/baris baru. */
export function csvCell(value: string | number): string {
  const raw = typeof value === 'number' ? String(value) : neutralizeSpreadsheetFormula(String(value ?? ''));
  return /[";\n\r]/.test(raw) ? `"${raw.replace(/"/g, '""')}"` : raw;
}

/** CSV siap dibuka Excel Indonesia: pemisah `;`, BOM UTF-8, akhir baris CRLF. */
export function renderCsvRows(rows: Array<Array<string | number>>): string {
  return `\ufeff${rows.map((row) => row.map(csvCell).join(';')).join('\r\n')}\r\n`;
}

export function buildAttendanceExcel(records: AttendanceRecord[]): string {
  return renderExcelWorkbook([
    {
      name: 'Absensi',
      headers: [
        'Tanggal',
        'NIK',
        'Nama Karyawan',
        'Divisi',
        'Shift',
        'Jam Masuk',
        'Jam Pulang',
        'Terlambat (Menit)',
        'Durasi Kerja (Menit)',
        'Status',
        'Kamera Live',
        'Lokasi Masuk',
        'Koordinat Masuk',
      ],
      rows: records.map((r) => [
        r.date,
        r.nik,
        r.employeeName,
        r.division,
        r.shiftCode,
        r.clockInTime || '-',
        r.clockOutTime || '-',
        r.lateMinutes,
        r.workMinutes,
        r.status,
        r.clockInPhotoVerified ? 'Terverifikasi' : '-',
        r.clockInAddress || '-',
        `${r.clockInLat.toFixed(5)}, ${r.clockInLng.toFixed(5)}`,
      ]),
    },
  ]);
}

export const EMPLOYEE_EXPORT_GROUPS = [
  'Identitas & Kontak',
  'Kepegawaian',
  'Kontrak & Gaji',
  'Pajak & Bank',
] as const;

export type EmployeeExportGroup = (typeof EMPLOYEE_EXPORT_GROUPS)[number];

export interface EmployeeExportColumn {
  id: string;
  label: string;
  group: EmployeeExportGroup;
  /** Ikut tercentang saat dialog ekspor dibuka; kolom lain hanya bila dipilih HRD. */
  defaultOn: boolean;
  /**
   * `nameOf(uid)` menghasilkan nama atasan langsung baris terkait;
   * `contracts` (bila tersedia) memberi status dokumen kontrak bertanda tangan.
   */
  value: (
    emp: Employee,
    nameOf: (uid: string) => string,
    contracts?: Record<string, EmployeeContractDocument>
  ) => string | number;
}

/**
 * Katalog kolom Data Karyawan: satu-satunya sumber header & nilai untuk ekspor
 * Excel maupun CSV, sehingga kedua berkas selalu memuat isi yang sama.
 */
export const EMPLOYEE_EXPORT_COLUMNS: EmployeeExportColumn[] = [
  { id: 'nik', label: 'NIK', group: 'Identitas & Kontak', defaultOn: true, value: (e) => e.nik },
  { id: 'nama', label: 'Nama Lengkap', group: 'Identitas & Kontak', defaultOn: true, value: (e) => e.name },
  { id: 'jabatan', label: 'Jabatan', group: 'Identitas & Kontak', defaultOn: true, value: (e) => e.position },
  { id: 'divisi', label: 'Divisi', group: 'Kepegawaian', defaultOn: true, value: (e) => e.division },
  {
    id: 'peran',
    label: 'Peran',
    group: 'Kepegawaian',
    defaultOn: true,
    value: (e) => ROLE_EXPORT_LABELS[e.role] ?? 'Karyawan',
  },
  { id: 'shift', label: 'Shift', group: 'Kepegawaian', defaultOn: true, value: (e) => e.shiftCode },
  { id: 'email', label: 'Email', group: 'Identitas & Kontak', defaultOn: true, value: (e) => e.email },
  { id: 'telepon', label: 'No HP', group: 'Identitas & Kontak', defaultOn: true, value: (e) => e.phone },
  {
    id: 'tanggalGabung',
    label: 'Tanggal Gabung',
    group: 'Kepegawaian',
    defaultOn: true,
    value: (e) => e.joinDate,
  },
  {
    id: 'jenisKontrak',
    label: 'Jenis Kontrak',
    group: 'Kontrak & Gaji',
    defaultOn: true,
    value: (e) => e.contractType,
  },
  {
    id: 'akhirKontrak',
    label: 'Akhir Kontrak',
    group: 'Kontrak & Gaji',
    defaultOn: true,
    value: (e) => e.contractEnd,
  },
  {
    id: 'ttdKontrak',
    label: 'Dokumen Kontrak Bertanda Tangan',
    group: 'Kontrak & Gaji',
    defaultOn: true,
    value: (e, _nameOf, contracts) =>
      contracts
        ? contracts[e.uid]?.signedScanUrl
          ? 'Sudah Diunggah'
          : 'Belum Diunggah'
        : e.contractSigned
          ? 'Sudah'
          : 'Belum',
  },
  { id: 'gajiPokok', label: 'Gaji Pokok', group: 'Kontrak & Gaji', defaultOn: true, value: (e) => e.baseSalary },
  { id: 'sisaCuti', label: 'Sisa Cuti', group: 'Kepegawaian', defaultOn: true, value: (e) => e.leaveQuota },
  {
    id: 'statusAktif',
    label: 'Status Aktif',
    group: 'Kepegawaian',
    defaultOn: true,
    value: (e) => (e.active ? 'Aktif' : 'Nonaktif'),
  },
  { id: 'ptkp', label: 'PTKP', group: 'Pajak & Bank', defaultOn: true, value: (e) => e.ptkpStatus ?? '' },
  { id: 'npwp', label: 'NPWP', group: 'Pajak & Bank', defaultOn: true, value: (e) => e.npwpNumber ?? '' },
  {
    id: 'atasan',
    label: 'Atasan Langsung',
    group: 'Kepegawaian',
    defaultOn: false,
    value: (e, nameOf) => (e.supervisorUid ? nameOf(e.supervisorUid) : ''),
  },
  {
    id: 'statusPresensi',
    label: 'Kewajiban Presensi',
    group: 'Kepegawaian',
    defaultOn: false,
    value: (e) => (e.attendanceExempt ? 'Bebas Absen' : 'Wajib Absen'),
  },
  { id: 'alamat', label: 'Alamat', group: 'Identitas & Kontak', defaultOn: false, value: (e) => e.address },
  { id: 'nikKtp', label: 'NIK KTP', group: 'Identitas & Kontak', defaultOn: false, value: (e) => e.ktpNumber ?? '' },
  {
    id: 'noKk',
    label: 'No Kartu Keluarga',
    group: 'Identitas & Kontak',
    defaultOn: false,
    value: (e) => e.kkNumber ?? '',
  },
  {
    id: 'tanggalLahir',
    label: 'Tanggal Lahir',
    group: 'Identitas & Kontak',
    defaultOn: false,
    value: (e) => e.birthDate ?? '',
  },
  { id: 'bank', label: 'Bank', group: 'Pajak & Bank', defaultOn: false, value: (e) => e.bankName ?? '' },
  {
    id: 'noRekening',
    label: 'No Rekening',
    group: 'Pajak & Bank',
    defaultOn: false,
    value: (e) => e.bankAccountNumber ?? '',
  },
];

/** Kolom bawaan ekspor Data Karyawan (kolom katalog yang `defaultOn`). */
export const DEFAULT_EMPLOYEE_EXPORT_COLUMNS = EMPLOYEE_EXPORT_COLUMNS.filter(
  (column) => column.defaultOn
).map((column) => column.id);

/** Kolom terpilih dalam urutan katalog, supaya Excel dan CSV sama urutannya. */
export function employeeExportColumns(
  columnIds: string[] = DEFAULT_EMPLOYEE_EXPORT_COLUMNS
): EmployeeExportColumn[] {
  const wanted = new Set(columnIds);
  return EMPLOYEE_EXPORT_COLUMNS.filter((column) => wanted.has(column.id));
}

export interface EmployeeExportTable {
  headers: string[];
  rows: Array<Array<string | number>>;
}

/**
 * Susun header + baris Data Karyawan. `lookup` adalah sumber nama atasan langsung:
 * saat yang diekspor hanya sebagian karyawan, isi `lookup` dengan daftar penuh.
 */
export function buildEmployeeExportTable(
  employees: Employee[],
  columnIds: string[] = DEFAULT_EMPLOYEE_EXPORT_COLUMNS,
  lookup: Employee[] = employees,
  contracts?: Record<string, EmployeeContractDocument>
): EmployeeExportTable {
  const columns = employeeExportColumns(columnIds);
  const names = new Map(lookup.map((emp) => [emp.uid, emp.name]));
  return {
    headers: columns.map((column) => column.label),
    rows: employees.map((emp) =>
      columns.map((column) =>
        column.value(emp, (uid) => names.get(uid) ?? '', contracts)
      )
    ),
  };
}

/** Excel Data Karyawan (.xls satu sheet) dengan kolom pilihan HRD. */
export function buildEmployeesExcel(
  employees: Employee[],
  columnIds: string[] = DEFAULT_EMPLOYEE_EXPORT_COLUMNS,
  lookup?: Employee[],
  contracts?: Record<string, EmployeeContractDocument>
): string {
  const table = buildEmployeeExportTable(employees, columnIds, lookup, contracts);
  return renderExcelWorkbook([{ name: 'Karyawan', headers: table.headers, rows: table.rows }]);
}

/** CSV Data Karyawan (pemisah `;`, BOM UTF-8) dengan kolom pilihan HRD. */
export function buildEmployeesCsv(
  employees: Employee[],
  columnIds: string[] = DEFAULT_EMPLOYEE_EXPORT_COLUMNS,
  lookup?: Employee[],
  contracts?: Record<string, EmployeeContractDocument>
): string {
  const table = buildEmployeeExportTable(employees, columnIds, lookup, contracts);
  return renderCsvRows([table.headers, ...table.rows]);
}

/** Daftar kelengkapan data karyawan aplikasi untuk PPh 21 (satu baris per karyawan). */
export function buildPph21GapExcel(employees: Employee[]): string {
  return renderExcelWorkbook([
    {
      name: 'Kelengkapan PPh 21',
      headers: [
        'NIK',
        'Nama Lengkap',
        'Jabatan',
        'Divisi',
        'Status Aktif',
        'NIK KTP',
        'NPWP',
        'Status Kawin',
        'Jumlah Anak',
        'PTKP',
        'PTKP Seharusnya',
        'Gaji Pokok',
        'Kekurangan Data',
      ],
      rows: employees.map((e) => [
        e.nik,
        e.name,
        e.position,
        e.division,
        e.active ? 'Aktif' : 'Nonaktif',
        e.ktpNumber ?? '',
        e.npwpNumber ?? '',
        e.maritalStatus ?? '',
        e.childrenCount ?? 0,
        e.ptkpStatus ?? '',
        resolveEmployeePtkp(e),
        e.baseSalary,
        checkEmployeeData(e)
          .map((key) => DATA_GAP_LABELS[key])
          .join('; '),
      ]),
    },
  ]);
}

export function buildLeavesExcel(leaves: LeaveRequest[]): string {
  return renderExcelWorkbook([
    {
      name: 'Izin dan Cuti',
      headers: [
        'ID',
        'NIK',
        'Nama Karyawan',
        'Divisi',
        'Jenis',
        'Tanggal Mulai',
        'Tanggal Selesai',
        'Jumlah Hari',
        'Alasan',
        'Status',
        'Diajukan Pada',
        'Diproses Oleh',
      ],
      rows: leaves.map((l) => [
        l.id,
        l.nik,
        l.employeeName,
        l.division,
        l.type,
        l.startDate,
        l.endDate,
        l.days,
        l.reason,
        l.status,
        l.createdLabel,
        l.reviewedBy || '-',
      ]),
    },
  ]);
}

export function buildOvertimesExcel(overtimes: OvertimeRequest[]): string {
  return renderExcelWorkbook([
    {
      name: 'Lembur',
      headers: [
        'ID',
        'NIK',
        'Nama Karyawan',
        'Divisi',
        'Tanggal',
        'Jam Mulai',
        'Jam Selesai',
        'Durasi (Jam)',
        'Perkiraan Insentif (Rp, belum final)',
        'Uraian Pekerjaan',
        'Status',
        'Diproses Oleh',
      ],
      rows: overtimes.map((o) => [
        o.id,
        o.nik,
        o.employeeName,
        o.division,
        o.date,
        o.startTime,
        o.endTime,
        o.hours,
        o.estimatedPay,
        o.reason,
        o.status,
        o.reviewedBy || '-',
      ]),
    },
  ]);
}

export function buildShiftSwapsExcel(swaps: ShiftSwapRequest[]): string {
  return renderExcelWorkbook([
    {
      name: 'Tukar Shift',
      headers: [
        'ID',
        'NIK',
        'Nama Karyawan',
        'Divisi',
        'Tanggal Efektif',
        'Shift Asal',
        'Shift Tujuan',
        'Alasan',
        'Status',
        'Diajukan Pada',
        'Diproses Oleh',
      ],
      rows: swaps.map((s) => [
        s.id,
        s.nik,
        s.employeeName,
        s.division,
        s.date,
        s.fromShift,
        s.toShift,
        s.reason,
        s.status,
        s.createdLabel,
        s.reviewedBy || '-',
      ]),
    },
  ]);
}

export function buildExitClearancesExcel(exits: ExitClearanceRequest[]): string {
  return renderExcelWorkbook([
    {
      name: 'Exit Clearance',
      headers: [
        'ID',
        'NIK',
        'Nama Karyawan',
        'Jabatan',
        'Divisi',
        'Hari Kerja Terakhir',
        'Alasan',
        'Checklist Selesai',
        'Barang Inventaris',
        'Status',
        'Diajukan Pada',
        'Diproses Oleh',
      ],
      rows: exits.map((ex) => {
        const done = ex.checklist.filter((c) => c.cleared).length;
        const assets = ex.assets ?? [];
        const assetsDone = assets.filter((asset) => asset.status !== 'Dipegang').length;
        const assetsLabel =
          assets.length > 0
            ? `${assetsDone}/${assets.length} selesai: ${assets
                .map((asset) => `${asset.itemName} x${asset.quantity}`)
                .join(', ')}`
            : '-';
        return [
          ex.id,
          ex.nik,
          ex.employeeName,
          ex.position,
          ex.division,
          ex.lastWorkingDate,
          ex.reason,
          `${done}/${ex.checklist.length}`,
          assetsLabel,
          ex.status,
          ex.createdLabel,
          ex.reviewedBy || '-',
        ];
      }),
    },
  ]);
}

export function buildSchedulesExcel(schedules: ScheduleEntry[]): string {
  return renderExcelWorkbook([
    {
      name: 'Jadwal',
      headers: ['ID', 'NIK', 'Tanggal', 'Shift', 'Catatan', 'Status Tugas'],
      rows: schedules.map((s) => [
        s.id,
        s.nik,
        s.date,
        s.shiftCode,
        s.notes || '-',
        s.patrolCompleted ? 'Selesai' : 'Terjadwal',
      ]),
    },
  ]);
}

export function buildPayrollRecapExcel(
  employees: Employee[],
  periodKey: string,
  periodLabel: string,
  attendance: AttendanceRecord[],
  overtimes: OvertimeRequest[],
  components: PayslipComponent[] = [],
  settings: PayrollSettings = DEFAULT_PAYROLL_SETTINGS,
  userConfigs: Record<string, UserPayrollConfig> = {},
  periodIncomes: EmployeePeriodIncome[] = [],
  payouts: PayrollPayout[] = [],
  leaves: LeaveRequest[] = []
): string {
  const payoutByUid = new Map(
    payouts
      .filter((payout) => payout.periodKey === periodKey)
      .map((payout) => [payout.uid, payout])
  );
  return renderExcelWorkbook([
    {
      name: 'Rekap Gaji',
      headers: [
        'Periode',
        'Rentang Tanggal',
        'NIK',
        'Nama Karyawan',
        'Jabatan',
        'Cabang / Divisi',
        'Status Payout',
        'Status Transfer',
        'Nominal Ditransfer',
        'Tanggal Transfer',
        'Ref Transfer',
        'Dicatat Oleh',
        'Hari Dibayar',
        'Target Hari Kerja',
        'Gaji per Absen',
        'Gaji Kehadiran',
        'Tunjangan (Komponen)',
        'Jam Lembur Disetujui',
        'Insentif Lembur',
        'Tambahan BOS (+)',
        'Total Penerimaan',
        'BPJS Kesehatan',
        'BPJS TK',
        'PPh 21',
        'Potongan Terlambat',
        'Potongan BOS (-)',
        'Total Potongan',
        'Take Home Pay',
      ],
      rows: employees.map((emp) => {
        const cfg = userConfigs[emp.uid];
        const slip = calculatePayslip(
          emp,
          periodKey,
          periodLabel,
          attendance,
          overtimes,
          components,
          settings,
          cfg,
          periodIncomes,
          leaves
        );
        return [
          slip.periodLabel,
          slip.periodRangeLabel ?? slip.periodLabel,
          emp.nik,
          emp.name,
          emp.position,
           cfg?.workBranch || emp.workRegion || emp.division,
           PAYOUT_STATUS_LABELS[slip.payoutStatus ?? 'active'],
           formatPayrollPayoutStatus(payoutByUid.get(emp.uid), slip),
           payoutByUid.get(emp.uid)?.amount ?? '',
           payoutByUid.get(emp.uid)?.paidDate ?? '',
           payoutByUid.get(emp.uid)?.transferRef ?? '',
           payoutByUid.get(emp.uid)?.recordedBy ?? '',
           slip.attendanceDays,
          slip.workDaysTarget,
          slip.dailyBaseRate,
          slip.earnedBasePay,
          slip.allowanceTotal,
          slip.overtimeHours,
          slip.overtimePay,
          slip.bosAddition ?? 0,
          slip.grossPay,
          slip.bpjsKesehatan,
          slip.bpjsKetenagakerjaan,
          slip.pph21,
          slip.lateDeduction,
          slip.bosDeduction ?? 0,
          slip.totalDeductions,
          slip.netPay,
        ];
      }),
    },
  ]);
}

/**
 * Menghasilkan workbook SpreadsheetML (.xls) khusus Admin berisi:
 * 1. Sheet INV IMUN (ringkasan tagihan resmi ke klien)
 * 2. Sheet INV PAYROLL (rincian biaya tenaga kerja & management fee per karyawan)
 * 3. Sheet Saltab BPJS (rincian BPJS Perusahaan & BPU)
 */
export function buildInvoiceExcel(summary: InvoiceSummary): string {
  const s = summary.settings;
  const mgmtPct = Number((s.managementFeeRate * 100).toFixed(2));
  const ppnPct = Number((s.ppnRate * 100).toFixed(2));
  const pphPct = Number((s.pph23Rate * 100).toFixed(2));

  const invImunRows: Array<Array<string | number>> = [
    ['Nomor Invoice', s.invoiceNumber || '-', ''],
    ['Tanggal Invoice', s.invoiceDate || '-', ''],
    ['Term of Payment', s.termOfPayment || '-', ''],
    ['Job No / PKS', s.jobNumber || '-', ''],
    ['Vendor', s.vendorName, s.vendorAddress],
    ['NPWP Vendor', s.vendorNpwp, `${s.vendorEmail} | ${s.vendorPhone}`],
    ['Tagihan Kepada', s.clientName, s.clientAttn],
    ['Alamat Klien', s.clientAddress, `NPWP: ${s.clientNpwp}`],
    ['Periode', `${summary.periodLabel} (${summary.periodRangeLabel})`, `${summary.standardWorkDays} hari kerja standar`],
    ['', '', ''],
    [
      `Biaya Operasional Tenaga Kerja (${summary.periodRangeLabel})`,
      summary.lines.length + ' karyawan',
      summary.totalBiayaTenagaKerja,
    ],
    [`Manajemen Fee (${mgmtPct}%)`, '', summary.managementFee],
    ...summary.additionalCharges.map((charge) => [
      charge.description,
      `${charge.qty}${charge.unit ? ` ${charge.unit}` : ''} x ${formatRupiah(charge.unitPrice)}`,
      charge.amount,
    ]),
    ['Subtotal Tagihan', summary.totalAdditionalCharges > 0 ? 'termasuk nota tambahan' : '', summary.subtotalTagihan],
    [
      s.useDppNilaiLain
        ? `DPP Nilai Lain (${s.dppRatioNumerator}/${s.dppRatioDenominator} x Manajemen Fee)`
        : 'DPP (100% Manajemen Fee)',
      '',
      summary.dppNilaiLain,
    ],
    [`PPN (${ppnPct}%)`, '+', summary.ppnAmount],
    [
      `PPh 23 (${pphPct}% dari ${s.pph23Basis === 'subtotal' ? 'Subtotal' : 'Manajemen Fee'})`,
      '-',
      summary.pph23Amount,
    ],
    ['GRAND TOTAL TAGIHAN', '', summary.grandTotal],
    ...(summary.additionalNote
      ? ([['Catatan Nota Tambahan', summary.additionalNote, '']] as Array<Array<string | number>>)
      : []),
    ['', '', ''],
    ['Penandatangan', s.vendorSignatoryName, s.vendorSignatoryTitle],
  ];

  const invPayrollRows: Array<Array<string | number>> = [
    ...summary.lines.map((line, idx) => [
      idx + 1,
      line.poNumber || '-',
      line.employee.name,
      line.employee.position,
      line.workBranch,
      PAYOUT_STATUS_LABELS[line.payoutStatus],
      line.slip.attendanceDays,
      line.slip.workDaysTarget,
      line.operationalCost,
      line.employerBpjsKes,
      line.employerBpjsTk,
      s.includeBpuInMainInvoice ? line.bpjsBpu : 0,
      line.totalEmployeeCost,
      line.managementFee,
      line.totalBeforeTax,
    ]),
    [
      '',
      '',
      'TOTAL',
      '',
      '',
      `${summary.lines.length} org`,
      '',
      '',
      summary.totalOperationalCost,
      summary.totalEmployerBpjsKes,
      summary.totalEmployerBpjsTk,
      summary.totalBpuInInvoice,
      summary.totalBiayaTenagaKerja,
      summary.managementFee,
      summary.subtotalBiayaTenagaKerja,
    ],
  ];

  const bpjsRows: Array<Array<string | number>> = [
    ...summary.lines.map((line, idx) => {
      const totalBpjs = line.employerBpjsKes + line.employerBpjsTk + line.bpjsBpu;
      const mgmt = Math.round(totalBpjs * s.managementFeeRate);
      const sub = totalBpjs + mgmt;
      const ppn = Math.round(
        (s.useDppNilaiLain ? (mgmt * s.dppRatioNumerator) / Math.max(1, s.dppRatioDenominator) : mgmt) *
          s.ppnRate
      );
      const pph = Math.round((s.pph23Basis === 'subtotal' ? sub : mgmt) * s.pph23Rate);
      return [
        idx + 1,
        line.employee.name,
        line.employee.position,
        line.workBranch,
        line.bpjsBaseAmount,
        line.employerBpjsKes,
        line.employerBpjsTk,
        line.bpjsBpu,
        totalBpjs,
        mgmt,
        sub,
        ppn,
        pph,
        sub + ppn - pph,
      ];
    }),
  ];

  if (bpjsRows.length > 0) {
    const sumCol = (colIdx: number) =>
      bpjsRows.reduce((acc, r) => acc + (typeof r[colIdx] === 'number' ? (r[colIdx] as number) : 0), 0);
    bpjsRows.push([
      '',
      'TOTAL',
      '',
      `${bpjsRows.length} org`,
      sumCol(4),
      sumCol(5),
      sumCol(6),
      sumCol(7),
      sumCol(8),
      sumCol(9),
      sumCol(10),
      sumCol(11),
      sumCol(12),
      sumCol(13),
    ]);
  }

  return renderExcelWorkbook([
    {
      name: 'INV IMUN',
      title: `INVOICE TAGIHAN KLIEN OUTSOURCING — ${summary.periodLabel}`,
      headers: ['Deskripsi', 'Keterangan', 'Jumlah (Rp)'],
      rows: invImunRows,
      columnWidths: [320, 220, 140],
    },
    {
      name: 'INV PAYROLL',
      title: `RINCIAN BIAYA TENAGA KERJA (INV PAYROLL) — ${summary.periodLabel}`,
      headers: [
        'No.',
        'Nomor PO',
        'Nama Karyawan',
        'Jabatan',
        'Cabang',
        'Status',
        'HK',
        'Target HK',
        'Total Biaya Operasional',
        `BPJS Kes (${Number((s.employerBpjsKesRate * 100).toFixed(2))}%)`,
        `BPJS TK (${Number((s.employerBpjsTkRate * 100).toFixed(2))}%)`,
        'BPJS BPU',
        'Total Biaya TK',
        `Manajemen Fee (${mgmtPct}%)`,
        'Total Tagihan (Sebelum Pajak)',
      ],
      rows: invPayrollRows,
    },
    {
      name: 'Saltab BPJS',
      title: `REKAP BPJS PERUSAHAAN & BPU (SALTAB BPJS) — ${summary.periodLabel}`,
      headers: [
        'No.',
        'Nama Mitra Kerja',
        'Posisi/Jabatan',
        'Cabang',
        'Dasar BPJS',
        'BPJS Kes Perusahaan',
        'BPJS TK Perusahaan',
        'BPU',
        'Total BPJS',
        'Management Fee',
        'Total',
        'PPN',
        'PPh 23',
        'Total Reimburse BPJS',
      ],
      rows: bpjsRows,
    },
  ]);
}

export interface FullExportDataset {
  exportedAtWib: string;
  periodKey: string;
  periodLabel: string;
  scopeLabel: string;
  employees: Employee[];
  attendance: AttendanceRecord[];
  leaves: LeaveRequest[];
  overtimes: OvertimeRequest[];
  shiftSwaps: ShiftSwapRequest[];
  exitClearances: ExitClearanceRequest[];
  schedules: ScheduleEntry[];
  /** Komponen gaji buatan HRD (BPJS, kasbon, tunjangan) agar rekap sama dengan slip karyawan. */
  payslipComponents?: PayslipComponent[];
  payrollSettings?: PayrollSettings;
  userPayrollConfigs?: Record<string, UserPayrollConfig>;
  /** THR/bonus/insentif periode terpilih agar rekap & ekspor sama dengan tampilan. */
  periodIncomes?: EmployeePeriodIncome[];
  /** Bukti transfer periode terpilih (status, nominal, tanggal, referensi, pencatat). */
  payrollPayouts: PayrollPayout[];
}

/**
 * Generates a single Microsoft Excel SpreadsheetML (.xls) workbook containing
 * ALL HRIS & Attendance result tables across 8 dedicated worksheets.
 */
export function buildExcelWorkbookXml(data: FullExportDataset): string {
  const payoutByUid = new Map(
    (data.payrollPayouts ?? [])
      .filter((payout) => payout.periodKey === data.periodKey)
      .map((payout) => [payout.uid, payout])
  );
  const payrollRows = data.employees.map((emp) => {
    const slip = calculatePayslip(
      emp,
      data.periodKey,
      data.periodLabel,
      data.attendance,
      data.overtimes,
      data.payslipComponents ?? [],
      data.payrollSettings ?? DEFAULT_PAYROLL_SETTINGS,
      data.userPayrollConfigs?.[emp.uid],
      data.periodIncomes ?? [],
      data.leaves
    );
    return [
      slip.periodLabel,
      emp.nik,
      emp.name,
      emp.division,
      slip.attendanceDays,
      slip.earnedBasePay,
      slip.allowanceTotal,
      slip.overtimeHours,
      slip.overtimePay,
      slip.grossPay,
      slip.totalDeductions,
      slip.netPay,
      formatRupiah(slip.netPay),
      formatPayrollPayoutStatus(payoutByUid.get(emp.uid), slip),
      payoutByUid.get(emp.uid)?.amount ?? '',
      payoutByUid.get(emp.uid)?.paidDate ?? '',
      payoutByUid.get(emp.uid)?.transferRef ?? '',
      payoutByUid.get(emp.uid)?.recordedBy ?? '',
    ];
  });

  const sheets: ExcelSheet[] = [
    {
      name: 'Absensi',
      headers: [
        'Tanggal',
        'NIK',
        'Nama',
        'Divisi',
        'Shift',
        'Jam Masuk',
        'Jam Pulang',
        'Terlambat (Mnt)',
        'Durasi Kerja (Mnt)',
        'Status',
        'Kamera Live',
        'Lokasi Masuk',
      ],
      rows: data.attendance.map((r) => [
        r.date,
        r.nik,
        r.employeeName,
        r.division,
        r.shiftCode,
        r.clockInTime || '-',
        r.clockOutTime || '-',
        r.lateMinutes,
        r.workMinutes,
        r.status,
        r.clockInPhotoVerified ? 'Terverifikasi' : '-',
        r.clockInAddress || '-',
      ]),
    },
    {
      name: 'Karyawan',
      headers: [
        'NIK',
        'Nama',
        'Jabatan',
        'Divisi',
        'Shift',
        'Kontrak',
        'Tanggal Gabung',
        'Sisa Cuti',
        'Gaji Pokok',
        'Email',
        'No HP',
        'PTKP',
        'NPWP',
      ],
      rows: data.employees.map((e) => [
        e.nik,
        e.name,
        e.position,
        e.division,
        e.shiftCode,
        e.contractType,
        e.joinDate,
        e.leaveQuota,
        e.baseSalary,
        e.email,
        e.phone,
        e.ptkpStatus ?? '',
        e.npwpNumber ?? '',
      ]),
    },
    {
      name: 'Rekap Gaji',
      headers: [
        'Periode',
        'NIK',
        'Nama',
        'Divisi',
        'Hari Dibayar',
        'Gaji Pokok',
        'Tunjangan (Komponen)',
        'Lembur (Jam)',
        'Insentif Lembur',
        'Gaji Kotor',
        'Total Potongan',
        'Take Home Pay',
        'Format Rupiah',
        'Status Transfer',
        'Nominal Ditransfer',
        'Tanggal Transfer',
        'Ref Transfer',
        'Dicatat Oleh',
      ],
      rows: payrollRows,
    },
    {
      name: 'Izin dan Cuti',
      headers: ['ID', 'NIK', 'Nama', 'Divisi', 'Jenis', 'Mulai', 'Selesai', 'Hari', 'Alasan', 'Status'],
      rows: data.leaves.map((l) => [
        l.id,
        l.nik,
        l.employeeName,
        l.division,
        l.type,
        l.startDate,
        l.endDate,
        l.days,
        l.reason,
        l.status,
      ]),
    },
    {
      name: 'Lembur',
      headers: ['ID', 'NIK', 'Nama', 'Divisi', 'Tanggal', 'Mulai', 'Selesai', 'Jam', 'Perkiraan Insentif (Rp)', 'Alasan', 'Status'],
      rows: data.overtimes.map((o) => [
        o.id,
        o.nik,
        o.employeeName,
        o.division,
        o.date,
        o.startTime,
        o.endTime,
        o.hours,
        o.estimatedPay,
        o.reason,
        o.status,
      ]),
    },
    {
      name: 'Tukar Shift',
      headers: ['ID', 'NIK', 'Nama', 'Divisi', 'Tanggal', 'Dari Shift', 'Ke Shift', 'Alasan', 'Status'],
      rows: data.shiftSwaps.map((s) => [
        s.id,
        s.nik,
        s.employeeName,
        s.division,
        s.date,
        s.fromShift,
        s.toShift,
        s.reason,
        s.status,
      ]),
    },
    {
      name: 'Jadwal',
      headers: [
        'ID',
        'NIK',
        'Tanggal',
        'Shift',
        'Lokasi',
        'Catatan',
        'Status Tugas',
      ],
      rows: data.schedules.map((schedule) => [
        schedule.id,
        schedule.nik,
        schedule.date,
        schedule.shiftCode,
        schedule.location,
        schedule.notes || '-',
        schedule.patrolCompleted ? 'Selesai' : 'Terjadwal',
      ]),
    },
    {
      name: 'Exit Clearance',
      headers: ['ID', 'NIK', 'Nama', 'Divisi', 'Hari Terakhir', 'Checklist', 'Alasan', 'Status'],
      rows: data.exitClearances.map((ex) => [
        ex.id,
        ex.nik,
        ex.employeeName,
        ex.division,
        ex.lastWorkingDate,
        `${ex.checklist.filter((c) => c.cleared).length}/${ex.checklist.length}`,
        ex.reason,
        ex.status,
      ]),
    },
  ];

  return renderExcelWorkbook(sheets);
}

/**
 * Arsip JSON lengkap: seluruh tabel HRIS, ringkasan payroll (sama dengan slip),
 * dan bukti transfer periode terpilih. Dipakai sebagai backup sebelum migrasi.
 */
export function buildFullJsonExport(data: FullExportDataset): string {
  const payrollSummary = data.employees.map((emp) => ({
    nik: emp.nik,
    name: emp.name,
    division: emp.division,
    ...calculatePayslip(
      emp,
      data.periodKey,
      data.periodLabel,
      data.attendance,
      data.overtimes,
      data.payslipComponents ?? [],
      data.payrollSettings ?? DEFAULT_PAYROLL_SETTINGS,
      data.userPayrollConfigs?.[emp.uid],
      data.periodIncomes ?? [],
      data.leaves
    ),
  }));

  const payload = {
    company: 'PT Sinar Bunga Mas (One Stop Business Services)',
    exportedAtWib: data.exportedAtWib,
    scope: data.scopeLabel,
    payrollPeriod: data.periodLabel,
    totals: {
      employees: data.employees.length,
      attendance: data.attendance.length,
      leaves: data.leaves.length,
      overtimes: data.overtimes.length,
      shiftSwaps: data.shiftSwaps.length,
      exitClearances: data.exitClearances.length,
      schedules: data.schedules.length,
      payrollPayouts: data.payrollPayouts.length,
    },
    data: {
      employees: data.employees,
      attendance: data.attendance,
      leaves: data.leaves,
      overtimes: data.overtimes,
      shiftSwaps: data.shiftSwaps,
      exitClearances: data.exitClearances,
      schedules: data.schedules,
      payrollSummary,
      payrollPayouts: data.payrollPayouts,
    },
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Triggers a browser file download cleanly for any text/XML/CSV export.
 */
export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Jangan cabut URL sebelum peramban sempat memulai unduhan (Safari/Firefox).
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}