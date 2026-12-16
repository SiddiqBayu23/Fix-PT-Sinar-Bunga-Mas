/**
 * Aturan unggah dokumen karyawan: KTP/KK berupa foto (dikompres 250 KB), sedangkan
 * dokumen pendukung boleh PDF, Word, Excel, atau gambar.
 *
 * Berkas pendukung TIDAK diubah menjadi data URL (baris database akan membengkak),
 * melainkan diunggah apa adanya ke Cloudflare R2 lalu disimpan sebagai object key.
 */

import type { EmployeeDocumentKind } from '../types/hris';

/** Jenis dokumen yang boleh berupa PDF/Word/Excel. */
export const ATTACHMENT_DOC_KINDS = ['ijazah', 'sertifikat', 'lainnya'] as const;

export type AttachmentDocumentKind = (typeof ATTACHMENT_DOC_KINDS)[number];

/** Semua jenis dokumen yang dikenal aplikasi (dipakai saat membaca database). */
export const EMPLOYEE_DOCUMENT_KINDS: EmployeeDocumentKind[] = [
  'ktp',
  'kk',
  ...ATTACHMENT_DOC_KINDS,
];

export function isEmployeeDocumentKind(value: unknown): value is EmployeeDocumentKind {
  return typeof value === 'string' && (EMPLOYEE_DOCUMENT_KINDS as string[]).includes(value);
}

export function isAttachmentDocumentKind(value: unknown): value is AttachmentDocumentKind {
  return typeof value === 'string' && (ATTACHMENT_DOC_KINDS as readonly string[]).includes(value);
}

export const EMPLOYEE_DOCUMENT_LABELS: Record<EmployeeDocumentKind, string> = {
  ktp: 'Scan / Foto KTP',
  kk: 'Scan / Foto Kartu Keluarga (KK)',
  ijazah: 'Ijazah / Sertifikat Pendidikan',
  sertifikat: 'Sertifikat Pelatihan',
  lainnya: 'Dokumen Pendukung Lain',
};

export const EMPLOYEE_DOCUMENT_SHORT_LABELS: Record<EmployeeDocumentKind, string> = {
  ktp: 'KTP',
  kk: 'KK',
  ijazah: 'Ijazah',
  sertifikat: 'Sertifikat',
  lainnya: 'Dokumen lain',
};

/** `accept` untuk input file dokumen pendukung. */
export const ATTACHMENT_ACCEPT =
  '.pdf,.doc,.docx,.xls,.xlsx,.csv,image/jpeg,image/png,image/webp';

export const ALLOWED_ATTACHMENT_EXTENSIONS = [
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'csv',
  'jpg',
  'jpeg',
  'png',
  'webp',
] as const;

/** Batas ukuran berkas pendukung (worker R2 demo juga menolak di atas batas ini). */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_ATTACHMENT_LABEL = '8 MB';

const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export function fileExtension(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec((fileName ?? '').trim());
  return match ? match[1].toLowerCase() : '';
}

/** Format ukuran berkas untuk pesan UI ("2,4 MB"). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function isImageAttachment(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return Boolean(IMAGE_MIME_BY_EXTENSION[fileExtension(file.name)]);
}

/** Objek R2 dianggap gambar bila ekstensinya gambar (untuk preview vs. unduh PDF). */
export function isImageAttachmentKey(objectKey: string): boolean {
  return Boolean(IMAGE_MIME_BY_EXTENSION[fileExtension(objectKey)]);
}

/** Content-Type yang dipakai saat unggah; worker menyimpan yang tidak dikenal sebagai octet-stream. */
export function attachmentContentType(file: Pick<File, 'name' | 'type'>): string {
  if (file.type && file.type.trim()) return file.type.trim().toLowerCase();
  const ext = fileExtension(file.name);
  const known: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv',
    ...IMAGE_MIME_BY_EXTENSION,
  };
  return known[ext] ?? 'application/octet-stream';
}

export interface AttachmentValidation {
  ok: boolean;
  error?: string;
}

/** Scan kontrak bertanda tangan basah & bermaterai: PDF hasil pindai atau foto. */
export const CONTRACT_SCAN_ACCEPT = '.pdf,image/jpeg,image/png,image/webp';
/** PDF scan boleh sampai 8 MB (batas worker R2 untuk folder documents). */
export const CONTRACT_SCAN_MAX_BYTES = 8 * 1024 * 1024;
export const CONTRACT_SCAN_MAX_LABEL = '8 MB';
/** Foto scan akan dikompres ke bawah 2 MB (batas berkas gambar di folder documents). */
export const CONTRACT_SCAN_IMAGE_MAX_BYTES = 1800 * 1024;
const CONTRACT_SCAN_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'] as const;

/** Validasi berkas scan kontrak sebelum diunggah ke R2. */
export function validateContractScanFile(
  file: Pick<File, 'name' | 'type' | 'size'> | null | undefined
): AttachmentValidation {
  if (!file) return { ok: false, error: 'Belum ada berkas yang dipilih.' };
  const extension = fileExtension(file.name);
  if (!(CONTRACT_SCAN_EXTENSIONS as readonly string[]).includes(extension)) {
    return {
      ok: false,
      error: 'Dokumen harus PDF atau foto hasil pindai (JPG/PNG/WebP).',
    };
  }
  if (
    file.type.startsWith('image/') &&
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
  ) {
    return { ok: false, error: 'Gambar harus JPEG, PNG, atau WebP.' };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'Berkas kosong (0 byte).' };
  }
  const isPdf = extension === 'pdf';
  const maxBytes = isPdf ? CONTRACT_SCAN_MAX_BYTES : 10 * 1024 * 1024;
  if (file.size > maxBytes) {
    return {
      ok: false,
      error: isPdf
        ? `Ukuran PDF ${formatFileSize(file.size)} melebihi batas ${CONTRACT_SCAN_MAX_LABEL}.`
        : 'Ukuran foto scan maksimal 10 MB sebelum dikompres.',
    };
  }
  return { ok: true };
}

/** Validasi sebelum unggah: ekstensi, tipe gambar, ukuran, dan berkas kosong. */
export function validateAttachmentFile(
  file: Pick<File, 'name' | 'type' | 'size'> | null | undefined
): AttachmentValidation {
  if (!file) return { ok: false, error: 'Belum ada berkas yang dipilih.' };
  const extension = fileExtension(file.name);
  if (!extension) {
    return { ok: false, error: 'Berkas harus punya ekstensi (mis. .pdf, .docx, .xlsx).' };
  }
  if (!(ALLOWED_ATTACHMENT_EXTENSIONS as readonly string[]).includes(extension)) {
    return {
      ok: false,
      error: `Tipe .${extension} tidak didukung. Yang boleh: ${ALLOWED_ATTACHMENT_EXTENSIONS.join(', ')}.`,
    };
  }
  if (file.type && file.type.startsWith('image/')) {
    const allowedImages = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowedImages.includes(file.type.toLowerCase())) {
      return { ok: false, error: 'Gambar harus JPEG, PNG, atau WebP.' };
    }
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'Berkas kosong (0 byte).' };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      error: `Ukuran berkas ${formatFileSize(file.size)} melebihi batas ${MAX_ATTACHMENT_LABEL}.`,
    };
  }
  return { ok: true };
}

/** Nama berkas asli untuk ditampilkan dari object key (`<kind>_<timestamp>_<nama>`). */
export function attachmentDisplayName(key: string): string {
  const last = (key ?? '').split('/').pop() ?? key;
  const stripped = last.replace(/^[a-z]+_\d{10,}[_-]?/i, '');
  // Bila hasil potongan kosong (mis. "ijazah_1734567890123.pdf"), tampilkan kunci apa adanya.
  if (!stripped || stripped.startsWith('.')) return last;
  return stripped;
}

/** Nama berkas yang aman dipakai di object key R2. */
export function sanitizeAttachmentFileName(fileName: string, maxLength = 80): string {
  const cleaned = (fileName ?? '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^[_.]+/, '')
    .slice(0, maxLength);
  return cleaned || 'dokumen';
}

/** Judul + ukuran ringkas untuk kartu dokumen. */
export function describeAttachment(key: string): string {
  const name = attachmentDisplayName(key);
  return name.length > 0 ? name : key;
}
