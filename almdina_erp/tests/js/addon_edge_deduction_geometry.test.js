"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

function load(relativePath, context) {
    vm.runInContext(fs.readFileSync(path.resolve(__dirname, relativePath), "utf8"), context);
}

const fakeWindow = {};
const context = vm.createContext({
    window: fakeWindow,
    document: { documentElement: { lang: "ar" }, getElementById() { return null; } },
    frappe: {
        utils: { escape_html(value) { return String(value ?? ""); } },
        ui: { form: { on() {} } },
    },
    __(value, values) {
        let text = Array.isArray(value) ? value[0] : String(value ?? "");
        if (Array.isArray(values)) values.forEach((item, index) => { text = text.replaceAll(`{${index}}`, String(item)); });
        return text;
    },
    Object,
    Array,
    Boolean,
    Number,
    String,
    Math,
    Map,
    Set,
    WeakMap,
    Promise,
    JSON,
    console,
});
load("../../public/js/door_cutting_order/drawing/door_cutting_order_liner_geometry.js", context);
load("../../public/js/door_cutting_order/drawing/door_cutting_order_machining_overlay.js", context);
load("../../public/js/door_cutting_order/drawing/door_cutting_order_liner_ux.js", context);
load("../../public/js/door_cutting_order/order_entry/edge_banding/door_cutting_order_multi_edge_ux.js", context);
load("../../public/js/door_cutting_order/order_entry/extra_addons/door_cutting_order_extra_addons_ux.js", context);
load("../../public/js/door_cutting_order/order_entry/extra_addons/door_cutting_order_addons_dialog.js", context);

const editor = fakeWindow.AlmdinaLinerEditor;
const banding = fakeWindow.AlmdinaMultiEdgeBanding;
const dialog = fakeWindow.AlmdinaDoorAddonsDialog;
const geometry = fakeWindow.AlmdinaLinerGeometry;

function policy(value, { editing = false, displayed = undefined } = {}) {
    fakeWindow.AlmdinaPlanWorkspaceState = {
        storeFor() {
            return {
                snapshot: () => ({
                    editing,
                    draft: editing ? { deduct_edge_thickness: value } : {},
                }),
            };
        },
        displayedPlan() {
            return displayed === undefined ? null : { settings: { deduct_edge_thickness: displayed } };
        },
        activePlan() {
            return editing ? null : { settings: { deduct_edge_thickness: value } };
        },
    };
}

function order(row, extraRows = []) {
    const frm = {
        doc: { default_edge_type: "PVC", pieces: [row, ...extraRows] },
        _dco_side_edge_profiles: new Map([
            ["PVC", { thickness_mm: 6, rate_usd_per_meter: 2.5 }],
            ["THIN", { thickness_mm: 4, rate_usd_per_meter: 2.5 }],
            ["THICK", { thickness_mm: 8, rate_usd_per_meter: 2.5 }],
        ]),
        _dco_side_edge_profiles_financial: true,
    };
    return frm;
}

function bandedRow(overrides = {}) {
    return {
        name: "door-1",
        piece_no: 1,
        piece_type: "Regular",
        width_cm: 50,
        length_cm: 80,
        cut_width_cm: 48.8,
        cut_length_cm: 80,
        qty: 1,
        edge_long_right: 1,
        edge_long_left: 1,
        edge_width_top: 0,
        edge_width_bottom: 0,
        extra_liner: 1,
        liner_reference_side: "edge_width_top",
        liner_offset_cm: 2,
        liner_width_cm: 4,
        liner_start_cm: 0,
        liner_length_cm: 0,
        ...overrides,
    };
}

function linerLength(frm, row) {
    const session = dialog.createSession(frm, row, "extra_liner");
    return session.drafts.extra_liner.lengthCm;
}

test("a full-width liner uses the finished width when deduction is off", () => {
    policy(0);
    const row = bandedRow();
    const frm = order(row);
    const piece = editor.hostPiece(frm, row);
    assert.equal(piece.widthCm, 50);
    assert.equal(linerLength(frm, row), 50);
    const priced = banding.calculate(frm, row, { deductEdgeThickness: 0 });
    assert.equal(priced.cutWidth, 50);
    assert.equal(priced.edgeMeters, banding.calculate(frm, row, { deductEdgeThickness: 1 }).edgeMeters);
    assert.equal(priced.edgeCost, banding.calculate(frm, row, { deductEdgeThickness: 1 }).edgeCost);
});

test("a full-width liner uses the deducted width when deduction is on", () => {
    policy(1);
    const row = bandedRow();
    const frm = order(row);
    assert.equal(editor.hostPiece(frm, row).widthCm, 48.8);
    assert.equal(linerLength(frm, row), 48.8);
});

test("missing policy keeps the historical deduction and explicit zero does not", () => {
    delete fakeWindow.AlmdinaPlanWorkspaceState;
    const row = bandedRow();
    const frm = order(row);
    assert.equal(geometry.resolvedDeductEdgeThickness(frm), true);
    assert.equal(editor.hostPiece(frm, row).widthCm, 48.8);
    policy(0, { editing: true });
    assert.equal(geometry.resolvedDeductEdgeThickness(frm), false);
    assert.equal(editor.hostPiece(frm, row).widthCm, 50);
    policy(false, { editing: true });
    assert.equal(editor.hostPiece(frm, row).widthCm, 50);
});

test("toggling deduction is reversible and does not compound", () => {
    const row = bandedRow();
    const frm = order(row);
    const seen = [];
    for (const value of [1, 0, 1, 0, 1]) {
        policy(value, { editing: true });
        seen.push(editor.hostPiece(frm, row).widthCm);
        assert.equal(linerLength(frm, row), value ? 48.8 : 50);
    }
    assert.deepEqual(seen, [48.8, 50, 48.8, 50, 48.8]);
    assert.equal(row.width_cm, 50);
    assert.equal(row.liner_length_cm, 0);
});

test("automatic and manual lengths keep their stored meaning", () => {
    const row = bandedRow({ liner_start_cm: 5, liner_length_cm: 0 });
    const frm = order(row);
    policy(1, { editing: true });
    let session = dialog.createSession(frm, row, "extra_liner");
    assert.equal(session.drafts.extra_liner.lengthCm, 43.8);
    assert.equal(session.drafts.extra_liner.fullLength, true);
    policy(0, { editing: true });
    session = dialog.createSession(frm, row, "extra_liner");
    assert.equal(session.drafts.extra_liner.lengthCm, 45);
    const stored = editor.valuesFor("liner", session.drafts.extra_liner, true);
    assert.equal(stored.liner_length_cm, 0);
    assert.match(stored.liner_specs_json, /"length_cm":0/);

    const manual = bandedRow({ liner_length_cm: 30, liner_start_cm: 0 });
    policy(1, { editing: true });
    assert.equal(linerLength(order(manual), manual), 30);
    policy(0, { editing: true });
    assert.equal(linerLength(order(manual), manual), 30);
    assert.equal(editor.valuesFor("liner", dialog.createSession(order(manual), manual, "extra_liner").drafts.extra_liner, true).liner_length_cm, 30);
});

test("a manual liner that no longer fits explains the door, length, and deduction", () => {
    policy(1, { editing: true });
    const row = bandedRow({ piece_no: 3, liner_length_cm: 50 });
    const issue = dialog.validateOrder(order(row));
    assert.equal(issue.rowNumber, 3);
    assert.match(issue.message, /50/);
    assert.match(issue.message, /48\.8/);
    assert.match(issue.message, /after deducting edge thickness/);
    policy(0, { editing: true });
    assert.equal(dialog.validateOrder(order(row)), null);
});

test("every liner on every door is remeasured from the same policy", () => {
    policy(0, { editing: true });
    const specs = JSON.stringify({
        width_cm: 4,
        liners: [
            { id: "liner_1", side: "edge_width_top", offset_cm: 2, start_cm: 0, length_cm: 0 },
            { id: "liner_2", side: "edge_width_bottom", offset_cm: 1, start_cm: 5, length_cm: 0 },
            { id: "liner_3", side: "edge_long_left", offset_cm: 1, start_cm: 0, length_cm: 30 },
        ],
    });
    const first = bandedRow({ liner_specs_json: specs });
    const second = bandedRow({
        name: "door-2",
        piece_no: 2,
        edge_long_right: 0,
        edge_long_left: 1,
        liner_length_cm: 0,
    });
    const frm = order(first, [second]);
    const session = dialog.createSession(frm, first, "extra_liner");
    const liners = session.drafts.extra_liner.liners;
    assert.equal(liners[0].lengthCm, 50);
    assert.equal(liners[1].lengthCm, 45);
    assert.equal(liners[2].lengthCm, 30);
    assert.equal(liners[0].fullLength, true);
    assert.equal(liners[2].fullLength, false);
    policy(1, { editing: true });
    const deducted = dialog.createSession(frm, first, "extra_liner").drafts.extra_liner.liners;
    assert.equal(deducted[0].lengthCm, 48.8);
    assert.equal(deducted[1].lengthCm, 43.8);
    assert.equal(deducted[2].lengthCm, 30);
    assert.equal(editor.hostPiece(frm, second).widthCm, 49.4);
});

test("uneven, single-side, and missing edges change only the affected cut axis", () => {
    policy(1, { editing: true });
    const uneven = bandedRow({
        edge_long_right_type_override: "THICK",
        edge_long_left_type_override: "THIN",
    });
    assert.equal(editor.hostPiece(order(uneven), uneven).widthCm, 48.8);
    const oneSide = bandedRow({ edge_long_left: 0 });
    assert.equal(editor.hostPiece(order(oneSide), oneSide).widthCm, 49.4);
    const bare = bandedRow({ edge_long_right: 0, edge_long_left: 0 });
    policy(0, { editing: true });
    assert.equal(editor.hostPiece(order(bare), bare).widthCm, 50);
    policy(1, { editing: true });
    assert.equal(editor.hostPiece(order(bare), bare).widthCm, 50);
});

test("back groove, handle, glass, clipped, and L doors follow the policy without resizing special geometry", () => {
    policy(1, { editing: true });
    const groove = bandedRow({
        extra_liner: 0,
        extra_back_groove: 1,
        back_groove_reference_side: "edge_width_top",
        back_groove_offset_cm: 0,
        back_groove_width_cm: 1.2,
        back_groove_start_cm: 0,
        back_groove_length_cm: 0,
    });
    assert.equal(dialog.createSession(order(groove), groove, "extra_back_groove").drafts.extra_back_groove.lengthCm, 48.8);
    groove.back_groove_length_cm = 20;
    assert.equal(dialog.createSession(order(groove), groove, "extra_back_groove").drafts.extra_back_groove.lengthCm, 20);

    const handle = bandedRow({
        extra_liner: 0,
        extra_recessed_handle_cutout: 1,
        recessed_handle_reference_side: "edge_long_right",
        recessed_handle_offset_cm: 2,
        recessed_handle_width_cm: 3.8,
        recessed_handle_start_cm: 32,
        recessed_handle_length_cm: 16,
    });
    const handleDraft = dialog.createSession(order(handle), handle, "extra_recessed_handle_cutout").drafts.extra_recessed_handle_cutout;
    assert.equal(handleDraft.lengthCm, 16);
    assert.equal(handleDraft.startCm, 32);
    assert.equal(handleDraft.widthCm, 3.8);
    policy(0, { editing: true });
    const opened = dialog.createSession(order(handle), handle, "extra_recessed_handle_cutout").drafts.extra_recessed_handle_cutout;
    assert.equal(opened.lengthCm, 16);
    assert.equal(opened.startCm, 32);

    policy(0, { editing: true });
    const glass = bandedRow({ piece_type: "Glass", glass_margin_mm: 20 });
    assert.equal(editor.hostPiece(order(glass), glass).widthCm, 50);
    policy(1, { editing: true });
    assert.equal(editor.hostPiece(order(glass), glass).widthCm, 48.8);

    const clipped = bandedRow({
        piece_type: "Clipped Corner",
        clipped_corner_position: "Top Right",
        clipped_corner_width_cm: 10,
        clipped_corner_length_cm: 12,
    });
    const clippedPiece = editor.hostPiece(order(clipped), clipped);
    assert.equal(clippedPiece.widthCm, 48.8);
    assert.equal(clippedPiece.cutWidthCm, 10);
    assert.equal(clippedPiece.cutLengthCm, 12);

    const shaped = bandedRow({
        piece_type: "L-Shaped Corner",
        clipped_corner_position: "Top Right",
        clipped_corner_width_cm: 10,
        clipped_corner_length_cm: 12,
        edge_break: 0,
        edge_width_top: 1,
    });
    policy(0, { editing: true });
    const openNotch = editor.hostPiece(order(shaped), shaped);
    assert.equal(openNotch.cutWidthCm, 10);
    assert.equal(openNotch.cutLengthCm, 12);
    policy(1, { editing: true });
    const deductedNotch = editor.hostPiece(order(shaped), shaped);
    assert.ok(deductedNotch.cutWidthCm < 10);
    assert.ok(deductedNotch.cutLengthCm < 12);
    assert.equal(shaped.clipped_corner_width_cm, 10);

    const special = bandedRow({
        piece_type: "Special",
        special_shape_geometry_json: "{\"outer\":[[0,0],[500,0],[500,800]]}",
    });
    editor.hostPiece(order(special), special);
    dialog.createSession(order(special), special, "extra_liner");
    assert.equal(special.special_shape_geometry_json, "{\"outer\":[[0,0],[500,0],[500,800]]}");
});

test("an edit draft controls the preview and cancel returns to the saved policy", () => {
    const row = bandedRow();
    const frm = order(row);
    fakeWindow.AlmdinaPlanWorkspaceState = {
        storeFor() {
            return { snapshot: () => ({ editing: true, draft: { deduct_edge_thickness: 0 } }) };
        },
        displayedPlan() { return { settings: { deduct_edge_thickness: 1 } }; },
        activePlan() { return { settings: { deduct_edge_thickness: 1 } }; },
    };
    assert.equal(editor.hostPiece(frm, row).widthCm, 50);
    fakeWindow.AlmdinaPlanWorkspaceState = {
        storeFor() {
            return { snapshot: () => ({ editing: false, draft: { deduct_edge_thickness: 0 } }) };
        },
        displayedPlan() { return { settings: { deduct_edge_thickness: 1 } }; },
        activePlan() { return { settings: { deduct_edge_thickness: 1 } }; },
    };
    assert.equal(editor.hostPiece(frm, row).widthCm, 48.8);
});

function fourSideRow(overrides = {}) {
    return bandedRow({
        edge_width_top: 1,
        edge_width_bottom: 1,
        cut_width_cm: 48.8,
        cut_length_cm: 78.8,
        ...overrides,
    });
}

function factoryOrder(row, deduct) {
    delete fakeWindow.AlmdinaPlanWorkspaceState;
    const frm = order(row);
    frm.is_new = () => true;
    frm.doc.doctype = "Door Cutting Order";
    frm.doc.name = "";
    frm._almdina_factory_deduct_edge_thickness = deduct;
    frm._almdina_factory_deduct_status = "ready";
    return frm;
}

function linerOn(frm, row, side) {
    const session = dialog.createSession(frm, { ...row, liner_reference_side: side }, "extra_liner");
    return session.drafts.extra_liner.lengthCm;
}

test("a new unsaved order uses the factory deduction setting before any plan exists", () => {
    const off = fourSideRow();
    const offForm = factoryOrder(off, 0);
    const offPiece = editor.hostPiece(offForm, off);
    assert.equal(geometry.resolvedDeductEdgeThickness(offForm), false);
    assert.equal(offPiece.widthCm, 50);
    assert.equal(offPiece.lengthCm, 80);
    assert.equal(linerOn(offForm, off, "edge_width_top"), 50);
    assert.equal(linerOn(offForm, off, "edge_long_right"), 80);
    assert.equal(dialog.validateOrder(offForm), null);

    const on = fourSideRow();
    const onForm = factoryOrder(on, 1);
    const onPiece = editor.hostPiece(onForm, on);
    assert.equal(onPiece.widthCm, 48.8);
    assert.equal(onPiece.lengthCm, 78.8);
    assert.equal(linerOn(onForm, on, "edge_width_top"), 48.8);
    assert.equal(linerOn(onForm, on, "edge_long_right"), 78.8);

    factoryOrder(fourSideRow(), "0");
    assert.equal(editor.hostPiece(factoryOrder(fourSideRow(), "0"), fourSideRow()).widthCm, 50);
    assert.equal(editor.hostPiece(factoryOrder(fourSideRow(), false), fourSideRow()).widthCm, 50);
});

test("opening add-ons before the first save matches the size kept after save", () => {
    const row = fourSideRow({ liner_length_cm: 0, liner_start_cm: 0 });
    const frm = factoryOrder(row, 0);
    const before = editor.hostPiece(frm, row);
    assert.equal(before.widthCm, 50);
    assert.equal(before.lengthCm, 80);
    frm.is_new = () => false;
    frm.doc.name = "ORD-SAVED";
    const after = editor.hostPiece(frm, row);
    assert.equal(after.widthCm, before.widthCm);
    assert.equal(after.lengthCm, before.lengthCm);
    assert.equal(linerOn(frm, row, "edge_width_top"), 50);
    assert.equal(linerOn(frm, row, "edge_long_right"), 80);
    const session = dialog.createSession(frm, row, "extra_liner");
    assert.equal(editor.valuesFor("liner", session.drafts.extra_liner, true).liner_length_cm, 0);
});

test("groove, handle, and several liners use the factory policy before the first save", () => {
    const specs = JSON.stringify({
        width_cm: 4,
        liners: [
            { id: "liner_1", side: "edge_width_top", offset_cm: 2, start_cm: 0, length_cm: 0 },
            { id: "liner_2", side: "edge_long_right", offset_cm: 1, start_cm: 0, length_cm: 0 },
            { id: "liner_3", side: "edge_long_left", offset_cm: 1, start_cm: 0, length_cm: 30 },
        ],
    });
    const row = fourSideRow({ liner_specs_json: specs });
    const frm = factoryOrder(row, 0);
    const liners = dialog.createSession(frm, row, "extra_liner").drafts.extra_liner.liners;
    assert.equal(liners[0].lengthCm, 50);
    assert.equal(liners[1].lengthCm, 80);
    assert.equal(liners[2].lengthCm, 30);
    assert.equal(liners[2].fullLength, false);

    const groove = fourSideRow({
        extra_liner: 0,
        extra_back_groove: 1,
        back_groove_reference_side: "edge_long_right",
        back_groove_offset_cm: 0,
        back_groove_width_cm: 1.2,
        back_groove_start_cm: 0,
        back_groove_length_cm: 0,
    });
    assert.equal(dialog.createSession(factoryOrder(groove, 0), groove, "extra_back_groove").drafts.extra_back_groove.lengthCm, 80);
    groove.back_groove_length_cm = 20;
    assert.equal(dialog.createSession(factoryOrder(groove, 1), groove, "extra_back_groove").drafts.extra_back_groove.lengthCm, 20);

    const handle = fourSideRow({
        extra_liner: 0,
        extra_recessed_handle_cutout: 1,
        recessed_handle_reference_side: "edge_width_top",
        recessed_handle_offset_cm: 2,
        recessed_handle_width_cm: 3.8,
        recessed_handle_start_cm: 10,
        recessed_handle_length_cm: 16,
    });
    const handleDraft = dialog.createSession(factoryOrder(handle, 0), handle, "extra_recessed_handle_cutout").drafts.extra_recessed_handle_cutout;
    assert.equal(handleDraft.lengthCm, 16);
    assert.equal(handleDraft.startCm, 10);
    assert.equal(dialog.validateOrder(factoryOrder(handle, 0)), null);
});

test("uneven edge thicknesses and an L door follow the factory policy before save", () => {
    const uneven = fourSideRow({
        edge_long_right_type_override: "THICK",
        edge_long_left_type_override: "THIN",
        edge_width_top_type_override: "PVC",
        edge_width_bottom_type_override: "THIN",
    });
    const deducted = editor.hostPiece(factoryOrder(uneven, 1), uneven);
    assert.equal(deducted.widthCm, 48.8);
    assert.equal(deducted.lengthCm, 79);
    assert.equal(editor.hostPiece(factoryOrder(uneven, 0), uneven).widthCm, 50);
    assert.equal(editor.hostPiece(factoryOrder(uneven, 0), uneven).lengthCm, 80);

    const shaped = fourSideRow({
        piece_type: "L-Shaped Corner",
        clipped_corner_position: "Top Right",
        clipped_corner_width_cm: 10,
        clipped_corner_length_cm: 12,
        edge_break: 0,
    });
    const openNotch = editor.hostPiece(factoryOrder(shaped, 0), shaped);
    assert.equal(openNotch.widthCm, 50);
    assert.equal(openNotch.lengthCm, 80);
    assert.equal(openNotch.cutWidthCm, 10);
    assert.equal(openNotch.cutLengthCm, 12);
    const closedNotch = editor.hostPiece(factoryOrder(shaped, 1), shaped);
    assert.equal(closedNotch.widthCm, 48.8);
    assert.equal(closedNotch.lengthCm, 78.8);
    assert.ok(closedNotch.cutWidthCm < 10);
    assert.ok(closedNotch.cutLengthCm < 12);
    assert.equal(shaped.clipped_corner_width_cm, 10);
});

test("a displayed or previous plan does not replace the factory policy or a saved plan", () => {
    const row = fourSideRow();
    const frm = factoryOrder(row, 0);
    fakeWindow.AlmdinaPlanWorkspaceState = {
        snapshot() { return null; },
        storeFor() { return { snapshot: () => ({ editing: false, draft: { deduct_edge_thickness: 1 } }) }; },
        displayedPlan() { return { settings: { deduct_edge_thickness: 1 } }; },
        activePlan() { return null; },
    };
    assert.equal(editor.hostPiece(frm, row).widthCm, 50);
    assert.equal(editor.hostPiece(frm, row).lengthCm, 80);

    fakeWindow.AlmdinaPlanWorkspaceState = {
        snapshot() { return null; },
        displayedPlan() { return { settings: { deduct_edge_thickness: 0 } }; },
        activePlan() { return { settings: { deduct_edge_thickness: 1 } }; },
    };
    frm._almdina_factory_deduct_edge_thickness = 0;
    assert.equal(editor.hostPiece(frm, row).widthCm, 48.8);
    assert.equal(editor.hostPiece(frm, row).lengthCm, 78.8);
});

test("workspace calculation settings supply the factory policy when no plan exists", () => {
    const row = fourSideRow();
    const frm = order(row);
    frm.is_new = () => true;
    fakeWindow.AlmdinaPlanWorkspaceState = {
        storeFor() {
            return {
                snapshot: () => ({
                    editing: false,
                    data: { calculation_settings: { deduct_edge_thickness: 0 } },
                }),
            };
        },
        displayedPlan() { return { settings: { deduct_edge_thickness: 1 } }; },
        activePlan() { return null; },
    };
    assert.equal(editor.hostPiece(frm, row).widthCm, 50);
    assert.equal(editor.hostPiece(frm, row).lengthCm, 80);
});

test("add-on geometry waits for the factory setting and does not assume deduction", async () => {
    const row = fourSideRow();
    const frm = order(row);
    frm.is_new = () => true;
    frm._almdina_factory_deduct_status = "loading";
    delete fakeWindow.AlmdinaPlanWorkspaceState;
    let release;
    fakeWindow.AlmdinaOrderDefaults = {
        whenFactoryDeductReady() {
            return new Promise((resolve) => { release = resolve; });
        },
    };
    let built = 0;
    const opening = geometry.openWhenDeductEdgeThickness(frm, () => {
        built += 1;
        return editor.hostPiece(frm, row);
    });
    assert.equal(built, 0);
    assert.equal(geometry.resolvedDeductEdgeThickness(frm), null);
    const pending = editor.hostPiece(frm, row);
    assert.equal(pending.policyPending, true);
    assert.notEqual(pending.widthCm, 48.8);
    frm._almdina_factory_deduct_edge_thickness = 0;
    frm._almdina_factory_deduct_status = "ready";
    release();
    const piece = await opening;
    assert.equal(built, 1);
    assert.equal(piece.widthCm, 50);
    assert.equal(piece.lengthCm, 80);

    frm._almdina_factory_deduct_status = "failed";
    delete frm._almdina_factory_deduct_edge_thickness;
    delete fakeWindow.AlmdinaOrderDefaults;
    const refused = await geometry.openWhenDeductEdgeThickness(frm, () => {
        throw new Error("built before the setting was known");
    });
    assert.equal(refused, false);
});

test("a new order does not inherit another order's deduction policy", async () => {
    fakeWindow.clearTimeout = () => {};
    load("../../public/js/door_cutting_order/core/door_cutting_order_document_context.js", context);
    load("../../public/js/door_cutting_order/order_entry/door_cutting_order_defaults.js", context);
    const contextApi = fakeWindow.AlmdinaDocumentContext;
    const defaults = fakeWindow.AlmdinaOrderDefaults;
    let respond = null;
    context.frappe.call = () => new Promise((resolve) => { respond = resolve; });
    const frm = {
        doctype: "Door Cutting Order",
        doc: { doctype: "Door Cutting Order", name: "ORD-OLD", pieces: [] },
        is_new: () => false,
        set_value() {},
        _almdina_factory_deduct_edge_thickness: 1,
        _almdina_factory_deduct_status: "ready",
    };
    contextApi.synchronize(frm);
    frm._almdina_factory_deduct_edge_thickness = 1;
    frm._almdina_factory_deduct_status = "ready";
    frm.doc.name = "";
    frm.is_new = () => true;
    contextApi.synchronize(frm);
    assert.equal(Object.prototype.hasOwnProperty.call(frm, "_almdina_factory_deduct_edge_thickness"), false);
    assert.equal(frm._almdina_factory_deduct_status, undefined);

    const loading = defaults.apply(frm);
    assert.equal(geometry.resolvedDeductEdgeThickness(frm), null);
    fakeWindow.AlmdinaMultiEdgeBanding.schedule = () => {};
    const row = fourSideRow();
    frm.doc.pieces = [row];
    frm._dco_side_edge_profiles = new Map([["PVC", { thickness_mm: 6, rate_usd_per_meter: 2.5 }]]);
    frm._dco_side_edge_profiles_financial = true;
    delete fakeWindow.AlmdinaPlanWorkspaceState;
    assert.equal(editor.hostPiece(frm, row).policyPending, true);
    respond({ message: { deduct_edge_thickness: 0, kerf_mm: 4 } });
    await loading;
    assert.equal(frm._almdina_factory_deduct_edge_thickness, 0);
    assert.equal(editor.hostPiece(frm, row).widthCm, 50);
    assert.equal(editor.hostPiece(frm, row).lengthCm, 80);

    let stale = null;
    context.frappe.call = () => new Promise((resolve) => { stale = resolve; });
    delete frm._almdina_factory_defaults_promise;
    delete frm._almdina_factory_defaults_loaded;
    const first = defaults.apply(frm);
    frm.doc.name = "ORD-NEXT";
    contextApi.synchronize(frm);
    stale({ message: { deduct_edge_thickness: 1, kerf_mm: 4 } });
    await first;
    assert.equal(Object.prototype.hasOwnProperty.call(frm, "_almdina_factory_deduct_edge_thickness"), false);
    context.frappe.call = () => Promise.resolve({ message: { deduct_edge_thickness: "0" } });
    await defaults.apply(frm);
    assert.equal(geometry.resolvedDeductEdgeThickness(frm), false);
    assert.equal(editor.hostPiece(frm, fourSideRow()).widthCm, 50);
});
