import { jsPDF } from 'jspdf';
import type { Employee, EmployeeContractDocument } from '../types/hris';
import { contractTypeFullLabel } from './hrisLogic';
import {
  CONTRACT_COMPANY,
  PKO_SUBTITLE,
  contractPositionLine,
  parseContractClauses,
  resolveContractIdentity,
  safeContractFileName,
} from './contractText';

type ContractPdfSource = Pick<
  EmployeeContractDocument,
  | 'contractNumber'
  | 'introText'
  | 'clauses'
  | 'notes'
  | 'contractType'
  | 'signatureDataUrl'
  | 'consentAt'
  | 'signedAt'
>;

/** Ukuran A4 dalam poin (1 pt = 1/72 inci), sama dengan margin 2 cm dokumen Word lama. */
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 56.7;
const CONTENT_W = PAGE_W - MARGIN * 2;
/** Ruang kaki halaman: nomor dokumen + "Halaman x dari y". */
const FOOTER_H = 34;
const BOTTOM = PAGE_H - MARGIN - FOOTER_H;
const LINE_FACTOR = 1.45;

type FontStyle = 'normal' | 'bold' | 'italic' | 'bolditalic';
type TextAlign = 'left' | 'center' | 'justify';

interface PdfCursor {
  doc: jsPDF;
  /** Baseline baris berikutnya, dihitung dari tepi atas halaman (jsPDF: y makin ke bawah). */
  y: number;
}

interface ParagraphOptions {
  style?: FontStyle;
  size?: number;
  align?: TextAlign;
  indent?: number;
  before?: number;
  after?: number;
}

function setFont(cursor: PdfCursor, style: FontStyle, size: number) {
  cursor.doc.setFont('times', style);
  cursor.doc.setFontSize(size);
}

/** Pindah halaman bila tinggi blok tidak lagi muat di badan halaman. */
function ensureSpace(cursor: PdfCursor, height: number) {
  if (cursor.y + height <= BOTTOM) return;
  cursor.doc.addPage();
  cursor.y = MARGIN;
}

/** Tulis satu baris yang sudah dipecah: rata kiri/kanan-tengah, atau justify manual per kata. */
function drawLine(cursor: PdfCursor, line: string, options: ParagraphOptions, justify: boolean) {
  const { doc } = cursor;
  const text = line.trimEnd();
  if (!text) return;
  const indent = options.indent ?? 0;
  const x = MARGIN + indent;
  const align = options.align ?? 'left';
  const baseline = cursor.y + (options.size ?? 11);

  if (align === 'center') {
    doc.text(text, MARGIN + CONTENT_W / 2, baseline, { align: 'center' });
    return;
  }
  if (align === 'justify' && justify) {
    const words = text.split(/\s+/).filter(Boolean);
    const width = CONTENT_W - indent;
    const wordsWidth = words.reduce((sum, word) => sum + doc.getTextWidth(word), 0);
    const gap = words.length > 1 ? (width - wordsWidth) / (words.length - 1) : 0;
    if (gap > 0 && gap < 24) {
      let cursorX = x;
      for (const word of words) {
        doc.text(word, cursorX, baseline);
        cursorX += doc.getTextWidth(word) + gap;
      }
      return;
    }
  }
  doc.text(text, x, baseline);
}

/**
 * Menulis satu paragraf (boleh multi-baris `\n`) dengan pembungkus kata sesuai
 * lebar isi. Baris yang pindah halaman tetap membawa jarak antar-paragraf.
 */
function drawParagraph(cursor: PdfCursor, value: string, options: ParagraphOptions = {}) {
  const { doc } = cursor;
  const size = options.size ?? 11;
  const style = options.style ?? 'normal';
  const indent = options.indent ?? 0;
  setFont(cursor, style, size);

  if (options.before) cursor.y += options.before;

  const width = CONTENT_W - indent;
  const lines: string[] = [];
  for (const raw of String(value ?? '').split('\n')) {
    if (!raw.trim()) {
      lines.push('');
      continue;
    }
    const wrapped = doc.splitTextToSize(raw, width) as string[];
    lines.push(...wrapped);
  }

  const lineHeight = size * LINE_FACTOR;
  lines.forEach((line, index) => {
    ensureSpace(cursor, lineHeight);
    drawLine(cursor, line, { ...options, size }, index < lines.length - 1);
    cursor.y += lineHeight;
  });

  if (options.after) cursor.y += options.after;
}

/** Kotak putus-putus "Tempat Materai 10.000" — diisi materai tempel/fisik. */
function drawMateraiBox(cursor: PdfCursor, centerX: number, top: number) {
  const { doc } = cursor;
  const width = 112;
  const height = 56;
  doc.setLineDashPattern([2.5, 2.5], 0);
  doc.setLineWidth(0.7);
  doc.rect(centerX - width / 2, top, width, height);
  doc.setLineDashPattern([], 0);
  setFont(cursor, 'normal', 7.5);
  doc.text('Tempat Materai', centerX, top + height / 2 - 1, { align: 'center' });
  doc.text('10.000', centerX, top + height / 2 + 9, { align: 'center' });
}

interface IdentityTableRow {
  label: string;
  value: string;
}

/**
 * Tabel identitas dua kolom seperti dokumen PKO Word: label di kiri, nilai di
 * kanan, dengan garis tipis. Nilai panjang (alamat) dibungkus dan tinggi baris
 * ikut menyesuaikan.
 */
function drawIdentityTable(cursor: PdfCursor, rows: IdentityTableRow[]) {
  const { doc } = cursor;
  const labelWidth = 146;
  const padX = 7;
  const padY = 6;
  const fontSize = 10.5;
  const lineHeight = 13.5;
  const valueWidth = CONTENT_W - labelWidth - padX * 2 - 8;

  setFont(cursor, 'normal', fontSize);
  const prepared = rows.map((row) => {
    const lines = doc.splitTextToSize(row.value.trim() || '-', valueWidth) as string[];
    const height = Math.max(24, padY * 2 + lines.length * lineHeight);
    return { ...row, lines, height };
  });
  const totalHeight = prepared.reduce((sum, row) => sum + row.height, 0);
  ensureSpace(cursor, totalHeight);

  const top = cursor.y;
  let rowTop = top;
  doc.setDrawColor(120);
  doc.setLineWidth(0.6);
  doc.rect(MARGIN, top, CONTENT_W, totalHeight);
  doc.line(MARGIN + labelWidth, top, MARGIN + labelWidth, top + totalHeight);

  prepared.forEach((row, index) => {
    if (index > 0) doc.line(MARGIN, rowTop, MARGIN + CONTENT_W, rowTop);
    setFont(cursor, 'bold', fontSize);
    doc.text(row.label, MARGIN + padX, rowTop + padY + fontSize);
    setFont(cursor, 'normal', fontSize);
    row.lines.forEach((line, lineIndex) => {
      doc.text(
        `${lineIndex === 0 ? ': ' : '  '}${line}`,
        MARGIN + labelWidth + padX,
        rowTop + padY + fontSize + lineIndex * lineHeight
      );
    });
    rowTop += row.height;
  });

  doc.setDrawColor(0);
  cursor.y = top + totalHeight;
}

/**
 * Blok tanda tangan dua kolom: tempat materai, garis tanda tangan, dan nama
 * terang. Gambar tanda tangan elektronik (bila ada) dicetak di atas garis
 * Pihak Kedua supaya hasil PDF sama dengan pratinjau aplikasi.
 */
function drawSignatureBlock(
  cursor: PdfCursor,
  employee: Employee,
  document: ContractPdfSource
) {
  const identity = resolveContractIdentity(employee);
  // Blok dipadatkan (174 pt) supaya kontrak pendek tetap satu halaman.
  const blockHeight = 174;
  cursor.y += 12;
  ensureSpace(cursor, blockHeight);

  const { doc } = cursor;
  const top = cursor.y;
  const colWidth = CONTENT_W / 2;
  const leftCenter = MARGIN + colWidth / 2;
  const rightCenter = MARGIN + colWidth + colWidth / 2;

  setFont(cursor, 'normal', 11);
  doc.text('Jakarta, ........................................ 20......', PAGE_W - MARGIN, top + 11, {
    align: 'right',
  });

  setFont(cursor, 'bold', 11);
  doc.text('PIHAK PERTAMA', leftCenter, top + 35, { align: 'center' });
  doc.text('PIHAK KEDUA', rightCenter, top + 35, { align: 'center' });

  setFont(cursor, 'normal', 11);
  doc.text(CONTRACT_COMPANY.name, leftCenter, top + 50, { align: 'center' });
  doc.text(identity.name, rightCenter, top + 50, { align: 'center' });

  drawMateraiBox(cursor, leftCenter, top + 57);
  drawMateraiBox(cursor, rightCenter, top + 57);

  const lineY = top + 149;
  if (document.signatureDataUrl) {
    try {
      doc.addImage(document.signatureDataUrl, 'PNG', rightCenter - 66, lineY - 34, 132, 32);
    } catch {
      // Tanda tangan elektronik tidak bisa digambar (PNG rusak): tetap sediakan garis basah.
    }
  }
  doc.setLineWidth(0.7);
  doc.line(leftCenter - 72, lineY, leftCenter + 72, lineY);
  doc.line(rightCenter - 72, lineY, rightCenter + 72, lineY);

  setFont(cursor, 'bold', 11);
  doc.text(CONTRACT_COMPANY.directorName, leftCenter, top + 163, { align: 'center' });
  doc.text(identity.name, rightCenter, top + 163, { align: 'center' });

  cursor.y = top + blockHeight;
}

/**
 * Catatan penutup (TTD elektronik/persetujuan). Bila tidak cukup ruang di badan
 * dokumen, catatan dicetak sebagai catatan kaki di atas footer halaman yang sama
 * agar tidak menjadi halaman yatim.
 */
function drawClosingNotes(cursor: PdfCursor, notes: string[]) {
  if (notes.length === 0) return;
  const { doc } = cursor;
  setFont(cursor, 'italic', 9);
  const lines = notes.flatMap(
    (note) => doc.splitTextToSize(note, CONTENT_W) as string[]
  );
  const noteGap = 10;
  const noteLineHeight = 13;

  if (cursor.y + noteGap + lines.length * noteLineHeight <= BOTTOM) {
    cursor.y += noteGap;
    for (const line of lines) {
      doc.text(line, MARGIN, cursor.y + 9);
      cursor.y += noteLineHeight;
    }
    return;
  }

  // Badan dokumen sudah penuh: catatan menjadi footnote di atas footer.
  const footerNoteY = BOTTOM + 14;
  lines.forEach((line, index) => {
    doc.text(line, MARGIN, footerNoteY + index * noteLineHeight);
  });
}

/** Nomor dokumen + nomor halaman pada semua halaman setelah isi selesai. */
function drawFooters(cursor: PdfCursor, contractNumber: string) {
  const { doc } = cursor;
  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page += 1) {
    doc.setPage(page);
    setFont(cursor, 'normal', 9);
    doc.setTextColor(110);
    if (contractNumber.trim()) {
      doc.text(`Nomor dokumen: ${contractNumber.trim()}`, MARGIN, PAGE_H - 30);
    }
    doc.text(`Halaman ${page} dari ${total}`, PAGE_W - MARGIN, PAGE_H - 30, { align: 'right' });
    doc.setTextColor(0);
  }
}

/** Menyusun seluruh isi perjanjian ke objek jsPDF (tanpa menyentuh DOM). */
export function renderContractPdf(employee: Employee, document: ContractPdfSource): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  doc.setProperties({
    title: `${document.contractType ?? employee.contractType} ${employee.name}`,
    subject: 'Perjanjian kerja/kemitraan PT Sinar Bunga Mas',
    author: 'HRIS PT Sinar Bunga Mas',
    creator: 'HRIS PT Sinar Bunga Mas',
  });
  const cursor: PdfCursor = { doc, y: MARGIN };
  const identity = resolveContractIdentity(employee);
  const type = document.contractType ?? employee.contractType;
  const isPko = type === 'PKO';

  drawParagraph(cursor, contractTypeFullLabel(type), {
    style: 'bold',
    size: 15,
    align: 'center',
    after: 2,
  });

  if (isPko) {
    // PDF referensi PKO: nama perusahaan + unit bisnis menyatu di bawah judul,
    // lalu langsung identitas mitra tanpa blok Pihak Pertama.
    drawParagraph(cursor, PKO_SUBTITLE, {
      style: 'bold',
      size: 11,
      align: 'center',
      after: 18,
    });
    drawParagraph(cursor, 'IDENTITAS PIHAK KEDUA', { style: 'bold', size: 12, after: 8 });
    drawIdentityTable(cursor, [
      { label: 'Nama', value: identity.name },
      { label: 'NIK', value: identity.nik },
      { label: 'Alamat', value: identity.address },
      { label: 'No. HP', value: identity.phone },
      { label: 'Posisi sebagai', value: contractPositionLine(identity, type) },
    ]);
    cursor.y += 18;
  } else {
    drawParagraph(cursor, CONTRACT_COMPANY.name, {
      style: 'bold',
      size: 12,
      align: 'center',
      after: 1,
    });
    drawParagraph(cursor, CONTRACT_COMPANY.tagline, {
      size: 10,
      align: 'center',
      after: 18,
    });

    drawParagraph(cursor, 'IDENTITAS PARA PIHAK', { style: 'bold', size: 12, after: 8 });
    drawParagraph(cursor, 'PIHAK PERTAMA', { style: 'bold', after: 2 });
    drawParagraph(cursor, `Nama : ${CONTRACT_COMPANY.directorName}`, { after: 1 });
    drawParagraph(cursor, `Jabatan : ${CONTRACT_COMPANY.directorTitle}`, { after: 1 });
    drawParagraph(cursor, `Bertindak untuk : ${CONTRACT_COMPANY.name}`, { after: 1 });
    drawParagraph(cursor, `Alamat : ${CONTRACT_COMPANY.address}`, { after: 10 });

    drawParagraph(cursor, 'PIHAK KEDUA', { style: 'bold', after: 2 });
    drawParagraph(cursor, `Nama : ${identity.name}`, { after: 1 });
    drawParagraph(cursor, `NIK : ${identity.nik}`, { after: 1 });
    drawParagraph(cursor, `Alamat : ${identity.address}`, { after: 1 });
    drawParagraph(cursor, `No. HP : ${identity.phone}`, { after: 1 });
    drawParagraph(
      cursor,
      `Posisi sebagai : ${contractPositionLine(identity, type)}`,
      { after: 18 }
    );
  }

  if (!isPko && document.introText.trim()) {
    drawParagraph(cursor, document.introText.trim(), { align: 'justify', after: 12 });
  }

  for (const article of parseContractClauses(document.clauses)) {
    const heading = article.title
      ? `PASAL ${article.number} - ${article.title}`
      : `PASAL ${article.number}`;
    drawParagraph(cursor, heading, {
      style: 'bold',
      size: 12,
      before: 12,
      after: 4,
    });
    for (const body of article.paragraphs) {
      drawParagraph(cursor, body, { align: 'justify', after: 4 });
    }
    article.items.forEach((item, index) => {
      drawParagraph(cursor, `${index + 1}. ${item}`, {
        align: 'justify',
        indent: 18,
        after: 3,
      });
    });
  }

  if (document.notes.trim()) {
    drawParagraph(cursor, 'KETENTUAN TAMBAHAN', {
      style: 'bold',
      size: 12,
      before: 12,
      after: 4,
    });
    drawParagraph(cursor, document.notes.trim(), { align: 'justify', after: 10 });
  }

  drawSignatureBlock(cursor, employee, document);

  const closingNotes: string[] = [];
  if (document.signedAt) {
    closingNotes.push(
      `Ditandatangani secara elektronik oleh ${identity.name} pada ${document.signedAt}.`
    );
  }
  if (document.consentAt) {
    closingNotes.push(
      `Pihak Kedua menyatakan telah membaca dan menyetujui seluruh isi perjanjian pada ${document.consentAt}.`
    );
  }
  drawClosingNotes(cursor, closingNotes);

  drawFooters(cursor, document.contractNumber);
  return doc;
}

/** Membuat berkas PDF kontrak untuk satu karyawan. */
export async function buildContractPdfBlob(
  employee: Employee,
  document: ContractPdfSource
): Promise<Blob> {
  return renderContractPdf(employee, document).output('blob');
}

/** Mengunduh kontrak sebagai .pdf dan mengembalikan nama berkasnya. */
export async function downloadContractPdf(
  employee: Employee,
  contract: ContractPdfSource
): Promise<string> {
  const blob = await buildContractPdfBlob(employee, contract);
  const filename = safeContractFileName(employee, contract);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Jangan cabut URL sebelum peramban memulai unduhan (Safari/Firefox).
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
