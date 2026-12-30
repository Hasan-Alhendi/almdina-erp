const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const routeSource = fs.readFileSync(path.resolve(__dirname, "../../public/js/dco_offline_route.js"), "utf8");
const workerSource = fs.readFileSync(path.resolve(__dirname, "../../www/dco-service-worker.js"), "utf8");

const DESK_HTML = '<html>frappe.boot = {"sitename":"site1.local","user":{"name":"accountant@gmail.com"}};\nfrappe.csrf_token = "secret-token";<script src="/assets/frappe/dist/js/desk.bundle.js"></script></html>';
const DESK_KEY = "/__almdina_dco_desk_document__/site1.local/accountant%40gmail.com";
const LIST_KEY = "/__almdina_dco_list_settings__/site1.local/accountant%40gmail.com";
const PAGE_KEY = "/__almdina_dco_page_doc__/site1.local/accountant%40gmail.com/board-editor";
const META_DCO = "/__almdina_dco_doctype_meta__/site1.local/accountant%40gmail.com/Door%20Cutting%20Order";
const META_DETAIL = "/__almdina_dco_doctype_meta__/site1.local/accountant%40gmail.com/Door%20Cutting%20Order%20Detail";
const META_LIST = "/__almdina_dco_doctype_meta__/site1.local/accountant%40gmail.com/List%20View%20Settings";

function createIndexedDb({ valid = true, ready = true } = {}) {
    const site = "site1.local";
    const user = "accountant@gmail.com";
    const scopeKey = `${encodeURIComponent(site)}::${encodeURIComponent(user)}`;
    const rows = new Map();
    if (valid) {
        const expires = new Date(Date.now() + 86400000).toISOString();
        rows.set("origin::__offline_active_context__", {
            cache_key: "origin::__offline_active_context__",
            offline_active_context: true,
            origin: "http://localhost:8001",
            scope_key: scopeKey,
            access_token: "token",
            expires_at: expires,
        });
        rows.set(`${scopeKey}::__offline_access_context__`, {
            cache_key: `${scopeKey}::__offline_access_context__`,
            offline_context: true,
            origin: "http://localhost:8001",
            scope_key: scopeKey,
            site,
            user,
            access_token: "token",
            expires_at: expires,
            projection_version: 5,
            assets_ready: ready,
            service_worker_ready: ready,
        });
    }
    return {
        databases: async () => [{ name: "almdina_erp_dco_order_cache", version: 5 }],
        open() {
            const req = {};
            queueMicrotask(() => {
                req.result = {
                    objectStoreNames: { contains: (name) => name === "official_order_metadata" },
                    transaction() {
                        return {
                            objectStore() {
                                return {
                                    get(key) {
                                        const getReq = { result: rows.get(key) || undefined };
                                        queueMicrotask(() => getReq.onsuccess && getReq.onsuccess());
                                        return getReq;
                                    },
                                };
                            },
                        };
                    },
                    close() {},
                };
                if (req.onsuccess) req.onsuccess();
            });
            return req;
        },
    };
}

function createHarness({
    online = true,
    status = 200,
    html = DESK_HTML,
    contextValid = true,
    contextReady = true,
    networkDelayMs = 0,
    bodyDelayMs = 0,
} = {}) {
    const fetchCalls = [];
    const handlers = {};
    const store = new Map();
    const cache = {
        async match(request, options = {}) {
            const key = typeof request === "string" ? request : request.url;
            if (store.has(key)) return store.get(key).clone();
            const absolute = key.startsWith("http") ? key : `http://localhost:8001${key}`;
            if (store.has(absolute)) return store.get(absolute).clone();
            if (options.ignoreSearch) {
                const pathname = new URL(absolute, "http://localhost:8001").pathname;
                for (const [cachedKey, response] of store.entries()) {
                    if (new URL(cachedKey, "http://localhost:8001").pathname === pathname) return response.clone();
                }
            }
            return undefined;
        },
        async put(request, response) {
            const key = typeof request === "string" ? request : request.url;
            store.set(key, response);
        },
        async delete(request) {
            const key = typeof request === "string" ? request : request.url;
            return store.delete(key) || store.delete(key.replace("http://localhost:8001", ""));
        },
        async add(url) {
            store.set(url, new Response(`asset:${url}`, { status: 200 }));
        },
        async addAll(urls) {
            for (const url of urls) await this.add(url);
        },
        async keys() {
            return [...store.keys()].map((url) => ({ url: url.startsWith("http") ? url : `http://localhost:8001${url}` }));
        },
    };
    const self = {
        addEventListener(name, callback) { handlers[name] = callback; },
        importScripts() {},
        skipWaiting: async () => {},
        clients: {
            claim: async () => {},
            matchAll: async () => [],
        },
        location: { origin: "http://localhost:8001" },
        navigator: { onLine: online },
    };
    const context = {
        self,
        window: self,
        importScripts() {},
        URL,
        Promise,
        Set,
        Headers,
        Response,
        Date,
        setTimeout,
        clearTimeout,
        indexedDB: createIndexedDb({ valid: contextValid, ready: contextReady }),
        caches: {
            match: (request, options) => cache.match(request, options),
            open: async () => cache,
            keys: async () => ["almdina-dco-shell-v2", "almdina-dco-runtime-v3", "almdina-dco-runtime-v4"],
            delete: async () => true,
        },
        fetch: async (input) => {
            const url = typeof input === "string" ? input : input.url;
            fetchCalls.push(url);
            if (input && typeof input === "object" && input.mode === "navigate") {
                throw new Error("navigate Request must not be re-fetched");
            }
            if (networkDelayMs) await new Promise((resolve) => setTimeout(resolve, networkDelayMs));
            if (!online) throw new Error("offline");
            if (String(url).includes("getdoctype")) {
                const doctype = new URL(url, "http://localhost:8001").searchParams.get("doctype");
                return new Response(JSON.stringify({ docs: [{ name: doctype }], message: doctype }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            if (String(url).includes("get_list_settings")) {
                return new Response(status === 200 ? JSON.stringify({ message: { fields: "[]" } }) : html, {
                    status,
                    headers: { "Content-Type": "application/json" },
                });
            }
            if (String(url).includes("getpage")) {
                return new Response(JSON.stringify({ message: { name: "board-editor", script: "board-editor-page" } }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            const response = new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
            if (bodyDelayMs) {
                const readBody = response.arrayBuffer.bind(response);
                response.arrayBuffer = async () => {
                    await new Promise((resolve) => setTimeout(resolve, bodyDelayMs));
                    return readBody();
                };
            }
            return response;
        },
        location: new URL("http://localhost:8001/"),
    };
    vm.runInNewContext(routeSource, context);
    vm.runInNewContext(workerSource, context);
    return { handlers, store, cache, fetchCalls };
}

async function navigate(harness, pathname) {
    let pending;
    const waits = [];
    await harness.handlers.fetch({
        request: {
            method: "GET",
            mode: "navigate",
            url: `http://localhost:8001${pathname}`,
            referrer: "",
        },
        respondWith(value) { pending = value; },
        waitUntil(value) { waits.push(value); },
    });
    const response = await pending;
    await Promise.all(waits);
    return response;
}

async function cacheDesk(harness, pathname) {
    const waits = [];
    let result;
    await harness.handlers.message({
        data: {
            type: "DCO_CACHE_DESK",
            url: `http://localhost:8001${pathname}`,
            site: "site1.local",
            user: "accountant@gmail.com",
        },
        ports: [{ postMessage(value) { result = value; } }],
        waitUntil(value) { waits.push(value); },
    });
    await Promise.all(waits);
    return result;
}

async function getMeta(harness, doctype, { onlineReferrer = "/desk/almdina-erp/door-cutting-order/view/list" } = {}) {
    let pending;
    const url = `http://localhost:8001/api/method/frappe.desk.form.load.getdoctype?doctype=${encodeURIComponent(doctype)}&with_parent=1&_=123`;
    await harness.handlers.fetch({
        request: {
            method: "GET",
            mode: "cors",
            url,
            referrer: `http://localhost:8001${onlineReferrer}`,
        },
        respondWith(value) { pending = value; },
        waitUntil() {},
    });
    return pending;
}

async function getPage(harness, { method = "GET", url = "http://localhost:8001/api/method/frappe.desk.desk_page.getpage?name=board-editor", body = "" } = {}) {
    let pending;
    const waits = [];
    const request = {
        method,
        mode: "cors",
        url,
        referrer: "http://localhost:8001/app/board-editor/26-00269/CP-2026-00485",
        headers: { get() { return null; } },
        clone() { return this; },
        async text() { return body; },
    };
    await harness.handlers.fetch({
        request,
        respondWith(value) { pending = value; },
        waitUntil(value) { waits.push(value); },
    });
    const response = await pending;
    await Promise.all(waits);
    return response;
}

async function main() {
    const online = createHarness({ online: true });
    await online.handlers.install({ waitUntil(value) { return value; } });
    const live = await navigate(online, "/desk/almdina-erp/door-cutting-order/view/list");
    assert.equal(live.status, 200);
    assert.match(await live.text(), /secret-token/);
    const cachedDesk = online.store.get(DESK_KEY);
    assert.ok(cachedDesk);
    const cachedHtml = await cachedDesk.text();
    assert.match(cachedHtml, /frappe.boot/);
    assert.doesNotMatch(cachedHtml, /secret-token/);
    assert.match(cachedHtml, /frappe.csrf_token = ""/);
    online.store.set(DESK_KEY, new Response(cachedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    const cachedOnline = await navigate(online, "/desk/almdina-erp/door-cutting-order/view/list");
    assert.equal(cachedOnline.status, 200);
    assert.match(await cachedOnline.text(), /frappe.csrf_token = ""/);
    const refreshedDesk = await online.store.get(DESK_KEY).clone().text();
    assert.match(refreshedDesk, /frappe.boot/);
    assert.doesNotMatch(refreshedDesk, /secret-token/);
    let restorePending;
    await online.handlers.fetch({
        request: {
            method: "GET",
            mode: "cors",
            url: "http://localhost:8001/desk/almdina-erp/door-cutting-order/view/list",
            referrer: "http://localhost:8001/desk/almdina-erp/door-cutting-order/view/list",
            headers: { get(name) { return String(name).toLowerCase() === "x-almdina-dco-session-restore" ? "1" : null; } },
        },
        respondWith(value) { restorePending = value; },
        waitUntil() {},
    });
    const restored = await restorePending;
    assert.equal(restored.status, 200);
    assert.match(await restored.text(), /secret-token/);
    const staleShell = createHarness({
        online: true,
        html: `${DESK_HTML}<script src="/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.NEWHASH2.js"></script>`,
    });
    staleShell.store.set(DESK_KEY, new Response(
        `${cachedHtml}<!-- door_cutting_order_form.bundle.OLDHASH1.js -->`,
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
    ));
    const staleNav = await navigate(staleShell, "/desk/almdina-erp/door-cutting-order/view/list");
    assert.equal(staleNav.status, 200);
    assert.match(await staleNav.text(), /OLDHASH1/);
    const updatedShell = await staleShell.store.get(DESK_KEY).clone().text();
    assert.match(updatedShell, /door_cutting_order_form\.bundle\.NEWHASH2\.js/);
    assert.doesNotMatch(updatedShell, /OLDHASH1/);

    const cachedAfterRestore = await online.store.get(DESK_KEY).text();
    assert.match(cachedAfterRestore, /frappe.csrf_token = ""/);
    assert.doesNotMatch(cachedAfterRestore, /secret-token/);
    assert.equal(online.store.has("/__almdina_dco_desk_document__"), false);

    const precache = createHarness({ online: true });
    const precacheResult = await cacheDesk(precache, "/desk/almdina-erp/door-cutting-order/view/list");
    assert.equal(precacheResult.cached, true);
    assert.ok(precache.store.get(DESK_KEY));

    const offline = createHarness({ online: false });
    offline.store.set(DESK_KEY, new Response(cachedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    const list = await navigate(offline, "/desk/almdina-erp/door-cutting-order/view/list");
    const form = await navigate(offline, "/desk/almdina-erp/door-cutting-order/26-00376");
    const editorApp = await navigate(offline, "/app/board-editor/26-00269/CP-2026-00485");
    const editor = await navigate(offline, "/desk/board-editor/26-00269/CP-2026-00485");
    const editorMasar = await navigate(offline, "/desk/almdina-erp/board-editor/26-00269/CP-2026-00485");
    assert.equal(list.status, 200);
    assert.equal(form.status, 200);
    assert.equal(editorApp.status, 302);
    assert.equal(new URL(editorApp.headers.get("Location"), "http://localhost:8001").pathname, "/desk/board-editor/26-00269/CP-2026-00485");
    assert.equal(editor.status, 200);
    assert.equal(editorMasar.status, 200);
    assert.match(await list.text(), /frappe.boot/);
    assert.doesNotMatch(await form.clone().text(), /dco-offline-shell/);
    assert.match(await editor.text(), /frappe.boot/);

    const pageOnline = createHarness({ online: true });
    const livePage = await getPage(pageOnline);
    assert.equal(livePage.status, 200);
    assert.match(await livePage.text(), /board-editor/);
    assert.ok(pageOnline.store.get(PAGE_KEY));

    const pageOffline = createHarness({ online: false });
    pageOffline.store.set(PAGE_KEY, new Response(JSON.stringify({ message: { name: "board-editor", script: "cached-page" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    const cachedPage = await getPage(pageOffline);
    assert.equal(cachedPage.status, 200);
    assert.match(await cachedPage.text(), /cached-page/);

    const pageMissing = createHarness({ online: false });
    const missingPage = await getPage(pageMissing);
    assert.equal(missingPage.status, 503);

    const pagePostBody = createHarness({ online: false });
    pagePostBody.store.set(PAGE_KEY, new Response(JSON.stringify({ message: { name: "board-editor", script: "cached-page-body" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    const cachedPostPage = await getPage(pagePostBody, {
        method: "POST",
        url: "http://localhost:8001/api/method/frappe.desk.desk_page.getpage",
        body: "name=board-editor",
    });
    assert.equal(cachedPostPage.status, 200);
    assert.match(await cachedPostPage.text(), /cached-page-body/);

    const otherUserPage = createHarness({ online: false });
    otherUserPage.store.set(
        "/__almdina_dco_page_doc__/site1.local/Administrator/board-editor",
        new Response(JSON.stringify({ message: { name: "board-editor", script: "other-user-page" } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        }),
    );
    const leakedPage = await getPage(otherUserPage);
    assert.equal(leakedPage.status, 503);
    assert.doesNotMatch(await leakedPage.text(), /other-user-page/);

    const restoreOffline = createHarness({ online: false });
    let restoreOfflinePending;
    await restoreOffline.handlers.fetch({
        request: {
            method: "GET",
            mode: "cors",
            url: "http://localhost:8001/desk/almdina-erp/door-cutting-order/view/list",
            referrer: "http://localhost:8001/desk/almdina-erp/door-cutting-order/view/list",
            headers: { get(name) { return String(name).toLowerCase() === "x-almdina-dco-session-restore" ? "1" : null; } },
        },
        respondWith(value) { restoreOfflinePending = value; },
        waitUntil() {},
    });
    const restoreOfflineResponse = await restoreOfflinePending;
    assert.equal(restoreOfflineResponse.status, 503);

    const deniedContext = createHarness({ online: false, contextValid: false });
    deniedContext.store.set(DESK_KEY, new Response(cachedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    const blocked = await navigate(deniedContext, "/desk/almdina-erp/door-cutting-order/view/list");
    assert.equal(blocked.status, 503);

    let unrelatedHandled = false;
    offline.handlers.fetch({
        request: { method: "GET", mode: "navigate", url: "http://localhost:8001/desk/almdina-erp/customer", referrer: "" },
        respondWith() { unrelatedHandled = true; },
    });
    assert.equal(unrelatedHandled, false);

    const denied = createHarness({ online: true, status: 403, html: "denied" });
    const forbidden = await navigate(denied, "/desk/almdina-erp/door-cutting-order/view/list");
    assert.equal(forbidden.status, 403);
    assert.equal(denied.store.has(DESK_KEY), false);

    const metaOnline = createHarness({ online: true });
    await metaOnline.handlers.message({
        data: { type: "DCO_PRECACHE", assets: [], site: "site1.local", user: "accountant@gmail.com" },
        waitUntil(value) { return value; },
    });
    const liveDetail = await getMeta(metaOnline, "Door Cutting Order Detail");
    assert.equal(liveDetail.status, 200);
    assert.match(await liveDetail.text(), /Door Cutting Order Detail/);
    assert.ok(metaOnline.store.get(META_DETAIL));

    const metaOffline = createHarness({ online: false });
    metaOffline.store.set(META_LIST, new Response(JSON.stringify({ message: "List View Settings" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    metaOffline.store.set(META_DCO, new Response(JSON.stringify({ message: "Door Cutting Order" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    metaOffline.store.set(
        "http://localhost:8001/api/method/frappe.desk.form.load.getdoctype?doctype=List%20View%20Settings&with_parent=1",
        new Response(JSON.stringify({ message: "List View Settings" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
        }),
    );
    await assert.rejects(() => getMeta(metaOffline, "Door Cutting Order Detail"));
    metaOffline.store.set(META_DETAIL, new Response(JSON.stringify({ message: "Door Cutting Order Detail" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    const detailCached = await getMeta(metaOffline, "Door Cutting Order Detail");
    assert.equal(detailCached.status, 200);
    const detailBody = await detailCached.text();
    assert.match(detailBody, /Door Cutting Order Detail/);
    assert.doesNotMatch(detailBody, /List View Settings/);

    const settingsOnline = createHarness({ online: true });
    await settingsOnline.handlers.message({
        data: { type: "DCO_PRECACHE", assets: [], site: "site1.local", user: "accountant@gmail.com" },
        waitUntil(value) { return value; },
    });
    let settingsPending;
    await settingsOnline.handlers.fetch({
        request: {
            method: "POST",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings",
            headers: new Headers(),
            clone() { return this; },
            async text() { return "doctype=Door%20Cutting%20Order"; },
        },
        respondWith(value) { settingsPending = value; },
    });
    const settingsLive = await settingsPending;
    assert.equal(settingsLive.status, 200);
    assert.ok(settingsOnline.store.get(LIST_KEY));

    const settingsOffline = createHarness({ online: false });
    settingsOffline.store.set(LIST_KEY, new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let offlineSettingsPending;
    await settingsOffline.handlers.fetch({
        request: {
            method: "POST",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings",
            headers: new Headers(),
            clone() { return this; },
            async text() { return "doctype=Door%20Cutting%20Order"; },
        },
        respondWith(value) { offlineSettingsPending = value; },
    });
    const settingsCached = await offlineSettingsPending;
    assert.equal(settingsCached.status, 200);
    assert.match(await settingsCached.text(), /fields/);

    const settingsCsrf = createHarness({ online: true, status: 400, html: "CSRFTokenError" });
    settingsCsrf.store.set(LIST_KEY, new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let csrfSettingsPending;
    await settingsCsrf.handlers.fetch({
        request: {
            method: "POST",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings",
            headers: new Headers(),
            clone() { return this; },
            async text() { return "doctype=Door%20Cutting%20Order"; },
        },
        respondWith(value) { csrfSettingsPending = value; },
    });
    const settingsFromCache = await csrfSettingsPending;
    assert.equal(settingsFromCache.status, 200);
    assert.match(await settingsFromCache.text(), /fields/);

    const settingsGetOnline = createHarness({ online: true });
    await settingsGetOnline.handlers.message({
        data: { type: "DCO_PRECACHE", assets: [], site: "site1.local", user: "accountant@gmail.com" },
        waitUntil(value) { return value; },
    });
    let getSettingsPending;
    await settingsGetOnline.handlers.fetch({
        request: {
            method: "GET",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order",
            headers: new Headers(),
            clone() { return this; },
            async text() { return ""; },
        },
        respondWith(value) { getSettingsPending = value; },
    });
    const settingsGetLive = await getSettingsPending;
    assert.equal(settingsGetLive.status, 200);
    assert.ok(settingsGetOnline.store.get(LIST_KEY));
    assert.equal(
        settingsGetOnline.fetchCalls.some((url) => String(url).includes("doctype=Door%20Cutting%20Order")),
        true,
        "GET list settings must reach the network while online",
    );

    const settingsGetOffline = createHarness({ online: false });
    settingsGetOffline.store.set(LIST_KEY, new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let getOfflinePending;
    await settingsGetOffline.handlers.fetch({
        request: {
            method: "GET",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order",
            headers: new Headers(),
            clone() { return this; },
            async text() { return ""; },
        },
        respondWith(value) { getOfflinePending = value; },
    });
    const settingsGetCached = await getOfflinePending;
    assert.equal(settingsGetCached.status, 200);
    assert.match(await settingsGetCached.text(), /fields/);

    const settingsDenied = createHarness({ online: true, status: 403, html: "denied" });
    settingsDenied.store.set(LIST_KEY, new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let deniedSettingsPending;
    await settingsDenied.handlers.fetch({
        request: {
            method: "GET",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order",
            headers: new Headers(),
            clone() { return this; },
            async text() { return ""; },
        },
        respondWith(value) { deniedSettingsPending = value; },
    });
    const settingsDeniedResponse = await deniedSettingsPending;
    assert.equal(settingsDeniedResponse.status, 200, "cached list settings must return immediately when a local copy exists");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(
        settingsDenied.fetchCalls.some((url) => String(url).includes("get_list_settings")),
        true,
        "cached list settings must still revalidate with the server",
    );

    const settingsDeniedNoCache = createHarness({ online: true, status: 403, html: "denied" });
    let deniedNoCachePending;
    await settingsDeniedNoCache.handlers.fetch({
        request: {
            method: "GET",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order",
            headers: new Headers(),
            clone() { return this; },
            async text() { return ""; },
        },
        respondWith(value) { deniedNoCachePending = value; },
        waitUntil() {},
    });
    const settingsDeniedNoCacheResponse = await deniedNoCachePending;
    assert.equal(settingsDeniedNoCacheResponse.status, 403, "explicit access denial must surface when no cached list settings exist");

    const hangingCachedSettings = createHarness({ online: true, networkDelayMs: 5000 });
    hangingCachedSettings.store.set(LIST_KEY, new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let hangingSettingsPending;
    const hangingSettingsStarted = Date.now();
    await hangingCachedSettings.handlers.fetch({
        request: {
            method: "GET",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order",
            headers: new Headers(),
            clone() { return this; },
            async text() { return ""; },
        },
        respondWith(value) { hangingSettingsPending = value; },
        waitUntil() {},
    });
    const hangingSettingsResponse = await hangingSettingsPending;
    assert.equal(hangingSettingsResponse.status, 200);
    assert.ok(Date.now() - hangingSettingsStarted < 1000, "cached list settings must not wait for a hung network fetch");

    const foreignContext = createHarness({ online: false, contextValid: false });
    foreignContext.store.set(LIST_KEY, new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let foreignPending;
    await foreignContext.handlers.fetch({
        request: {
            method: "GET",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order",
            headers: new Headers(),
            clone() { return this; },
            async text() { return ""; },
        },
        respondWith(value) { foreignPending = value; },
    });
    const foreignSettings = await foreignPending;
    assert.equal(foreignSettings.status, 503, "cached list settings require a valid local access context");

    async function getAsset(harness, pathname) {
        let pending;
        await harness.handlers.fetch({
            request: {
                method: "GET",
                mode: "cors",
                url: `http://localhost:8001${pathname}`,
                referrer: "http://localhost:8001/desk/almdina-erp/door-cutting-order/26-00372",
            },
            respondWith(value) { pending = value; },
            waitUntil() {},
        });
        return pending;
    }

    const cachedAsset = createHarness({ online: true });
    cachedAsset.store.set(
        "http://localhost:8001/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.MJJKXEDY.js",
        new Response("cached-form-bundle", { status: 200 }),
    );
    const cachedAssetResponse = await getAsset(
        cachedAsset,
        "/assets/almdina_erp/dist/js/door_cutting_order_form.bundle.MJJKXEDY.js",
    );
    assert.equal(await cachedAssetResponse.text(), "cached-form-bundle");
    assert.equal(cachedAsset.fetchCalls.length, 0, "cached static assets must not wait for the network");

    const versionedAsset = createHarness({ online: true });
    versionedAsset.store.set(
        "http://localhost:8001/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js?v=1",
        new Response("owner-v1", { status: 200 }),
    );
    const versionedHit = await getAsset(
        versionedAsset,
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js?v=2",
    );
    assert.equal(await versionedHit.text(), DESK_HTML);
    assert.equal(versionedAsset.fetchCalls.length, 1, "a different asset revision must load the current network file");

    const mixedAsset = createHarness({ online: true });
    mixedAsset.store.set(
        "http://localhost:8001/assets/app.js?v=1",
        new Response("old-a", { status: 200 }),
    );
    mixedAsset.store.set(
        "http://localhost:8001/assets/app.js?v=2",
        new Response("old-b", { status: 200 }),
    );
    const mixedResponse = await getAsset(mixedAsset, "/assets/app.js?v=3");
    assert.equal(await mixedResponse.text(), DESK_HTML);
    assert.equal(mixedAsset.fetchCalls.length, 1, "ambiguous cached versions must load the current network asset");
    assert.equal(mixedAsset.store.has("http://localhost:8001/assets/app.js?v=1"), true);
    assert.equal(mixedAsset.store.has("http://localhost:8001/assets/app.js?v=2"), true);
    assert.equal(await mixedAsset.store.get("http://localhost:8001/assets/app.js?v=3").text(), DESK_HTML);

    const offlineDynamicAsset = createHarness({ online: false });
    offlineDynamicAsset.store.set(
        "http://localhost:8001/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js?v=1798372455511",
        new Response("cached-document-context", { status: 200 }),
    );
    const offlineDynamicHit = await getAsset(
        offlineDynamicAsset,
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js?v=1798372999999",
    );
    assert.equal(offlineDynamicHit.status, 200);
    assert.equal(await offlineDynamicHit.text(), "cached-document-context");
    await Promise.resolve();
    assert.ok(
        offlineDynamicAsset.fetchCalls.length <= 1,
        "offline Desk cache-busters must reuse the compatible cached asset even if a background revalidate is attempted",
    );

    const offlineCanonicalAsset = createHarness({ online: false });
    offlineCanonicalAsset.store.set(
        "http://localhost:8001/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
        new Response("cached-bootstrap", { status: 200 }),
    );
    const offlineCanonicalHit = await getAsset(
        offlineCanonicalAsset,
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js?v=1798372455616",
    );
    assert.equal(await offlineCanonicalHit.text(), "cached-bootstrap");

    const offlineRevisionMiss = createHarness({ online: false });
    offlineRevisionMiss.store.set(
        "http://localhost:8001/assets/almdina_erp/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js?v=12",
        new Response("old-operational-files", { status: 200 }),
    );
    const offlineRevisionResponse = await getAsset(
        offlineRevisionMiss,
        "/assets/almdina_erp/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js?v=13",
    );
    assert.equal(offlineRevisionResponse.status, 503, "an incompatible explicit asset revision must not be reused");

    const onlineRawAsset = createHarness({ online: true, networkDelayMs: 250 });
    onlineRawAsset.store.set(
        "http://localhost:8001/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js?v=11",
        new Response("stale-raw-asset", { status: 200 }),
    );
    const onlineRawStarted = Date.now();
    const onlineRawResponse = await getAsset(
        onlineRawAsset,
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js?v=11",
    );
    assert.equal(await onlineRawResponse.text(), "stale-raw-asset");
    assert.ok(Date.now() - onlineRawStarted < 150, "a compatible cached raw asset must not wait for a slow network revalidation");
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(onlineRawAsset.fetchCalls.length, 1, "online raw assets must revalidate in the background after the cached copy is served");
    assert.equal(
        await onlineRawAsset.store.get("http://localhost:8001/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js?v=11").text(),
        DESK_HTML,
    );

    const uncachedAsset = createHarness({ online: true });
    const liveAsset = await getAsset(uncachedAsset, "/assets/frappe/dist/js/desk.bundle.JPKD4WHS.js");
    assert.equal(liveAsset.status, 200);
    assert.equal(uncachedAsset.fetchCalls.length, 1);
    assert.ok(uncachedAsset.store.get("http://localhost:8001/assets/frappe/dist/js/desk.bundle.JPKD4WHS.js"));

    const apiOnline = createHarness({ online: true });
    let apiPending;
    await apiOnline.handlers.fetch({
        request: {
            method: "GET",
            mode: "cors",
            url: "http://localhost:8001/api/method/frappe.client.get?doctype=Door%20Cutting%20Order",
            referrer: "http://localhost:8001/desk/almdina-erp/door-cutting-order/26-00372",
        },
        respondWith() { apiPending = true; },
        waitUntil() {},
    });
    assert.equal(apiPending, undefined, "permissioned API requests must stay on the network path");

    const slowDesk = createHarness({ online: true, networkDelayMs: 4500 });
    slowDesk.store.set(DESK_KEY, new Response(cachedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    let slowPending;
    const slowWaits = [];
    await slowDesk.handlers.fetch({
        request: {
            method: "GET",
            mode: "navigate",
            url: "http://localhost:8001/desk/almdina-erp/door-cutting-order/26-00372",
            referrer: "",
        },
        respondWith(value) { slowPending = value; },
        waitUntil(value) { slowWaits.push(value); },
    });
    const slowStarted = Date.now();
    const slowResponse = await slowPending;
    assert.equal(slowResponse.status, 200);
    assert.match(await slowResponse.text(), /frappe.boot/);
    assert.ok(Date.now() - slowStarted < 1000, "cached Desk navigation must not wait for a slow network fetch");
    await Promise.all(slowWaits);

    const slowBody = createHarness({ online: true, bodyDelayMs: 4500 });
    slowBody.store.set(DESK_KEY, new Response(cachedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    let slowBodyPending;
    const slowBodyWaits = [];
    await slowBody.handlers.fetch({
        request: {
            method: "GET",
            mode: "navigate",
            url: "http://localhost:8001/desk/almdina-erp/door-cutting-order/26-00372",
            referrer: "",
        },
        respondWith(value) { slowBodyPending = value; },
        waitUntil(value) { slowBodyWaits.push(value); },
    });
    const slowBodyStarted = Date.now();
    const slowBodyResponse = await slowBodyPending;
    assert.equal(slowBodyResponse.status, 200);
    const slowBodyHtml = await slowBodyResponse.text();
    assert.match(slowBodyHtml, /frappe.boot/);
    assert.doesNotMatch(slowBodyHtml, /secret-token/);
    assert.ok(Date.now() - slowBodyStarted < 1000, "cached Desk navigation must not wait for a slow document body");
    await Promise.all(slowBodyWaits);

    const cachedMeta = createHarness({ online: true, networkDelayMs: 4500 });
    cachedMeta.store.set(META_DCO, new Response(JSON.stringify({ docs: [{ name: "Door Cutting Order" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    const metaStarted = Date.now();
    const metaResponse = await getMeta(cachedMeta, "Door Cutting Order");
    assert.equal(metaResponse.status, 200);
    assert.match(await metaResponse.text(), /Door Cutting Order/);
    assert.ok(Date.now() - metaStarted < 1000, "cached doctype metadata must not wait for a slow network fetch");
    assert.equal(cachedMeta.fetchCalls.length, 1);

    const precacheHarness = createHarness({ online: true });
    precacheHarness.store.set("/assets/already-cached.js", new Response("cached", { status: 200 }));
    await precacheHarness.handlers.message({
        data: {
            type: "DCO_PRECACHE",
            assets: [
                "/assets/already-cached.js",
                "/assets/almdina_erp/cnc_engine/pyodide/pyodide.asm.wasm",
                "/assets/almdina_erp/js/cnc/cnc_local_engine.js?v=cnc-local-1",
                "/assets/new-runtime.js",
            ],
            site: "site1.local",
            user: "accountant@gmail.com",
        },
        waitUntil(value) { return value; },
    });
    assert.equal(precacheHarness.store.has("/assets/almdina_erp/cnc_engine/pyodide/pyodide.asm.wasm"), false);
    assert.equal(precacheHarness.store.has("/assets/almdina_erp/js/cnc/cnc_local_engine.js?v=cnc-local-1"), false);
    assert.equal(await precacheHarness.store.get("/assets/already-cached.js").text(), "cached");
    assert.equal(precacheHarness.store.has("/assets/new-runtime.js"), true);

    console.log("DCO offline worker route behavior passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
