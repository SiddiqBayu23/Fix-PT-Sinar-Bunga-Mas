import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafeHref,
  markdownToPlainText,
  parseInline,
  parseMarkdown,
  type MdBlock,
  type MdInline,
} from './markdown';

function inlineText(nodes: MdInline[]): string {
  return nodes
    .map((node) => {
      if (node.type === 'text' || node.type === 'code') return node.value;
      if (node.type === 'break') return '\n';
      return inlineText(node.children);
    })
    .join('');
}

/** Kumpulkan tipe node inline (rekursif) untuk assertion bentuk render. */
function inlineTypes(nodes: MdInline[]): string[] {
  const types: string[] = [];
  for (const node of nodes) {
    types.push(node.type);
    if (node.type === 'strong' || node.type === 'em' || node.type === 'strike' || node.type === 'link') {
      types.push(...inlineTypes(node.children));
    }
  }
  return types;
}

test('inline: tebal, miring, coret, kode, dan teks biasa', () => {
  const nodes = parseInline('Total **42 karyawan** aktif, *wajib* cek `NIK` ~~lama~~.');
  const types = inlineTypes(nodes);
  for (const expected of ['text', 'strong', 'em', 'code', 'strike']) {
    assert.ok(types.includes(expected), `tipe ${expected} tidak ditemukan: ${types.join(',')}`);
  }
  assert.equal(inlineText(nodes), 'Total 42 karyawan aktif, wajib cek NIK lama.');
  const strong = nodes.find((node) => node.type === 'strong');
  assert.ok(strong && strong.type === 'strong');
  assert.equal(inlineText(strong.children), '42 karyawan');
});

test('inline: escape dan snake_case tidak dianggap miring', () => {
  const escaped = parseInline('harga \\*tidak miring\\*');
  assert.equal(inlineText(escaped), 'harga *tidak miring*');
  assert.equal(escaped.every((node) => node.type !== 'em'), true);

  const snake = parseInline('kolom employee_documents_kind_check harus lolos');
  assert.equal(snake.every((node) => node.type !== 'em'), true);
  assert.match(inlineText(snake), /employee_documents_kind_check/);
});

test('inline: tautan aman dirender, tautan berbahaya jadi teks', () => {
  const safe = parseInline('lihat [panduan](https://contoh.test/panduan)');
  const link = safe.find((node) => node.type === 'link');
  assert.ok(link && link.type === 'link');
  assert.equal(link.href, 'https://contoh.test/panduan');
  assert.equal(inlineText(link.children), 'panduan');

  const unsafe = parseInline('[klik](javascript:alert(1))');
  assert.equal(unsafe.every((node) => node.type !== 'link'), true);
  assert.match(inlineText(unsafe), /javascript:alert\(1\)/);

  assert.equal(isSafeHref('https://a.test'), true);
  assert.equal(isSafeHref('mailto:hrd@sbm.local'), true);
  assert.equal(isSafeHref('#bagian'), true);
  assert.equal(isSafeHref('javascript:void(0)'), false);
});

test('blok: heading, paragraf, daftar, kode, kutipan, garis', () => {
  const blocks = parseMarkdown(
    [
      '## Rekap Kepegawaian',
      '',
      'Ada **50** karyawan terdaftar.',
      '',
      '- Operasional 12',
      '- Security 12',
      '',
      '1. Buka Panel HRD',
      '2. Pilih Presensi',
      '',
      '```sql',
      'select 1;',
      '```',
      '',
      '> Catatan: data agregat saja.',
      '',
      '---',
    ].join('\n')
  );
  assert.deepEqual(
    blocks.map((block) => block.type),
    ['heading', 'paragraph', 'list', 'list', 'code', 'quote', 'hr']
  );
  const heading = blocks[0] as Extract<MdBlock, { type: 'heading' }>;
  assert.equal(heading.level, 2);
  assert.equal(inlineText(heading.children), 'Rekap Kepegawaian');

  const unordered = blocks[2] as Extract<MdBlock, { type: 'list' }>;
  assert.equal(unordered.ordered, false);
  assert.deepEqual(unordered.items.map(inlineText), ['Operasional 12', 'Security 12']);

  const ordered = blocks[3] as Extract<MdBlock, { type: 'list' }>;
  assert.equal(ordered.ordered, true);
  assert.equal(ordered.items.length, 2);

  const code = blocks[4] as Extract<MdBlock, { type: 'code' }>;
  assert.equal(code.lang, 'sql');
  assert.equal(code.value, 'select 1;');

  const quote = blocks[5] as Extract<MdBlock, { type: 'quote' }>;
  assert.equal(inlineText((quote.children[0] as Extract<MdBlock, { type: 'paragraph' }>).children), 'Catatan: data agregat saja.');
});

test('blok: tabel GFM dengan perataan dan sel bertanda pipa ter-escape', () => {
  const blocks = parseMarkdown(
    [
      '| Divisi | Aktif | Terlambat |',
      '| :--- | :---: | ---: |',
      '| Operasional | 12 | 3 |',
      '| Security | 12 | 0 |',
      '| Total **24** | 24 | 3 |',
    ].join('\n')
  );
  assert.equal(blocks.length, 1);
  const table = blocks[0] as Extract<MdBlock, { type: 'table' }>;
  assert.deepEqual(table.aligns, ['left', 'center', 'right']);
  assert.deepEqual(table.headers.map(inlineText), ['Divisi', 'Aktif', 'Terlambat']);
  assert.equal(table.rows.length, 3);
  assert.deepEqual(table.rows[0].map(inlineText), ['Operasional', '12', '3']);
  // tebal di dalam sel tetap diparse ("Total " + **24**)
  assert.deepEqual(inlineTypes(table.rows[2][0]), ['text', 'strong', 'text']);

  const escapedPipe = parseMarkdown(
    ['| Kolom | Nilai |', '| --- | --- |', '| a \\| b | 1 |'].join('\n')
  );
  const table2 = escapedPipe[0] as Extract<MdBlock, { type: 'table' }>;
  assert.deepEqual(table2.rows[0].map(inlineText), ['a | b', '1']);
});

test('teks tanpa markdown tetap utuh satu paragraf', () => {
  const blocks = parseMarkdown('Jawaban biasa tanpa format apa pun.');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(markdownToPlainText(blocks), 'Jawaban biasa tanpa format apa pun.');
});

test('baris baru di dalam paragraf menjadi pemisah baris, bukan blok baru', () => {
  const blocks = parseMarkdown('Baris pertama\nBaris kedua');
  assert.equal(blocks.length, 1);
  const paragraph = blocks[0] as Extract<MdBlock, { type: 'paragraph' }>;
  assert.equal(inlineTypes(paragraph.children).includes('break'), true);
  assert.equal(inlineText(paragraph.children), 'Baris pertama\nBaris kedua');
});

test('markdownToPlainText meringkas tabel dan daftar untuk pencarian', () => {
  const blocks = parseMarkdown(
    ['| Divisi | Jumlah |', '| --- | --- |', '| HRD | 4 |', '', '- satu', '- dua'].join('\n')
  );
  const plain = markdownToPlainText(blocks);
  assert.match(plain, /Divisi \| Jumlah/);
  assert.match(plain, /HRD \| 4/);
  assert.match(plain, /- satu/);
});
