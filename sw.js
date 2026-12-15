// Survey Tracker service worker: makes the app installable and opens the shell offline.
// API data (/api/*) is never cached, so logins and payment data always come fresh from the server.
const CACHE = "st-shell-v3";
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.searchParams.has("_v")) return;
  // network first, fall back to the cached copy when offline
  // page loads always skip the browser cache, so an installed app gets the newest version
  const net = e.request.mode === "navigate" ? fetch(e.request.url, { cache: "no-store", credentials: "same-origin" }) : fetch(e.request);
  e.respondWith(
    net
      .then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request.mode === "navigate" ? "/" : e.request, copy)); } return r; })
      .catch(() => caches.match(e.request).then((m) => m || caches.match("/")))
  );
});
