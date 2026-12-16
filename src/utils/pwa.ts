/**
 * Registrasi service worker PWA.
 *
 * Hanya berjalan pada build produksi: service worker di dev server Vite bisa
 * menyajikan aset basi dan menyulitkan HMR. Pendaftaran dibuat fail-silent —
 * kegagalan PWA tidak boleh menghalangi aplikasi HRIS.
 */
export const PWA_SERVICE_WORKER_PATH = '/sw.js';

export function registerServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener(
    'load',
    () => {
      void navigator.serviceWorker.register(PWA_SERVICE_WORKER_PATH, { scope: '/' }).catch((error) => {
        console.warn('[pwa] Service worker gagal didaftarkan:', error);
      });
    },
    { once: true }
  );
}
