import {
  ArrowRight,
  Ban,
  CheckCircle2,
  FileSpreadsheet,
  HelpCircle,
  LogOut,
  ShieldAlert,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { PayoutStatusGuide } from '../../shared/PayoutStatusGuide';
import type { HrdSubTab } from './HrdView';

interface EmployeeExitGuidePanelProps {
  /** Melompat ke tab HRD lain (mis. Data Karyawan) dari langkah panduan. */
  onOpenSubTab: (tab: HrdSubTab) => void;
}

/** Jalur penanganan karyawan beserta ringkasan efeknya. */
const PATHS = [
  {
    id: 'nonaktif',
    icon: Ban,
    title: 'Nonaktifkan (sementara)',
    subtitle: 'Skorsing, cuti panjang, non-aktif tanpa pemutusan hubungan kerja',
    tone: 'amber',
    jump: { tab: 'karyawan' as HrdSubTab, label: 'Buka Data Karyawan' },
    effects: [
      'Tombol "Nonaktifkan" - di tabel Data Karyawan maupun halaman detail karyawan - menulis active = false pada data kepegawaian.',
      'Akun login di-ban lewat Edge Function set-employee-active, dan sesi yang sedang terbuka langsung ditutup.',
      'Karyawan melihat pesan: akun dinonaktifkan oleh Admin HRD, hubungi HRD untuk mengaktifkan kembali.',
      'Presensi masuk/pulang ditolak, dan Bantu Presensi menolak karyawan ini sebagai target.',
      'Tidak lagi dihitung sebagai "Karyawan Aktif", tidak muncul di pilihan staf Jadwal & Shift, dan dilewati antrean Validasi KTP/KK.',
    ],
    keeps: [
      'Absensi, slip gaji, kontrak, dokumen KTP/KK, jadwal lama, dan Todolist tetap utuh.',
      'Bisa dibalik kapan saja: tombol "Aktifkan" mencabut ban dan mengembalikan hak akses.',
      'Akun sendiri tidak bisa dinonaktifkan.',
    ],
  },
  {
    id: 'keluar',
    icon: LogOut,
    title: 'Karyawan keluar (Exit Clearance)',
    subtitle: 'Resign, akhir kontrak PKO/PKWT, atau pemberhentian',
    tone: 'rose',
    jump: { tab: 'persetujuan' as HrdSubTab, label: 'Buka Persetujuan' },
    effects: [
      'Karyawan mengajukan "Exit Clearance" dari menu Pengajuan: tanggal kerja terakhir + alasan pengunduran diri.',
      'Pengajuan otomatis diteruskan ke atasan langsung (tanpa atasan = langsung ke HRD) dan tampil sebagai kartu di tab Persetujuan.',
      'HRD mengisi checklist serah terima 4 departemen: HRD (ID card & dokumen), Operasional (serah terima tugas), IT & Aset (seragam/perangkat & akses akun), Keuangan (kasbon & hak akhir).',
      'Barang yang dipegang karyawan (seragam, ID card, perangkat, kunci) dicatat di tab Inventaris Karyawan dan otomatis muncul pada kartu Exit Clearance untuk dicek pengembaliannya.',
      'Finalisasi Exit Clearance menandai seluruh checklist selesai, TETAPI tidak memblokir login dan tidak mengubah data kepegawaian.',
    ],
    keeps: [
      'Wajib dilanjutkan manual: setelah hari kerja terakhir, tekan "Nonaktifkan" pada karyawan tersebut.',
      'Payroll: status pencairan (Aktif, Resign — Dicairkan, Resign — Hold, Batal Join) dan Tanggal Resign diatur di Gaji & PPh 21 karyawan tersebut, bagian "Status Pencairan & Tanggal Resign" (bisa juga lewat dropdown di Invoice Klien).',
      'Arsipkan lewat tab Export Semua (dataset Exit Clearance & absensi) sebelum data dibersihkan.',
    ],
  },
  {
    id: 'hapus',
    icon: Trash2,
    title: 'Hapus permanen',
    subtitle: 'Karyawan yang datanya memang tidak diperlukan lagi',
    tone: 'slate',
    jump: { tab: 'nonaktif' as HrdSubTab, label: 'Buka User Nonaktif' },
    effects: [
      'Hanya tersedia untuk karyawan yang sudah non-aktif: nonaktifkan dulu dari Data Karyawan, lalu hapus dari tab User Nonaktif.',
      'Edge Function delete-employee menghapus akun login dan baris kepegawaiannya (tabel anak ikut terhapus).',
      'Absensi, izin/cuti, lembur, tukar shift, jadwal, Exit Clearance, Todolist, dan konfigurasi payroll karyawan tersebut hilang dari aplikasi.',
      'Bawahan langsung yang menunjuk dia sebagai atasan dikosongkan otomatis, termasuk penugasan supervisor pada jadwal dan pengajuan menunggu.',
      'Bila Edge Function delete-employee belum ter-deploy: data aplikasi terhapus tetapi akun login masih hidup, sehingga harus dihapus manual dari dashboard Supabase.',
    ],
    keeps: [
      'Tidak bisa dibatalkan — riwayat absensi dan slip gaji ikut hilang.',
      'Hanya Admin HRD; akun sendiri dan akun administrator utama tidak bisa dihapus.',
    ],
  },
] as const;

const COMPARISON: Array<[string, string, string, string]> = [
  ['Bisa login lagi', 'Tidak', 'Tidak (setelah dinonaktifkan)', 'Tidak — akun dihapus'],
  ['Bisa absen/presensi', 'Tidak', 'Tidak (setelah dinonaktifkan)', 'Tidak'],
  ['Muncul di Jadwal & Shift / Validasi KTP-KK', 'Tidak', 'Tidak (setelah dinonaktifkan)', 'Tidak'],
  ['Riwayat absensi & slip gaji', 'Tetap tersimpan', 'Tetap tersimpan', 'Terhapus'],
  ['Konfigurasi payroll & kontrak', 'Tetap tersimpan', 'Tetap tersimpan (status pencairan diatur)', 'Terhapus'],
  ['Bisa dikembalikan', 'Ya, satu klik "Aktifkan"', 'Ya, dengan "Aktifkan" (data terhapus tidak kembali)', 'Tidak'],
];

const STEPS: Array<{ title: string; body: string; path?: string }> = [
  {
    title: 'Pastikan dasarnya jelas',
    body: 'Surat pengunduran diri atau berakhirnya masa kontrak. Periksa masa berlaku kontrak di tab PKO / PKWT dan sisa kuota cuti karyawan tersebut.',
    path: 'PKO / PKWT',
  },
  {
    title: 'Karyawan mengajukan Exit Clearance',
    body: 'Karyawan membuka menu Pengajuan lalu mengisi "Pengajuan Exit Clearance" (tanggal kerja terakhir + alasan). Daftar barang yang masih dipegang tampil di halaman yang sama. Bila karyawan sudah tidak bisa mengakses aplikasinya, catat tanggal kerja terakhir secara tertulis untuk diinput HRD saat proses serah terima.',
    path: 'Pengajuan (sisi karyawan)',
  },
  {
    title: 'Atasan langsung menyetujui',
    body: 'Pengajuan berstatus Menunggu dan diarahkan ke atasan langsung. Bila karyawan tidak punya atasan, pengajuan langsung masuk ke HRD.',
    path: 'Persetujuan',
  },
  {
    title: 'HRD menuntaskan checklist serah terima',
    body: 'Centang empat departemen pada kartu Exit Clearance setelah ID card, tugas, perangkat/akses akun, dan kasbon benar-benar selesai. Pastikan setiap barang inventaris sudah ditandai Kembali, Hilang, atau Rusak — finalisasi diblokir selama masih ada barang wajib kembali.',
    path: 'Persetujuan',
  },
  {
    title: 'Finalisasi Exit Clearance',
    body: 'Tombol "Finalisasi" menandai seluruh checklist selesai dan mencatat nama pemeriksa. Ingat: langkah ini belum memutus akses login.',
    path: 'Persetujuan',
  },
  {
    title: 'Bersihkan jadwal setelah hari kerja terakhir',
    body: 'Pastikan tidak ada baris jadwal setelah tanggal terakhir bekerja agar rekan satu shift tidak menunggu orang yang sudah keluar.',
    path: 'Jadwal & Shift',
  },
  {
    title: 'Nonaktifkan akun pada hari kerja terakhir',
    body: 'Tekan "Nonaktifkan" pada baris karyawan di tab Data Karyawan (atau dari halaman detailnya). Ini yang memblokir login dan mengeluarkan sesi karyawan yang masih terbuka. Lakukan setelah gaji terakhir diproses bila pencairannya masih menunggu.',
    path: 'Data Karyawan',
  },
  {
    title: 'Tutup urusan gaji & arsipkan',
    body: 'Buka Gaji & PPh 21 karyawan (dari tab Slip Gaji atau User Nonaktif) → Status Pencairan & Tanggal Resign, pilih Resign — Dicairkan / Resign — Hold / Batal Join, isi tanggal resign, lalu simpan. Setelah itu unduh arsip Exit Clearance + absensi.',
    path: 'Slip Gaji · Export Semua',
  },
];

const TONE_BORDER: Record<string, string> = {
  amber: 'border-amber-200 bg-[#FFFBF0]',
  rose: 'border-rose-200 bg-rose-50/60',
  slate: 'border-slate-200 bg-slate-50',
};

const TONE_ICON: Record<string, string> = {
  amber: 'bg-amber-50 border-amber-200 text-amber-700',
  rose: 'bg-rose-50 border-rose-200 text-rose-700',
  slate: 'bg-slate-100 border-slate-200 text-slate-600',
};

const TONE_BADGE: Record<string, string> = {
  amber: 'bg-amber-100 text-amber-800',
  rose: 'bg-rose-100 text-rose-800',
  slate: 'bg-slate-200 text-slate-700',
};

/**
 * Tab "Panduan Keluar/Nonaktif" HRD: menjelaskan perbedaan menonaktifkan akun,
 * memproses karyawan keluar lewat Exit Clearance, dan menghapus user permanen —
 * beserta efeknya pada login, presensi, jadwal, payroll, dan arsip.
 */
export function EmployeeExitGuidePanel({ onOpenSubTab }: EmployeeExitGuidePanelProps) {
  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
          <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
            <HelpCircle className="w-5 h-5 text-[#C69214]" />
          </span>
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
              Panduan: Karyawan Keluar / Dinonaktifkan
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Tiga jalur berbeda dengan akibat yang berbeda — pilih satu, jangan dicampur. Semua
              jalur hanya dapat dijalankan Admin HRD.
            </p>
          </div>
        </div>

        <div className="rounded-2xl border border-amber-300 bg-[#FFFBF0] p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 shrink-0 text-amber-700 mt-0.5" />
          <div className="space-y-1">
            <div className="text-xs font-extrabold text-amber-900">
              Kesalahan paling sering: finalisasi Exit Clearance bukan berarti akun terblokir
            </div>
            <p className="text-xs text-slate-700">
              Menyetujui Exit Clearance hanya menutup berkas serah terima. Akses login baru ditutup
              saat HRD menekan <strong>Nonaktifkan</strong> di tab Data Karyawan. Tanpa langkah itu,
              karyawan yang sudah keluar masih dapat masuk dan melakukan presensi.
            </p>
            <button
              type="button"
              onClick={() => onOpenSubTab('karyawan')}
              className="mt-1 h-8 px-3 rounded-xl bg-[#0B2453] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              Buka Data Karyawan <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Tiga jalur */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {PATHS.map((path) => {
          const Icon = path.icon;
          return (
            <div
              key={path.id}
              className={`rounded-3xl border p-5 shadow-xs space-y-3 flex flex-col ${TONE_BORDER[path.tone]}`}
            >
              <div className="flex items-start gap-3">
                <span
                  className={`w-9 h-9 rounded-2xl border grid place-items-center shrink-0 ${TONE_ICON[path.tone]}`}
                >
                  <Icon className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-extrabold text-[#0B2453]">{path.title}</h3>
                  <p className="text-[11px] text-slate-600">{path.subtitle}</p>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  Apa yang terjadi
                </div>
                <ul className="space-y-1.5">
                  {path.effects.map((line) => (
                    <li key={line} className="text-xs text-slate-700 flex items-start gap-1.5">
                      <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${TONE_BADGE[path.tone]}`} />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-extrabold uppercase tracking-wide text-slate-500">
                  Yang perlu diingat
                </div>
                <ul className="space-y-1.5">
                  {path.keeps.map((line) => (
                    <li key={line} className="text-xs text-slate-700 flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => onOpenSubTab(path.jump.tab)}
                className="mt-auto h-9 px-3 rounded-xl bg-white border border-slate-300 hover:border-[#0B2453] text-[#0B2453] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {path.jump.label} <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </section>

      {/* Tabel perbandingan */}
      <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
        <h3 className="text-base font-extrabold text-[#0B2453]">Perbandingan singkat</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="text-left text-slate-500">
                <th className="py-2 pr-3 font-bold">Aspek</th>
                <th className="py-2 pr-3 font-bold">Nonaktifkan</th>
                <th className="py-2 pr-3 font-bold">Karyawan keluar</th>
                <th className="py-2 font-bold">Hapus permanen</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON.map(([aspect, inactive, exit, deleted]) => (
                <tr key={aspect} className="border-t border-slate-100 align-top">
                  <td className="py-2 pr-3 font-semibold text-[#0B2453]">{aspect}</td>
                  <td className="py-2 pr-3 text-slate-700">{inactive}</td>
                  <td className="py-2 pr-3 text-slate-700">{exit}</td>
                  <td className="py-2 text-slate-700">{deleted}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Langkah proses keluar */}
      <section className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-4">
        <div>
          <h3 className="text-base font-extrabold text-[#0B2453]">
            Langkah proses karyawan keluar (urut)
          </h3>
          <p className="text-xs text-slate-500">
            Jalankan berurutan; langkah 7 adalah satu-satunya yang benar-benar mencabut akses.
          </p>
        </div>
        <ol className="space-y-3">
          {STEPS.map((step, index) => (
            <li key={step.title} className="flex items-start gap-3">
              <span className="w-6 h-6 rounded-full bg-[#0B2453] text-white text-[11px] font-extrabold grid place-items-center shrink-0 tabular-nums">
                {index + 1}
              </span>
              <div className="space-y-1">
                <div className="text-xs font-extrabold text-[#0B2453]">{step.title}</div>
                <p className="text-xs text-slate-600">{step.body}</p>
                {step.path && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                    Menu: {step.path}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
        <div className="border-t border-slate-100 pt-3">
          <PayoutStatusGuide />
        </div>
      </section>

      {/* Catatan teknis & teks yang dilihat karyawan */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
          <h3 className="text-base font-extrabold text-[#0B2453] flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#C69214]" /> Mengaktifkan kembali karyawan
          </h3>
          <ul className="space-y-2 text-xs text-slate-700">
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
              <span>
                Buka detail karyawan lalu tekan <strong>Aktifkan</strong>: status kepegawaian
                kembali aktif, ban login dicabut, dan karyawan bisa presensi serta melihat riwayat
                lamanya seperti semula.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
              <span>
                Tidak ada data yang perlu diinput ulang — menonaktifkan tidak menghapus absensi,
                slip gaji, dokumen, maupun konfigurasi payroll.
              </span>
            </li>
            <li className="flex items-start gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
              <span>
                Perubahan langsung berlaku di perangkat karyawan: sesi yang sedang terbuka ditutup
                otomatis begitu status non-aktif tersinkron.
              </span>
            </li>
          </ul>
        </div>

        <div className="rounded-3xl bg-white p-5 shadow-xs border border-slate-200/80 space-y-3">
          <h3 className="text-base font-extrabold text-[#0B2453] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#C69214]" /> Yang dilihat karyawan &amp; batas sistem
          </h3>
          <div className="rounded-2xl bg-slate-900/95 p-3 text-[11px] text-slate-100">
            Akun [nama] dinonaktifkan oleh Admin HRD, jadi tidak bisa dipakai masuk. Hubungi Admin
            HRD untuk mengaktifkan kembali.
          </div>
          <p className="text-xs text-slate-600">
            Pesan di atas muncul di halaman login karyawan non-aktif. Bila Edge Function{' '}
            <code className="rounded bg-slate-100 px-1">set-employee-active</code> belum
            ter-deploy, blokir tetap berlaku di aplikasi dan database, tetapi pencabutan akun di
            Supabase Auth harus dilakukan manual.
          </p>
          <ul className="space-y-2 text-xs text-slate-700">
            <li className="flex items-start gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
              <span>Akun sendiri dan akun administrator utama tidak bisa dinonaktifkan/dihapus.</span>
            </li>
            <li className="flex items-start gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#C69214]" />
              <span>
                Unduh arsip lebih dahulu bila akan menghapus permanen: tab Export Semua menyediakan
                dataset Exit Clearance, absensi, dan payroll.
              </span>
            </li>
          </ul>
        </div>
      </section>
    </div>
  );
}
