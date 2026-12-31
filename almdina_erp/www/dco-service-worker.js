importScripts("/assets/almdina_erp/js/dco_offline_route.js?v=9");

const CACHE_VERSION = "v4";
const RUNTIME_CACHE = `almdina-dco-runtime-${CACHE_VERSION}`;
const CACHE_DB_NAME = "almdina_erp_dco_order_cache";
const META_STORE = "official_order_metadata";
const OFFLINE_CONTEXT_NAME = "__offline_access_context__";
const OFFLINE_ACTIVE_CONTEXT_NAME = "__offline_active_context__";
const PROJECTION_VERSION = 5;
const DOCTYPE_META_PATH = "/api/method/frappe.desk.form.load.getdoctype";
const LIST_SETTINGS_PATH = "/api/method/frappe.desk.listview.get_list_settings";
const META_DOCTYPES = Object.freeze([
    "Door Cutting Order",
    "Door Cutting Order Detail",
    "List View Settings",
    "Page",
]);
const PRECACHE = ["/assets/almdina_erp/js/dco_offline_route.js?v=9"];
const GETPAGE_PATH = "/api/method/frappe.desk.desk_page.getpage";

function isCncEngineAsset(url) {
    const value = String(url || "");
    return value.includes("/cnc_engine/")
        || value.includes("/js/cnc/cnc_local_engine.js")
        || value.includes("/js/cnc/cnc_local_engine_worker.js");
}

async function cachePrecacheUrl(cache, url) {
    if (!url || isCncEngineAsset(url)) return;
    if (await cache.match(url)) return;
    await cache.add(url);
}

let runtimeScope = null;

const routeApi = () => self.AlmdinaDcoOfflineRoute || {};
const DCO_NAVIGATION = (pathname) => Boolean(routeApi().isDcoPath?.(pathname));
const OFFLINE_DESK_NAVIGATION = (pathname) => Boolean(
    routeApi().isOfflineDeskPath?.(pathname) || routeApi().isDcoPath?.(pathname),
);

const SESSION_RESTORE_HEADER = "X-Almdina-Dco-Session-Restore";

function isSameOrigin(url) {
    return url.origin === self.location.origin;
}

function isSessionRestoreRequest(request) {
    try {
        return request.headers.get(SESSION_RESTORE_HEADER) === "1";
    } catch (_) {
        return false;
    }
}

function isAssetRequest(url) {
    return isSameOrigin(url) && url.pathname.startsWith("/assets/");
}

function isDoctypeMetaRequest(url) {
    return isSameOrigin(url) && url.pathname === DOCTYPE_META_PATH;
}

function isListSettingsRequest(url) {
    return isSameOrigin(url) && url.pathname === LIST_SETTINGS_PATH;
}

function isGetpageRequest(url) {
    return isSameOrigin(url) && url.pathname === GETPAGE_PATH;
}

function isExplicitAccessDenial(response) {
    return Boolean(response && (response.status === 401 || response.status === 403));
}

function requestDoctype(url) {
    return String(url.searchParams.get("doctype") || "").trim();
}

function isDcoMetaDoctype(doctype) {
    return META_DOCTYPES.includes(doctype);
}

function referrerPath(request) {
    try {
        return request.referrer ? new URL(request.referrer).pathname : "";
    } catch (_) {
        return "";
    }
}

function fromDcoSurface(request) {
    return OFFLINE_DESK_NAVIGATION(referrerPath(request));
}

function sanitizeDeskHtml(html) {
    return String(html || "").replace(
        /frappe\.csrf_token\s*=\s*(["']).*?\1/,
        'frappe.csrf_token = ""',
    );
}

function parseBoot(html) {
    const marker = "frappe.boot = ";
    const start = String(html || "").indexOf(marker);
    if (start < 0) return null;
    const jsonStart = start + marker.length;
    if (html[jsonStart] !== "{") return null;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let index = jsonStart; index < html.length; index += 1) {
        const character = html[index];
        if (inString) {
            if (escape) escape = false;
            else if (character === "\\") escape = true;
            else if (character === "\"") inString = false;
            continue;
        }
        if (character === "\"") inString = true;
        else if (character === "{") depth += 1;
        else if (character === "}") {
            depth -= 1;
            if (depth === 0) {
                try { return JSON.parse(html.slice(jsonStart, index + 1)); }
                catch (_) { return null; }
            }
        }
    }
    return null;
}

function deskBundleSignature(html) {
    const source = String(html || "");
    const form = source.match(/door_cutting_order_form\.bundle\.[A-Z0-9]+\.js/);
    const globalBundle = source.match(/almdina_global\.bundle\.[A-Z0-9]+\.js/);
    return `${form ? form[0] : ""}|${globalBundle ? globalBundle[0] : ""}`;
}

function deskIdentity(html) {
    const boot = parseBoot(html);
    const site = String(boot?.sitename || boot?.site || boot?.site_name || "").trim();
    const userValue = boot?.user;
    const user = String((userValue && userValue.name) || userValue || "").trim();
    if (!site || !user || user === "Guest") return null;
    return { site, user };
}

function identitiesMatch(left, right) {
    return Boolean(
        left && right
        && left.site === right.site
        && left.user === right.user,
    );
}

function isCacheableDeskResponse(response) {
    if (!response || !response.ok) return false;
    const type = String(response.headers.get("content-type") || "");
    return type.includes("text/html");
}

function offlineDenied(message) {
    return new Response(message, {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
}

function offlineDeskUnavailable(message) {
    const text = String(message || "Desk document is not prepared for offline use.");
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Desk unavailable</title></head><body style="font-family:sans-serif;padding:24px;"><p>${text}</p><p><button type="button" onclick="location.reload()">Retry</button></p></body></html>`;
    return new Response(html, {
        status: 503,
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
}

function requestValue(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function openExistingCacheDb() {
    if (typeof indexedDB === "undefined") return null;
    if (typeof indexedDB.databases === "function") {
        try {
            const databases = await indexedDB.databases();
            if (!databases.some((database) => database && database.name === CACHE_DB_NAME)) return null;
        } catch (_) {
            return null;
        }
    }
    return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        let openRequest;
        try {
            openRequest = indexedDB.open(CACHE_DB_NAME);
        } catch (_) {
            finish(null);
            return;
        }
        openRequest.onupgradeneeded = () => {
            try { openRequest.transaction.abort(); } catch (_) { /* fail closed without creating stores */ }
            finish(null);
        };
        openRequest.onsuccess = () => {
            if (settled) {
                try { openRequest.result.close(); } catch (_) { /* ignore */ }
                return;
            }
            finish(openRequest.result);
        };
        openRequest.onerror = () => finish(null);
    });
}

async function openExistingCacheDbSafe() {
    const db = await openExistingCacheDb();
    if (db) return db;
    if (typeof indexedDB === "undefined") return null;
    return new Promise((resolve) => {
        let settled = false;
        const finish = (value) => {
            if (settled) return;
            settled = true;
            resolve(value);
        };
        let openRequest;
        try { openRequest = indexedDB.open(CACHE_DB_NAME); }
        catch (_) { finish(null); return; }
        openRequest.onupgradeneeded = () => {
            try { openRequest.transaction.abort(); } catch (_) { /* do not create a new cache database */ }
            finish(null);
        };
        openRequest.onsuccess = () => {
            if (settled) {
                try { openRequest.result.close(); } catch (_) { /* ignore */ }
                return;
            }
            finish(openRequest.result);
        };
        openRequest.onerror = () => finish(null);
    });
}

async function readOfflineIdentity({ requireReady = false } = {}) {
    const db = await openExistingCacheDbSafe();
    if (!db) return null;
    try {
        if (!db.objectStoreNames.contains(META_STORE)) return null;
        const store = db.transaction(META_STORE, "readonly").objectStore(META_STORE);
        const active = await requestValue(store.get(`origin::${OFFLINE_ACTIVE_CONTEXT_NAME}`));
        if (!active || active.offline_active_context !== true) return null;
        if (active.origin !== self.location.origin) return null;
        if (!(Date.parse(active.expires_at || "") > Date.now())) return null;
        const row = await requestValue(store.get(`${active.scope_key}::${OFFLINE_CONTEXT_NAME}`));
        if (!row || row.offline_context !== true) return null;
        if (row.origin !== active.origin || row.scope_key !== active.scope_key) return null;
        if (row.access_token !== active.access_token) return null;
        if (!(Date.parse(row.expires_at || "") > Date.now())) return null;
        if (Number(row.projection_version) !== PROJECTION_VERSION) return null;
        const site = String(row.site || "").trim();
        const user = String(row.user || "").trim();
        if (!site || !user || user === "Guest") return null;
        if (requireReady && (row.assets_ready !== true || row.service_worker_ready !== true)) return null;
        return {
            site,
            user,
            scope_key: row.scope_key,
            origin: row.origin,
            assets_ready: row.assets_ready === true,
            service_worker_ready: row.service_worker_ready === true,
        };
    } catch (_) {
        return null;
    } finally {
        try { db.close(); } catch (_) { /* ignore */ }
    }
}

async function currentScope() {
    if (runtimeScope?.site && runtimeScope?.user && runtimeScope.user !== "Guest") return runtimeScope;
    return readOfflineIdentity({ requireReady: false });
}

function rememberScope(data) {
    const site = String(data?.site || "").trim();
    const user = String(data?.user || "").trim();
    if (!site || !user || user === "Guest") return;
    runtimeScope = { site, user };
}

async function cacheSanitizedDesk(response, expected) {
    const html = await response.clone().text();
    cacheSanitizedDesk.shellChanged = false;
    if (!html.includes("frappe.boot")) return false;
    const identity = deskIdentity(html);
    if (!identity) return false;
    if (expected && !identitiesMatch(identity, expected)) return false;
    const scope = expected || await currentScope() || identity;
    if (!identitiesMatch(identity, scope)) return false;
    const sanitized = new Response(sanitizeDeskHtml(html), {
        status: 200,
        statusText: "OK",
        headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Almdina-Dco-Desk-Document": "1",
            "X-Almdina-Dco-Site": identity.site,
            "X-Almdina-Dco-User": identity.user,
        },
    });
    const cache = await caches.open(RUNTIME_CACHE);
    const key = routeApi().deskDocumentKey(identity.site, identity.user);
    const previous = await cache.match(key);
    const previousHtml = previous ? await previous.clone().text() : "";
    await cache.put(key, sanitized);
    cacheSanitizedDesk.shellChanged = Boolean(
        previousHtml && deskBundleSignature(previousHtml) !== deskBundleSignature(html),
    );
    return true;
}

async function cacheDeskFromUrl(url, expected) {
    let parsed;
    try { parsed = new URL(url, self.location.origin); }
    catch (_) { return false; }
    if (!isSameOrigin(parsed) || !OFFLINE_DESK_NAVIGATION(parsed.pathname)) return false;
    const response = await fetch(parsed.href, { credentials: "include", cache: "no-store" });
    if (response.status === 401 || response.status === 403) return false;
    if (!isCacheableDeskResponse(response)) return false;
    return cacheSanitizedDesk(response, expected);
}

async function matchScopedDesk(context) {
    if (!context) return null;
    const cache = await caches.open(RUNTIME_CACHE);
    const cached = await cache.match(routeApi().deskDocumentKey(context.site, context.user));
    if (!cached) return null;
    const html = await cached.clone().text();
    if (!html.includes("frappe.boot") || !html.includes("/assets/")) return null;
    const identity = deskIdentity(html);
    if (!identitiesMatch(identity, context)) return null;
    return cached;
}

async function bufferDeskResponse(response) {
    // fetch() resolves when headers arrive. On a weak link the Desk HTML body
    // can still take tens of seconds, so the navigation budget must cover the
    // complete document before the network response is treated as ready.
    const body = await response.arrayBuffer();
    return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
    });
}

async function matchAsset(request) {
    const entry = await matchAssetEntry(request);
    return entry ? entry.response : null;
}

async function matchAssetEntry(request) {
    const cache = await caches.open(RUNTIME_CACHE);
    const exact = await cache.match(request);
    if (exact) return { response: exact, url: request.url };
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/assets/")) return null;
    const cachedUrls = [];
    const cachedByHref = new Map();
    for (const cachedRequest of await cache.keys()) {
        const href = cachedRequest && cachedRequest.url ? cachedRequest.url : String(cachedRequest || "");
        cachedUrls.push(href);
        cachedByHref.set(href, cachedRequest);
    }
    const selected = typeof routeApi().selectCompatibleCachedAssetUrl === "function"
        ? routeApi().selectCompatibleCachedAssetUrl(request.url, cachedUrls, self.location.origin)
        : "";
    if (!selected) return null;
    const matchedRequest = cachedByHref.get(selected) || selected;
    const response = await cache.match(matchedRequest);
    return response ? { response, url: selected } : null;
}

function shouldRevalidateAssetOnline(request) {
    try {
        const url = new URL(request.url);
        if (typeof routeApi().isContentHashedAssetPath === "function") {
            return !routeApi().isContentHashedAssetPath(url.pathname);
        }
        return !/\.bundle\.[A-Za-z0-9_-]+\.(js|css)$/i.test(url.pathname);
    } catch (_) {
        return true;
    }
}

async function storeCurrentAsset(request, response) {
    if (!response || !response.ok) return;
    const cache = await caches.open(RUNTIME_CACHE);
    // Keep the requested URL for the current tab, and also store the canonical
    // identity URL so a later Desk load with a new Date.now()/build token can
    // reuse the same content revision. Do not delete another explicit ?v=
    // revision: an already controlled tab may still be executing that file.
    await cache.put(request, response.clone());
    const canonical = typeof routeApi().canonicalAssetUrl === "function"
        ? routeApi().canonicalAssetUrl(request.url, self.location.origin)
        : "";
    if (canonical && canonical !== request.url) {
        try { await cache.put(canonical, response.clone()); } catch (_) { /* the requested URL remains usable */ }
    }
}

const assetRevalidateFlights = new Map();

function assetRevalidateKey(request) {
    try {
        const canonical = typeof routeApi().canonicalAssetUrl === "function"
            ? routeApi().canonicalAssetUrl(request.url, self.location.origin)
            : "";
        return canonical || request.url;
    } catch (_) {
        return request.url;
    }
}

function revalidateAssetInBackground(request, event) {
    if (!shouldRevalidateAssetOnline(request)) return;
    const key = assetRevalidateKey(request);
    let flight = assetRevalidateFlights.get(key);
    if (!flight) {
        flight = fetch(request).then(async (response) => {
            try { await storeCurrentAsset(request, response.clone()); } catch (_) { /* keep serving the compatible cached revision */ }
            return response;
        }).catch(() => null).finally(() => {
            if (assetRevalidateFlights.get(key) === flight) assetRevalidateFlights.delete(key);
        });
        assetRevalidateFlights.set(key, flight);
    }
    if (event && typeof event.waitUntil === "function") event.waitUntil(flight);
}

async function cacheFirstAsset(request, event) {
    // Compatible prepared assets must paint immediately. A slow or stalled
    // network must not delay Desk, the order list, or a locally stored order.
    // Unhashed files still revalidate in the background so a published revision
    // replaces the cached copy on the next load without mixing explicit ?v=
    // identities. API requests never enter this path.
    const cached = await matchAssetEntry(request);
    if (cached && cached.response) {
        revalidateAssetInBackground(request, event);
        return cached.response;
    }
    try {
        const response = await fetch(request);
        try { await storeCurrentAsset(request, response.clone()); } catch (_) { /* keep the live asset response */ }
        return response;
    } catch (_) {
        const fallback = await matchAssetEntry(request);
        if (fallback && fallback.response) return fallback.response;
        return offlineDenied("This asset is not prepared for offline use.");
    }
}

async function cacheDoctypeMeta(request, response) {
    if (!response || !response.ok) return;
    const url = new URL(request.url);
    const doctype = requestDoctype(url);
    if (!doctype) return;
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.put(request, response.clone());
    const scope = await currentScope();
    if (!scope) return;
    await cache.put(routeApi().doctypeMetaKey(scope.site, scope.user, doctype), response.clone());
}

async function matchDoctypeMeta(request) {
    const context = await readOfflineIdentity({ requireReady: false });
    if (!context) return null;
    const url = new URL(request.url);
    const doctype = requestDoctype(url);
    if (!doctype) return null;
    const cache = await caches.open(RUNTIME_CACHE);
    const scoped = await cache.match(routeApi().doctypeMetaKey(context.site, context.user, doctype));
    if (scoped) return scoped;
    const exact = await cache.match(request);
    if (exact) return exact;
    const keys = await cache.keys();
    for (const cachedRequest of keys) {
        let cachedUrl;
        try { cachedUrl = new URL(cachedRequest.url); }
        catch (_) { continue; }
        if (cachedUrl.pathname !== DOCTYPE_META_PATH) continue;
        if (requestDoctype(cachedUrl) !== doctype) continue;
        const cached = await cache.match(cachedRequest);
        if (cached) return cached;
    }
    return null;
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
    rememberScope(event.data);
    if (event.data?.type === "SKIP_WAITING") {
        event.waitUntil(self.skipWaiting());
        return;
    }
    if (event.data?.type === "DCO_PRECACHE") {
        const assets = Array.isArray(event.data.assets) ? event.data.assets : [];
        event.waitUntil(
            caches.open(RUNTIME_CACHE).then((cache) => Promise.allSettled(
                [...new Set([...PRECACHE, ...assets])].map((url) => cachePrecacheUrl(cache, url)),
            )),
        );
        return;
    }
    if (event.data?.type !== "DCO_CACHE_DESK") return;
    const port = event.ports && event.ports[0];
    event.waitUntil((async () => {
        let cached = false;
        try {
            cached = await cacheDeskFromUrl(event.data.url, {
                site: String(event.data.site || "").trim(),
                user: String(event.data.user || "").trim(),
            });
        } catch (_) {
            cached = false;
        }
        if (port) port.postMessage({ type: "DCO_CACHE_DESK_RESULT", cached });
    })());
});

async function listSettingsDoctype(request) {
    const url = new URL(request.url);
    const fromQuery = String(url.searchParams.get("doctype") || "").trim();
    if (fromQuery) return fromQuery;
    if (String(request.method || "GET").toUpperCase() !== "POST") return "";
    const body = await request.clone().text();
    try {
        return String(new URLSearchParams(body).get("doctype") || "").trim();
    } catch (_) {
        return /Door(?:\+|%20| )Cutting(?:\+|%20| )Order/.test(body) ? "Door Cutting Order" : "";
    }
}

async function cacheListSettings(response) {
    const cache = await caches.open(RUNTIME_CACHE);
    const scope = await currentScope();
    if (!scope) return;
    await cache.put(routeApi().listSettingsKey(scope.site, scope.user), response.clone());
}

async function fetchLiveListSettings(request) {
    const method = String(request.method || "GET").toUpperCase();
    if (method === "GET") {
        return fetch(request, { credentials: "include", cache: "no-store" });
    }
    const body = await request.clone().text();
    const headers = new Headers(request.headers || {});
    headers.delete("content-length");
    return fetch(request.url, {
        method: "POST",
        headers,
        body,
        credentials: "include",
        cache: "no-store",
    });
}

async function notifyListSettingsDenied(status) {
    const windows = await self.clients.matchAll({ type: "window" });
    windows.forEach((client) => {
        client.postMessage({
            type: "DCO_DESK_ACCESS_DENIED",
            status,
        });
    });
}

async function revalidateListSettings(request) {
    try {
        const response = await fetchLiveListSettings(request);
        if (isExplicitAccessDenial(response)) {
            await notifyListSettingsDenied(response.status);
            return response;
        }
        if (response && response.ok) {
            try { await cacheListSettings(response); } catch (_) { /* keep the previously stored settings */ }
        }
        return response;
    } catch (_) {
        return null;
    }
}

async function handleListSettings(request, event) {
    const doctype = await listSettingsDoctype(request);
    if (doctype !== "Door Cutting Order") {
        return fetch(request.clone());
    }
    const cached = await cachedListSettings();
    if (cached) {
        // Local settings must not wait for a hung get_list_settings round-trip.
        // Revalidate in the background and fail closed if the server later denies access.
        const revalidate = revalidateListSettings(request.clone());
        if (event && typeof event.waitUntil === "function") event.waitUntil(revalidate);
        return cached;
    }
    try {
        const response = await fetchLiveListSettings(request);
        if (isExplicitAccessDenial(response)) return response;
        if (response && response.ok) {
            try { await cacheListSettings(response); } catch (_) { /* keep the live list settings response */ }
            return response;
        }
        return response;
    } catch (_) {
        return offlineDenied("Door Cutting Order list settings are not available for this offline session.");
    }
}

async function cachedListSettings() {
    const context = await readOfflineIdentity({ requireReady: false });
    if (!context) return null;
    return caches.match(routeApi().listSettingsKey(context.site, context.user));
}

async function getpageName(request) {
    const url = new URL(request.url);
    const fromQuery = String(url.searchParams.get("name") || "").trim();
    if (fromQuery) return fromQuery;
    if (String(request.method || "GET").toUpperCase() !== "POST") return "";
    const body = await request.clone().text();
    try {
        return String(new URLSearchParams(body).get("name") || "").trim();
    } catch (_) {
        const match = /(?:^|&)name=([^&]+)/.exec(body);
        return match ? decodeURIComponent(match[1]) : "";
    }
}

function isOfflinePageName(pageName) {
    if (routeApi().isOfflinePageName) return routeApi().isOfflinePageName(pageName);
    return pageName === "board-editor" || pageName === "cnc-sheet-settings" || pageName === "cnc-order-settings";
}

async function cacheGetpage(response, pageName) {
    if (!response || !response.ok || !isOfflinePageName(pageName)) return;
    const cache = await caches.open(RUNTIME_CACHE);
    const scope = await currentScope();
    if (!scope || !routeApi().pageDocKey) return;
    await cache.put(routeApi().pageDocKey(scope.site, scope.user, pageName), response.clone());
}

async function cachedGetpage(pageName) {
    const context = await readOfflineIdentity({ requireReady: false });
    if (!context || !isOfflinePageName(pageName) || !routeApi().pageDocKey) return null;
    return caches.match(routeApi().pageDocKey(context.site, context.user, pageName));
}

async function handleGetpage(request, event) {
    const pageName = await getpageName(request);
    if (!isOfflinePageName(pageName)) return fetch(request.clone());
    const cached = await cachedGetpage(pageName);
    const live = (async () => {
        const method = String(request.method || "GET").toUpperCase();
        let response;
        if (method === "GET") {
            response = await fetch(request, { credentials: "include", cache: "no-store" });
        } else {
            const body = await request.clone().text();
            const headers = new Headers(request.headers || {});
            headers.delete("content-length");
            response = await fetch(request.url, {
                method: "POST",
                headers,
                body,
                credentials: "include",
                cache: "no-store",
            });
        }
        if (isExplicitAccessDenial(response)) {
            const windows = await self.clients.matchAll({ type: "window" });
            windows.forEach((client) => {
                client.postMessage({ type: "DCO_DESK_ACCESS_DENIED", status: response.status });
            });
            return response;
        }
        if (response && response.ok) {
            try { await cacheGetpage(response, pageName); } catch (_) { /* keep the live page document */ }
        }
        return response;
    })();
    if (cached) {
        if (event && typeof event.waitUntil === "function") event.waitUntil(live.catch(() => {}));
        return cached;
    }
    try {
        return await live;
    } catch (_) {
        return offlineDenied("Desk page document is not prepared for offline use.");
    }
}

self.addEventListener("fetch", (event) => {
    const request = event.request;
    const url = new URL(request.url);

    if (request.method === "POST") {
        if (isListSettingsRequest(url)) {
            event.respondWith(handleListSettings(request, event));
            return;
        }
        if (isGetpageRequest(url)) {
            event.respondWith(handleGetpage(request, event));
        }
        return;
    }

    if (request.method !== "GET") return;

    if (isListSettingsRequest(url)) {
        event.respondWith(handleListSettings(request, event));
        return;
    }

    if (isGetpageRequest(url)) {
        event.respondWith(handleGetpage(request, event));
        return;
    }

    if (isSessionRestoreRequest(request)) {
        event.respondWith(
            fetch(request, { cache: "no-store", credentials: "include" }).catch(() => (
                new Response("", { status: 503, statusText: "Offline session restore unavailable" })
            )),
        );
        return;
    }

    if (request.mode === "navigate" && OFFLINE_DESK_NAVIGATION(url.pathname)) {
        event.respondWith((async () => {
            // Frappe v16 Desk lives under /desk. Online, /app/board-editor is a
            // 301 to /desk/board-editor. Serving cached Desk HTML at /app leaves
            // the client router on a website path and paints "page app not found".
            if (
                url.pathname.startsWith("/app/board-editor/")
                && routeApi().boardEditorDeskPath
            ) {
                const deskPath = routeApi().boardEditorDeskPath(url.pathname);
                if (deskPath) {
                    return Response.redirect(`${url.origin}${deskPath}${url.search}`, 302);
                }
            }
            if (
                (url.pathname.startsWith("/app/cnc-sheet-settings/")
                    || url.pathname.startsWith("/app/cnc-order-settings/"))
                && routeApi().operationalDeskPath
            ) {
                const deskPath = routeApi().operationalDeskPath(url.pathname);
                if (deskPath) {
                    return Response.redirect(`${url.origin}${deskPath}${url.search}`, 302);
                }
            }
            // Fetch the document URL, not the navigate Request. Re-fetching the
            // navigate request can re-enter this handler and rewrite the cached
            // shell with the same stale HTML, which keeps old hashed bundles alive.
            const networkResult = fetch(request.url, { credentials: "include", cache: "no-store" }).then(async (response) => {
                if (response.status === 401 || response.status === 403) {
                    return { kind: "denied", response };
                }
                const buffered = await bufferDeskResponse(response);
                let shellChanged = false;
                if (isCacheableDeskResponse(buffered)) {
                    try {
                        await cacheSanitizedDesk(buffered.clone());
                        shellChanged = cacheSanitizedDesk.shellChanged === true;
                    } catch (_) { /* keep the live Desk response even if cache write fails */ }
                }
                return { kind: "network", response: buffered, shellChanged };
            }).catch((error) => ({ kind: "error", error }));

            const context = await readOfflineIdentity({ requireReady: false });
            const cached = context ? await matchScopedDesk(context) : null;
            if (cached) {
                event.waitUntil(networkResult.then(async (settled) => {
                    if (settled.kind === "denied") {
                        try {
                            const cache = await caches.open(RUNTIME_CACHE);
                            await cache.delete(routeApi().deskDocumentKey(context.site, context.user));
                        } catch (_) { /* denial still fails closed on the next navigation */ }
                        const windows = await self.clients.matchAll({ type: "window" });
                        windows.forEach((client) => {
                            client.postMessage({
                                type: "DCO_DESK_ACCESS_DENIED",
                                status: settled.response.status,
                            });
                        });
                        return;
                    }
                    if (settled.kind === "network" && settled.shellChanged) {
                        const windows = await self.clients.matchAll({ type: "window" });
                        windows.forEach((client) => {
                            client.postMessage({ type: "DCO_DESK_SHELL_UPDATED" });
                        });
                    }
                }).catch(() => {}));
                return cached;
            }

            const DESK_NETWORK_BUDGET_MS = 4000;
            const winner = await Promise.race([
                networkResult,
                new Promise((resolve) => setTimeout(() => resolve({ kind: "timeout" }), DESK_NETWORK_BUDGET_MS)),
            ]);
            if (winner.kind === "denied" || winner.kind === "network") return winner.response;
            const settled = winner.kind === "timeout" ? await networkResult : winner;
            if (settled.kind === "denied" || settled.kind === "network") return settled.response;
            return offlineDeskUnavailable("Desk document is not prepared for offline use.");
        })());
        return;
    }

    if (isAssetRequest(url)) {
        event.respondWith(cacheFirstAsset(request, event));
        return;
    }

    if (isDoctypeMetaRequest(url) && (
        fromDcoSurface(request)
        || OFFLINE_DESK_NAVIGATION(referrerPath(request))
        || isDcoMetaDoctype(requestDoctype(url))
    )) {
        event.respondWith((async () => {
            const cached = await matchDoctypeMeta(request);
            const network = fetch(request).then(async (response) => {
                if (response && response.ok) {
                    try { await cacheDoctypeMeta(request, response); } catch (_) { /* keep the live metadata response */ }
                }
                return response;
            });
            if (cached) {
                event.waitUntil(network.catch(() => {}));
                return cached;
            }
            try {
                return await network;
            } catch (error) {
                const fallback = await matchDoctypeMeta(request);
                if (fallback) return fallback;
                throw error;
            }
        })());
    }
});
