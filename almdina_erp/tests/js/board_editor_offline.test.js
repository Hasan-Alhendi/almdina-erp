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
assert.match(cacheSource, /DB_VERSION = 6/);
assert.match(cacheSource, /registerBoardEditor/);
assert.match(pageSource, /api\.js\?v=24/);
assert.match(pageSource, /controller\.js\?v=65/);
assert.match(controllerSource, /readForOpen/);
assert.match(controllerSource, /sessionIsDirty\(\)/);
assert.match(controllerSource, /permission_denied/);
assert.match(controllerSource, /Board editor page definition is not available offline/);
assert.match(controllerSource, /Board editor files are incomplete/);
assert.match(controllerSource, /Board editor offline resources do not match the page definition/);
assert.doesNotMatch(bootstrapSource, /frappe\.call/);
assert.match(bootstrapSource, /persistBoardEditorPage/);
assert.match(bootstrapSource, /getpage\?name=board-editor/);
assert.match(bootstrapSource, /method: "GET"/);
assert.match(bootstrapSource, /installBoardEditorPageLoader/);
assert.match(source, /board_editor_page_unavailable/);
assert.match(source, /desk_document_not_cached/);
assert.match(source, /board_editor_page_asset_mismatch/);

const moduleMatches = [...pageSource.matchAll(/\$\{ASSET_ROOT\}\/([^`]+)`/g)].map((match) => match[1]);
moduleMatches.forEach((asset) => {
    assert.match(bootstrapSource, new RegExp(asset.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});
assert.match(bootstrapSource, /board_editor\.css\?v=59/);
assert.match(bootstrapSource, /door_cutting_order_edge_display\.js\?v=18/);
assert.match(bootstrapSource, /door_cutting_order_clipped_corner_ux\.js\?v=18/);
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
        AlmdinaDcoOfflineRoute: {
            deskDocumentKey: (site, user) => `/__almdina_dco_desk_document__/${site}/${user}`,
            pageDocKey: (site, user, page) => `/__almdina_dco_page_doc__/${site}/${user}/${page}`,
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
                    async match(key) {
                        const value = String(key || "");
                        if (window.__missingPageDoc && value.includes("page_doc")) return null;
                        if (value.includes("desk_document")) {
                            return {
                                ok: true,
                                clone() { return this; },
                                async text() { return 'frappe.boot = {"sitename":"site1.local","user":"user@example.com"}'; },
                            };
                        }
                        if (value.includes("page_doc")) {
                            return {
                                ok: true,
                                clone() { return this; },
                                async json() {
                                    return {
                                        docs: [{
                                            name: "board-editor",
                                            script: "frappe.pages['board-editor'].on_page_load = function(){}; api.js?v=24",
                                        }],
                                    };
                                },
                            };
                        }
                        return {};
                    },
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
    const inspected = await api.inspect("ORD-1", "PLAN-1");
    assert.equal(inspected.stored, true);
    assert.equal(inspected.content_revision_token, "rev-1");
    const diagnostics = await api.diagnostics();
    assert.equal(diagnostics.prepared_plans, 1);
    assert.ok(diagnostics.stored_bytes > 0);

    const missing = await api.readForOpen("ORD-1", "PLAN-MISSING");
    assert.equal(missing.ready, false);
    assert.ok(missing.reasons.includes("projection_not_prepared"));

    const missingPage = loadRuntime({ payload: samplePayload() });
    missingPage.window.__missingPageDoc = true;
    await missingPage.api.storePayload("ORD-1", "PLAN-1", samplePayload());
    const missingPageOpen = await missingPage.api.readForOpen("ORD-1", "PLAN-1");
    assert.equal(missingPageOpen.ready, false);
    assert.ok(missingPageOpen.reasons.includes("board_editor_page_unavailable"));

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

    console.log("board editor offline phase 1 passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
