import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Clock,
  FileBadge2,
  Search,
  Users,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { EmployeeAvatar } from '../../shared/EmployeeAvatar';
import { contractRemainingDays, formatRupiah } from '../../utils/hrisLogic';
import { AdminUserContractDetailPage } from './AdminUserContractDetailPage';

interface AdminContractPanelProps {
  onShowToast: (message: string) => void;
}

/**
 * Halaman Daftar Kontrak PKO / PKWT Admin:
 * Menampilkan seluruh karyawan beserta jenis kontrak, masa berlaku, kompensasi
 * pokok, kuota cuti, dan status TTD digital. Klik salah satu karyawan membuka
 * halaman editor PKO/PKWT khusus karyawan tersebut.
 */
export function AdminContractPanel({ onShowToast }: AdminContractPanelProps) {
  const { employees, divisions, wibNow } = useHris();

  const [search, setSearch] = useState('');
  const [divisionFilter, setDivisionFilter] = useState<string>('ALL');
  const [contractFilter, setContractFilter] = useState<'ALL' | 'PKWT' | 'PKO' | 'PKWTT'>('ALL');
  const [signFilter, setSignFilter] = useState<'ALL' | 'signed' | 'unsigned'>('ALL');
  const [selectedUid, setSelectedUid] = useState<string | null>(null);

  const selectedEmployee = selectedUid
    ? employees.find((emp) => emp.uid === selectedUid) ?? null
    : null;

  const summary = useMemo(() => {
    let pkwt = 0;
    let pko = 0;
    let pkwtt = 0;
    let unsigned = 0;
    for (const emp of employees) {
      if (emp.contractType === 'PKWT') pkwt += 1;
      else if (emp.contractType === 'PKO') pko += 1;
      else pkwtt += 1;
      if (!emp.contractSigned) unsigned += 1;
    }
    return { total: employees.length, pkwt, pko, pkwtt, unsigned };
  }, [employees]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (divisionFilter !== 'ALL' && emp.division !== divisionFilter) return false;
        if (contractFilter !== 'ALL' && emp.contractType !== contractFilter) return false;
        if (signFilter === 'signed' && !emp.contractSigned) return false;
        if (signFilter === 'unsigned' && emp.contractSigned) return false;
        if (!q) return true;
        return (
          emp.name.toLowerCase().includes(q) ||
          emp.nik.toLowerCase().includes(q) ||
          emp.position.toLowerCase().includes(q) ||
          emp.division.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, search, divisionFilter, contractFilter, signFilter]);

  if (selectedEmployee) {
    return (
      <AdminUserContractDetailPage
        employee={selectedEmployee}
        employees={employees}
        onSelectEmployee={setSelectedUid}
        onBack={() => setSelectedUid(null)}
        onShowToast={onShowToast}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & KPI Ringkasan Kontrak */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
              <FileBadge2 className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Kelola Kontrak PKO / PKWT Per Karyawan
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Pilih karyawan untuk mengedit jenis kontrak (PKO/PKWT/PKWTT), masa kontrak, jabatan,
                gaji pokok, kuota cuti, serta status tanda tangan digitalnya.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-[#0B2453]" />
              <span>Total Karyawan</span>
            </div>
            <div className="mt-1 text-xl font-extrabold text-[#0B2453] tabular-nums">
              {summary.total}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Kontrak PKWT</div>
            <div className="mt-1 text-xl font-extrabold text-[#0B2453] tabular-nums">
              {summary.pkwt}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Kontrak PKO</div>
            <div className="mt-1 text-xl font-extrabold text-[#0B2453] tabular-nums">
              {summary.pko}
            </div>
          </div>

          <div className="rounded-2xl bg-[#F9FBFE] border border-slate-200/80 p-3.5">
            <div className="text-[11px] font-semibold text-slate-500">Kontrak PKWTT</div>
            <div className="mt-1 text-xl font-extrabold text-emerald-700 tabular-nums">
              {summary.pkwtt}
            </div>
          </div>

          <div className="rounded-2xl bg-[#FFF8E6] border border-[#F3D88B] p-3.5 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-bold text-[#9B710D]">Belum TTD Digital</div>
            <div className="mt-1 text-xl font-extrabold text-[#9B710D] tabular-nums">
              {summary.unsigned}
            </div>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              placeholder="Cari nama, NIK, atau jabatan..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full h-10 rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs font-semibold focus:border-[#0B2453] focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter divisi kontrak"
            value={divisionFilter}
            onChange={(e) => setDivisionFilter(e.target.value)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
          >
            <option value="ALL">Semua Divisi</option>
            {divisions.map((div) => (
              <option key={div} value={div}>
                {div}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter jenis kontrak"
            value={contractFilter}
            onChange={(e) => setContractFilter(e.target.value as typeof contractFilter)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
          >
            <option value="ALL">Semua Jenis Kontrak</option>
            <option value="PKWT">PKWT</option>
            <option value="PKO">PKO</option>
            <option value="PKWTT">PKWTT</option>
          </select>

          <select
            aria-label="Filter status tanda tangan"
            value={signFilter}
            onChange={(e) => setSignFilter(e.target.value as typeof signFilter)}
            className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-xs font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
          >
            <option value="ALL">Semua Status TTD</option>
            <option value="signed">Sudah TTD Digital</option>
            <option value="unsigned">Belum TTD Digital</option>
          </select>
        </div>

        {/* Employee Contract List Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3 pr-3">Karyawan</th>
                <th className="py-3 px-3">Divisi &amp; Jabatan</th>
                <th className="py-3 px-3">Jenis Kontrak</th>
                <th className="py-3 px-3">Masa Berlaku</th>
                <th className="py-3 px-3 text-right">Gaji Pokok</th>
                <th className="py-3 px-3 text-center">Cuti</th>
                <th className="py-3 px-3">TTD Digital</th>
                <th className="py-3 pl-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-xs text-slate-500">
                    Tidak ada data karyawan yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => {
                  const rem = contractRemainingDays(emp.contractEnd, wibNow.isoDate);
                  return (
                    <tr
                      key={emp.uid}
                      onClick={() => setSelectedUid(emp.uid)}
                      className="hover:bg-slate-50/80 cursor-pointer transition-colors align-middle"
                    >
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5">
                          <EmployeeAvatar
                            name={emp.name}
                            photoUrl={emp.photoUrl}
                            className="w-9 h-9 shrink-0"
                            textClassName="text-[11px]"
                          />
                          <div className="min-w-0">
                            <div className="font-extrabold text-[#0B2453] truncate">{emp.name}</div>
                            <div className="text-[11px] font-mono text-slate-500">{emp.nik}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="font-bold text-slate-800">{emp.position}</div>
                        <div className="text-[11px] text-slate-500">{emp.division}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className="text-[11px] font-extrabold px-2.5 py-1 rounded-full border bg-[#EEF3FA] border-slate-200 text-[#0B2453]">
                          {emp.contractType}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-[#0B2453]">
                          {emp.joinDate} &rarr; {emp.contractEnd}
                        </div>
                        {rem !== null && (
                          <div
                            className={`text-[10px] font-bold mt-0.5 ${
                              rem < 0
                                ? 'text-rose-600'
                                : rem <= 30
                                  ? 'text-amber-700'
                                  : 'text-slate-500'
                            }`}
                          >
                            {rem < 0
                              ? `Berakhir ${Math.abs(rem)} hari lalu`
                              : rem === 0
                                ? 'Berakhir hari ini'
                                : `Sisa ${rem} hari`}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums">
                        {formatRupiah(emp.baseSalary)}
                      </td>
                      <td className="py-3 px-3 text-center whitespace-nowrap font-mono font-bold text-slate-700">
                        {emp.leaveQuota ?? 12} hr
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {emp.contractSigned ? (
                          <div>
                            <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-emerald-700">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Sudah TTD
                            </span>
                            {emp.contractSignedAt && (
                              <div className="text-[10px] font-mono text-slate-500">
                                {emp.contractSignedAt}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-amber-700">
                            <Clock className="w-3.5 h-3.5" />
                            Belum TTD
                          </span>
                        )}
                      </td>
                      <td className="py-3 pl-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedUid(emp.uid);
                          }}
                          className="h-8 px-3 rounded-lg bg-[#0B2453] hover:bg-[#163A7A] text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <span>Edit</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
