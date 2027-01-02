"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.resolve(__dirname, "../../");
const presenterSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_preview_presenter.js"),
    "utf8"
);
const sessionSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_preview_session.js"),
    "utf8"
);
const controlsSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_controls_ux.js"),
    "utf8"
);
const jobSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_recalculation_job.js"),
    "utf8"
);
const catalog = fs.readFileSync(path.join(root, "translations/ar.csv"), "utf8");

assert.doesNotMatch(presenterSource, /dco-candidate-gallery/);
assert.doesNotMatch(presenterSource, /Continue search/);
assert.doesNotMatch(presenterSource, /Plan alternatives/);
assert.match(presenterSource, /function galleryMarkup\(_frm, canvas\) \{\s*return canvas;/);
assert.match(sessionSource, /preview sessions are no longer used/);
assert.doesNotMatch(sessionSource, /api\.preview\(orderName/);
assert.doesNotMatch(sessionSource, /api\.commitPreview/);
assert.doesNotMatch(sessionSource, /api\.continueSearch/);
assert.match(controlsSource, /await job\.enqueueManual\(frm, settings\)/);
assert.doesNotMatch(controlsSource, /await previews\.preview\(frm, settings\)/);
assert.match(jobSource, /Calculating the cutting plan/);
assert.doesNotMatch(jobSource, /POLL_MS|schedulePoll/);
assert.ok(catalog.includes("Calculating the cutting plan,جارٍ حساب خطة القص"));
assert.ok(catalog.includes("You can keep working in the rest of the system,يمكنك متابعة العمل في بقية النظام"));

const settings = {
    packing_mode: "smart",
    cutting_machine_type: "CNC Router",
    kerf_mm: 3,
    trim_margin_mm: 0,
    optimization_time_limit_sec: 10,
};
const messages = [];
const frm = { doctype: "Door Cutting Order", doc: { name: "DCO" } };
const windowObject = {
    cur_frm: frm,
    addEventListener() {},
    dispatchEvent() {},
    AlmdinaDocumentContext: { formIdentity: (form) => form.doc.name },
};
const context = vm.createContext({
    window: windowObject,
    frappe: { msgprint(message) { messages.push(String(message)); }, utils: { escape_html: String } },
    CustomEvent: class {},
    Date,
    __: (message) => message,
    console,
});
vm.runInContext(sessionSource, context);
vm.runInContext(presenterSource, context);
const owner = windowObject.AlmdinaPlanPreviewSession;
const presenter = windowObject.AlmdinaPlanPreviewPresenter;

async function firstPlanFlow() {
    const state = { status: "ready", data: { plans: {}, calculation_settings: settings }, editing: false };
    const first = {
        doctype: "Door Cutting Order",
        doc: { name: "FIRST", status: "Draft" },
        fields_dict: {},
        is_new: () => false,
        trigger() {},
    };
    let enqueueCalls = 0;
    const surface = {
        cur_frm: first,
        addEventListener() {},
        requestAnimationFrame() { return 1; },
        AlmdinaPermissions: { canDocument: (_frm, capability) => capability === "recalculate_plan" },
        AlmdinaPlanWorkspaceAPI: {},
        AlmdinaPlanWorkspaceState: {
            snapshot: () => state,
            activePlan: () => null,
            storeFor: () => ({ beginEdit(seed) { state.editing = true; state.draft = seed; } }),
        },
        AlmdinaPlanWorkspacePresenterAdapter: { activeSettings: () => settings },
        AlmdinaPlanRecalculationJob: {
            isActive: () => false,
            async enqueueManual() { enqueueCalls += 1; return true; },
        },
        AlmdinaPlanEditSessionUX: {
            syncPhaseLocks() {},
            canEditPlanSettings: () => false,
            isEditing: () => state.editing,
            startEditing() { assert.fail("settings-edit authority required for initial calculation"); },
        },
        AlmdinaTextBoardPlanUX: { preparePlanInputs: async () => true },
    };
    const ctx = vm.createContext({
        window: surface,
        frappe: { ui: { form: { on() {} } }, msgprint() { assert.fail("unexpected dialog"); } },
        console,
        __: (message) => message,
    });
    vm.runInContext(controlsSource, ctx);
    assert.equal(surface.AlmdinaPlanControlsUX.canCalculate(first), true);
    assert.equal(await surface.AlmdinaPlanControlsUX.runRecalculation(first), true);
    assert.equal(enqueueCalls, 1);
    assert.equal(state.editing, false);
}

async function run() {
    assert.equal(await owner.preview(frm, settings), false);
    assert.equal(await owner.selectCandidate(frm, "b"), false);
    assert.equal(await owner.continueSearch(frm), false);
    assert.equal(await owner.commit(frm), false);
    assert.equal(presenter.galleryMarkup(frm, "<canvas></canvas>"), "<canvas></canvas>");
    assert.ok(messages.length >= 1);
    await firstPlanFlow();
    console.log("Background recalculation replaced gallery, continuation and preview save");
}
run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
