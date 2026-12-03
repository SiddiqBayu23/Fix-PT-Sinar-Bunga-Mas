import { supabase, type ServiceHealthResult } from '../supabase';

const R2_GATEWAY_URL = (import.meta.env.VITE_R2_GATEWAY_URL ?? '').trim().replace(/\/+$/, '');

export type R2Folder = 'profiles' | 'documents' | 'attendance' | 'todos' | 'leaves';

/** Batas maksimal file permanen R2 (Foto Profil, Foto KTP, Foto KK): 2 MB. */
export const R2_PERMANENT_MAX_BYTES = 2 * 1024 * 1024;
/** Batas maksimal file operasional sementara R2 (Presensi, Tugas, Izin): 5 MB. */
export const R2_TEMP_MAX_BYTES = 5 * 1024 * 1024;

function isPermanentR2Key(objectKey: string): boolean {
  return objectKey.startsWith('profiles/') || objectKey.startsWith('documents/');
}

const R2_OBJECT_KEY_REGEX =
  /^(profiles|documents|attendance|todos|leaves)\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9._-]{1,160}$/;

const blobUrlCache = new Map<string, string>();
const inflightFetches = new Map<string, Promise<string>>();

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
  const isPermanent = isPermanentR2Key(objectKey);
  const maxBytes = isPermanent ? R2_PERMANENT_MAX_BYTES : R2_TEMP_MAX_BYTES;
  if (file.size === 0 || file.size > maxBytes) {
    throw new Error(
      isPermanent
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
      throw new Error(`Gagal memuat file dari Cloudflare R2 (HTTP ${response.status}).`);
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

export async function deleteFromR2(objectKey: string): Promise<void> {
  const cached = blobUrlCache.get(objectKey);
  if (cached) {
    URL.revokeObjectURL(cached);
    blobUrlCache.delete(objectKey);
  }
  if (!isR2StorageConfigured()) return;
  try {
    const token = await getAccessToken();
    await fetch(`${R2_GATEWAY_URL}/file?key=${encodeURIComponent(objectKey)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Best-effort cleanup in R2
  }
}

export function clearR2BlobCache(): void {
  for (const url of blobUrlCache.values()) {
    URL.revokeObjectURL(url);
  }
  blobUrlCache.clear();
  inflightFetches.clear();
}

export async function checkR2Connection(
  uid: string,
  signal?: AbortSignal
): Promise<ServiceHealthResult> {
  if (!isR2StorageConfigured()) {
    return {
      status: 'unconfigured',
      detail: 'VITE_R2_GATEWAY_URL belum diisi (upload fallback Data URL).',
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
    return {
      status: 'disconnected',
      latencyMs,
      detail: errBody?.error || `Gateway merespons HTTP ${response.status}.`,
    };
  } catch (err) {
    return {
      status: 'disconnected',
      detail: err instanceof Error ? err.message : 'Worker Cloudflare R2 tidak terjangkau.',
    };
  }
}
