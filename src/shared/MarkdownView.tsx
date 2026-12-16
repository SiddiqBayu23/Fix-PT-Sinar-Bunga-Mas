import React from 'react';
import {
  parseMarkdown,
  type MdAlign,
  type MdBlock,
  type MdInline,
} from '../utils/markdown';

interface MarkdownViewProps {
  content: string;
  /** Kelas tambahan untuk kontainer (mis. ukuran teks). */
  className?: string;
}

const HEADING_CLASS: Record<number, string> = {
  1: 'mt-1 mb-1.5 text-sm font-extrabold text-[#0B2453]',
  2: 'mt-2.5 mb-1 text-xs font-extrabold uppercase tracking-wide text-[#0B2453]',
  3: 'mt-2 mb-1 text-xs font-extrabold text-[#0B2453]',
  4: 'mt-2 mb-1 text-xs font-bold text-[#0B2453]',
  5: 'mt-2 mb-1 text-xs font-bold text-slate-700',
  6: 'mt-2 mb-1 text-[11px] font-bold uppercase text-slate-600',
};

function alignClass(align: MdAlign | undefined): string {
  if (align === 'center') return 'text-center';
  if (align === 'right') return 'text-right';
  return 'text-left';
}

function renderInline(nodes: MdInline[], keyPrefix: string): React.ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (node.type) {
      case 'text':
        return <React.Fragment key={key}>{node.value}</React.Fragment>;
      case 'break':
        return <br key={key} />;
      case 'strong':
        return (
          <strong key={key} className="font-extrabold text-[#0B2453]">
            {renderInline(node.children, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic">
            {renderInline(node.children, key)}
          </em>
        );
      case 'strike':
        return (
          <span key={key} className="line-through opacity-70">
            {renderInline(node.children, key)}
          </span>
        );
      case 'code':
        return (
          <code
            key={key}
            className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[11px] text-[#0B2453]"
          >
            {node.value}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#0B5AA5] underline decoration-dotted underline-offset-2 hover:text-[#0B2453]"
          >
            {renderInline(node.children, key)}
          </a>
        );
      default:
        return null;
    }
  });
}

function renderBlocks(blocks: MdBlock[], keyPrefix: string): React.ReactNode[] {
  return blocks.map((block, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (block.type) {
      case 'heading':
        return React.createElement(
          `h${Math.min(6, Math.max(1, block.level))}`,
          { key, className: HEADING_CLASS[block.level] ?? HEADING_CLASS[3] },
          renderInline(block.children, key)
        );
      case 'paragraph':
        return (
          <p key={key} className="my-1 leading-relaxed">
            {renderInline(block.children, key)}
          </p>
        );
      case 'hr':
        return <hr key={key} className="my-3 border-slate-200" />;
      case 'code':
        return (
          <pre
            key={key}
            className="my-2 overflow-x-auto overscroll-contain rounded-xl bg-slate-900 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-100"
          >
            <code>{block.value}</code>
          </pre>
        );
      case 'quote':
        return (
          <blockquote key={key} className="my-2 border-l-4 border-[#C69214]/60 pl-3 italic text-slate-600">
            {renderBlocks(block.children, key)}
          </blockquote>
        );
      case 'list': {
        const ListTag = block.ordered ? 'ol' : 'ul';
        return React.createElement(
          ListTag,
          {
            key,
            className: block.ordered
              ? 'my-1 ml-4 list-decimal space-y-0.5 marker:text-slate-400'
              : 'my-1 ml-4 list-disc space-y-0.5 marker:text-slate-400',
            ...(block.ordered && block.start !== 1 ? { start: block.start } : {}),
          },
          block.items.map((item, itemIndex) => (
            <li key={`${key}-li-${itemIndex}`} className="pl-0.5 leading-relaxed">
              {renderInline(item, `${key}-li-${itemIndex}`)}
            </li>
          ))
        );
      }
      case 'table':
        return (
          <div key={key} className="my-2 overflow-x-auto overscroll-contain rounded-xl border border-slate-200">
            <table className="w-full border-collapse text-[11px]">
              <thead className="bg-slate-100">
                <tr>
                  {block.headers.map((cell, column) => (
                    <th
                      key={`${key}-th-${column}`}
                      className={`border-b border-slate-200 px-2 py-1.5 font-extrabold text-[#0B2453] ${alignClass(block.aligns[column])}`}
                    >
                      {renderInline(cell, `${key}-th-${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rowIndex) => (
                  <tr key={`${key}-tr-${rowIndex}`} className={rowIndex % 2 === 1 ? 'bg-slate-50/70' : ''}>
                    {row.map((cell, column) => (
                      <td
                        key={`${key}-td-${rowIndex}-${column}`}
                        className={`border-b border-slate-100 px-2 py-1.5 align-top text-slate-700 ${alignClass(block.aligns[column])}`}
                      >
                        {renderInline(cell, `${key}-td-${rowIndex}-${column}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      default:
        return null;
    }
  });
}

/**
 * Render jawaban asisten AI sebagai Markdown: tebal, miring, kode, daftar,
 * kutipan, garis pemisah, dan tabel GFM. Aman secara default karena AST dipetakan
 * ke elemen React (tanpa HTML mentah).
 */
export function MarkdownView({ content, className = '' }: MarkdownViewProps) {
  const blocks = React.useMemo(() => parseMarkdown(content), [content]);
  return <div className={`md-view space-y-0.5 ${className}`}>{renderBlocks(blocks, 'md')}</div>;
}
