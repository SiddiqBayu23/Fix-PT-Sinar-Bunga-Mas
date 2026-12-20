import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MARKDOWN_CHARS,
  buildDocumentContext,
  convertFileToMarkdown,
  extensionOf,
  formatBytes,
  isSupportedDocument,
  markdownFileName,
  normalizeExtractedText,
  redactSensitiveDocumentText,
  rowsToMarkdownTable,
  truncateForModel,
  truncateMarkdown,
} from './documentToMarkdown';

function fakeTextFile(name: string, content: string, type = 'text/plain'): File {
  return {
    name,
    type,
    size: content.length,
    arrayBuffer: async () => new TextEncoder().encode(content).buffer,
    text: async () => content,
  } as unknown as File;
}

test('ekstensi, dukungan format, dan nama berkas .md', () => {
  assert.equal(extensionOf('Kontrak Budi.PDF'), 'pdf');
  assert.equal(extensionOf('tanpaekstensi'), '');
  assert.equal(isSupportedDocument('a.pdf'), true);
  assert.equal(isSupportedDocument('a.docx'), true);
  assert.equal(isSupportedDocument('a.xlsx'), true);
  assert.equal(isSupportedDocument('a.csv'), true);
  assert.equal(isSupportedDocument('a.docx.exe'), false);
  assert.equal(isSupportedDocument('a.doc'), false, 'format Office lama tidak didukung');

  assert.equal(markdownFileName('Kontrak Kerja (Final).pdf'), 'Kontrak Kerja _Final_.md');
  assert.equal(markdownFileName('tanpa-ekstensi'), 'tanpa-ekstensi.md');
  assert.equal(markdownFileName(''), 'dokumen.md');
});

test('formatBytes ramah dibaca', () => {
  assert.equal(formatBytes(0), '0 KB');
  assert.equal(formatBytes(900), '1 KB');
  assert.equal(formatBytes(2.4 * 1024 * 1024), '2,4 MB');
});

test('normalizeExtractedText merapikan spasi dan baris kosong', () => {
  const messy = '  Judul  \r\n\r\n\r\nBaris   kedua  \r\ndan ketiga\t\t\n';
  assert.equal(normalizeExtractedText(messy), 'Judul\n\nBaris kedua\ndan ketiga');
  assert.equal(normalizeExtractedText(''), '');
});

test('rowsToMarkdownTable membuat tabel GFM, menyanitasi pipa & baris kosong', () => {
  const table = rowsToMarkdownTable([
    ['Divisi', 'Jumlah'],
    ['Operasional', 12],
    [],
    ['Security', null],
    ['Catatan | penting', 'a\nb'],
  ]);
  assert.match(table, /^\| Divisi \| Jumlah \|$/m);
  assert.match(table, /^\| --- \| --- \|$/m);
  assert.match(table, /\| Operasional \| 12 \|/);
  assert.match(table, /\| Catatan \\\| penting \| a b \|/);
  assert.equal(rowsToMarkdownTable([]), '');
  assert.equal(rowsToMarkdownTable([[], []]), '');
});

test('truncateMarkdown & truncateForModel memberi catatan pemotongan', () => {
  const short = 'pendek';
  assert.equal(truncateMarkdown(short), short);

  const long = 'x'.repeat(MAX_MARKDOWN_CHARS + 500);
  const cut = truncateMarkdown(long);
  assert.ok(cut.length < long.length);
  assert.match(cut, /dipotong/);

  const paragraphs = `${'a'.repeat(500)}\n${'b'.repeat(500)}`;
  const forModel = truncateForModel(paragraphs, 600);
  assert.ok(forModel.length < paragraphs.length);
  assert.match(forModel, /dipotong/);
});

test('convertFileToMarkdown: berkas teks/markdown dikonversi apa adanya', async () => {
  const converted = await convertFileToMarkdown(
    fakeTextFile('catatan.md', '# Catatan\n\n- satu\n- dua', 'text/markdown')
  );
  assert.equal(converted.name, 'catatan.md');
  assert.equal(converted.markdownName, 'catatan.md');
  assert.match(converted.markdown, /# Catatan/);
  assert.match(converted.markdown, /- satu/);
  assert.deepEqual(converted.warnings, []);
});

test('convertFileToMarkdown menolak format tak didukung, Office lama, dan berkas kosong', async () => {
  await assert.rejects(() => convertFileToMarkdown(fakeTextFile('slide.ppt', 'x')), /Office lama/);
  await assert.rejects(() => convertFileToMarkdown(fakeTextFile('virus.exe', 'x')), /belum didukung/);
  await assert.rejects(
    () =>
      convertFileToMarkdown({
        name: 'kosong.txt',
        type: 'text/plain',
        size: 0,
        text: async () => '',
      } as unknown as File),
    /kosong/
  );

  const tooBig = {
    name: 'besar.txt',
    type: 'text/plain',
    size: 9 * 1024 * 1024,
    text: async () => 'x',
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as File;
  await assert.rejects(() => convertFileToMarkdown(tooBig), /melebihi batas/);
});

test('convertFileToMarkdown gagal jelas bila hasil konversi tanpa teks', async () => {
  // Berkas teks yang isinya hanya spasi/baris kosong → tidak ada yang bisa dibaca.
  await assert.rejects(
    () => convertFileToMarkdown(fakeTextFile('kosong.txt', '   \n\n  ')),
    /tidak memuat teks/
  );
});

test('buildDocumentContext menyusun blok konteks untuk model', () => {
  const context = buildDocumentContext(
    [
      { name: 'kontrak.md', markdown: '# Kontrak\n\nGaji 4.500.000' },
      { name: 'rekap.csv', markdown: '| a | b |' },
    ],
    10
  );
  assert.match(context, /### Dokumen: kontrak\.md/);
  assert.match(context, /### Dokumen: rekap\.csv/);
  assert.match(context, /dipotong/);
});

test('redactSensitiveDocumentText menyamarkan NIK/KK 16 digit dan nomor rekening', () => {
  const masked = redactSensitiveDocumentText(
    'NIK 3175011505900001 | Rekening: 1234567890 | Gaji 5000000'
  );
  assert.ok(!masked.includes('3175011505900001'));
  assert.ok(masked.includes('3175********0001'));
  assert.ok(!masked.includes('1234567890'));
  assert.ok(masked.includes('5000000'), 'nominal gaji tetap terbaca untuk input karyawan');
});
