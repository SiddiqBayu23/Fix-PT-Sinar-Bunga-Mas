import React, { useEffect, useState } from 'react';
import {
  Crosshair,
  ExternalLink,
  Link2,
  MapPin,
  RotateCcw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import { useHris } from '../../context/HrisContext';
import { AttendanceLocationMap } from '../../shared/AttendanceLocationMap';
import {
  DEFAULT_ATTENDANCE_LOCATION,
  MAX_ATTENDANCE_RADIUS_METERS,
  MIN_ATTENDANCE_RADIUS_METERS,
  parseGoogleMapsCoordinateInput,
} from '../../utils/hrisLogic';

interface AttendanceLocationSettingsPanelProps {
  onShowToast: (message: string) => void;
}

const RADIUS_PRESETS = [25, 50, 100, 150, 200, 250, 300, 500, 1000];
export function AttendanceLocationSettingsPanel({
  onShowToast,
}: AttendanceLocationSettingsPanelProps) {
  const { attendanceLocation, saveAttendanceLocation, resetAttendanceLocation } = useHris();

  const [name, setName] = useState(attendanceLocation.name);
  const [latStr, setLatStr] = useState(String(attendanceLocation.lat));
  const [lngStr, setLngStr] = useState(String(attendanceLocation.lng));
  const [radiusStr, setRadiusStr] = useState(String(attendanceLocation.radiusMeters));
  const [enforceRadius, setEnforceRadius] = useState(attendanceLocation.enforceRadius);
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [gmapsInput, setGmapsInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setName(attendanceLocation.name);
    setLatStr(String(attendanceLocation.lat));
    setLngStr(String(attendanceLocation.lng));
    setRadiusStr(String(attendanceLocation.radiusMeters));
    setEnforceRadius(attendanceLocation.enforceRadius);
  }, [attendanceLocation]);

  const parsedLat = Number(latStr);
  const parsedLng = Number(lngStr);
  const parsedRadius = Number(radiusStr);

  const safeLat =
    Number.isFinite(parsedLat) && parsedLat >= -90 && parsedLat <= 90
      ? parsedLat
      : attendanceLocation.lat;
  const safeLng =
    Number.isFinite(parsedLng) && parsedLng >= -180 && parsedLng <= 180
      ? parsedLng
      : attendanceLocation.lng;
  const safeRadius =
    Number.isFinite(parsedRadius) &&
    parsedRadius >= MIN_ATTENDANCE_RADIUS_METERS &&
    parsedRadius <= MAX_ATTENDANCE_RADIUS_METERS
      ? Math.round(parsedRadius)
      : Math.min(MAX_ATTENDANCE_RADIUS_METERS, attendanceLocation.radiusMeters);

  const handleUseMyGps = () => {
    if (!navigator.geolocation) {
      onShowToast('Perangkat/browser ini tidak mendukung GPS.');
      return;
    }
    setLocating(true);
    setErrorMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatStr(String(Number(pos.coords.latitude.toFixed(6))));
        setLngStr(String(Number(pos.coords.longitude.toFixed(6))));
        setLocating(false);
        onShowToast('Titik koordinat disetel ke lokasi GPS Anda saat ini.');
      },
      () => {
        setLocating(false);
        onShowToast('Gagal membaca GPS perangkat. Pastikan izin lokasi diaktifkan.');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleApplyGoogleMapsInput = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = gmapsInput.trim();
    if (!raw) return;
    setErrorMsg(null);

    const parsed = parseGoogleMapsCoordinateInput(raw);
    if (!parsed) {
      setErrorMsg(
        'Link atau koordinat Google Maps tidak dikenali. Salin URL panjang dari bilah alamat Google Maps (yang memuat @lat,lng atau !3d...!4d...) atau ketik langsung format "-6.208763, 106.845599".'
      );
      return;
    }

    setLatStr(String(parsed.lat));
    setLngStr(String(parsed.lng));
    if (
      parsed.extractedName &&
      (!name.trim() || name === DEFAULT_ATTENDANCE_LOCATION.name)
    ) {
      setName(parsed.extractedName);
    }
    setGmapsInput('');
    onShowToast(
      `Titik Google Maps diterapkan (${parsed.lat}, ${parsed.lng}). Klik Simpan Pengaturan Lokasi untuk menyimpan.`
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const lat = Number(latStr);
    const lng = Number(lngStr);
    const radiusMeters = Math.round(Number(radiusStr));

    if (name.trim().length < 2) {
      setErrorMsg('Nama titik lokasi minimal 2 karakter.');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      setErrorMsg('Latitude harus angka valid antara -90 sampai 90.');
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      setErrorMsg('Longitude harus angka valid antara -180 sampai 180.');
      return;
    }
    if (
      !Number.isFinite(radiusMeters) ||
      radiusMeters < MIN_ATTENDANCE_RADIUS_METERS ||
      radiusMeters > MAX_ATTENDANCE_RADIUS_METERS
    ) {
      setErrorMsg(
        `Radius harus antara ${MIN_ATTENDANCE_RADIUS_METERS} sampai ${MAX_ATTENDANCE_RADIUS_METERS} meter.`
      );
      return;
    }

    setSaving(true);
    try {
      const res = await saveAttendanceLocation({
        name: name.trim(),
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        radiusMeters,
        enforceRadius,
      });
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Gagal menyimpan pengaturan lokasi.');
        return;
      }
      onShowToast(
        res.localOnly
          ? 'Pengaturan lokasi & radius tersimpan lokal (periksa deploy rules Firestore bila belum tersinkron).'
          : `Titik presensi "${name.trim()}" (radius ${radiusMeters} m) berhasil disimpan.`
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (
      !window.confirm(
        `Kembalikan titik lokasi & radius ke bawaan (${DEFAULT_ATTENDANCE_LOCATION.name}, ${DEFAULT_ATTENDANCE_LOCATION.radiusMeters} m)?`
      )
    ) {
      return;
    }
    const res = await resetAttendanceLocation();
    if (!res.ok) {
      onShowToast(res.error ?? 'Gagal mereset lokasi.');
      return;
    }
    onShowToast('Lokasi & radius presensi dikembalikan ke pengaturan bawaan.');
  };

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453] flex items-center gap-2">
              <MapPin className="w-5 h-5 text-[#C69214]" />
              <span>Pengaturan Peta &amp; Radius Presensi</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tentukan titik pusat lokasi kantor/area kerja pada peta dan batas radius (meter) yang
              diizinkan untuk Absen Masuk dan Absen Pulang karyawan.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={locating}
              onClick={handleUseMyGps}
              className="h-9 px-3 rounded-xl border border-slate-200 bg-[#F8FAFD] hover:bg-slate-100 text-[#0B2453] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#C69214]" />
              <span>{locating ? 'Mencari GPS...' : 'Pakai GPS Saya'}</span>
            </button>
            <a
              href={`https://www.google.com/maps?q=${safeLat},${safeLng}`}
              target="_blank"
              rel="noreferrer"
              className="h-9 px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
            >
              <span>Google Maps</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Tempel Link atau Koordinat Google Maps */}
        <form onSubmit={handleApplyGoogleMapsInput} className="space-y-1.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={gmapsInput}
                onChange={(e) => setGmapsInput(e.target.value)}
                placeholder="Tempel link URL Google Maps atau koordinat (mis. -6.208763, 106.845599)..."
                aria-label="Tempel link atau koordinat Google Maps"
                className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={gmapsInput.trim().length < 3}
              className="h-10 px-4 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Terapkan dari Google Maps
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Tips: Klik kanan titik kantor di <strong>Google Maps</strong> untuk menyalin koordinat
            angka, tempel URL Google Maps di atas, atau klik langsung pada peta Google Maps di bawah.
          </p>
        </form>

        {/* Interactive Map */}
        <AttendanceLocationMap
          centerLat={safeLat}
          centerLng={safeLng}
          radiusMeters={safeRadius}
          centerLabel={name.trim() || 'Titik Lokasi Presensi'}
          interactive
          heightClass="h-72 sm:h-96"
          onChangeCenter={(nextLat, nextLng) => {
            setLatStr(String(nextLat));
            setLngStr(String(nextLng));
          }}
        />

        {/* Form Pengaturan Koordinat & Radius */}
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4 pt-2">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-bold text-rose-700"
            >
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="loc-name" className="block text-xs font-bold text-[#0B2453] mb-1">
                Nama Titik Lokasi Presensi
              </label>
              <input
                id="loc-name"
                type="text"
                required
                maxLength={160}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="mis. Kantor Pusat PT Sinar Bunga Mas"
                className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm focus:border-[#0B2453] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="loc-lat" className="block text-xs font-bold text-[#0B2453] mb-1">
                Latitude
              </label>
              <input
                id="loc-lat"
                type="number"
                step="any"
                required
                value={latStr}
                onChange={(e) => setLatStr(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono focus:border-[#0B2453] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="loc-lng" className="block text-xs font-bold text-[#0B2453] mb-1">
                Longitude
              </label>
              <input
                id="loc-lng"
                type="number"
                step="any"
                required
                value={lngStr}
                onChange={(e) => setLngStr(e.target.value)}
                className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono focus:border-[#0B2453] focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-[#F8FAFD] p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label htmlFor="loc-radius" className="block text-xs font-extrabold text-[#0B2453]">
                  Radius Toleransi Presensi (Meter)
                </label>
                <p className="text-[11px] text-slate-500">
                  Jarak maksimal karyawan dari titik pusat saat melakukan absen masuk &amp; pulang ({MIN_ATTENDANCE_RADIUS_METERS} – {MAX_ATTENDANCE_RADIUS_METERS} m).
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  id="loc-radius"
                  type="number"
                  min={MIN_ATTENDANCE_RADIUS_METERS}
                  max={MAX_ATTENDANCE_RADIUS_METERS}
                  step={5}
                  required
                  value={radiusStr}
                  onChange={(e) => setRadiusStr(e.target.value)}
                  className="w-28 h-10 rounded-xl border border-slate-300 bg-white px-3 text-sm font-mono font-bold text-[#0B2453] text-right focus:border-[#0B2453] focus:outline-none"
                />
                <span className="text-xs font-bold text-slate-600">meter</span>
              </div>
            </div>

            <input
              type="range"
              aria-label="Geser radius meter"
              min={MIN_ATTENDANCE_RADIUS_METERS}
              max={MAX_ATTENDANCE_RADIUS_METERS}
              step={5}
              value={Math.min(MAX_ATTENDANCE_RADIUS_METERS, Math.max(MIN_ATTENDANCE_RADIUS_METERS, safeRadius))}
              onChange={(e) => setRadiusStr(e.target.value)}
              className="w-full accent-[#0B2453] cursor-pointer"
            />

            <div className="flex flex-wrap items-center gap-1.5">
              {RADIUS_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRadiusStr(String(preset))}
                  className={`h-8 px-3 rounded-lg text-[11px] font-extrabold border transition-colors cursor-pointer ${
                    safeRadius === preset
                      ? 'bg-[#0B2453] text-white border-[#0B2453]'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-[#C69214]'
                  }`}
                >
                  {preset >= 1000 ? `${preset / 1000} km` : `${preset} m`}
                </button>
              ))}
            </div>

            <label className="flex items-start gap-2.5 pt-2 border-t border-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={enforceRadius}
                onChange={(e) => setEnforceRadius(e.target.checked)}
                className="mt-0.5 rounded text-[#0B2453] focus:ring-[#0B2453] w-4 h-4 cursor-pointer"
              />
              <span className="text-xs text-slate-700">
                <strong className="text-[#0B2453] inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  Wajib berada di dalam radius untuk presensi
                </strong>
                <span className="block text-[11px] text-slate-500 mt-0.5">
                  Jika aktif, absen masuk dan absen pulang ditolak otomatis apabila jarak GPS
                  karyawan melebihi {safeRadius} meter dari titik pusat.
                </span>
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[11px] text-slate-500">
              {attendanceLocation.updatedAt
                ? `Terakhir diubah: ${attendanceLocation.updatedAt}${
                    attendanceLocation.updatedBy ? ` oleh ${attendanceLocation.updatedBy}` : ''
                  }`
                : 'Menggunakan pengaturan awal lokasi kantor pusat.'}
            </div>
            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={() => void handleReset()}
                className="h-10 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Bawaan</span>
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-10 px-5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan Lokasi'}</span>
              </button>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
