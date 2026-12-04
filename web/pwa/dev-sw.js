// SPDX-License-Identifier: GPL-3.0-or-later
// Served as sw.js by the Vite dev server only. The app registers no service worker in
// development, but a built copy once served from the same address would have left one
// behind, answering with old files. This replaces it, drops its caches and unregisters.

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const prefix = `openpsr|${self.registration.scope}|`;
      for (const name of await caches.keys()) if (name.startsWith(prefix)) await caches.delete(name);
      await self.registration.unregister();
    })(),
  );
});
