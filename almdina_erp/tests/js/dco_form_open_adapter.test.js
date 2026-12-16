"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/official_cache/door_cutting_order_form_open_adapter.js"),
    "utf8"
);

const listeners = {};
const formHandlers = {};
const calls = [];
let formOpen = null;
const frappe = {
    get_route: () => ["List", "Door Cutting Order"],
    router: { on(event, handler) { listeners[event] = handler; } },
    ui: { form: { on(doctype, handlers) { formHandlers[doctype] = handlers; } } },
    call(options) {
        calls.push(options);
        options.callback({ message: {
            status: "cache_miss",
            reason: "projection_incomplete_for_form_sync",
            reuse_allowed: false,
        } });
    },
};
const cache = {
    config: { projectionVersion: 4 },
    runtimeContext() { return { epoch: undefined, generation: 0, permissionDenied: false }; },
    registerFormOpen(adapter) { formOpen = Object.freeze(adapter); return formOpen; },
    get formOpen() { return formOpen; },
    async readOfficial() {
        return {
            metadata: {
                payload_present: true,
                pending_refresh: false,
                permission_invalidated: false,
                projection_version: 4,
                server_modified: "m",
                cache_revision: 3,
                permission_fingerprint: "fp",
                invalidation_generation: 0,
            },
            payload: { name: "DCO-1", modified: "m", cache_revision: 3 },
            tombstone: null,
        };
    },
};
const windowObject = {
    frappe,
    almdina: { dcoCache: cache },
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    cur_frm: null,
};
const performance = { now: () => 10 };
const context = vm.createContext({ window: windowObject, frappe, performance, Date, Promise, Object, String, Boolean, Number, console });
vm.runInContext(source, context, { filename: "door_cutting_order_form_open_adapter.js" });

const api = windowObject.almdina.dcoCache.formOpen;
assert.ok(api);
assert.equal(calls.length, 0, "disabled form-open cache must not call the server");

(async () => {
    await api.configure({ enabled: true });
    frappe.get_route = () => ["Form", "Door Cutting Order", "DCO-1"];
    listeners.change();
    await new Promise(resolve => setImmediate(resolve));
    const diagnostics = await api.diagnostics();
    assert.equal(calls.length, 1);
    assert.equal(diagnostics.metrics.open_attempts, 1);
    assert.equal(diagnostics.last_status, "cache_miss");
    assert.equal(diagnostics.metrics.cache_hits, 0);
    assert.equal(diagnostics.metrics.fallback_count, 1);
    assert.equal(typeof formHandlers["Door Cutting Order"].onload_post_render, "function");
    console.log("DCO form-open adapter passed");
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
