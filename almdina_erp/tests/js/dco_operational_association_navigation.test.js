"use strict";

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "../..");
const calls = [];
const printed = [];
const confirms = [];

function matches(node, selector) {
    const attr = String(selector).match(/^\[([^\]=]+)(?:="([^"]*)")?\]$/);
    if (!attr) return false;
    if (attr[2] === undefined) return Object.prototype.hasOwnProperty.call(node.attrs, attr[1]);
    return String(node.attrs[attr[1]]) === attr[2];
}

function descendants(node, selector, includeSelf) {
    const found = [];
    function walk(current, allow) {
        if (allow && matches(current, selector)) found.push(current);
        (current.children || []).forEach(child => walk(child, true));
    }
    walk(node, includeSelf);
    return found;
}

function queryAll(node, selector) {
    const parts = String(selector).trim().split(/\s+/);
    let level = descendants(node, parts[0], false);
    for (let index = 1; index < parts.length; index += 1) {
        const next = [];
        level.forEach(match => descendants(match, parts[index], false).forEach(hit => next.push(hit)));
        level = next;
    }
    return level;
}

function element(attrs) {
    const node = {
        attrs: Object.assign({}, attrs),
        children: [],
        parent: null,
        dataset: {},
        classList: { toggle() {}, add() {}, remove() {} },
        listeners: {},
        value: attrs.value == null ? "" : String(attrs.value),
        textContent: "",
        hidden: false,
        disabled: false,
        checked: false,
        setAttribute(name, value) {
            this.attrs[name] = String(value);
            if (name === "data-artcam-bound") this.dataset.artcamBound = String(value);
        },
        getAttribute(name) {
            return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
        },
        addEventListener(type, fn) {
            (this.listeners[type] || (this.listeners[type] = [])).push(fn);
        },
        append(child) {
            this.children.push(child);
            child.parent = this;
            return child;
        },
        querySelector(selector) {
            return queryAll(this, selector)[0] || null;
        },
        querySelectorAll(selector) {
            return queryAll(this, selector);
        },
        closest(selector) {
            let current = this;
            while (current) {
                if (matches(current, selector)) return current;
                current = current.parent;
            }
            return null;
        },
        matches(selector) {
            return matches(this, selector);
        },
    };
    return node;
}

function emit(node, type) {
    (node.listeners[type] || []).forEach(fn => fn({
        type,
        target: node,
        preventDefault() {},
    }));
}

const windowObject = {
    document: { documentElement: { getAttribute() { return "rtl"; } } },
    confirm(message) {
        confirms.push(String(message));
        return false;
    },
};
windowObject.frappe = {
    call(options) {
        calls.push(options);
        if (options && typeof options.error === "function" && options.__fail) {
            options.error({ message: "That machining operation is not on this sheet." });
            if (!options.silent) windowObject.frappe.msgprint(`cleanup:${options.__fail}`);
        }
    },
    msgprint(message) {
        printed.push(String(message));
    },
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
const artcam = windowObject.AlmdinaArtcamMachining;

function association(id, name, source, vectors, depth) {
    const selection = source === "selected_vectors"
        ? { kind: "selected_vectors", vector_ids: vectors }
        : { kind: "layer", operation_key: source };
    return {
        association_id: id,
        name,
        profile_id: `profile:${id}`,
        selection,
        vector_ids: vectors,
        local_values: {
            final_depth_mm: depth,
            tool_preset: `preset:${id}`,
            tool_values: { stepdown_mm: depth + 1 },
        },
        toolpath_id: `toolpath:${id}`,
    };
}

const cut = association("cut", "Saved cut", "cut_path", ["cut_path:A:outer"], 12);
const liner = association("liner", "Saved liner", "liner", ["liner:A:primary"], 4);
const picked = association("picked", "Saved pocket", "selected_vectors", ["cut_path:A:hole"], 6);

function freshState() {
    return {
        artcamForm: {
            association_id: "cut",
            name: "Unsaved name",
            source: "layer:cut_path",
            profile_id: "profile:cut",
            fields: { final_depth_mm: "99" },
            tool: { stepdown_mm: "7" },
        },
        vectorSelection: ["cut_path:temporary"],
        sections: {},
    };
}

const beforeNavigation = calls.length;
const state = freshState();
assert.equal(ux.showSavedAssociation(state, liner), true);
assert.equal(confirms.length, 0);
assert.equal(calls.length, beforeNavigation);
assert.equal(state.artcamForm.association_id, "liner");
assert.equal(state.artcamForm.name, "Saved liner");
assert.equal(state.artcamForm.fields.final_depth_mm, 4);
assert.equal(state.artcamForm.tool.stepdown_mm, 5);
assert.deepEqual(state.vectorSelection, ["liner:A:primary"]);
assert.equal(liner.toolpath_id, "toolpath:liner");
assert.equal(cut.toolpath_id, "toolpath:cut");

state.artcamForm.name = "Changed again";
state.artcamForm.fields.final_depth_mm = "40";
state.artcamForm.tool.stepdown_mm = "3";
state.vectorSelection = ["cut_path:leaked"];
ux.showSavedAssociation(state, cut);
assert.equal(confirms.length, 0);
assert.equal(calls.length, beforeNavigation);
assert.equal(state.artcamForm.name, "Saved cut");
assert.equal(state.artcamForm.fields.final_depth_mm, 12);
assert.equal(state.artcamForm.tool.stepdown_mm, 13);
assert.deepEqual(state.vectorSelection, ["cut_path:A:outer"]);
assert.equal(state.artcamForm.source, "layer:cut_path");

ux.showSavedAssociation(state, picked);
assert.equal(state.artcamForm.source, "selected_vectors");
assert.deepEqual(state.vectorSelection, ["cut_path:A:hole"]);
assert.equal(state.artcamForm.name, "Saved pocket");
ux.showSavedAssociation(state, liner);
ux.showSavedAssociation(state, cut);
assert.equal(state.artcamForm.association_id, "cut");
assert.equal(state.artcamForm.name, "Saved cut");
assert.notDeepEqual(state.vectorSelection, ["liner:A:primary"]);
assert.equal(calls.length, beforeNavigation);
assert.equal(confirms.length, 0);

const host = element({ "data-artcam-root": "1" });
const editor = host.append(element({ "data-artcam-editor": "1" }));
editor.append(element({ "data-field": "name", value: "Edited cut" }));
editor.append(element({ "data-field": "source", value: "layer:cut_path" }));
editor.append(element({ "data-field": "profile_id", value: "profile:cut" }));
editor.append(element({ "data-field": "final_depth_mm", value: "15" }));
host.append(element({ "data-artcam-status": "1" }));
host.append(element({ "data-artcam-calculate": "1" }));
const wrapper = element({});
wrapper.append(host);
const sheet = {
    sheet_no: 1,
    machining: {
        associations: [cut, liner],
        profiles: [],
        availability: { vectors: [] },
    },
};
const calcState = freshState();
calcState.artcamForm = {
    association_id: "cut",
    name: "Saved cut",
    source: "layer:cut_path",
    profile_id: "profile:cut",
    fields: { final_depth_mm: 12 },
    tool: {},
};
let pending = null;
const previousCall = windowObject.frappe.call;
windowObject.frappe.call = function call(options) {
    calls.push(options);
    pending = options;
};
const workspaces = [];
artcam.bind(wrapper, {
    sheet,
    workspace: { can_prepare: true },
    state: calcState,
    getArgs() { return { order_name: "DCO-1", sheet_no: 1 }; },
    beginMutation() { return ux.beginSheetMutation(calcState); },
    finishMutation(request) { return ux.finishSheetMutation(calcState, request); },
    onWorkspace(workspace) { workspaces.push(workspace); },
});
emit(host, "submit");
assert.equal(calls.length, beforeNavigation + 1);
assert.equal(calls[calls.length - 1].args.toolpath_name, "Edited cut");
assert.equal(calls[calls.length - 1].args.vector_associations[0].local_values.final_depth_mm, "15");
const firstCall = calls.length;
emit(host, "submit");
assert.equal(calls.length, firstCall, "a second calculation waits for the first");
const viewedToken = calcState.artcamViewToken;
ux.showSavedAssociation(calcState, liner);
assert.notEqual(calcState.artcamViewToken, viewedToken);
assert.equal(calcState.artcamForm.name, "Saved liner");
assert.deepEqual(calcState.vectorSelection, ["liner:A:primary"]);
async function finishNavigation() {
pending.callback({ message: { sheets: [{ sheet_no: 1, machining: { associations: [cut, liner] } }] } });
await Promise.resolve();
assert.equal(calcState.artcamForm.association_id, "liner");
assert.equal(calcState.artcamForm.name, "Saved liner");
assert.deepEqual(calcState.vectorSelection, ["liner:A:primary"]);
assert.equal(workspaces.length, 1);
assert.equal(calcState.artcamBusy, false);
assert.equal(liner.toolpath_id, "toolpath:liner");

const savedState = freshState();
savedState.artcamViewToken = 0;
const savedHost = element({ "data-artcam-root": "1" });
const savedEditor = savedHost.append(element({ "data-artcam-editor": "1" }));
savedEditor.append(element({ "data-field": "name", value: "Calculated cut" }));
savedEditor.append(element({ "data-field": "source", value: "layer:cut_path" }));
savedEditor.append(element({ "data-field": "profile_id", value: "profile:cut" }));
savedEditor.append(element({ "data-field": "final_depth_mm", value: "16" }));
savedHost.append(element({ "data-artcam-status": "1" }));
const savedWrapper = element({});
savedWrapper.append(savedHost);
const savedCalls = calls.length;
artcam.bind(savedWrapper, {
    sheet,
    workspace: { can_prepare: true },
    state: savedState,
    getArgs() { return { order_name: "DCO-1", sheet_no: 1 }; },
    beginMutation() { return ux.beginSheetMutation(savedState); },
    finishMutation(request) { return ux.finishSheetMutation(savedState, request); },
    onWorkspace() {},
});
emit(savedHost, "submit");
assert.equal(calls.length, savedCalls + 1);
const savedPayload = calls[calls.length - 1].args;
assert.equal(savedPayload.toolpath_name, "Calculated cut");
assert.equal(savedPayload.vector_associations.find(row => row.association_id === "cut").local_values.final_depth_mm, "16");
calls[calls.length - 1].callback({ message: { sheets: [] } });
await Promise.resolve();
assert.equal(savedState.artcamForm.name, "");
assert.equal(savedState.artcamForm.fromSaved, false);
assert.deepEqual(savedState.vectorSelection, []);

windowObject.frappe.call = function call(options) {
    calls.push(options);
    if (typeof options.error === "function") {
        options.error({ message: "That machining operation is not on this sheet." });
    }
    if (!options.silent) windowObject.frappe.msgprint("cleanup");
};
const joinState = { perimeterJoinMode: "separate", settingsRevision: 2 };
const printedBefore = printed.length;
ux.applyPerimeterJoinMode(
    { doc: { name: "DCO-1" } },
    null,
    { cutting_plan: "PLAN-1", plan_revision: 1 },
    { sheet_no: 1, machining: { associations: [cut] } },
    joinState,
    "connected"
);
assert.equal(calls[calls.length - 1].silent, true);
assert.equal(printed.length, printedBefore + 1);
assert.equal(printed[printed.length - 1], "That machining operation is not on this sheet.");
assert.ok(!printed.some(message => message === "cleanup"));

const confirmBefore = confirms.length;
const callsBeforeDisconnect = calls.length;
ux.applyPerimeterJoinMode(
    { doc: { name: "DCO-1" } },
    null,
    { cutting_plan: "PLAN-1", plan_revision: 1 },
    {
        sheet_no: 1,
        machining: { associations: [{ association_id: "out", selection: { kind: "sheet_perimeter" } }] },
    },
    { perimeterJoinMode: "connected", settingsRevision: 2 },
    "separate"
);
assert.equal(calls.length, callsBeforeDisconnect);
assert.ok(confirms.length > confirmBefore);
assert.ok(confirms[confirms.length - 1].includes("no CUT operation"));

windowObject.frappe.call = previousCall;
console.log("dco_operational_association_navigation.test.js: ok");
}

finishNavigation().catch(error => {
    console.error(error);
    process.exit(1);
});
