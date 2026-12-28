"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function read(relative) {
    return fs.readFileSync(path.join(root, relative), "utf8");
}

const fakeWindow = {};
const fakeFrappe = { ui: { form: { on() {} } } };
fakeWindow.frappe = fakeFrappe;
const context = vm.createContext({
    window: fakeWindow,
    frappe: fakeFrappe,
    console,
    JSON,
    Number,
    String,
    Math,
    Set,
    Map,
    __: (message) => String(message),
});

[
    "public/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js",
    "public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js",
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js",
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_piece_coloring.js",
    "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js",
].forEach((relative) => {
    vm.runInContext(read(relative), context, { filename: relative });
});

const coloring = fakeWindow.AlmdinaPlanPieceColoring;
const renderer = fakeWindow.AlmdinaCuttingPlanRender;
assert.ok(coloring);
assert.equal(typeof renderer.build, "function");

function boardPlan(sheets) {
    return {
        usable_board_width_cm: 122,
        usable_board_length_cm: 244,
        full_board_width_cm: 122,
        full_board_length_cm: 244,
        kerf_cm: 0.3,
        trim_cm: 0.5,
        sheets,
    };
}

function piece(overrides) {
    return {
        id: overrides.id || 1,
        label: overrides.label || "1.1",
        source_piece_no: overrides.source_piece_no || 1,
        x: overrides.x || 0,
        y: overrides.y || 0,
        w: overrides.w || overrides.original_w || 40,
        h: overrides.h || overrides.original_h || 60,
        original_w: overrides.original_w,
        original_h: overrides.original_h,
        area_m2: 0.24,
        piece_type: overrides.piece_type || "Regular",
        rotated: Boolean(overrides.rotated),
        ...overrides,
    };
}

function frmWith(rows) {
    return {
        doc: {
            name: "DCO-COLOR",
            customer: "Test",
            board_description: "MDF",
            pieces: rows,
        },
    };
}

function colored(frm, plan) {
    return renderer.build(frm, plan, { pieceColoring: true });
}

function fillsByKey(html) {
    const fills = new Map();
    const pattern = /data-measure-key="([^"]+)"[^>]*style="[^"]*background:([^;"]+)/g;
    let match = pattern.exec(html);
    while (match) {
        fills.set(match[1], match[2]);
        match = pattern.exec(html);
    }
    const pathPattern = /data-measure-key="([^"]+)"[\s\S]*?<path d="[^"]+" fill="([^"]+)"/g;
    match = pathPattern.exec(html);
    while (match) {
        if (!fills.has(match[1])) fills.set(match[1], match[2]);
        match = pathPattern.exec(html);
    }
    return fills;
}

function keysIn(html) {
    return Array.from(html.matchAll(/data-measure-key="([^"]+)"/g)).map((match) => match[1]);
}

const sameSizePlan = boardPlan([
    {
        sheet_no: 1,
        pieces: [
            piece({ id: 1, label: "1.1", source_piece_no: 1, original_w: 40, original_h: 60, x: 0 }),
            piece({ id: 2, label: "1.2", source_piece_no: 1, original_w: 60, original_h: 40, x: 42, rotated: true, w: 60, h: 40 }),
        ],
    },
    {
        sheet_no: 2,
        pieces: [
            piece({ id: 3, label: "2.1", source_piece_no: 2, original_w: 40, original_h: 60 }),
        ],
    },
]);
const sameSizeFrm = frmWith([
    { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60 },
    { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60 },
]);
const sameSizeHtml = colored(sameSizeFrm, sameSizePlan);
const sameKeys = keysIn(sameSizeHtml);
assert.equal(sameKeys.length, 3);
assert.equal(new Set(sameKeys).size, 1, "40x60 and 60x40, including another sheet, share one measurement key");
const sameFills = fillsByKey(sameSizeHtml);
assert.equal(sameFills.size, 1);

const differentMmPlan = boardPlan([{
    sheet_no: 1,
    pieces: [
        piece({ id: 1, source_piece_no: 1, original_w: 40, original_h: 60 }),
        piece({ id: 2, source_piece_no: 2, original_w: 40.1, original_h: 60, x: 42 }),
    ],
}]);
const differentMmHtml = colored(frmWith([
    { width_cm: 40, length_cm: 60, cut_width_cm: 40, cut_length_cm: 60 },
    { width_cm: 40.1, length_cm: 60, cut_width_cm: 40.1, cut_length_cm: 60 },
]), differentMmPlan);
assert.equal(new Set(keysIn(differentMmHtml)).size, 2, "a 1 mm difference must stay a different group");

const edgePlan = boardPlan([{
    sheet_no: 1,
    pieces: [
        piece({ id: 1, source_piece_no: 1, original_w: 39.9, original_h: 59.9, w: 39.9, h: 59.9 }),
        piece({
            id: 2,
            source_piece_no: 2,
            original_w: 39.8,
            original_h: 59.8,
            w: 39.8,
            h: 59.8,
            x: 42,
            extra_liner: 1,
            extra_double: 1,
        }),
    ],
}]);
const edgeHtml = colored(frmWith([
    { width_cm: 40, length_cm: 60, cut_width_cm: 39.9, cut_length_cm: 59.9, edge_long_right: 1 },
    { width_cm: 40, length_cm: 60, cut_width_cm: 39.8, cut_length_cm: 59.8, edge_long_right: 1, extra_liner: 1, extra_double: 1 },
]), edgePlan);
assert.equal(new Set(keysIn(edgeHtml)).size, 1, "edge banding and add-ons must not split a finished size");

const typePieces = [
    piece({ id: 1, source_piece_no: 1, piece_type: "Regular", original_w: 40, original_h: 70 }),
    piece({
        id: 2, source_piece_no: 2, piece_type: "Special", original_w: 41, original_h: 70, x: 42,
        special_shape_geometry_json: fakeWindow.AlmdinaSpecialShapeGeometry.serialize(
            fakeWindow.AlmdinaSpecialShapeGeometry.create("single-slope", 41, 70)
        ),
    }),
    piece({
        id: 3, source_piece_no: 3, piece_type: "Clipped Corner", original_w: 42, original_h: 70, x: 0, y: 72,
        clipped_corner_position: "Top Right", clipped_corner_width_cm: 8, clipped_corner_length_cm: 10,
    }),
    piece({
        id: 4, source_piece_no: 4, piece_type: "L-Shaped Corner", original_w: 43, original_h: 70, x: 44, y: 72,
        clipped_corner_position: "Top Left", clipped_corner_width_cm: 8, clipped_corner_length_cm: 10,
    }),
    piece({
        id: 5, source_piece_no: 5, piece_type: "Glass", original_w: 44, original_h: 70, x: 0, y: 144,
        w: 44, h: 70, glass_margin_mm: 40,
        glass_hole_local_mm: [[40, 40], [400, 40], [400, 660], [40, 660]],
    }),
];
const typeHtml = colored(frmWith(typePieces.map((item) => ({
    width_cm: item.original_w,
    length_cm: item.original_h,
    cut_width_cm: item.original_w,
    cut_length_cm: item.original_h,
    piece_type: item.piece_type,
}))), boardPlan([{ sheet_no: 1, pieces: typePieces }]));
assert.equal(keysIn(typeHtml).length, 5, "every supported door type with a reliable size is colored");
assert.match(typeHtml, /data-piece-type="Glass"[\s\S]*fill-rule="evenodd"/);
assert.match(typeHtml, /dco-piece-kind-badge/);
const glassStart = typeHtml.indexOf('data-piece-type="Glass"');
const glassChunk = typeHtml.slice(glassStart, typeHtml.indexOf("dco-piece-label", glassStart));
assert.match(glassChunk, /fill-rule="evenodd"/);
assert.match(glassChunk, /background:transparent/);
assert.match(glassChunk, /fill="#[0-9A-F]{6}"/);

const rawSpecialHtml = colored(frmWith([
    { width_cm: 50, length_cm: 80, cut_width_cm: 50, cut_length_cm: 80, piece_type: "Special" },
]), boardPlan([{
    sheet_no: 1,
    pieces: [piece({ piece_type: "Special", original_w: 50, original_h: 80, w: 50, h: 80 })],
}]));
assert.doesNotMatch(rawSpecialHtml, /dco-piece--measured/);
assert.match(rawSpecialHtml, /linear-gradient\(135deg,var\(--dco-door-fill-special/);

const missingHtml = colored(frmWith([]), boardPlan([{
    sheet_no: 1,
    pieces: [piece({ original_w: null, original_h: null, w: 40, h: 60 })],
}]));
assert.doesNotMatch(missingHtml, /dco-piece--measured/);
assert.match(missingHtml, /background:var\(--dco-door-fill-regular, #e4f5ff\)/);

function sizedPlan(count, sheets) {
    const sheetCount = sheets || 1;
    const built = [];
    let serial = 0;
    for (let sheet = 0; sheet < sheetCount; sheet += 1) {
        const pieces = [];
        for (let index = 0; index < count; index += 1) {
            serial += 1;
            const size = 30 + serial - 1;
            pieces.push(piece({
                id: serial,
                label: `${serial}.1`,
                source_piece_no: serial,
                original_w: size,
                original_h: 80,
                w: 18,
                h: 20,
                x: (index % 6) * 19,
                y: Math.floor(index / 6) * 21,
            }));
        }
        built.push({ sheet_no: sheet + 1, pieces });
    }
    return boardPlan(built);
}

function sizedRows(count) {
    return Array.from({ length: count }, (_, index) => ({
        width_cm: 30 + index,
        length_cm: 80,
        cut_width_cm: 30 + index,
        cut_length_cm: 80,
    }));
}

const fiveHtml = colored(frmWith(sizedRows(5)), sizedPlan(5));
const fiveFills = fillsByKey(fiveHtml);
assert.equal(fiveFills.size, 5);
assert.equal(new Set(fiveFills.values()).size, 5, "unique sizes each receive a color");

const twentyFour = coloring.assignPlan(frmWith(sizedRows(24)), sizedPlan(24));
assert.equal(Object.keys(twentyFour).length, 24);
assert.equal(new Set(Object.values(twentyFour).map((item) => item.light)).size, 24);

const overPlan = sizedPlan(15, 2);
const overSheets = coloring.assignPlan(frmWith(sizedRows(30)), overPlan);
assert.equal(Object.keys(overSheets).length, 30);
const firstSheetKeys = overPlan.sheets[0].pieces.map((item) => coloring.measurementKey(item.original_w, item.original_h));
const firstSheetColors = firstSheetKeys.map((key) => overSheets[key].light);
assert.equal(new Set(firstSheetColors).size, firstSheetColors.length, "sizes that share a sheet keep distinct colors when the palette allows reuse across sheets");

const crowded = coloring.assignPlan(frmWith(sizedRows(30)), sizedPlan(30, 1));
assert.equal(Object.keys(crowded).length, 30);
const crowdedHtml = colored(frmWith(sizedRows(30)), sizedPlan(30, 1));
assert.match(crowdedHtml, /dco-cutting-plan/);
assert.equal(keysIn(crowdedHtml).length, 30);

const orderPlan = sizedPlan(6);
const reversed = boardPlan([{
    sheet_no: 1,
    pieces: orderPlan.sheets[0].pieces.slice().reverse(),
}]);
assert.deepEqual(
    coloring.assignPlan(frmWith(sizedRows(6)), orderPlan),
    coloring.assignPlan(frmWith(sizedRows(6)), reversed),
);

const redrawA = colored(sameSizeFrm, sameSizePlan);
const redrawB = colored(sameSizeFrm, sameSizePlan);
assert.equal(redrawA, redrawB);

const before = JSON.stringify(sameSizePlan);
colored(sameSizeFrm, sameSizePlan);
assert.equal(JSON.stringify(sameSizePlan), before);

const plainHtml = renderer.build(sameSizeFrm, sameSizePlan);
assert.doesNotMatch(plainHtml, /dco-piece--measured/);
assert.match(plainHtml, /background:var\(--dco-door-fill-regular, #e4f5ff\)/);

const broken = fakeWindow.AlmdinaPlanPieceColoring;
fakeWindow.AlmdinaPlanPieceColoring = {
    contextFor() { throw new Error("coloring failed"); },
};
const fallbackHtml = colored(sameSizeFrm, sameSizePlan);
fakeWindow.AlmdinaPlanPieceColoring = broken;
assert.doesNotMatch(fallbackHtml, /dco-piece--measured/);
assert.match(fallbackHtml, /dco-cutting-plan/);

assert.match(sameSizeHtml, /#d00000|#2563eb|dco-piece-edge|dco-piece-size/);
assert.match(sameSizeHtml, /class="dco-piece-size"/);
assert.match(sameSizeHtml, /--dco-piece-measure-fill-dark:/);

const styles = read("public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js");
assert.match(styles, /data-theme="dark"[\s\S]*dco-piece--measured/);
assert.match(styles, /dco-board-focus .dco-piece--measured/);
assert.match(styles, /background:#F3EDE0 !important/);
assert.match(styles, /background:#3F362C !important/);
assert.match(styles, /rgba\(122,96,58,\.14\) 0 1px,transparent 1px 8px/);
assert.match(styles, /stroke-width:1 !important/);
assert.match(styles, /border-width:1px !important/);
assert.match(styles, /@media print[\s\S]*background:#fff !important/);

const rendererSource = read("public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js");
assert.match(rendererSource, /pieceColoring: true/);
assert.match(rendererSource, /printColoringEnabled\(options\)/);
assert.match(rendererSource, /html.dco-print-uncolored/);
assert.match(rendererSource, /html.dco-print-colored/);

const operational = read("public/js/door_cutting_order/cnc/door_cutting_order_operational_files_ux.js");
assert.match(operational, /pieceColoring: true/);
assert.match(operational, /AlmdinaPlanPieceColoring/);

const boardEditor = read("public/js/board_editor/canvas_renderer.js");
assert.match(boardEditor, /pieceColorSession/);
assert.match(read("public/js/board_editor/store.js"), /sessionFor/);
assert.match(read("almdina_erp/page/board_editor/board_editor.js"), /door_cutting_order_plan_piece_coloring\.js/);

const presenter = read("public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_board_presenter.js");
assert.match(presenter, /cloneNode\(true\)/);

const largePlan = sizedPlan(12, 8);
const largeFrm = frmWith(sizedRows(96));
const started = process.hrtime.bigint();
const largeHtml = colored(largeFrm, largePlan);
const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
assert.match(largeHtml, /dco-sheet-card/);
assert.ok(elapsedMs < 1500, `large colored plan rendered in ${elapsedMs.toFixed(1)} ms`);
console.log(`large colored plan: ${elapsedMs.toFixed(1)} ms, pieces=${keysIn(largeHtml).length}`);

const examples = {
    five: coloring.assignPlan(frmWith(sizedRows(5)), sizedPlan(5)),
    twentyFour,
    over: overSheets,
};
console.log("example-5", JSON.stringify(examples.five));
console.log("example-24-count", Object.keys(examples.twentyFour).length);
console.log("example-over-count", Object.keys(examples.over).length);

console.log("cutting plan piece coloring tests passed");
