"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const operatorPath = path.join(
    __dirname,
    "../../public/js/door_cutting_order/order_entry/door_cutting_order_operator_ux.js"
);

function node(tag) {
    const children = [];
    const attributes = {};
    const classes = new Set();
    const self = {
        tagName: String(tag || "div").toUpperCase(),
        nodeType: 1,
        children,
        parentElement: null,
        dataset: {},
        textContent: "",
        value: "",
        disabled: false,
        isConnected: true,
        classList: {
            add(...names) { names.forEach(name => classes.add(name)); },
            remove(...names) { names.forEach(name => classes.delete(name)); },
            toggle(name, force) {
                const next = force == null ? !classes.has(name) : Boolean(force);
                if (next) classes.add(name);
                else classes.delete(name);
                return next;
            },
            contains(name) { return classes.has(name); },
        },
        setAttribute(name, value) { attributes[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(attributes, name) ? attributes[name] : null; },
        removeAttribute(name) { delete attributes[name]; },
        appendChild(child) {
            child.parentElement = self;
            children.push(child);
            return child;
        },
        querySelector(selector) {
            return self.querySelectorAll(selector)[0] || null;
        },
        querySelectorAll(selector) {
            const found = [];
            const visit = item => {
                (item.children || []).forEach(child => {
                    if (matches(child, selector)) found.push(child);
                    visit(child);
                });
            };
            visit(self);
            return found;
        },
        remove() {
            const parent = self.parentElement;
            if (!parent) return;
            const index = parent.children.indexOf(self);
            if (index >= 0) parent.children.splice(index, 1);
            self.parentElement = null;
        },
        closest(selector) {
            let current = self;
            while (current) {
                if (matches(current, selector)) return current;
                current = current.parentElement;
            }
            return null;
        },
    };
    return self;
}

function matches(item, selector) {
    if (selector === "tr[data-row-name]") return item.tagName === "TR" && Boolean(item.dataset.rowName);
    let field = selector.match(/^\[data-field='([^']+)'\]$/);
    if (field) return item.dataset.field === field[1];
    field = selector.match(/^input\[data-field='([^']+)'\]$/);
    if (field) return item.tagName === "INPUT" && item.dataset.field === field[1];
    field = selector.match(/^\[data-field-error='([^']+)'\]$/);
    if (field) return item.dataset.fieldError === field[1];
    if (selector === "tr.dco-virtual-row") {
        return item.tagName === "TR" && item.classList.contains("dco-virtual-row");
    }
    const check = selector.match(/^\.dco-check-toggle\[data-check-field='([^']+)'\]$/);
    if (check) return item.classList.contains("dco-check-toggle") && item.dataset.checkField === check[1];
    return false;
}

const messages = [];
const window = {};
const sandbox = {
    window,
    document: {
        activeElement: null,
        documentElement: { getAttribute() { return "rtl"; } },
        getElementById() { return null; },
    },
    frappe: {
        ui: { form: { on() {} } },
        utils: { escape_html(value) { return String(value); } },
        msgprint(message) { messages.push(message); },
    },
    __: (message, values) => {
        let text = String(message);
        if (Array.isArray(values)) {
            values.forEach((value, index) => {
                text = text.replace(`{${index}}`, String(value));
            });
        }
        return text;
    },
    setTimeout(callback) { callback(); return 1; },
    clearTimeout() {},
    console,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    Set,
    Map,
    MutationObserver: class MutationObserver {
        observe() {}
        disconnect() {}
    },
    CustomEvent: class CustomEvent {
        constructor(type, init = {}) {
            this.type = type;
            this.bubbles = Boolean(init.bubbles);
        }
    },
};
window.frappe = sandbox.frappe;
let resizes = 0;
window.AlmdinaClippedCornerGeometry = {
    isCornerCut(row) { return Boolean(row && (row.piece_type === "Clipped Corner" || row.piece_type === "L-Shaped Corner")); },
    resizeSnapshot(row) { return { width_cm: row.width_cm, length_cm: row.length_cm }; },
    preserveRemainingOnResize(row) {
        if (row.piece_type !== "Clipped Corner") return false;
        resizes += 1;
        row.corner_resized = true;
        return true;
    },
};
let board = { length: 280, width: 210, valid: true };
window.AlmdinaOrderDimensionValidation = {
    boardDimensions() { return board; },
    positiveNumber(value) {
        const number = Number(String(value == null ? "" : value).replace(",", "."));
        return Number.isFinite(number) && number > 0 ? number : null;
    },
};

vm.runInNewContext(fs.readFileSync(operatorPath, "utf8"), sandbox, { filename: operatorPath });
const api = window.AlmdinaDoorCuttingFastEntry;

function field(name, value) {
    const input = node("input");
    input.dataset.field = name;
    input.value = value == null ? "" : String(value);
    return input;
}

function error(name) {
    const item = node("div");
    item.dataset.fieldError = name;
    return item;
}

function formFor(piece) {
    const width = field("width_cm", piece.width_cm);
    const length = field("length_cm", piece.length_cm);
    const qty = field("qty", piece.qty);
    const tr = node("tr");
    tr.dataset.rowName = piece.name;
    [width, length, qty, error("width_cm"), error("length_cm")].forEach(child => tr.appendChild(child));
    const root = node("div");
    root.appendChild(tr);
    const frm = {
        doc: {
            name: "ORD-1",
            status: "Draft",
            docstatus: 0,
            pieces: [piece],
        },
        fields_dict: { pieces_fast_entry: { $wrapper: { get: () => root } } },
        dirtyCount: 0,
        triggers: [],
        dirty() { frm.dirtyCount += 1; },
        script_manager: {
            trigger(fieldname) {
                frm.triggers.push(fieldname);
                return Promise.resolve();
            },
        },
    };
    return { frm, width, length, qty, tr };
}

const piece = {
    name: "piece-1",
    idx: 1,
    doctype: "Door Cutting Order Detail",
    piece_type: "Special",
    width_cm: 80,
    length_cm: 200,
    qty: 1,
    extra_liner: 1,
};
const view = formFor(piece);
const started = api.beginMeasurementEdit(view.frm, "piece-1", "width_cm");
assert.equal(started.ok, true);
assert.equal(started.value, "80");
assert.equal(view.frm.dirtyCount, 0);
assert.equal(piece.width_cm, 80);
assert.equal(view.tr._dcoCornerResizeBase.width_cm, 80);

const decimal = api.previewMeasurementEdit(view.frm, "piece-1", "width_cm", "120.50");
assert.equal(decimal.ok, true);
assert.equal(decimal.value, "120.50");
assert.equal(piece.width_cm, 120.5);
assert.equal(piece.extra_liner, 1);
assert.equal(piece.piece_type, "Special");
assert.equal(view.frm.dirtyCount, 1);
assert.equal(view.frm.triggers.length, 0);
api.previewMeasurementEdit(view.frm, "piece-1", "width_cm", "120.50");
assert.equal(view.frm.dirtyCount, 1);

const committed = api.commitMeasurementEdit(view.frm, "piece-1", "width_cm");
assert.equal(committed.ok, true);
assert.equal(view.frm.triggers.length, 1);
assert.equal(view.frm.triggers[0], "width_cm");
assert.equal(resizes, 0);
assert.equal(piece.corner_resized, undefined);

piece.piece_type = "Clipped Corner";
api.beginMeasurementEdit(view.frm, "piece-1", "length_cm");
api.previewMeasurementEdit(view.frm, "piece-1", "length_cm", "180.5");
api.commitMeasurementEdit(view.frm, "piece-1", "length_cm");
assert.equal(piece.length_cm, 180.5);
assert.equal(piece.corner_resized, true);
assert.equal(resizes, 1);
assert.equal(piece.extra_liner, 1);

const tooWide = api.previewMeasurementEdit(view.frm, "piece-1", "width_cm", "250");
assert.equal(tooWide.message, "Exceeds width");
assert.equal(piece.width_cm, 250);
const saveAttempt = api.validateDimensionsBeforeSave(view.frm);
let saveRejected = false;
saveAttempt.catch(() => { saveRejected = true; });

const invalid = api.previewMeasurementEdit(view.frm, "piece-1", "width_cm", "abc");
assert.equal(invalid.message, "");
assert.equal(piece.width_cm, 0);
const shown = api.showMeasurementIssues(view.frm, "piece-1");
assert.equal(shown.messages.width_cm, "Invalid dimension");

board = { length: null, width: null, valid: false };
view.width.value = "40";
view.width._dcoLastAcceptedValue = "40";
const blocked = api.previewMeasurementEdit(view.frm, "piece-1", "width_cm", "55");
assert.equal(blocked.ok, false);
assert.equal(blocked.reason, "board");
assert.equal(view.width.value, "40");
assert.equal(messages.length > 0, true);
board = { length: 280, width: 210, valid: true };

api.beginMeasurementEdit(view.frm, "piece-1", "qty");
const qtyPreview = api.previewMeasurementEdit(view.frm, "piece-1", "qty", "3");
assert.equal(qtyPreview.modelValue, 3);
assert.equal(piece.qty, 3);
const qtyCommit = api.commitMeasurementEdit(view.frm, "piece-1", "qty");
assert.equal(qtyCommit.message, "");
assert.equal(view.qty.value, "3");
api.previewMeasurementEdit(view.frm, "piece-1", "qty", "0");
const qtyFixed = api.commitMeasurementEdit(view.frm, "piece-1", "qty");
assert.equal(piece.qty, 1);
assert.equal(view.qty.value, "1");
assert.equal(qtyFixed.message, "Row 1: Quantity must be a positive integer.");

const beforeCancel = piece.length_cm;
api.beginMeasurementEdit(view.frm, "piece-1", "length_cm");
api.previewMeasurementEdit(view.frm, "piece-1", "length_cm", "20");
assert.equal(piece.length_cm, 20);
const cancelled = api.cancelMeasurementEdit(view.frm, "piece-1", "length_cm", String(beforeCancel));
assert.equal(cancelled.reason, "cancelled");
assert.equal(piece.length_cm, beforeCancel);
assert.equal(view.tr._dcoCornerResizeBase, undefined);

api.flush(view.frm);
assert.equal(piece.width_cm, 0);
assert.equal(piece.extra_liner, 1);

sandbox.requestAnimationFrame = callback => callback();
sandbox.document.createElement = () => node("span");
sandbox.document.head = { appendChild() {} };
const edgePath = path.join(__dirname, "../../public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_multi_edge_ux.js");
const bulkPath = path.join(__dirname, "../../public/js/door_cutting_order/order_entry/measurements/door_cutting_order_bulk_rows_ux.js");
const notesPath = path.join(__dirname, "../../public/js/door_cutting_order/order_entry/measurements/door_cutting_order_measurement_resilience_ux.js");
vm.runInNewContext(fs.readFileSync(edgePath, "utf8"), sandbox, { filename: edgePath });
vm.runInNewContext(fs.readFileSync(bulkPath, "utf8"), sandbox, { filename: bulkPath });
vm.runInNewContext(fs.readFileSync(notesPath, "utf8"), sandbox, { filename: notesPath });

const root = view.frm.fields_dict.pieces_fast_entry.$wrapper.get(0);
root.addEventListener = () => {};
root.dispatchEvent = () => {};
view.frm.fields_dict.pieces_fast_entry.$wrapper.html = () => {};
view.frm.fields_dict.pieces_fast_entry.$wrapper.find = () => ({ length: 1, each() {}, get() { return null; } });
view.frm._dco_edge_types_loaded = true;
view.frm.doc.default_edge_type = "PVC";
view.frm.is_new = () => false;
const type = field("piece_type", piece.piece_type);
view.tr.appendChild(type);
["edge_width_top", "edge_width_bottom", "edge_long_right", "edge_long_left"].forEach(name => {
    const button = node("button");
    button.classList.add("dco-check-toggle");
    button.dataset.checkField = name;
    view.tr.appendChild(button);
});

piece.edge_width_top = 1;
piece.edge_width_top_type_override = "Old";
piece.extra_liner = 1;
const typed = api.changePieceType(view.frm, "piece-1", "Special");
assert.equal(typed.ok, true);
assert.equal(piece.piece_type, "Special");
assert.equal(piece.edge_width_top, 0);
assert.equal(piece.edge_width_top_type_override, "");
assert.equal(piece.extra_liner, 1);
assert.equal(view.frm.docstatus === 0 || view.frm.doc.docstatus === 0, true);

const regular = api.changePieceType(view.frm, "piece-1", "Regular");
assert.equal(regular.ok, true);
assert.equal(piece.piece_type, "Regular");
["edge_width_top", "edge_width_bottom", "edge_long_right", "edge_long_left"].forEach(name => {
    api.togglePieceCheck(view.frm, "piece-1", name);
    assert.equal(piece[name], 1);
});
window.AlmdinaMultiEdgeBanding.commitSideOverride(view.frm, piece, "width_top", "PVC");
assert.equal(piece.edge_width_top_type_override, "PVC");
assert.equal(view.frm.doc.default_edge_type, "PVC");
window.AlmdinaMultiEdgeBanding.commitSideOverride(view.frm, piece, "width_top", "");
assert.equal(piece.edge_width_top_type_override, "");

piece.piece_type = "Clipped Corner";
piece.edge_break = 1;
piece.edge_width_top = 1;
window.AlmdinaClippedCornerGeometry.isCornerCut = row => row && (row.piece_type === "Clipped Corner" || row.piece_type === "L-Shaped Corner");
window.AlmdinaClippedCornerGeometry.locksAdjacentSidesForBreak = row => Boolean(row && row.edge_break && row.piece_type === "Clipped Corner");
window.AlmdinaClippedCornerGeometry.breakAdjacentSides = () => ["edge_width_top"];
api.togglePieceCheck(view.frm, "piece-1", "edge_width_top");
assert.equal(piece.edge_width_top, 1);

const second = {
    name: "piece-2",
    idx: 2,
    doctype: "Door Cutting Order Detail",
    piece_type: "Regular",
    width_cm: 10,
    length_cm: 20,
    qty: 1,
};
view.frm.doc.pieces.push(second);
const secondRow = node("tr");
secondRow.dataset.rowName = "piece-2";
root.appendChild(secondRow);
let cleared = "";
sandbox.frappe.model = { clear_doc(doctype, name) { cleared = name; } };
sandbox.frappe.confirm = (message, yes) => {
    assert.equal(String(message).includes("deleted"), true);
    yes();
};
const removed = api.deletePiece(view.frm, "piece-2");
assert.equal(removed.ok, true);
assert.equal(cleared, "piece-2");
assert.equal(view.frm.doc.pieces.some(row => row.name === "piece-2"), false);
assert.equal(piece.piece_no, 1);

const tbody = node("tbody");
tbody.insertAdjacentHTML = () => {
    const virtual = node("tr");
    virtual.classList.add("dco-virtual-row");
    virtual.dataset.rowName = "__virtual__1";
    tbody.appendChild(virtual);
};
root.appendChild(tbody);
const beforeAdd = view.frm.doc.pieces.length;
view.frm.fields_dict.pieces_fast_entry.$wrapper.find = selector => (
    String(selector).includes("tbody")
        ? { length: 1, each() {}, get: () => tbody }
        : { length: 0, each() {}, get: () => null }
);
const prepared = api.prepareNewPiece(view.frm);
assert.equal(prepared.ok, true);
assert.equal(prepared.rowName, "__virtual__1");
assert.equal(view.frm.doc.pieces.length, beforeAdd);

const selection = window.AlmdinaBulkPieceRows.selected(view.frm);
window.AlmdinaBulkPieceRows.setSelected(view.frm, "piece-1", true);
assert.equal(window.AlmdinaBulkPieceRows.selected(view.frm), selection);
assert.equal(selection.has("piece-1"), true);
window.AlmdinaBulkPieceRows.selectAll(view.frm, true);
assert.equal(selection.has("piece-1"), true);
window.AlmdinaBulkPieceRows.clear(view.frm);
assert.equal(selection.size, 0);

let notesOpened = false;
sandbox.frappe.ui.Dialog = function Dialog() {
    notesOpened = true;
    this.$wrapper = { addClass() {}, find() { return { get() { return null; } }; } };
    this.set_value = () => {};
    this.show = () => {};
};
const notes = field("notes", "سطر أول\nسطر ثان");
view.tr.appendChild(notes);
const dirtyBeforeNotes = view.frm.dirtyCount;
const noteResult = window.AlmdinaPieceNotes.open(view.frm, "piece-1");
assert.equal(noteResult.ok, true);
assert.equal(notesOpened, true);
assert.equal(view.frm.dirtyCount, dirtyBeforeNotes);
assert.equal(piece.notes, undefined);

view.frm.doc.status = "Completed";
view.frm.doc.docstatus = 1;
assert.equal(api.changePieceType(view.frm, "piece-1", "Glass").reason, "permission");
assert.equal(api.deletePiece(view.frm, "piece-1").reason, "permission");
assert.equal(api.prepareNewPiece(view.frm).reason, "permission");
assert.equal(window.AlmdinaBulkPieceRows.setSelected(view.frm, "piece-1", true).has("piece-1"), false);

const smartSource = fs.readFileSync(
    path.join(__dirname, "../../public/js/door_cutting_order/responsive/door_cutting_order_mobile_smart_table.js"),
    "utf8"
);
[
    "changePieceType",
    "togglePieceCheck",
    "openPieceAddonsFor",
    "openPieceShapeFor",
    "deletePiece",
    "prepareNewPiece",
    "openSideDialog",
    "AlmdinaBulkPieceRows",
    "AlmdinaPieceNotes",
].forEach(name => assert.equal(smartSource.includes(name), true, name));
assert.equal(smartSource.includes("frm.dirty"), false);
assert.equal(smartSource.includes("frm.save"), false);
assert.equal(smartSource.includes("set_value"), false);
assert.equal(smartSource.includes("scrollIntoView"), false);
assert.equal(smartSource.includes("cut_width_cm"), false);

setImmediate(() => {
    assert.equal(saveRejected, true);
    console.log("Mobile smart measurement edit tests passed");
});
