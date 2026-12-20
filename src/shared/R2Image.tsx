import React, { useEffect, useState } from 'react';
import { fetchR2ObjectBlobUrl, fetchR2ThumbnailBlobUrl, isR2ObjectKey } from '../utils/r2Storage';

/**
 * Resolves a media source that may be a direct URL (`data:`, `blob:`, `https://`)
 * or a private Cloudflare R2 object key (`profiles/...`, `attendance/...`, etc.).
 *
 * `thumbnail: true` meminta varian ≤24 KB (sisi 192 px) untuk elemen kecil;
 * record lama tanpa thumbnail otomatis memakai foto penuh.
 */
const SAFE_DATA_IMAGE_URL = /^data:image\/(jpeg|jpg|png|webp|gif);base64,[a-z0-9+/=]+$/i;

/** Tolak skema berbahaya (javascript:, data:text/html, vbscript:, dll.). */
export function isSafeMediaUrl(value: string | undefined | null): boolean {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) return false;
  if (clean.startsWith('blob:') || /^https:\/\//i.test(clean)) return true;
  return SAFE_DATA_IMAGE_URL.test(clean);
}

export function useR2MediaUrl(
  src: string | undefined | null,
  thumbnail = false
): string | undefined {
  const clean = typeof src === 'string' ? src.trim() : '';
  const isR2 = isR2ObjectKey(clean);
  const safeDirect = !isR2 && isSafeMediaUrl(clean) ? clean : undefined;
  const [resolvedUrl, setResolvedUrl] = useState<string | undefined>(() =>
    !clean ? undefined : isR2 ? undefined : safeDirect
  );

  useEffect(() => {
    if (!clean) {
      setResolvedUrl(undefined);
      return;
    }
    if (!isR2) {
      setResolvedUrl(isSafeMediaUrl(clean) ? clean : undefined);
      return;
    }
    let cancelled = false;
    setResolvedUrl(undefined);
    const load = thumbnail ? fetchR2ThumbnailBlobUrl : fetchR2ObjectBlobUrl;
    void load(clean)
      .then((blobUrl) => {
        if (!cancelled) setResolvedUrl(blobUrl);
      })
      .catch(() => {
        if (!cancelled) setResolvedUrl(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [clean, isR2, thumbnail]);

  return resolvedUrl;
}

export interface R2ImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  fallback?: React.ReactNode;
  /** `thumb` untuk tile kecil (≤192 px). Default `full`. */
  variant?: 'full' | 'thumb';
}

export function R2Image({ src, fallback = null, alt = '', variant = 'full', ...rest }: R2ImageProps) {
  const resolved = useR2MediaUrl(src, variant === 'thumb');
  if (!resolved) {
    return <>{fallback}</>;
  }
  return <img src={resolved} alt={alt} {...rest} />;
}