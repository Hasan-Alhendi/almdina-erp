"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js"),
    "utf8"
);

function boot(options = {}) {
    const calls = [];
    const networkGets = [];
    const locals = {};
    const docinfo = {};
    let releaseValidation = null;
    const frappe = {
        boot: { sitename: "site1.local" },
        session: { user: "user@example.com" },
        _link_titles: {},
        get_route: () => ["List", "Door Cutting Order"],
        router: { on() {} },
        ui: { form: { on() {} } },
        model: {
            sync(response) {
                (response.docs || []).forEach((doc) => {
                    locals[doc.doctype] = locals[doc.doctype] || {};
                    locals[doc.doctype][doc.name] = doc;
                });
                if (response.docinfo) {
                    docinfo[response.docinfo.doctype] = docinfo[response.docinfo.doctype] || {};
                    docinfo[response.docinfo.doctype][response.docinfo.name] = response.docinfo;
                }
            },
            docinfo,
            get_docinfo(doctype, name) {
                return docinfo[doctype] && docinfo[doctype][name];
            },
            with_doc(doctype, name, callback) {
                const cached = locals[doctype] && locals[doctype][name] && docinfo[doctype] && docinfo[doctype][name];
                if (cached) {
                    if (callback) callback(name);
                    return Promise.resolve(locals[doctype][name]);
                }
                networkGets.push(name);
                return new Promise((resolve) => {
                    setTimeout(() => {
                        locals[doctype] = locals[doctype] || {};
                        locals[doctype][name] = { doctype, name, from: "network" };
                        docinfo[doctype] = docinfo[doctype] || {};
                        docinfo[doctype][name] = { doctype, name, permissions: { read: 1, write: 1 } };
                        if (callback) callback(name);
                        resolve(locals[doctype][name]);
                    }, 25);
                });
            },
            with_doctype() {},
        },
        call(callOptions) {
            calls.push(callOptions.method);
            if (String(callOptions.method).includes("validate_order_cache_open")) {
                releaseValidation = () => {
                    if (options.validationError) {
                        callOptions.error(options.validationError);
                        return;
                    }
                    callOptions.callback({ message: options.validation || {
                        status: "cache_hit",
                        reuse_allowed: true,
                        permissions: { read: 1, write: 1 },
                    } });
                };
                if (options.autoValidate) releaseValidation();
                return;
            }
            if (callOptions.callback) callOptions.callback({ message: options.batch || { orders: [], unavailable: [] } });
        },
    };
    const cache = {
        config: { projectionVersion: 5 },
        runtimeContext() { return { epoch: 1, generation: 0, permissionDenied: false }; },
        registerFormOpen(adapter) { cache.formOpen = Object.freeze(adapter); return cache.formOpen; },
        async readOfficial() { return options.local === undefined ? localSnapshot() : options.local; },
        async commitSnapshot(payload) { cache.committed = payload; return { stored: true }; },
        async mergeSnapshotResources() { return { stored: true }; },
        async forgetOfficial() { cache.forgotten = true; return true; },
    };
    const windowObject = {
        frappe,
        almdina: { dcoCache: cache },
        locals,
        localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        navigator: { onLine: options.online !== false },
        cur_frm: options.frm || null,
        addEventListener() {},
        document: { getElementById() { return null; }, createElement() { return { appendChild() {} }; }, head: { appendChild() {} } },
    };
    const context = vm.createContext({
        window: windowObject,
        frappe,
        locals,
        navigator: windowObject.navigator,
        document: windowObject.document,
        performance: { now: () => 5, mark() {} },
        __: (message) => message,
        Date, Promise, Object, String, Boolean, Number, JSON, Math, Set, Map, console,
        setTimeout, clearTimeout,
    });
    vm.runInContext(source, context, { filename: "door_cutting_order_form_open_adapter.js" });
    return { api: cache.formOpen, frappe, locals, docinfo, calls, networkGets, cache, release: () => releaseValidation && releaseValidation() };
}

function localSnapshot() {
    return {
        metadata: {
            payload_present: true,
            permission_invalidated: false,
            projection_version: 5,
            server_modified: "m",
            cache_revision: 3,
            permission_fingerprint: "fp",
            invalidation_generation: 0,
        },
        payload: {
            name: "DCO-1",
            modified: "m",
            cache_revision: 3,
            snapshot_schema_version: 1,
            document: { name: "DCO-1", doctype: "Door Cutting Order", customer: "Local Customer", pieces: [{ width_cm: 12 }] },
            form_context: { docinfo: { comments: [{ content: "saved" }], permissions: { read: 1, write: 1 } }, link_titles: { "Customer::C": "Customer" } },
            resources: { notes: { order: "DCO-1", counts: { order: 2 } }, plan_workspace: { order_name: "DCO-1", plans: { system_draft: { name: "PLAN" } } } },
            completeness: { document: true, notes: true, plan_workspace: true, activities: true, costs: "not_permitted" },
        },
        tombstone: null,
    };
}

test("disabled form open does not read the local snapshot or call the server", async () => {
    const harness = boot();
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const doc = await harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    assert.equal(doc.from, "network");
    assert.equal(harness.calls.length, 0);
    assert.equal(harness.networkGets.length, 1);
});

test("a stored order is shown before server validation finishes", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    const doc = await opened;
    assert.equal(doc.customer, "Local Customer");
    assert.equal(doc.pieces[0].width_cm, 12);
    assert.equal(harness.networkGets.length, 0);
    assert.equal(harness.docinfo["Door Cutting Order"]["DCO-1"].permissions.write, 0);
    assert.equal(harness.calls.some((method) => method.includes("validate_order_cache_open")), true);
    const before = await harness.api.diagnostics();
    assert.equal(before.last_source, "local_snapshot");
    assert.ok(before.metrics.local_visible_ms >= 0);
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    const after = await harness.api.diagnostics();
    assert.equal(after.last_source, "local_then_revalidated");
    assert.equal(harness.docinfo["Door Cutting Order"]["DCO-1"].permissions.write, 1);
    assert.equal(after.completeness.plan_workspace, true);
    assert.equal(JSON.stringify(after).includes("Local Customer"), false);
});

test("offline validation keeps the local order and reports the saved-copy state", async () => {
    const harness = boot({ online: false, validationError: Object.assign(new Error("Failed to fetch"), { status: 0 }) });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const doc = await harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    assert.equal(doc.customer, "Local Customer");
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, "offline_snapshot");
    assert.equal(diagnostics.last_reason, "offline");
    assert.equal(harness.networkGets.length, 0);
});

test("a changed server copy replaces the visible snapshot only after it arrives", async () => {
    const replacement = {
        name: "DCO-1",
        modified: "newer",
        cache_revision: 4,
        snapshot_schema_version: 1,
        _cache_projection_version: 5,
        document: { name: "DCO-1", doctype: "Door Cutting Order", customer: "Updated Customer", pieces: [{ width_cm: 20 }] },
        form_context: { docinfo: { permissions: { read: 1, write: 1 } }, link_titles: {} },
        resources: {},
        completeness: { document: true },
    };
    const harness = boot({
        validation: { status: "version_mismatch", modified: "newer", cache_revision: 4 },
        batch: { orders: [replacement], permission_fingerprints: { "DCO-1": "fp" }, projection_version: 5 },
    });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const doc = await harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    assert.equal(doc.customer, "Local Customer");
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Updated Customer");
    assert.equal(harness.cache.committed.customer, undefined);
    assert.equal(harness.cache.committed.document.customer, "Updated Customer");
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, "local_then_updated");
});

test("a dirty order keeps the normal server open", async () => {
    const harness = boot({
        frm: { doctype: "Door Cutting Order", doc: { name: "DCO-1" }, is_dirty: () => true },
    });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const doc = await harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    assert.equal(doc.from, "network");
    assert.equal(harness.calls.length, 0);
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.metrics.dirty_document_bypasses, 1);
});

test("missing local view data is not returned as an empty successful payload", async () => {
    const harness = boot({ online: false });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    const cached = await harness.frappe.call({
        method: "almdina_erp.almdina_erp.services.notes_service.get_order_notes_context",
        args: { order_name: "DCO-1" },
    });
    assert.equal(cached.message.counts.order, 2);
    await assert.rejects(
        harness.frappe.call({
            method: "almdina_erp.almdina_erp.services.cost_permission_service.get_order_cost_snapshot",
            args: { order_name: "DCO-1" },
        }),
        (error) => error.almdina_local_missing === "costs"
    );
});

test("lost read access removes the protected local copy", async () => {
    const harness = boot({ validation: { status: "unavailable" } });
    let routed = null;
    harness.frappe.set_route = (...args) => { routed = args; };
    harness.frappe.model.remove_from_locals = (doctype, name) => { delete harness.locals[doctype][name]; };
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.frappe.model.with_doc("Door Cutting Order", "DCO-1");
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.cache.forgotten, true);
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"], undefined);
    assert.deepEqual(routed, ["List", "Door Cutting Order"]);
});
