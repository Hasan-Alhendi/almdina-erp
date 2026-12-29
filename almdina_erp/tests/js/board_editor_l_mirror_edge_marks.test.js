"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function load() {
    const files = [
        "public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js",
        "public/js/board_editor/history.js",
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/snap_geometry.js",
        "public/js/board_editor/rotation_geometry.js",
        "public/js/board_editor/transform_geometry.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "public/js/board_editor/plan_display_style.js",
        "public/js/board_editor/plan_edge_marks.js",
        "public/js/board_editor/store.js",
        "public/js/board_editor/canvas_renderer.js",
    ];
    const context = {
        frappe: { utils: { escape_html: (value) => String(value) }, ui: { form: { on() {} } } },
        __: (message) => message,
        document: {
            createElementNS: () => ({
                setAttribute() {},
                style: {},
                appendChild() {},
            }),
        },
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    files.forEach((relative) => {
        vm.runInContext(fs.readFileSync(path.join(root, relative), "utf8"), context);
    });
    return context.window;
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
    return {
        clientWidth: 1100,
        clientHeight: 760,
        style: {},
        __html: "",
        set innerHTML(value) { this.__html = String(value); },
        get innerHTML() { return this.__html; },
        querySelector(sel) {
            if (sel === "[data-abe-stage]") return stage;
            return {
                onclick: null,
                addEventListener() {},
                querySelector() { return null; },
                querySelectorAll() { return []; },
                appendChild() {},
                getBoundingClientRect() {
                    return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
                },
            };
        },
        querySelectorAll() { return []; },
    };
}

function parseBands(html) {
    const bands = [];
    const re = /<polyline class="abe-edge-band"([^>]*)>/g;
    let match = re.exec(html);
    while (match) {
        const attrs = match[1];
        const side = (attrs.match(/data-edge-side="([^"]*)"/) || [])[1] || "";
        const points = ((attrs.match(/points="([^"]+)"/) || [])[1] || "").trim().split(/\s+/).map((pair) => {
            const [x, y] = pair.split(",").map(Number);
            return [x, y];
        });
        bands.push({ side, points });
        match = re.exec(html);
    }
    return bands;
}

function nearly(actual, expected, tolerance, label) {
    assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
}

function samePoints(actual, expected, tolerance) {
    assert.equal(actual.length, expected.length);
    actual.forEach((point, index) => {
        nearly(point[0], expected[index][0], tolerance, `x${index}`);
        nearly(point[1], expected[index][1], tolerance, `y${index}`);
    });
}

const windowRef = load();
const editor = windowRef.AlmdinaBoardEditor;
const geometry = windowRef.AlmdinaClippedCornerGeometry;
const {
    CanvasRenderer, SessionDocument, createStore, History, MoveGeometry, TransformGeometry,
} = editor;

const piece = {
    piece_id: 3,
    piece_instance_id: "pi-l-band",
    label: "3.1",
    sheet_no: 1,
    piece_type: "L-Shaped Corner",
    fill_role: "l_shaped",
    original_w: 40,
    original_h: 60,
    placement_cm: { x: 40, y: 50, w: 40, h: 60, rotated: false },
    clipped_corner_position: "Top Right",
    clipped_corner_width_cm: 12,
    clipped_corner_length_cm: 18,
    display_edges: {
        edge_long_left: 1,
        edge_break: 1,
        edge_width_top: 0,
        edge_width_bottom: 0,
        edge_long_right: 0,
        edge_break_only: 0,
        edge_type: "",
    },
    allow_rotation: true,
    allow_rotation_proven: true,
};
const local = geometry.points(piece, 100, 100).map((point) => [
    piece.placement_cm.x * 10 + (point[0] / 100) * piece.placement_cm.w * 10,
    piece.placement_cm.y * 10 + (point[1] / 100) * piece.placement_cm.h * 10,
]);
const projection = {
    edge_display: { default_edge_type: "" },
    board: { kerf_cm: 0.4, usable_width_cm: 122, usable_length_cm: 244 },
    layers: [{ match_key: "GEOMETRY", original_name: "GEOMETRY", aci_color: 7 }],
    sheets: [{
        sheet_no: 1,
        full_width_cm: 122,
        full_length_cm: 244,
        applied_trim_width_cm: 0,
        applied_trim_length_cm: 0,
        usable_width_cm: 122,
        usable_length_cm: 244,
    }],
    pieces: [piece],
    elements: [
        {
            element_id: "sheet:1",
            kind: "sheet_outline",
            layer_match_key: "SHEET",
            sheet_no: 1,
            payload: {
                full_width_cm: 122,
                full_length_cm: 244,
                usable_width_cm: 122,
                usable_length_cm: 244,
                applied_trim_width_cm: 0,
                applied_trim_length_cm: 0,
            },
        },
        {
            element_id: "p3:outer",
            kind: "finished_outline",
            layer_match_key: "GEOMETRY",
            sheet_no: 1,
            piece_id: 3,
            piece_instance_id: "pi-l-band",
            payload: {
                fill_role: "l_shaped",
                geometry_source: "placed_parametric_polygon",
                display_edges: piece.display_edges,
                piece_type: piece.piece_type,
            },
            geometry: { outer: local, holes: [] },
        },
    ],
};

const layout = CanvasRenderer.sheetLayout(projection.sheets, 1);
const session = SessionDocument.buildFromProjection(projection, layout);
const store = createStore({ projection, orderName: "ORD", planName: "PLAN" });
store.attachSession(session, History.create(session));
store.setShowEdgeBands(true);
store.setViewport({
    scale: 0.3,
    opened: true,
    userAdjusted: true,
    columns: 1,
    scrollX: 0,
    scrollY: 0,
    fitted: false,
    cameraToken: 1,
});
const host = makeHost();
CanvasRenderer.render(host, store.snapshot(), {});
const before = parseBands(host.innerHTML);
assert.deepEqual(before.map((band) => band.side).sort(), ["break", "left"]);

const key = "instance:pi-l-band";
const mirrored = TransformGeometry.applyAngleMirror(store.snapshot().session, key);
assert.equal(mirrored.ok, true);
store.commitSession(mirrored.session);
CanvasRenderer.render(host, store.snapshot(), {});
const after = parseBands(host.innerHTML);
assert.equal(after.length, before.length);
const pivot = MoveGeometry.pivotInWorld(
    store.snapshot().session.pieces[key],
    store.snapshot().session.boards
);
after.forEach((band) => {
    const source = before.find((row) => row.side === band.side);
    const reflected = source.points.map((point) => [(2 * pivot.x) - point[0], point[1]]);
    samePoints(band.points, reflected, 0.2);
});
const breakBefore = before.find((band) => band.side === "break");
const breakAfter = after.find((band) => band.side === "break");
assert.ok(Math.abs(breakAfter.points[0][0] - breakBefore.points[0][0]) > 1);

console.log("board_editor_l_mirror_edge_marks.test.js: ok");
