"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.resolve(
    __dirname, "../../public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js"
), "utf8");

function node(children = {}) {
    const events = new Map();
    return {
        innerHTML: "",
        querySelector: selector => children[selector] || null,
        querySelectorAll: () => [],
        addEventListener(name, handler) {
            assert.ok(!events.has(name), `duplicate ${name} listener`);
            events.set(name, handler);
        },
        dispatch(name, target) { events.get(name)({ target }); },
    };
}

function control(attribute, value) {
    return {
        checked: true,
        closest(selector) { return selector === `[${attribute}]` ? this : null; },
        getAttribute(name) { return name === attribute ? value : null; },
    };
}

const cut = { association_id: "restored-cut", selection: { kind: "layer", operation_key: "cut_path" } };
const out = { association_id: "restored-out", selection: { kind: "sheet_perimeter" } };
const stops = {
    width_stop_side: "Right Side", width_stop_cm: 8,
    length_stop_side: "Top Side", length_stop_cm: 36,
};

function workspace(revision, machine, perimeter, associations, sheetStops = null) {
    return {
        eligible: true, can_prepare: true, cutting_plan: "PLAN", plan_revision: 3,
        cnc_machines: [{
            name: "ORDER-MACHINE", enabled: true, width_cm: 130, length_cm: 280,
            work_zero_position: "Bottom Left", width_stop_side: "Right Side", length_stop_side: "Top Side",
        }],
        sheets: [{
            sheet_no: 1, settings_revision: revision, operation_defaults_initialized: true,
            sheet_width_cm: 122, sheet_length_cm: 244,
            cnc_machine: machine, sheet_stops: sheetStops, perimeter_join_mode: perimeter,
            operations: [{ operation_key: "cut_path" }], paths: [],
            machining: { associations, profiles: [] },
        }],
    };
}

const body = node();
const root = node({ "[data-sheet-body]": body });
const main = node({ ".dco-cnc-sheet-page": root });
const rpc = [];
const confirms = [];
const messages = [];
let route = ["cnc-sheet-settings", "ORDER", "1"];
const frappe = {
    get_route: () => route,
    call(options) { rpc.push(options); },
    confirm(message, yes, no, primary, secondary) {
        confirms.push({ message, yes, no, primary, secondary });
    },
    msgprint(message) { messages.push(message); },
};
const window = { frappe, confirm: () => true };
vm.runInNewContext(source, { window, frappe, document: { documentElement: null }, setTimeout, clearTimeout });

async function flushSheetLoad() {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

async function runRestoreLifecycle() {
window.AlmdinaOperationalFilesUX.mountSheetSettingsPage(main, { orderName: "ORDER", sheetNo: 1 });
await flushSheetLoad();

function request(method, baseRevision) {
    const pending = rpc.shift();
    assert.ok(pending, `${method} must run in the same page visit`);
    assert.equal(pending.method.split(".").pop(), method);
    assert.equal(pending.args.base_revision, baseRevision);
    return pending;
}

function restore() {
    root.dispatch("click", control("data-restore-order-settings"));
    const confirmation = confirms.shift();
    assert.ok(confirmation);
    return confirmation;
}

const perimeterWarning = {
    exc_type: "ValidationError",
    almdina_error: {
        schema_version: 1,
        operation: "restore_cnc_sheet_from_order",
        outcome: "rejected",
        issues: [{ code: "PERIMETER_CUT_EARLY_UNCONFIRMED" }],
    },
};
const cutIssue = { code: "CUT_PATH_EARLY_UNCONFIRMED" };
const bothWarnings = {
    ...perimeterWarning,
    almdina_error: {
        ...perimeterWarning.almdina_error,
        issues: [cutIssue, ...perimeterWarning.almdina_error.issues],
    },
};

function warningDialog() {
    const dialog = confirms.shift();
    assert.ok(dialog, "an early perimeter must offer a choice");
    assert.match(dialog.message, /may let pieces move/);
    assert.equal(dialog.primary, "Continue");
    assert.equal(dialog.secondary, "Cancel");
    return dialog;
}

request("get_cnc_operational_workspace").callback({ message: workspace(19, "OLD-MACHINE", "separate", []) });
await flushSheetLoad();
restore().no();
assert.equal(rpc.length, 0);
restore().yes();
request("restore_cnc_sheet_from_order", 19).error(new Error("restore rejected"));
assert.equal(messages.length, 1);
const state = main.__cncSheetPageUi._almdinaSheet.state;
restore().yes();
request("restore_cnc_sheet_from_order", 19).error(perimeterWarning);
warningDialog().no();
assert.equal(state.sheetMutationInFlight, false);
assert.equal(state.settingsRevision, 19);
assert.equal(rpc.length, 0, "cancel does not retry the restore");
assert.equal(messages.length, 1, "a warning is shown as a choice, without an error dialog");

restore().yes();
const beforeConfirmation = request("restore_cnc_sheet_from_order", 19);
assert.ok(!beforeConfirmation.args.perimeter_cut_early_confirmed);
beforeConfirmation.error({ responseJSON: perimeterWarning });
warningDialog().yes();
const afterConfirmation = request("restore_cnc_sheet_from_order", 19);
assert.deepEqual({ ...afterConfirmation.args }, {
    ...beforeConfirmation.args,
    perimeter_cut_early_confirmed: 1,
});
assert.ok(!afterConfirmation.args.cut_path_early_confirmed, "the OUT warning only confirms OUT");
state.stopDraft.width = { side: "Left Side", value: "2" };
state.artcamForm = { association_id: "replaced" };
state.vectorSelection = ["replaced-vector"];
afterConfirmation.callback({
    message: workspace(20, "ORDER-MACHINE", "connected", [cut, out], stops),
});

assert.equal(state.sheetMutationInFlight, false, "restoration releases the mutation lock");
assert.equal(state.settingsRevision, 20);
assert.equal(state.cncMachine, "ORDER-MACHINE");
assert.equal(state.sheetStops.width_stop_cm, 8);
assert.equal(state.stopDraft.width, null);
assert.equal(state.artcamForm, null);
assert.equal(state.vectorSelection.length, 0);
assert.match(body.innerHTML, /value="ORDER-MACHINE" selected/);

body.dispatch("change", control("data-perimeter-join-mode", "separate"));
const disconnect = request("apply_cnc_perimeter_join", 20);
assert.equal(disconnect.args.target_mode, "separate");
disconnect.callback({ message: workspace(21, "ORDER-MACHINE", "separate", [cut], stops) });

body.dispatch("click", control("data-delete-association", cut.association_id));
const remove = request("delete_cnc_association", 21);
assert.equal(remove.args.association_id, cut.association_id);
assert.equal(remove.args.cnc_machine, "ORDER-MACHINE");
remove.callback({ message: workspace(22, "ORDER-MACHINE", "separate", [], stops) });
assert.equal(state.settingsRevision, 22);
assert.equal(state.sheetMutationInFlight, false);

restore().yes();
request("restore_cnc_sheet_from_order", 22).error(perimeterWarning);
const abandonedWarning = warningDialog();
route = ["Workspaces"];
abandonedWarning.yes();
assert.equal(state.sheetMutationInFlight, false);
assert.equal(state.settingsRevision, 22);
assert.equal(rpc.length, 0, "a confirmation from a previous page cannot start a write");

route = ["cnc-sheet-settings", "ORDER", "1"];
restore().yes();
request("restore_cnc_sheet_from_order", 22).error(perimeterWarning);
warningDialog().yes();
request("restore_cnc_sheet_from_order", 22).error(perimeterWarning);
assert.equal(confirms.length, 0, "a confirmed attempt is not prompted or retried again");
assert.equal(messages.length, 2);
assert.equal(rpc.length, 0);

restore().yes();
request("restore_cnc_sheet_from_order", 22).error(bothWarnings);
const bothDialog = warningDialog();
assert.match(bothDialog.message, /Cutting IN before the internal operations/);
bothDialog.yes();
const bothConfirmed = request("restore_cnc_sheet_from_order", 22);
assert.equal(bothConfirmed.args.cut_path_early_confirmed, 1);
assert.equal(bothConfirmed.args.perimeter_cut_early_confirmed, 1);
bothConfirmed.callback({ message: workspace(23, "ORDER-MACHINE", "connected", [cut, out], stops) });
assert.equal(state.settingsRevision, 23);
assert.equal(state.sheetMutationInFlight, false);

restore().yes();
request("restore_cnc_sheet_from_order", 23).error({
    ...bothWarnings,
    almdina_error: { ...bothWarnings.almdina_error, issues: [cutIssue] },
});
const inDialog = confirms.shift();
assert.match(inDialog.message, /Cutting IN before the internal operations/);
assert.doesNotMatch(inDialog.message, /Cutting the sheet perimeter/);
inDialog.yes();
const onlyInConfirmed = request("restore_cnc_sheet_from_order", 23);
assert.equal(onlyInConfirmed.args.cut_path_early_confirmed, 1);
assert.equal(onlyInConfirmed.args.perimeter_cut_early_confirmed, 0);
onlyInConfirmed.callback({ message: workspace(24, "ORDER-MACHINE", "separate", [cut], stops) });
assert.equal(state.settingsRevision, 24);

const copy = new Map([
    ["Cutting the sheet perimeter before milling may let pieces move after they separate from the board.",
        "قص محيط اللوح قبل التفريز قد يجعل القطع تتحرك بعد انفصالها عن اللوح."],
    ["Cutting IN before the internal operations may let pieces move after they separate from the board.",
        "تنفيذ قص IN قبل عمليات التشغيل الداخلية قد يجعل القطع تتحرك بعد انفصالها عن اللوح."],
    ["Continue", "متابعة"],
    ["Cancel", "إلغاء"],
]);
const arCatalog = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8").split(/\r?\n/);
for (const [key, value] of copy) assert.ok(arCatalog.includes(`${key},${value}`));
window.AlmdinaLocale = { translate: key => copy.get(key) || key };
restore().yes();
request("restore_cnc_sheet_from_order", 24).error(bothWarnings);
const arabicWarning = confirms.shift();
assert.match(arabicWarning.message, /قص محيط اللوح قبل التفريز/);
assert.match(arabicWarning.message, /قص IN قبل عمليات التشغيل الداخلية/);
assert.equal(arabicWarning.primary, "متابعة");
assert.equal(arabicWarning.secondary, "إلغاء");
arabicWarning.no();
assert.equal(state.sheetMutationInFlight, false);
assert.equal(rpc.length, 0);
console.log("CNC sheet restore confirms early cut order and adopts saved settings");
}

runRestoreLifecycle().catch((error) => {
    console.error(error);
    process.exit(1);
});
