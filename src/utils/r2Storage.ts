import { supabase, type ServiceHealthResult } from '../supabase';
import { compressThumbnail } from './mediaCompression';

const R2_GATEWAY_URL = (import.meta.env.VITE_R2_GATEWAY_URL ?? '').trim().replace(/\/+$/, '');

export type R2Folder =
  | 'profiles'
  | 'documents'
  | 'contracts'
  | 'attendance'
  | 'todos'
  | 'leaves'
  | 'payroll';

/** Batas maksimal file permanen R2 (Foto Profil, Foto KTP/KK, scan gambar kontrak): 2 MB. */
export const R2_PERMANENT_MAX_BYTES = 2 * 1024 * 1024;
/** Batas dokumen (PDF/Word/Excel/CSV) di folder `documents/` dan `contracts/`: 8 MB. */
export const R2_DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
/** Batas maksimal file operasional sementara R2 (Presensi, Tugas, Izin): 5 MB. */
export const R2_TEMP_MAX_BYTES = 5 * 1024 * 1024;

function isPermanentR2Key(objectKey: string): boolean {
  return (
    objectKey.startsWith('profiles/') ||
    objectKey.startsWith('documents/') ||
    objectKey.startsWith('contracts/')
  );
}

/** Ekstensi yang di worker R2 boleh sampai 8 MB (sama dengan `DOCUMENT_FILE_EXTENSION`). */
const R2_DOCUMENT_FILE_REGEX = /\.(pdf|doc|docx|xls|xlsx|csv)$/i;

const R2_OBJECT_KEY_REGEX =
  /^(profiles|documents|contracts|attendance|todos|leaves|payroll)\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9._-]{1,160}$/;

const blobUrlCache = new Map<string, string>();
const inflightFetches = new Map<string, Promise<string>>();
/** Thumbnail yang sudah terbukti tidak ada (record lama) — jangan diulang sesi ini. */
const missingThumbnailKeys = new Set<string>();

class R2FetchError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'R2FetchError';
    this.status = status;
  }
}

export function isR2StorageConfigured(): boolean {
  return (
    R2_GATEWAY_URL.startsWith('https://') ||
    R2_GATEWAY_URL.startsWith('http://127.0.0.1') ||
    R2_GATEWAY_URL.startsWith('http://localhost')
  );
}

export function isR2ObjectKey(value: string | undefined | null): boolean {
  if (typeof value !== 'string') return false;
  return R2_OBJECT_KEY_REGEX.test(value.trim());
}

export function buildR2ObjectKey(folder: R2Folder, uid: string, fileName: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'user';
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160) || 'file.bin';
  return `${folder}/${safeUid}/${safeName}`;
}

const R2_IMAGE_EXT_REGEX = /\.(jpe?g|png|webp)$/i;

/**
 * Kunci thumbnail diturunkan dari kunci foto asli: `..._in_<ts>.jpg` →
 * `..._in_<ts>_t.jpg`. Tidak butuh kolom DB baru; record lama (tanpa thumbnail)
 * otomatis jatuh ke foto penuh saat `/file` membalas 404.
 */
export function r2ThumbnailKey(objectKey: string): string | null {
  const clean = (objectKey ?? '').trim();
  if (!R2_IMAGE_EXT_REGEX.test(clean)) return null;
  return clean.replace(R2_IMAGE_EXT_REGEX, (ext) => `_t${ext.toLowerCase()}`);
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Format data URL tidak valid.');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mime = mimeMatch ? mimeMatch[1] : 'application/octet-stream';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function getAccessToken(): Promise<string> {
  if (!supabase) {
    throw new Error('Supabase belum dikonfigurasi.');
  }
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error('Sesi login Supabase tidak ditemukan.');
  }
  return session.access_token;
}

export async function uploadToR2(file: Blob, objectKey: string): Promise<string> {
  if (!isR2StorageConfigured()) {
    throw new Error('VITE_R2_GATEWAY_URL belum dikonfigurasi.');
  }
  const isDocumentFile =
    /^(documents|contracts)\//.test(objectKey) && R2_DOCUMENT_FILE_REGEX.test(objectKey);
  const maxBytes = isDocumentFile
    ? R2_DOCUMENT_MAX_BYTES
    : isPermanentR2Key(objectKey)
      ? R2_PERMANENT_MAX_BYTES
      : R2_TEMP_MAX_BYTES;
  if (file.size === 0 || file.size > maxBytes) {
    throw new Error(
      isDocumentFile
        ? 'Ukuran dokumen pendukung maksimal 8 MB.'
        : isPermanentR2Key(objectKey)
          ? 'Ukuran foto profil, KTP, dan KK maksimal 2 MB.'
          : 'Ukuran file maksimal 5 MB.'
    );
  }
  const token = await getAccessToken();

  const form = new FormData();
  form.append('file', file);
  form.append('key', objectKey);

  const response = await fetch(`${R2_GATEWAY_URL}/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `Gagal mengunggah ke Cloudflare R2 (HTTP ${response.status}).`);
  }

  const data = (await response.json()) as { ok?: boolean; key?: string };
  if (!data.ok || !data.key) {
    throw new Error('Respons Cloudflare R2 Gateway tidak valid.');
  }
  // Invalidate cached blob URL if this key was overwritten.
  const prevUrl = blobUrlCache.get(data.key);
  if (prevUrl) {
    URL.revokeObjectURL(prevUrl);
    blobUrlCache.delete(data.key);
  }
  return data.key;
}

export async function uploadDataUrlToR2(dataUrl: string, objectKey: string): Promise<string> {
  const blob = dataUrlToBlob(dataUrl);
  return uploadToR2(blob, objectKey);
}

/**
 * Unggah foto absensi + thumbnail kecilnya (≤24 KB, sisi 192 px) supaya daftar
 * beranda/validasi tidak perlu mengunduh JPEG penuh hanya untuk tile 40 px.
 * Kegagalan thumbnail tidak pernah menggagalkan absensi: foto penuh sudah tersimpan.
 */
export async function uploadAttendancePhoto(dataUrl: string, objectKey: string): Promise<string> {
  const storedKey = await uploadDataUrlToR2(dataUrl, objectKey);
  const thumbKey = r2ThumbnailKey(storedKey);
  if (thumbKey) {
    try {
      const thumbDataUrl = await compressThumbnail(dataUrl);
      await uploadDataUrlToR2(thumbDataUrl, thumbKey);
    } catch {
      // Thumbnail opsional; R2Image akan memakai foto penuh (fallback 404).
    }
  }
  return storedKey;
}

export async function fetchR2ObjectBlobUrl(objectKey: string): Promise<string> {
  const cached = blobUrlCache.get(objectKey);
  if (cached) return cached;

  const inflight = inflightFetches.get(objectKey);
  if (inflight) return inflight;

  const promise = (async () => {
    if (!isR2StorageConfigured()) {
      throw new Error('VITE_R2_GATEWAY_URL belum dikonfigurasi.');
    }
    const token = await getAccessToken();

    const response = await fetch(`${R2_GATEWAY_URL}/file?key=${encodeURIComponent(objectKey)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      throw new R2FetchError(
        `Gagal memuat file dari Cloudflare R2 (HTTP ${response.status}).`,
        response.status
      );
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    blobUrlCache.set(objectKey, url);
    return url;
  })();

  inflightFetches.set(objectKey, promise);
  try {
    return await promise;
  } finally {
    inflightFetches.delete(objectKey);
  }
}

/**
 * Ambil thumbnail foto bila ada; record lama tanpa thumbnail memakai foto penuh
 * (satu 404 kecil per objek, lalu diingat untuk sisa sesi agar tidak diulang).
 */
export async function fetchR2ThumbnailBlobUrl(objectKey: string): Promise<string> {
  const thumbKey = r2ThumbnailKey(objectKey);
  if (!thumbKey) return fetchR2ObjectBlobUrl(objectKey);

  const cached = blobUrlCache.get(thumbKey);
  if (cached) return cached;
  if (missingThumbnailKeys.has(thumbKey)) return fetchR2ObjectBlobUrl(objectKey);

  try {
    return await fetchR2ObjectBlobUrl(thumbKey);
  } catch (err) {
    if (err instanceof R2FetchError && err.status === 404) {
      missingThumbnailKeys.add(thumbKey);
    }
    return fetchR2ObjectBlobUrl(objectKey);
  }
}

/**
 * Hapus media (dan thumbnail turunannya) dari R2.
 *
 * Default best-effort: kegagalan tidak menggagalkan alur pemanggil. Dengan
 * `throwOnError`, kegagalan dilempar supaya pemanggil (validasi absensi) bisa
 * membatalkan aksi daripada meninggalkan foto yatim tanpa referensi database.
 * Balasan 404 dianggap sukses (objek sudah tidak ada).
 */
export async function deleteFromR2(
  objectKey: string,
  options: { throwOnError?: boolean } = {}
): Promise<void> {
  // Foto absensi diunggah bersama thumbnail turunannya (`..._t.jpg`); keduanya
  // harus dihapus, kalau tidak sisa wajah tetap tersimpan di R2 setelah validasi.
  const thumbKey = r2ThumbnailKey(objectKey);
  const targets = thumbKey && thumbKey !== objectKey ? [objectKey, thumbKey] : [objectKey];
  for (const key of targets) {
    const cached = blobUrlCache.get(key);
    if (cached) {
      URL.revokeObjectURL(cached);
      blobUrlCache.delete(key);
    }
    missingThumbnailKeys.delete(key);
  }
  if (!isR2StorageConfigured()) {
    if (options.throwOnError) {
      throw new Error('Penyimpanan Cloudflare R2 belum dikonfigurasi pada aplikasi ini.');
    }
    return;
  }
  try {
    const token = await getAccessToken();
    const responses = await Promise.all(
      targets.map((key) =>
        fetch(`${R2_GATEWAY_URL}/file?key=${encodeURIComponent(key)}`, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}` },
        })
      )
    );
    const failed = responses.find((response) => !response.ok && response.status !== 404);
    if (failed && options.throwOnError) {
      throw new Error(`Cloudflare R2 menolak penghapusan media (HTTP ${failed.status}).`);
    }
  } catch (err) {
    if (options.throwOnError) {
      throw err instanceof Error ? err : new Error('Gagal menghapus media dari Cloudflare R2.');
    }
    // Best-effort cleanup in R2
  }
}

export function clearR2BlobCache(): void {
  for (const url of blobUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  blobUrlCache.clear();
  inflightFetches.clear();
  missingThumbnailKeys.clear();
}

export async function checkR2Connection(
  uid: string,
  signal?: AbortSignal
): Promise<ServiceHealthResult> {
  if (!isR2StorageConfigured()) {
    return {
      status: 'unconfigured',
      detail: 'VITE_R2_GATEWAY_URL belum diisi (upload fallback Data URL).',
      hint: 'Isi VITE_R2_GATEWAY_URL dengan URL Worker R2 lalu build/deploy ulang frontend.',
    };
  }
  const started = performance.now();
  try {
    const token = await getAccessToken();
    const probeKey = buildR2ObjectKey('profiles', uid, '_healthcheck.txt');
    const response = await fetch(`${R2_GATEWAY_URL}/file?key=${encodeURIComponent(probeKey)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    const latencyMs = Math.max(1, Math.round(performance.now() - started));
    if (response.ok || response.status === 404) {
      return {
        status: 'connected',
        latencyMs,
        detail: 'Worker Gateway & Bucket R2 aktif',
      };
    }
    const errBody = (await response.json().catch(() => null)) as { error?: string } | null;
    const serverError = errBody?.error || `Gateway merespons HTTP ${response.status}.`;
    let hint: string;
    if (response.status === 401) {
      hint =
        'Token sesi Supabase ditolak Worker R2. Umumnya karena token akses sudah kedaluwarsa ' +
        '(muat ulang halaman atau login ulang), kunci publik JWKS Supabase tidak dapat dijangkau ' +
        'Worker, atau secret SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY belum diset untuk ' +
        'fallback verifikasi.';
    } else if (response.status === 403) {
      hint =
        'Akun ditolak Worker. Pastikan email sudah terverifikasi dan akun berhak ' +
        'mengakses folder pengguna ini (Admin HRD / Supervisor langsung).';
    } else if (response.status === 404) {
      hint = 'Objek tidak ditemukan di bucket. Periksa nama bucket (HRIS_BUCKET → sbe-hris-media).';
    } else {
      hint =
        'Cek Worker R2 masih ter-deploy, nama bucket sudah benar, dan origin aplikasi ' +
        'terdaftar di ALLOWED_ORIGINS Worker.';
    }
    return {
      status: 'disconnected',
      latencyMs,
      detail: serverError,
      hint,
    };
  } catch (err) {
    return {
      status: 'disconnected',
      detail: err instanceof Error ? err.message : 'Worker Cloudflare R2 tidak terjangkau.',
      hint:
        'Worker tidak dapat dihubungi. Periksa koneksi internet, URL VITE_R2_GATEWAY_URL, ' +
        'status deploy Worker, dan apakah request diblokir CORS/ekstensi peramban.',
    };
  }
}
