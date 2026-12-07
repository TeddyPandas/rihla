import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist } from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    // Données Supabase : jamais mises en cache (sinon d'anciennes données peuvent être relues après la reconnexion).
    {
      matcher: ({ url }) => url.hostname.endsWith('.supabase.co'),
      handler: new NetworkOnly(),
    },
    // Pages de l'application : conservées 30 jours (au lieu de 24 h) pour rester
    // lisibles hors ligne pendant tout le voyage.
    {
      matcher: ({ url: { pathname }, sameOrigin }) =>
        sameOrigin && !pathname.startsWith('/api/') && !pathname.startsWith('/_next/'),
      handler: new NetworkFirst({
        cacheName: 'app-pages',
        networkTimeoutSeconds: 4,
        plugins: [new ExpirationPlugin({ maxEntries: 120, maxAgeSeconds: 30 * 24 * 60 * 60 })],
      }),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: '/',
        matcher({ request }) {
          return request.destination === 'document';
        },
      },
    ],
  },
});

serwist.addEventListeners();

// Notifications push du gestionnaire (rappels, nouveaux objectifs).
self.addEventListener('push', (event) => {
  let data: { title?: string; body?: string; url?: string } = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Rappel', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url || '/notifications' },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((all) => {
      // La fenêtre affichée d'abord : sinon on rechargerait un onglet en arrière-plan.
      const rank = (c: Client) => ((c as WindowClient).focused ? 0 : (c as WindowClient).visibilityState === 'visible' ? 1 : 2);
      const list = [...all].sort((a, b) => rank(a) - rank(b));
      for (const c of list) {
        if ('focus' in c) {
          void (c as WindowClient).navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })
  );
});
