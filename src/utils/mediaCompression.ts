export const BOOTSTRAP_ADMIN_EMAIL = 'fikriramadhan998@gmail.com';

/**
 * Batas ukuran akhir (biner) untuk SEMUA gambar yang diunggah aplikasi:
 * foto profil, scan KTP/KK, selfie presensi, bukti tugas, dan lampiran izin/cuti.
 * Gambar yang lebih besar otomatis dikompresi hingga <= 250 KB.
 */
export const MEDIA_MAX_BYTES = 250 * 1024;
/** Label batas ukuran gambar untuk ditampilkan di UI. */
export const MEDIA_MAX_LABEL = '250 KB';
/** Batas berkas mentah yang masih boleh dipilih sebelum dikompresi (jaring aman peramban). */
export const MEDIA_RAW_MAX_BYTES = 10 * 1024 * 1024;
/** Batas panjang Data URL base64 setara 250 KB biner + header (fallback database). */
export const MEDIA_MAX_DATA_URL_CHARS = 360000;

/** Menghitung estimasi ukuran byte biner dari string Data URL Base64. */
export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1).trim();
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function isJpegDataUrl(value: string): boolean {
  return value.startsWith('data:image/jpeg;base64,');
}

export interface CompressImageOptions {
  /** Batas ukuran biner akhir (byte). Hasil dijamin <= nilai ini. */
  maxBytes: number;
  /** Sisi terpanjang maksimal sebelum kompresi; menurun otomatis bila target belum tercapai. */
  maxSide: number;
}

/**
 * Mengompresi gambar (Data URL) menjadi JPEG dengan ukuran biner <= `maxBytes`.
 * Gambar JPEG yang sudah di bawah batas dikembalikan apa adanya agar tidak turun kualitas.
 */
export async function compressImage(
  dataUrl: string,
  options: CompressImageOptions
): Promise<string> {
  const target = Math.max(1, Math.floor(options.maxBytes));
  if (isJpegDataUrl(dataUrl) && estimateDataUrlBytes(dataUrl) <= target) {
    return dataUrl;
  }

  const image = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D tidak tersedia di peramban ini.');

  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error('Gambar tidak memiliki ukuran.');

  const sourceMaxSide = Math.max(sourceWidth, sourceHeight);
  // Pada sisi terkecil ini JPEG hampir selalu < 250 KB, jadi loop dijamin berhenti.
  const minSide = Math.max(96, Math.round(options.maxSide * 0.4));
  let maxSide = Math.min(sourceMaxSide, options.maxSide);
  let smallest = '';

  for (;;) {
    const scale = maxSide / sourceMaxSide;
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (let quality = 0.82; quality >= 0.28; quality -= 0.06) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      smallest = encoded;
      if (estimateDataUrlBytes(encoded) <= target) return encoded;
    }
    if (maxSide <= minSide) break;
    maxSide = Math.max(minSide, Math.round(maxSide * 0.75));
  }

  return smallest;
}

export const compressImageForFirestore = compressImage;

/** Mengompresi selfie presensi ke batas umum aplikasi (250 KB). */
export function compressPhotoForFirestore(dataUrl: string): Promise<string> {
  return compressImage(dataUrl, {
    maxBytes: MEDIA_MAX_BYTES,
    maxSide: 1280,
  });
}

/**
 * Thumbnail untuk daftar/beranda: elemen yang ditampilkan hanya 40–150 px
 * (mis. 44×36 px di beranda karyawan) tidak perlu menerima JPEG 640×480 penuh
 * (~40 KB). Sisi 192 px tetap tajam untuk tile 2× DPR; klik foto membuka versi penuh.
 */
export const MEDIA_THUMB_MAX_SIDE = 192;
/** Batas biner thumbnail (bukan foto asli). */
export const MEDIA_THUMB_MAX_BYTES = 24 * 1024;

export function compressThumbnail(dataUrl: string): Promise<string> {
  return compressImage(dataUrl, {
    maxBytes: MEDIA_THUMB_MAX_BYTES,
    maxSide: MEDIA_THUMB_MAX_SIDE,
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Foto absensi tidak dapat dibaca.'));
    image.src = dataUrl;
  });
}
