"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../../public/js/door_cutting_order");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

async function run() {
    const frm = {
        doctype: "Door Cutting Order",
        doc: { name: "DCO-1", system_plan_json: { sheets: [{ id: "canonical" }] } },
        layout: { current_tab: { df: { fieldname: "results_tab" } } },
        fields_dict: { cutting_plan_html: { $wrapper: { html() { return ""; }, empty() {}, find() { return { length: 0 }; }, children() { return { length: 0 }; } }, df: {} } },
    };
    const window = {
        cur_frm: frm,
        dispatchEvent() {},
        AlmdinaDocumentContext: { formIdentity(form) { return `DCO::${form.doc.name}`; } },
        AlmdinaPlanWorkspaceAPI: {
            preview() { throw new Error("preview transport must stay unused"); },
            commitPreview() { throw new Error("preview commit must stay unused"); },
            load() {
                return Promise.resolve({
                    order_name: frm.doc.name,
                    plans: { system_draft: { snapshot_json: frm.doc.system_plan_json } },
                });
            },
        },
        AlmdinaPermissions: { canDocument() { return true; } },
        AlmdinaCuttingPlanRender: { build(_frm, plan) { return `<geometry id="${plan.sheets[0].id}"></geometry>`; } },
        AlmdinaPlanEditSessionUX: { isEditing() { return true; } },
        addEventListener() {},
        requestAnimationFrame(callback) { callback(); },
        setTimeout() { return 1; },
        clearTimeout() {},
    };
    const context = vm.createContext({
        window,
        CustomEvent: class { constructor(name, options) { this.name = name; this.detail = options.detail; } },
        frappe: { msgprint() {}, utils: { escape_html: String }, ui: { form: { on() {} } } },
        __: String,
        console,
        structuredClone,
    });
    vm.runInContext(read("core/door_cutting_order_workspace_store.js"), context);
    window.AlmdinaWorkspaceStore = context.window.AlmdinaWorkspaceStore;
    vm.runInContext(read("core/door_cutting_order_workspace_keep_paint.js"), context);
    vm.runInContext(read("cutting_plan/door_cutting_order_plan_preview_session.js"), context);
    vm.runInContext(read("cutting_plan/door_cutting_order_plan_workspace_state.js"), context);
    vm.runInContext(read("cutting_plan/door_cutting_order_plan_tabs_ux.js"), context);
    const preview = window.AlmdinaPlanPreviewSession;
    const workspace = window.AlmdinaPlanWorkspaceState;
    await workspace.load(frm);

    assert.equal(await preview.preview(frm, { packing_mode: "smart" }), false);
    assert.equal(preview.isReady(frm), false);
    assert.equal(workspace.displayedPlanForTab(frm, "System").snapshot_json.sheets[0].id, "canonical");
    assert.equal(workspace.planForTab(frm, "System").snapshot_json.sheets[0].id, "canonical");

    const store = workspace.storeFor(frm);
    store.beginEdit({ packing_mode: "smart" });
    store.patchDraft({ packing_mode: "optimal" });
    const before = store.snapshot();
    await workspace.load(frm, { force: true });
    const after = store.snapshot();
    assert.deepEqual(after.draft, before.draft);
    assert.equal(after.editing, true);
    store.cancelEdit();
    await workspace.load(frm, { force: true });
    assert.equal(store.snapshot().freshness, "fresh");
}

run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
