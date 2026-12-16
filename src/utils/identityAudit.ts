/**
 * Audit identitas karyawan: cek NIK/KTP, nomor KK, dan kecocokannya dengan data
 * profil di aplikasi.
 *
 * Semua pemeriksaan berjalan lokal (tanpa mengirim data pribadi ke model AI):
 * - struktur NIK 16 digit (kode wilayah, tanggal lahir DDMMYY dengan +40 untuk
 *   perempuan, nomor urut) lalu membandingkan tanggal lahir & jenis kelamin
 *   hasil turunan NIK dengan data profil;
 * - nomor KK 16 digit dan kelengkapan dokumen (status unggah/validasi KTP & KK);
 * - kecocokan nama (KTP vs nama karyawan), alamat KTP vs domisili, dan nama ibu
 *   kandung sebagai syarat administrasi.
 *
 * Dipakai chat AI: "cek KTP karyawan", "validasi KK", "cocokkan NIK dengan data".
 */

export type IdentitySeverity = 'error' | 'warning';

export type IdentityIssueCode =
  | 'nik_missing'
  | 'nik_length'
  | 'nik_region'
  | 'nik_birth'
  | 'nik_sequence'
  | 'nik_birth_mismatch'
  | 'nik_gender_mismatch'
  | 'name_mismatch'
  | 'kk_missing'
  | 'kk_length'
  | 'mother_missing'
  | 'address_missing'
  | 'address_mismatch'
  | 'ktp_doc_missing'
  | 'ktp_doc_rejected'
  | 'ktp_doc_pending'
  | 'kk_doc_missing'
  | 'kk_doc_rejected'
  | 'kk_doc_pending';

export const IDENTITY_ISSUE_LABELS: Record<IdentityIssueCode, string> = {
  nik_missing: 'NIK belum diisi',
  nik_length: 'NIK bukan 16 digit',
  nik_region: 'Kode wilayah NIK tidak wajar',
  nik_birth: 'Tanggal lahir pada NIK tidak valid',
  nik_sequence: 'Nomor urut NIK 0000',
  nik_birth_mismatch: 'Tanggal lahir NIK ≠ profil',
  nik_gender_mismatch: 'Jenis kelamin NIK ≠ profil',
  name_mismatch: 'Nama KTP ≠ nama karyawan',
  kk_missing: 'Nomor KK belum diisi',
  kk_length: 'Nomor KK bukan 16 digit',
  mother_missing: 'Nama ibu kandung kosong',
  address_missing: 'Alamat KTP kosong',
  address_mismatch: 'Alamat KTP ≠ domisili',
  ktp_doc_missing: 'Foto KTP belum diunggah',
  ktp_doc_rejected: 'Foto KTP ditolak',
  ktp_doc_pending: 'Foto KTP menunggu validasi',
  kk_doc_missing: 'Foto KK belum diunggah',
  kk_doc_rejected: 'Foto KK ditolak',
  kk_doc_pending: 'Foto KK menunggu validasi',
};

export interface IdentityFinding {
  code: IdentityIssueCode;
  severity: IdentitySeverity;
  message: string;
  suggestion: string;
}

/** Data profil minimal yang dibutuhkan audit (subset `Employee`). */
export interface IdentitySubject {
  uid: string;
  name: string;
  division: string;
  active: boolean;
  ktpNumber?: string;
  kkNumber?: string;
  fullNameKtp?: string;
  birthDate?: string;
  birthPlace?: string;
  gender?: string;
  ktpAddress?: string;
  address?: string;
  motherName?: string;
}

/** Status dokumen per karyawan (dari `evaluateEmployeeDocumentVerification`). */
export interface IdentityDocumentStatus {
  ktp: string;
  kk: string;
  notes?: string;
}

export interface NikParse {
  digits: string;
  valid: boolean;
  birthDate: string | null;
  gender: 'L' | 'P' | null;
  regionCode: string;
  problems: Array<{ code: IdentityIssueCode; message: string }>;
}

export function normalizeDigits(value: unknown): string {
  return String(value ?? '').replace(/[^0-9]/g, '');
}

const MIN_PROVINCE = 11;
const MAX_PROVINCE = 94;

/**
 * Urai NIK: 6 digit wilayah + DDMMYY + 4 digit urut.
 * Hari lahir perempuan ditambah 40 (mis. 45 = tanggal 5, perempuan).
 */
export function parseNik(value: unknown): NikParse {
  const digits = normalizeDigits(value);
  const problems: NikParse['problems'] = [];
  const empty: NikParse = {
    digits,
    valid: false,
    birthDate: null,
    gender: null,
    regionCode: digits.slice(0, 6),
    problems,
  };
  if (!digits) {
    problems.push({ code: 'nik_missing', message: 'NIK kosong.' });
    return empty;
  }
  if (digits.length !== 16) {
    problems.push({
      code: 'nik_length',
      message: `NIK berisi ${digits.length} digit (harus 16).`,
    });
    return { ...empty, digits, regionCode: digits.slice(0, 6) };
  }

  const province = Number(digits.slice(0, 2));
  if (!Number.isFinite(province) || province < MIN_PROVINCE || province > MAX_PROVINCE) {
    problems.push({
      code: 'nik_region',
      message: `Kode provinsi "${digits.slice(0, 2)}" tidak lazim (${MIN_PROVINCE}–${MAX_PROVINCE}).`,
    });
  }

  const rawDay = Number(digits.slice(6, 8));
  const month = Number(digits.slice(8, 10));
  const shortYear = Number(digits.slice(10, 12));
  const female = rawDay > 40;
  const day = female ? rawDay - 40 : rawDay;
  const sequence = digits.slice(12, 16);

  let birthDate: string | null = null;
  let gender: 'L' | 'P' | null = null;
  const dateProblems: string[] = [];
  if (!Number.isFinite(month) || month < 1 || month > 12) {
    dateProblems.push(`bulan lahir "${digits.slice(8, 10)}" tidak valid`);
  }
  if (!Number.isFinite(day) || day < 1 || day > 31) {
    dateProblems.push(`tanggal lahir "${digits.slice(6, 8)}" tidak valid`);
  }
  if (dateProblems.length === 0) {
    const year = shortYear <= 40 ? 2000 + shortYear : 1900 + shortYear;
    const candidate = new Date(Date.UTC(year, month - 1, day));
    const matches =
      candidate.getUTCFullYear() === year &&
      candidate.getUTCMonth() === month - 1 &&
      candidate.getUTCDate() === day;
    if (!matches) {
      dateProblems.push(`tanggal ${day}-${month}-${year} tidak ada di kalender`);
    } else {
      birthDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(
        day
      ).padStart(2, '0')}`;
      gender = female ? 'P' : 'L';
    }
  }
  if (dateProblems.length > 0) {
    problems.push({ code: 'nik_birth', message: `Tanggal lahir pada NIK: ${dateProblems.join('; ')}.` });
  }
  if (sequence === '0000') {
    problems.push({ code: 'nik_sequence', message: 'Nomor urut NIK "0000" tidak wajar.' });
  }

  return {
    digits,
    valid: problems.length === 0,
    birthDate,
    gender,
    regionCode: digits.slice(0, 6),
    problems,
  };
}

export interface KkParse {
  digits: string;
  valid: boolean;
  problems: Array<{ code: IdentityIssueCode; message: string }>;
}

/** Nomor Kartu Keluarga: 16 digit (kode wilayah + nomor urut). */
export function parseKkNumber(value: unknown): KkParse {
  const digits = normalizeDigits(value);
  const problems: KkParse['problems'] = [];
  if (!digits) {
    problems.push({ code: 'kk_missing', message: 'Nomor KK kosong.' });
    return { digits, valid: false, problems };
  }
  if (digits.length !== 16) {
    problems.push({ code: 'kk_length', message: `Nomor KK berisi ${digits.length} digit (harus 16).` });
    return { digits, valid: false, problems };
  }
  const province = Number(digits.slice(0, 2));
  if (province < MIN_PROVINCE || province > MAX_PROVINCE) {
    problems.push({
      code: 'kk_length',
      message: `Kode provinsi pada KK "${digits.slice(0, 2)}" tidak lazim.`,
    });
  }
  return { digits, valid: problems.length === 0, problems };
}

function normalizeText(value: string): string[] {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((token) => token.length > 1);
}

/** Kemiripan dua nama/alamat 0..1 (irisan token + rasio panjang). */
export function tokenSimilarity(a: string, b: string): number {
  const left = normalizeText(a);
  const right = normalizeText(b);
  if (left.length === 0 || right.length === 0) return 0;
  if (left.join(' ') === right.join(' ')) return 1;
  let shared = 0;
  for (const token of left) {
    if (right.some((other) => other === token || other.startsWith(token) || token.startsWith(other))) {
      shared += 1;
    }
  }
  return shared / Math.max(left.length, right.length);
}

const NAME_THRESHOLD = 0.75;
const ADDRESS_THRESHOLD = 0.5;

/** Audit satu karyawan: NIK, KK, kecocokan nama/tanggal lahir/alamat, dan dokumen. */
export function auditEmployeeIdentity(
  subject: IdentitySubject,
  documents?: IdentityDocumentStatus
): IdentityFinding[] {
  const findings: IdentityFinding[] = [];
  const add = (
    code: IdentityIssueCode,
    severity: IdentitySeverity,
    message: string,
    suggestion: string
  ) => findings.push({ code, severity, message, suggestion });

  const nik = parseNik(subject.ktpNumber);
  const HARD_NIK_CODES: IdentityIssueCode[] = ['nik_missing', 'nik_length'];
  for (const problem of nik.problems) {
    // NIK kosong/pendek = data wajib hilang (galat). Struktur yang tidak wajar
    // (kode wilayah, tanggal lahir, nomor urut) bisa berasal dari NIK sintetis
    // atau salah input → ditandai untuk diperiksa, bukan divonis salah.
    add(
      problem.code,
      HARD_NIK_CODES.includes(problem.code) ? 'error' : 'warning',
      problem.message,
      'Periksa ulang NIK pada detail karyawan terhadap KTP (16 digit).'
    );
  }

  // Tanggal lahir & jenis kelamin hasil turunan NIK harus cocok dengan profil.
  if (nik.birthDate && subject.birthDate && nik.birthDate !== subject.birthDate) {
    add(
      'nik_birth_mismatch',
      'warning',
      `NIK menunjukkan lahir ${nik.birthDate}, profil mencatat ${subject.birthDate}.`,
      'Cocokkan dengan KTP: salah satu data perlu dikoreksi.'
    );
  }
  if (nik.gender) {
    const profileGender = String(subject.gender ?? '').trim().toUpperCase();
    const expected = nik.gender === 'P' ? ['P', 'PEREMPUAN', 'WANITA', 'F'] : ['L', 'LAKI-LAKI', 'PRIA', 'M'];
    if (profileGender && !expected.includes(profileGender)) {
      add(
        'nik_gender_mismatch',
        'warning',
        `NIK menunjukkan jenis kelamin ${nik.gender === 'P' ? 'perempuan' : 'laki-laki'}, profil "${subject.gender}".`,
        'Periksa kembali digit tanggal lahir pada NIK atau data profil.'
      );
    }
  }

  // Nama pada KTP vs nama yang dipakai di aplikasi.
  if (subject.fullNameKtp && subject.name) {
    const similarity = tokenSimilarity(subject.fullNameKtp, subject.name);
    if (similarity < NAME_THRESHOLD) {
      add(
        'name_mismatch',
        'warning',
        `Nama pada KTP "${subject.fullNameKtp}" berbeda dari nama karyawan "${subject.name}" (kemiripan ${Math.round(
          similarity * 100
        )}%).`,
        'Pastikan nama aplikasi adalah nama resmi; bila bukan, samakan dengan KTP.'
      );
    }
  }

  const kk = parseKkNumber(subject.kkNumber);
  for (const problem of kk.problems) {
    add(
      problem.code,
      'error',
      problem.message,
      'Isi nomor KK 16 digit pada detail karyawan (lihat kolom "No. KK" di KK).'
    );
  }

  if (!String(subject.motherName ?? '').trim()) {
    add(
      'mother_missing',
      'warning',
      'Nama ibu kandung belum diisi.',
      'Lengkapi untuk syarat administrasi BPJS/kepegawaian.'
    );
  }

  const ktpAddress = String(subject.ktpAddress ?? '').trim();
  const homeAddress = String(subject.address ?? '').trim();
  if (!ktpAddress) {
    add('address_missing', 'warning', 'Alamat sesuai KTP belum diisi.', 'Isi alamat KTP pada detail karyawan.');
  } else if (homeAddress && tokenSimilarity(ktpAddress, homeAddress) < ADDRESS_THRESHOLD) {
    add(
      'address_mismatch',
      'warning',
      'Alamat KTP berbeda jauh dengan alamat domisili.',
      'Wajar bila berbeda; pastikan alamat domisili memang tempat tinggal saat ini.'
    );
  }

  if (documents) {
    if (documents.ktp === 'Belum Diunggah') {
      add('ktp_doc_missing', 'error', 'Foto/scan KTP belum diunggah.', 'Minta karyawan mengunggah foto KTP.');
    } else if (documents.ktp === 'Ditolak') {
      add(
        'ktp_doc_rejected',
        'error',
        `Foto KTP ditolak${documents.notes ? `: ${documents.notes}` : '.'}`,
        'Minta unggah ulang foto KTP yang jelas.'
      );
    } else if (documents.ktp !== 'Valid') {
      add('ktp_doc_pending', 'warning', 'Foto KTP menunggu validasi.', 'Buka Validasi KTP/KK untuk menyetujui.');
    }

    if (documents.kk === 'Belum Diunggah') {
      add('kk_doc_missing', 'error', 'Foto/scan KK belum diunggah.', 'Minta karyawan mengunggah foto KK.');
    } else if (documents.kk === 'Ditolak') {
      add(
        'kk_doc_rejected',
        'error',
        `Foto KK ditolak${documents.notes ? `: ${documents.notes}` : '.'}`,
        'Minta unggah ulang foto KK yang jelas.'
      );
    } else if (documents.kk !== 'Valid') {
      add('kk_doc_pending', 'warning', 'Foto KK menunggu validasi.', 'Buka Validasi KTP/KK untuk menyetujui.');
    }
  }

  return findings.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1));
}

export interface IdentityAuditResult {
  uid: string;
  name: string;
  division: string;
  ktpNumber: string;
  kkNumber: string;
  findings: IdentityFinding[];
  errors: number;
  warnings: number;
  score: number;
}

export interface IdentityAuditSummary {
  total: number;
  clean: number;
  withFindings: number;
  errors: number;
  warnings: number;
  results: IdentityAuditResult[];
  byCode: Array<{ code: IdentityIssueCode; label: string; count: number; severity: IdentitySeverity }>;
}

/**
 * Audit sekumpulan karyawan (bawaan: hanya yang aktif).
 * `score` 100 = tidak ada temuan, turun 15 per galat dan 5 per peringatan.
 */
export function summarizeIdentityAudit(
  subjects: IdentitySubject[],
  documentsByUid: Record<string, IdentityDocumentStatus> = {},
  options: { includeInactive?: boolean } = {}
): IdentityAuditSummary {
  const targets = options.includeInactive ? subjects : subjects.filter((subject) => subject.active);
  const results: IdentityAuditResult[] = targets
    .map((subject) => {
      const findings = auditEmployeeIdentity(subject, documentsByUid[subject.uid]);
      const errors = findings.filter((finding) => finding.severity === 'error').length;
      const warnings = findings.length - errors;
      return {
        uid: subject.uid,
        name: subject.name,
        division: subject.division,
        ktpNumber: normalizeDigits(subject.ktpNumber),
        kkNumber: normalizeDigits(subject.kkNumber),
        findings,
        errors,
        warnings,
        score: Math.max(0, 100 - errors * 15 - warnings * 5),
      };
    })
    .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name, 'id'));

  const codeCount = new Map<IdentityIssueCode, { count: number; severity: IdentitySeverity }>();
  for (const result of results) {
    for (const finding of result.findings) {
      const current = codeCount.get(finding.code);
      if (current) current.count += 1;
      else codeCount.set(finding.code, { count: 1, severity: finding.severity });
    }
  }

  return {
    total: results.length,
    clean: results.filter((result) => result.findings.length === 0).length,
    withFindings: results.filter((result) => result.findings.length > 0).length,
    errors: results.reduce((sum, result) => sum + result.errors, 0),
    warnings: results.reduce((sum, result) => sum + result.warnings, 0),
    results,
    byCode: Array.from(codeCount, ([code, info]) => ({
      code,
      label: IDENTITY_ISSUE_LABELS[code],
      count: info.count,
      severity: info.severity,
    })).sort((a, b) => b.count - a.count),
  };
}

/** NIK/KK disamarkan di kartu chat: 4 digit awal + 4 digit akhir. */
export function maskIdentityNumber(value: string): string {
  const digits = normalizeDigits(value);
  if (!digits) return '—';
  if (digits.length <= 8) return digits;
  return `${digits.slice(0, 4)}${'•'.repeat(Math.max(0, digits.length - 8))}${digits.slice(-4)}`;
}

/** Tabel siap tampil/unduh: satu baris per karyawan (NIK/KK disamarkan). */
export function buildIdentityAuditTable(summary: IdentityAuditSummary): {
  headers: string[];
  rows: string[][];
} {
  return {
    headers: ['Nama', 'Divisi', 'NIK', 'No. KK', 'Skor', 'Galat', 'Peringatan', 'Temuan'],
    rows: summary.results.map((result) => [
      result.name,
      result.division,
      maskIdentityNumber(result.ktpNumber),
      maskIdentityNumber(result.kkNumber),
      String(result.score),
      String(result.errors),
      String(result.warnings),
      result.findings.length > 0
        ? result.findings.map((finding) => IDENTITY_ISSUE_LABELS[finding.code]).join('; ')
        : 'Lengkap',
    ]),
  };
}

/** Rangkuman teks Markdown untuk balasan chat. */
export function buildIdentityAuditNarrative(
  summary: IdentityAuditSummary,
  options: { employeeName?: string; limit?: number } = {}
): string {
  const limit = options.limit ?? 6;
  if (summary.total === 0) {
    return 'Tidak ada karyawan aktif yang bisa diperiksa.';
  }
  const lines: string[] = [];
  lines.push(
    options.employeeName
      ? `Audit identitas untuk **${options.employeeName}**.`
      : `Audit identitas ${summary.total} karyawan aktif: **${summary.clean} lengkap**, **${summary.withFindings} perlu perbaikan** (${summary.errors} galat, ${summary.warnings} peringatan).`
  );

  if (summary.byCode.length > 0) {
    lines.push('', '**Temuan terbanyak**');
    for (const item of summary.byCode.slice(0, 6)) {
      lines.push(`- ${item.label}: ${item.count} karyawan`);
    }
  }

  const worst = summary.results.filter((result) => result.findings.length > 0).slice(0, limit);
  if (worst.length > 0) {
    lines.push('', '**Perlu ditindaklanjuti**');
    for (const result of worst) {
      const first = result.findings[0];
      lines.push(
        `- ${result.name} (${result.division}) — skor ${result.score}: ${first.message} → ${first.suggestion}`
      );
    }
    if (summary.withFindings > worst.length) {
      lines.push(`- … dan ${summary.withFindings - worst.length} karyawan lain (lihat tabel).`);
    }
  }

  const structural = summary.results.filter((result) =>
    result.findings.some((finding) =>
      ['nik_region', 'nik_birth', 'nik_sequence'].includes(finding.code)
    )
  ).length;
  if (summary.total > 0 && structural / summary.total >= 0.5) {
    lines.push(
      '',
      `Catatan data: **${structural} dari ${summary.total} NIK tidak berstruktur standar**. Pada data demo, NIK memang dibuat otomatis (sintetis) — pada data asli, periksa ulang input NIK terhadap KTP.`
    );
  }

  lines.push(
    '',
    'Catatan: pemeriksaan NIK/KK dilakukan dari struktur nomor dan data profil di aplikasi; foto KTP/KK tetap perlu divalidasi manual di menu **Validasi KTP/KK**.'
  );
  return lines.join('\n');
}

const AUDIT_VERB = /(cek|periksa|validasi|verifikasi|audit|cocokkan|cocokan|bandingkan|telusuri)/i;
const IDENTITY_HINT = /(\bktp\b|\bkk\b|kartu keluarga|\bnik\b|identitas|no\.? kk|nomor kk)/i;

/** Deteksi permintaan audit identitas dari bahasa alami (tanpa memanggil model). */
export function detectIdentityAuditIntent(
  text: string,
  employeeNames: Array<{ uid: string; name: string }> = []
): { employeeUid?: string; employeeName?: string } | null {
  const source = (text ?? '').trim();
  if (!source) return null;
  if (!IDENTITY_HINT.test(source) || !AUDIT_VERB.test(source)) return null;
  // Jangan bajak permintaan ekspor berkas identitas.
  if (/(excel|csv|download|unduh|ekspor|export)/i.test(source) && !AUDIT_VERB.test(source)) return null;

  const match = employeeNames.find((employee) => {
    const normalized = employee.name.toLowerCase();
    return normalized.length > 3 && source.toLowerCase().includes(normalized);
  });
  if (match) return { employeeUid: match.uid, employeeName: match.name };

  // Coba cocokkan nama sebagian (minimal 2 kata).
  const words: string[] = source.toLowerCase().match(/[a-z]{3,}/g) ?? [];
  for (const employee of employeeNames) {
    const tokens = employee.name.toLowerCase().split(/\s+/).filter((token) => token.length > 2);
    if (tokens.length < 2) continue;
    const hits = tokens.filter((token) => words.includes(token)).length;
    if (hits >= Math.min(2, tokens.length)) {
      return { employeeUid: employee.uid, employeeName: employee.name };
    }
  }
  // Audit umum (semua karyawan aktif) — intent terdeteksi tanpa menyebut nama.
  return {};
}
