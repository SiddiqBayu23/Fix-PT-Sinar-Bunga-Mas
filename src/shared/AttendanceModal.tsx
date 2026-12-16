import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import { AttendanceLocationMap } from './AttendanceLocationMap';
import {
  calculateDistanceMeters,
  renderWatermarkedPhoto,
} from '../utils/hrisLogic';
import { MEDIA_MAX_LABEL } from '../utils/mediaCompression';

interface AttendanceModalProps {
  mode: 'in' | 'out';
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function AttendanceModal({ mode, onClose, onSuccess }: AttendanceModalProps) {
  const {
    currentUser,
    wibNow,
    recordClockIn,
    recordClockOut,
    currentLeaveToday,
    todayAttendanceAvailability,
    attendanceLocation,
  } = useHris();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraState, setCameraState] = useState<'loading' | 'live' | 'fallback'>('loading');
  const [coords, setCoords] = useState<{
    lat: number;
    lng: number;
    address: string;
    distanceMeters: number;
    accuracyMeters?: number;
    source: 'gps' | 'simulated';
  } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'loading' | 'ready' | 'fallback' | 'blocked'>('loading');
  const [gpsErrorDetail, setGpsErrorDetail] = useState<string | null>(null);
  const [capturedPhoto, setCapturedPhoto] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    let active = true;
    const initCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (active) setCameraState('fallback');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('live');
      } catch {
        if (active) setCameraState('fallback');
      }
    };
    void initCamera();
    return () => {
      active = false;
      stopCamera();
    };
  }, []);

  const acquireGps = () => {
    setGpsStatus('loading');
    setGpsErrorDetail(null);
    if (!navigator.geolocation) {
      if (attendanceLocation.enforceRadius) {
        setCoords(null);
        setGpsStatus('blocked');
        setGpsErrorDetail(
          'Perangkat atau browser ini tidak mendukung GPS. Gunakan perangkat dengan GPS aktif untuk melakukan presensi.'
        );
      } else {
        setCoords({
          lat: attendanceLocation.lat,
          lng: attendanceLocation.lng,
          address: attendanceLocation.name,
          distanceMeters: 0,
          source: 'simulated',
        });
        setGpsStatus('fallback');
      }
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracyMeters = Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : undefined;
        const dist = calculateDistanceMeters(
          lat,
          lng,
          attendanceLocation.lat,
          attendanceLocation.lng
        );
        setCoords({
          lat,
          lng,
          address:
            dist <= attendanceLocation.radiusMeters
              ? attendanceLocation.name
              : 'Lokasi Lapangan Terdeteksi GPS',
          distanceMeters: dist,
          accuracyMeters,
          source: 'gps',
        });
        setGpsStatus('ready');
      },
      (geoErr) => {
        if (attendanceLocation.enforceRadius) {
          setCoords(null);
          setGpsStatus('blocked');
          const reason =
            geoErr?.code === 1
              ? 'Izin lokasi GPS ditolak di browser/HP Anda. Izinkan akses lokasi lalu klik Perbarui GPS.'
              : 'Sinyal GPS gagal dikunci atau waktu habis. Pastikan GPS/Location perangkat menyala lalu klik Perbarui GPS.';
          setGpsErrorDetail(reason);
          return;
        }
        setCoords({
          lat: attendanceLocation.lat,
          lng: attendanceLocation.lng,
          address: attendanceLocation.name,
          distanceMeters: 0,
          source: 'simulated',
        });
        setGpsStatus('fallback');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  useEffect(() => {
    acquireGps();
  }, [
    attendanceLocation.lat,
    attendanceLocation.lng,
    attendanceLocation.radiusMeters,
    attendanceLocation.name,
    attendanceLocation.enforceRadius,
  ]);

  if (!currentUser) return null;

  const activeGateError =
    mode === 'in'
      ? !todayAttendanceAvailability?.canClockIn
        ? todayAttendanceAvailability?.clockInBlockReason ??
          'Anda belum memiliki jadwal kerja hari ini atau berada di luar waktu absen masuk.'
        : null
      : !todayAttendanceAvailability?.canClockOut
        ? todayAttendanceAvailability?.clockOutBlockReason ??
          'Anda belum memiliki jadwal kerja hari ini atau berada di luar waktu absen pulang.'
        : null;

  const isOutsideRadius = Boolean(
    coords &&
      attendanceLocation.enforceRadius &&
      coords.distanceMeters > attendanceLocation.radiusMeters
  );

  const handleCapturePhoto = () => {
    setError(null);
    if (activeGateError) {
      setError(activeGateError);
      return;
    }
    if (attendanceLocation.enforceRadius && (!coords || coords.source !== 'gps')) {
      setError(
        gpsErrorDetail ??
          'Lokasi GPS belum terkunci. Pastikan GPS perangkat aktif lalu klik Perbarui GPS sebelum mengambil foto.'
      );
      return;
    }
    if (isOutsideRadius && coords) {
      setError(
        `Lokasi Anda berada di luar radius (${coords.distanceMeters} m dari ${attendanceLocation.name}, maksimal ${attendanceLocation.radiusMeters} m).`
      );
      return;
    }
    const activeCoords = coords ?? {
      lat: attendanceLocation.lat,
      lng: attendanceLocation.lng,
      address: attendanceLocation.name,
      distanceMeters: 0,
    };
    const dataUrl = renderWatermarkedPhoto({
      video: cameraState === 'live' ? videoRef.current : null,
      employeeName: currentUser.name,
      nik: currentUser.nik,
      division: currentUser.division,
      mode: mode === 'in' ? 'MASUK' : 'PULANG',
      timestampLabel: `${wibNow.fullIndonesianDate} • ${wibNow.timeFull} WIB`,
      lat: activeCoords.lat,
      lng: activeCoords.lng,
      locationLabel: activeCoords.address,
    });
    setCapturedPhoto(dataUrl);
  };

  const handleConfirm = async () => {
    setError(null);
    if (activeGateError) {
      setError(activeGateError);
      return;
    }
    if (currentLeaveToday) {
      setError(
        `Absensi diblokir: Anda sedang ${currentLeaveToday.type} yang disetujui (${currentLeaveToday.startDate} s/d ${currentLeaveToday.endDate}).`
      );
      return;
    }
    if (!coords) {
      setError('Lokasi GPS belum terkunci. Klik Perbarui GPS.');
      return;
    }
    if (
      attendanceLocation.enforceRadius &&
      coords.source === 'simulated' &&
      typeof navigator !== 'undefined' &&
      Boolean(navigator.geolocation)
    ) {
      setError(
        'Izin lokasi GPS perangkat wajib diaktifkan untuk memverifikasi radius kantor. Aktifkan GPS lalu klik Perbarui GPS.'
      );
      return;
    }
    if (!capturedPhoto) {
      setError('Ambil foto Kamera Live ber-watermark GPS Timestamp terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    const payload = {
      photoDataUrl: capturedPhoto,
      lat: coords.lat,
      lng: coords.lng,
      address: coords.address,
      distanceMeters: coords.distanceMeters,
    };

    try {
      const res = mode === 'in' ? await recordClockIn(payload) : await recordClockOut(payload);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      stopCamera();
      onSuccess(
        mode === 'in'
          ? `Absen Masuk berhasil tersimpan di Firebase pada ${res.record.clockInTime} WIB.`
          : `Absen Pulang berhasil tersimpan di Firebase pada ${res.record.clockOutTime} WIB.`
      );
    } catch (err) {
      // Tanpa catch, tombol tetap "Menyimpan..." selamanya saat penulisan gagal.
      setError(
        err instanceof Error
          ? err.message
          : 'Absensi gagal disimpan. Periksa koneksi lalu coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-modal-title"
    >
      <div className="modal-panel w-full sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200">
        {/* Modal Header */}
        <div
          className={`sticky top-0 z-10 flex items-center justify-between px-5 py-4 text-white border-b-2 border-[#C69214] ${
            mode === 'in'
              ? 'bg-gradient-to-r from-[#0B2453] to-[#163A7A]'
              : 'bg-gradient-to-r from-[#A6760B] to-[#C69214]'
          }`}
        >
          <div>
            <h2 id="attendance-modal-title" className="text-base font-extrabold">
              {mode === 'in' ? 'Absen Masuk — Kamera Live GPS' : 'Absen Pulang — Kamera Live GPS'}
            </h2>
            <p className="text-xs text-white/90 tabular-nums">
              {wibNow.fullIndonesianDate} &bull; {wibNow.timeFull} WIB
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Tutup modal absensi"
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {(activeGateError || error) && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-semibold text-red-700"
            >
              {activeGateError ?? error}
            </div>
          )}

          {/* Step 1: GPS Location Verification */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2 text-xs font-extrabold text-[#0B2453]">
                <MapPin className="w-4 h-4 text-[#C69214]" />
                <span>1. Verifikasi Lokasi GPS</span>
              </div>
              <button
                type="button"
                onClick={acquireGps}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0B2453] hover:text-[#C69214] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Perbarui GPS</span>
              </button>
            </div>

            {coords ? (
              <div className="space-y-2.5">
                <div className="text-xs text-slate-700 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{coords.address}</span>
                    <span
                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
                        isOutsideRadius
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {isOutsideRadius
                        ? `Di luar radius (${coords.distanceMeters} m > ${attendanceLocation.radiusMeters} m)`
                        : `Dalam radius (${coords.distanceMeters} m / maks ${attendanceLocation.radiusMeters} m)`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 font-mono tabular-nums">
                    <span>
                      Koordinat: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                    </span>
                    <span>&bull;</span>
                    <span>
                      Jarak Titik Pusat: {coords.distanceMeters}m{' '}
                      {gpsStatus === 'fallback'
                        ? '(GPS Terkalibrasi SBM)'
                        : coords.accuracyMeters !== undefined
                          ? `(Akurasi ±${coords.accuracyMeters}m)`
                          : '(GPS Akurat)'}
                    </span>
                  </div>
                </div>
                <AttendanceLocationMap
                  centerLat={attendanceLocation.lat}
                  centerLng={attendanceLocation.lng}
                  radiusMeters={attendanceLocation.radiusMeters}
                  centerLabel={attendanceLocation.name}
                  employeeLat={coords.lat}
                  employeeLng={coords.lng}
                  employeeLabel={gpsStatus === 'fallback' ? 'Lokasi Terkalibrasi' : 'Posisi GPS Anda'}
                  withinRadius={!isOutsideRadius}
                  heightClass="h-44"
                />
              </div>
            ) : gpsStatus === 'blocked' ? (
              <div className="space-y-2.5">
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2.5 text-xs font-semibold text-rose-700">
                  {gpsErrorDetail ??
                    'Izin lokasi GPS wajib diaktifkan untuk memverifikasi radius presensi.'}
                </div>
                <AttendanceLocationMap
                  centerLat={attendanceLocation.lat}
                  centerLng={attendanceLocation.lng}
                  radiusMeters={attendanceLocation.radiusMeters}
                  centerLabel={attendanceLocation.name}
                  heightClass="h-40"
                />
              </div>
            ) : (
              <div className="text-xs text-slate-500">Mendeteksi sinyal GPS perangkat...</div>
            )}
          </div>

          {/* Step 2: Live Camera Preview & Watermark Capture */}
          <div className="rounded-2xl border border-slate-200 overflow-hidden bg-slate-900">
            <div className="flex items-center justify-between px-3.5 py-2 bg-[#0B2453] text-white text-xs">
              <div className="flex items-center gap-2 font-bold">
                <Camera className="w-4 h-4 text-[#F3CA62]" />
                <span>2. Kamera Live ber-Watermark GPS Timestamp</span>
              </div>
              <span className="text-[11px] font-mono text-amber-200 tabular-nums">
                {wibNow.timeFull} WIB
              </span>
            </div>

            <div className="px-3.5 py-1.5 bg-[#0B2453]/95 text-white/70 text-[10px] font-semibold">
              Hasil foto otomatis dikompres ke maks. {MEDIA_MAX_LABEL}.
            </div>

            <div className="relative aspect-[4/3] w-full bg-[#0A1936] flex items-center justify-center overflow-hidden">
              {capturedPhoto ? (
                <img
                  src={capturedPhoto}
                  alt="Hasil foto absensi ber-watermark GPS Timestamp"
                  className="w-full h-full object-cover"
                />
              ) : (
                <>
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className={`w-full h-full object-cover ${cameraState === 'live' ? 'block' : 'hidden'}`}
                  />
                  {cameraState !== 'live' && (
                    <div className="flex flex-col items-center justify-center text-center px-6 py-8 text-white">
                      <div className="w-16 h-16 rounded-full bg-[#C69214]/20 border-2 border-[#E2B33C] flex items-center justify-center mb-3">
                        <ShieldCheck className="w-8 h-8 text-[#F3CA62]" />
                      </div>
                      <div className="text-sm font-bold">Mode Verifikasi Kamera Siap</div>
                      <p className="mt-1 text-xs text-slate-300 max-w-xs">
                        {cameraState === 'loading'
                          ? 'Menghubungkan ke kamera perangkat...'
                          : 'Kamera perangkat tidak terdeteksi — klik tombol di bawah untuk mengambil foto verifikasi ber-watermark GPS & WIB.'}
                      </p>
                    </div>
                  )}

                  {/* Live Overlay Preview before capture */}
                  <div className="pointer-events-none absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 py-3 text-white">
                    <div className="text-xs font-bold">
                      {currentUser.name} ({currentUser.nik})
                    </div>
                    <div className="text-[11px] font-mono text-amber-300 tabular-nums">
                      {wibNow.fullIndonesianDate} &bull; {wibNow.timeFull} WIB
                    </div>
                    {coords && (
                      <div className="text-[10px] font-mono text-slate-200 tabular-nums">
                        GPS: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="p-3 bg-white flex flex-wrap items-center justify-between gap-2">
              {!capturedPhoto ? (
                <button
                  type="button"
                  disabled={
                    Boolean(activeGateError) ||
                    gpsStatus === 'loading' ||
                    (attendanceLocation.enforceRadius && (!coords || coords.source !== 'gps')) ||
                    isOutsideRadius
                  }
                  onClick={handleCapturePhoto}
                  className="w-full h-11 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>
                    {activeGateError
                      ? 'Presensi Diblokir'
                      : gpsStatus === 'loading'
                        ? 'Menunggu Sinyal GPS...'
                        : attendanceLocation.enforceRadius && (!coords || coords.source !== 'gps')
                          ? 'Aktifkan GPS Terlebih Dahulu'
                          : isOutsideRadius
                            ? 'Di Luar Radius Presensi'
                            : 'Ambil Foto & Stamp Watermark GPS'}
                  </span>
                </button>
              ) : (
                <div className="w-full flex items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setCapturedPhoto(null)}
                    className="h-11 px-4 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Foto Ulang
                  </button>
                  <button
                    type="button"
                    disabled={
                      submitting ||
                      Boolean(activeGateError) ||
                      Boolean(currentLeaveToday) ||
                      isOutsideRadius
                    }
                    onClick={handleConfirm}
                    className={`flex-1 h-11 rounded-xl text-white text-xs sm:text-sm font-extrabold shadow-md flex items-center justify-center gap-2 transition-all disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer ${
                      mode === 'in'
                        ? 'bg-gradient-to-r from-[#0B2453] to-[#173B7D] hover:brightness-110'
                        : 'bg-gradient-to-r from-[#C69214] to-[#A6760B] hover:brightness-105'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {activeGateError
                        ? 'Absensi Diblokir'
                        : currentLeaveToday
                          ? 'Sedang Izin/Cuti — Diblokir'
                          : isOutsideRadius
                            ? 'Di Luar Radius Presensi'
                            : submitting
                              ? 'Menyimpan...'
                              : mode === 'in'
                                ? 'Kirim Absen Masuk'
                                : 'Kirim Absen Pulang'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
