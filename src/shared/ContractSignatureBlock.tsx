import type { Employee } from '../types/hris';
import { CONTRACT_COMPANY, resolveContractIdentity } from '../utils/contractText';

interface ContractSignatureBlockProps {
  employee: Employee;
  /** Coretan TTD elektronik (PNG Data URL) yang dicetak di atas garis Pihak Kedua. */
  signatureDataUrl?: string;
  className?: string;
}

/**
 * Area tanda tangan fisik dua kolom untuk pratinjau & cetak kontrak PKO/PKWT:
 * tempat materai Rp10.000, garis tanda tangan basah, dan nama terang.
 * Tata letaknya disamakan dengan blok tanda tangan pada PDF (`contractPdf.ts`).
 */
export function ContractSignatureBlock({
  employee,
  signatureDataUrl,
  className,
}: ContractSignatureBlockProps) {
  const identity = resolveContractIdentity(employee);

  return (
    <div className={`space-y-3 ${className ?? ''}`}>
      <p className="text-right text-xs text-slate-600">
        Jakarta, ........................................ 20......
      </p>
      <div className="grid grid-cols-2 gap-4 text-center text-xs text-slate-700">
        <div className="space-y-2">
          <div className="font-extrabold text-[#0B2453]">PIHAK PERTAMA</div>
          <div>{CONTRACT_COMPANY.name}</div>
          <div className="mx-auto flex h-[56px] w-[112px] flex-col items-center justify-center rounded border border-dashed border-slate-400 text-[10px] leading-tight text-slate-500">
            <span>Tempat Materai</span>
            <span>10.000</span>
          </div>
          <div aria-hidden className="h-8" />
          <div className="mx-auto w-36 border-t border-slate-500" />
          <div className="font-bold text-[#0B2453]">{CONTRACT_COMPANY.directorName}</div>
        </div>
        <div className="space-y-2">
          <div className="font-extrabold text-[#0B2453]">PIHAK KEDUA</div>
          <div>{identity.name}</div>
          <div className="mx-auto flex h-[56px] w-[112px] flex-col items-center justify-center rounded border border-dashed border-slate-400 text-[10px] leading-tight text-slate-500">
            <span>Tempat Materai</span>
            <span>10.000</span>
          </div>
          <div aria-hidden className="h-8" />
          <div className="relative mx-auto w-36 border-t border-slate-500">
            {signatureDataUrl && (
              <img
                src={signatureDataUrl}
                alt={`Tanda tangan ${identity.name}`}
                className="absolute bottom-0 left-1/2 h-10 w-[140px] -translate-x-1/2 object-contain"
              />
            )}
          </div>
          <div className="font-bold text-[#0B2453]">{identity.name}</div>
        </div>
      </div>
    </div>
  );
}
