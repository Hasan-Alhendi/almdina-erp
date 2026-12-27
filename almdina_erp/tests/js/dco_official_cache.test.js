const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/official_cache/door_cutting_order_cache.js"),
    "utf8",
);

class FakeRequest {
    constructor() { this.result = undefined; this.error = null; this.onsuccess = null; this.onerror = null; }
    succeed(value) { this.result = value; queueMicrotask(() => this.onsuccess && this.onsuccess({ target: this })); }
    fail(error) { this.error = error; queueMicrotask(() => this.onerror && this.onerror({ target: this })); }
}

class FakeStore {
    constructor(tx, data, keyPath) { this.tx = tx; this.data = data; this.keyPath = keyPath; this.indexNames = { contains: () => false }; }
    _request(fn) {
        const request = new FakeRequest();
        this.tx.pending += 1;
        try { request.succeed(fn()); } catch (error) { request.fail(error); }
        queueMicrotask(() => { this.tx.pending -= 1; });
        return request;
    }
    get(key) { return this._request(() => this.data.get(key)); }
    put(value) { return this._request(() => { this.data.set(value[this.keyPath], structuredClone(value)); return value; }); }
    delete(key) { return this._request(() => { this.data.delete(key); return undefined; }); }
    getAll() { return this._request(() => [...this.data.values()].map((row) => structuredClone(row))); }
    index(name) {
        return { getAll: (value) => this._request(() => [...this.data.values()].filter((row) => row[name] === value).map((row) => structuredClone(row))) };
    }
    createIndex() {}
}

class FakeTransaction {
    constructor(db, names) { this.db = db; this.names = names; this.pending = 0; this.oncomplete = null; this.onerror = null; this.onabort = null; if (names.length) setTimeout(() => this._complete(), 0); }
    objectStore(name) { return new FakeStore(this, this.db.stores.get(name), this.db.keyPaths.get(name)); }
    _complete() { if (this.pending === 0 && this.oncomplete) this.oncomplete(); else setTimeout(() => this._complete(), 0); }
    abort() {}
}

class FakeDb {
    constructor(version, stores = new Map()) { this.version = version; this.stores = stores; this.keyPaths = new Map([...stores.keys()].map((name) => [name, "cache_key"])); this.objectStoreNames = { contains: (name) => this.stores.has(name) }; }
    createObjectStore(name, options) { this.stores.set(name, new Map()); this.keyPaths.set(name, options.keyPath); return new FakeStore({ pending: 0 }, this.stores.get(name), options.keyPath); }
    deleteObjectStore(name) { this.stores.delete(name); this.keyPaths.delete(name); }
    transaction(names) { return new FakeTransaction(this, names); }
    close() {}
}

function fakeIndexedDb(seedVersion = 0, seed = {}) {
    const stores = new Map();
    if (seedVersion === 2) stores.set("official_orders", new Map([["site::A", { cache_key: "site::A", name: "A", payload: { total_cost_usd: 99 } }]]));
    Object.entries(seed).forEach(([name, rows]) => stores.set(name, new Map(rows.map((row) => [row.cache_key, structuredClone(row)]))));
    const db = new FakeDb(seedVersion, stores);
    return { db, open(_name, version) {
        const request = new FakeRequest();
        queueMicrotask(() => {
            request.result = db;
            if (version > db.version) {
                request.oldVersion = db.version;
                db.version = version;
                request.transaction = new FakeTransaction(db, []);
                request.onupgradeneeded && request.onupgradeneeded({ target: request, oldVersion: request.oldVersion });
            }
            request.onsuccess && request.onsuccess({ target: request });
        });
        return request;
    } };
}

function sharedLocalStorage(seed = {}) {
    const values = new Map(Object.entries(seed));
    const subscribers = new Set();
    return {
        getItem(key) { return values.get(key) || null; },
        setItem(key, value) {
            const oldValue = values.get(key) || null;
            values.set(key, String(value));
            subscribers.forEach((callback) => callback({ key, oldValue, newValue: String(value) }));
        },
        removeItem(key) {
            const oldValue = values.get(key) || null;
            values.delete(key);
            subscribers.forEach((callback) => callback({ key, oldValue, newValue: null }));
        },
        subscribe(callback) { subscribers.add(callback); },
    };
}

function load({ indexedDB = null, calls = {}, onRealtime = null, route = [], boot = { sitename: "site1.local" }, user = "user@example.com", storageEntries = {}, sharedStorage = null, online = true, fetch = undefined } = {}) {
    const listeners = new Map();
    const storage = sharedStorage || new Map(Object.entries(storageEntries));
    const realtimeHandlers = new Map();
    const lifecycleHandlers = new Map();
    const callLog = [];
    const window = {
        almdina: {},
        __ALMDINA_DCO_CACHE_ENABLED__: false,
        addEventListener(name, callback) {
            listeners.set(name, callback);
            if (name === "storage" && sharedStorage && sharedStorage.subscribe) sharedStorage.subscribe(callback);
        },
        removeEventListener() {},
        localStorage: {
            getItem(key) { return storage.getItem ? storage.getItem(key) : (storage.get(key) || null); },
            setItem(key, value) { storage.setItem ? storage.setItem(key, String(value)) : storage.set(key, String(value)); },
            removeItem(key) { storage.removeItem ? storage.removeItem(key) : storage.delete(key); },
        },
        frappe: {
            boot, session: { user },
            get_route() { return route; },
            call({ method, args, callback, error }) {
                callLog.push(method);
                Promise.resolve().then(() => {
                    const key = method.split(".").pop();
                    if (calls[key]) return calls[key](args || {});
                    return [];
                }).then((message) => callback({ message })).catch(error);
            },
            realtime: { on(name, callback) { realtimeHandlers.set(name, callback); }, off() {} },
            router: { on() {}, off() {} },
        },
    };
    window.jQuery = () => ({ on(name, callback) { lifecycleHandlers.set(name, callback); }, off(name) { lifecycleHandlers.delete(name); } });
    window.indexedDB = indexedDB;
    const context = {
        window,
        fetch,
        Uint8Array,
        navigator: { onLine: online },
        document: { hidden: true, addEventListener() {}, removeEventListener() {} },
        TextEncoder,
        setTimeout() { return 1; },
        clearTimeout() {},
        setInterval() { return 1; },
        clearInterval() {},
        CustomEvent: class CustomEvent {},
    };
    vm.runInNewContext(source, context, { filename: "door_cutting_order_cache.js" });
    if (onRealtime) onRealtime((message) => realtimeHandlers.get("list_update")?.(message));
    return { cache: window.almdina.dcoCache, db: indexedDB && indexedDB.db, window, callLog, triggerAppReady() { return lifecycleHandlers.get("app_ready.almdinaDcoCache")?.(); } };
}

test("official cache stays inert and status is read-only while disabled", async () => {
    const { cache } = load();
    const status = await cache.status();
    assert.equal(status.enabled, false);
    assert.equal(status.current_tab_leader, false);
    assert.equal(status.coordinator, "disabled");
    assert.equal(status.storage_state, "disabled_not_read");
    assert.equal(status.cached_orders, 0);
});

test("app_ready after boot restores the saved site/user activation exactly once", async () => {
    const scopeKey = "site1.local::Administrator";
    const names = Array.from({ length: 100 }, (_, index) => `DCO-${index + 1}`);
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: names.map((name) => ({ cache_key: `${scopeKey}::${name}`, scope_key: scopeKey, name, payload_present: true, projection_version: 5, server_modified: "2026-12-15 10:00:00", payload_size_bytes: 10, cached_at: "2026-12-15T10:00:00.000Z", invalidation_generation: 0, pending_refresh: false, freshness_state: "fresh", permission_fingerprint: "fp" })),
        official_order_payloads: names.map((name) => ({ cache_key: `${scopeKey}::${name}`, payload: { name, modified: "2026-12-15 10:00:00", cache_revision: 1 } })),
        official_order_invalidations: [],
    });
    const boot = {};
    let versionCalls = 0;
    const { cache, window, triggerAppReady } = load({
        indexedDB, boot, user: "",
        storageEntries: { [`almdina:dco-cache-enabled:${scopeKey}`]: "1" },
        calls: {
            check_order_cache_versions: ({ local_versions }) => {
                versionCalls += 1;
                return { unchanged: local_versions.map((row) => row.name), changed: [], unavailable: [], permission_fingerprint: "fp", projection_version: 5 };
            },
        },
    });
    assert.equal((await cache.status()).enabled, false);
    boot.sitename = "site1.local";
    window.frappe.session.user = "Administrator";
    await triggerAppReady();
    const restored = await cache.status();
    assert.equal(restored.enabled, true);
    assert.equal(restored.cached_orders, 100);
    assert.equal(restored.metrics.fetched_orders, 0);
    assert.equal((await cache.inspect("DCO-1")).payload_present, true);
    await triggerAppReady();
    assert.equal(versionCalls, 1);
    await cache.syncNow();
    await cache.syncNow();
    assert.equal(versionCalls, 3);
    assert.equal((await cache.status()).metrics.fetched_orders, 0);
});

test("explicit maintenance disable is isolated by site and user", async () => {
    const indexedDB = fakeIndexedDb();
    const { cache, triggerAppReady } = load({
        indexedDB,
        boot: { sitename: "site1.local" },
        user: "Other User",
        storageEntries: {
            "almdina:dco-cache-enabled:site1.local::Administrator": "1",
            "almdina:dco-cache-disabled:site1.local::Other%20User": "1",
        },
    });
    await triggerAppReady();
    const status = await cache.status();
    assert.equal(status.enabled, false);
    assert.equal(status.metrics.http_requests, 0);
    assert.equal(status.coordinator, "disabled");
});

test("app_ready automatically enables a fresh authenticated scope without a legacy flag", async () => {
    const { cache, triggerAppReady } = load({ indexedDB: fakeIndexedDb(4), calls: {
        get_order_cache_candidates: () => [],
    } });
    assert.equal((await cache.status()).enabled, false);
    await triggerAppReady();
    assert.equal((await cache.status()).enabled, true);
});

test("automatic cache activation enables form-open exactly once", async () => {
    const { cache, triggerAppReady } = load({ indexedDB: fakeIndexedDb(4), calls: {
        get_order_cache_candidates: () => [],
    } });
    const configurations = [];
    cache.registerFormOpen({
        configure(options) {
            configurations.push(options);
            return Promise.resolve({ enabled: true });
        },
        isExplicitlyDisabled() { return false; },
    });
    await triggerAppReady();
    await triggerAppReady();
    assert.equal(configurations.length, 1);
    assert.equal(configurations[0].enabled, true);
    assert.equal(configurations[0].fromCache, true);
    assert.equal(configurations[0].syncCache, false);
});

test("version 2 official payload store is discarded during version 3 upgrade", async () => {
    const indexedDB = fakeIndexedDb(2);
    const { cache, db } = load({ indexedDB });
    await cache.configure({ enabled: true });
    assert.equal(db.stores.has("official_orders"), false);
    assert.equal((await cache.list()).length, 0);
});

test("version 3 devices discard a leftover legacy combined store", async () => {
    const indexedDB = fakeIndexedDb(3, {
        official_orders: [{ cache_key: "site::A", name: "A", payload: { total_cost_usd: 99 } }],
        official_order_metadata: [],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    const { cache, db } = load({ indexedDB });
    await cache.configure({ enabled: true });
    assert.equal(db.stores.has("official_orders"), false);
    assert.equal((await cache.list()).length, 0);
});

test("an initial official fetch stores metadata and payload", async () => {
    const indexedDB = fakeIndexedDb();
    const { cache, db } = load({
        indexedDB,
        calls: {
            get_order_cache_candidates: () => [{ name: "DCO-1" }],
            get_order_cache_batch: () => ({ orders: [{ name: "DCO-1", modified: "2026-12-15 10:00:00", cache_revision: 1 }], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }),
        },
    });
    const status = await cache.configure({ enabled: true });
    const row = await cache.inspect("DCO-1");
    assert.equal(status.cached_orders, 1);
    assert.equal(row.payload_present, true);
    assert.equal(row.pending_refresh, false);
    assert.equal(row.freshness_state, "fresh");
    assert.equal(status.metrics.rejected_old_responses, 0);
    assert.equal(db.stores.get("official_order_metadata").has(row.cache_key), true);
    assert.equal(db.stores.get("official_order_payloads").has(row.cache_key), true);
});

test("one hundred candidates are stored in batches of five", async () => {
    const names = Array.from({ length: 100 }, (_, index) => `DCO-${index + 1}`);
    const indexedDB = fakeIndexedDb();
    const batchSizes = [];
    const { cache } = load({
        indexedDB,
        calls: {
            get_order_cache_candidates: () => names.map((name) => ({ name })),
            get_order_cache_batch: ({ order_names }) => {
                batchSizes.push(order_names.length);
                return { orders: order_names.map((name) => ({ name, modified: "2026-12-15 10:00:00", cache_revision: 1 })), unavailable: [], permission_fingerprint: "fp", projection_version: 5 };
            },
        },
    });
    const status = await cache.configure({ enabled: true });
    assert.equal(status.cached_orders, 100);
    assert.deepEqual(batchSizes, Array(20).fill(5));
});

test("metadata without server_modified can be completed without resetting IndexedDB", async () => {
    const key = "site1.local::user%40example.com::DCO-1";
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [{ cache_key: key, scope_key: "site1.local::user%40example.com", name: "DCO-1", payload_present: false, pending_refresh: true, invalidation_generation: 0 }],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    const { cache } = load({
        indexedDB,
        calls: { get_order_cache_candidates: () => [{ name: "DCO-1" }], get_order_cache_batch: () => ({ orders: [{ name: "DCO-1", modified: "2026-12-15 10:00:00", cache_revision: 1 }], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }) },
    });
    const status = await cache.configure({ enabled: true });
    assert.equal(status.cached_orders, 1);
    assert.equal((await cache.inspect("DCO-1")).payload_present, true);
});

test("null and empty local versions do not reject a valid incoming version", async () => {
    const scopeKey = "site1.local::user%40example.com";
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [
            { cache_key: `${scopeKey}::DCO-NULL`, scope_key: scopeKey, name: "DCO-NULL", server_modified: null, payload_present: false, pending_refresh: true, invalidation_generation: 0 },
            { cache_key: `${scopeKey}::DCO-EMPTY`, scope_key: scopeKey, name: "DCO-EMPTY", server_modified: "", payload_present: false, pending_refresh: true, invalidation_generation: 0 },
        ],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    const { cache } = load({
        indexedDB,
        calls: {
            get_order_cache_candidates: () => [{ name: "DCO-NULL" }, { name: "DCO-EMPTY" }],
            get_order_cache_batch: ({ order_names }) => ({ orders: order_names.map((name) => ({ name, modified: "2026-12-15 10:00:00", cache_revision: 1 })), unavailable: [], permission_fingerprint: "fp", projection_version: 5 }),
        },
    });
    const status = await cache.configure({ enabled: true });
    assert.equal(status.cached_orders, 2);
    assert.equal(status.metrics.rejected_old_responses, 0);
});

test("realtime event during an initial fetch becomes durable pending metadata", async () => {
    const indexedDB = fakeIndexedDb();
    let releaseBatch;
    const batch = new Promise((resolve) => { releaseBatch = resolve; });
    let emitRealtime;
    const { cache } = load({
        indexedDB,
        calls: {
            get_order_cache_candidates: () => [{ name: "DCO-1" }],
            get_order_cache_batch: () => batch,
            check_order_cache_versions: () => ({ unchanged: [], changed: [], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }),
        },
        onRealtime: (emit) => { emitRealtime = emit; },
    });
    const enabling = cache.configure({ enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 20));
    emitRealtime({ doctype: "Door Cutting Order", name: "DCO-1" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    releaseBatch({ orders: [{ name: "DCO-1", modified: "2026-12-15 10:00:00", cache_revision: 1 }], unavailable: [], permission_fingerprint: "fp", projection_version: 5 });
    await enabling;
    const row = await cache.inspect("DCO-1");
    assert.equal(row.payload_present, false);
    assert.equal(row.pending_refresh, true);
    const status = await cache.status();
    assert.equal(status.metrics.rejected_old_responses, 0);
    assert.equal(status.metrics.storage_rejections.newer_invalidation, 1);
});

test("a valid V3 payload rejects an older modified response", async () => {
    const key = "site1.local::user%40example.com::DCO-1";
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [{ cache_key: key, scope_key: "site1.local::user%40example.com", name: "DCO-1", payload_present: true, projection_version: 5, server_modified: "2026-12-15 12:00:00", payload_size_bytes: 2, cached_at: "2026-12-15T12:00:00.000Z", invalidation_generation: 0, pending_refresh: false, freshness_state: "fresh", permission_fingerprint: "fp" }],
        official_order_payloads: [{ cache_key: key, payload: { name: "DCO-1", modified: "2026-12-15 12:00:00", cache_revision: 1 } }],
        official_order_invalidations: [],
    });
    const { cache } = load({
        indexedDB,
        calls: {
            check_order_cache_versions: () => ({ unchanged: ["DCO-1"], changed: [], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }),
            get_order_cache_batch: () => ({ orders: [{ name: "DCO-1", modified: "2026-12-15 11:00:00", cache_revision: 1 }], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }),
        },
    });
    await cache.configure({ enabled: true });
    const status = await cache.refreshOrder("DCO-1");
    const row = await cache.inspect("DCO-1");
    assert.equal(row.server_modified, "2026-12-15 12:00:00");
    assert.equal(row.payload_present, true);
    assert.equal(status.metrics.rejected_old_responses, 1);
    assert.equal(status.metrics.storage_rejections.older_response, 1);
});

test("successful manual refresh clears the pending generation", async () => {
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [{ cache_key: "site1.local::user%40example.com::DCO-1", scope_key: "site1.local::user%40example.com", name: "DCO-1", payload_present: true, projection_version: 5, server_modified: "2026-12-15 10:00:00", cache_revision: 1, payload_size_bytes: 2, invalidation_generation: 0, pending_refresh: false, freshness_state: "fresh", permission_fingerprint: "fp" }],
        official_order_payloads: [{ cache_key: "site1.local::user%40example.com::DCO-1", scope_key: "site1.local::user%40example.com", payload: { name: "DCO-1", modified: "2026-12-15 10:00:00", cache_revision: 1 } }],
        official_order_invalidations: [],
    });
    const { cache } = load({
        indexedDB,
        calls: {
            check_order_cache_versions: ({ local_versions }) => ({ unchanged: local_versions.map((row) => row.name), changed: [], unavailable: [], permission_fingerprint: "fp", permission_fingerprints: { "DCO-1": "fp" }, projection_version: 5 }),
            get_order_cache_candidates: () => [],
            get_order_cache_batch: () => ({ orders: [{ name: "DCO-1", modified: "2026-12-15 10:00:00", cache_revision: 2 }], unavailable: [], permission_fingerprint: "fp", permission_fingerprints: { "DCO-1": "fp" }, projection_version: 5 }),
        },
    });
    await cache.configure({ enabled: true });
    const status = await cache.refreshOrder("DCO-1");
    const row = await cache.inspect("DCO-1");
    assert.equal(row.cache_revision, 2);
    assert.equal(row.pending_refresh, false);
    assert.equal(row.freshness_state, "fresh");
    assert.equal(status.metrics.storage_rejections.newer_invalidation || 0, 0);
});

test("explicit global read denial atomically removes only the official scope", async () => {
    const scopeKey = "site1.local::user%40example.com";
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: ["DCO-1", "DCO-2"].map((name) => ({
            cache_key: `${scopeKey}::${name}`, scope_key: scopeKey, name,
            payload_present: true, projection_version: 5, server_modified: "2026-12-15 10:00:00",
            payload_size_bytes: 10, invalidation_generation: 0,
        })),
        official_order_payloads: ["DCO-1", "DCO-2"].map((name) => ({
            cache_key: `${scopeKey}::${name}`, scope_key: scopeKey, payload: { name },
        })),
        official_order_invalidations: [],
    });
    const { cache, db } = load({ indexedDB, calls: {
        check_order_cache_versions: () => ({ scope_denied: true, availability: "denied", reason: "doctype_read_denied" }),
    }});
    await cache.configure({ enabled: true });
    assert.equal((await cache.status()).cached_orders, 0);
    assert.equal(db.stores.get("official_order_metadata").size, 0);
    assert.equal(db.stores.get("official_order_payloads").size, 0);
    assert.equal(db.stores.get("official_order_invalidations").has(`${scopeKey}::__scope__`), true);
});

test("a single unavailable order is deleted and tombstoned without affecting another order", async () => {
    const indexedDB = fakeIndexedDb();
    const { cache, db } = load({ indexedDB, calls: {
        get_order_cache_candidates: () => [{ name: "DCO-1" }, { name: "DCO-2" }],
        get_order_cache_batch: ({ order_names }) => ({
            availability: "available", scope_denied: false,
            orders: order_names.filter((name) => name === "DCO-2").map((name) => ({ name, modified: "2026-12-15 10:00:00", cache_revision: 1 })),
            unavailable: order_names.filter((name) => name === "DCO-1"), permission_fingerprint: "fp", projection_version: 5,
        }),
    }});
    await cache.configure({ enabled: true });
    assert.equal(await cache.inspect("DCO-1"), null);
    assert.equal((await cache.inspect("DCO-2")).payload_present, true);
    assert.equal(db.stores.get("official_order_invalidations").size > 0, true);
});

test("transport failure preserves official payloads and is not treated as authorization denial", async () => {
    const scopeKey = "site1.local::user%40example.com";
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [{ cache_key: `${scopeKey}::DCO-1`, scope_key: scopeKey, name: "DCO-1", payload_present: true, projection_version: 5, server_modified: "2026-12-15 10:00:00", payload_size_bytes: 10, invalidation_generation: 0 }],
        official_order_payloads: [{ cache_key: `${scopeKey}::DCO-1`, scope_key: scopeKey, payload: { name: "DCO-1" } }],
        official_order_invalidations: [],
    });
    const { cache, db } = load({ indexedDB, calls: { check_order_cache_versions: () => { throw new Error("temporary"); } } });
    await cache.configure({ enabled: true });
    assert.equal(db.stores.get("official_order_metadata").has(`${scopeKey}::DCO-1`), true);
    assert.equal(db.stores.get("official_order_payloads").has(`${scopeKey}::DCO-1`), true);
    assert.equal((await cache.status()).http_reachable, false);
});

test("offline enable does not delete or fetch the local official cache", async () => {
    const scopeKey = "site1.local::user%40example.com";
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [{ cache_key: `${scopeKey}::DCO-1`, scope_key: scopeKey, name: "DCO-1", payload_present: true, projection_version: 5, server_modified: "2026-12-15 10:00:00", payload_size_bytes: 10, invalidation_generation: 0 }],
        official_order_payloads: [{ cache_key: `${scopeKey}::DCO-1`, scope_key: scopeKey, payload: { name: "DCO-1" } }],
        official_order_invalidations: [],
    });
    const { cache } = load({ indexedDB, online: false, calls: { check_order_cache_versions: () => { throw new Error("must not call"); } } });
    await cache.configure({ enabled: true });
    assert.equal((await cache.status()).cached_orders, 1);
});

test("projection V2 bytes remain stored but are not reusable before V3 revalidation", async () => {
    const scopeKey = "site1.local::user%40example.com";
    const key = `${scopeKey}::DCO-OLD`;
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [{ cache_key: key, scope_key: scopeKey, name: "DCO-OLD", payload_present: true, projection_version: 2, server_modified: "2026-12-15 10:00:00", payload_size_bytes: 10, invalidation_generation: 4 }],
        official_order_payloads: [{ cache_key: key, scope_key: scopeKey, payload: { name: "DCO-OLD", total_cost_usd: 99 } }],
        official_order_invalidations: [],
    });
    const { cache, db } = load({ indexedDB, online: false });
    await cache.configure({ enabled: true });
    assert.equal((await cache.status()).cached_orders, 0);
    assert.equal(db.stores.get("official_order_payloads").has(key), false);
    assert.equal((await cache.inspect("DCO-OLD")).permission_invalidated, true);
    assert.equal((await cache.inspect("DCO-OLD")).payload_present, false);
});

test("permission denial survives refresh for its site and user", async () => {
    const deniedKey = "almdina:dco-cache-permission-denied:site1.local::user%40example.com";
    const { cache } = load({ indexedDB: fakeIndexedDb(4), online: false, storageEntries: { [deniedKey]: "1" } });
    await cache.configure({ enabled: true });
    const status = await cache.status();
    assert.equal(status.permission_denied, true);
    assert.equal(status.cached_orders, 0);
});

test("permission recovery is discovered after leadership transfers between two tabs", async () => {
    const sharedDb = fakeIndexedDb(4, {
        official_order_metadata: [],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    const storage = sharedLocalStorage();
    let allowed = true;
    const calls = {
        get_order_cache_candidates: () => allowed
            ? { scope_denied: false, orders: [{ name: "DCO-TAB", modified: "2026-12-16 10:00:00", cache_revision: 1 }], permission_fingerprint: "fp", projection_version: 5 }
            : { scope_denied: true, availability: "denied" },
        get_order_cache_batch: () => allowed
            ? { orders: [{ name: "DCO-TAB", modified: "2026-12-16 10:00:00", cache_revision: 1 }], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }
            : { scope_denied: true, availability: "denied" },
        check_order_cache_versions: ({ local_versions }) => allowed
            ? { unchanged: local_versions.map((row) => row.name), changed: [], unavailable: [], permission_fingerprint: "fp", projection_version: 5 }
            : { scope_denied: true, availability: "denied" },
    };
    const first = load({ indexedDB: sharedDb, sharedStorage: storage, calls });
    const second = load({ indexedDB: sharedDb, sharedStorage: storage, calls });
    await first.cache.configure({ enabled: true });
    await second.cache.configure({ enabled: true });
    assert.equal((await first.cache.status()).cached_orders, 1);

    allowed = false;
    await first.cache.syncNow();
    assert.equal((await first.cache.status()).permission_denied, true);
    assert.equal((await second.cache.status()).permission_denied, true);

    await first.cache.disable();
    await second.cache.syncNow();
    assert.equal((await second.cache.status()).permission_denied, true);

    allowed = true;
    await second.cache.syncNow();
    const recovered = await second.cache.status();
    assert.equal(recovered.permission_denied, false);
    assert.equal(recovered.cached_orders, 1);
    assert.equal((await second.cache.inspect("DCO-TAB")).payload_present, true);
});

test("official DXF files stay out of recovery storage and follow plan identity", async () => {
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    const { cache, db } = load({ indexedDB, calls: { get_order_cache_candidates: () => [] } });
    await cache.configure({ enabled: true });
    const bytes = new Uint8Array([65, 67, 49, 48, 48, 57]);
    const refused = await cache.putOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 3,
        plan_modified: "m1",
        plan_source: "System",
        filename: "DCO-1.dxf",
        content: bytes,
        export_authorized: false,
    });
    assert.equal(refused.stored, false);
    const stored = await cache.putOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 3,
        plan_modified: "m1",
        plan_source: "System",
        filename: "DCO-1.dxf",
        content: bytes,
        byte_length: bytes.byteLength,
        kind: "normalized",
        permission_fingerprint: "fp",
        export_authorized: true,
    });
    assert.equal(stored.stored, true);
    const current = await cache.readOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 3,
        plan_modified: "m1",
        plan_source: "System",
        permission_fingerprint: "fp",
        export_authorized: true,
    });
    assert.equal(current.filename, "DCO-1.dxf");
    assert.equal(current.content.byteLength || current.content.length, bytes.byteLength);
    const stale = await cache.readOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 4,
        plan_modified: "m2",
        plan_source: "System",
        export_authorized: true,
    });
    assert.equal(stale, null);
    const replaced = await cache.putOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 4,
        plan_modified: "m2",
        plan_source: "System",
        filename: "DCO-1-r4.dxf",
        content: new Uint8Array([4, 4]),
        byte_length: 2,
        kind: "normalized",
        permission_fingerprint: "fp",
        export_authorized: true,
    });
    assert.equal(replaced.stored, true);
    const previous = await cache.readOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 3,
        plan_modified: "m1",
        plan_source: "System",
        permission_fingerprint: "fp",
        export_authorized: true,
    });
    assert.equal(previous, null);
    const currentRevision = await cache.readOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 4,
        plan_modified: "m2",
        plan_source: "System",
        permission_fingerprint: "fp",
        export_authorized: true,
    });
    assert.equal(currentRevision.filename, "DCO-1-r4.dxf");
    const replacedStatus = await cache.status();
    assert.equal(replacedStatus.dxf_file_count, 1);
    assert.equal(replacedStatus.dxf_bytes, 2);
    const revoked = await cache.readOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 4,
        plan_modified: "m2",
        plan_source: "System",
        permission_fingerprint: "fp-revoked",
        export_authorized: true,
    });
    assert.equal(revoked, null);
    assert.equal(db.stores.get("official_dxf_files").size, 0);
    const denied = await cache.readOfficialDxf({
        order_name: "DCO-1",
        plan_name: "PLAN-1",
        plan_revision: 3,
        plan_modified: "m1",
        plan_source: "System",
        export_authorized: false,
    });
    assert.equal(denied, null);
    const status = await cache.status();
    assert.equal(status.dxf_file_count, 0);
    assert.equal(status.dxf_bytes, 0);
    assert.equal(db.stores.has("official_order_payloads"), true);
});

test("order storage copies an existing DXF file and ignores a missing one", async () => {
    const fetched = [];
    const original = new Uint8Array([48, 10, 83, 69, 67, 84, 73, 79, 78]);
    const order = (name, exportDxf, file) => ({
        name,
        modified: "2026-12-15 10:00:00",
        cache_revision: 1,
        resources: {
            plan_workspace: {
                capabilities: { export_dxf: exportDxf },
                plans: {
                    uploaded_draft: {
                        name: `${name}-PLAN`,
                        revision: 2,
                        modified: "2026-12-15 09:00:00",
                        dxf: { file },
                    },
                    system_draft: {
                        name: `${name}-SYS`,
                        revision: 1,
                        modified: "2026-12-15 08:00:00",
                        dxf: { file: "" },
                    },
                },
            },
        },
    });
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    const { cache, callLog } = load({
        indexedDB,
        fetch: async (url) => {
            fetched.push(url);
            if (url === "/private/files/missing.dxf") return { ok: false, headers: { get: () => "" }, arrayBuffer: async () => new ArrayBuffer(0) };
            if (url === "/private/files/page.dxf") return { ok: true, headers: { get: () => "text/html" }, arrayBuffer: async () => new TextEncoder().encode("<html>").buffer };
            return { ok: true, headers: { get: () => "application/dxf" }, arrayBuffer: async () => original.buffer.slice(0) };
        },
        calls: {
            get_order_cache_candidates: () => [
                { name: "DCO-FILE" },
                { name: "DCO-MISSING" },
                { name: "DCO-HTML" },
                { name: "DCO-READ" },
            ],
            get_order_cache_batch: ({ order_names }) => ({
                orders: order_names.map((name) => {
                    if (name === "DCO-FILE") return order(name, true, "/private/files/plan.dxf");
                    if (name === "DCO-MISSING") return order(name, true, "/private/files/missing.dxf");
                    if (name === "DCO-HTML") return order(name, true, "/private/files/page.dxf");
                    return order(name, false, "https://example.invalid/private/files/secret.dxf");
                }),
                unavailable: [],
                permission_fingerprint: "fp",
                projection_version: 5,
            }),
            check_order_cache_versions: ({ local_versions }) => ({
                unchanged: local_versions.map((row) => row.name),
                changed: [],
                unavailable: [],
                permission_fingerprint: "fp",
                projection_version: 5,
            }),
        },
    });
    await cache.configure({ enabled: true });
    const identity = {
        plan_revision: 2,
        plan_modified: "2026-12-15 09:00:00",
        plan_source: "Custom",
        permission_fingerprint: "fp",
        export_authorized: true,
    };
    let stored = null;
    for (let attempt = 0; attempt < 40 && !(stored && fetched.includes("/private/files/page.dxf")); attempt += 1) {
        stored = await cache.readOfficialDxf({ ...identity, order_name: "DCO-FILE", plan_name: "DCO-FILE-PLAN" });
        if (!(stored && fetched.includes("/private/files/page.dxf"))) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(stored.filename, "plan.dxf");
    assert.equal(stored.file_url, "/private/files/plan.dxf");
    assert.equal(stored.kind, "original_upload");
    assert.deepEqual(Array.from(stored.content), Array.from(original));
    assert.equal(fetched.includes("/private/files/plan.dxf"), true);
    assert.equal(fetched.includes("/private/files/missing.dxf"), true);
    assert.equal(fetched.includes("/private/files/page.dxf"), true);
    assert.equal(fetched.some((url) => url.includes("secret") || url.includes("example")), false);
    assert.equal(await cache.readOfficialDxf({ ...identity, order_name: "DCO-MISSING", plan_name: "DCO-MISSING-PLAN" }), null);
    assert.equal(await cache.readOfficialDxf({ ...identity, order_name: "DCO-HTML", plan_name: "DCO-HTML-PLAN" }), null);
    assert.equal(await cache.readOfficialDxf({ ...identity, order_name: "DCO-READ", plan_name: "DCO-READ-PLAN" }), null);
    for (const name of ["DCO-FILE", "DCO-MISSING", "DCO-HTML", "DCO-READ"]) {
        assert.equal((await cache.inspect(name)).payload_present, true);
    }
    assert.equal(callLog.some((method) => /dxf_export_service|get_validated_dxf_plan|normalize_dxf_for_autocad|download_uploaded_dxf/.test(method)), false);
    const planCount = fetched.filter((url) => url === "/private/files/plan.dxf").length;
    const missingCount = fetched.filter((url) => url === "/private/files/missing.dxf").length;
    await cache.disable();
    await cache.configure({ enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(fetched.filter((url) => url === "/private/files/plan.dxf").length, planCount);
    assert.equal(fetched.filter((url) => url === "/private/files/missing.dxf").length, missingCount);
    assert.equal(planCount, 1);
});

test("unrelated realtime events do not create pending entries for uncached orders", async () => {
    const indexedDB = fakeIndexedDb(4, {
        official_order_metadata: [],
        official_order_payloads: [],
        official_order_invalidations: [],
    });
    let emitRealtime;
    const { cache, db } = load({
        indexedDB,
        calls: { get_order_cache_candidates: () => [] },
        onRealtime: (emit) => { emitRealtime = emit; },
    });
    await cache.configure({ enabled: true });
    emitRealtime({ doctype: "Door Cutting Order", name: "DCO-UNRELATED" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await cache.status()).pending_refresh, 0);
    assert.equal(db.stores.get("official_order_invalidations").size, 0);
});

test("offline restart preserves ready flags and does not extend access expiry", async () => {
    const scopeKey = "site1.local::user%40example.com";
    const expiresAt = "2099-12-21T00:00:00.000Z";
    const verifiedAt = "2026-12-14T00:00:00.000Z";
    const indexedDB = fakeIndexedDb(5, {
        official_order_metadata: [
            {
                cache_key: `${scopeKey}::__offline_access_context__`,
                scope_key: scopeKey,
                origin: "",
                site: "site1.local",
                user: "user@example.com",
                name: "__offline_access_context__",
                offline_context: true,
                projection_version: 5,
                access_token: "old-token",
                expires_at: expiresAt,
                verified_online_at: verifiedAt,
                service_worker_ready: true,
                assets_ready: true,
            },
            {
                cache_key: "origin::__offline_active_context__",
                scope_key: scopeKey,
                origin: "",
                name: "__offline_active_context__",
                offline_active_context: true,
                access_token: "old-token",
                expires_at: expiresAt,
            },
        ],
        official_order_payloads: [],
        official_order_invalidations: [],
        official_dxf_files: [],
    });
    const { cache, db } = load({ indexedDB, online: false });
    await cache.configure({ enabled: true });
    const row = db.stores.get("official_order_metadata").get(`${scopeKey}::__offline_access_context__`);
    assert.equal(row.expires_at, expiresAt);
    assert.equal(row.verified_online_at, verifiedAt);
    assert.equal(row.service_worker_ready, true);
    assert.equal(row.assets_ready, true);
    const status = await cache.offlineContextStatus();
    assert.equal(status.valid, true);
});

test("successful online verification may renew offline access expiry", async () => {
    const { cache, db } = load({
        indexedDB: fakeIndexedDb(5, {
            official_order_metadata: [],
            official_order_payloads: [],
            official_order_invalidations: [],
            official_dxf_files: [],
        }),
        calls: { get_order_cache_candidates: () => [] },
    });
    await cache.configure({ enabled: true });
    const row = [...db.stores.get("official_order_metadata").values()].find((item) => item.offline_context === true);
    assert.ok(row);
    assert.ok(Date.parse(row.expires_at) > Date.now());
    assert.equal((await cache.offlineContextStatus()).valid, true);
});

test("a late response cannot resurrect a payload after scope invalidation", async () => {
    const indexedDB = fakeIndexedDb();
    let release;
    let markBatchRequested;
    const batch = new Promise((resolve) => { release = resolve; });
    const batchRequested = new Promise((resolve) => { markBatchRequested = resolve; });
    const { cache } = load({ indexedDB, calls: {
        get_order_cache_candidates: () => [{ name: "DCO-1" }],
        get_order_cache_batch: () => {
            markBatchRequested();
            return batch;
        },
    }});
    const enabling = cache.configure({ enabled: true });
    await batchRequested;
    await cache.clearOfficialCache();
    release({ availability: "available", scope_denied: false, orders: [{ name: "DCO-1", modified: "2026-12-15 10:00:00", cache_revision: 1 }], unavailable: [], permission_fingerprint: "fp", projection_version: 5 });
    await enabling;
    assert.equal(await cache.inspect("DCO-1"), null);
});

