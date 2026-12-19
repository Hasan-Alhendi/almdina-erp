importScripts("/assets/almdina_erp/js/dco_offline_route.js");
const DCO_CACHE = "almdina-dco-shell-v2";
const SHELL = "/dco-offline-shell.html";
const DCO_NAVIGATION = (pathname) => Boolean(self.AlmdinaDcoOfflineRoute?.isDcoPath(pathname));
const PRECACHE = [SHELL, "/assets/almdina_erp/js/dco_offline_route.js", "/assets/almdina_erp/js/dco_offline_shell.js", "/assets/almdina_erp/css/dco_offline_shell.css"];
self.addEventListener("install", (event) => { event.waitUntil(caches.open(DCO_CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (event) => { event.waitUntil(self.clients.claim().then(() => caches.keys()).then((keys) => Promise.all(keys.filter((key) => key.startsWith("almdina-dco-shell-") && key !== DCO_CACHE).map((key) => caches.delete(key))))); });
self.addEventListener("message", (event) => { if (event.data?.type !== "DCO_PRECACHE") return; const assets = Array.isArray(event.data.assets) ? event.data.assets : []; event.waitUntil(caches.open(DCO_CACHE).then((cache) => Promise.allSettled([...new Set([...PRECACHE, ...assets])].map((url) => cache.add(url))))); });
self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    if (url.origin === location.origin && url.pathname === SHELL) {
        event.respondWith(caches.match(SHELL).then((cached) => cached || fetch(request)));
        return;
    }
    if (request.mode === "navigate" && DCO_NAVIGATION(url.pathname)) {
        event.respondWith(fetch(request).then((response) => { if (response.ok) return response; if (response.status === 401 || response.status === 403) return response; return caches.match(SHELL); }).catch(() => caches.match(SHELL)));
        return;
    }
    let referrerPath = "";
    try { referrerPath = event.request.referrer ? new URL(event.request.referrer).pathname : ""; } catch (_) { referrerPath = ""; }
    const fromDcoSurface = referrerPath === SHELL || DCO_NAVIGATION(referrerPath);
    if (fromDcoSurface && url.origin === location.origin && url.pathname.startsWith("/assets/almdina_erp/") && /dco_|door_cutting_order|almdina_global/.test(url.pathname)) {
        event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => { if (response.ok) { const copy = response.clone(); caches.open(DCO_CACHE).then((cache) => cache.put(request, copy)); } return response; })));
    }
});
