const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const activeTimers = new Set();
function trackedSetTimeout(callback, delay) {
    const timer = setTimeout(() => {
        activeTimers.delete(timer);
        callback();
    }, delay);
    activeTimers.add(timer);
    return timer;
}
function trackedClearTimeout(timer) {
    activeTimers.delete(timer);
    clearTimeout(timer);
}
function clearTrackedTimers() {
    activeTimers.forEach((timer) => clearTimeout(timer));
    activeTimers.clear();
}

const routeSource = fs.readFileSync(path.resolve(__dirname, "../../public/js/dco_offline_route.js"), "utf8");
const bootstrapSource = fs.readFileSync(path.resolve(__dirname, "../../public/js/dco_offline_bootstrap.js"), "utf8");

function createHarness({
    boot = { sitename: "site1.local", user: { name: "accountant@gmail.com" }, assets_json: {} },
    user = "accountant@gmail.com",
    cacheEnabled = false,
    contextValid = false,
    online = true,
    pathname = "/desk",
    csrfToken = "token",
    restoreHtml = null,
    restoreDelayMs = 0,
    restoreStatus = 200,
    rafDelayMs = 0,
    engineFiles = null,
} = {}) {
    const listeners = new Map();
    const jqueryHandlers = new Map();
    const routeHandlers = [];
    const cacheStore = new Map();
    const fetchCalls = [];
    const sentRequests = [];
    const workerMessages = [];
    class FakeXMLHttpRequest {
        constructor() {
            this.readyState = 0;
            this.status = 0;
            this.listeners = {};
        }
        open(method, url) {
            this.method = method;
            this.url = url;
            this.headers = {};
            this.readyState = 1;
        }
        setRequestHeader(name, value) {
            const key = String(name || "").toLowerCase();
            this.headers[key] = this.headers[key] ? `${this.headers[key]}, ${value}` : String(value);
        }
        send(body) {
            this.body = body;
            this.sent = true;
            this.readyState = 4;
            this.status = 200;
            sentRequests.push(this);
            if (typeof this.onreadystatechange === "function") this.onreadystatechange();
            if (typeof this.onloadend === "function") this.onloadend();
        }
        abort() {
            this.aborted = true;
            if (this.readyState !== 4) this.readyState = 0;
        }
        addEventListener(type, callback) {
            this.listeners[type] = this.listeners[type] || [];
            this.listeners[type].push(callback);
        }
        dispatchEvent(event) {
            const type = event && event.type;
            (this.listeners[type] || []).forEach((callback) => callback(event));
            return true;
        }
    }
    const window = {
        isSecureContext: true,
        location: {
            origin: "http://127.0.0.1:8001",
            href: `http://127.0.0.1:8001${pathname}`,
            pathname,
        },
        frappe: {
            boot,
            session: { user },
            csrf_token: csrfToken,
            router: {
                on(event, callback) { if (event === "change") routeHandlers.push(callback); },
            },
            get_route() { return pathname.includes("door-cutting-order") ? ["List", "Door Cutting Order", "List"] : ["Workspaces"]; },
        },
        almdina: {
            dcoCache: {
                async status() { return { enabled: cacheEnabled }; },
                async offlineContextStatus() {
                    return contextValid
                        ? { valid: true, reason: null }
                        : { valid: false, reason: "offline_context_missing_or_expired" };
                },
                async persistOfflineContext() { return true; },
            },
        },
        addEventListener(name, callback) {
            const list = listeners.get(name) || [];
            list.push(callback);
            listeners.set(name, list);
        },
        setTimeout: trackedSetTimeout,
        clearTimeout: trackedClearTimeout,
        AlmdinaDcoOfflineRoute: null,
        XMLHttpRequest: FakeXMLHttpRequest,
        localStorage: {
            store: new Map(),
            setItem(key, value) { this.store.set(String(key), String(value)); },
            getItem(key) { return this.store.has(String(key)) ? this.store.get(String(key)) : null; },
        },
    };
    window.jQuery = () => ({
        on(name, callback) { jqueryHandlers.set(name, callback); },
    });
    const document = {
        readyState: "complete",
        querySelectorAll() { return []; },
        addEventListener() {},
    };
    const navigator = {
        onLine: online,
        serviceWorker: {
            controller: {
                scriptURL: "/dco-service-worker.js",
                state: "activated",
                postMessage(message, ports) {
                    workerMessages.push(message);
                    if (message && message.type === "DCO_CACHE_DESK" && ports && ports[0] && typeof ports[0].postMessage === "function") {
                        ports[0].postMessage({ type: "DCO_CACHE_DESK_RESULT", cached: true });
                    }
                },
            },
            ready: Promise.resolve(),
            addEventListener() {},
            async register() {
                return {
                    installing: null,
                    waiting: null,
                    active: {
                        state: "activated",
                        postMessage(message, ports) {
                            workerMessages.push(message);
                            if (message && message.type === "DCO_CACHE_DESK" && ports && ports[0] && typeof ports[0].postMessage === "function") {
                                ports[0].postMessage({ type: "DCO_CACHE_DESK_RESULT", cached: true });
                            }
                        },
                    },
                    async update() {},
                };
            },
            async getRegistration() {
                return { active: { state: "activated" } };
            },
        },
    };
    window.navigator = navigator;
    const caches = {
        async open() {
            return {
                async match(key) { return cacheStore.get(String(key)) || null; },
                async put(key, value) { cacheStore.set(String(key), value); },
                async delete(key) { return cacheStore.delete(String(key)); },
                async keys() { return [...cacheStore.keys()].map((url) => ({ url: String(url) })); },
            };
        },
        async match(key) { return cacheStore.get(String(key)) || null; },
    };
    const context = {
        window,
        document,
        navigator,
        caches,
        console,
        URL,
        URLSearchParams,
        Request,
        Response,
        Headers,
        MessageChannel: class {
            constructor() {
                const port1 = { onmessage: null, postMessage(data) { if (typeof port2.onmessage === "function") port2.onmessage({ data }); } };
                const port2 = { onmessage: null, postMessage(data) { if (typeof port1.onmessage === "function") port1.onmessage({ data }); } };
                this.port1 = port1;
                this.port2 = port2;
            }
        },
        XMLHttpRequest: FakeXMLHttpRequest,
        crypto: crypto.webcrypto,
        fetch: async (input, init) => {
            const url = typeof input === "string" ? input : input && input.url;
            const headers = new Headers((init && init.headers) || (input && input.headers) || {});
            fetchCalls.push({
                url,
                method: String((init && init.method) || (input && input.method) || "GET").toUpperCase(),
                headers,
                priority: init && init.priority,
            });
            if (engineFiles && engineFiles[url]) {
                const body = engineFiles[url];
                return new Response(body, { status: 200 });
            }
            if (headers.get("X-Almdina-Dco-Session-Restore") === "1") {
                if (restoreDelayMs) await new Promise((resolve) => setTimeout(resolve, restoreDelayMs));
                const html = restoreHtml == null
                    ? '<html>frappe.boot = {"sitename":"site1.local","user":{"name":"accountant@gmail.com"}};\nfrappe.csrf_token = "live-token";</html>'
                    : restoreHtml;
                return {
                    ok: restoreStatus >= 200 && restoreStatus < 300,
                    status: restoreStatus,
                    clone() { return this; },
                    async text() { return html; },
                    async json() { return {}; },
                };
            }
            return { ok: false, status: 503, clone() { return this; }, async text() { return ""; }, async json() { return {}; } };
        },
        setTimeout: trackedSetTimeout,
        clearTimeout: trackedClearTimeout,
        performance: { getEntriesByType() { return []; } },
        requestAnimationFrame(callback) {
            return trackedSetTimeout(callback, rafDelayMs);
        },
    };
    window.crypto = crypto.webcrypto;
    window.requestAnimationFrame = context.requestAnimationFrame;
    context.self = window;
    context.global = window;
    vm.runInNewContext(routeSource, context, { filename: "dco_offline_route.js" });
    window.AlmdinaDcoOfflineRoute = context.window.AlmdinaDcoOfflineRoute || context.AlmdinaDcoOfflineRoute;
    window.fetch = context.fetch;
    vm.runInNewContext(bootstrapSource, context, { filename: "dco_offline_bootstrap.js" });
    return {
        window,
        fetchCalls,
        sentRequests,
        FakeXMLHttpRequest,
        jqueryHandlers,
        routeHandlers,
        listeners,
        cacheStore,
        workerMessages,
        setCacheEnabled(value) { cacheEnabled = value; },
        setContextValid(value) { contextValid = value; },
        triggerAppReady() { return jqueryHandlers.get("app_ready.almdinaDcoOffline")?.(); },
        triggerRoute() { routeHandlers.forEach((handler) => handler()); },
        triggerOnline() { (listeners.get("online") || []).forEach((handler) => handler()); },
    };
}

test.afterEach(() => {
    clearTrackedTimers();
});

test("bootstrap waits for app_ready before automatic prepare", async () => {
    const harness = createHarness();
    const before = harness.window.AlmdinaDcoOffline.diagnostics();
    assert.equal(before.last_trigger, null);
    assert.equal(before.attempts, 0);
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const after = harness.window.AlmdinaDcoOffline.diagnostics();
    assert.equal(after.last_trigger, "app_ready");
    assert.ok(after.attempts >= 1);
    assert.ok(after.last_reasons.includes("official_cache_not_ready") || after.last_reasons.includes("offline_context_invalid") || after.last_result?.waiting_for === "official_cache_not_ready");
});

test("automatic prepare retries after official cache becomes ready", async () => {
    const harness = createHarness({ cacheEnabled: false, contextValid: false });
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(harness.window.AlmdinaDcoOffline.diagnostics().ready, false);
    harness.setCacheEnabled(true);
    harness.setContextValid(true);
    seedDurableDeskCache(harness);
    harness.window.AlmdinaDcoOffline.diagnostics().board_editor_assets.forEach((asset) => {
        harness.cacheStore.set(asset, new Response("asset", { status: 200 }));
    });
    await harness.window.AlmdinaDcoOffline.ensurePrepared("retry");
    const diagnostics = harness.window.AlmdinaDcoOffline.diagnostics();
    assert.equal(diagnostics.last_trigger, "retry");
    assert.ok(Array.isArray(diagnostics.last_reasons));
});

test("concurrent prepare calls share one in-flight operation", async () => {
    const harness = createHarness({ cacheEnabled: true, contextValid: true });
    seedDurableDeskCache(harness);
    harness.window.AlmdinaDcoOffline.diagnostics().board_editor_assets.forEach((asset) => {
        harness.cacheStore.set(asset, new Response("asset", { status: 200 }));
    });
    const first = harness.window.AlmdinaDcoOffline.prepare();
    const second = harness.window.AlmdinaDcoOffline.prepare();
    assert.equal(first, second);
    await first;
});

test("entering the DCO list retriggers prepare when not ready", async () => {
    const harness = createHarness({
        cacheEnabled: false,
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    harness.triggerRoute();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(harness.window.AlmdinaDcoOffline.diagnostics().last_trigger, "dco_route");
});

test("returning online resumes automatic prepare", async () => {
    const harness = createHarness({ cacheEnabled: false, online: false });
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    harness.triggerOnline();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(harness.window.AlmdinaDcoOffline.diagnostics().last_trigger, "online");
});

test("diagnostics expose automatic prepare failure reasons", async () => {
    const harness = createHarness({ cacheEnabled: false });
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const diagnostics = harness.window.AlmdinaDcoOffline.diagnostics();
    assert.equal(diagnostics.ready, false);
    assert.ok(diagnostics.last_reasons.length > 0);
    assert.equal(typeof diagnostics.last_trigger, "string");
});

test("empty cached CSRF is restored from a live same-origin Desk document", async () => {
    const harness = createHarness({
        csrfToken: "",
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    const restored = await harness.window.AlmdinaDcoOffline.ensureSessionReady();
    assert.equal(restored, true);
    assert.equal(harness.window.frappe.csrf_token, "live-token");
    assert.equal(harness.window.AlmdinaDcoOffline.sessionDiagnostics().ready, true);
    assert.equal(harness.window.localStorage.getItem("csrf_token"), null);
    const restoreCalls = harness.fetchCalls.filter((call) => call.headers.get("X-Almdina-Dco-Session-Restore") === "1");
    assert.equal(restoreCalls.length, 1);
    assert.equal(restoreCalls[0].method, "GET");
});

test("concurrent session restore calls share one in-flight request", async () => {
    const harness = createHarness({
        csrfToken: "",
        restoreDelayMs: 40,
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    const first = harness.window.AlmdinaDcoOffline.ensureSessionReady();
    const second = harness.window.AlmdinaDcoOffline.ensureSessionReady();
    await Promise.all([first, second]);
    const restoreCalls = harness.fetchCalls.filter((call) => call.headers.get("X-Almdina-Dco-Session-Restore") === "1");
    assert.equal(restoreCalls.length, 1);
    assert.equal(harness.window.frappe.csrf_token, "live-token");
});

test("session restore rejects a mismatched user and does not apply the token", async () => {
    const harness = createHarness({
        csrfToken: "",
        restoreHtml: '<html>frappe.boot = {"sitename":"site1.local","user":{"name":"other@example.com"}};\nfrappe.csrf_token = "foreign-token";</html>',
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    const restored = await harness.window.AlmdinaDcoOffline.ensureSessionReady();
    assert.equal(restored, false);
    assert.equal(harness.window.frappe.csrf_token, "");
    assert.equal(harness.window.AlmdinaDcoOffline.sessionDiagnostics().state, "user_changed");
});

test("unsafe same-origin requests wait for CSRF restore and send the live token once", async () => {
    const harness = createHarness({
        csrfToken: "",
        restoreDelayMs: 30,
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.open("POST", "/api/method/frappe.desk.reportview.get");
    xhr.setRequestHeader("X-Frappe-CSRF-Token", "");
    xhr.send("doctype=Door Cutting Order");
    assert.equal(harness.sentRequests.length, 0);
    await harness.window.AlmdinaDcoOffline.ensureSessionReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(harness.sentRequests.length, 1);
    assert.equal(xhr.headers["x-frappe-csrf-token"], "live-token");
    const posted = await harness.window.fetch("/api/method/frappe.client.get_list", {
        method: "POST",
        headers: { "X-Frappe-CSRF-Token": "" },
    });
    assert.equal(posted.status, 503);
    const writeCall = harness.fetchCalls.find((call) => call.method === "POST");
    assert.equal(writeCall.headers.get("X-Frappe-CSRF-Token"), "live-token");
});

test("failed CSRF restore settles unsafe XHR without sending it", async () => {
    const harness = createHarness({
        csrfToken: "",
        restoreStatus: 503,
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    let completed = false;
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.onreadystatechange = () => {
        if (xhr.readyState === 4) completed = true;
    };
    xhr.open("POST", "/api/method/frappe.client.save");
    xhr.send("doc=1");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(harness.sentRequests.length, 0);
    assert.equal(xhr.sent, undefined);
    assert.equal(xhr.readyState, 4);
    assert.equal(xhr.status, 0);
    assert.equal(completed, true);
    assert.equal(harness.window.AlmdinaDcoOffline.sessionDiagnostics().ready, false);

    const read = new harness.FakeXMLHttpRequest();
    read.open("GET", "/api/method/frappe.desk.listview.get_list_settings?doctype=Door%20Cutting%20Order");
    read.send();
    assert.equal(read.sent, true, "GET list settings must bypass the CSRF write gate");

    const pageRead = new harness.FakeXMLHttpRequest();
    pageRead.open("POST", "/api/method/frappe.desk.desk_page.getpage");
    pageRead.send("name=cnc-sheet-settings");
    assert.equal(pageRead.sent, undefined, "POST getpage must not be sent without a CSRF token");
    assert.equal(harness.sentRequests.some((request) => String(request.url).includes("frappe.client.save")), false);
    assert.equal(harness.sentRequests.some((request) => String(request.url).includes("getpage")), false);
});

test("POST getpage waits for CSRF restore and sends the live token once", async () => {
    const harness = createHarness({
        csrfToken: "",
        restoreDelayMs: 30,
        pathname: "/desk",
    });
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.open("POST", "/api/method/frappe.desk.desk_page.getpage");
    xhr.setRequestHeader("X-Frappe-CSRF-Token", "stale-token");
    xhr.send("name=Workspaces");
    assert.equal(harness.sentRequests.length, 0);
    await harness.window.AlmdinaDcoOffline.ensureSessionReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(harness.sentRequests.length, 1);
    assert.equal(xhr.headers["x-frappe-csrf-token"], "live-token");
    assert.equal(String(xhr.headers["x-frappe-csrf-token"]).includes(","), false);

    const posted = await harness.window.fetch("/api/method/frappe.desk.desk_page.getpage", {
        method: "POST",
        headers: { "X-Frappe-CSRF-Token": "" },
        body: "name=cnc-sheet-settings",
    });
    assert.equal(posted.status, 503);
    const pageCalls = harness.fetchCalls.filter((call) => String(call.url).includes("getpage") && call.method === "POST");
    assert.equal(pageCalls.length, 1);
    assert.equal(pageCalls[0].headers.get("X-Frappe-CSRF-Token"), "live-token");
});

test("POST getpage with a live CSRF token is sent once without duplicating the header", async () => {
    const harness = createHarness({
        csrfToken: "token",
        pathname: "/desk/almdina-erp/door-cutting-order/view/list",
    });
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.open("POST", "/api/method/frappe.desk.desk_page.getpage");
    xhr.setRequestHeader("X-Frappe-CSRF-Token", "token");
    xhr.send("name=cnc-order-settings");
    assert.equal(xhr.sent, true);
    assert.equal(xhr.headers["x-frappe-csrf-token"], "token");
    assert.equal(String(xhr.headers["x-frappe-csrf-token"]).includes(","), false);
});

test("offline cached getpage reaches the Service Worker without waiting for CSRF", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        pathname: "/desk/cnc-sheet-settings/DCO-1/5",
        restoreStatus: 503,
    });
    harness.cacheStore.set(
        "/__almdina_dco_page_doc__/site1.local/accountant%40example.com/cnc-sheet-settings",
        new Response(JSON.stringify({ message: { name: "cnc-sheet-settings" } }), { status: 200 }),
    );
    harness.window.caches = {
        async open() {
            return { match: async (key) => harness.cacheStore.get(String(key)) || null };
        },
    };
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.open("POST", "/api/method/frappe.desk.desk_page.getpage");
    xhr.send("name=cnc-sheet-settings");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(xhr.sent, true);
    assert.equal(harness.sentRequests.length, 1);
    assert.equal(harness.window.frappe.csrf_token, "");
});

test("offline fetch getpage with the page name only in the body reaches the Service Worker", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        pathname: "/desk/almdina-erp/board-editor/26-00373/CP-2026-00747",
        restoreStatus: 503,
    });
    const posted = await harness.window.fetch("/api/method/frappe.desk.desk_page.getpage", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "name=board-editor",
    });
    assert.equal(posted.status, 503);
    const pageCalls = harness.fetchCalls.filter((call) => String(call.url).includes("getpage") && call.method === "POST");
    assert.equal(pageCalls.length, 1);
    assert.equal(pageCalls[0].headers.get("X-Frappe-CSRF-Token"), null);
    assert.equal(harness.window.frappe.csrf_token, "");
});

test("offline fetch getpage with the page name in the query string reaches the Service Worker", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        pathname: "/desk/almdina-erp/board-editor/26-00373/CP-2026-00747",
        restoreStatus: 503,
    });
    await harness.window.fetch("/api/method/frappe.desk.desk_page.getpage?name=board-editor", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "name=board-editor",
    });
    const pageCalls = harness.fetchCalls.filter((call) => String(call.url).includes("getpage") && call.method === "POST");
    assert.equal(pageCalls.length, 1);
    assert.equal(pageCalls[0].headers.get("X-Frappe-CSRF-Token"), null);
});

test("offline fetch getpage accepts URLSearchParams and a cloned Request body", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        restoreStatus: 503,
    });
    await harness.window.fetch("/api/method/frappe.desk.desk_page.getpage", {
        method: "POST",
        body: new URLSearchParams({ name: "cnc-order-settings" }),
    });
    const request = new Request("http://127.0.0.1:8001/api/method/frappe.desk.desk_page.getpage", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "name=cnc-sheet-settings",
    });
    await harness.window.fetch(request);
    const pageCalls = harness.fetchCalls.filter((call) => String(call.url).includes("getpage") && call.method === "POST");
    assert.equal(pageCalls.length, 2);
    assert.equal(await request.text(), "name=cnc-sheet-settings");
});

test("offline getpage does not bypass CSRF for unsupported pages or other writes", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        restoreStatus: 503,
    });
    await assert.rejects(
        () => harness.window.fetch("/api/method/frappe.desk.desk_page.getpage", {
            method: "POST",
            body: "name=Workspaces",
        }),
        (error) => error && error.message === "Failed to fetch",
    );
    await assert.rejects(
        () => harness.window.fetch("/api/method/frappe.client.save", {
            method: "POST",
            body: "doc=1",
        }),
        (error) => error && error.message === "Failed to fetch",
    );
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.open("POST", "/api/method/frappe.desk.desk_page.getpage");
    xhr.send("name=Workspaces");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(xhr.sent, undefined);
    assert.equal(harness.fetchCalls.some((call) => String(call.url).includes("getpage") && call.method === "POST"), false);
    assert.equal(harness.sentRequests.length, 0);
});

test("offline XHR getpage with a query-string name still reaches the Service Worker", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        restoreStatus: 503,
    });
    const xhr = new harness.FakeXMLHttpRequest();
    xhr.open("POST", "/api/method/frappe.desk.desk_page.getpage?name=board-editor");
    xhr.send("");
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(xhr.sent, true);
});

test("first offline board-editor open hydrates the cached page and uses native pageview.show", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        pathname: "/desk/board-editor/26-00379/CP-2026-00769",
        restoreStatus: 503,
    });
    const showCalls = [];
    harness.window.locals = { DocType: {}, Page: {} };
    harness.window.frappe.pages = {};
    harness.window.frappe.get_route = () => ["board-editor", "26-00379", "CP-2026-00769"];
    harness.window.frappe.model = {
        sync(payload) {
            (payload.docs || []).forEach((doc) => {
                if (doc.doctype === "DocType" || doc.name === "Page" && doc.fields) {
                    harness.window.locals.DocType.Page = doc;
                }
                if (doc.doctype === "Page" || doc.page_name || doc.script) {
                    harness.window.locals.Page[doc.name] = doc;
                }
            });
        },
        init_doctype(meta) {
            harness.window.locals.DocType[meta.name] = meta;
        },
    };
    harness.window.frappe.views = {
        pageview: {
            show(name) {
                showCalls.push(name);
                if (harness.window.locals.DocType.Page && harness.window.locals.Page[name]?.script) {
                    harness.window.frappe.pages[name] = { name };
                }
            },
        },
    };
    harness.cacheStore.set(
        "/__almdina_dco_doctype_meta__/site1.local/accountant%40gmail.com/Page",
        new Response(JSON.stringify({ docs: [{ name: "Page", doctype: "DocType", fields: [] }] }), { status: 200 }),
    );
    harness.cacheStore.set(
        "/__almdina_dco_page_doc__/site1.local/accountant%40gmail.com/board-editor",
        new Response(JSON.stringify({
            docs: [{ name: "board-editor", doctype: "Page", script: "frappe.pages['board-editor'] = {};" }],
        }), { status: 200 }),
    );
    harness.window.localStorage.setItem("_page:board-editor", "must-not-be-required");
    harness.triggerAppReady();
    for (let i = 0; i < 20 && !harness.window.frappe.pages["board-editor"]; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(Boolean(harness.window.frappe.pages["board-editor"]), true);
    assert.deepEqual(showCalls, ["board-editor"]);
    harness.triggerRoute();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(showCalls, ["board-editor"], "a registered editor must not be shown again");
});

function cncFetches(harness) {
    return harness.fetchCalls.filter((call) => String(call.url || "").includes("/cnc_engine/")
        || String(call.url || "").includes("/js/cnc/cnc_local_engine"));
}

function seedDurableDeskCache(harness) {
    const route = harness.window.AlmdinaDcoOfflineRoute;
    const site = "site1.local";
    const user = "accountant@gmail.com";
    harness.cacheStore.set("/assets/almdina_erp/js/dco_offline_route.js", new Response("route", { status: 200 }));
    harness.cacheStore.set(route.deskDocumentKey(site, user), new Response("desk", { status: 200 }));
    harness.cacheStore.set(route.listSettingsKey(site, user), new Response("{}", { status: 200 }));
    ["Door Cutting Order", "Door Cutting Order Detail", "List View Settings", "Page"].forEach((doctype) => {
        harness.cacheStore.set(route.doctypeMetaKey(site, user, doctype), new Response("{}", { status: 200 }));
    });
}

async function sha256Hex(text) {
    const digest = await crypto.webcrypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

test("durable readiness inspection does not download CNC engine files", async () => {
    const harness = createHarness({ cacheEnabled: true, contextValid: true, rafDelayMs: 40 });
    seedDurableDeskCache(harness);
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(cncFetches(harness).length, 0);
    const diagnostics = harness.window.AlmdinaDcoOffline.diagnostics();
    assert.equal(diagnostics.ready, true);
    assert.equal(diagnostics.engine_storage_ready, false);
});

test("CNC engine prepare starts in the background only after the current UI is interactive", async () => {
    const manifest = {
        engine_version: "cnc-local-1",
        files: [{ path: "application/__init__.py", sha256: await sha256Hex("print(1)") }],
    };
    const engineFiles = {
        "/assets/almdina_erp/cnc_engine/manifest.json": JSON.stringify(manifest),
        "/assets/almdina_erp/cnc_engine/python/almdina_erp/almdina_erp/application/__init__.py": "print(1)",
    };
    const harness = createHarness({
        cacheEnabled: true,
        contextValid: true,
        rafDelayMs: 40,
        engineFiles,
    });
    seedDurableDeskCache(harness);
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(cncFetches(harness).length, 0, "CNC downloads must not start before the UI interactive gate");
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.ok(cncFetches(harness).length > 0, "CNC engine prepare must start automatically after the UI is interactive");
    assert.equal(cncFetches(harness)[0].priority, "low");
});

test("primary precache excludes CNC engine assets discovered at runtime", async () => {
    const harness = createHarness({ cacheEnabled: true, contextValid: true, rafDelayMs: 40 });
    harness.window.performance = {
        getEntriesByType() {
            return [{ name: "http://127.0.0.1:8001/assets/almdina_erp/cnc_engine/pyodide/pyodide.asm.wasm" }];
        },
    };
    seedDurableDeskCache(harness);
    harness.window.AlmdinaDcoOffline.diagnostics().board_editor_assets.forEach((asset) => {
        harness.cacheStore.set(asset, new Response("asset", { status: 200 }));
    });
    await harness.window.AlmdinaDcoOffline.prepare();
    const precache = harness.workerMessages.find((message) => message && message.type === "DCO_PRECACHE");
    assert.ok(precache, "primary prepare must still post DCO_PRECACHE");
    assert.equal((precache.assets || []).some((asset) => String(asset).includes("/cnc_engine/")), false);
    assert.equal((precache.assets || []).some((asset) => String(asset).includes("cnc_local_engine")), false);
});

test("opening CNC operational pages boosts engine download priority immediately", async () => {
    const manifest = {
        engine_version: "cnc-local-1",
        files: [{ path: "application/__init__.py", sha256: await sha256Hex("print(1)") }],
    };
    const harness = createHarness({
        cacheEnabled: true,
        contextValid: true,
        rafDelayMs: 80,
        pathname: "/desk/cnc-sheet-settings/DCO-1/5",
        engineFiles: {
            "/assets/almdina_erp/cnc_engine/manifest.json": JSON.stringify(manifest),
            "/assets/almdina_erp/cnc_engine/python/almdina_erp/almdina_erp/application/__init__.py": "print(1)",
        },
    });
    harness.window.frappe.get_route = () => ["cnc-sheet-settings", "DCO-1", "5"];
    seedDurableDeskCache(harness);
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.ok(cncFetches(harness).length > 0, "opening CNC settings must start engine downloads immediately");
    assert.equal(harness.window.AlmdinaDcoOffline.diagnostics().engine_priority, "high");
    assert.equal(cncFetches(harness)[0].priority, "high");
});

test("cached engine files with a matching SHA-256 are not downloaded again", async () => {
    const body = "print(1)";
    const sha256 = await sha256Hex(body);
    const manifest = {
        engine_version: "cnc-local-1",
        files: [{ path: "application/__init__.py", sha256 }],
    };
    const pythonUrl = "/assets/almdina_erp/cnc_engine/python/almdina_erp/almdina_erp/application/__init__.py";
    const harness = createHarness({
        cacheEnabled: true,
        contextValid: true,
        rafDelayMs: 0,
        engineFiles: {
            "/assets/almdina_erp/cnc_engine/manifest.json": JSON.stringify(manifest),
            [pythonUrl]: body,
        },
    });
    seedDurableDeskCache(harness);
    harness.cacheStore.set("/assets/almdina_erp/cnc_engine/manifest.json", new Response(JSON.stringify(manifest), { status: 200 }));
    harness.cacheStore.set(pythonUrl, new Response(body, { status: 200 }));
    harness.window.AlmdinaDcoOffline.operationalFilesAssets().forEach((asset) => {
        if (!harness.cacheStore.has(asset)) harness.cacheStore.set(asset, new Response("asset", { status: 200 }));
    });
    ["cnc-sheet-settings", "cnc-order-settings"].forEach((pageName) => {
        harness.cacheStore.set(
            harness.window.AlmdinaDcoOfflineRoute.pageDocKey("site1.local", "accountant@gmail.com", pageName),
            new Response("{}", { status: 200 }),
        );
    });
    await harness.window.AlmdinaDcoOffline.prioritizeEnginePrepare();
    assert.equal(harness.fetchCalls.some((call) => call.url === pythonUrl), false);
    assert.equal(harness.fetchCalls.some((call) => call.url === "/assets/almdina_erp/cnc_engine/manifest.json"), false);
    assert.equal(harness.window.AlmdinaDcoOffline.diagnostics().engine_storage_ready, true);
});

test("returning online resumes CNC engine prepare without requiring a prior operational-files visit", async () => {
    const manifest = {
        engine_version: "cnc-local-1",
        files: [{ path: "application/__init__.py", sha256: await sha256Hex("print(1)") }],
    };
    const harness = createHarness({
        cacheEnabled: true,
        contextValid: true,
        online: false,
        rafDelayMs: 0,
        engineFiles: {
            "/assets/almdina_erp/cnc_engine/manifest.json": JSON.stringify(manifest),
            "/assets/almdina_erp/cnc_engine/python/almdina_erp/almdina_erp/application/__init__.py": "print(1)",
        },
    });
    seedDurableDeskCache(harness);
    harness.triggerAppReady();
    await new Promise((resolve) => setTimeout(resolve, 40));
    harness.window.navigator.onLine = true;
    harness.triggerOnline();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.ok(cncFetches(harness).length > 0);
});
