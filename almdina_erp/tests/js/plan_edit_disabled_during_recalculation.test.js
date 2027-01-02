"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function source(relativePath) {
    return fs.readFileSync(path.resolve(__dirname, "../../public/js", relativePath), "utf8");
}

function settings() {
    return {
        packing_mode: "smart",
        cutting_machine_type: "CNC Router",
        kerf_mm: 3,
        trim_margin_mm: 0,
        optimization_time_limit_sec: 10,
        deduct_edge_thickness: 1,
    };
}

function environment({ allowed = true } = {}) {
    const events = [];
    const listeners = {};
    const state = {
        status: "ready",
        data: {
            approved_plan: "",
            plans: { system_draft: { name: "CP-1" } },
        },
        editing: false,
        dirty: false,
        draft: null,
    };
    const frm = {
        doctype: "Door Cutting Order",
        doc: {
            doctype: "Door Cutting Order",
            name: "DCO-PLAN-EDIT",
            docstatus: 0,
            revision_state: "Current",
            status: "Draft",
        },
        fields_dict: {},
        is_new() { return false; },
        is_dirty() { return false; },
        trigger(name) { events.push(name); },
    };
    const jobState = { active: false };
    const fakeWindow = {
        cur_frm: frm,
        addEventListener(name, handler) {
            listeners[name] = listeners[name] || [];
            listeners[name].push(handler);
        },
        CustomEvent: class CustomEvent {
            constructor(type, init) {
                this.type = type;
                this.detail = init && init.detail;
            }
        },
        dispatchEvent(event) {
            events.push(event.type);
            (listeners[event.type] || []).forEach((handler) => handler(event));
        },
        AlmdinaDocumentContext: {
            capture(target) {
                return Object.freeze({
                    identity: `Door Cutting Order::${target.doc.name}`,
                    generation: 1,
                });
            },
            isCurrent(target, token) {
                return fakeWindow.cur_frm === target
                    && token.identity === `Door Cutting Order::${target.doc.name}`;
            },
            scheduleFrame(_target, _key, callback) { callback(); return 1; },
        },
        AlmdinaPermissions: {
            canDocument(_target, capability) {
                return allowed && capability === "edit_optimizer_settings";
            },
            version() { return 1; },
        },
        AlmdinaPlanWorkspacePresenterAdapter: { activeSettings() { return settings(); }, project() {} },
        AlmdinaPlanFieldAccessAdapter: { apply() {} },
        AlmdinaPlanWorkspaceState: {
            storeFor() {
                return {
                    snapshot() { return state; },
                    beginEdit(seed) { state.editing = true; state.draft = { ...seed }; },
                    cancelEdit() { state.editing = false; state.draft = null; },
                };
            },
            snapshot() { return state; },
            activePlan() { return { settings: settings() }; },
            load() { return Promise.resolve(state); },
        },
        AlmdinaPlanRecalculationJob: {
            isActive() { return jobState.active; },
        },
        AlmdinaOrderRevisionUX: { canOfferEditSession() { return true; } },
        AlmdinaCostEditSessionUX: { canEditCostWorkspace() { return true; } },
    };
    const fakeFrappe = {
        ui: { form: { on() {} } },
        msgprint() {},
        utils: { escape_html(value) { return String(value); } },
    };
    const context = vm.createContext({
        window: fakeWindow,
        frappe: fakeFrappe,
        console,
        Object,
        Set,
        String,
        Number,
        Boolean,
        Promise,
        CustomEvent: class CustomEvent {
            constructor(type, init) {
                this.type = type;
                this.detail = init && init.detail;
            }
        },
    });
    fakeWindow.window = fakeWindow;
    vm.runInContext(source("door_cutting_order/core/door_cutting_order_edit_session_coordinator.js"), context);
    vm.runInContext(source("door_cutting_order/cutting_plan/door_cutting_order_plan_edit_session_ux.js"), context);
    vm.runInContext(source("door_cutting_order/core/door_cutting_order_page_edit_action_ux.js"), context);
    return { frm, window: fakeWindow, state, events, jobState, coordinator: fakeWindow.AlmdinaDcoEditSessionCoordinator };
}

(async () => {
    const env = environment();
    const editor = env.window.AlmdinaPlanEditSessionUX;
    const page = env.window.AlmdinaPageEditActionUX;

    env.jobState.active = true;
    env.window.dispatchEvent({ type: "almdina:plan-recalculation-updated" });
    assert.equal(editor.canEditPlanSettings(env.frm), false, "plan edit stays blocked while calculation is queued or running");
    assert.equal(page.canEdit(env.frm, "plan"), false);
    assert.equal(page.canEdit(env.frm, "order"), true, "order edit stays available during plan calculation");
    assert.equal(page.canEdit(env.frm, "cost"), true, "cost edit stays available during plan calculation");
    assert.equal(env.coordinator.canStart(env.frm, "plan"), false, "coordinator cannot start a plan edit session during calculation");
    assert.equal(await editor.startEditing(env.frm), false, "programmatic plan edit start is blocked during calculation");
    assert.equal(env.state.editing, false);

    env.jobState.active = false;
    env.window.dispatchEvent({ type: "almdina:plan-recalculation-updated" });
    assert.equal(editor.canEditPlanSettings(env.frm), true, "plan edit returns after calculation ends when permissions allow");
    assert.equal(page.canEdit(env.frm, "plan"), true);

    const denied = environment({ allowed: false });
    denied.jobState.active = true;
    assert.equal(denied.window.AlmdinaPlanEditSessionUX.canEditPlanSettings(denied.frm), false);
    denied.jobState.active = false;
    assert.equal(
        denied.window.AlmdinaPlanEditSessionUX.canEditPlanSettings(denied.frm),
        false,
        "ending calculation must not bypass missing edit permissions"
    );

    const jobSource = source("door_cutting_order/cutting_plan/door_cutting_order_plan_recalculation_job.js");
    const pageSource = source("door_cutting_order/core/door_cutting_order_page_edit_action_ux.js");
    const previewSource = source("door_cutting_order/cutting_plan/door_cutting_order_plan_preview_edit_ux.js");
    assert.match(jobSource, /status: "queued"/);
    assert.doesNotMatch(jobSource, /setInterval\(/);
    assert.match(pageSource, /Wait until the cutting plan calculation finishes\./);
    assert.match(pageSource, /almdina:plan-recalculation-updated/);
    assert.match(previewSource, /calculationBlocksPlanEdit\(frm\)/);
    assert.match(previewSource, /!calculationBlocksPlanEdit\(frm\)/);

    console.log("Plan edit disable-during-recalculation tests passed");
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
