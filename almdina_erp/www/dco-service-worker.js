importScripts("/assets/almdina_erp/js/dco_offline_route.js");

const CACHE_VERSION = "v3";
const RUNTIME_CACHE = `almdina-dco-runtime-${CACHE_VERSION}`;
const DESK_DOCUMENT = "/__almdina_dco_desk_document__";
const DOCTYPE_META_PATH = "/api/method/frappe.desk.form.load.getdoctype";
const LIST_SETTINGS_PATH = "/api/method/frappe.desk.listview.get_list_settings";
const LIST_SETTINGS_CACHE = "/__almdina_dco_list_settings__";
const PRECACHE = ["/assets/almdina_erp/js/dco_offline_route.js"];

const DCO_NAVIGATION = (pathname) => Boolean(self.AlmdinaDcoOfflineRoute?.isDcoPath(pathname));

function isSameOrigin(url) {
    return url.origin === self.location.origin;
}

function isAssetRequest(url) {
    return isSameOrigin(url) && url.pathname.startsWith("/assets/");
}

function isDoctypeMetaRequest(url) {
    return isSameOrigin(url) && url.pathname === DOCTYPE_META_PATH;
}

function referrerPath(request) {
    try {
        return request.referrer ? new URL(request.referrer).pathname : "";
    } catch (_) {
        return "";
    }
}

function fromDcoSurface(request) {
    return DCO_NAVIGATION(referrerPath(request));
}

function sanitizeDeskHtml(html) {
    return String(html || "").replace(
        /frappe\.csrf_token\s*=\s*(["']).*?\1/,
        'frappe.csrf_token = ""',
    );
}

function isCacheableDeskResponse(response) {
    if (!response || !response.ok) return false;
    const type = String(response.headers.get("content-type") || "");
    return type.includes("text/html");
}

async function cacheSanitizedDesk(response) {
    const html = await response.clone().text();
    if (!html.includes("frappe.boot")) return;
    const sanitized = new Response(sanitizeDeskHtml(html), {
        status: 200,
        statusText: "OK",
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Almdina-Dco-Desk-Document": "1",
        },
    });
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.put(DESK_DOCUMENT, sanitized);
}

async function matchAsset(request) {
    const exact = await caches.match(request);
    if (exact) return exact;
    return caches.match(request, { ignoreSearch: true });
}

async function putIfOk(request, response) {
    if (!response || !response.ok) return;
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.put(request, response.clone());
}

async function networkFirst(request, fallback) {
    try {
        const response = await fetch(request);
        if (response && response.ok) await putIfOk(request, response);
        return response;
    } catch (error) {
        const cached = await fallback();
        if (cached) return cached;
        throw error;
    }
}

self.addEventListener("install", (event) => {
    event.waitUntil(
        caches.open(RUNTIME_CACHE)
            .then((cache) => cache.addAll(PRECACHE))
            .then(() => self.skipWaiting()),
    );
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        self.clients.claim().then(() => caches.keys()).then((keys) => Promise.all(
            keys
                .filter((key) => (
                    (key.startsWith("almdina-dco-shell-") || key.startsWith("almdina-dco-runtime-"))
                    && key !== RUNTIME_CACHE
                ))
                .map((key) => caches.delete(key)),
        )),
    );
});

self.addEventListener("message", (event) => {
    if (event.data?.type === "SKIP_WAITING") {
        event.waitUntil(self.skipWaiting());
        return;
    }
    if (event.data?.type !== "DCO_PRECACHE") return;
    const assets = Array.isArray(event.data.assets) ? event.data.assets : [];
    event.waitUntil(
        caches.open(RUNTIME_CACHE).then((cache) => Promise.allSettled(
            [...new Set([...PRECACHE, ...assets])].map((url) => cache.add(url)),
        )),
    );
});

async function handleListSettings(request) {
    const body = await request.clone().text();
    if (!/Door(?:\+|%20| )Cutting(?:\+|%20| )Order/.test(body)) {
        return fetch(request);
    }
    try {
        const response = await fetch(request);
        if (response && response.ok) {
            const cache = await caches.open(RUNTIME_CACHE);
            await cache.put(LIST_SETTINGS_CACHE, response.clone());
        }
        return response;
    } catch (_) {
        const cached = await caches.match(LIST_SETTINGS_CACHE);
        if (cached) return cached;
        return new Response(JSON.stringify({ message: {} }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        });
    }
}

self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);

    if (request.method === "POST") {
        if (isSameOrigin(url) && url.pathname === LIST_SETTINGS_PATH) {
            event.respondWith(handleListSettings(request));
        }
        return;
    }

    if (request.method !== "GET") return;

    if (request.mode === "navigate" && DCO_NAVIGATION(url.pathname)) {
        event.respondWith((async () => {
            try {
                const response = await fetch(request);
                if (response.status === 401 || response.status === 403) return response;
                if (isCacheableDeskResponse(response)) {
                    event.waitUntil(cacheSanitizedDesk(response).catch(() => {}));
                }
                return response;
            } catch (_) {
                const cached = await caches.match(DESK_DOCUMENT);
                if (cached) return cached;
                return new Response("Door Cutting Order Desk document is not prepared for offline use.", {
                    status: 503,
                    headers: { "Content-Type": "text/plain; charset=utf-8" },
                });
            }
        })());
        return;
    }

    if (isAssetRequest(url)) {
        event.respondWith(networkFirst(request, () => matchAsset(request)));
        return;
    }

    if (isDoctypeMetaRequest(url) && (fromDcoSurface(request) || DCO_NAVIGATION(referrerPath(request)))) {
        event.respondWith(networkFirst(request, () => caches.match(request, { ignoreSearch: true })));
    }
});
