"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const source = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/official_cache/board_editor_offline.js"),
    "utf8",
);
const pageSource = fs.readFileSync(
    path.join(root, "almdina_erp/page/board_editor/board_editor.js"),
    "utf8",
);
const bootstrapSource = fs.readFileSync(
    path.join(root, "public/js/dco_offline_bootstrap.js"),
    "utf8",
);
const cacheSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/official_cache/door_cutting_order_cache.js"),
    "utf8",
);
const controllerSource = fs.readFileSync(
    path.join(root, "public/js/board_editor/controller.js"),
    "utf8",
);

assert.match(cacheSource, /official_board_editor_projections/);
assert.match(cacheSource, /DB_VERSION = 7/);
assert.match(cacheSource, /registerBoardEditor/);
assert.match(pageSource, /api\.js\?v=24/);
assert.match(pageSource, /controller\.js\?v=68/);
assert.match(controllerSource, /readForOpen/);
assert.match(controllerSource, /sessionIsDirty\(\)/);
assert.match(controllerSource, /permission_denied/);
assert.doesNotMatch(bootstrapSource, /frappe\.call/);
assert.match(bootstrapSource, /persistBoardEditorPage/);
assert.match(bootstrapSource, /pageNameFromBody/);
assert.match(bootstrapSource, /init && init\.body/);
assert.match(bootstrapSource, /input\.clone\(\)\.text\(\)/);
assert.match(bootstrapSource, /completeOfflinePageOpen/);
assert.match(bootstrapSource, /readCachedOfflinePageDoc/);
assert.match(bootstrapSource, /hydrateOfflinePageDoctype/);
assert.match(bootstrapSource, /pageview\.show/);
assert.doesNotMatch(bootstrapSource, /_page:board-editor/);

const moduleMatches = [...pageSource.matchAll(/\$\{ASSET_ROOT\}\/([^`]+)`/g)].map((match) => match[1]);
moduleMatches.forEach((asset) => {
    assert.match(bootstrapSource, new RegExp(asset.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
assert.match(bootstrapSource, /board_editor\.css\?v=61/);
assert.match(bootstrapSource, /door_cutting_order_edge_display\.js\?v=18/);
assert.match(bootstrapSource, /door_cutting_order_clipped_corner_ux\.js\?v=18/);
assert.match(pageSource, /door_cutting_order_plan_piece_coloring\.js\?v=2/);
assert.match(bootstrapSource, /door_cutting_order_plan_piece_coloring\.js\?v=2/);
assert.match(bootstrapSource, /IBMPlexSansArabic-Regular\.woff2/);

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

function loadRuntime({ payload, permissionDenied = false } = {}) {
    const store = new Map();
    const window = {
        almdina: {
            dcoCache: {
                registerBoardEditor() {},
                runtimeContext() {
                    return { enabled: true, site: "site1.local", user: "user@example.com", scopeKey: "site1.local::user%40example.com" };
                },
                async offlineContextStatus() { return { valid: true }; },
                async readOfficial() {
                    return {
                        metadata: { permission_fingerprint: "fp", permission_invalidated: false },
                        payload: {
                            resources: {
                                plan_workspace: {
                                    capabilities: { view_system: true, view_uploaded: true, view_approved: true },
                                    plans: { system_draft: { name: "PLAN-1", modified: "2026-12-23 10:00:00" } },
                                },
                            },
                        },
                    };
                },
                async status() { return { total_cache_size: 10 }; },
                config: { maxBytes: 200 * 1024 * 1024 },
                async list() { return [{ name: "ORD-1", payload_present: true }]; },
            },
        },
        AlmdinaDcoOffline: {
            cacheName: "almdina-dco-runtime-v4",
            boardEditorAssets: () => ["/assets/almdina_erp/js/board_editor/api.js?v=24"],
        },
        AlmdinaPermissions: { can: () => true },
        frappe: {
            boot: { sitename: "site1.local" },
            session: { user: "user@example.com" },
            csrf_token: "test-csrf",
            get_route: () => [],
        },
        fetch: async (_url, options) => {
            window.__boardEditorCalls = (window.__boardEditorCalls || 0) + 1;
            window.__boardEditorSilent = Boolean(options && options.headers && options.headers["X-Frappe-CSRF-Token"]);
            if (permissionDenied) {
                return { ok: false, status: 403, async json() { return { exc: "denied" }; } };
            }
            if (window.__boardEditorHang) {
                return new Promise(() => {});
            }
            if (window.__boardEditorFail) {
                return { ok: false, status: 500, async json() { return { exc: "traceback" }; } };
            }
            return { ok: true, status: 200, async json() { return { message: payload }; } };
        },
        indexedDB: {
            open() {
                const req = {};
                queueMicrotask(() => {
                    req.result = {
                        objectStoreNames: { contains: (name) => name === "official_board_editor_projections" },
                        transaction() { return new FakeTransaction(store); },
                    };
                    req.onsuccess && req.onsuccess();
                });
                return req;
            },
        },
        caches: {
            async open() {
                return {
                    async match() { return {}; },
                };
            },
        },
    };
    const context = {
        window,
        caches: window.caches,
        indexedDB: window.indexedDB,
        navigator: { onLine: true },
        fetch: window.fetch,
        TextEncoder,
        structuredClone,
        console,
        setTimeout,
        clearTimeout,
    };
    vm.runInNewContext(source, context, { filename: "board_editor_offline.js" });
    return { api: window.AlmdinaBoardEditorOffline, store, window };
}

function samplePayload(overrides = {}) {
    return {
        order_name: "ORD-1",
        plan: {
            name: "PLAN-1",
            modified: "2026-12-23 10:00:00",
            input_fingerprint: "fp-src",
            content_revision_token: "rev-1",
        },
        freshness: { content_revision_token: "rev-1", job_active: false },
        capabilities: { use_board_editor: true, edit_layout: true },
        editor_draft: { present: false, compatible: false, draft_version: 0 },
        saved_drawings: {},
        projection: { schema_version: 1, sheets: [{ sheet_no: 1 }], board: { trim_cm: 0.5 }, pieces: [] },
        ...overrides,
    };
}

(async () => {
    const { api } = loadRuntime({ payload: samplePayload() });
    const stored = await api.storePayload("ORD-1", "PLAN-1", samplePayload());
    assert.equal(stored.stored, true);
    const ready = await api.readForOpen("ORD-1", "PLAN-1");
    assert.equal(ready.ready, true);
    assert.equal(ready.payload.projection.sheets[0].sheet_no, 1);
    assert.equal(typeof ready.checks_ms.offline_context, "number");
    assert.equal(typeof ready.total_ms, "number");
    const inspected = await api.inspect("ORD-1", "PLAN-1");
    assert.equal(inspected.stored, true);
    assert.equal(inspected.content_revision_token, "rev-1");
    const diagnostics = await api.diagnostics();
    assert.equal(diagnostics.prepared_plans, 1);
    assert.ok(diagnostics.stored_bytes > 0);

    const missing = await api.readForOpen("ORD-1", "PLAN-MISSING");
    assert.equal(missing.ready, false);
    assert.ok(missing.reasons.includes("projection_not_prepared"));

    const denied = loadRuntime({ payload: samplePayload(), permissionDenied: true });
    await denied.api.storePayload("ORD-1", "PLAN-1", samplePayload());
    const revalidate = await denied.api.revalidate("ORD-1", "PLAN-1");
    assert.equal(revalidate.permission_denied, true);
    const afterDenial = await denied.api.inspect("ORD-1", "PLAN-1");
    assert.equal(afterDenial.stored, false);

    const first = samplePayload();
    const second = samplePayload({
        plan: { ...samplePayload().plan, content_revision_token: "rev-2" },
        freshness: { content_revision_token: "rev-2", job_active: false },
    });
    const stale = loadRuntime({ payload: first });
    await stale.api.storePayload("ORD-1", "PLAN-1", second);
    const kept = await stale.api.inspect("ORD-1", "PLAN-1");
    assert.equal(kept.content_revision_token, "rev-2");

    const failing = loadRuntime({ payload: samplePayload() });
    failing.window.__boardEditorFail = true;
    const firstFail = await failing.api.preparePlan("ORD-1", "PLAN-1", { plan_modified: "2026-12-23 10:00:00" });
    assert.equal(firstFail.stored, false);
    assert.equal(firstFail.reason, "prepare_failed");
    assert.equal(failing.window.__boardEditorSilent, true);
    assert.equal(failing.window.__boardEditorCalls, 1);
    const skippedFail = await failing.api.preparePlan("ORD-1", "PLAN-1", { plan_modified: "2026-12-23 10:00:00" });
    assert.equal(skippedFail.skipped, true);
    assert.equal(skippedFail.reason, "prepare_failed");
    assert.equal(failing.window.__boardEditorCalls, 1);
    failing.window.__boardEditorFail = false;
    const retried = await failing.api.preparePlan("ORD-1", "PLAN-1", { plan_modified: "2026-12-23 11:00:00" });
    assert.equal(retried.stored, true);
    assert.equal(failing.window.__boardEditorCalls, 2);

    const hanging = loadRuntime({ payload: samplePayload() });
    await hanging.api.storePayload("ORD-1", "PLAN-1", samplePayload());
    hanging.window.__boardEditorHang = true;
    const hangStarted = Date.now();
    const localWhileHung = await hanging.api.readForOpen("ORD-1", "PLAN-1");
    assert.equal(localWhileHung.ready, true);
    assert.ok(Date.now() - hangStarted < 200, "local read must not wait for a hung server");
    const firstFlight = hanging.api.revalidate("ORD-1", "PLAN-1");
    const secondFlight = hanging.api.revalidate("ORD-1", "PLAN-1");
    assert.equal(firstFlight, secondFlight, "overlapping revalidate calls must share one in-flight request");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(hanging.window.__boardEditorCalls, 1, "only one revalidate request may be in flight");

    const older = loadRuntime({ payload: samplePayload() });
    await older.api.storePayload("ORD-1", "PLAN-1", samplePayload());
    let releaseOlder = null;
    older.window.fetch = () => new Promise((resolve) => {
        releaseOlder = () => resolve({
            ok: true,
            status: 200,
            async json() { return { message: samplePayload() }; },
        });
    });
    const olderFlight = older.api.revalidate("ORD-1", "PLAN-1");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await older.api.storePayload("ORD-1", "PLAN-1", samplePayload({
        plan: { ...samplePayload().plan, content_revision_token: "rev-new" },
        freshness: { content_revision_token: "rev-new", job_active: false },
    }));
    releaseOlder();
    const olderResult = await olderFlight;
    const keptNewer = await older.api.inspect("ORD-1", "PLAN-1");
    assert.equal(keptNewer.content_revision_token, "rev-new");
    assert.equal(olderResult.stale, true);

    console.log("board editor offline phase 1 passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
