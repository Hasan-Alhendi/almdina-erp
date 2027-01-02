"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function source(file) {
    return fs.readFileSync(path.resolve(__dirname, "../../public/js/door_cutting_order", file), "utf8");
}

async function run() {
    const calls = [];
    const frm = {
        doctype: "Door Cutting Order",
        doc: { doctype: "Door Cutting Order", name: "DCO-1", docstatus: 0, status: "Draft" },
        is_new() { return false; },
        trigger() {},
    };
    let editing = false;
    const window = {
        cur_frm: frm,
        addEventListener() {},
        dispatchEvent() {},
        requestAnimationFrame(callback) { callback(); },
        AlmdinaPlanEditSessionUX: {
            isEditing() { return editing; },
            startEditing() { editing = true; return true; },
            cancelEditing() { editing = false; return true; },
            syncPhaseLocks() {},
        },
        AlmdinaPlanWorkspaceState: {
            storeFor() {
                return { snapshot() { return { draft: { packing_mode: "smart", kerf_mm: 4 } }; } };
            },
            snapshot() {
                return {
                    status: "ready",
                    editing,
                    draft: { packing_mode: "smart", kerf_mm: 4 },
                    data: { calculation_settings: { packing_mode: "smart", kerf_mm: 3 } },
                };
            },
        },
        AlmdinaPlanWorkspacePresenterAdapter: {
            activeSettings() { return { packing_mode: "smart", kerf_mm: 4 }; },
        },
        AlmdinaPlanRecalculationJob: {
            async enqueueManual(_frm, settings) {
                calls.push(["enqueue", settings.kerf_mm]);
                return true;
            },
        },
        AlmdinaWorkspaceSyncCoordinator: {
            invalidate() {},
            async refresh() {},
        },
    };
    const context = vm.createContext({
        window,
        frappe: { ui: { form: { on() {} } }, msgprint() {}, show_alert() {} },
        console,
        __: String,
        Promise,
    });
    vm.runInContext(source("cutting_plan/door_cutting_order_plan_preview_edit_ux.js"), context);
    editing = true;
    assert.equal(await window.AlmdinaPlanEditSessionUX.saveEditing(frm), true);
    assert.deepEqual(calls, [["enqueue", 4]]);
    assert.equal(editing, false, "enqueue closes the plan edit projection without claiming a durable save");
    assert.doesNotMatch(source("cutting_plan/door_cutting_order_plan_preview_edit_ux.js"), /commitPreview/);
    console.log("Plan save now enqueues background recalculation instead of committing a preview");
}

run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
