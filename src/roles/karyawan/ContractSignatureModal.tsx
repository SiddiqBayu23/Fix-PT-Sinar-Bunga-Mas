import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Eraser, PenTool, ShieldCheck, X } from 'lucide-react';

interface ContractSignatureModalProps {
  contractNumber: string;
  templateTitle?: string;
  onSubmit: (signatureDataUrl: string) => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

const CANVAS_WIDTH = 720;
const CANVAS_HEIGHT = 240;

function paintWhiteBackground(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.restore();
}

/**
 * Modal tanda tangan karyawan: coretan mouse/sentuh pada canvas + tombol
 * "Saya Sudah Membaca dan Setuju". Tombol kirim baru aktif setelah keduanya.
 */
export function ContractSignatureModal({
  contractNumber,
  templateTitle,
  onSubmit,
  onClose,
}: ContractSignatureModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [hasInk, setHasInk] = useState(false);
  const [consent, setConsent] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = CANVAS_WIDTH;
    canvas.height = CANVAS_HEIGHT;
    paintWhiteBackground(canvas);
  }, []);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const pointerPoint = (
    event: React.PointerEvent<HTMLCanvasElement>
  ): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: ((event.clientX - rect.left) * canvas.width) / rect.width,
      y: ((event.clientY - rect.top) * canvas.height) / rect.height,
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const point = pointerPoint(event);
    if (!canvas || !ctx || !point) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    lastPointRef.current = point;
    ctx.strokeStyle = '#0B2453';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
    ctx.lineTo(point.x + 0.01, point.y + 0.01);
    ctx.stroke();
    setHasInk(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    const point = pointerPoint(event);
    const last = lastPointRef.current;
    if (!ctx || !point || !last) return;
    event.preventDefault();
    ctx.strokeStyle = '#0B2453';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    lastPointRef.current = point;
    setHasInk(true);
  };

  const endStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = false;
    lastPointRef.current = null;
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) {
      canvasRef.current.releasePointerCapture(event.pointerId);
    }
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    paintWhiteBackground(canvas);
    setHasInk(false);
    lastPointRef.current = null;
    drawingRef.current = false;
  };

  const handleSubmit = async () => {
    if (!consent || !hasInk || saving) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    setSaving(true);
    setError(null);
    try {
      const dataUrl = canvas.toDataURL('image/png');
      const res = await onSubmit(dataUrl);
      if (!res.ok) {
        setError(res.error ?? 'Gagal menyimpan tanda tangan.');
        return;
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-900/60 p-3 sm:p-6 overflow-y-auto">
      <div className="mx-auto max-w-2xl rounded-3xl bg-white/95 p-5 sm:p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-start gap-3">
            <span className="w-10 h-10 rounded-2xl bg-[#FFFBEB] border border-[#F3D88B] grid place-items-center shrink-0">
              <PenTool className="w-5 h-5 text-[#C69214]" />
            </span>
            <div>
              <h3 className="text-base font-extrabold text-[#0B2453]">Tanda Tangan Kontrak</h3>
              <p className="text-xs text-slate-500 mt-0.5 font-mono">{contractNumber}</p>
              {templateTitle && (
                <p className="text-[11px] text-slate-500 mt-0.5">Template: {templateTitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-9 w-9 rounded-xl border border-slate-200 hover:bg-slate-50 inline-flex items-center justify-center cursor-pointer"
            aria-label="Tutup tanda tangan"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          aria-pressed={consent}
          onClick={() => setConsent((prev) => !prev)}
          className={`w-full rounded-2xl border px-4 py-3 text-left transition-colors cursor-pointer ${
            consent
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-100'
          }`}
        >
          <span className="flex items-start gap-2.5">
            <span
              className={`mt-0.5 w-5 h-5 rounded-md border grid place-items-center shrink-0 ${
                consent ? 'bg-emerald-600 border-emerald-600 text-white' : 'bg-white border-slate-400'
              }`}
            >
              {consent && <CheckCircle2 className="w-4 h-4" />}
            </span>
            <span>
              <span className="block text-xs font-extrabold">
                Saya Sudah Membaca dan Setuju
              </span>
              <span className="block text-[11px] font-semibold opacity-90 mt-0.5">
                Saya telah membaca seluruh isi perjanjian kerja ini dan menyetujui semua pasal serta
                ketentuannya.
              </span>
            </span>
          </span>
        </button>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Coret Tanda Tangan di Sini
            </span>
            <button
              type="button"
              onClick={handleClear}
              className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1 cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5" />
              Hapus Coretan
            </button>
          </div>
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            onPointerLeave={endStroke}
            className="w-full h-40 sm:h-48 rounded-2xl border-2 border-dashed border-slate-300 bg-white touch-none cursor-crosshair"
            aria-label="Area coretan tanda tangan"
          />
          <p className="text-[11px] text-slate-500">
            Gunakan mouse, stylus, atau jari. Tanda tangan akan disimpan sebagai gambar dan tidak
            dapat diubah setelah dikirim.
          </p>
        </div>

        {error && (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
            {error}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-100">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            {consent && hasInk
              ? 'Persetujuan & coretan siap dikirim.'
              : 'Centang setuju dan coret tanda tangan untuk mengaktifkan tombol kirim.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={!consent || !hasInk || saving}
              onClick={() => void handleSubmit()}
              className="h-10 px-5 rounded-xl bg-gradient-to-r from-[#C69214] to-[#A6760B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <PenTool className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : 'Kirim Tanda Tangan'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
