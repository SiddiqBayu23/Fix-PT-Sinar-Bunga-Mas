import React from 'react';
import { AlertTriangle, CheckCircle2, Package, RotateCcw, XCircle } from 'lucide-react';
import type { EmployeeInventoryStatus, ExitClearanceAsset } from '../types/hris';

interface ExitAssetChecklistProps {
  assets: ExitClearanceAsset[];
  /** HRD dapat mengubah status; karyawan hanya melihat. */
  readOnly?: boolean;
  /** ID inventaris yang sedang diproses (menonaktifkan tombolnya). */
  busyId?: string | null;
  onSetStatus?: (inventoryId: string, status: EmployeeInventoryStatus) => void;
  emptyText?: string;
}

function statusTone(status: EmployeeInventoryStatus): string {
  if (status === 'Dikembalikan') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'Hilang' || status === 'Rusak') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

/**
 * Daftar barang inventaris pada satu pengajuan Exit Clearance.
 * Dipakai HRD (dengan tombol keputusan) dan karyawan (hanya baca).
 */
export function ExitAssetChecklist({
  assets,
  readOnly = false,
  busyId = null,
  onSetStatus,
  emptyText = 'Tidak ada barang inventaris yang perlu dikembalikan.',
}: ExitAssetChecklistProps) {
  if (assets.length === 0) {
    return <p className="text-xs text-slate-500">{emptyText}</p>;
  }

  const totalUnits = assets.reduce((sum, asset) => sum + asset.quantity, 0);
  const returnedCount = assets.filter((asset) => asset.status !== 'Dipegang').length;
  const pendingReturn = assets.filter(
    (asset) => asset.requiresReturn && asset.status === 'Dipegang'
  ).length;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
          Barang inventaris ({totalUnits} unit · {returnedCount}/{assets.length} selesai)
        </div>
        {pendingReturn > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-extrabold text-amber-800">
            <AlertTriangle className="w-3 h-3" /> {pendingReturn} wajib kembali
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-700">
            <CheckCircle2 className="w-3 h-3" /> Semua selesai
          </span>
        )}
      </div>

      {assets.map((asset) => {
        const busy = busyId === asset.inventoryId;
        const required = asset.requiresReturn;
        return (
          <div
            key={asset.inventoryId}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-bold text-[#0B2453]">
                  <Package className="w-3.5 h-3.5 shrink-0 text-[#C69214]" />
                  <span>{asset.itemName}</span>
                  <span className="text-slate-500">
                    × {asset.quantity} {asset.unit}
                  </span>
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  {asset.category || 'Lainnya'}
                  {required ? ' · wajib dikembalikan' : ' · tidak wajib dikembalikan'}
                  {asset.checkedAt ? ` · ${asset.checkedAt}` : ''}
                  {asset.checkedBy ? ` oleh ${asset.checkedBy}` : ''}
                </div>
                {asset.note && <div className="mt-0.5 text-[10px] text-slate-600">{asset.note}</div>}
              </div>
              <span
                className={`shrink-0 inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${statusTone(asset.status)}`}
              >
                {asset.status}
              </span>
            </div>

            {!readOnly && onSetStatus && (
              <div className="flex flex-wrap gap-1.5">
                {asset.status === 'Dipegang' ? (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSetStatus(asset.inventoryId, 'Dikembalikan')}
                      className="h-7 rounded-lg bg-emerald-700 px-2.5 text-[10px] font-bold text-white hover:bg-emerald-800 disabled:opacity-60 cursor-pointer"
                    >
                      Kembalikan
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSetStatus(asset.inventoryId, 'Hilang')}
                      className="h-7 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-[10px] font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-60 cursor-pointer"
                    >
                      <XCircle className="mr-0.5 inline w-3 h-3" /> Hilang
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onSetStatus(asset.inventoryId, 'Rusak')}
                      className="h-7 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-60 cursor-pointer"
                    >
                      <AlertTriangle className="mr-0.5 inline w-3 h-3" /> Rusak
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSetStatus(asset.inventoryId, 'Dipegang')}
                    className="h-7 rounded-lg border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-60 cursor-pointer"
                  >
                    <RotateCcw className="mr-0.5 inline w-3 h-3" /> Batalkan
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
