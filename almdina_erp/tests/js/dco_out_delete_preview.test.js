"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const printed = [];
const calls = [];
const windowObject = {
    document: { documentElement: { getAttribute() { return "rtl"; } } },
    confirm() { return true; },
};
windowObject.frappe = {
    call(options) { calls.push(options); },
    msgprint(message) { printed.push(String(message)); },
};
vm.runInNewContext(
    fs.readFileSync(path.join(root, "public/js/cnc/artcam_machining_ux.js"), "utf8"),
    { window: windowObject, frappe: windowObject.frappe },
    { filename: "artcam_machining_ux.js" }
);
vm.runInNewContext(
    fs.readFileSync(path.join(root, "public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"), "utf8"),
    { window: windowObject, frappe: windowObject.frappe },
    { filename: "door_cutting_order_operational_files_ux.js" }
);
const ux = windowObject.AlmdinaOperationalFilesUX;

function connectedState() {
    return {
        operations: {
            liner: "Local liner",
            sheet_perimeter: "Out bit",
            cut_path: "Local cut",
        },
        sources: { liner: "sheet", sheet_perimeter: "sheet", cut_path: "sheet" },
        factoryPresets: { cut_path: "Finish" },
        overrides: {
            "cut_path:A:outer": "Piece",
            "cut_path:sheet_perimeter": "Out bit",
        },
        order: ["liner", "sheet_perimeter", "cut_path"],
        confirmed: false,
        perimeterJoinMode: "connected",
        cutPathSequence: ["cut_path:sheet_perimeter", "cut_path:internals"],
        perimeterEarlyConfirmed: true,
        cncMachine: "MACHINE-1",
        sheetStops: {
            width_stop_side: "Left Side",
            width_stop_cm: 4,
            length_stop_side: "Bottom Side",
            length_stop_cm: 6,
        },
        stopDraft: { width: null, length: null },
        settingsRevision: 4,
    };
}

const separateSheet = {
    sheet_no: 1,
    settings_revision: 5,
    perimeter_join_mode: "separate",
    cnc_machine: "OTHER-MACHINE",
    operations: [
        { operation_key: "liner", tool_preset: "Server liner", preset_source: "sheet", factory_preset: "Finish" },
        { operation_key: "cut_path", tool_preset: "Server cut", preset_source: "sheet", factory_preset: "Finish" },
    ],
    paths: [{ path_key: "cut_path:A:outer", tool_preset: "Server piece" }],
};

const frm = { doc: { name: "DCO-1" } };
const workspace = { cutting_plan: "PLAN-1", plan_revision: 3, cnc_machines: [] };
const sheet = { sheet_no: 1, settings_revision: 4 };
const state = connectedState();
const before = ux.sheetGenerateArgs(frm, workspace, sheet, state);
assert.equal(before.perimeter_join_mode, "connected");
assert.ok(before.operation_order.includes("sheet_perimeter"));
assert.equal(before.operation_presets.sheet_perimeter, "Out bit");

const dialog = { _cncProgramPreviewRequest: 2 };
assert.equal(ux.previewResponseIsCurrent(dialog, state, 2, "connected"), true);

assert.equal(ux.applyWorkspaceSheet(state, separateSheet, { adoptOperations: true }), "adopted");
const after = ux.sheetGenerateArgs(frm, workspace, sheet, state);
assert.equal(after.perimeter_join_mode, "separate");
assert.equal(after.operation_order.includes("sheet_perimeter"), false);
assert.equal(after.operation_presets.sheet_perimeter, undefined);
assert.equal(after.operation_presets.cut_path, "Local cut");
assert.equal(after.operation_presets.liner, "Local liner");
assert.equal(after.cut_path_sequence, null);
assert.equal(after.perimeter_cut_early_confirmed, 0);
assert.equal(after.cnc_machine, "MACHINE-1");
assert.equal(after.width_stop_cm, 4);
assert.equal(after.base_revision, 5);
assert.equal(state.overrides["cut_path:sheet_perimeter"], undefined);
assert.equal(state.overrides["cut_path:A:outer"], "Piece");
assert.equal(ux.previewResponseIsCurrent(dialog, state, 2, "connected"), false);
dialog._cncProgramPreviewRequest = 3;
assert.equal(ux.previewResponseIsCurrent(dialog, state, 3, "separate"), true);

const untouched = connectedState();
untouched.perimeterJoinMode = "separate";
untouched.order = ["liner", "cut_path"];
delete untouched.operations.sheet_perimeter;
const sameMode = {
    sheet_no: 1,
    settings_revision: 6,
    perimeter_join_mode: "separate",
    operations: [
        { operation_key: "cut_path", tool_preset: "Replaced", preset_source: "sheet" },
    ],
    paths: [],
};
assert.equal(ux.applyWorkspaceSheet(untouched, sameMode), "revision");
assert.equal(untouched.operations.cut_path, "Local cut");
assert.equal(untouched.settingsRevision, 6);
assert.equal(ux.applyWorkspaceSheet(untouched, { settings_revision: 1, perimeter_join_mode: "connected" }), "stale");
assert.equal(untouched.perimeterJoinMode, "separate");

const detected = connectedState();
assert.equal(ux.applyWorkspaceSheet(detected, separateSheet), "adopted");
assert.equal(ux.sheetGenerateArgs(frm, workspace, sheet, detected).perimeter_join_mode, "separate");
assert.equal(detected.cncMachine, "MACHINE-1");

console.log("dco_out_delete_preview.test.js: ok");
