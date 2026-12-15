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
        queueMicrotask(() => {
            try { request.succeed(fn()); } catch (error) { request.fail(error); }
            queueMicrotask(() => { this.tx.pending -= 1; });
        });
        return request;
    }
    get(key) { return this._request(() => this.data.get(key)); }
    put(value) { return this._request(() => { this.data.set(value[this.keyPath], structuredClone(value)); return value; }); }
    delete(key) { return this._request(() => { this.data.delete(key); return undefined; }); }
    index(name) {
        return { getAll: (value) => this._request(() => [...this.data.values()].filter((row) => row[name] === value).map((row) => structuredClone(row))) };
    }
    createIndex() {}
}

class FakeTransaction {
    constructor(db, names) { this.db = db; this.names = names; this.pending = 0; this.oncomplete = null; this.onerror = null; this.onabort = null; setTimeout(() => this._complete(), 0); }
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

function fakeIndexedDb(seedVersion = 0) {
    const stores = new Map();
    if (seedVersion === 2) { stores.set("official_orders", new Map([["site::A", { cache_key: "site::A", name: "A", payload: { total_cost_usd: 99 } }]])); }
    const db = new FakeDb(seedVersion, stores);
    return { db, open(_name, version) {
        const request = new FakeRequest();
        queueMicrotask(() => {
            request.result = db;
            if (version > db.version) {
                request.oldVersion = db.version;
                db.version = version;
                request.transaction = { objectStore: (name) => new FakeStore({ pending: 0 }, db.stores.get(name), db.keyPaths.get(name)) };
                request.onupgradeneeded && request.onupgradeneeded({ target: request });
            }
            request.onsuccess && request.onsuccess({ target: request });
        });
        return request;
    } };
}

function load({ indexedDB = null, calls = {}, onRealtime = null, route = [] } = {}) {
    const listeners = new Map();
    const storage = new Map();
    const realtimeHandlers = new Map();
    const window = {
        almdina: {},
        __ALMDINA_DCO_CACHE_ENABLED__: false,
        addEventListener(name, callback) { listeners.set(name, callback); },
        removeEventListener() {},
        localStorage: {
            getItem(key) { return storage.get(key) || null; },
            setItem(key, value) { storage.set(key, String(value)); },
            removeItem(key) { storage.delete(key); },
        },
        frappe: {
            boot: { sitename: "site1.local" }, session: { user: "user@example.com" },
            get_route() { return route; },
            call({ method, callback, error }) {
                Promise.resolve().then(() => {
                    const key = method.split(".").pop();
                    if (calls[key]) return calls[key]();
                    return [];
                }).then((message) => callback({ message })).catch(error);
            },
            realtime: { on(name, callback) { realtimeHandlers.set(name, callback); }, off() {} },
            router: { on() {}, off() {} },
        },
    };
    window.indexedDB = indexedDB;
    const context = {
        window,
        navigator: { onLine: true },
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
    return { cache: window.almdina.dcoCache, db: indexedDB && indexedDB.db };
}

test("official cache stays inert and status is read-only while disabled", async () => {
    const { cache } = load();
    const status = await cache.status();
    assert.equal(status.enabled, false);
    assert.equal(status.current_tab_leader, false);
    assert.equal(status.cached_orders, 0);
});

test("version 2 official payload store is discarded during version 3 upgrade", async () => {
    const indexedDB = fakeIndexedDb(2);
    const { cache, db } = load({ indexedDB });
    await cache.configure({ enabled: true });
    assert.equal(db.stores.has("official_orders"), false);
    assert.equal((await cache.list()).length, 0);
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
            check_order_cache_versions: () => ({ unchanged: [], changed: [], unavailable: [], permission_fingerprint: "fp", projection_version: 2 }),
        },
        onRealtime: (emit) => { emitRealtime = emit; },
    });
    const enabling = cache.configure({ enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    emitRealtime({ doctype: "Door Cutting Order", name: "DCO-1" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    releaseBatch({ orders: [{ name: "DCO-1", modified: "2026-12-15 10:00:00" }], unavailable: [], permission_fingerprint: "fp", projection_version: 2 });
    await enabling;
    const row = await cache.inspect("DCO-1");
    assert.equal(row.payload_present, false);
    assert.equal(row.pending_refresh, true);
});

