import type { ContractScanReviewStatus, Employee, EmployeeContractDocument } from '../types/hris';

/** Status dokumen kontrak bertanda tangan: turunkan dari unggahan bila status belum tercatat. */
export function contractScanStatusOf(
  doc?: Pick<EmployeeContractDocument, 'signedScanUrl' | 'signedScanReviewStatus'>
): ContractScanReviewStatus {
  if (doc?.signedScanReviewStatus) return doc.signedScanReviewStatus;
  return doc?.signedScanUrl ? 'Menunggu' : 'Belum';
}

const CONTRACT_SCAN_STATUS_LABEL: Record<ContractScanReviewStatus, string> = {
  Belum: 'Belum Unggah',
  Menunggu: 'Menunggu Verifikasi',
  Valid: 'Valid',
  Ditolak: 'Ditolak',
};

export function contractScanStatusLabel(status: ContractScanReviewStatus): string {
  return CONTRACT_SCAN_STATUS_LABEL[status];
}

/**
 * Satu pasal kontrak yang sudah diurai dari format teks `clauses`.
 *
 * Format penyimpanan sengaja tetap memakai kolom `clauses text[]` yang sudah ada:
 * setiap elemen adalah satu blok pasal. Baris pertama = judul (boleh berawalan
 * nomor, mis. `4A. TARGET DAN PRODUKTIVITAS`), baris berikutnya = isi. Baris
 * isi yang berawalan angka/penanda otomatis menjadi poin bernomor.
 */
export interface ParsedContractArticle {
  number: string;
  title: string;
  paragraphs: string[];
  items: string[];
}

export const CONTRACT_COMPANY = {
  name: 'PT SINAR BUNGA MAS',
  tagline: 'ONE STOP BUSINESS SERVICES',
  directorName: 'Farendra',
  directorTitle: 'Direktur',
  address: 'Kalibata Utara IV No.46 Kalibata, Jakarta Selatan',
} as const;

/** PKO mengikuti dokumen operasional: tanpa kalimat pembuka, langsung ke identitas mitra. */
export const PKO_INTRO = '';

export const PKO_SUBTITLE =
  'PT SINAR BUNGA MAS MITRA OPERASIONAL PENJUALAN (DSE / TELEMARKETING)';

/** Subjudul kop kontrak; PKO memakai nama perusahaan + unit bisnis dalam satu baris. */
export function contractHeaderSubtitle(contractType: Employee['contractType']): string {
  return contractType === 'PKO'
    ? PKO_SUBTITLE
    : `${CONTRACT_COMPANY.name} — ${CONTRACT_COMPANY.tagline}`;
}

/** Contoh lengkap pasal PKO sesuai dokumen operasional PT Sinar Bunga Mas. */
export function buildPkoSampleClauses(): string[] {
  return [
    [
      '1. BENTUK KEMITRAAN',
      '1. Hubungan para pihak adalah hubungan Kemitraan Operasional.',
      '2. Perjanjian ini bukan perjanjian kerja dan tidak menimbulkan hubungan kerja.',
      '3. PIHAK PERTAMA melakukan administrasi, rekrutmen, dan pengelolaan kemitraan untuk kebutuhan klien.',
      '4. PIHAK KEDUA bertindak sebagai Mitra Operasional Penjualan.',
      '5. Penempatan dilakukan sesuai kebutuhan klien yang bekerja sama dengan PIHAK PERTAMA.',
    ].join('\n'),
    [
      '2. RUANG LINGKUP KEGIATAN',
      'Meliputi DSE, Telemarketing, Canvasser, Sales Lapangan dan kegiatan operasional penjualan lainnya sesuai kebutuhan klien.',
    ].join('\n'),
    [
      '3. PENEMPATAN DAN KETENTUAN OPERASIONAL',
      '1. Seleksi, pelatihan, OJT, evaluasi dan persetujuan penempatan dapat dilakukan oleh klien.',
      '2. KPI, target, standar pelayanan, SOP, produktivitas dan ketentuan operasional ditetapkan oleh klien sesuai kebutuhan operasional klien.',
      '3. PIHAK KEDUA wajib mematuhi ketentuan operasional yang berlaku pada klien selama masa penempatan.',
      '4. Penempatan, pemindahan, penggantian atau penghentian penempatan dapat dilakukan berdasarkan kebutuhan operasional dan kebijakan klien.',
    ].join('\n'),
    [
      '4. IMBAL JASA KEMITRAAN',
      '1. PIHAK KEDUA berhak menerima Imbal Jasa Dasar Kemitraan sesuai ketentuan penempatan yang berlaku pada klien.',
      '2. Dana Imbal Jasa Dasar Kemitraan sepenuhnya berasal dari klien dan disalurkan oleh PIHAK PERTAMA kepada PIHAK KEDUA berdasarkan data penempatan dan pembayaran yang diterima dari klien.',
      '3. PIHAK PERTAMA bertindak sebagai pengelola administrasi kemitraan dan penyalur pembayaran Imbal Jasa Dasar Kemitraan untuk kepentingan klien.',
      '4. PIHAK PERTAMA tidak menetapkan besaran Imbal Jasa Dasar Kemitraan kecuali terdapat kesepakatan tertulis lain.',
      '5. Komisi, bonus dan insentif merupakan kewenangan klien dan dapat dibayarkan langsung oleh klien kepada PIHAK KEDUA.',
      '6. PIHAK PERTAMA tidak bertanggung jawab atas penetapan target, perhitungan maupun pembayaran komisi dan insentif.',
      '7. PIHAK PERTAMA tidak berkewajiban melakukan pembayaran sebelum dana diterima dari klien.',
      '8. Keterlambatan pembayaran akibat keterlambatan pembayaran dari klien tidak dianggap wanprestasi PIHAK PERTAMA.',
      '9. Seluruh pembayaran merupakan imbal jasa kemitraan dan bukan upah atau gaji dalam hubungan kerja.',
    ].join('\n'),
    [
      '4A. TARGET DAN PRODUKTIVITAS',
      '1. Kemitraan berorientasi pada pencapaian target operasional dan penjualan.',
      '2. Evaluasi dilakukan berdasarkan KPI, produktivitas, kualitas layanan dan pencapaian target.',
      '3. Tidak tercapainya target dapat menjadi dasar evaluasi atau pengakhiran kemitraan.',
      '4. Pengakhiran kemitraan berdasarkan ketentuan dalam perjanjian ini tidak menimbulkan hak atas pesangon, uang penghargaan masa kerja, uang penggantian hak maupun hak ketenagakerjaan lainnya sebagaimana hubungan kerja.',
    ].join('\n'),
    [
      '5. KERAHASIAAN DATA',
      '1. PIHAK KEDUA wajib menjaga kerahasiaan data perusahaan, klien, pelanggan, database, dokumen dan informasi bisnis.',
      '2. Dilarang memperbanyak, memindahkan, menyimpan, menjual atau menyebarluaskan data tanpa izin.',
      '3. Kewajiban kerahasiaan tetap berlaku meskipun kemitraan berakhir.',
      '4. Pelanggaran dapat menimbulkan tuntutan ganti rugi dan tindakan hukum.',
    ].join('\n'),
    [
      '6. PENGGUNAAN DATA DAN DATABASE',
      'Seluruh data pelanggan, prospek, database dan informasi yang diperoleh selama kemitraan merupakan milik perusahaan dan/atau klien.',
    ].join('\n'),
    [
      '7. LARANGAN',
      'Dilarang menyalahgunakan nama perusahaan, menerima pembayaran tanpa izin, melakukan pungutan liar, menggunakan data pelanggan untuk kepentingan pribadi atau melakukan tindakan yang merugikan perusahaan maupun klien.',
    ].join('\n'),
    [
      '8. FRAUD DAN PELANGGARAN BERAT',
      'Fraud meliputi pemalsuan data, pelanggan fiktif, manipulasi transaksi, penyalahgunaan database, penggelapan dana dan tindakan lain yang menimbulkan kerugian.',
    ].join('\n'),
    [
      '9. KODE ETIK MITRA',
      'PIHAK KEDUA wajib menjaga nama baik perusahaan dan klien, berperilaku profesional, mematuhi SOP dan menjaga kerahasiaan informasi.',
    ].join('\n'),
    [
      '10. HUBUNGAN DENGAN KLIEN',
      'Selama kemitraan berlangsung dan 12 bulan setelah berakhirnya kemitraan, PIHAK KEDUA tidak diperkenankan menjalin kerja sama langsung dengan klien tanpa persetujuan tertulis.',
    ].join('\n'),
    [
      '11. PENGEMBALIAN ASET DAN DOKUMEN',
      'Pada saat kemitraan berakhir, PIHAK KEDUA wajib mengembalikan seluruh identitas, dokumen, data, perangkat maupun aset yang berkaitan dengan perusahaan atau klien.',
    ].join('\n'),
    [
      '12. PENGAKHIRAN KEMITRAAN',
      '1. Perjanjian berlaku sejak ditandatangani.',
      '2. Kemitraan dapat berakhir karena pengunduran diri, berakhirnya penempatan, kebijakan klien, pelanggaran ketentuan atau alasan operasional lainnya.',
      '3. PIHAK PERTAMA berhak mengakhiri kemitraan sewaktu-waktu apabila penempatan pada klien berakhir atau atas permintaan klien.',
      '4. Berakhirnya kemitraan tidak menghapus kewajiban kerahasiaan dan kewajiban lainnya yang tetap berlaku.',
    ].join('\n'),
    [
      '13. FORCE MAJEURE',
      'Para pihak dibebaskan dari kewajiban yang tidak dapat dilaksanakan akibat keadaan kahar.',
    ].join('\n'),
    [
      '14. KEPATUHAN HUKUM DAN PERPAJAKAN',
      '1. PIHAK KEDUA bertanggung jawab memenuhi kewajiban perpajakan sesuai ketentuan yang berlaku.',
      '2. Apabila diwajibkan oleh ketentuan perpajakan, PIHAK PERTAMA dan/atau klien berhak melakukan pemotongan, pemungutan atau pelaporan pajak.',
      '3. PIHAK KEDUA wajib memberikan data yang diperlukan untuk pelaksanaan kewajiban perpajakan.',
    ].join('\n'),
    [
      '14A. KEMANDIRIAN MITRA',
      '1. PIHAK KEDUA merupakan mitra independen.',
      '2. Perjanjian ini tidak dimaksudkan untuk membentuk hubungan kerja.',
      '3. Keikutsertaan dalam pelatihan, briefing, evaluasi atau fasilitas tertentu tidak serta-merta menimbulkan hubungan kerja.',
    ].join('\n'),
    [
      '14B. JAMINAN SOSIAL DAN PERLINDUNGAN',
      '1. PIHAK KEDUA memahami dan menyetujui bahwa hubungan para pihak berdasarkan Perjanjian ini merupakan hubungan kemitraan dan bukan hubungan kerja sebagaimana dimaksud dalam peraturan perundang-undangan ketenagakerjaan.',
      '2. PIHAK KEDUA bertanggung jawab secara mandiri atas kepesertaan dalam program jaminan sosial, asuransi, atau bentuk perlindungan lainnya sesuai kebutuhan dan ketentuan yang berlaku.',
      '3. PIHAK PERTAMA tidak berkewajiban mendaftarkan, membayarkan iuran, maupun menyediakan fasilitas BPJS Kesehatan, BPJS Ketenagakerjaan, atau program kesejahteraan tenaga kerja lainnya kepada PIHAK KEDUA, kecuali apabila diwajibkan oleh peraturan perundang-undangan atau disepakati secara tertulis oleh para pihak.',
      '4. Apabila PIHAK PERTAMA dan/atau klien memberikan fasilitas perlindungan, asuransi, atau program sejenis kepada PIHAK KEDUA, maka fasilitas tersebut diberikan semata-mata untuk mendukung pelaksanaan kegiatan operasional dan tidak dapat ditafsirkan sebagai timbulnya hubungan kerja antara para pihak.',
      '5. PIHAK KEDUA membebaskan PIHAK PERTAMA dari segala tuntutan yang berkaitan dengan manfaat ketenagakerjaan, jaminan sosial tenaga kerja, maupun hak-hak lain yang secara hukum hanya timbul dalam hubungan kerja, sepanjang tidak diwajibkan oleh peraturan perundang-undangan yang berlaku.',
    ].join('\n'),
    [
      '15. PENYELESAIAN PERSELISIHAN',
      'Perselisihan diselesaikan terlebih dahulu secara musyawarah. Apabila tidak tercapai kesepakatan, para pihak memilih domisili hukum pada Pengadilan Negeri sesuai kedudukan PIHAK PERTAMA.',
    ].join('\n'),
  ];
}

const EXPLICIT_HEADING = /^(?:PASAL\s+)?([0-9]{1,2}[A-Z]?)\s*[-–.:]\s*(.+)$/i;
const PASAL_ONLY = /^PASAL\s+([0-9]{1,2}[A-Z]?)\s*[-–.:]?\s*(.*)$/i;
const LIST_PREFIX = /^(?:[-•*]|\d+[.)])\s*(.+)$/;

function parseArticleBlock(raw: string): Omit<ParsedContractArticle, 'number'> & { number?: string } {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { title: '', paragraphs: [], items: [] };
  }

  let heading = lines[0];
  let number: string | undefined;
  const explicit = heading.match(EXPLICIT_HEADING);
  const pasalOnly = heading.match(PASAL_ONLY);
  if (explicit) {
    number = explicit[1].toUpperCase();
    heading = explicit[2].trim();
  } else if (pasalOnly) {
    number = pasalOnly[1].toUpperCase();
    heading = pasalOnly[2].trim();
  }

  const paragraphs: string[] = [];
  const items: string[] = [];
  for (const line of lines.slice(1)) {
    const item = line.match(LIST_PREFIX);
    if (item) items.push(item[1].trim());
    else paragraphs.push(line);
  }
  return { number, title: heading, paragraphs, items };
}

/**
 * Mengurai `clauses` menjadi pasal siap tampil. Elemen lama yang hanya satu baris
 * (belum memakai format judul + isi) tetap ditampilkan sebagai poin pada satu
 * pasal "KETENTUAN UMUM" agar kontrak lama tidak kehilangan isi.
 */
export function parseContractClauses(clauses: string[]): ParsedContractArticle[] {
  const articles: Array<Omit<ParsedContractArticle, 'number'> & { number?: string }> = [];
  let legacyItems: string[] = [];

  const flushLegacy = () => {
    if (legacyItems.length === 0) return;
    articles.push({
      title: 'KETENTUAN UMUM',
      paragraphs: [],
      items: legacyItems,
    });
    legacyItems = [];
  };

  for (const raw of clauses) {
    const text = String(raw ?? '').trim();
    if (!text) continue;
    if (!text.includes('\n')) {
      legacyItems.push(text);
      continue;
    }
    flushLegacy();
    articles.push(parseArticleBlock(text));
  }
  flushLegacy();

  let lastNumber = 0;
  return articles.map((article) => {
    if (article.number) {
      const parsed = Number.parseInt(article.number, 10);
      if (Number.isFinite(parsed)) lastNumber = parsed;
      return { ...article, number: article.number };
    }
    lastNumber += 1;
    return { ...article, number: String(lastNumber) };
  });
}

export interface ContractIdentity {
  name: string;
  nik: string;
  address: string;
  phone: string;
  position: string;
  /** Gabungan divisi • wilayah • proyek untuk kontrak kerja biasa. */
  placement: string;
  /** Wilayah kerja mentah; dipakai PKO agar tertulis "DSE Salatiga". */
  workRegion: string;
  /** Nama proyek/klien mentah; fallback penempatan PKO. */
  projectName: string;
  division: string;
  email: string;
}

/** Baris "Posisi sebagai" pada identitas kontrak. */
export function contractPositionLine(
  identity: ContractIdentity,
  contractType: Employee['contractType']
): string {
  if (contractType !== 'PKO') {
    return identity.placement
      ? `${identity.position} — ${identity.placement}`
      : identity.position;
  }
  return [identity.position, identity.workRegion || identity.projectName || identity.division]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' ');
}

/** Identitas Pihak Kedua: utamakan data KTP, lalu fallback ke data kepegawaian. */
export function resolveContractIdentity(
  employee: Pick<
    Employee,
    | 'name'
    | 'nik'
    | 'address'
    | 'phone'
    | 'position'
    | 'division'
    | 'email'
    | 'ktpNumber'
    | 'ktpAddress'
    | 'fullNameKtp'
    | 'workRegion'
    | 'projectName'
  >
): ContractIdentity {
  const placement = [employee.division, employee.workRegion, employee.projectName]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter(Boolean)
    .filter((value, index, list) => list.indexOf(value) === index)
    .join(' • ');
  return {
    name: (employee.fullNameKtp ?? '').trim() || employee.name,
    nik: (employee.ktpNumber ?? '').trim() || employee.nik,
    address: (employee.ktpAddress ?? '').trim() || employee.address,
    phone: employee.phone,
    position: employee.position,
    placement,
    workRegion: (employee.workRegion ?? '').trim(),
    projectName: (employee.projectName ?? '').trim(),
    division: employee.division,
    email: employee.email,
  };
}

export function safeContractFileName(
  employee: Pick<Employee, 'name' | 'nik' | 'ktpNumber'>,
  document: Pick<EmployeeContractDocument, 'contractType'> &
    Partial<Pick<EmployeeContractDocument, 'contractNumber'>>
): string {
  const type = document.contractType ?? 'KONTRAK';
  const nik = (employee.ktpNumber ?? '').trim() || employee.nik;
  const name = ((employee.name ?? '').trim() || 'Karyawan')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `${type}-${nik}-${name}.pdf`;
}
