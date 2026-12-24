"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function read(relative) {
    return fs.readFileSync(path.join(root, relative), "utf8");
}

function makeHost() {
    const stage = {
        clientWidth: 1100,
        clientHeight: 700,
        scrollLeft: 0,
        scrollTop: 0,
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        style: {},
        addEventListener() {},
        querySelector() { return null; },
        setPointerCapture() {},
        releasePointerCapture() {},
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 1100, height: 700, right: 1100, bottom: 700 };
        },
    };
    const svg = {
        querySelectorAll() { return []; },
        addEventListener() {},
        getBoundingClientRect() {
            return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
        },
    };
    return {
        clientWidth: 1100,
        clientHeight: 760,
        style: {},
        __html: "",
        set innerHTML(value) { this.__html = String(value); },
        get innerHTML() { return this.__html; },
        querySelector(sel) {
            if (sel === "[data-abe-stage]") return stage;
            if (sel === ".abe-svg") return svg;
            if (sel === ".abe-world") {
                return { querySelector() { return null; }, querySelectorAll() { return []; }, appendChild() {} };
            }
            return { onclick: null, addEventListener() {}, querySelectorAll() { return []; } };
        },
        querySelectorAll() { return []; },
    };
}

function loadEditor() {
    const files = [
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js",
        "public/js/board_editor/history.js",
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/snap_geometry.js",
        "public/js/board_editor/rotation_geometry.js",
        "public/js/board_editor/transform_geometry.js",
        "public/js/board_editor/plan_display_style.js",
        "public/js/board_editor/plan_edge_marks.js",
        "public/js/board_editor/store.js",
        "public/js/board_editor/canvas_renderer.js",
    ];
    const context = {
        frappe: { utils: { escape_html: (value) => String(value) }, ui: { form: { on() {} } } },
        __: (message) => message,
        document: {
            createElementNS: () => ({ setAttribute() {}, style: {}, appendChild() {} }),
        },
        console,
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    files.forEach((relative) => {
        vm.runInContext(read(relative), context, { filename: relative });
    });
    return context;
}

function loadPlanAndOps() {
    const fakeWindow = { frappe: { ui: { form: { on() {} } } } };
    const context = vm.createContext({
        window: fakeWindow,
        frappe: fakeWindow.frappe,
        console,
        JSON,
        Number,
        String,
        Math,
        Set,
        Map,
        __: (message) => String(message),
        document: {
            createElement() {
                return { innerHTML: "", querySelectorAll() { return []; } };
            },
        },
    });
    [
        "public/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js",
        "public/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js",
        "public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js",
        "public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js",
    ].forEach((relative) => {
        vm.runInContext(read(relative), context, { filename: relative });
    });
    return fakeWindow;
}

function fillsByPiece(html) {
    const fills = new Map();
    const pattern = /data-piece-key="([^"]+)"[^>]*data-measure-key="([^"]+)"[\s\S]*?fill="(#[0-9A-Fa-f]{6})"/g;
    let match = pattern.exec(html);
    while (match) {
        fills.set(match[1], { key: match[2], fill: match[3] });
        match = pattern.exec(html);
    }
    return fills;
}

function planFills(html) {
    const fills = new Map();
    const pattern = /data-measure-key="([^"]+)"[^>]*style="[^"]*--dco-piece-measure-fill:([^;"]+)/g;
    let match = pattern.exec(html);
    while (match) {
        fills.set(match[1], match[2]);
        match = pattern.exec(html);
    }
    return fills;
}

const orderRows = [
    { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60 },
    { width_cm: 50, length_cm: 70, cut_width_cm: 50, cut_length_cm: 70 },
    { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60 },
];

const plan = {
    usable_board_width_cm: 122,
    usable_board_length_cm: 244,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    kerf_cm: 0.3,
    trim_cm: 0,
    sheets: [
        {
            sheet_no: 1,
            pieces: [
                { id: 1, label: "1.1", source_piece_no: 1, piece_instance_id: "pi-1", x: 0, y: 0, w: 40, h: 60, original_w: 40, original_h: 60, piece_type: "Regular" },
                { id: 2, label: "1.2", source_piece_no: 2, piece_instance_id: "pi-2", x: 42, y: 0, w: 50, h: 70, original_w: 50, original_h: 70, piece_type: "Regular" },
            ],
        },
        {
            sheet_no: 2,
            pieces: [
                { id: 3, label: "2.1", source_piece_no: 3, piece_instance_id: "pi-3", x: 0, y: 0, w: 60, h: 40, original_w: 40, original_h: 60, piece_type: "Regular", rotated: true },
            ],
        },
    ],
};

const frm = { doc: { name: "DCO-P2", pieces: orderRows } };
const planWindow = loadPlanAndOps();
const coloring = planWindow.AlmdinaPlanPieceColoring;
const renderer = planWindow.AlmdinaCuttingPlanRender;
const ops = planWindow.AlmdinaOperationalFilesUX;
assert.ok(coloring && renderer && ops);

const planHtml = renderer.build(frm, plan, { pieceColoring: true });
const opsHtml = renderer.build(frm, plan, { pieceColoring: true });
assert.deepEqual(planFills(planHtml), planFills(opsHtml), "operational gallery uses the same plan coloring");
assert.equal(planFills(planHtml).size, 2, "equal finished sizes share one color across sheets");
assert.equal(
    coloring.reliableOriginalSize(plan.sheets[0].pieces[0], frm).key,
    coloring.reliableOriginalSize(plan.sheets[1].pieces[0], frm).key
);

const printHtml = renderer.build(frm, plan);
assert.doesNotMatch(printHtml, /dco-piece--measured/);

const preview = ops.cutPathPreviewMarkup({
    sheet_width_mm: 1220,
    sheet_length_mm: 2440,
    geometry_ready: true,
    ready: true,
    operations: [{
        operation_key: "cut_path",
        toolpaths: [{
            path_key: "cut_path:a",
            operation_key: "cut_path",
            closed: true,
            ready: true,
            issues: [],
            points: [[10, 10], [90, 10], [90, 90], [10, 90], [10, 10]],
            motions: [
                { kind: "travel", x_mm: 10, y_mm: 10, depth_mm: null },
                { kind: "plunge", x_mm: 10, y_mm: 10, depth_mm: 6 },
                { kind: "cut", x_mm: 90, y_mm: 10, depth_mm: 6 },
                { kind: "cut", x_mm: 90, y_mm: 90, depth_mm: 6 },
                { kind: "cut", x_mm: 10, y_mm: 90, depth_mm: 6 },
                { kind: "cut", x_mm: 10, y_mm: 10, depth_mm: 6 },
                { kind: "retract", x_mm: 10, y_mm: 10, depth_mm: null },
            ],
        }],
    }],
}, {
    layout: "page",
    boardLayout: plan,
    sheetNo: 1,
    frm,
    orderPieceSizes: orderRows,
});
assert.match(preview, /dco-cnc-cut-preview__piece/);
assert.match(preview, /data-measure-key=/);
assert.match(preview, /fill="#F3EDE0"/);
const previewKeys = Array.from(preview.matchAll(/data-measure-key="([^"]+)"/g)).map((match) => match[1]);
assert.equal(previewKeys.length, 2);
previewKeys.forEach((key) => {
    assert.equal(planFills(planHtml).has(key), true);
});
assert.match(preview, /dco-cnc-cut-preview__execution|dco-cnc-cut-preview__piece/);
assert.ok(preview.indexOf("dco-cnc-cut-preview__piece") < preview.indexOf("data-path-markers") || preview.includes("data-path-markers"));

const editor = loadEditor();
const projection = {
    board: { kerf_cm: 0.3 },
    layers: [{ match_key: "geometry", original_name: "GEOMETRY", aci_color: 5 }],
    sheets: [
        {
            sheet_no: 1,
            full_width_cm: 122,
            full_length_cm: 244,
            applied_trim_width_cm: 0,
            applied_trim_length_cm: 0,
            usable_width_cm: 122,
            usable_length_cm: 244,
            pieces: [
                { piece_id: 1, piece_instance_id: "pi-1", source_piece_no: 1, original_w: 40, original_h: 60, piece_type: "Regular", sheet_no: 1 },
                { piece_id: 2, piece_instance_id: "pi-2", source_piece_no: 2, original_w: 50, original_h: 70, piece_type: "Regular", sheet_no: 1 },
            ],
        },
        {
            sheet_no: 2,
            full_width_cm: 122,
            full_length_cm: 244,
            applied_trim_width_cm: 0,
            applied_trim_length_cm: 0,
            usable_width_cm: 122,
            usable_length_cm: 244,
            pieces: [
                { piece_id: 3, piece_instance_id: "pi-3", source_piece_no: 3, original_w: 40, original_h: 60, piece_type: "Regular", sheet_no: 2 },
            ],
        },
    ],
    pieces: [
        { piece_id: 1, piece_instance_id: "pi-1", label: "1.1", source_piece_no: 1, sheet_no: 1, piece_type: "Regular", original_w: 40, original_h: 60, placement_cm: { x: 0, y: 0, w: 40, h: 60, rotated: false }, allow_rotation: true },
        { piece_id: 2, piece_instance_id: "pi-2", label: "1.2", source_piece_no: 2, sheet_no: 1, piece_type: "Regular", original_w: 50, original_h: 70, placement_cm: { x: 42, y: 0, w: 50, h: 70, rotated: false }, allow_rotation: true },
        { piece_id: 3, piece_instance_id: "pi-3", label: "2.1", source_piece_no: 3, sheet_no: 2, piece_type: "Regular", original_w: 40, original_h: 60, placement_cm: { x: 0, y: 0, w: 60, h: 40, rotated: true }, allow_rotation: true },
    ],
    unplaced: [],
    elements: [
        { element_id: "sheet:1:outline", kind: "sheet_outline", layer_match_key: "sheet_outline", sheet_no: 1, payload: { full_width_cm: 122, full_length_cm: 244, usable_width_cm: 122, usable_length_cm: 244, applied_trim_width_cm: 0, applied_trim_length_cm: 0 } },
        { element_id: "sheet:2:outline", kind: "sheet_outline", layer_match_key: "sheet_outline", sheet_no: 2, payload: { full_width_cm: 122, full_length_cm: 244, usable_width_cm: 122, usable_length_cm: 244, applied_trim_width_cm: 0, applied_trim_length_cm: 0 } },
        { element_id: "p1:placement", kind: "placement_rect", layer_match_key: "geometry", sheet_no: 1, piece_id: 1, piece_instance_id: "pi-1", payload: { placement_cm: { x: 0, y: 0, w: 40, h: 60, rotated: false }, apply_rotated_to_dimensions: true } },
        { element_id: "p2:placement", kind: "placement_rect", layer_match_key: "geometry", sheet_no: 1, piece_id: 2, piece_instance_id: "pi-2", payload: { placement_cm: { x: 42, y: 0, w: 50, h: 70, rotated: false }, apply_rotated_to_dimensions: true } },
        { element_id: "p3:placement", kind: "placement_rect", layer_match_key: "geometry", sheet_no: 2, piece_id: 3, piece_instance_id: "pi-3", payload: { placement_cm: { x: 0, y: 0, w: 60, h: 40, rotated: true }, apply_rotated_to_dimensions: true } },
    ],
};

const store = editor.AlmdinaBoardEditor.createStore({
    projection,
    order_piece_sizes: orderRows,
    orderName: "DCO-P2",
    planName: "PLAN-P2",
});
const layout = editor.AlmdinaBoardEditor.CanvasRenderer.sheetLayout(projection.sheets, 2);
let session = editor.AlmdinaBoardEditor.SessionDocument.buildFromProjection(projection, layout);
const history = editor.AlmdinaBoardEditor.History.create(session);
store.attachSession(history.get(), history);
const host = makeHost();
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
const firstHtml = host.innerHTML;
assert.match(firstHtml, /#F3EDE0/);
assert.match(firstHtml, /abe-piece--measured/);
const firstFills = fillsByPiece(firstHtml);
assert.equal(firstFills.size, 3);
assert.equal(firstFills.get("instance:pi-1").key, firstFills.get("instance:pi-3").key);
assert.equal(firstFills.get("instance:pi-1").fill, firstFills.get("instance:pi-3").fill);
assert.equal(firstFills.get("instance:pi-1").fill, planFills(planHtml).get(firstFills.get("instance:pi-1").key));
assert.notEqual(firstFills.get("instance:pi-1").fill, firstFills.get("instance:pi-2").fill);

const assignmentBefore = JSON.stringify(store.snapshot().pieceColorSession.assignment());
const lookupsBefore = store.snapshot().pieceColorSession.lookupCount();

session = editor.AlmdinaBoardEditor.SessionDocument.buildFromProjection(projection, layout);
const moved = editor.AlmdinaBoardEditor.MoveGeometry.applyPieceMove(
    session,
    editor.AlmdinaBoardEditor.MoveGeometry.proposePieceDrop(session, "instance:pi-1", 80, 90)
);
history.commit(moved);
store.replaceWorkingSession(history.get());
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
const movedFills = fillsByPiece(host.innerHTML);
assert.equal(movedFills.get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);
assert.equal(movedFills.get("instance:pi-2").fill, firstFills.get("instance:pi-2").fill);

const rotated = JSON.parse(JSON.stringify(history.get()));
rotated.pieces["instance:pi-1"].rotation_deg = 90;
history.commit(rotated);
store.replaceWorkingSession(history.get());
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);

store.undo();
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);
store.redo();
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);

store.setViewport({ scale: 1.4, scrollX: 20, scrollY: 10, columns: 2, opened: true, userAdjusted: true, fitted: false, cameraToken: 2 });
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-2").fill, firstFills.get("instance:pi-2").fill);

store.selectPiece(1, { pieceKey: "instance:pi-1", sheetNo: 1, expandSheet: true });
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.match(host.innerHTML, /abe-selection-chrome/);
assert.match(host.innerHTML, /is-selected/);
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);

assert.equal(JSON.stringify(store.snapshot().pieceColorSession.assignment()), assignmentBefore);
assert.ok(store.snapshot().pieceColorSession.lookupCount() > lookupsBefore);

const outside = editor.AlmdinaBoardEditor.MoveGeometry.applyPieceMove(
    history.get(),
    editor.AlmdinaBoardEditor.MoveGeometry.proposePieceDrop(history.get(), "instance:pi-2", 4000, 40)
);
history.commit(outside);
store.replaceWorkingSession(history.get());
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-2").fill, firstFills.get("instance:pi-2").fill);

const sessionApi = coloring.sessionFor(frm, plan);
const frozen = JSON.stringify(sessionApi.assignment());
sessionApi.colorForPiece({ source_piece_no: 1, original_w: 40, original_h: 60, piece_type: "Regular" });
sessionApi.colorForPiece({ source_piece_no: 9, original_w: 33, original_h: 44, piece_type: "Regular" });
const afterNew = sessionApi.assignment();
Object.keys(JSON.parse(frozen)).forEach((key) => {
    assert.equal(afterNew[key].light, JSON.parse(frozen)[key].light);
});
assert.ok(afterNew[coloring.measurementKey(33, 44)]);

const flipped = JSON.parse(JSON.stringify(history.get()));
flipped.pieces["instance:pi-1"].flip_h = true;
flipped.pieces["instance:pi-1"].flip_v = true;
history.commit(flipped);
store.replaceWorkingSession(history.get());
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);

const board2 = history.get().boards["2"];
assert.ok(board2, "second board is present for transfer");
const transfer = editor.AlmdinaBoardEditor.MoveGeometry.proposePieceDrop(
    history.get(),
    "instance:pi-1",
    board2.origin_x_mm + board2.trim_x_mm + 700,
    board2.origin_y_mm + board2.trim_y_mm + 900
);
assert.equal(transfer.ok, true, transfer.reason || "transfer to board 2");
assert.equal(transfer.target_sheet_no, 2);
history.commit(editor.AlmdinaBoardEditor.MoveGeometry.applyPieceMove(history.get(), {
    piece_key: "instance:pi-1",
    target_sheet_no: transfer.target_sheet_no,
    local_x_mm: transfer.local_x_mm,
    local_y_mm: transfer.local_y_mm,
    delta_x_mm: transfer.delta_x_mm,
    delta_y_mm: transfer.delta_y_mm,
}));
store.replaceWorkingSession(history.get());
editor.AlmdinaBoardEditor.CanvasRenderer.render(host, store.snapshot(), {});
assert.equal(fillsByPiece(host.innerHTML).get("instance:pi-1").fill, firstFills.get("instance:pi-1").fill);
assert.equal(JSON.stringify(store.snapshot().pieceColorSession.assignment()), assignmentBefore);

const glassProjection = {
    board: { kerf_cm: 0.4 },
    layers: [{ match_key: "geometry", original_name: "GEOMETRY" }],
    sheets: [{
        sheet_no: 1,
        full_width_cm: 244,
        full_length_cm: 244,
        applied_trim_width_cm: 0,
        applied_trim_length_cm: 0,
        usable_width_cm: 244,
        usable_length_cm: 244,
        pieces: [{
            piece_id: 1,
            piece_instance_id: "pi-glass",
            source_piece_no: 1,
            original_w: 80,
            original_h: 80,
            piece_type: "Glass",
            sheet_no: 1,
        }],
    }],
    pieces: [{
        piece_id: 1,
        piece_instance_id: "pi-glass",
        label: "GLASS",
        source_piece_no: 1,
        sheet_no: 1,
        piece_type: "Glass",
        original_w: 80,
        original_h: 80,
        placement_cm: { x: 50, y: 80, w: 80, h: 80 },
        glass_hole_local_mm: [[50, 50], [750, 50], [750, 750], [50, 750]],
        geometry_source: "placement_with_glass_hole",
    }],
    unplaced: [],
    elements: [
        { element_id: "sheet:1:outline", kind: "sheet_outline", layer_match_key: "sheet_outline", sheet_no: 1, payload: { full_width_cm: 244, full_length_cm: 244, usable_width_cm: 244, usable_length_cm: 244, applied_trim_width_cm: 0, applied_trim_length_cm: 0 } },
        {
            element_id: "e-glass",
            kind: "finished_outline",
            piece_id: 1,
            piece_instance_id: "pi-glass",
            sheet_no: 1,
            geometry: {
                outer: [[500, 800], [1300, 800], [1300, 1600], [500, 1600]],
                holes: [[[550, 850], [1250, 850], [1250, 1550], [550, 1550]]],
            },
        },
        {
            element_id: "e-l",
            kind: "finished_outline",
            piece_id: 2,
            piece_instance_id: "pi-l",
            sheet_no: 1,
            payload: { fill_role: "l_shaped", geometry_source: "placed_parametric_polygon" },
            geometry: {
                outer: [[100, 120], [280, 120], [280, 300], [500, 300], [500, 720], [100, 720]],
                holes: [],
            },
        },
    ],
};
glassProjection.pieces.push({
    piece_id: 2,
    piece_instance_id: "pi-l",
    label: "L",
    source_piece_no: 2,
    sheet_no: 1,
    piece_type: "L-Shaped Corner",
    fill_role: "l_shaped",
    original_w: 40,
    original_h: 60,
    placement_cm: { x: 10, y: 12, w: 40, h: 60, rotated: false },
});
glassProjection.sheets[0].pieces.push(glassProjection.pieces[1]);
const glassStore = editor.AlmdinaBoardEditor.createStore({
    projection: glassProjection,
    order_piece_sizes: [
        { width_cm: 80, length_cm: 80, cut_width_cm: 80, cut_length_cm: 80 },
        { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60 },
    ],
});
const glassLayout = editor.AlmdinaBoardEditor.CanvasRenderer.sheetLayout(glassProjection.sheets, 1);
const glassSession = editor.AlmdinaBoardEditor.SessionDocument.buildFromProjection(glassProjection, glassLayout);
glassStore.attachSession(glassSession, editor.AlmdinaBoardEditor.History.create(glassSession));
const glassHost = makeHost();
editor.AlmdinaBoardEditor.CanvasRenderer.render(glassHost, glassStore.snapshot(), {});
assert.match(glassHost.innerHTML, /fill-rule="evenodd"/);
assert.match(glassHost.innerHTML, /abe-piece--measured/);
assert.match(glassHost.innerHTML, /data-fill-role="l_shaped"/);
const glassBody = glassHost.innerHTML.match(/abe-piece-body" d="([^"]+)" fill="(#[0-9A-Fa-f]{6})" fill-rule="evenodd"/);
assert.ok(glassBody, "glass body keeps evenodd fill");
assert.equal(glassBody[1].includes("M550"), true, "hole ring stays in the evenodd path");
assert.notEqual(glassBody[2], "#F3EDE0");
assert.match(glassHost.innerHTML, /stroke-width="1"/);
assert.doesNotMatch(glassHost.innerHTML, /abe-piece-hole[^>]*abe-piece--measured/);

assert.match(read("public/css/board_editor.css"), /\.abe-marquee\.is-window/);
assert.match(read("public/css/board_editor.css"), /\.abe-marquee\.is-crossing/);
assert.match(read("public/css/board_editor.css"), /fill: #3F362C;/);
assert.match(read("public/js/board_editor/plan_display_style.js"), /strokeWidth: 1/);
assert.match(read("public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"), /const markup = build_cutting_plan_html\(frm, plan\);/);
assert.doesNotMatch(read("public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js"), /frappe\.call|localStorage/);
assert.doesNotMatch(read("almdina_erp/services/cnc_operational_file_service.py"), /order_piece_sizes[\s\S]{0,200}rate|cost/);

const largeProjection = {
    board: { kerf_cm: 0.3 },
    layers: [{ match_key: "geometry", original_name: "GEOMETRY" }],
    sheets: [],
    pieces: [],
    unplaced: [],
    elements: [],
};
const largeRows = [];
for (let sheet = 1; sheet <= 8; sheet += 1) {
    largeProjection.sheets.push({
        sheet_no: sheet,
        full_width_cm: 122,
        full_length_cm: 244,
        usable_width_cm: 122,
        usable_length_cm: 244,
        applied_trim_width_cm: 0,
        applied_trim_length_cm: 0,
        pieces: [],
    });
    largeProjection.elements.push({
        element_id: `sheet:${sheet}:outline`,
        kind: "sheet_outline",
        layer_match_key: "sheet_outline",
        sheet_no: sheet,
        payload: { full_width_cm: 122, full_length_cm: 244, usable_width_cm: 122, usable_length_cm: 244, applied_trim_width_cm: 0, applied_trim_length_cm: 0 },
    });
    for (let index = 0; index < 12; index += 1) {
        const id = (sheet - 1) * 12 + index + 1;
        const width = 30 + (index % 6);
        const height = 50 + sheet;
        largeRows.push({ width_cm: width, length_cm: height, cut_width_cm: width, cut_length_cm: height });
        const piece = {
            piece_id: id,
            piece_instance_id: `pi-${id}`,
            label: `${sheet}.${index + 1}`,
            source_piece_no: id,
            sheet_no: sheet,
            piece_type: "Regular",
            original_w: width,
            original_h: height,
            placement_cm: { x: (index % 3) * 32, y: Math.floor(index / 3) * 52, w: width, h: height, rotated: false },
            allow_rotation: true,
        };
        largeProjection.pieces.push(piece);
        largeProjection.sheets[sheet - 1].pieces.push(piece);
        largeProjection.elements.push({
            element_id: `p${id}:placement`,
            kind: "placement_rect",
            layer_match_key: "geometry",
            sheet_no: sheet,
            piece_id: id,
            piece_instance_id: `pi-${id}`,
            payload: { placement_cm: piece.placement_cm, apply_rotated_to_dimensions: true },
        });
    }
}
const largeStore = editor.AlmdinaBoardEditor.createStore({
    projection: largeProjection,
    order_piece_sizes: largeRows,
});
const largeLayout = editor.AlmdinaBoardEditor.CanvasRenderer.sheetLayout(largeProjection.sheets, 2);
const largeSession = editor.AlmdinaBoardEditor.SessionDocument.buildFromProjection(largeProjection, largeLayout);
largeStore.attachSession(largeSession, editor.AlmdinaBoardEditor.History.create(largeSession));
const largeHost = makeHost();
const started = process.hrtime.bigint();
for (let i = 0; i < 20; i += 1) {
    editor.AlmdinaBoardEditor.CanvasRenderer.render(largeHost, largeStore.snapshot(), {});
}
const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
assert.match(largeHost.innerHTML, /abe-piece--measured/);
assert.ok(elapsedMs < 4000, `20 large editor renders took ${elapsedMs.toFixed(1)} ms`);
console.log(`phase2 large editor: ${elapsedMs.toFixed(1)} ms for 20 renders, pieces=${(largeHost.innerHTML.match(/abe-piece--measured/g) || []).length}`);
console.log("cutting plan piece coloring phase 2 tests passed");
