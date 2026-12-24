const assert = require("node:assert/strict");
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
    getpageStatus = 503,
    getpagePayload = null,
    getpageHang = false,
} = {}) {
    const listeners = new Map();
    const jqueryHandlers = new Map();
    const routeHandlers = [];
    const cacheStore = new Map();
    const fetchCalls = [];
    const sentRequests = [];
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
        caches: null,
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
        body: { innerHTML: "" },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        addEventListener() {},
    };
    const navigator = {
        onLine: online,
        serviceWorker: {
            controller: { scriptURL: "/dco-service-worker.js", state: "activated" },
            ready: Promise.resolve(),
            addEventListener() {},
            async register() {
                return {
                    installing: null,
                    waiting: null,
                    active: { state: "activated", postMessage() {} },
                    async update() {},
                };
            },
            async getRegistration() {
                return { active: { state: "activated" } };
            },
        },
    };
    const caches = {
        async open() {
            return {
                async match(key) { return cacheStore.get(String(key)) || null; },
                async put(key, value) { cacheStore.set(String(key), value); },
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
        Response,
        Headers,
        AbortController,
        MessageChannel: class {
            constructor() {
                this.port1 = { onmessage: null };
                this.port2 = {};
            }
        },
        XMLHttpRequest: FakeXMLHttpRequest,
        fetch: async (input, init) => {
            const url = typeof input === "string" ? input : input && input.url;
            const headers = new Headers((init && init.headers) || (input && input.headers) || {});
            fetchCalls.push({ url, method: String((init && init.method) || "GET").toUpperCase(), headers });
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
            if (String(url || "").includes("frappe.desk.desk_page.getpage")) {
                if (getpageHang) {
                    await new Promise((_, reject) => {
                        const signal = init && init.signal;
                        if (signal) {
                            if (signal.aborted) {
                                reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
                                return;
                            }
                            signal.addEventListener("abort", () => {
                                reject(Object.assign(new Error("Aborted"), { name: "AbortError" }));
                            });
                        }
                    });
                }
                const payload = getpagePayload || { docs: [] };
                return {
                    ok: getpageStatus >= 200 && getpageStatus < 300,
                    status: getpageStatus,
                    clone() { return this; },
                    async text() { return JSON.stringify(payload); },
                    async json() { return payload; },
                };
            }
            return { ok: false, status: 503, clone() { return this; }, async text() { return ""; }, async json() { return {}; } };
        },
        setTimeout: trackedSetTimeout,
        clearTimeout: trackedClearTimeout,
        performance: { getEntriesByType() { return []; } },
    };
    context.self = window;
    context.global = window;
    vm.runInNewContext(routeSource, context, { filename: "dco_offline_route.js" });
    window.AlmdinaDcoOfflineRoute = context.window.AlmdinaDcoOfflineRoute || context.AlmdinaDcoOfflineRoute;
    window.fetch = context.fetch;
    window.caches = caches;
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
    await harness.window.AlmdinaDcoOffline.ensurePrepared("retry");
    const diagnostics = harness.window.AlmdinaDcoOffline.diagnostics();
    assert.equal(diagnostics.last_trigger, "retry");
    assert.ok(Array.isArray(diagnostics.last_reasons));
});

test("concurrent prepare calls share one in-flight operation", async () => {
    const harness = createHarness({ cacheEnabled: true, contextValid: true });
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
});

test("board editor getpage GET bypasses the CSRF write gate when the token is missing", async () => {
    const harness = createHarness({
        csrfToken: "",
        restoreStatus: 503,
        pathname: "/desk/almdina-erp/board-editor/26-00374/CP-2026-00752",
    });
    const read = new harness.FakeXMLHttpRequest();
    read.open("GET", "/api/method/frappe.desk.desk_page.getpage?name=board-editor");
    read.send();
    assert.equal(read.sent, true, "GET board editor page document must not wait for CSRF");

    const write = new harness.FakeXMLHttpRequest();
    write.open("POST", "/api/method/frappe.desk.desk_page.getpage");
    write.send("name=board-editor");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(harness.sentRequests.includes(write), false, "POST getpage stays behind the CSRF write gate");
    assert.equal(write.sent, undefined);
});

test("bootstrap restores the board editor page through GET and local cache", () => {
    assert.match(bootstrapSource, /installBoardEditorPageLoader/);
    assert.match(bootstrapSource, /getpage\?name=board-editor/);
    assert.match(bootstrapSource, /readCachedBoardEditorPage/);
    assert.match(bootstrapSource, /BOARD_EDITOR_GETPAGE_URL/);
    assert.doesNotMatch(bootstrapSource, /if \(!routeApi\?\.pageDocKey \|\| !csrfReady\(\)\) return false;/);
});

function boardEditorPagePayload() {
    return {
        docs: [{
            name: "board-editor",
            doctype: "Page",
            script: "frappe.pages['board-editor'].on_page_load = function() {};",
        }],
    };
}

function attachBoardEditorRuntime(harness) {
    harness.window.locals = { Page: {} };
    harness.window.frappe.model = {
        sync(docs) {
            (docs || []).forEach((doc) => {
                harness.window.locals.Page[doc.name] = doc;
            });
        },
    };
    harness.window.frappe.views = {
        pageview: {
            with_page(name, callback) {
                if (typeof callback === "function") callback();
            },
        },
    };
}

test("offline board editor page restore uses cache and does not wait for CSRF", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        restoreStatus: 503,
        pathname: "/desk/almdina-erp/board-editor/26-00374/CP-2026-00752",
    });
    attachBoardEditorRuntime(harness);
    const key = harness.window.AlmdinaDcoOfflineRoute.pageDocKey("site1.local", "accountant@gmail.com", "board-editor");
    harness.cacheStore.set(key, {
        ok: true,
        async json() { return boardEditorPagePayload(); },
    });
    let loaded = false;
    await harness.window.AlmdinaDcoOffline.loadBoardEditorPage(() => { loaded = true; });
    assert.equal(loaded, true);
    assert.equal(harness.window.locals.Page["board-editor"].name, "board-editor");
    assert.equal(harness.fetchCalls.some((call) => call.method === "POST"), false);
    assert.equal(harness.window.AlmdinaDcoOffline.sessionDiagnostics().csrf_present, false);
});

test("online board editor page denial does not fall back to the cached document", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: true,
        getpageStatus: 403,
        pathname: "/desk/almdina-erp/board-editor/26-00374/CP-2026-00752",
    });
    attachBoardEditorRuntime(harness);
    const key = harness.window.AlmdinaDcoOfflineRoute.pageDocKey("site1.local", "accountant@gmail.com", "board-editor");
    harness.cacheStore.set(key, {
        ok: true,
        async json() { return boardEditorPagePayload(); },
    });
    let result = null;
    await harness.window.AlmdinaDcoOffline.loadBoardEditorPage((payload) => { result = payload || true; });
    assert.equal(harness.window.locals.Page["board-editor"], undefined);
    assert.equal(result && result["403"], 1);
    const getpageCalls = harness.fetchCalls.filter((call) => String(call.url).includes("getpage"));
    assert.equal(getpageCalls.length, 1);
    assert.equal(getpageCalls[0].method, "GET");
});

test("hung online getpage falls back to the cached board editor page", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: true,
        getpageHang: true,
        pathname: "/desk/almdina-erp/board-editor/26-00374/CP-2026-00752",
    });
    attachBoardEditorRuntime(harness);
    const key = harness.window.AlmdinaDcoOfflineRoute.pageDocKey("site1.local", "accountant@gmail.com", "board-editor");
    harness.cacheStore.set(key, {
        ok: true,
        async json() { return boardEditorPagePayload(); },
    });
    let loaded = false;
    await harness.window.AlmdinaDcoOffline.loadBoardEditorPage(() => { loaded = true; });
    assert.equal(loaded, true);
    assert.equal(harness.window.locals.Page["board-editor"].name, "board-editor");
});

test("missing board editor page document shows a recoverable error", async () => {
    const harness = createHarness({
        csrfToken: "",
        online: false,
        pathname: "/desk/almdina-erp/board-editor/26-00374/CP-2026-00752",
    });
    attachBoardEditorRuntime(harness);
    let result = null;
    await harness.window.AlmdinaDcoOffline.loadBoardEditorPage((payload) => { result = payload || true; });
    assert.equal(harness.window.locals.Page["board-editor"], undefined);
    assert.equal(result && result.exc, 1);
});
