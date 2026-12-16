/**
 * Web Push (Fase 1): deteksi dukungan, minta izin, berlangganan, dan sinkronisasi
 * subscription ke Supabase.
 *
 * Tidak ada pengiriman pesan di modul ini. Pengirim ada di Edge Function fase 2.
 * Semua operasi dibuat fail-silent di lapisan pemanggil: kegagalan push tidak
 * boleh menghalangi presensi atau HRIS.
 */
import { supabase } from '../supabase';

export type PushPermission = NotificationPermission | 'unsupported';

export interface PushStatus {
  supported: boolean;
  configured: boolean;
  secureContext: boolean;
  iosNeedsInstall: boolean;
  permission: PushPermission;
  subscribed: boolean;
  endpoint: string | null;
  platform: string;
}

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
const READY_TIMEOUT_MS = 8000;

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  const displayMode = window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayMode || iosStandalone;
}

function detectPlatform(): string {
  if (typeof navigator === 'undefined') return 'unknown';
  if (isIosDevice()) return 'ios';
  if (/Android/i.test(navigator.userAgent)) return 'android';
  return 'web';
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined'
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

function getApplicationServerKey(): Uint8Array {
  if (!VAPID_PUBLIC_KEY) {
    throw new Error('VAPID public key belum dikonfigurasi.');
  }
  const key = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  if (key.length !== 65 || key[0] !== 0x04) {
    throw new Error('VAPID public key tidak valid.');
  }
  return key;
}

async function getExistingRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

async function waitForRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const existing = await getExistingRegistration();
  if (existing) return existing;

  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => {
      window.setTimeout(() => resolve(null), READY_TIMEOUT_MS);
    }),
  ]);
}

function requireSupabase() {
  if (!supabase) {
    throw new Error('Supabase belum dikonfigurasi.');
  }
  return supabase;
}

async function registerWithServer(subscription: PushSubscription): Promise<void> {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('Subscription push tidak lengkap.');
  }

  const { error } = await requireSupabase().rpc('register_push_subscription', {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys.p256dh,
    p_auth: json.keys.auth,
    p_platform: detectPlatform(),
    p_user_agent: navigator.userAgent.slice(0, 300),
  });

  if (error) {
    throw new Error(error.message || 'Gagal menyimpan langganan notifikasi.');
  }
}

async function revokeWithServer(endpoint: string): Promise<void> {
  const { error } = await requireSupabase().rpc('revoke_push_subscription', {
    p_endpoint: endpoint,
  });
  if (error) {
    throw new Error(error.message || 'Gagal mencabut langganan notifikasi.');
  }
}

export async function getPushStatus(): Promise<PushStatus> {
  const supported = isWebPushSupported();
  const secureContext = typeof window !== 'undefined' ? window.isSecureContext : false;
  const iosNeedsInstall = isIosDevice() && !isStandaloneDisplay();
  const permission: PushPermission = supported ? Notification.permission : 'unsupported';

  let subscribed = false;
  let endpoint: string | null = null;

  if (supported && secureContext) {
    try {
      const registration = await getExistingRegistration();
      const subscription = registration ? await registration.pushManager.getSubscription() : null;
      subscribed = Boolean(subscription);
      endpoint = subscription?.endpoint ?? null;
    } catch {
      // Status tetap "belum berlangganan" bila browser menolak query.
    }
  }

  return {
    supported,
    configured: Boolean(VAPID_PUBLIC_KEY),
    secureContext,
    iosNeedsInstall,
    permission,
    subscribed,
    endpoint,
    platform: detectPlatform(),
  };
}

/**
 * Dipanggil dari klik user. `Notification.requestPermission()` sengaja menjadi
 * await pertama agar user activation tidak hilang (penting di Safari/iOS).
 */
export async function enablePushNotifications(): Promise<PushStatus> {
  if (!isWebPushSupported()) {
    throw new Error('Browser ini tidak mendukung notifikasi push.');
  }
  if (!window.isSecureContext) {
    throw new Error('Notifikasi push memerlukan HTTPS.');
  }
  if (isIosDevice() && !isStandaloneDisplay()) {
    throw new Error('Di iPhone/iPad, pasang aplikasi ke Home Screen terlebih dahulu.');
  }
  if (!VAPID_PUBLIC_KEY) {
    throw new Error('VAPID public key belum dikonfigurasi.');
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    throw new Error('Izin notifikasi ditolak. Aktifkan lewat pengaturan situs di browser.');
  }

  const registration = await waitForRegistration();
  if (!registration) {
    throw new Error('Service worker belum siap. Muat ulang aplikasi lalu coba lagi.');
  }

  let subscription = await registration.pushManager.getSubscription();
  const createdNow = !subscription;
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: getApplicationServerKey() as BufferSource,
    });
  }

  try {
    await registerWithServer(subscription);
  } catch (error) {
    // Jangan biarkan UI mengaku aktif bila server tidak menyimpan langganan.
    // Subscription lama tidak dihapus karena mungkin masih terdaftar di server.
    if (createdNow) {
      await subscription.unsubscribe().catch(() => undefined);
    }
    throw error;
  }

  return getPushStatus();
}

export async function disablePushNotifications(): Promise<PushStatus> {
  const registration = await getExistingRegistration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;

  if (subscription) {
    try {
      await revokeWithServer(subscription.endpoint);
    } catch {
      // Baris lama akan dibersihkan pengirim saat endpoint menjawab 404/410.
    }
    await subscription.unsubscribe().catch(() => undefined);
  }

  return getPushStatus();
}

/**
 * Sinkronisasi saat login. Hanya memperbarui baris server untuk subscription
 * yang SUDAH ada — tidak pernah subscribe diam-diam, sehingga pilihan "Matikan"
 * milik user tetap dihormati. Prompt izin tidak pernah muncul di sini.
 */
export async function syncPushSubscription(): Promise<void> {
  const status = await getPushStatus();
  if (
    !status.supported ||
    !status.configured ||
    !status.secureContext ||
    status.iosNeedsInstall ||
    status.permission !== 'granted'
  ) {
    return;
  }

  const registration = await getExistingRegistration();
  if (!registration) return;

  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return;

  await registerWithServer(subscription);
}

/**
 * Lepas perangkat saat logout: cabut baris server supaya tidak ada push ke
 * pengguna yang sudah keluar. Subscription lokal sengaja dipertahankan agar
 * login berikutnya bisa mendaftar ulang tanpa prompt. Bila pencabutan server
 * gagal, unsubscribe lokal sebagai jaring pengaman.
 */
export async function detachPushSubscription(): Promise<void> {
  const registration = await getExistingRegistration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (!subscription) return;

  try {
    await revokeWithServer(subscription.endpoint);
  } catch {
    await subscription.unsubscribe().catch(() => undefined);
  }
}
