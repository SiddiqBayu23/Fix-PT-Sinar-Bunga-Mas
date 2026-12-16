import type {
  KertasKerjaBulananRow,
  KertasKerjaBulananTotals,
  KertasKerjaTahunanRow,
  KertasKerjaTahunanTotals,
} from '../../utils/pph21KertasKerja';
import { PAYOUT_STATUS_LABELS, formatNominal, percentLabel } from '../../utils/hrisLogic';
import {
  CELL,
  CELL_CENTER,
  CELL_FROZEN,
  CELL_FROZEN_NAME,
  EMPTY_CELL,
  FOOT,
  HEAD_CENTER,
  HEAD_EDGE,
  HEAD_FROZEN_NAME,
  HEAD_FROZEN_NO,
  HEAD_GROUP,
  HEAD_LEFT,
  HEAD_RIGHT,
  ROW_TONE,
  ROW_TONE_FORMER,
  footCell,
  moneyCell,
} from './kertasKerjaTableStyles';

/**
 * Tabel rekap gaji + PPh 21 (format kertas kerja 1721):
 * - Bulanan: satu periode, seluruh karyawan.
 * - Tahunan: total 1 tahun + kolom Desember, pengurang, PTKP/PKP, dan PPh Pasal 21.
 *
 * Gaya kepala/baris total memakai kelas bersama di `kertasKerjaTableStyles` supaya
 * kepala tetap pekat dan menempel saat tabel digulir tegak maupun mendatar.
 */

const MONEY = moneyCell('text-slate-700');
const MONEY_STRONG = moneyCell('font-bold text-slate-900');
const MONEY_PPH = moneyCell('font-bold text-rose-700');
const FOOT_MONEY = footCell('text-slate-900');
const FOOT_PPH = footCell('text-rose-700');

function NameCell({
  row,
  former,
}: {
  row: { emp: { name: string; nik: string } };
  former?: boolean;
}) {
  return (
    <td className={CELL_FROZEN_NAME}>
      <p className="whitespace-nowrap font-bold text-[#0B2453]">
        {row.emp.name}
        {former && (
          <span className="ml-1 rounded-full bg-rose-100 px-1.5 py-px align-middle text-[9px] font-extrabold uppercase tracking-wide text-rose-700">
            Keluar
          </span>
        )}
      </p>
      <p className="font-mono text-[10px] text-slate-400">{row.emp.nik || '—'}</p>
    </td>
  );
}

export function MonthlyRecapTable({
  rows,
  totals,
  periodLabel,
}: {
  rows: KertasKerjaBulananRow[];
  totals: KertasKerjaBulananTotals;
  periodLabel: string;
}) {
  return (
    <div className="overflow-auto max-h-[calc(100dvh-9rem)] print:max-h-none print:overflow-visible">
      <table className="w-full min-w-[1180px] border-separate border-spacing-0 text-left text-xs print:min-w-0">
        <thead>
          <tr>
            <th colSpan={6} className={HEAD_GROUP}>
              Identitas &amp; PTKP — {periodLabel}
            </th>
            <th colSpan={4} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              Penghasilan
            </th>
            <th colSpan={3} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              PPh 21 &amp; Pengurang
            </th>
          </tr>
          <tr>
            <th className={HEAD_FROZEN_NO}>No</th>
            <th className={HEAD_FROZEN_NAME}>Nama / NIK</th>
            <th className={HEAD_LEFT}>Jabatan</th>
            <th className={HEAD_CENTER}>L/P</th>
            <th className={HEAD_CENTER}>PTKP</th>
            <th className={HEAD_CENTER}>TER</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Gaji Pokok (Rp)</th>
            <th className={HEAD_RIGHT}>Total Tunjangan (Rp)</th>
            <th className={HEAD_RIGHT}>Premi JKK, JKM, Kes (Rp)</th>
            <th className={HEAD_RIGHT}>Penghasilan Bruto (Rp)</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Tarif TER</th>
            <th className={HEAD_RIGHT}>PPh 21 (Rp)</th>
            <th className={HEAD_RIGHT}>Pengurang JHT/JP (Rp)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.emp.uid} className={row.isFormer ? ROW_TONE_FORMER : ROW_TONE}>
              <td className={CELL_FROZEN}>{row.no}</td>
              <NameCell row={row} former={row.isFormer} />
              <td className={CELL}>
                <span className="block max-w-[190px] truncate" title={row.jabatan}>
                  {row.jabatan}
                </span>
              </td>
              <td className={CELL_CENTER}>{row.gender}</td>
              <td className={CELL_CENTER}>
                <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">
                  {row.ptkp}
                </span>
              </td>
              <td className={CELL_CENTER}>
                <span
                  className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    row.metode === 'pasal17'
                      ? 'bg-amber-50 text-amber-700'
                      : 'bg-[#EAF2FD] text-[#1B3F82]'
                  }`}
                >
                  {row.metode === 'pasal17' ? 'Pasal 17' : row.ter}
                </span>
              </td>
              <td className={MONEY}>{formatNominal(row.gajiPokok)}</td>
              <td className={MONEY}>{formatNominal(row.tunjangan)}</td>
              <td className={MONEY}>{formatNominal(row.premiJkkJkmKes)}</td>
              <td className={MONEY_STRONG}>{formatNominal(row.bruto)}</td>
              <td className={moneyCell('font-bold text-[#8A5E00]')}>
                {row.metode === 'pasal17' ? '—' : percentLabel(row.rate)}
              </td>
              <td className={MONEY_PPH}>{formatNominal(row.pph21)}</td>
              <td className={MONEY}>{formatNominal(row.pengurangJhtJp)}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={13} className={EMPTY_CELL}>
                Tidak ada karyawan yang cocok dengan filter.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td
              colSpan={6}
              className={`${FOOT} sticky left-0 text-left text-[11px] font-extrabold uppercase tracking-wide text-[#0B2453]`}
            >
              Total ({rows.length} karyawan) — {periodLabel}
            </td>
            <td className={FOOT_MONEY}>{formatNominal(totals.gajiPokok)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.tunjangan)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.premiJkkJkmKes)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.bruto)}</td>
            <td className={footCell('text-slate-400')}>—</td>
            <td className={FOOT_PPH}>{formatNominal(totals.pph21)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.pengurangJhtJp)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function AnnualRecapTable({
  rows,
  totals,
  year,
}: {
  rows: KertasKerjaTahunanRow[];
  totals: KertasKerjaTahunanTotals;
  year: number;
}) {
  return (
    <div className="overflow-auto max-h-[calc(100dvh-9rem)] print:max-h-none print:overflow-visible">
      <table className="w-full min-w-[2900px] border-separate border-spacing-0 text-left text-xs print:min-w-0">
        <thead>
          <tr>
            <th colSpan={3} className={HEAD_GROUP}>
              Identitas
            </th>
            <th colSpan={5} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              Status &amp; PTKP
            </th>
            <th colSpan={6} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              Desember {year}
            </th>
            <th colSpan={6} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              Total Setahun {year}
            </th>
            <th colSpan={2} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              Pengurang
            </th>
            <th colSpan={3} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              Penghasilan Netto &amp; PKP
            </th>
            <th colSpan={4} className={`${HEAD_GROUP} ${HEAD_EDGE}`}>
              PPh Pasal 21
            </th>
          </tr>
          <tr>
            <th className={HEAD_FROZEN_NO}>No</th>
            <th className={HEAD_FROZEN_NAME}>Nama / NIK</th>
            <th className={HEAD_LEFT}>Jabatan</th>
            <th className={`${HEAD_CENTER} ${HEAD_EDGE}`}>Status</th>
            <th className={HEAD_CENTER}>L/P</th>
            <th className={HEAD_CENTER}>PTKP</th>
            <th className={HEAD_CENTER}>TER</th>
            <th className={HEAD_CENTER}>Masa Kerja</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Gaji Pokok (Rp)</th>
            <th className={HEAD_RIGHT}>Total Tunjangan (Rp)</th>
            <th className={HEAD_RIGHT}>Premi JKK, JKM, Kes (Rp)</th>
            <th className={HEAD_RIGHT}>Penghasilan Bruto (Rp)</th>
            <th className={HEAD_RIGHT}>THR (Rp)</th>
            <th className={HEAD_RIGHT}>Bonus (Rp)</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Gaji Pokok (Rp)</th>
            <th className={HEAD_RIGHT}>Tunjangan Lainnya (Rp)</th>
            <th className={HEAD_RIGHT}>Premi Asuransi (Rp)</th>
            <th className={HEAD_RIGHT}>Natura / Kenikmatan (Rp)</th>
            <th className={HEAD_RIGHT}>THR, Bonus, Tantiem (Rp)</th>
            <th className={HEAD_RIGHT}>Bruto Setahun (Rp)</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Biaya Jabatan (Rp)</th>
            <th className={HEAD_RIGHT}>Total Iuran JHT/THT/JP (Rp)</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Netto Setahun (Rp)</th>
            <th className={HEAD_RIGHT}>PTKP (Rp)</th>
            <th className={HEAD_RIGHT}>PKP (Rp)</th>
            <th className={`${HEAD_RIGHT} ${HEAD_EDGE}`}>Setahun (Rp)</th>
            <th className={HEAD_RIGHT}>Include Non NPWP (Rp)</th>
            <th className={HEAD_RIGHT}>Jan s.d. Nop (Rp)</th>
            <th className={HEAD_RIGHT}>Desember (Rp)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.emp.uid} className={row.isFormer ? ROW_TONE_FORMER : ROW_TONE}>
              <td className={CELL_FROZEN}>{row.no}</td>
              <NameCell row={row} former={row.isFormer} />
              <td className={CELL}>
                <span className="block max-w-[170px] truncate" title={row.jabatan}>
                  {row.jabatan}
                </span>
              </td>
              <td className={`${CELL_CENTER} border-l border-slate-100`}>
                <span
                  className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                    row.status === 'Aktif'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-100 text-rose-700'
                  }`}
                >
                  {row.status}
                </span>
                {row.payoutStatus === 'resign_hold' || row.payoutStatus === 'batal_join' ? (
                  <span className="mt-0.5 block text-[9px] font-bold leading-tight text-amber-600">
                    {PAYOUT_STATUS_LABELS[row.payoutStatus]}
                  </span>
                ) : null}
              </td>
              <td className={CELL_CENTER}>{row.gender}</td>
              <td className={CELL_CENTER}>
                <span className="inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-extrabold text-slate-700">
                  {row.ptkp}
                </span>
              </td>
              <td className={CELL_CENTER}>{row.ter}</td>
              <td className={`${CELL_CENTER} font-mono text-[11px] tabular-nums`}>
                {row.masaKerjaBulan} bln
              </td>
              <td className={moneyCell('text-slate-700', true)}>
                {formatNominal(row.desGajiPokok)}
              </td>
              <td className={MONEY}>{formatNominal(row.desTunjangan)}</td>
              <td className={MONEY}>{formatNominal(row.desPremi)}</td>
              <td className={MONEY_STRONG}>{formatNominal(row.desBruto)}</td>
              <td className={MONEY}>{formatNominal(row.desThr)}</td>
              <td className={MONEY}>{formatNominal(row.desBonus)}</td>
              <td className={moneyCell('text-slate-700', true)}>
                {formatNominal(row.totalGajiPokok)}
              </td>
              <td className={MONEY}>{formatNominal(row.totalTunjangan)}</td>
              <td className={MONEY}>{formatNominal(row.totalPremi)}</td>
              <td className={MONEY}>{formatNominal(row.totalNatura)}</td>
              <td className={MONEY}>{formatNominal(row.totalThr + row.totalBonus)}</td>
              <td className={MONEY_STRONG}>{formatNominal(row.brutoSetahun)}</td>
              <td className={moneyCell('text-slate-700', true)}>
                {formatNominal(row.biayaJabatan)}
              </td>
              <td className={MONEY}>{formatNominal(row.totalIuranJhtJp)}</td>
              <td className={moneyCell('font-bold text-slate-900', true)}>
                {formatNominal(row.nettoSetahun)}
              </td>
              <td className={MONEY}>{formatNominal(row.ptkpSetahun)}</td>
              <td className={MONEY}>{formatNominal(row.pkp)}</td>
              <td className={moneyCell('font-bold text-rose-700', true)}>
                {formatNominal(row.pphSetahun)}
              </td>
              <td className={MONEY_PPH}>
                {formatNominal(row.pphSetahunNonNpwp)}
                {row.isNonNpwp && (
                  <span className="ml-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-700">
                    NON NPWP
                  </span>
                )}
              </td>
              <td className={MONEY}>{formatNominal(row.pphJanNov)}</td>
              <td className={MONEY_STRONG}>{formatNominal(row.pphDesember)}</td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={29} className={EMPTY_CELL}>
                Tidak ada karyawan yang cocok dengan filter.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td
              colSpan={8}
              className={`${FOOT} sticky left-0 text-left text-[11px] font-extrabold uppercase tracking-wide text-[#0B2453]`}
            >
              Total ({rows.length} karyawan)
            </td>
            <td className={footCell('text-slate-900', true)}>{formatNominal(totals.desGajiPokok)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.desTunjangan)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.desPremi)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.desBruto)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.desThr)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.desBonus)}</td>
            <td className={footCell('text-slate-900', true)}>{formatNominal(totals.totalGajiPokok)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.totalTunjangan)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.totalPremi)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.totalNatura)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.totalThr + totals.totalBonus)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.brutoSetahun)}</td>
            <td className={footCell('text-slate-900', true)}>{formatNominal(totals.biayaJabatan)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.totalIuranJhtJp)}</td>
            <td className={footCell('text-slate-900', true)}>{formatNominal(totals.nettoSetahun)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.ptkpSetahun)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.pkp)}</td>
            <td className={footCell('text-rose-700', true)}>{formatNominal(totals.pphSetahun)}</td>
            <td className={FOOT_PPH}>{formatNominal(totals.pphSetahunNonNpwp)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.pphJanNov)}</td>
            <td className={FOOT_MONEY}>{formatNominal(totals.pphDesember)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
