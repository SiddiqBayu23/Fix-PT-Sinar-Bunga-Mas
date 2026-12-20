import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useR2MediaUrl } from './R2Image';

const MIN_SCALE = 1;
const MAX_SCALE = 8;
const ZOOM_STEP = 1.5;
/** Skala lompatan saat klik dua kali pada gambar. */
const DOUBLE_CLICK_SCALE = 2.5;

function clampScale(value: number) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

export interface ImageZoomModalProps {
  /** URL/data URL atau object key Cloudflare R2 dari gambar yang diperbesar. */
  src: string;
  /** Judul modal, mis. "Scan KTP — Budi Santoso". */
  title: string;
  /** Teks alternatif gambar; memakai `title` bila kosong. */
  alt?: string;
  onClose: () => void;
}

/**
 * Viewer gambar layar penuh dengan zoom: gulir tetikus atau tombol +/− (100%–800%),
 * seret untuk menggeser saat sudah diperbesar, klik dua kali untuk 2,5×, tombol
 * "Pas layar" untuk kembali 100%, dan Esc untuk menutup.
 *
 * Dipakai tombol "Perbesar" pada Scan KTP/KK dan foto profil supaya tulisan di
 * dokumen terlihat jelas tanpa mengunduh berkasnya.
 */
export function ImageZoomModal({ src, title, alt, onClose }: ImageZoomModalProps) {
  const resolved = useR2MediaUrl(src);
  const [scale, setScale] = useState(MIN_SCALE);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number } | null>(
    null
  );

  const applyScale = (next: number) => {
    const clamped = clampScale(next);
    setScale(clamped);
    if (clamped === MIN_SCALE) setOffset({ x: 0, y: 0 });
  };

  // Halaman di belakang modal tidak boleh ikut bergulir saat gambar diperbesar.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key === '+' || event.key === '=') applyScale(scale * ZOOM_STEP);
      else if (event.key === '-' || event.key === '_') applyScale(scale / ZOOM_STEP);
      else if (event.key === '0') applyScale(MIN_SCALE);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, scale]);

  // `preventDefault` butuh listener non-pasif, jadi dipasang manual (bukan onWheel React).
  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      applyScale(scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [scale]);

  const zoomed = scale > MIN_SCALE;
  const canOpenExternally =
    resolved !== undefined &&
    (resolved.startsWith('blob:') || /^https:\/\//i.test(resolved));

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!zoomed) return;
    dragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      startX: offset.x,
      startY: offset.y,
    };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    setOffset({
      x: drag.startX + (event.clientX - drag.pointerX),
      y: drag.startY + (event.clientY - drag.pointerY),
    });
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const headerButtonClass =
    'grid h-8 w-8 place-items-center rounded-lg text-white/85 hover:bg-white/15 hover:text-white cursor-pointer disabled:cursor-not-allowed disabled:opacity-40';

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="image-zoom-title"
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 backdrop-blur-xs"
    >
      <div className="flex items-center justify-between gap-3 bg-[#0B2453] px-4 py-3 text-white shadow-lg sm:px-5">
        <h3 id="image-zoom-title" className="truncate text-sm font-extrabold">
          {title}
        </h3>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => applyScale(scale / ZOOM_STEP)}
            disabled={!zoomed}
            aria-label="Perkecil gambar"
            title="Perkecil (-)"
            className={headerButtonClass}
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="w-12 text-center font-mono text-xs font-bold tabular-nums" aria-live="polite">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => applyScale(scale * ZOOM_STEP)}
            disabled={scale >= MAX_SCALE}
            aria-label="Perbesar gambar"
            title="Perbesar (+)"
            className={headerButtonClass}
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => applyScale(MIN_SCALE)}
            disabled={!zoomed && offset.x === 0 && offset.y === 0}
            aria-label="Pas layar"
            title="Pas layar (0)"
            className={headerButtonClass}
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          {canOpenExternally && (
            <a
              href={resolved}
              target="_blank"
              rel="noreferrer"
              aria-label="Buka gambar di tab baru"
              title="Buka gambar di tab baru"
              className={headerButtonClass}
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup tampilan gambar"
            title="Tutup (Esc)"
            className={headerButtonClass}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() =>
          applyScale(zoomed ? MIN_SCALE : Math.min(DOUBLE_CLICK_SCALE, MAX_SCALE))
        }
        className={`min-h-0 flex-1 touch-none overflow-hidden p-3 grid place-items-center select-none ${
          zoomed ? (dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'
        }`}
      >
        {resolved ? (
          <img
            src={resolved}
            alt={alt ?? title}
            draggable={false}
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
              transition: dragging ? 'none' : 'transform 120ms ease-out',
            }}
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        ) : (
          <p className="text-xs font-semibold text-white/70">Memuat gambar…</p>
        )}
      </div>

      <p className="bg-black/40 px-4 py-2 text-center text-[11px] font-semibold text-white/70 sm:px-5">
        Gulir tetikus atau tombol +/− untuk zoom · seret gambar untuk menggeser · klik dua kali
        untuk 2,5× · Esc menutup
      </p>
    </div>,
    document.body
  );
}
