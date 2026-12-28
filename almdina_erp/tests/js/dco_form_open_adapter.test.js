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
    const multi = [];
    const networkGets = [];
    const withDoc = [];
    const rendered = [];
    const reads = [];
    const router = [];
    const cacheConfigure = [];
    const locals = {};
    const docinfo = {};
    const state = {
        calls, multi, networkGets, withDoc, rendered, reads, router, cacheConfigure,
        stopped: false, releaseRead: null, refreshCount: 0, required: [], failRefresh: Boolean(options.failRefresh),
        asyncPresentation: Boolean(options.asyncPresentation),
        presentationDelay: Number(options.presentationDelay || 0),
        delayIdentity: Boolean(options.delayIdentity),
    };
    let releaseValidation = null;
    const frappe = {
        boot: { sitename: "site1.local" },
        session: { user: "user@example.com" },
        _link_titles: {},
        pages: {},
        get_route: () => ["List", "Door Cutting Order"],
        get_route_str() { return this.get_route().join("/"); },
        router: { on(_event, handler) { router.push(handler); } },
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
            with_doc(doctype, name, callback, errorCallback) {
                withDoc.push({ doctype, name, hasErrorCallback: typeof errorCallback === "function" });
                const cached = locals[doctype] && locals[doctype][name] && docinfo[doctype] && docinfo[doctype][name];
                if (cached && typeof errorCallback !== "function") {
                    if (callback) callback(name);
                    return Promise.resolve(locals[doctype][name]);
                }
                networkGets.push(name);
                if (options.online === false) {
                    return Promise.reject(Object.assign(new Error("Failed to fetch"), { status: 0 }));
                }
                return new Promise((resolve) => {
                    setTimeout(() => {
                        locals[doctype] = locals[doctype] || {};
                        locals[doctype][name] = { doctype, name, from: "network", customer: "Server Customer" };
                        docinfo[doctype] = docinfo[doctype] || {};
                        docinfo[doctype][name] = { doctype, name, permissions: { read: 1, write: 1 } };
                        if (callback) callback(name);
                        resolve(locals[doctype][name]);
                    }, 0);
                });
            },
            with_doctype() {},
        },
        call(method, args, callback) {
            if (typeof method === "string") {
                multi.push({ method, args, callback: typeof callback });
                if (method === "frappe.desk.listview.get_list_settings" && (!args || !args.doctype)) {
                    throw new TypeError("get_list_settings() missing 1 required positional argument: 'doctype'");
                }
                if (typeof callback === "function") callback({ message: { ok: true } });
                return;
            }
            const callOptions = method || {};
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
        async configure(value) { cacheConfigure.push(value); return { enabled: true }; },
        async readOfficial(name) {
            reads.push(name);
            if (options.deferRead) {
                return new Promise((resolve) => {
                    state.releaseRead = () => resolve(options.local === undefined ? localSnapshot(name) : options.local);
                });
            }
            if (typeof options.local === "function") return options.local(name);
            return options.local === undefined ? localSnapshot(name) : options.local;
        },
        async commitSnapshot(payload) { cache.committed = payload; return { stored: true }; },
        async mergeSnapshotResources() { return { stored: true }; },
        async forgetOfficial() { cache.forgotten = true; return true; },
        stop() { state.stopped = true; },
    };
    const windowObject = {
        frappe,
        almdina: { dcoCache: cache },
        locals,
        localStorage: (() => {
            const values = new Map();
            return {
                getItem(key) { return values.has(key) ? values.get(key) : null; },
                setItem(key, value) { values.set(key, String(value)); },
                removeItem(key) { values.delete(key); },
            };
        })(),
        navigator: { onLine: options.online !== false },
        cur_frm: options.frm || null,
        AlmdinaDcoWorkspaceAssetRegistry: options.registry || null,
        AlmdinaDcoFormAssetBootstrap: options.bootstrap || null,
        addEventListener() {},
        document: { getElementById() { return null; }, createElement() { return { appendChild() {} }; }, head: { appendChild() {} } },
    };
    frappe.require = (asset) => {
        state.required.push(asset);
        if (typeof options.onRequire === "function") return options.onRequire(asset, windowObject);
        windowObject.AlmdinaDcoFormAssetBootstrap = windowObject.AlmdinaDcoFormAssetBootstrap || {
            load() {
                windowObject.AlmdinaDcoFormBundle = { ready: true };
                return Promise.resolve(true);
            },
        };
        windowObject.AlmdinaDcoWorkspaceAssetRegistry = windowObject.AlmdinaDcoWorkspaceAssetRegistry || {
            displayFeatures: () => ["plan", "cost"],
            isLoaded: () => true,
            prepare() {
                return Promise.resolve({
                    results: [
                        { feature: "plan", ok: true },
                        { feature: "cost", ok: true },
                    ],
                });
            },
            diagnostics: () => ({}),
        };
        return Promise.resolve();
    };
    const context = vm.createContext({
        window: windowObject,
        frappe,
        locals,
        state,
        navigator: windowObject.navigator,
        document: windowObject.document,
        performance: { now: () => 5, mark() {} },
        __: (message) => message,
        Date, Promise, Object, String, Boolean, Number, JSON, Math, Set, Map, console,
        setTimeout, clearTimeout,
    });
    vm.runInContext(`
        frappe.views = { formview: {} };
        frappe.views.FormFactory = class FormFactory {
            show() {
                const route = frappe.get_route();
                const pageName = frappe.get_route_str();
                if (frappe.pages && frappe.pages[pageName]) return;
                return this.show_doc(route);
            }
            show_doc(route) {
                const doctype = route[1];
                const name = route.slice(2).join("/");
                const doc = locals[doctype] && locals[doctype][name];
                const info = frappe.model.get_docinfo(doctype, name);
                const fresh = doc && doc.__last_sync_on && (Date.now() - new Date(doc.__last_sync_on).getTime()) < 5000;
                if (doc && info && (doc.__islocal || fresh)) {
                    this.render(doctype, name);
                    return;
                }
                return this.fetch_and_render(doctype, name, doctype);
            }
            fetch_and_render(doctype, name) {
                return frappe.model.with_doc(doctype, name, () => this.render(doctype, name), () => {});
            }
            make(route) {
                return this.show_doc(route);
            }
            render(doctype, name) {
                const page = frappe.views.formview[doctype] || (frappe.views.formview[doctype] = { frm: createForm(doctype) });
                page.frm.refresh(name);
                state.rendered.push(name);
                window.cur_frm = page.frm;
            }
            clear_attachment_preview_state() {}
        };
        function createForm(doctype) {
            return {
                doctype,
                docname: "",
                doc: null,
                setup_done: false,
                grids: [],
                opendocs: {},
                disable_save() {},
                enable_save() {},
                refresh(docname) {
                    state.refreshCount += 1;
                    if (state.failRefresh) {
                        throw new TypeError("Cannot read properties of undefined (reading 'go_to_page')");
                    }
                    if (docname && !state.delayIdentity) this.switch_doc(docname);
                    this.doc = locals[doctype] && locals[doctype][this.docname];
                    window.cur_frm = this;
                    if (this.docname && !this.setup_done) {
                        this.setup_done = true;
                        this.grids = [{
                            grid: {
                                data: null,
                                wrapper: null,
                                grid_pagination: null,
                                make() {
                                    this.wrapper = {};
                                    this.grid_pagination = { go_to_page() {} };
                                },
                            },
                        }];
                    }
                    if (state.asyncPresentation) {
                        this.script_manager = this.script_manager || {};
                        setTimeout(() => {
                            if (docname && state.delayIdentity) this.switch_doc(docname);
                            this.doc = locals[doctype] && locals[doctype][this.docname];
                            if (this.docname && !this.setup_done) {
                                this.setup_done = true;
                                this.grids = [{
                                    grid: {
                                        data: null,
                                        wrapper: {},
                                        grid_pagination: { go_to_page() {} },
                                        make() {
                                            this.wrapper = {};
                                            this.grid_pagination = { go_to_page() {} };
                                        },
                                    },
                                }];
                            }
                            this.__almdina_dco_fields_generation = this.__almdina_dco_switch_generation;
                            this.grids.forEach((table) => {
                                if (table.grid && !table.grid.grid_pagination) table.grid.make();
                            });
                        }, state.presentationDelay || 0);
                    }
                },
                switch_doc(docname) {
                    this.grids.forEach((grid_obj) => {
                        grid_obj.grid.visible_columns = null;
                        grid_obj.grid.grid_pagination.go_to_page(1, true);
                    });
                    this.docname = docname;
                },
            };
        }
    `, context);
    const originalCall = frappe.call;
    const originalWithDoc = frappe.model.with_doc;
    vm.runInContext(source, context, { filename: "door_cutting_order_form_open_adapter.js" });
    return {
        api: cache.formOpen,
        frappe,
        locals,
        docinfo,
        state,
        cache,
        originalCall,
        originalWithDoc,
        window: windowObject,
        release: () => releaseValidation && releaseValidation(),
        factory() { return new frappe.views.FormFactory(); },
    };
}

function localSnapshot(name = "DCO-1") {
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
            name,
            modified: "m",
            cache_revision: 3,
            snapshot_schema_version: 1,
            document: { name, doctype: "Door Cutting Order", customer: "Local Customer", pieces: [{ width_cm: 12 }] },
            form_context: { docinfo: { comments: [{ content: "saved" }], permissions: { read: 1, write: 1 } }, link_titles: { "Customer::C": "Customer" } },
            resources: {
                notes: { order: name, counts: { order: 2 } },
                plan_workspace: { order_name: name, plans: { system_draft: { name: "PLAN" } } },
                lifecycle: { order_name: name, status: "Draft" },
                stage_context: { order_name: name, active_stage_type: "cutting" },
                operational_files: { order_name: name, eligible: true, sheets: [] },
            },
            completeness: { document: true, notes: true, plan_workspace: true, lifecycle: true, stage_context: true, operational_files: true, activities: true, costs: "not_permitted" },
        },
        tombstone: null,
    };
}

function leave(harness, route) {
    harness.frappe.get_route = () => route;
    harness.state.router.forEach((handler) => handler());
}

test("the installed Frappe form calls go_to_page before it changes docname", (t) => {
    const formPath = path.resolve(__dirname, "../../../../frappe/frappe/public/js/frappe/form/form.js");
    if (!fs.existsSync(formPath)) {
        t.skip("Frappe source is not checked out beside this app");
        return;
    }
    const formSource = fs.readFileSync(formPath, "utf8");
    const gridSource = fs.readFileSync(
        path.resolve(__dirname, "../../../../frappe/frappe/public/js/frappe/form/grid.js"),
        "utf8"
    );
    const tableSource = fs.readFileSync(
        path.resolve(__dirname, "../../../../frappe/frappe/public/js/frappe/form/controls/table.js"),
        "utf8"
    );
    const switchStart = formSource.indexOf("switch_doc(docname) {");
    const switchDoc = formSource.slice(switchStart, formSource.indexOf("check_reload()", switchStart));
    const paginationCall = switchDoc.indexOf("grid_pagination.go_to_page");
    const docnameAssignment = switchDoc.indexOf("this.docname = docname");
    assert.ok(paginationCall > 0);
    assert.ok(docnameAssignment > paginationCall);
    assert.match(gridSource, /!this\.wrapper && this\.make\(\)/);
    assert.match(gridSource, /this\.grid_pagination = new GridPagination/);
    assert.match(tableSource, /this\.grid = new Grid\(/);
    assert.ok(source.includes("prepareGridsForDocumentSwitch"));
    assert.ok(source.indexOf("prepareGridsForDocumentSwitch(frm)") < source.indexOf("factory.render(layoutName, name)"));
    assert.equal(source.includes("model.with_doc ="), false);
    assert.equal(source.includes("api.call ="), false);
});

test("the adapter does not replace Frappe call or with_doc", () => {
    assert.equal(source.includes("installCallGuard"), false);
    assert.equal(source.includes("model.with_doc ="), false);
    assert.equal(source.includes("api.call ="), false);
    const harness = boot();
    assert.equal(harness.frappe.call, harness.originalCall);
    assert.equal(harness.frappe.model.with_doc, harness.originalWithDoc);
    return harness.api.configure({ enabled: true }).then(() => harness.api.configure({ enabled: false })).then(() => {
        assert.equal(harness.frappe.call, harness.originalCall);
        assert.equal(harness.frappe.model.with_doc, harness.originalWithDoc);
        assert.equal(harness.frappe.call.__almdinaLocalFirst, undefined);
        assert.equal(harness.frappe.model.with_doc.__almdinaLocalFirst, undefined);
        assert.equal(harness.state.stopped, false);
        assert.equal(harness.state.cacheConfigure.some((value) => value && value.enabled === true), true);
    });
});

test("list settings keep Frappe's multi-argument call, including while local-first is enabled", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["List", "Door Cutting Order"];
    harness.frappe.call("frappe.desk.listview.get_list_settings", { doctype: "Door Cutting Order" }, () => {});
    harness.frappe.call({ method: "frappe.client.get_list", args: { doctype: "Customer" }, callback() {} });
    assert.equal(harness.state.multi[0].method, "frappe.desk.listview.get_list_settings");
    assert.equal(harness.state.multi[0].args.doctype, "Door Cutting Order");
    assert.equal(harness.state.calls.includes("frappe.client.get_list"), true);
    assert.equal(harness.state.reads.length, 0);
    assert.equal(harness.state.rendered.length, 0);
});

test("a cached order renders before validation and does not call with_doc", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await Promise.resolve();
    assert.equal(harness.state.networkGets.length, 0);
    assert.equal(harness.state.withDoc.length, 0);
    await opened;
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Local Customer");
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].pieces[0].width_cm, 12);
    assert.equal(harness.docinfo["Door Cutting Order"]["DCO-1"].permissions.write, 0);
    assert.equal(harness.state.rendered.at(-1), "DCO-1");
    const before = await harness.api.diagnostics();
    assert.equal(before.last_source, "local_snapshot");
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    const after = await harness.api.diagnostics();
    assert.equal(after.last_source, "local_then_revalidated");
    assert.equal(harness.docinfo["Door Cutting Order"]["DCO-1"].permissions.write, 1);
    assert.equal(JSON.stringify(after).includes("Local Customer"), false);
});

test("an ordinary pending refresh keeps the last local snapshot open", async () => {
    const harness = boot({
        local: (name) => ({
            ...localSnapshot(name),
            metadata: { ...localSnapshot(name).metadata, pending_refresh: true },
            tombstone: { generation: 1, kind: "refresh", reason: "version_check" },
        }),
    });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.equal(harness.state.rendered.at(-1), "DCO-1");
    assert.equal(harness.state.networkGets.length, 0);
    assert.equal((await harness.api.diagnostics()).last_source, "local_snapshot");
});

test("FormFactory still forces a server getdoc when the error callback is present", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    harness.locals.Customer = { "CUST-1": { doctype: "Customer", name: "CUST-1", customer_name: "Cached" } };
    harness.docinfo.Customer = { "CUST-1": { doctype: "Customer", name: "CUST-1", permissions: { read: 1 } } };
    harness.frappe.model.docinfo.Customer = harness.docinfo.Customer;
    harness.frappe.get_route = () => ["Form", "Customer", "CUST-1"];
    await harness.factory().show_doc(["Form", "Customer", "CUST-1"]);
    assert.equal(harness.state.withDoc[0].doctype, "Customer");
    assert.equal(harness.state.withDoc[0].hasErrorCallback, true);
    assert.deepEqual(harness.state.networkGets, ["CUST-1"]);
    assert.equal(harness.state.reads.length, 0);
});

test("an uncached order opens through the original form fetch", async () => {
    const harness = boot({ local: null });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-9"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-9"]);
    assert.deepEqual(harness.state.networkGets, ["DCO-9"]);
    assert.equal(harness.state.withDoc[0].hasErrorCallback, true);
    assert.equal(harness.locals["Door Cutting Order"]["DCO-9"].from, "network");
});

test("disabled local-first uses the original form fetch", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: false });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.deepEqual(harness.state.networkGets, ["DCO-1"]);
    assert.equal(harness.state.calls.length, 0);
    assert.equal(harness.state.reads.length, 0);
});

test("stored form resources are served without a network read, and a missing offline resource is not an empty payload", async () => {
    const harness = boot({ online: false });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    let costLoads = 0;
    const notes = await harness.api.readResource({
        key: "notes",
        orderName: "DCO-1",
        formView: true,
        load: () => Promise.resolve({ message: { counts: { order: 0 } } }),
    });
    assert.equal(notes.message.counts.order, 2);
    await assert.rejects(
        harness.api.readResource({
            key: "costs",
            orderName: "DCO-1",
            formView: true,
            load: () => { costLoads += 1; return Promise.resolve({ message: { total_cost_usd: 0 } }); },
        }),
        (error) => error.almdina_local_missing === "costs"
    );
    assert.equal(costLoads, 0);
    const plan = await harness.api.readResource({
        key: "plan_workspace",
        orderName: "DCO-1",
        formView: true,
        present: (data) => data,
        load: () => Promise.resolve(null),
    });
    assert.equal(plan.plans.system_draft.name, "PLAN");
});

test("a late local read is ignored after leaving the order", async () => {
    const harness = boot({ deferRead: true });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    leave(harness, ["List", "Door Cutting Order"]);
    harness.state.releaseRead();
    await opened;
    assert.equal(harness.state.rendered.includes("DCO-1"), false);
    assert.equal(harness.locals["Door Cutting Order"], undefined);
    assert.equal(harness.state.networkGets.length, 0);
});

test("rapid navigation does not paint the first order over the second", async () => {
    const pending = [];
    const harness = boot({
        local: (name) => new Promise((resolve) => pending.push({ name, resolve })),
    });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const first = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-2"];
    const second = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-2"]);
    pending.find((item) => item.name === "DCO-1").resolve(localSnapshot("DCO-1"));
    await first;
    assert.equal(harness.state.rendered.includes("DCO-1"), false);
    pending.find((item) => item.name === "DCO-2").resolve(localSnapshot("DCO-2"));
    await second;
    assert.equal(harness.state.rendered.at(-1), "DCO-2");
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"], undefined);
    assert.equal(harness.locals["Door Cutting Order"]["DCO-2"].customer, "Local Customer");
});

test("a dirty order and a lost read permission keep the previous safety behavior", async () => {
    const dirty = boot({
        frm: { doctype: "Door Cutting Order", doc: { name: "DCO-1", __unsaved: 1 }, is_dirty: () => true },
    });
    await dirty.api.configure({ enabled: true });
    dirty.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await dirty.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.deepEqual(dirty.state.networkGets, []);
    assert.equal(dirty.state.rendered.length, 0);
    assert.equal((await dirty.api.diagnostics()).metrics.dirty_document_bypasses, 1);
    assert.equal((await dirty.api.diagnostics()).last_source, "local_dirty");

    const revoked = boot({ validation: { status: "unavailable" } });
    let routed = null;
    revoked.frappe.set_route = (...args) => { routed = args; };
    revoked.frappe.model.remove_from_locals = (doctype, name) => { delete revoked.locals[doctype][name]; };
    await revoked.api.configure({ enabled: true });
    revoked.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await revoked.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    revoked.release();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(revoked.cache.forgotten, true);
    assert.equal(revoked.locals["Door Cutting Order"]["DCO-1"], undefined);
    assert.deepEqual(routed, ["List", "Door Cutting Order"]);
});

test("a clean cached Form with an abandoned edit marker can reopen locally", async () => {
    const harness = boot({
        frm: {
            doctype: "Door Cutting Order",
            doc: { name: "DCO-1", __unsaved: 0 },
            __almdina_edit_session_abandoned: true,
            is_dirty: () => false,
        },
    });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.equal(harness.state.networkGets.length, 0);
    assert.equal(harness.state.rendered.at(-1), "DCO-1");
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.metrics.dirty_document_bypasses, 0);
    assert.equal(diagnostics.open.dirty_document_reason, null);
});

test("a changed server copy still replaces the visible snapshot only after it arrives", async () => {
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
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Local Customer");
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Updated Customer");
    assert.equal(harness.cache.committed.document.customer, "Updated Customer");
    assert.equal((await harness.api.diagnostics()).last_source, "local_then_updated");
});

test("offline validation keeps the local order", async () => {
    const harness = boot({ online: false, validationError: Object.assign(new Error("Failed to fetch"), { status: 0 }) });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, "offline_snapshot");
    assert.equal(diagnostics.last_reason, "offline");
    assert.equal(harness.state.networkGets.length, 0);
});

test("opening one stored order then another then the first keeps each document identity", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    const factory = harness.factory();
    for (const name of ["DCO-1", "DCO-2", "DCO-1"]) {
        harness.frappe.get_route = () => ["Form", "Door Cutting Order", name];
        await factory.show_doc(["Form", "Door Cutting Order", name]);
        assert.equal(harness.frappe.views.formview["Door Cutting Order"].frm.docname, name);
        assert.equal(harness.frappe.views.formview["Door Cutting Order"].frm.doc.name, name);
        assert.equal(harness.state.rendered.at(-1), name);
    }
    assert.equal(harness.state.networkGets.length, 0);
    const open = (await harness.api.diagnostics()).open;
    assert.equal(open.requested_name, "DCO-1");
    assert.equal(open.displayed_name, "DCO-1");
    assert.equal(open.last_completed_stage, "server_validation_started");
    assert.equal(open.blocking_network, false);
});

test("a refresh that throws go_to_page is not recorded as a visible local form", async () => {
    const harness = boot({ failRefresh: true });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.equal(harness.state.rendered.length, 0);
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, null);
    assert.equal(diagnostics.open.last_completed_stage, "form_render_failed");
    assert.equal(diagnostics.open.failure_detail, "grid_pagination_missing");
    assert.equal(diagnostics.open.displayed_name === "DCO-1" && diagnostics.last_source === "local_snapshot", false);
});

test("local open waits for the form bundle and does not render when it fails", async () => {
    const harness = boot();
    await harness.api.prepareResources();
    delete harness.window.AlmdinaDcoFormBundle;
    let started = 0;
    harness.window.AlmdinaDcoFormAssetBootstrap = {
        load() {
            started += 1;
            return Promise.reject(new Error("Door Cutting Order form bundle did not become ready"));
        },
    };
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    assert.equal(started, 1);
    assert.equal(harness.state.rendered.length, 0);
    assert.equal(harness.state.networkGets.length, 0);
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.open.last_completed_stage, "form_resources_failed");
    assert.equal(diagnostics.open.failure_reason, "form_resources_unavailable");
    assert.equal(diagnostics.open.form_bundle_ready, false);
    assert.equal(diagnostics.last_source, null);
});

test("local open does not render before the form bundle is ready", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    delete harness.window.AlmdinaDcoFormBundle;
    let releaseBundle;
    harness.window.AlmdinaDcoFormAssetBootstrap = {
        load() {
            return new Promise((resolve) => { releaseBundle = resolve; });
        },
    };
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.state.rendered.length, 0);
    harness.window.AlmdinaDcoFormBundle = Object.freeze({ ready: true });
    releaseBundle(true);
    await opened;
    assert.equal(harness.state.rendered.at(-1), "DCO-1");
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.open.form_bundle_ready, true);
    assert.equal(diagnostics.open.form_ready, true);
    assert.equal(diagnostics.open.displayed_name, "DCO-1");
    assert.equal(diagnostics.open.requested_name, "DCO-1");
    assert.equal(diagnostics.open.last_completed_stage, "server_validation_started");
    assert.equal(diagnostics.last_source, "local_snapshot");
    assert.equal(harness.state.refreshCount, 1);
});

test("an async form lifecycle is not marked visible before its refresh paint", async () => {
    const harness = boot({ asyncPresentation: true });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    let settled = false;
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]).then(() => { settled = true; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    assert.equal((await harness.api.diagnostics()).last_source, null);
    await opened;
    assert.equal(settled, true);
    assert.equal((await harness.api.diagnostics()).last_source, "local_snapshot");
    assert.equal(harness.frappe.views.formview["Door Cutting Order"].frm.docname, "DCO-1");
});

test("an uncached offline order reports a missing local copy instead of calling getdoc", async () => {
    const harness = boot({ local: null, online: false });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-9"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-9"]);
    assert.equal(harness.state.rendered.length, 0);
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.open.failure_reason, "no_local_snapshot");
    assert.equal(diagnostics.last_source, null);
});

test("enabling local-first clears a stale disabled reason", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: false });
    assert.equal((await harness.api.diagnostics()).last_reason, "disabled");
    await harness.api.configure({ enabled: true });
    assert.notEqual((await harness.api.diagnostics()).last_reason, "disabled");
});

test("display preparation loads the form bundle before the first order and fails closed without the workspace registry", async () => {
    const missing = boot({ onRequire() { return Promise.resolve(); } });
    const failed = await missing.api.prepareResources();
    assert.deepEqual(missing.state.required, [
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
    ]);
    assert.equal(failed.open.failure_detail, "form_bundle");
    assert.equal(failed.open.render_state, "form_resources_failed");

    const requested = [];
    let registryMissing;
    registryMissing = boot({
        onRequire() { return Promise.resolve(); },
        bootstrap: {
            load() {
                registryMissing.window.AlmdinaDcoFormBundle = { ready: true };
                return Promise.resolve(true);
            },
        },
    });
    const registryFailed = await registryMissing.api.prepareResources();
    assert.equal(registryFailed.open.failure_detail, "workspace_registry");
    assert.equal(registryFailed.open.form_ready, false);

    let ready;
    ready = boot({
        bootstrap: {
            load() {
                ready.window.AlmdinaDcoFormBundle = { ready: true };
                return Promise.resolve(true);
            },
        },
        registry: {
            displayFeatures: () => ["plan", "cost"],
            isLoaded: (name) => name === "plan" || name === "cost",
            prepare(options) {
                requested.push(options.features.slice());
                return Promise.resolve({
                    results: options.features.map((feature) => ({ feature, ok: true })),
                });
            },
            diagnostics: () => ({}),
        },
    });
    const prepared = await ready.api.prepareResources();
    assert.deepEqual(requested, [["plan", "cost"]]);
    assert.equal(prepared.open.render_state, "form_resources_ready");
    assert.equal(requested.some((features) => features.includes("operational_files")), false);
    assert.deepEqual(ready.state.required, [
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
    ]);
});

test("concurrent form resource preparation shares one asset flight", async () => {
    let release;
    const blocked = new Promise((resolve) => { release = resolve; });
    let harness;
    harness = boot({
        async onRequire() {
            await blocked;
        },
        bootstrap: {
            load() {
                harness.window.AlmdinaDcoFormBundle = { ready: true };
                return Promise.resolve(true);
            },
        },
        registry: {
            displayFeatures: () => ["plan", "cost"],
            isLoaded: () => true,
            prepare(options) {
                return Promise.resolve({
                    results: options.features.map((feature) => ({ feature, ok: true })),
                });
            },
            diagnostics: () => ({}),
        },
    });
    const first = harness.api.prepareResources();
    const second = harness.api.prepareResources();
    for (let i = 0; i < 20 && harness.state.required.length === 0; i += 1) {
        await Promise.resolve();
    }
    assert.equal(harness.state.required.length, 1, "overlapping warmups must not start a second prerequisite load");
    release();
    await Promise.all([first, second]);
    assert.deepEqual(harness.state.required, [
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_document_context.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js",
        "/assets/almdina_erp/js/door_cutting_order/core/door_cutting_order_form_asset_bootstrap.js",
    ]);
});

test("prefetch is not stopped when the user is on the list", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    leave(harness, ["List", "Customer"]);
    assert.equal(harness.state.stopped, false);
    assert.equal(typeof harness.cache.readOfficial, "function");
    assert.equal(typeof harness.cache.configure, "function");
    assert.equal(harness.state.reads.length, 0);
});

test("a slow async paint is treated as preparation, not a final render failure", async () => {
    const harness = boot({ asyncPresentation: true, presentationDelay: 4500 });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await new Promise((resolve) => setTimeout(resolve, 4100));
    const during = await harness.api.diagnostics();
    assert.equal(during.last_source, null);
    assert.notEqual(during.open.failure_reason, "form_render_failed");
    assert.equal(during.open.last_completed_stage, "form_render_started");
    await opened;
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, "local_snapshot");
    assert.equal(diagnostics.open.displayed_name, "DCO-1");
    assert.equal(diagnostics.open.failure_reason, null);
});

test("local open waits for document identity instead of failing immediately", async () => {
    const harness = boot({ asyncPresentation: true, delayIdentity: true, presentationDelay: 30 });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, "local_snapshot");
    assert.equal(diagnostics.open.displayed_name, "DCO-1");
    assert.notEqual(diagnostics.open.failure_reason, "form_identity_mismatch");
});

test("a painted local form recovers the DCO presentation before it is shown", async () => {
    const harness = boot({ asyncPresentation: true, presentationDelay: 40 });
    await harness.api.configure({ enabled: true });
    let recovered = 0;
    harness.window.AlmdinaDcoFormPresentationOwner = {
        recover() { recovered += 1; return recovered >= 2; },
        isReady() { return recovered >= 2; },
    };
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.last_source, "local_snapshot");
    assert.equal(diagnostics.open.displayed_name, "DCO-1");
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Local Customer");
    assert.ok(recovered >= 2);
});

test("a late successful paint clears a previous render failure for the same order", async () => {
    const harness = boot({ asyncPresentation: true, presentationDelay: 40 });
    await harness.api.configure({ enabled: true });
    let ready = false;
    harness.window.AlmdinaDcoFormPresentationOwner = {
        recover() { return ready; },
        isReady() { return ready; },
    };
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await new Promise((resolve) => setTimeout(resolve, 80));
    ready = true;
    await opened;
    const diagnostics = await harness.api.diagnostics();
    assert.equal(diagnostics.open.displayed_name, "DCO-1");
    assert.equal(diagnostics.last_source, "local_snapshot");
});

test("a cached order stays fully rendered while server validation is delayed", async () => {
    const harness = boot();
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    const during = await harness.api.diagnostics();
    assert.equal(during.last_source, "local_snapshot");
    assert.equal(during.open.displayed_name, "DCO-1");
    assert.equal(during.open.server_validation, "started");
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Local Customer");
    assert.equal(harness.state.networkGets.length, 0);
    harness.release();
    await new Promise((resolve) => setImmediate(resolve));
    const after = await harness.api.diagnostics();
    assert.equal(after.last_source, "local_then_revalidated");
    assert.equal(harness.state.refreshCount, 1);
});

test("online open waits for local-first enable instead of falling back to getdoc", async () => {
    const harness = boot();
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.state.networkGets.length, 0);
    await harness.api.configure({ enabled: true });
    await opened;
    assert.equal(harness.state.networkGets.length, 0);
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Local Customer");
});

test("a matching server copy does not refresh the visible form", async () => {
    const harness = boot({ autoValidate: true });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    await harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(harness.state.refreshCount, 1);
    assert.equal((await harness.api.diagnostics()).last_source, "local_then_revalidated");
});

test("DCO form events do not wait for unrelated outstanding AJAX", async () => {
    const harness = boot();
    const waits = [];
    harness.frappe.request = { ajax_count: 2 };
    harness.frappe.after_server_call = () => {
        waits.push("wait");
        return new Promise(() => {});
    };
    harness.frappe.run_serially = async (tasks) => {
        for (const task of tasks) await task();
    };
    harness.frappe.get_doc = () => ({});
    const handlers = {
        refresh: {
            new_style: [
                function first() { return undefined; },
                function second() { harness.state.refreshCount += 1; },
            ],
            old_style: [],
        },
    };
    function ScriptManager() {}
    ScriptManager.prototype.trigger = function originalTrigger() {
        waits.push("original");
        return harness.frappe.after_server_call();
    };
    ScriptManager.prototype.get_handlers = function get_handlers(eventName) {
        return handlers[eventName] || { new_style: [], old_style: [] };
    };
    harness.frappe.ui.form.ScriptManager = ScriptManager;
    await harness.api.configure({ enabled: true });
    const manager = new ScriptManager();
    manager.frm = { doctype: "Door Cutting Order", docname: "DCO-1", doc: {}, cscript: {} };
    await manager.trigger("refresh");
    assert.deepEqual(waits, []);
    assert.equal(harness.state.refreshCount, 1);

    manager.frm = { doctype: "Customer", docname: "CUST-1", doc: {}, cscript: {} };
    const pending = manager.trigger("refresh");
    assert.deepEqual(waits, ["original", "wait"]);
    assert.equal(typeof pending.then, "function");
});

test("preparing state stays on the form host and never hides the desk body", () => {
    assert.equal(source.includes("body.classList.toggle(\"almdina-dco-open-preparing\""), false);
    assert.equal(source.includes("body.classList.remove(\"almdina-dco-open-preparing\")"), true);
    assert.equal(source.includes("deferUntilLocalFormVisible"), true);
});

test("re-enabling local-first during an in-flight open still paints the same order", async () => {
    const harness = boot({ deferRead: true });
    await harness.api.configure({ enabled: true });
    harness.frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    const opened = harness.factory().show_doc(["Form", "Door Cutting Order", "DCO-1"]);
    await Promise.resolve();
    await harness.api.configure({ enabled: true, fromCache: true, syncCache: false });
    harness.state.releaseRead();
    await opened;
    assert.equal(harness.state.rendered.at(-1), "DCO-1");
    assert.equal(harness.locals["Door Cutting Order"]["DCO-1"].customer, "Local Customer");
    const status = await harness.api.diagnostics();
    assert.equal(status.open.displayed_name, "DCO-1");
    assert.notEqual(status.open.render_state, "open_requested");
});
