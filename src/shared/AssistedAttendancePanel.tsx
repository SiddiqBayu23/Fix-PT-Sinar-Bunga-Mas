import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock3,
  ImagePlus,
  LogIn,
  LogOut,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { useHris } from '../context/HrisContext';
import type { Employee } from '../types/hris';
import {
  findApprovedLeaveOnDate,
  renderWatermarkedPhoto,
  shiftTemplateName,
} from '../utils/hrisLogic';
import { MEDIA_MAX_BYTES, MEDIA_MAX_LABEL, estimateDataUrlBytes } from '../utils/mediaCompression';
import { EmployeeAvatar } from './EmployeeAvatar';
import { R2Image } from './R2Image';

interface AssistedAttendancePanelProps {
  onShowToast?: (message: string) => void;
  /** Opsional: bila dibuka dari panel supervisor tertentu, batasi daftar ke bawahan supervisor tersebut. */
  supervisorUid?: string;
}

/**
 * Mengompres file foto kiriman staf menjadi JPEG <= 720px dengan strip watermark
 * info presensi agar ringan disimpan ke Cloudflare R2 / database.
 */
function compressAndStampUploadedPhoto(
  file: File,
  caption: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca berkas foto.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Berkas bukan gambar yang valid.'));
      img.onload = () => {
        const maxSide = 720;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const width = Math.max(240, Math.round(img.width * scale));
        const height = Math.max(240, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        const barH = 38;
        ctx.fillStyle = 'rgba(11, 36, 83, 0.84)';
        ctx.fillRect(0, height - barH, width, barH);
        ctx.fillStyle = '#F3CA62';
        ctx.font = 'bold 12px sans-serif';
        ctx.fillText(caption.slice(0, 72), 10, height - 15);

        for (let quality = 0.72; quality >= 0.3; quality -= 0.06) {
          const encoded = canvas.toDataURL('image/jpeg', quality);
          if (estimateDataUrlBytes(encoded) <= MEDIA_MAX_BYTES) {
            resolve(encoded);
            return;
          }
        }
        resolve(canvas.toDataURL('image/jpeg', 0.3));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Halaman tambahan untuk Admin HRD & Supervisor membantu mencatat presensi
 * (Absen Masuk / Absen Pulang) bagi staf yang terkendala perangkat/aplikasi,
 * dengan syarat wajib melampirkan foto bukti kehadiran staf.
 */
export function AssistedAttendancePanel({
  onShowToast,
  supervisorUid,
}: AssistedAttendancePanelProps) {
  const {
    currentUser,
    employees,
    attendance,
    schedules,
    leaves,
    localPhotos,
    wibNow,
    attendanceLocation,
    shiftTemplateFor,
    recordAssistedAttendance,
  } = useHris();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const cameraRequestRef = useRef(0);
  const mountedRef = useRef(true);

  const [search, setSearch] = useState('');
  const [selectedUid, setSelectedUid] = useState('');
  const [date, setDate] = useState(wibNow.isoDate);
  const [mode, setMode] = useState<'in' | 'out'>('in');
  const [timeInput, setTimeInput] = useState(wibNow.timeShort);
  const [reason, setReason] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{ url: string; title: string } | null>(null);

  const stopCamera = () => {
    cameraRequestRef.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cameraRequestRef.current += 1;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const isSupervisorScoped = currentUser?.role === 'supervisor' || Boolean(supervisorUid);
  const scopeOwnerUid = supervisorUid ?? currentUser?.uid ?? '';

  const eligibleEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return employees
      .filter((emp) => {
        if (!emp.active) return false;
        if (isSupervisorScoped) {
          if (emp.uid === scopeOwnerUid || emp.supervisorUid !== scopeOwnerUid) return false;
        }
        if (!q) return true;
        return (
          emp.name.toLowerCase().includes(q) ||
          emp.nik.toLowerCase().includes(q) ||
          emp.division.toLowerCase().includes(q) ||
          emp.position.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, isSupervisorScoped, scopeOwnerUid, search]);

  useEffect(() => {
    if (eligibleEmployees.length === 0) {
      if (selectedUid) setSelectedUid('');
      return;
    }
    if (!eligibleEmployees.some((e) => e.uid === selectedUid)) {
      setSelectedUid(eligibleEmployees[0].uid);
    }
  }, [eligibleEmployees, selectedUid]);

  const selectedEmployee: Employee | null =
    eligibleEmployees.find((e) => e.uid === selectedUid) ?? null;

  const selectedSchedule = useMemo(() => {
    if (!selectedEmployee) return null;
    return schedules.find((s) => s.uid === selectedEmployee.uid && s.date === date) ?? null;
  }, [schedules, selectedEmployee, date]);

  const selectedAttendance = useMemo(() => {
    if (!selectedEmployee) return null;
    return attendance.find((a) => a.uid === selectedEmployee.uid && a.date === date) ?? null;
  }, [attendance, selectedEmployee, date]);

  const selectedLeave = useMemo(() => {
    if (!selectedEmployee) return null;
    return findApprovedLeaveOnDate(leaves, selectedEmployee.uid, date);
  }, [leaves, selectedEmployee, date]);

  // Otomatis arahkan mode ke Pulang jika staf sudah Absen Masuk tapi belum Pulang
  useEffect(() => {
    if (selectedAttendance?.clockInTime && !selectedAttendance?.clockOutTime) {
      setMode('out');
    } else if (!selectedAttendance?.clockInTime) {
      setMode('in');
    }
  }, [selectedAttendance?.clockInTime, selectedAttendance?.clockOutTime, selectedUid, date]);

  const openLiveCamera = async () => {
    setCameraError(null);
    setFormError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Perangkat/browser ini tidak mendukung kamera langsung. Gunakan unggah foto.');
      return;
    }
    const requestId = cameraRequestRef.current + 1;
    cameraRequestRef.current = requestId;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (!mountedRef.current || requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      streamRef.current = stream;
      setCameraOpen(true);
      window.setTimeout(() => {
        if (!mountedRef.current || requestId !== cameraRequestRef.current) return;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 60);
    } catch {
      if (requestId === cameraRequestRef.current) {
        setCameraError('Izin kamera ditolak atau kamera tidak tersedia. Gunakan unggah foto.');
      }
    }
  };

  const handleCaptureFromCamera = () => {
    if (!selectedEmployee) return;
    const dataUrl = renderWatermarkedPhoto({
      video: videoRef.current,
      employeeName: selectedEmployee.name,
      nik: selectedEmployee.nik,
      division: selectedEmployee.division,
      mode: mode === 'in' ? 'MASUK' : 'PULANG',
      timestampLabel: `${date} • ${timeInput || wibNow.timeShort} WIB (Dibantu ${currentUser?.name ?? ''})`,
      lat: attendanceLocation.lat,
      lng: attendanceLocation.lng,
      locationLabel: attendanceLocation.name,
    });
    setPhotoDataUrl(dataUrl);
    stopCamera();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);
    if (!file.type.startsWith('image/')) {
      setFormError('Berkas yang dipilih harus berupa gambar (JPG/PNG).');
      return;
    }
    try {
      const caption = `${selectedEmployee?.name ?? 'Staf'} • ${date} ${timeInput || wibNow.timeShort} WIB`;
      const compressed = await compressAndStampUploadedPhoto(file, caption);
      setPhotoDataUrl(compressed);
      stopCamera();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Gagal memproses foto.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!selectedEmployee) {
      setFormError('Pilih karyawan terlebih dahulu.');
      return;
    }
    if (!photoDataUrl) {
      setFormError('Foto bukti presensi wajib diunggah atau diambil terlebih dahulu.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await recordAssistedAttendance({
        targetUid: selectedEmployee.uid,
        mode,
        date,
        time: timeInput,
        photoDataUrl,
        reason,
      });
      if (!res.ok) {
        setFormError(res.error);
        return;
      }
      setPhotoDataUrl(null);
      setReason('');
      onShowToast?.(
        `Presensi ${mode === 'in' ? 'Masuk' : 'Pulang'} ${selectedEmployee.name} (${date}) berhasil dicatat.`
      );
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Presensi gagal disimpan. Periksa koneksi lalu coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const dateAttendanceRecords = useMemo(() => {
    const eligibleUids = new Set(eligibleEmployees.map((e) => e.uid));
    return attendance
      .filter((a) => a.date === date && (isSupervisorScoped ? eligibleUids.has(a.uid) : true))
      .sort((a, b) => (b.clockInTime || '').localeCompare(a.clockInTime || ''));
  }, [attendance, date, eligibleEmployees, isSupervisorScoped]);

  const canSubmitMode =
    Boolean(selectedEmployee) &&
    Boolean(selectedSchedule) &&
    !selectedLeave &&
    Boolean(photoDataUrl) &&
    (mode === 'in' ? !selectedAttendance?.clockInTime : Boolean(selectedAttendance?.clockInTime) && !selectedAttendance?.clockOutTime);

  return (
    <div className="space-y-5">
      {/* Form Bantu Presensi */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#EEF3FA] border border-slate-200 grid place-items-center shrink-0">
              <UserCheck className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-[#0B2453]">
                Bantu Presensi Staf (Wajib Foto Bukti)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Catatkan Absen Masuk atau Absen Pulang untuk staf yang terkendala presensi mandiri.
                Foto kehadiran staf wajib dilampirkan sebagai bukti validasi.
              </p>
            </div>
          </div>
          <span className="shrink-0 self-start rounded-full bg-[#EEF3FA] border border-slate-200 px-3 py-1 text-[11px] font-extrabold text-[#0B2453] inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#C69214]" />
            <span>
              {currentUser?.role === 'hrd' ? 'Akses Admin HRD (Semua Staf)' : 'Akses Supervisor (Tim Sendiri)'}
            </span>
          </span>
        </div>

        {eligibleEmployees.length === 0 && !search.trim() ? (
          <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs font-semibold text-amber-900">
            Belum ada staf aktif yang berada di bawah pengawasan Anda.
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Kolom Kiri: Pilih Staf, Tanggal, Mode, Jam, Alasan */}
            <div className="lg:col-span-7 space-y-4">
              {formError && (
                <div
                  role="alert"
                  className="rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-bold text-rose-700 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {/* Cari & Pilih Staf */}
              <div className="space-y-2">
                <label className="block text-xs font-extrabold text-[#0B2453]">
                  1. Pilih Staf / Karyawan
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Cari nama, NIK, atau divisi staf..."
                    className="w-full h-10 rounded-xl border border-slate-200 pl-9 pr-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
                  />
                </div>
                <select
                  aria-label="Pilih karyawan untuk dibantu presensi"
                  value={selectedUid}
                  onChange={(e) => setSelectedUid(e.target.value)}
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm font-bold text-[#0B2453] focus:border-[#0B2453] focus:outline-none"
                >
                  {eligibleEmployees.length === 0 ? (
                    <option value="">Tidak ada karyawan cocok</option>
                  ) : (
                    eligibleEmployees.map((emp) => (
                      <option key={emp.uid} value={emp.uid}>
                        {emp.name} ({emp.nik}) — {emp.division}
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* Info Status Jadwal & Presensi Staf */}
              {selectedEmployee && (
                <div className="rounded-2xl bg-[#F8FAFD] border border-slate-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <EmployeeAvatar
                      name={selectedEmployee.name}
                      photoUrl={selectedEmployee.photoUrl}
                      className="w-10 h-10"
                      textClassName="text-xs"
                    />
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-extrabold text-[#0B2453] truncate">
                        {selectedEmployee.name}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {selectedEmployee.nik} &bull; {selectedEmployee.position} &bull; {selectedEmployee.division}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {selectedSchedule ? (
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        Jadwal:{' '}
                        {shiftTemplateFor(selectedSchedule.shiftCode, selectedEmployee.division)?.name ??
                          shiftTemplateName(selectedSchedule.shiftCode)}
                      </span>
                    ) : (
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                        Belum Ada Jadwal ({date})
                      </span>
                    )}

                    {selectedLeave ? (
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                        {selectedLeave.type} (Diblokir)
                      </span>
                    ) : selectedAttendance?.clockOutTime ? (
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                        Sudah Masuk ({selectedAttendance.clockInTime}) &amp; Pulang ({selectedAttendance.clockOutTime})
                      </span>
                    ) : selectedAttendance?.clockInTime ? (
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                        Masuk {selectedAttendance.clockInTime} • Belum Pulang
                      </span>
                    ) : (
                      <span className="text-[10px] font-extrabold px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                        Belum Absen
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Tanggal, Jenis Presensi & Jam */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0B2453]">2. Tanggal</span>
                  <input
                    type="date"
                    value={date}
                    max={wibNow.isoDate}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold text-[#0B2453]"
                  />
                </label>

                <div className="space-y-1">
                  <span className="text-xs font-bold text-[#0B2453] block">Jenis Presensi</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMode('in')}
                      className={`h-10 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 border cursor-pointer transition-colors ${
                        mode === 'in'
                          ? 'bg-[#0B2453] text-white border-[#0B2453]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Masuk</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('out')}
                      className={`h-10 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 border cursor-pointer transition-colors ${
                        mode === 'out'
                          ? 'bg-[#0B2453] text-white border-[#0B2453]'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Pulang</span>
                    </button>
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-bold text-[#0B2453]">Jam (WIB)</span>
                  <input
                    type="time"
                    value={timeInput}
                    onChange={(e) => setTimeInput(e.target.value)}
                    className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono font-bold text-[#0B2453]"
                  />
                </label>
              </div>

              {/* Catatan Kendala */}
              <label className="block space-y-1">
                <span className="text-xs font-bold text-[#0B2453]">
                  Catatan Kendala (Opsional)
                </span>
                <input
                  type="text"
                  maxLength={100}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="mis. HP staf error / GPS tidak terkunci / sinyal lemah"
                  className="w-full h-10 rounded-xl border border-slate-300 bg-white px-3 text-xs sm:text-sm focus:border-[#0B2453] focus:outline-none"
                />
              </label>
            </div>

            {/* Kolom Kanan: Foto Bukti Wajib */}
            <div className="lg:col-span-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-[#0B2453]">
                  3. Foto Bukti Presensi <span className="text-rose-600">*Wajib</span>
                </span>
                {photoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrl(null)}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-800 cursor-pointer"
                  >
                    Ganti Foto
                  </button>
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleFileChange(e)}
                className="hidden"
              />

              {cameraError && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-800">
                  {cameraError}
                </div>
              )}

              <p className="text-[11px] text-slate-500">
                Foto bukti (kamera atau unggahan) otomatis dikompres ke maks. {MEDIA_MAX_LABEL}.
              </p>

              {cameraOpen ? (
                <div className="rounded-2xl overflow-hidden border border-slate-300 bg-slate-900 space-y-2 p-2">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-56 object-cover rounded-xl bg-black"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="h-9 px-3 rounded-xl bg-white/15 text-white text-xs font-bold cursor-pointer"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleCaptureFromCamera}
                      className="h-9 px-4 rounded-xl bg-[#C69214] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-4 h-4" />
                      <span>Ambil Foto</span>
                    </button>
                  </div>
                </div>
              ) : photoDataUrl ? (
                <div className="rounded-2xl overflow-hidden border-2 border-emerald-300 bg-emerald-50/40 p-2 space-y-2">
                  <img
                    src={photoDataUrl}
                    alt="Pratinjau foto bukti presensi"
                    className="w-full h-56 object-cover rounded-xl bg-slate-100"
                  />
                  <div className="flex items-center justify-between px-1 text-[11px] font-bold text-emerald-700">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Foto bukti siap dikirim
                    </span>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-[#0B2453] underline cursor-pointer"
                    >
                      Pilih ulang
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-[#F8FAFD] p-5 text-center space-y-3">
                  <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 mx-auto grid place-items-center text-[#0B2453]">
                    <ImagePlus className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-extrabold text-[#0B2453]">
                      Lampirkan Foto Kehadiran Staf
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Unggah foto kiriman staf atau ambil langsung lewat kamera perangkat Anda.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-9 px-3.5 rounded-xl bg-[#0B2453] hover:bg-[#163A7A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>Unggah Foto</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void openLiveCamera()}
                      className="h-9 px-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#0B2453] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#C69214]" />
                      <span>Kamera Live</span>
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !canSubmitMode}
                className="w-full h-11 rounded-xl bg-gradient-to-r from-[#0B2453] to-[#163A7A] hover:brightness-110 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-xs"
              >
                <CheckCircle2 className="w-4 h-4 text-[#F4CE6A]" />
                <span>
                  {submitting
                    ? 'Menyimpan Presensi...'
                    : mode === 'in'
                      ? 'Catat Absen Masuk Staf'
                      : 'Catat Absen Pulang Staf'}
                </span>
              </button>

              {!selectedSchedule && selectedEmployee && (
                <p className="text-[11px] font-semibold text-rose-700 text-center">
                  Staf belum memiliki jadwal shift pada {date}. Buat jadwal terlebih dahulu di menu Jadwal &amp; Shift.
                </p>
              )}
              {selectedSchedule && mode === 'out' && !selectedAttendance?.clockInTime && (
                <p className="text-[11px] font-semibold text-amber-800 text-center">
                  Staf belum memiliki catatan Absen Masuk pada {date}. Catat Absen Masuk terlebih dahulu.
                </p>
              )}
            </div>
          </form>
        )}
      </section>

      {/* Daftar Presensi Tanggal Terpilih */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 shadow-xs border border-slate-200/80 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock3 className="w-4 h-4 text-[#C69214]" />
            <h3 className="text-sm sm:text-base font-extrabold text-[#0B2453]">
              Catatan Presensi Tanggal {date}
            </h3>
          </div>
          <span className="text-xs font-bold text-slate-500 tabular-nums">
            {dateAttendanceRecords.length} catatan
          </span>
        </div>

        {dateAttendanceRecords.length === 0 ? (
          <p className="text-xs text-slate-500">Belum ada catatan presensi pada tanggal {date}.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {dateAttendanceRecords.map((rec) => {
              const photoIn = localPhotos[rec.id]?.in || rec.clockInPhotoUrl;
              const photoOut = localPhotos[rec.id]?.out || rec.clockOutPhotoUrl;
              return (
                <div
                  key={rec.id}
                  className="rounded-2xl border border-slate-200/80 bg-[#F9FBFE] p-3.5 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs sm:text-sm font-extrabold text-[#0B2453]">
                        {rec.employeeName}
                      </span>
                      <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-600">
                        {rec.shiftCode}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 font-mono">
                      Masuk: <strong>{rec.clockInTime || '-'}</strong> &bull; Pulang:{' '}
                      <strong>{rec.clockOutTime || '-'}</strong>
                    </div>
                    {rec.clockInAddress && (
                      <div className="text-[11px] text-slate-500 truncate">{rec.clockInAddress}</div>
                    )}
                    {rec.clockOutAddress && rec.clockOutAddress.startsWith('Pulang dibantu') && (
                      <div className="text-[11px] text-slate-500 truncate">{rec.clockOutAddress}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {photoIn && (
                      <button
                        type="button"
                        onClick={() =>
                          setPhotoPreview({
                            url: photoIn,
                            title: `Foto Masuk — ${rec.employeeName} (${rec.date})`,
                          })
                        }
                        className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-[#0B2453] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5 text-[#C69214]" />
                        <span>Masuk</span>
                      </button>
                    )}
                    {photoOut && (
                      <button
                        type="button"
                        onClick={() =>
                          setPhotoPreview({
                            url: photoOut,
                            title: `Foto Pulang — ${rec.employeeName} (${rec.date})`,
                          })
                        }
                        className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-[#0B2453] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Pulang</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {photoPreview && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs grid place-items-center p-4"
          onClick={() => setPhotoPreview(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs sm:text-sm font-extrabold text-[#0B2453] truncate">
                {photoPreview.title}
              </div>
              <button
                type="button"
                aria-label="Tutup foto"
                onClick={() => setPhotoPreview(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 grid place-items-center text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <R2Image
              src={photoPreview.url}
              alt={photoPreview.title}
              className="w-full max-h-[70vh] object-contain rounded-2xl bg-slate-100"
            />
          </div>
        </div>
      )}
    </div>
  );
}
