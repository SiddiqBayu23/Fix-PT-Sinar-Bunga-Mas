import { PAYOUT_STATUS_LABELS } from '../utils/hrisLogic';
import type { EmployeePayoutStatus } from '../types/hris';

/** Warna badge per status, sama dengan badge di tabel & slip. */
const STATUS_BADGE_CLASS: Record<EmployeePayoutStatus, string> = {
  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  resign_paid: 'bg-sky-50 text-sky-700 border-sky-200',
  resign_hold: 'bg-amber-50 text-amber-800 border-amber-200',
  batal_join: 'bg-slate-100 text-slate-600 border-slate-200',
};

/**
 * Panduan 4 status pencairan beserta efeknya ke slip, PPh 21, dan tagihan invoice.
 * Dipakai di halaman Gaji & PPh 21 (dekat tombol status) supaya HRD tidak perlu
 * menebak arti "Hold"/"Dicairkan".
 */
const STATUS_GUIDE_ROWS: Array<{
  id: EmployeePayoutStatus;
  slip: string;
  taxAndInvoice: string;
}> = [
  {
    id: 'active',
    slip: 'Dihitung normal: gaji kehadiran prorata hari hadir + tunjangan − BPJS & potongan user.',
    taxAndInvoice: 'PPh 21 TER/Pasal 17 dihitung dari slip; biaya karyawan ditagihkan ke klien.',
  },
  {
    id: 'resign_paid',
    slip: 'Dibayar sampai periode yang memuat Tanggal Resign (prorata kehadiran); periode sesudahnya Rp 0.',
    taxAndInvoice: 'PPh 21 mengikuti slip bulan terakhir; bulan setelah resign Rp 0.',
  },
  {
    id: 'resign_hold',
    slip: 'Seluruh baris slip dikosongkan → Rp 0 (gaji, tunjangan, lembur, BPJS, potongan).',
    taxAndInvoice: 'PPh 21 Rp 0; karyawan masuk daftar "dikecualikan" pada Invoice Klien.',
  },
  {
    id: 'batal_join',
    slip: 'Rp 0 — karyawan dianggap tidak pernah bekerja.',
    taxAndInvoice: 'PPh 21 Rp 0; dikeluarkan dari tagihan invoice.',
  },
];

export function PayoutStatusGuide() {
  return (
    <details className="group rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
      <summary className="cursor-pointer list-none text-[11px] font-extrabold text-[#0B2453] marker:content-none">
        <span className="inline-flex items-center gap-1.5">
          <span className="text-slate-400 transition-transform group-open:rotate-90">▶</span>
          Panduan status pencairan — efek ke slip, PPh 21 &amp; tagihan
        </span>
      </summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-[11px]">
          <thead>
            <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wide text-slate-500">
              <th className="py-1.5 pr-3 font-extrabold">Status</th>
              <th className="py-1.5 pr-3 font-extrabold">Efek ke slip</th>
              <th className="py-1.5 font-extrabold">Efek ke PPh 21 &amp; tagihan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {STATUS_GUIDE_ROWS.map((row) => (
              <tr key={row.id} className="align-top">
                <td className="py-1.5 pr-3">
                  <span
                    className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${STATUS_BADGE_CLASS[row.id]}`}
                  >
                    {PAYOUT_STATUS_LABELS[row.id]}
                  </span>
                </td>
                <td className="py-1.5 pr-3 leading-relaxed text-slate-600">{row.slip}</td>
                <td className="py-1.5 leading-relaxed text-slate-600">{row.taxAndInvoice}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
        Aturan ini sama dengan perhitungan slip (<span className="font-mono">calculatePayslip</span>)
        dan tagihan (<span className="font-mono">calculateClientInvoice</span>): hold/batal = seluruh
        slip Rp 0, dan periode setelah Tanggal Resign tidak dibayar.
      </p>
      <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
        Status pencairan di atas berlaku untuk keseluruhan slip karyawan, bukan status per bulan.
        Status <strong>transfer bulanan</strong> (sudah/belum masuk rekening, tanggal, referensi,
        dan bukti) dicatat terpisah di panel &ldquo;Bukti Transfer Gaji&rdquo; pada halaman detail
        payroll dan tampil di slip karyawan.
      </p>
    </details>
  );
}