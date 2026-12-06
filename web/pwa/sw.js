// SPDX-License-Identifier: GPL-3.0-or-later
// OpenPSR service worker: keeps one built version of the app for use offline.
// The build fills in VERSION and FILES (pwa/plugin.ts): each file's path and the
// fingerprint of its contents.
//
// A new version installs beside the running one and then waits. It takes over only
// when a page sends "skip-waiting" (the user chose to update) or once every tab of
// the app has been closed. Nothing here reloads a page.

const VERSION = "__VERSION__";
const FILES = __FILES__;

// Paths are relative to the scope, so the app can be hosted under any sub-path.
const SCOPE = self.registration.scope;
// Other apps may share this origin (and its caches), so every name carries the scope.
const PREFIX = `openpsr|${SCOPE}|`;
const CACHE = PREFIX + VERSION;
const URLS = new Map(FILES.map(([path, integrity]) => [new URL(path, SCOPE).href, integrity]));

self.addEventListener("install", (event) => {
  // All or nothing: if one file fails, or is not the one this build made (a host may serve
  // an old copy for a while after a deploy), this version is not installed and the old one
  // stays. The browser tries again at a later update check.
  const requests = () => [...URLS].map(([url, integrity]) => new Request(url, { cache: "reload", integrity }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests())));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
      // Control the page that installed us the first time, so a later update waits for it.
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  let url = request.url;
  if (request.mode === "navigate") {
    url = url.split(/[?#]/)[0];
    if (url === `${SCOPE}index.html`) url = SCOPE;
  }
  // Only the built files are answered here; everything else goes to the network untouched.
  if (!URLS.has(url)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // ignoreVary: a server's "Vary: Origin" must not hide a file from a module script request.
      return (await cache.match(url, { ignoreVary: true })) ?? fetch(request);
    })(),
  );
});
