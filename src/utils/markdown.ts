/**
 * Parser Markdown kecil tanpa dependensi untuk jawaban asisten AI.
 *
 * Aplikasi ini menampilkan jawaban model apa adanya; tanpa parser, teks seperti
 * `**tebal**` atau tabel pipa tampil sebagai karakter mentah. Parser di sini
 * menghasilkan AST (bukan HTML string) sehingga komponen React merendernya tanpa
 * `dangerouslySetInnerHTML` — tidak ada jalur XSS, dan tautan `javascript:`
 * otomatis ditolak.
 *
 * Cakupan: heading, paragraf, daftar berurut/tidak, blok kode berpagar, kutipan,
 * tabel GFM (dengan perataan), garis pemisah, serta inline tebal/miring/coret/
 * kode/tautan.
 */

export type MdAlign = 'left' | 'center' | 'right';

export type MdInline =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: MdInline[] }
  | { type: 'em'; children: MdInline[] }
  | { type: 'strike'; children: MdInline[] }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; children: MdInline[] }
  | { type: 'break' };

export type MdBlock =
  | { type: 'heading'; level: number; children: MdInline[] }
  | { type: 'paragraph'; children: MdInline[] }
  | { type: 'list'; ordered: boolean; start: number; items: MdInline[][] }
  | { type: 'code'; lang: string; value: string }
  | { type: 'quote'; children: MdBlock[] }
  | { type: 'table'; headers: MdInline[][]; aligns: MdAlign[]; rows: MdInline[][][] }
  | { type: 'hr' };

const SAFE_HREF = /^(https?:\/\/|mailto:|tel:|\/|#)/i;

/** Tautan hanya boleh http(s), mailto, tel, path relatif, atau anchor. */
export function isSafeHref(href: string): boolean {
  return SAFE_HREF.test(href.trim());
}

const FENCE = /^ {0,3}(```+|~~~+)\s*([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
const TABLE_SEPARATOR = /^ {0,3}\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (char === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseAligns(line: string, columns: number): MdAlign[] {
  const cells = splitTableRow(line);
  const aligns: MdAlign[] = [];
  for (let i = 0; i < columns; i += 1) {
    const cell = (cells[i] ?? '').trim();
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) aligns.push('center');
    else if (right) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function isTableStart(lines: string[], index: number): boolean {
  const header = lines[index];
  const separator = lines[index + 1];
  if (header === undefined || separator === undefined) return false;
  if (!header.includes('|')) return false;
  if (!TABLE_SEPARATOR.test(separator)) return false;
  return splitTableRow(header).length === splitTableRow(separator).length;
}

/**
 * Parse teks inline. `**tebal**`, `*miring*`, `~~coret~~`, `` `kode` ``,
 * `[teks](https://…)`; escape `\*` dihormati dan baris baru menjadi `break`.
 */
export function parseInline(input: string): MdInline[] {
  const nodes: MdInline[] = [];
  let buffer = '';
  let index = 0;

  const flush = () => {
    if (buffer) {
      nodes.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };

  while (index < input.length) {
    const char = input[index];

    if (char === '\\' && index + 1 < input.length) {
      buffer += input[index + 1];
      index += 2;
      continue;
    }

    if (char === '\n') {
      flush();
      nodes.push({ type: 'break' });
      index += 1;
      continue;
    }

    if (char === '`') {
      const end = input.indexOf('`', index + 1);
      if (end > index + 1) {
        flush();
        nodes.push({ type: 'code', value: input.slice(index + 1, end) });
        index = end + 1;
        continue;
      }
    }

    if (char === '*' || char === '_' || char === '~') {
      const double = input[index + 1] === char;
      const marker = double ? char + char : char;
      const close = input.indexOf(marker, index + marker.length);
      if (close > index + marker.length) {
        const inner = input.slice(index + marker.length, close);
        // "_" di tengah kata (snake_case) jangan dianggap miring.
        const insideWord = char === '_' && /[A-Za-z0-9]/.test(input[index - 1] ?? '');
        if (!insideWord && inner.trim()) {
          flush();
          if (char === '~' && double) {
            nodes.push({ type: 'strike', children: parseInline(inner) });
          } else if (double) {
            nodes.push({ type: 'strong', children: parseInline(inner) });
          } else {
            nodes.push({ type: 'em', children: parseInline(inner) });
          }
          index = close + marker.length;
          continue;
        }
      }
    }

    if (char === '[') {
      const labelEnd = input.indexOf('](', index + 1);
      if (labelEnd > index + 1) {
        const hrefEnd = input.indexOf(')', labelEnd + 2);
        if (hrefEnd > labelEnd + 2) {
          const label = input.slice(index + 1, labelEnd);
          const href = input.slice(labelEnd + 2, hrefEnd).trim();
          if (isSafeHref(href)) {
            flush();
            nodes.push({ type: 'link', href, children: parseInline(label) });
          } else {
            // Tautan tidak aman (mis. javascript:) ditampilkan sebagai teks biasa.
            buffer += input.slice(index, hrefEnd + 1);
          }
          index = hrefEnd + 1;
          continue;
        }
      }
    }

    buffer += char;
    index += 1;
  }

  flush();
  return nodes;
}

/** Ubah teks Markdown menjadi daftar blok. */
export function parseMarkdown(input: string): MdBlock[] {
  const lines = (input ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let index = 0;

  const pushParagraph = (paragraphLines: string[]) => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join('\n').trim();
    if (!text) return;
    blocks.push({ type: 'paragraph', children: parseInline(text) });
  };

  let paragraphLines: string[] = [];
  const flushParagraph = () => {
    pushParagraph(paragraphLines);
    paragraphLines = [];
  };

  while (index < lines.length) {
    const line = lines[index];

    if (!line.trim()) {
      flushParagraph();
      index += 1;
      continue;
    }

    const fence = FENCE.exec(line);
    if (fence) {
      flushParagraph();
      const marker = fence[1];
      const lang = (fence[2] ?? '').trim().split(/\s+/)[0] ?? '';
      const body: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith(marker)) {
        body.push(lines[index]);
        index += 1;
      }
      index += 1; // lewati pagar penutup
      blocks.push({ type: 'code', lang, value: body.join('\n') });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: heading[1].length,
        children: parseInline(heading[2].trim()),
      });
      index += 1;
      continue;
    }

    if (HR.test(line)) {
      flushParagraph();
      blocks.push({ type: 'hr' });
      index += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      flushParagraph();
      const body: string[] = [];
      while (index < lines.length && QUOTE.test(lines[index])) {
        body.push(QUOTE.exec(lines[index])?.[1] ?? '');
        index += 1;
      }
      blocks.push({ type: 'quote', children: parseMarkdown(body.join('\n')) });
      continue;
    }

    if (isTableStart(lines, index)) {
      flushParagraph();
      const headers = splitTableRow(lines[index]).map((cell) => parseInline(cell));
      const aligns = parseAligns(lines[index + 1], headers.length);
      index += 2;
      const rows: MdInline[][][] = [];
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
        const cells = splitTableRow(lines[index]);
        const row: MdInline[][] = [];
        for (let column = 0; column < headers.length; column += 1) {
          row.push(parseInline(cells[column] ?? ''));
        }
        rows.push(row);
        index += 1;
      }
      blocks.push({ type: 'table', headers, aligns, rows });
      continue;
    }

    const listItem = LIST_ITEM.exec(line);
    if (listItem) {
      flushParagraph();
      const ordered = /\d/.test(listItem[2]);
      const start = ordered ? Number.parseInt(listItem[2], 10) : 1;
      const items: MdInline[][] = [];
      while (index < lines.length) {
        const current = LIST_ITEM.exec(lines[index]);
        if (!current) break;
        const itemLines = [current[3]];
        index += 1;
        // Baris lanjutan item (indentasi) digabung ke item yang sama.
        while (
          index < lines.length &&
          lines[index].trim() &&
          !LIST_ITEM.exec(lines[index]) &&
          /^\s{2,}/.test(lines[index]) &&
          !FENCE.test(lines[index].trim())
        ) {
          itemLines.push(lines[index].trim());
          index += 1;
        }
        items.push(parseInline(itemLines.join('\n')));
      }
      blocks.push({ type: 'list', ordered, start, items });
      continue;
    }

    paragraphLines.push(line);
    index += 1;
  }

  flushParagraph();
  return blocks;
}

/** Teks polos dari AST (untuk pencarian/aria-label). */
export function markdownToPlainText(blocks: MdBlock[]): string {
  const inlineText = (nodes: MdInline[]): string =>
    nodes
      .map((node) => {
        if (node.type === 'text' || node.type === 'code') return node.value;
        if (node.type === 'break') return '\n';
        return inlineText(node.children);
      })
      .join('');
  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
          return inlineText(block.children);
        case 'list':
          return block.items.map((item) => `- ${inlineText(item)}`).join('\n');
        case 'code':
          return block.value;
        case 'quote':
          return markdownToPlainText(block.children);
        case 'table':
          return [block.headers, ...block.rows].map((row) => row.map(inlineText).join(' | ')).join('\n');
        default:
          return '';
      }
    })
    .filter(Boolean)
    .join('\n\n');
}
