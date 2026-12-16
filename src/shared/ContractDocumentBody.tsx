import React from 'react';
import type { Employee, EmployeeContractDocument } from '../types/hris';
import {
  CONTRACT_COMPANY,
  contractPositionLine,
  parseContractClauses,
  resolveContractIdentity,
} from '../utils/contractText';

export type ContractDocumentBodySource = Pick<
  EmployeeContractDocument,
  'introText' | 'clauses' | 'notes' | 'contractType'
>;

interface ContractDocumentBodyProps {
  employee: Employee;
  document: ContractDocumentBodySource;
}

function IdentityRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[105px_1fr] gap-2">
      <span className="text-slate-500">{label}</span>
      <span className="font-semibold text-[#0B2453] break-words">
        : {value || '-'}
      </span>
    </div>
  );
}

/**
 * Pratinjau isi perjanjian yang dipakai halaman karyawan dan editor HRD.
 * Identitas Pihak Kedua selalu diambil dari profil karyawan, sehingga satu
 * template yang sama menghasilkan dokumen berbeda untuk tiap user.
 */
export function ContractDocumentBody({ employee, document }: ContractDocumentBodyProps) {
  const identity = resolveContractIdentity(employee);
  const articles = parseContractClauses(document.clauses);
  const contractType = document.contractType ?? employee.contractType;
  const isPko = contractType === 'PKO';

  return (
    <div className="space-y-4">
      {!isPko && document.introText.trim() && <p>{document.introText}</p>}

      <div className={`grid grid-cols-1 ${isPko ? '' : 'lg:grid-cols-2'} gap-3`}>
        {!isPko && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs space-y-1">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#C69214]">
              Pihak Pertama
            </div>
            <IdentityRow label="Nama" value={CONTRACT_COMPANY.directorName} />
            <IdentityRow label="Jabatan" value={CONTRACT_COMPANY.directorTitle} />
            <IdentityRow label="Bertindak untuk" value={CONTRACT_COMPANY.name} />
            <IdentityRow label="Alamat" value={CONTRACT_COMPANY.address} />
          </div>
        )}
        <div className="rounded-xl border border-[#C69214]/35 bg-[#FFFBEB]/55 p-3.5 text-xs space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-[#9A6F0B]">
            Pihak Kedua
          </div>
          <IdentityRow label="Nama" value={identity.name} />
          <IdentityRow label="NIK" value={identity.nik} />
          <IdentityRow label="Alamat" value={identity.address} />
          <IdentityRow label="No. HP" value={identity.phone} />
          <IdentityRow
            label="Posisi sebagai"
            value={contractPositionLine(identity, contractType)}
          />
        </div>
      </div>

      <div className="space-y-3">
        {articles.map((article, index) => (
          <section key={`${article.number}-${index}`} className="space-y-1.5">
            <h4 className="text-xs sm:text-sm font-extrabold text-[#0B2453]">
              PASAL {article.number}
              {article.title ? ` - ${article.title}` : ''}
            </h4>
            {article.paragraphs.map((body, bodyIndex) => (
              <p key={`p-${bodyIndex}`} className="text-xs sm:text-sm">
                {body}
              </p>
            ))}
            {article.items.length > 0 && (
              <ol className="list-decimal pl-5 space-y-1 text-xs sm:text-sm">
                {article.items.map((item, itemIndex) => (
                  <li key={`i-${itemIndex}`}>{item}</li>
                ))}
              </ol>
            )}
          </section>
        ))}
      </div>

      {document.notes.trim() && (
        <div className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs text-slate-600">
          <strong className="text-[#0B2453]">Ketentuan Tambahan:</strong> {document.notes}
        </div>
      )}
    </div>
  );
}
