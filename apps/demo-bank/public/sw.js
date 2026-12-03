// BlueRiver's service worker: lets phones install the app. Everything is
// fetched live from the network (balances and requests must always be current).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
