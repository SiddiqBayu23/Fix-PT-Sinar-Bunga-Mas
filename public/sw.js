/**
 * Service worker Presensi SBM — v1 (fondasi Web Push).
 *
 * Sengaja TIDAK melakukan caching: aplikasi ini memuat data HRIS real-time dari
 * Supabase dan aset ber-hash dari Vite. Cache di lapisan SW hanya menambah risiko
 * bundle basi. Handler `fetch` tetap ada agar syarat installability PWA terpenuhi.
 */

const DEFAULT_TITLE = 'Presensi SBM';
const DEFAULT_ICON = '/icons/icon-192.png';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};

  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = typeof payload.title === 'string' && payload.title.trim() ? payload.title : DEFAULT_TITLE;
  const body = typeof payload.body === 'string' ? payload.body : '';
  const url = typeof payload.url === 'string' && payload.url.trim() ? payload.url : '/';
  const tag = typeof payload.tag === 'string' && payload.tag.trim() ? payload.tag : 'sbm';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: DEFAULT_ICON,
      tag,
      renotify: payload.renotify === true,
      data: { url },
      timestamp: Date.now(),
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const targetUrl = new URL(event.notification.data?.url || '/', self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({ type: 'SBM_NOTIFICATION_CLICK', url: targetUrl });
          return;
        }
      }

      if (self.clients.openWindow) {
        await self.clients.openWindow(targetUrl);
      }
    })()
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }
  event.respondWith(fetch(event.request));
});
