/**
 * Ubah dokumen unggahan menjadi **Markdown** di peramban, tanpa server:
 *
 * - `.pdf`        → teks per halaman (pdf.js)
 * - `.docx`       → Markdown hasil konversi (mammoth)
 * - `.xlsx/.xls/.csv` → satu tabel Markdown per sheet (SheetJS)
 * - `.txt/.md`    → teks apa adanya
 *
 * Library berat dimuat **dinamis** (`await import(...)`) supaya bundle awal tidak
 * membengkak; hasil Markdown inilah yang dikirim ke model (dipotong sesuai
 * `MAX_MODEL_CHARS`) dan bisa diunduh sebagai berkas `.md`.
 *
 * Format lama `.doc`/`.ppt`/`.xls` biner tidak didukung → pesan kesalahan jelas,
 * bukan berkas rusak yang tampak berhasil.
 */

export interface ConvertedDocument {
  name: string;
  /** Nama berkas Markdown hasil konversi. */
  markdownName: string;
  mime: string;
  size: number;
  markdown: string;
  /** Catatan non-fatal (mis. halaman tanpa teks). */
  warnings: string[];
}

/** Batas ukuran berkas yang diterima chat AI. */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const MAX_DOCUMENT_LABEL = '8 MB';

/** Batas panjang Markdown yang disimpan per dokumen (localStorage). */
export const MAX_MARKDOWN_CHARS = 60000;

/** Batas teks dokumen yang dikirim ke model, agar konteks tidak meledak. */
export const MAX_MODEL_CHARS = 12000;

export const DOCUMENT_ACCEPT =
  '.pdf,.docx,.xlsx,.xls,.csv,.txt,.md,.markdown';

const SUPPORTED_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'xls', 'csv', 'txt', 'md', 'markdown'];

/** Ekstensi biner Office lama yang tidak bisa dibaca di peramban. */
const LEGACY_BINARY = ['doc', 'ppt', 'pptx', 'rtf', 'odt'];

export function extensionOf(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec((fileName ?? '').trim());
  return match ? match[1].toLowerCase() : '';
}

export function isSupportedDocument(fileName: string): boolean {
  return SUPPORTED_EXTENSIONS.includes(extensionOf(fileName));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function markdownFileName(fileName: string): string {
  const base = (fileName ?? 'dokumen').replace(/\.[^.]+$/, '').trim() || 'dokumen';
  const safe = base.replace(/[^\w\-. ]+/g, '_').slice(0, 80);
  return `${safe}.md`;
}

/** Rapikan spasi hasil ekstraksi: buang spasi ganda & baris kosong berlebih. */
export function normalizeExtractedText(text: string): string {
  return (text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Potong Markdown pada batas karakter, beri catatan bila terpotong. */
export function truncateMarkdown(markdown: string, limit = MAX_MARKDOWN_CHARS): string {
  const text = markdown ?? '';
  if (text.length <= limit) return text;
  return `${text.slice(0, limit).trimEnd()}\n\n_(dipotong — dokumen melebihi ${limit.toLocaleString('id-ID')} karakter)_`;
}

/** Potong untuk konteks model tanpa memotong di tengah baris. */
export function truncateForModel(markdown: string, limit = MAX_MODEL_CHARS): string {
  const text = (markdown ?? '').trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const lastBreak = cut.lastIndexOf('\n');
  return `${(lastBreak > limit * 0.6 ? cut.slice(0, lastBreak) : cut).trimEnd()}\n\n…(isi dokumen dipotong pada ${limit.toLocaleString('id-ID')} karakter)`;
}

function escapeCell(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

/**
 * Tabel Markdown dari array baris; baris pertama dianggap header.
 * Baris kosong dibuang dan jumlah kolom disamakan.
 */
export function rowsToMarkdownTable(rows: unknown[][]): string {
  const cleaned = rows
    .map((row) => (Array.isArray(row) ? row.map(escapeCell) : []))
    .filter((row) => row.some((cell) => cell.length > 0));
  if (cleaned.length === 0) return '';
  const columns = Math.max(...cleaned.map((row) => row.length));
  const pad = (row: string[]) => {
    const copy = [...row];
    while (copy.length < columns) copy.push('');
    return copy;
  };
  const [header, ...body] = cleaned;
  const lines = [
    `| ${pad(header).join(' | ')} |`,
    `| ${new Array(columns).fill('---').join(' | ')} |`,
    ...body.map((row) => `| ${pad(row).join(' | ')} |`),
  ];
  return lines.join('\n');
}

function assertFile(file: File): void {
  if (!file) throw new Error('Belum ada berkas yang dipilih.');
  const extension = extensionOf(file.name);
  if (!extension) throw new Error('Berkas harus punya ekstensi (mis. .pdf, .docx, .xlsx).');
  if (LEGACY_BINARY.includes(extension)) {
    throw new Error(
      `Format .${extension} (Office lama) belum bisa dibaca di peramban. Simpan ulang sebagai .docx/.xlsx lalu unggah lagi.`
    );
  }
  if (!SUPPORTED_EXTENSIONS.includes(extension)) {
    throw new Error(
      `Format .${extension} belum didukung. Yang bisa: ${SUPPORTED_EXTENSIONS.map((item) => `.${item}`).join(', ')}.`
    );
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    throw new Error('Berkas kosong (0 byte).');
  }
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error(`Ukuran berkas ${formatBytes(file.size)} melebihi batas ${MAX_DOCUMENT_LABEL}.`);
  }
}

async function pdfToMarkdown(file: File): Promise<{ markdown: string; warnings: string[] }> {
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  const warnings: string[] = [];
  const parts: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items as Array<{ str?: string; hasEOL?: boolean }>) {
      text += item.str ?? '';
      if (item.hasEOL) text += '\n';
    }
    const clean = normalizeExtractedText(text);
    if (!clean) {
      warnings.push(`Halaman ${pageNumber} tidak memuat teks (kemungkinan hasil scan/gambar).`);
      parts.push(`## Halaman ${pageNumber}\n\n_(tidak ada teks — kemungkinan hasil scan)_`);
      continue;
    }
    parts.push(`## Halaman ${pageNumber}\n\n${clean}`);
  }
  const header = `> Dokumen PDF: **${file.name}** · ${pdf.numPages} halaman · ${formatBytes(file.size)}`;
  return { markdown: normalizeExtractedText(`${header}\n\n${parts.join('\n\n')}`), warnings };
}

async function docxToMarkdown(file: File): Promise<{ markdown: string; warnings: string[] }> {
  // `convertToMarkdown` ada saat runtime tetapi tidak ada di deklarasi tipe mammoth.
  const mammoth = (await import('mammoth')) as unknown as {
    convertToMarkdown: (input: { arrayBuffer: ArrayBuffer }) => Promise<{
      value: string;
      messages?: Array<{ type?: string; message?: string }>;
    }>;
  };
  const result = await mammoth.convertToMarkdown({ arrayBuffer: await file.arrayBuffer() });
  const markdown = normalizeExtractedText(result.value ?? '');
  const warnings = (result.messages ?? [])
    .filter((message) => message.type === 'warning')
    .map((message) => message.message ?? '')
    .filter(Boolean)
    .slice(0, 5);
  return {
    markdown: `> Dokumen Word: **${file.name}** · ${formatBytes(file.size)}\n\n${markdown}`,
    warnings,
  };
}

async function spreadsheetToMarkdown(file: File): Promise<{ markdown: string; warnings: string[] }> {
  const XLSX = await import('xlsx');
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
  const parts: string[] = [];
  const warnings: string[] = [];
  for (const sheetName of workbook.SheetNames ?? []) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      blankrows: false,
      defval: '',
    }) as unknown[][];
    const table = rowsToMarkdownTable(rows);
    if (!table) {
      warnings.push(`Sheet "${sheetName}" kosong.`);
      continue;
    }
    parts.push(`## Sheet: ${sheetName}\n\n${table}`);
  }
  return {
    markdown: normalizeExtractedText(
      `> Spreadsheet: **${file.name}** · ${parts.length} sheet · ${formatBytes(file.size)}\n\n${parts.join('\n\n')}`
    ),
    warnings,
  };
}

async function textToMarkdown(file: File): Promise<{ markdown: string; warnings: string[] }> {
  const text = normalizeExtractedText(await file.text());
  return { markdown: text, warnings: [] };
}

/**
 * Konversi satu berkas menjadi Markdown. Melempar Error berpesan Indonesia bila
 * format tidak didukung / berkas melebihi batas.
 */
export async function convertFileToMarkdown(file: File): Promise<ConvertedDocument> {
  assertFile(file);
  const extension = extensionOf(file.name);
  let result: { markdown: string; warnings: string[] };

  if (extension === 'pdf') result = await pdfToMarkdown(file);
  else if (extension === 'docx') result = await docxToMarkdown(file);
  else if (extension === 'xlsx' || extension === 'xls' || extension === 'csv') {
    result = await spreadsheetToMarkdown(file);
  } else result = await textToMarkdown(file);

  const markdown = truncateMarkdown(result.markdown);
  if (!markdown.trim()) {
    throw new Error(
      'Dokumen tidak memuat teks yang bisa dibaca (kemungkinan hasil scan/gambar). Coba PDF hasil ekspor ulang atau ketik isinya.'
    );
  }
  return {
    name: file.name,
    markdownName: markdownFileName(file.name),
    mime: file.type || 'application/octet-stream',
    size: file.size,
    markdown,
    warnings: result.warnings.slice(0, 5),
  };
}

/** Masking NIK/KK/NPWP 15-16 digit dan nomor rekening sebelum dikirim ke model AI eksternal. */
export function redactSensitiveDocumentText(markdown: string): string {
  return markdown
    .replace(/\b(\d{4})\d{7,8}(\d{4})\b/g, '$1********$2')
    .replace(
      /(\b(?:rekening|no\.?\s*rek(?:ening)?|bank)\b[^\d\n]{0,16})(\d{2})\d{4,14}(\d{2})/gi,
      '$1$2******$3'
    );
}

/** Blok konteks yang disisipkan ke pesan model untuk tiap dokumen. */
export function buildDocumentContext(
  documents: Array<{ name: string; markdown: string }>,
  limit = MAX_MODEL_CHARS
): string {
  return documents
    .map(
      (document) =>
        `### Dokumen: ${document.name}\n\n${truncateForModel(
          redactSensitiveDocumentText(document.markdown),
          limit
        )}`
    )
    .join('\n\n');
}
