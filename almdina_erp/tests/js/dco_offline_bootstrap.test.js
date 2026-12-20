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
} = {}) {
    const listeners = new Map();
    const jqueryHandlers = new Map();
    const routeHandlers = [];
    const cacheStore = new Map();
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
            csrf_token: "token",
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
        MessageChannel: class {
            constructor() {
                this.port1 = { onmessage: null };
                this.port2 = {};
            }
        },
        fetch: async () => ({ ok: false, status: 503, clone() { return this; }, async text() { return ""; }, async json() { return {}; } }),
        setTimeout: trackedSetTimeout,
        clearTimeout: trackedClearTimeout,
        performance: { getEntriesByType() { return []; } },
    };
    context.self = window;
    context.global = window;
    vm.runInNewContext(routeSource, context, { filename: "dco_offline_route.js" });
    window.AlmdinaDcoOfflineRoute = context.window.AlmdinaDcoOfflineRoute || context.AlmdinaDcoOfflineRoute;
    vm.runInNewContext(bootstrapSource, context, { filename: "dco_offline_bootstrap.js" });
    return {
        window,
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
