import React from 'react';
import { Check, X } from 'lucide-react';
import type { ApprovalStatus } from '../types/hris';

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  const tone =
    status === 'Disetujui'
      ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
      : status === 'Ditolak'
        ? 'text-red-700 bg-rose-50 border-rose-200'
        : 'text-amber-700 bg-amber-50 border-amber-200';
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${tone}`}
    >
      {status}
    </span>
  );
}

/**
 * Metadata satu pengajuan. String dari pemanggil dipecah per " • " supaya tiap
 * potongan data tidak terpotong di tengah (rapat) dan turun baris sebagai satu unit.
 */
function MetadataLine({ meta }: { meta: React.ReactNode }) {
  if (typeof meta !== 'string') {
    return <div className="text-xs leading-relaxed text-slate-600">{meta}</div>;
  }
  const parts = meta.split(' • ').filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-relaxed text-slate-600">
      {parts.map((part, index) => (
        <span key={`${part}-${index}`} className="whitespace-nowrap">
          {index > 0 && (
            <span aria-hidden className="mr-1.5 text-slate-400">
              •
            </span>
          )}
          {part}
        </span>
      ))}
    </div>
  );
}

interface ApprovalCardProps {
  title: React.ReactNode;
  meta: React.ReactNode;
  status: ApprovalStatus;
  statusBadge?: React.ReactNode;
  reason?: string;
  extraContent?: React.ReactNode;
  approveLabel?: string;
  onApprove?: () => void;
  onReject?: () => void;
}

/**
 * Kartu pengajuan dengan aksi persetujuan. Dipakai HRD (semua divisi) dan
 * supervisor (bawahan se-divisi) agar tampilan & perilaku persetujuan seragam.
 */
export function ApprovalCard({
  title,
  meta,
  status,
  statusBadge,
  reason,
  extraContent,
  approveLabel = 'Setujui',
  onApprove,
  onReject,
}: ApprovalCardProps) {
  const actionable = status === 'Menunggu' && Boolean(onApprove || onReject);
  return (
    <div className="rounded-2xl border border-slate-200 bg-[#F9FBFE] p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="text-sm font-bold leading-snug text-[#0B2453]">{title}</div>
          <MetadataLine meta={meta} />
        </div>
        <div className="shrink-0 pt-0.5">{statusBadge ?? <ApprovalStatusBadge status={status} />}</div>
      </div>
      {reason && <p className="text-xs leading-relaxed text-slate-600">{reason}</p>}
      {extraContent}
      {actionable && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onApprove && (
            <button
              type="button"
              onClick={onApprove}
              className="h-9 px-3.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" /> {approveLabel}
            </button>
          )}
          {onReject && (
            <button
              type="button"
              onClick={onReject}
              className="h-9 px-3.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" /> Tolak
            </button>
          )}
        </div>
      )}
    </div>
  );
}
