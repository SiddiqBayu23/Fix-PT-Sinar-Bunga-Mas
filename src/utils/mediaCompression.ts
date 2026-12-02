export const BOOTSTRAP_ADMIN_EMAIL = 'fikriramadhan998@gmail.com';

export const PHOTO_MAX_CHARS = 40000;
const PHOTO_MAX_SIDE = 360;
/** Batas ukuran berkas permanen (Foto Profil, Foto KTP, Foto KK) di Cloudflare R2: 2 MB. */
export const PERMANENT_MEDIA_MAX_BYTES = 2 * 1024 * 1024;
/** Batas panjang Data URL Base64 setara ~2 MB biner untuk fallback database. */
export const PERMANENT_MEDIA_MAX_DATA_URL_CHARS = 2800000;
export const PROFILE_PHOTO_MAX_CHARS = 300000;
export const EMPLOYEE_DOC_MAX_CHARS = PERMANENT_MEDIA_MAX_DATA_URL_CHARS;

/** Menghitung estimasi ukuran byte biner dari string Data URL Base64. */
export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1).trim();
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

export async function compressImage(
  dataUrl: string,
  options: { maxChars: number; maxSide: number }
): Promise<string> {
  const image = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D tidak tersedia di peramban ini.');

  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) throw new Error('Gambar tidak memiliki ukuran.');

  const sourceMaxSide = Math.max(sourceWidth, sourceHeight);
  const minSide = Math.max(96, Math.round(options.maxSide * 0.44));
  let maxSide = Math.min(sourceMaxSide, options.maxSide);
  for (;;) {
    const scale = maxSide / sourceMaxSide;
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (let quality = 0.8; quality >= 0.3; quality -= 0.1) {
      const encoded = canvas.toDataURL('image/jpeg', quality);
      if (encoded.length <= options.maxChars) return encoded;
    }
    if (maxSide <= minSide) return canvas.toDataURL('image/jpeg', 0.3);
    maxSide = Math.max(minSide, Math.round(maxSide * 0.75));
  }
}

export const compressImageForFirestore = compressImage;

export function compressPhotoForFirestore(dataUrl: string): Promise<string> {
  return compressImage(dataUrl, {
    maxChars: PHOTO_MAX_CHARS,
    maxSide: PHOTO_MAX_SIDE,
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
