"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/official_cache/operational_files_offline.js"),
    "utf8",
);

class FakeRequest {
    constructor() { this.result = undefined; this.onsuccess = null; this.onerror = null; }
    succeed(value) { this.result = value; queueMicrotask(() => this.onsuccess && this.onsuccess()); }
}

class FakeStore {
    constructor(tx, data) { this.tx = tx; this.data = data; this.indexNames = { contains: () => true }; }
    _request(fn) {
        const request = new FakeRequest();
        this.tx.pending += 1;
        request.succeed(fn());
        queueMicrotask(() => { this.tx.pending -= 1; });
        return request;
    }
    get(key) { return this._request(() => this.data.get(key)); }
    put(value) { return this._request(() => { this.data.set(value.cache_key, structuredClone(value)); return value; }); }
    delete(key) { return this._request(() => { this.data.delete(key); return undefined; }); }
    getAll() { return this._request(() => [...this.data.values()].map((row) => structuredClone(row))); }
    index() { return { getAll: () => this.getAll() }; }
}

class FakeTransaction {
    constructor(data) {
        this.data = data;
        this.pending = 0;
        this.oncomplete = null;
        this.onerror = null;
        this.onabort = null;
        setTimeout(() => this._complete(), 0);
    }
    objectStore() { return new FakeStore(this, this.data); }
    _complete() {
        if (this.pending === 0 && this.oncomplete) this.oncomplete();
        else setTimeout(() => this._complete(), 0);
    }
    abort() {}
}

function loadRuntime() {
    const store = new Map();
    const window = {
        almdina: {
            dcoCache: {
                registerOperationalFiles() {},
                runtimeContext() {
                    return {
                        enabled: true,
                        site: "site1.local",
                        user: "user@example.com",
                        factory: "site1.local",
                        scopeKey: "site1.local::user%40example.com",
                    };
                },
            },
        },
        frappe: {
            boot: { sitename: "site1.local" },
            session: { user: "user@example.com" },
        },
        indexedDB: {
            open() {
                const req = {};
                queueMicrotask(() => {
                    req.result = {
                        objectStoreNames: { contains: (name) => name === "official_cnc_operational_projections" },
                        transaction() { return new FakeTransaction(store); },
                        close() {},
                    };
                    req.onsuccess && req.onsuccess();
                });
                return req;
            },
        },
        addEventListener() {},
    };
    const context = {
        window,
        indexedDB: window.indexedDB,
        navigator: { onLine: true },
        TextEncoder,
        structuredClone,
        console,
        setTimeout,
        clearTimeout,
        queueMicrotask,
    };
    vm.runInNewContext(source, context, { filename: "operational_files_offline.js" });
    return { api: window.AlmdinaCncOperationalOffline, store };
}

async function main() {
    const { api } = loadRuntime();
    const first = await api.saveDraft("ORD-1", 2, { state: { confirmed: false }, local_revision: 10 });
    assert.equal(first.draft.local_revision, 10);
    const kept = await api.saveDraft("ORD-1", 2, { state: { confirmed: true }, local_revision: 9 });
    assert.equal(kept.draft.local_revision, 10);
    assert.equal(kept.draft.state.confirmed, false);
    const newer = await api.saveDraft("ORD-1", 2, { state: { confirmed: true }, local_revision: 11 });
    assert.equal(newer.draft.local_revision, 11);
    const read = await api.readDraft("ORD-1", 2);
    assert.equal(read.draft.state.confirmed, true);
    await api.saveDraft("ORD-1", 3, { state: { confirmed: false }, local_revision: 1 });
    await api.clearDraft("ORD-1");
    assert.equal(await api.readDraft("ORD-1", 2), null);
    assert.equal(await api.readDraft("ORD-1", 3), null);
    console.log("operational_files_drafts.test.js passed");
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
