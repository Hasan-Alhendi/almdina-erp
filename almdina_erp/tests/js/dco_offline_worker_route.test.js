const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const routeSource = fs.readFileSync(path.resolve(__dirname, "../../public/js/dco_offline_route.js"), "utf8");
const workerSource = fs.readFileSync(path.resolve(__dirname, "../../www/dco-service-worker.js"), "utf8");

function createHarness({ online = true, status = 200, html = "<html>frappe.boot = {}; frappe.csrf_token = \"secret-token\";</html>" } = {}) {
    const handlers = {};
    const store = new Map();
    const cache = {
        async match(request, options = {}) {
            const key = typeof request === "string" ? request : request.url;
            if (store.has(key)) return store.get(key).clone();
            if (options.ignoreSearch) {
                const pathname = new URL(key, "http://localhost:8001").pathname;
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
        async add(url) {
            store.set(url, new Response(`asset:${url}`, { status: 200 }));
        },
        async addAll(urls) {
            for (const url of urls) await this.add(url);
        },
    };
    const self = {
        addEventListener(name, callback) { handlers[name] = callback; },
        importScripts() {},
        skipWaiting: async () => {},
        clients: { claim: async () => {} },
        location: { origin: "http://localhost:8001" },
    };
    const context = {
        self,
        window: self,
        importScripts() {},
        URL,
        Promise,
        Set,
        Response,
        caches: {
            match: (request, options) => cache.match(request, options),
            open: async () => cache,
            keys: async () => ["almdina-dco-shell-v2", "almdina-dco-runtime-v3"],
            delete: async () => true,
        },
        fetch: async () => {
            if (!online) throw new Error("offline");
            return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
        },
        location: new URL("http://localhost:8001/"),
    };
    vm.runInNewContext(routeSource, context);
    vm.runInNewContext(workerSource, context);
    return { handlers, store, cache };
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

async function main() {
    const online = createHarness({ online: true });
    await online.handlers.install({ waitUntil(value) { return value; } });
    const live = await navigate(online, "/desk/almdina-erp/door-cutting-order");
    assert.equal(live.status, 200);
    assert.match(await live.text(), /secret-token/);
    const cachedDesk = online.store.get("/__almdina_dco_desk_document__");
    assert.ok(cachedDesk);
    const cachedHtml = await cachedDesk.text();
    assert.match(cachedHtml, /frappe.boot/);
    assert.doesNotMatch(cachedHtml, /secret-token/);
    assert.match(cachedHtml, /frappe.csrf_token = ""/);

    const offline = createHarness({ online: false });
    offline.store.set("/__almdina_dco_desk_document__", new Response(cachedHtml, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
    }));
    const list = await navigate(offline, "/desk/almdina-erp/door-cutting-order");
    const form = await navigate(offline, "/desk/almdina-erp/door-cutting-order/26-00376");
    assert.equal(list.status, 200);
    assert.equal(form.status, 200);
    assert.match(await list.text(), /frappe.boot/);
    assert.doesNotMatch(await form.clone().text(), /dco-offline-shell/);

    let unrelatedHandled = false;
    offline.handlers.fetch({
        request: { method: "GET", mode: "navigate", url: "http://localhost:8001/desk/almdina-erp/customer", referrer: "" },
        respondWith() { unrelatedHandled = true; },
    });
    assert.equal(unrelatedHandled, false);

    const denied = createHarness({ online: true, status: 403, html: "denied" });
    const forbidden = await navigate(denied, "/desk/almdina-erp/door-cutting-order");
    assert.equal(forbidden.status, 403);
    assert.equal(denied.store.has("/__almdina_dco_desk_document__"), false);

    const settingsOnline = createHarness({ online: true, html: JSON.stringify({ message: { fields: "[]" } }) });
    let settingsPending;
    await settingsOnline.handlers.fetch({
        request: {
            method: "POST",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings",
            clone() { return this; },
            async text() { return "doctype=Door%20Cutting%20Order"; },
        },
        respondWith(value) { settingsPending = value; },
    });
    const settingsLive = await settingsPending;
    assert.equal(settingsLive.status, 200);
    assert.ok(settingsOnline.store.get("/__almdina_dco_list_settings__"));

    const settingsOffline = createHarness({ online: false });
    settingsOffline.store.set("/__almdina_dco_list_settings__", new Response(JSON.stringify({ message: { fields: "[]" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
    }));
    let offlineSettingsPending;
    await settingsOffline.handlers.fetch({
        request: {
            method: "POST",
            url: "http://localhost:8001/api/method/frappe.desk.listview.get_list_settings",
            clone() { return this; },
            async text() { return "doctype=Door%20Cutting%20Order"; },
        },
        respondWith(value) { offlineSettingsPending = value; },
    });
    const settingsCached = await offlineSettingsPending;
    assert.equal(settingsCached.status, 200);
    assert.match(await settingsCached.text(), /fields/);

    console.log("DCO offline worker route behavior passed");
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
