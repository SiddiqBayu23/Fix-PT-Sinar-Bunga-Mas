import type { ApprovalStatus } from '../types/hris';

/**
 * Bentuk minimum satu keputusan yang sudah diputuskan, dipakai riwayat
 * keputusan panel supervisor & HRD (izin, lembur, tukar shift, exit clearance).
 */
export interface DecidedEntryShape {
  status: ApprovalStatus | string;
  createdLabel: string;
  reviewedBy?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  lastWorkingDate?: string;
}

/** Label tanggal + pemutus untuk satu baris riwayat keputusan. */
export function decidedMeta(item: DecidedEntryShape): string {
  const dateRange =
    item.date ??
    (item.startDate
      ? `${item.startDate}${item.endDate && item.endDate !== item.startDate ? ` s/d ${item.endDate}` : ''}`
      : item.lastWorkingDate ?? '');
  return [dateRange, item.reviewedBy ? `oleh ${item.reviewedBy}` : ''].filter(Boolean).join(' • ');
}
