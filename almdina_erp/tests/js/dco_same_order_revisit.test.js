"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const handlers = {};
const jqueryListeners = {};
const routerListeners = {};
let route = ["Form", "Door Cutting Order", "DCO-A"];
const suspensions = [];

function source(relative) {
    return fs.readFileSync(path.resolve(__dirname, relative), "utf8");
}

const fakeWindow = {
    cur_frm: null,
    setTimeout(callback) {
        fakeWindow._deferred = callback;
        return 1;
    },
    clearTimeout() {},
    requestAnimationFrame(callback) {
        fakeWindow._frames = fakeWindow._frames || [];
        fakeWindow._frames.push(callback);
        return fakeWindow._frames.length;
    },
    addEventListener() {},
    AlmdinaPermissions: {
        version() { return 1; },
        can() { return true; },
        canDocument(_frm, capability) { return capability === "edit_order"; },
    },
    AlmdinaDcoRecovery: {
        LocalCheckpoint: {
            async suspendForDeparture(frm) {
                const editingAtFlush = Boolean(frm.__almdina_edit_session);
                await Promise.resolve();
                suspensions.push({
                    name: frm.doc.name,
                    editingAtFlush,
                    departed: Boolean(frm._almdinaDocumentVisitDeparted),
                });
                return { ok: true, value: null };
            },
            hasPendingEditDecision(frm) { return Boolean(frm.pendingEditDecision); },
            initializeEditForm(frm) { frm.recoveryReopened = true; },
        },
    },
};
fakeWindow.window = fakeWindow;

const fakeFrappe = {
    provide(target) {
        const parts = String(target).split(".");
        let cursor = fakeFrappe;
        if (parts[0] === "frappe") parts.shift();
        parts.forEach((part) => {
            cursor[part] = cursor[part] || {};
            cursor = cursor[part];
        });
    },
    get_route() { return route.slice(); },
    router: {
        on(event, callback) { routerListeners[event] = callback; },
    },
    ui: {
        form: {
            on(doctype, events) {
                handlers[doctype] = handlers[doctype] || {};
                Object.entries(events).forEach(([name, handler]) => {
                    handlers[doctype][name] = handlers[doctype][name] || [];
                    handlers[doctype][name].push(handler);
                });
            },
        },
    },
    model: { new_names: {} },
    show_alert() {},
    msgprint() {},
};
fakeFrappe.almdina = {};

function jqueryOn(event, callback) {
    jqueryListeners[event] = jqueryListeners[event] || [];
    jqueryListeners[event].push(callback);
}

const context = vm.createContext({
    window: fakeWindow,
    frappe: fakeFrappe,
    console,
    Object,
    Set,
    Map,
    WeakMap,
    Promise,
    Number,
    String,
    Boolean,
    $(target) {
        assert.equal(target, context.document);
        return { on: jqueryOn };
    },
    document: { addEventListener() {} },
});
context.window.window = context.window;

function run(relative) {
    vm.runInContext(source(relative), context, { filename: path.basename(relative) });
}

run("../../public/js/door_cutting_order/core/door_cutting_order_document_context.js");
run("../../public/js/door_cutting_order/core/door_cutting_order_edit_session_coordinator.js");
run("../../public/js/door_cutting_order/core/door_cutting_order_revision_ux.js");

function trigger(event, frm) {
    return Promise.all((handlers["Door Cutting Order"][event] || []).map((handler) => handler(frm)));
}

function order(name) {
    return {
        doctype: "Door Cutting Order",
        docname: name,
        doc: {
            doctype: "Door Cutting Order",
            name,
            docstatus: 0,
            status: "Draft",
            revision_state: "Current",
            current_production_stage: "",
            modified: "2026-11-29 10:00:00.000000",
        },
        is_new() { return false; },
        is_dirty() { return Boolean(this.dirty); },
        toggle_enable() {},
        remove_custom_button() {},
        add_custom_button() {},
        set_intro() {},
        page: {
            wrapper: { nodeType: 1, querySelector() { return null; } },
            clear_primary_action() {},
            set_primary_action(_label, handler) { this.primaryHandler = handler; },
        },
        toolbar: { current_status: null },
        reload_doc() {
            this.reloads = (this.reloads || 0) + 1;
            this.dirty = false;
            this.doc.customer = "OFFICIAL";
            return Promise.resolve();
        },
    };
}

async function boot(frm) {
    fakeWindow.cur_frm = frm;
    route = ["Form", "Door Cutting Order", frm.doc.name];
    await trigger("before_load", frm);
    await trigger("onload", frm);
    await trigger("refresh", frm);
}

(async () => {
    const frm = order("DCO-A");
    await boot(frm);
    const visit = fakeWindow.AlmdinaDocumentContext.capture(frm);
    assert.equal(await fakeWindow.AlmdinaOrderRevisionUX.enterEditSession(frm), true);
    frm.dirty = true;
    frm.doc.customer = "LOCAL-EDIT";
    frm.__almdina_preserve_edit_session_after_save = true;
    const generationDuringEdit = fakeWindow.AlmdinaDocumentContext.capture(frm).generation;

    await trigger("refresh", frm);
    assert.equal(fakeWindow.AlmdinaDocumentContext.capture(frm).generation, generationDuringEdit,
        "tab refresh, plan calculation, and in-form save keep the visit");
    assert.equal(fakeWindow.AlmdinaOrderRevisionUX.isEditSessionActive(frm), true,
        "an internal refresh does not end the edit session");

    jqueryListeners["form-unload"].forEach((listener) => listener(null, frm));
    assert.equal(suspensions.length, 0, "checkpoint protection starts before the session is released");
    assert.equal(frm.__almdina_edit_session, true);
    for (let step = 0; step < 8; step += 1) await Promise.resolve();
    assert.equal(suspensions.length, 1);
    assert.equal(suspensions[0].editingAtFlush, true, "the local checkpoint still sees the edit being protected");
    assert.equal(suspensions[0].departed, true);
    assert.equal(frm.__almdina_edit_session, false);
    assert.equal(frm.__almdina_edit_session_abandoned, true);
    assert.equal(frm.__almdina_preserve_edit_session_after_save, false,
        "a preserve-after-save flag cannot keep the session after leaving");
    assert.equal(fakeWindow.AlmdinaDocumentContext.capture(frm).generation, generationDuringEdit,
        "generation changes when the order is shown again, not merely when it is hidden");

    route = ["Form", "Door Cutting Order", frm.doc.name];
    await trigger("refresh", frm);
    const returned = fakeWindow.AlmdinaDocumentContext.capture(frm);
    assert.equal(returned.identity, visit.identity);
    assert.equal(returned.generation, visit.generation + 1);
    assert.equal(fakeWindow.AlmdinaDocumentContext.isCurrent(frm, visit), false);
    assert.equal(fakeWindow.AlmdinaOrderRevisionUX.isEditSessionActive(frm), false,
        "the same Form and order reopen in read mode");
    assert.equal(fakeWindow.AlmdinaDcoEditSessionCoordinator.snapshot(frm).phase, "idle");
    assert.equal(frm.doc.customer, "LOCAL-EDIT",
        "revision does not silently replace the cached document; recovery reloads the official copy");

    frm.pendingEditDecision = true;
    assert.equal(typeof frm.page.primaryHandler, "function");
    frm.page.primaryHandler();
    assert.equal(frm.recoveryReopened, true, "an unresolved EDIT draft is reopened instead of starting another session");
    assert.equal(fakeWindow.AlmdinaOrderRevisionUX.isEditSessionActive(frm), false);

    const other = order("DCO-B");
    route = ["Form", "Door Cutting Order", "DCO-B"];
    fakeWindow.cur_frm = other;
    await boot(other);
    assert.equal(fakeWindow.AlmdinaDocumentContext.capture(other).identity, "Door Cutting Order::DCO-B");
    assert.notEqual(
        fakeWindow.AlmdinaDocumentContext.capture(other).generation,
        fakeWindow.AlmdinaDocumentContext.capture(frm).generation
    );

    console.log("DCO same-order revisit regression passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
