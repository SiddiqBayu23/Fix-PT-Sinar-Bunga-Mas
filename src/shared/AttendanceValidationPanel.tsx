import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  MapPin,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import { R2Image } from './R2Image';
import { AttendanceLocationMap } from './AttendanceLocationMap';
import { EXCEL_MIME, buildAttendanceExcel, downloadTextFile } from '../utils/exportUtils';
import { formatDuration, isIsoDateWithinRange } from '../utils/hrisLogic';

/**
 * Jumlah baris absensi yang dirender per tahap. Riwayat absensi bisa memuat
 * ribuan baris (satu baris per absensi karyawan); merender semuanya sekaligus
 * memblokir main thread sehingga tabel dimuat bertahap.
 */
const ROW_PAGE_SIZE = 60;

interface AttendanceValidationPanelProps {
  onShowToast?: (message: string) => void;
  /** Jika diisi (mode Supervisor), hanya menampilkan absensi & izin bawahan supervisor tersebut. */
  supervisorUid?: string;
}

export function AttendanceValidationPanel({
  onShowToast,
  supervisorUid,
}: AttendanceValidationPanelProps) {
  const {
    currentUser,
    employees,
    attendance,
    leaves,
    localPhotos,
    attendanceLocation,
    wibNow,
    validateAttendance,
  } = useHris();

  const [filter, setFilter] = useState<'ALL' | 'Menunggu' | 'Valid' | 'Ditolak'>('ALL');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null);
  const [mapPreview, setMapPreview] = useState<{
    employeeName: string;
    date: string;
    lat: number;
    lng: number;
    distanceMeters: number;
    address: string;
  } | null>(null);
  const [visibleCount, setVisibleCount] = useState(ROW_PAGE_SIZE);

  const isSupervisorScoped = Boolean(supervisorUid) || currentUser?.role === 'supervisor';
  const scopeOwnerUid = supervisorUid ?? currentUser?.uid ?? '';

  const subordinateUids = useMemo(() => {
    if (!isSupervisorScoped) return null;
    return new Set(
      employees.filter((e) => e.supervisorUid === scopeOwnerUid).map((e) => e.uid)
    );
  }, [employees, isSupervisorScoped, scopeOwnerUid]);

  const scopedAttendance = useMemo(() => {
    if (!isSupervisorScoped || !subordinateUids) return attendance;
    return attendance.filter(
      (rec) =>
        rec.uid !== scopeOwnerUid &&
        (rec.supervisorUid === scopeOwnerUid || subordinateUids.has(rec.uid))
    );
  }, [attendance, isSupervisorScoped, scopeOwnerUid, subordinateUids]);

  const leavesToday = useMemo(
    () =>
      leaves.filter((leave) => {
        if (leave.status !== 'Disetujui') return false;
        if (!isIsoDateWithinRange(wibNow.isoDate, leave.startDate, leave.endDate)) return false;
        if (!isSupervisorScoped || !subordinateUids) return true;
        return (
          leave.uid !== scopeOwnerUid &&
          (leave.supervisorUid === scopeOwnerUid || subordinateUids.has(leave.uid))
        );
      }),
    [leaves, wibNow.isoDate, isSupervisorScoped, scopeOwnerUid, subordinateUids]
  );

  const filteredRecords = useMemo(
    () =>
      scopedAttendance.filter((rec) => {
        if (filter === 'ALL') return true;
        if (filter === 'Menunggu') {
          return !rec.adminValidationStatus || rec.adminValidationStatus === 'Menunggu';
        }
        return rec.adminValidationStatus === filter;
      }),
    [scopedAttendance, filter]
  );

  // Kembali ke tahap pertama saat filter atau cakupan berubah.
  useEffect(() => {
    setVisibleCount(ROW_PAGE_SIZE);
  }, [filter, isSupervisorScoped, scopeOwnerUid]);

  /** Urut absensi terbaru lebih dulu supaya antrean validasi langsung terlihat. */
  const sortedRecords = useMemo(
    () =>
      [...filteredRecords].sort((a, b) =>
        a.date === b.date
          ? (b.clockInTime ?? '').localeCompare(a.clockInTime ?? '')
          : b.date.localeCompare(a.date)
      ),
    [filteredRecords]
  );

  const visibleRecords = sortedRecords.slice(0, visibleCount);

  const handleExportExcel = () => {
    const xml = buildAttendanceExcel(scopedAttendance);
    downloadTextFile(`rekap-absensi-sbum-${wibNow.isoDate}.xls`, xml, EXCEL_MIME);
    onShowToast?.(
      `File Excel rekap absensi (${scopedAttendance.length} baris) berhasil diunduh.`
    );
  };

  const handleValidate = async (
    recordId: string,
    employeeName: string,
    status: 'Valid' | 'Ditolak'
  ) => {
    if (busyId) return;
    const record = attendance.find((item) => item.id === recordId);
    if (record && (record.adminValidationStatus ?? 'Menunggu') !== 'Menunggu') {
      onShowToast?.('Validasi absensi ini sudah final dan tidak bisa diubah lagi.');
      return;
    }
    if (status === 'Valid') {
      const lanjut = window.confirm(
        `Validasi absensi ${employeeName} sebagai Valid? Foto selfie masuk/pulang (termasuk thumbnail) akan DIHAPUS PERMANEN dari Cloudflare R2 dan keputusan ini tidak bisa dibatalkan.`
      );
      if (!lanjut) return;
    } else {
      const alasan = window.prompt(
        `Alasan menolak absensi ${employeeName}:`,
        'Foto atau GPS tidak sesuai'
      );
      if (alasan === null) return;
      setBusyId(recordId);
      try {
        await validateAttendance(recordId, status, alasan.trim() || 'Foto atau GPS tidak sesuai');
        onShowToast?.(`Absensi ${employeeName} ditolak.`);
      } catch (err) {
        onShowToast?.(err instanceof Error ? err.message : 'Gagal menyimpan validasi absensi.');
      } finally {
        setBusyId(null);
      }
      return;
    }
    setBusyId(recordId);
    try {
      await validateAttendance(recordId, status, undefined);
      onShowToast?.(
        status === 'Valid'
          ? `Absensi ${employeeName} divalidasi Valid.`
          : `Absensi ${employeeName} ditolak.`
      );
    } catch (err) {
      onShowToast?.(
        err instanceof Error ? err.message : 'Gagal menyimpan validasi absensi.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-[#0B2453]">
              Validasi Kehadiran &amp; Absensi GPS/Foto
            </h2>
            <p className="text-xs text-slate-500">
              {isSupervisorScoped
                ? 'Verifikasi foto selfie dan koordinat GPS absensi masuk dan pulang anggota tim Anda'
                : 'Verifikasi foto selfie dan koordinat GPS absensi masuk dan pulang karyawan'}
            </p>
            <p className="mt-1 text-[11px] font-semibold text-amber-700">
              Foto selfie (asli + thumbnail) dihapus permanen dari Cloudflare R2 setelah absensi divalidasi Valid.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="h-10 px-4 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] text-white text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-xs"
            >
              <Download className="w-4 h-4" />
              <span>Unduh Excel</span>
            </button>
          </div>
        </div>

        {leavesToday.length > 0 && (
          <div className="rounded-2xl border border-amber-300 bg-amber-50/70 p-3.5 space-y-2">
            <div className="text-xs font-extrabold text-amber-900 inline-flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              <span>Karyawan Izin/Cuti Hari Ini ({leavesToday.length}) — absensi diblokir</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {leavesToday.map((leave) => (
                <div
                  key={leave.id}
                  className="rounded-xl bg-white border border-amber-200 px-3 py-2 text-[11px]"
                >
                  <div className="font-bold text-slate-900 truncate">{leave.employeeName}</div>
                  <div className="text-slate-500">
                    {leave.division} &bull; {leave.type}
                  </div>
                  <div className="text-amber-800 font-semibold">
                    {leave.startDate === leave.endDate
                      ? leave.startDate
                      : `${leave.startDate} s/d ${leave.endDate}`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5 overflow-x-auto text-xs font-bold pt-1">
          <button
            type="button"
            onClick={() => setFilter('ALL')}
            className={`h-8 px-3 rounded-lg transition-all cursor-pointer ${
              filter === 'ALL'
                ? 'bg-[#0B2453] text-[#F4CE6A]'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900'
            }`}
          >
            Semua ({scopedAttendance.length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('Menunggu')}
            className={`h-8 px-3 rounded-lg transition-all cursor-pointer ${
              filter === 'Menunggu'
                ? 'bg-amber-700 text-white'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900'
            }`}
          >
            Menunggu Validasi (
            {
              scopedAttendance.filter(
                (a) => !a.adminValidationStatus || a.adminValidationStatus === 'Menunggu'
              ).length
            }
            )
          </button>
          <button
            type="button"
            onClick={() => setFilter('Valid')}
            className={`h-8 px-3 rounded-lg transition-all cursor-pointer ${
              filter === 'Valid'
                ? 'bg-emerald-700 text-white'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900'
            }`}
          >
            Valid ({scopedAttendance.filter((a) => a.adminValidationStatus === 'Valid').length})
          </button>
          <button
            type="button"
            onClick={() => setFilter('Ditolak')}
            className={`h-8 px-3 rounded-lg transition-all cursor-pointer ${
              filter === 'Ditolak'
                ? 'bg-rose-600 text-white'
                : 'bg-slate-100 text-slate-600 hover:text-slate-900'
            }`}
          >
            Ditolak ({scopedAttendance.filter((a) => a.adminValidationStatus === 'Ditolak').length})
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 uppercase text-[10px] tracking-wider">
                <th className="py-2.5 pr-3 font-bold">Tanggal</th>
                <th className="py-2.5 pr-3 font-bold">Karyawan</th>
                <th className="py-2.5 pr-3 font-bold">Jam Kerja</th>
                <th className="py-2.5 pr-3 font-bold">Foto Selfie</th>
                <th className="py-2.5 pr-3 font-bold">Lokasi GPS &amp; Peta</th>
                <th className="py-2.5 pr-3 font-bold">Status Validasi</th>
                <th className="py-2.5 text-right font-bold">Aksi Validasi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedRecords.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    Belum ada data absensi tercatat.
                  </td>
                </tr>
              ) : (
                visibleRecords.map((rec) => {
                  const photos = localPhotos[rec.id];
                  const inPhoto = rec.clockInPhotoUrl || photos?.in;
                  const outPhoto = rec.clockOutPhotoUrl || photos?.out;
                  const valStatus = rec.adminValidationStatus || 'Menunggu';
                  const isBusy = busyId === rec.id;

                  return (
                    <tr key={rec.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {rec.date}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="font-bold text-[#0B2453]">{rec.employeeName}</div>
                        <div className="text-[11px] text-slate-500">
                          {rec.nik} &bull; {rec.division}
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono tabular-nums whitespace-nowrap">
                        <div className="font-bold text-slate-800">
                          {rec.clockInTime || '--:--'} - {rec.clockOutTime || '--:--'}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {rec.workMinutes > 0 ? formatDuration(rec.workMinutes) : rec.status}
                        </div>
                      </td>

                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-1.5">
                          {inPhoto ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoPreview({
                                  url: inPhoto,
                                  title: `Selfie Masuk - ${rec.employeeName} (${rec.clockInTime} WIB)`,
                                })
                              }
                              className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 hover:border-[#C69214] transition-all cursor-pointer shrink-0"
                              title="Klik untuk perbesar"
                            >
                              <R2Image
                                src={inPhoto}
                                variant="thumb"
                                alt="Foto Masuk"
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <span className="w-10 h-10 rounded-lg border border-dashed border-slate-200 flex items-center justify-center text-[9px] text-slate-400">
                              No In
                            </span>
                          )}

                          {outPhoto ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPhotoPreview({
                                  url: outPhoto,
                                  title: `Selfie Pulang - ${rec.employeeName} (${rec.clockOutTime} WIB)`,
                                })
                              }
                              className="w-10 h-10 rounded-lg overflow-hidden border border-slate-200 hover:border-[#C69214] transition-all cursor-pointer shrink-0"
                              title="Klik untuk perbesar"
                            >
                              <R2Image
                                src={outPhoto}
                                variant="thumb"
                                alt="Foto Pulang"
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <span className="w-10 h-10 rounded-lg border border-dashed border-slate-200 flex items-center justify-center text-[9px] text-slate-400">
                              No Out
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 pr-3 max-w-[200px]">
                        <div className="text-slate-700 truncate font-medium">
                          {rec.clockInAddress || 'Area Kantor Pusat'}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono flex flex-wrap items-center gap-2">
                          <span>
                            {rec.clockInLat.toFixed(4)}, {rec.clockInLng.toFixed(4)} (
                            {rec.clockInDistanceMeters}m)
                          </span>
                          {rec.clockInLat !== 0 && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setMapPreview({
                                    employeeName: rec.employeeName,
                                    date: rec.date,
                                    lat: rec.clockInLat,
                                    lng: rec.clockInLng,
                                    distanceMeters: rec.clockInDistanceMeters,
                                    address: rec.clockInAddress || 'Lokasi Absen',
                                  })
                                }
                                className="text-[#0B2453] hover:text-[#C69214] font-bold inline-flex items-center gap-0.5 cursor-pointer"
                              >
                                <MapPin className="w-2.5 h-2.5" />
                                <span>Peta</span>
                              </button>
                              <a
                                href={`https://www.google.com/maps?q=${rec.clockInLat},${rec.clockInLng}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-600 hover:underline inline-flex items-center gap-0.5"
                              >
                                <span>Maps</span>
                                <ExternalLink className="w-2.5 h-2.5" />
                              </a>
                            </>
                          )}
                        </div>
                      </td>

                      <td className="py-3 pr-3 whitespace-nowrap">
                        <span
                          className={`text-[10px] font-extrabold px-2.5 py-1 rounded-full ${
                            valStatus === 'Valid'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : valStatus === 'Ditolak'
                                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                : 'bg-amber-50 text-amber-700 border border-amber-200'
                          }`}
                        >
                          {valStatus === 'Valid'
                            ? `✔ Valid (${rec.validatedBy || 'Admin'})`
                            : valStatus === 'Ditolak'
                              ? '✖ Ditolak'
                              : '⏳ Menunggu'}
                        </span>
                      </td>

<td className="py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy || (valStatus ?? 'Menunggu') !== 'Menunggu'}
                            title={
                              (valStatus ?? 'Menunggu') !== 'Menunggu'
                                ? 'Validasi sudah final'
                                : undefined
                            }
                            onClick={() => void handleValidate(rec.id, rec.employeeName, 'Valid')}
                            className={`h-7 px-2.5 rounded-lg text-white text-[10px] font-bold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer ${
                              valStatus === 'Valid'
                                ? 'bg-emerald-800'
                                : 'bg-emerald-700 hover:bg-emerald-800'
                            }`}
                          >
                            <Check className="w-3 h-3" /> Valid
                          </button>
                          <button
                            type="button"
                            disabled={isBusy || (valStatus ?? 'Menunggu') !== 'Menunggu'}
                            title={
                              (valStatus ?? 'Menunggu') !== 'Menunggu'
                                ? 'Validasi sudah final'
                                : undefined
                            }
                            onClick={() => void handleValidate(rec.id, rec.employeeName, 'Ditolak')}
                            className={`h-7 px-2.5 rounded-lg text-white text-[10px] font-bold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer ${
                              valStatus === 'Ditolak'
                                ? 'bg-rose-800'
                                : 'bg-rose-700 hover:bg-rose-800'
                            }`}
                          >
                            <X className="w-3 h-3" /> Tolak
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {visibleRecords.length < sortedRecords.length && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-slate-500">
              Menampilkan {visibleRecords.length} dari {sortedRecords.length} baris terbaru
              (urut tanggal terbaru). Gunakan tombol di samping untuk memuat berikutnya.
            </p>
            <button
              type="button"
              onClick={() => setVisibleCount((count) => count + ROW_PAGE_SIZE)}
              className="h-9 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-[#0B2453] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
            >
              Tampilkan {ROW_PAGE_SIZE} baris lagi
            </button>
          </div>
        )}
      </section>

      {photoPreview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-md w-full overflow-hidden shadow-2xl border border-slate-200 space-y-3">
            <div className="bg-[#0B2453] p-4 text-white flex items-center justify-between">
              <h3 className="text-sm font-bold truncate pr-2">{photoPreview.title}</h3>
              <button
                type="button"
                onClick={() => setPhotoPreview(null)}
                aria-label="Tutup foto"
                className="p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 text-center">
              <R2Image
                src={photoPreview.url}
                alt="Foto Selfie"
                className="max-h-80 w-auto rounded-2xl mx-auto object-contain border border-slate-200"
              />
            </div>
          </div>
        </div>
      )}

      {mapPreview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl border border-slate-200">
            <div className="bg-[#0B2453] p-4 text-white flex items-center justify-between">
              <div className="min-w-0 pr-2">
                <h3 className="text-sm font-bold truncate">
                  Peta Presensi — {mapPreview.employeeName}
                </h3>
                <p className="text-[11px] text-white/75 truncate">
                  {mapPreview.date} &bull; Jarak {mapPreview.distanceMeters} m dari titik pusat
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMapPreview(null)}
                aria-label="Tutup peta"
                className="p-1 rounded-lg text-white/70 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5">
              <AttendanceLocationMap
                centerLat={attendanceLocation.lat}
                centerLng={attendanceLocation.lng}
                radiusMeters={attendanceLocation.radiusMeters}
                centerLabel={attendanceLocation.name}
                employeeLat={mapPreview.lat}
                employeeLng={mapPreview.lng}
                employeeLabel={`${mapPreview.employeeName} (${mapPreview.distanceMeters}m)`}
                withinRadius={mapPreview.distanceMeters <= attendanceLocation.radiusMeters}
                heightClass="h-72"
              />
              <p className="text-xs text-slate-600">{mapPreview.address}</p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
