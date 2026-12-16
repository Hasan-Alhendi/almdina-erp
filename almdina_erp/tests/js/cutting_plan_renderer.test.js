"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"),
    "utf8"
);
const geometrySource = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/drawing/door_cutting_order_special_shape_geometry.js"),
    "utf8"
);
const contractSource = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/drawing/door_cutting_order_shape_output_contract.js"),
    "utf8"
);
const pieceGeometrySource = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_piece_geometry.js"),
    "utf8"
);
const nestedGlassRegressionSnapshot = JSON.parse(fs.readFileSync(
    path.resolve(__dirname, "../fixtures/liner_extension_nested_glass_snapshot.json"),
    "utf8"
));

const fakeWindow = {};
const rendererDiagnostics = [];
const testConsole = Object.assign({}, console, {
    error: (...args) => rendererDiagnostics.push(args),
});
const context = vm.createContext({
    window: fakeWindow,
    console: testConsole,
    JSON,
    Number,
    String,
    Math,
    Set,
    // Frappe identity-language translation still interpolates positional values.
    __: (message, values) => {
        let output = String(message);
        if (Array.isArray(values)) {
            values.forEach((value, index) => {
                output = output.split("{" + index + "}").join(String(value));
            });
        }
        return output;
    },
});
vm.runInContext(geometrySource, context, {
    filename: "door_cutting_order_special_shape_geometry.js",
});
vm.runInContext(contractSource, context, {
    filename: "door_cutting_order_shape_output_contract.js",
});
vm.runInContext(pieceGeometrySource, context, {
    filename: "door_cutting_order_piece_geometry.js",
});
vm.runInContext(fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js"),
    "utf8"
), context, { filename: "door_cutting_order_edge_display.js" });
vm.runInContext(source, context, {
    filename: "door_cutting_order_cutting_plan_renderer.js",
});

const renderer = fakeWindow.AlmdinaCuttingPlanRender;
assert.ok(renderer);
assert.equal(typeof renderer.build, "function");
assert.equal(typeof renderer.parse, "function");
assert.equal(typeof renderer.print, "function");

const plan = {
    usable_board_width_cm: 122,
    usable_board_length_cm: 244,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    kerf_cm: 0.3,
    trim_cm: 0.5,
    used_area_m2: 0.48,
    total_board_area_m2: 2.9768,
    waste_area_m2: 2.4968,
    method_label: "Auto Pro",
    sheets: [
        {
            sheet_no: 1,
            pieces: [
                {
                    x: 0,
                    y: 0,
                    w: 60,
                    h: 80,
                    original_w: 60,
                    original_h: 80,
                    area_m2: 0.48,
                    label: "1",
                    piece_type: "Regular",
                    rotated: false,
                },
                {
                    x: 60,
                    y: 0,
                    w: 62,
                    h: 80,
                    original_w: 62,
                    original_h: 80,
                    area_m2: 0.496,
                    label: "2",
                    piece_type: "Special",
                    rotated: false,
                    special_shape_geometry_json:
                        fakeWindow.AlmdinaSpecialShapeGeometry.serialize(
                            fakeWindow.AlmdinaSpecialShapeGeometry.create(
                                "single-slope",
                                62,
                                80
                            )
                        ),
                },
                {
                    id: 3,
                    x: 80,
                    y: 90,
                    w: 20,
                    h: 20,
                    original_w: 20,
                    original_h: 20,
                    area_m2: 0.03,
                    label: "3.1",
                    piece_type: "Special",
                    rotated: true,
                    edge_long_left: 1,
                    geometry: {
                        schema_version: 1,
                        unit: "mm",
                        coordinate_space: "usable_sheet",
                        outer: [[800, 900], [1000, 900], [1000, 1100], [800, 1100]],
                        holes: [[[860, 960], [940, 960], [940, 1040], [860, 1040]]],
                    },
                },
                {
                    id: 4,
                    x: 0,
                    y: 90,
                    w: 40,
                    h: 60,
                    original_w: 40,
                    original_h: 60,
                    area_m2: 0.24,
                    label: "4.1",
                    source_piece_no: 4,
                    piece_type: "Regular",
                    rotated: false,
                    geometry: {
                        schema_version: 1,
                        unit: "mm",
                        coordinate_space: "usable_sheet",
                        outer: [[0, 900], [400, 900], [400, 1500], [0, 1500]],
                        holes: [],
                    },
                    overlays: [
                        {
                            kind: "liner",
                            layer: "Liner",
                            geometry: {
                                schema_version: 1,
                                unit: "mm",
                                coordinate_space: "usable_sheet",
                                path: [[40, 940], [180, 940], [180, 1060], [40, 1060]],
                                closed: true,
                            },
                        },
                        {
                            kind: "back_groove",
                            layer: "Rear Groove",
                            geometry: {
                                schema_version: 1,
                                unit: "mm",
                                coordinate_space: "usable_sheet",
                                path: [[20, 1480], [380, 1480]],
                                closed: false,
                            },
                        },
                        {
                            kind: "recessed_handle_cutout",
                            layer: "Handle Recess",
                            geometry: {
                                schema_version: 1,
                                unit: "mm",
                                coordinate_space: "usable_sheet",
                                path: [[80, 980], [160, 980], [160, 1020], [80, 1020]],
                                closed: true,
                            },
                        },
                    ],
                },
            ],
        },
    ],
    unplaced: [],
};
const frm = {
    doc: {
        name: "DCO-2026-00999",
        customer: "زبون الاختبار",
        board_description: "MDF أبيض 18 مم",
        cutting_plan_json: JSON.stringify(plan),
        pieces: [{ width_cm: 60, length_cm: 80, qty: 1 }],
    },
};

assert.equal(renderer.parse(frm).sheets.length, 1);
const html = renderer.build(frm, renderer.parse(frm));
assert.match(html, /DCO-2026-00999/);
assert.match(html, /زبون الاختبار/);
assert.match(html, /MDF أبيض 18 مم/);
assert.match(html, /dco-cutting-plan/);
assert.match(html, /dco-sheet-board/);
assert.match(html, /dco-board-waste-hatch[\s\S]*repeating-linear-gradient\(45deg,rgba\(71,85,105,\.18\) 0 1px,transparent 1px 8px\)/);
assert.ok(html.indexOf("dco-board-waste-hatch") < html.indexOf("dco-usable-sheet"));
assert.equal(html.split("dco-board-waste-hatch").length - 1, 1);
assert.match(html, /background:var\(--dco-door-fill-regular, #e4f5ff\)/);
assert.match(html, /fill="var\(--dco-door-fill-exact, #ffe5ad\)"/);
assert.match(html, /stroke="#7a4c13"/);
assert.equal(source.includes('stroke="${exactSpecial ? "#7a4c13" : "#8a5700"}"'), true);
assert.equal(source.includes('const EDGE_BAND_DEFAULT_COLOR = "#d00000"'), true);
assert.equal(source.includes('const EDGE_BAND_CUSTOM_COLOR = "#2563eb"'), true);
const doorFillCss = fs.readFileSync(
    path.resolve(__dirname, "../../public/css/door_cutting_order_operational_files.css"),
    "utf8"
);
const darkDoorFills = doorFillCss.slice(
    doorFillCss.indexOf("/* Dark door-leaf fills"),
    doorFillCss.indexOf("/* Dark sheet-settings chrome")
);
assert.equal(darkDoorFills.split("--dco-door-fill-regular:").length - 1, 2);
function doorChannel(hex, index) {
    return parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16) / 255;
}
function doorLuminance(hex) {
    const linear = [0, 1, 2].map((index) => {
        const value = doorChannel(hex, index);
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function doorContrast(foreground, background) {
    const lighter = Math.max(doorLuminance(foreground), doorLuminance(background));
    const darker = Math.min(doorLuminance(foreground), doorLuminance(background));
    return (lighter + 0.05) / (darker + 0.05);
}
const darkFills = {
    regular: "#34495e",
    shaped: "#c9a35a",
    exact: "#c07238",
    special: "#d4b06a",
    specialEnd: "#b8893f",
};
const lightFills = {
    regular: "#e4f5ff",
    shaped: "#fff0c7",
    exact: "#ffe5ad",
    special: "#fff2cf",
    specialEnd: "#ffe2a3",
};
Object.entries(darkFills).forEach(([name, hex]) => {
    const token = name === "specialEnd" ? "special-end" : name;
    assert.equal(darkDoorFills.includes(`--dco-door-fill-${token}: ${hex}`), true);
    assert.ok(doorLuminance(hex) < doorLuminance(lightFills[name]), `${name} dark fill is darker than light`);
    if (name === "regular") {
        assert.ok(doorContrast("#e5e5e5", hex) >= 4.5, "regular door uses light text on #34495e");
    } else {
        assert.ok(doorContrast("#111111", hex) >= 4.5, `${name} keeps black door text readable`);
        assert.ok(doorContrast(hex, "#1c1c1c") >= 3, `${name} stays distinct from the dark board`);
    }
});
assert.ok(doorContrast(darkFills.shaped, darkFills.exact) >= 1.4);
assert.ok(doorContrast(darkFills.regular, darkFills.shaped) >= 1.4);
assert.equal(darkDoorFills.includes("#d00000"), false);
assert.equal(darkDoorFills.includes("#2563eb"), false);
assert.equal(darkDoorFills.includes("@media print"), true);
assert.match(html, /dco-special-exact-piece/);
assert.match(html, /Special door · geometric path/);
assert.match(html, /<path d="/);
assert.match(html, /data-geometry-source="manual-special"/);
assert.match(html, /data-geometry-source="dxf"/);
assert.match(html, /dco-extra-overlay/);
assert.match(html, /data-overlay-layer="Liner"/);
assert.match(html, /data-overlay-kind="liner"[^>]*stroke-width="0.7"/);
assert.match(html, /data-overlay-kind="back_groove"[^>]*stroke-width="0.7"/);
assert.match(html, /data-overlay-kind="liner"[^>]*stroke="#1d6fbf"/);
assert.match(html, /data-overlay-kind="liner"[^>]*stroke-dasharray="3 2.2"/);
assert.match(html, /data-overlay-kind="liner"[^>]*d="M[\d.-]+ [\d.-]+ L[\d.-]+ [\d.-]+"/);
assert.doesNotMatch(html, /data-overlay-kind="liner"[^>]* Z"/);
assert.match(html, /<rect class="dco-extra-overlay-path dco-extra-overlay-handle"/);
assert.match(html, /data-overlay-kind="recessed_handle_cutout"[^>]*stroke-width="0.65"/);
assert.doesNotMatch(html, /stroke-width="1.75"/);
assert.match(html, /dco-drawing-guide__card/);
assert.match(html, /dco-extra-addon-legend/);
assert.match(html, /dco-edge-band-legend/);
assert.match(html, /Default edge banding/);
assert.match(html, /Non-default edge banding/);
assert.match(html, /Door add-ons/);
assert.match(html, /Cut lines/);
assert.match(html, /Double Edge/);
assert.match(html, /Full door double/);
assert.doesNotMatch(html, /dco-extra-addon-marks/);
assert.match(html, /data-geometry-id="pg-/);
assert.match(html, /fill-rule="evenodd"/);
assert.match(html, /clip-rule="evenodd"/);
assert.match(html, /dco-edge-line-svg/);
assert.doesNotMatch(html, /undefined/);

const doubledFrm = {
    doc: {
        ...frm.doc,
        pieces: [
            {
                width_cm: 60,
                length_cm: 80,
                qty: 3,
                extra_full_door_double: 1,
                piece_type: "Special",
            },
        ],
    },
};
const doubledHtml = renderer.build(doubledFrm, renderer.parse(doubledFrm));
assert.match(doubledHtml, /Qty 6/);

const extraAddonFrm = {
    doc: {
        ...frm.doc,
        pieces: [
            { width_cm: 60, length_cm: 80, qty: 1, piece_type: "Regular", extra_full_door_double: 1 },
            { width_cm: 62, length_cm: 80, qty: 1, piece_type: "Special" },
            { width_cm: 20, length_cm: 20, qty: 1, piece_type: "Special" },
            {
                width_cm: 40,
                length_cm: 60,
                qty: 1,
                piece_type: "L-Shaped Corner",
                extra_double: 1,
                extra_liner: 1,
            },
        ],
    },
};
const extraAddonHtml = renderer.build(extraAddonFrm, renderer.parse(extraAddonFrm));
assert.match(extraAddonHtml, /dco-extra-addon-marks/);
assert.match(extraAddonHtml, /dco-extra-addon-text[^>]*data-addon-kind="double"/);
assert.match(extraAddonHtml, /dco-extra-addon-text[^>]*data-addon-kind="full_door_double"/);
assert.match(extraAddonHtml, /data-addon-kind="double"/);
assert.match(extraAddonHtml, /data-addon-kind="full_door_double"/);
assert.match(extraAddonHtml, /data-addon-slot="top-start"/);
assert.match(extraAddonHtml, /dco-extra-addon-mark/);
assert.match(extraAddonHtml, /Double Edge/);
assert.match(extraAddonHtml, /Full door double/);
assert.doesNotMatch(extraAddonHtml, /dco-extra-addon-icon/);
assert.match(extraAddonHtml, /dco-extra-overlay/);
assert.match(extraAddonHtml, /data-overlay-layer="Liner"/);
assert.match(extraAddonHtml, /dco-extra-addon-legend/);
assert.match(extraAddonHtml, /#FF8000/);
assert.match(extraAddonHtml, /data-double-edge-lines="1"/);
assert.doesNotMatch(extraAddonHtml, /dco-extra-addon-mark[^>]*data-addon-kind="double"/);

const regularOnlyFrm = {
    doc: {
        ...frm.doc,
        pieces: [
            {
                width_cm: 60,
                length_cm: 80,
                qty: 1,
                piece_type: "Regular",
                extra_full_door_double: 1,
            },
        ],
    },
};
const regularOnlyPlan = {
    ...plan,
    sheets: [
        {
            sheet_no: 1,
            pieces: [plan.sheets[0].pieces[0]],
        },
    ],
};
const regularOnlyHtml = renderer.build(regularOnlyFrm, regularOnlyPlan);
assert.match(regularOnlyHtml, /dco-extra-addon-marks/);
assert.match(regularOnlyHtml, /data-addon-kind="full_door_double"/);
assert.match(regularOnlyHtml, /dco-extra-addon-legend/);
assert.doesNotMatch(regularOnlyHtml, /dco-sheet-text-labels/);
assert.match(regularOnlyHtml, /dco-piece-number/);

const selectedDoublePlan = {
    ...regularOnlyPlan,
    sheets: [{
        sheet_no: 1,
        pieces: [{
            ...plan.sheets[0].pieces[0],
            piece_type: "Regular",
            extra_double: 1,
            extra_double_reference_sides: '["edge_width_top"]',
        }],
    }],
};
const selectedDoubleHtml = renderer.build(regularOnlyFrm, selectedDoublePlan);
assert.match(selectedDoubleHtml, /data-double-edge-side="edge_width_top"/);
assert.doesNotMatch(selectedDoubleHtml, /data-double-edge-side="edge_long_left"/);
assert.equal((selectedDoubleHtml.match(/data-double-edge-line-index="1"/g) || []).length, 1);
assert.match(selectedDoubleHtml, /border-top:1\.4px solid #FF8000/);

const selectedDoubleWithBandPlan = {
    ...selectedDoublePlan,
    sheets: [{
        sheet_no: 1,
        pieces: [{
            ...selectedDoublePlan.sheets[0].pieces[0],
            edge_width_top: 1,
        }],
    }],
};
const selectedDoubleWithBandHtml = renderer.build(regularOnlyFrm, selectedDoubleWithBandPlan);
assert.match(selectedDoubleWithBandHtml, /top:3px;left:16\.667%;width:66\.666%;border-top:3px solid #d00000/);
assert.match(selectedDoubleWithBandHtml, /top:8px;left:16\.667%;width:66\.666%;border-top:1\.4px solid #FF8000/);
assert.match(selectedDoubleWithBandHtml, /top:11px;left:16\.667%;width:66\.666%;border-top:1\.4px solid #FF8000/);

const pastFiftyPlan = {
    ...plan,
    sheets: [
        {
            sheet_no: 2,
            pieces: [
                {
                    x: 0,
                    y: 0,
                    w: 40,
                    h: 50,
                    original_w: 40,
                    original_h: 50,
                    area_m2: 0.2,
                    label: "50.1",
                    source_piece_no: 50,
                    piece_type: "Regular",
                    rotated: false,
                },
                {
                    x: 40,
                    y: 0,
                    w: 40,
                    h: 50,
                    original_w: 40,
                    original_h: 50,
                    area_m2: 0.2,
                    label: "51.1",
                    source_piece_no: 51,
                    piece_type: "Regular",
                    rotated: false,
                },
            ],
        },
        {
            sheet_no: 1,
            pieces: [
                {
                    x: 0,
                    y: 0,
                    w: 40,
                    h: 50,
                    original_w: 40,
                    original_h: 50,
                    area_m2: 0.2,
                    label: "1.1",
                    source_piece_no: 1,
                    piece_type: "Regular",
                    rotated: false,
                },
            ],
        },
    ],
};
const pastFiftyFrm = {
    doc: {
        ...frm.doc,
        pieces: Array.from({ length: 51 }, (_, index) => ({
            width_cm: 40,
            length_cm: 50,
            qty: 1,
            piece_type: "Regular",
            piece_no: index + 1,
        })),
    },
};
const pastFiftyHtml = renderer.build(pastFiftyFrm, pastFiftyPlan);
assert.match(pastFiftyHtml, />50</);
assert.match(pastFiftyHtml, />51</);
assert.match(pastFiftyHtml, /Board 2/);
assert.match(pastFiftyHtml, /Board 1/);
assert.ok(pastFiftyHtml.indexOf("Board 2") < pastFiftyHtml.indexOf("Board 1"));
assert.doesNotMatch(html, /dco-sheet-board-has-trim/);
assert.doesNotMatch(html, /#e4dfd8/);

const trimmedPlan = {
    ...plan,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    usable_board_width_cm: 120,
    usable_board_length_cm: 243.6,
    applied_trim_width_cm: 1,
    applied_trim_length_cm: 0.2,
    sheets: [
        {
            sheet_no: 1,
            pieces: [
                {
                    x: 0,
                    y: 0,
                    w: 40,
                    h: 50,
                    area_m2: 0.2,
                    label: "1.1",
                    piece_type: "Regular",
                    rotated: false,
                },
            ],
        },
    ],
};
const trimmedHtml = renderer.build(frm, trimmedPlan);
const widthInset = (1 / 122) * 100;
const lengthInset = (0.2 / 244) * 100;
const usableWidth = (120 / 122) * 100;
const usableLength = (243.6 / 244) * 100;
assert.doesNotMatch(trimmedHtml, /dco-sheet-board-has-trim/);
assert.doesNotMatch(trimmedHtml, /#e4dfd8/);
assert.doesNotMatch(trimmedHtml, /border:1px dashed/);
assert.match(trimmedHtml, new RegExp(`data-trim-width-cm="1"`));
assert.match(trimmedHtml, new RegExp(`data-trim-length-cm="0.2"`));
assert.match(trimmedHtml, new RegExp(`left:${widthInset}%;top:${lengthInset}%;width:${usableWidth}%;height:${usableLength}%`));
assert.match(trimmedHtml, /dco-usable-sheet[\s\S]*dco-piece[\s\S]*left:0%;top:0%/);

vm.runInContext(
    fs.readFileSync(
        path.resolve(__dirname, "../../public/js/door_cutting_order/drawing/door_cutting_order_liner_geometry.js"),
        "utf8"
    ),
    context,
    { filename: "door_cutting_order_liner_geometry.js" }
);

function editedLinerPiece(extra) {
    return Object.assign({
        x: 10,
        y: 10,
        w: 40,
        h: 50,
        piece_type: "Regular",
        extra_liner: 1,
        liner_reference_side: "edge_width_top",
        liner_offset_cm: 0,
        liner_width_cm: 0.6,
        rotation_deg: 0,
        geometry: {
            schema_version: 1,
            unit: "mm",
            coordinate_space: "usable_sheet",
            outer: [[100, 100], [500, 100], [500, 600], [100, 600]],
            holes: [],
        },
    }, extra || {});
}

function editedPlan(piece) {
    return {
        method_key: "board_editor",
        usable_board_width_cm: 122,
        usable_board_length_cm: 244,
        full_board_width_cm: 122,
        full_board_length_cm: 244,
        trim_cm: 0,
        kerf_mm: 4,
        sheets: [{ sheet_no: 1, pieces: [piece] }],
    };
}

const linerApi = fakeWindow.AlmdinaLinerGeometry;
const widerEdited = editedLinerPiece({ overlays: [] });
const narrowerEdited = editedLinerPiece({
    overlays: [{
        kind: "liner",
        layer: "Liner",
        geometry: {
            path: [[100, 80], [220, 90], [400, 70], [500, 85]],
            closed: false,
            toolpath: true,
        },
    }],
});
const widerVisual = linerApi.visualDisplayOverlays(widerEdited);
const narrowerVisual = linerApi.visualDisplayOverlays(narrowerEdited);
assert.equal(widerVisual.length, 1);
assert.equal(narrowerVisual.length, 1);
assert.equal(widerVisual[0].geometry.toolpath, false);
assert.equal(widerVisual[0].geometry_source, "parametric_visual");
assert.deepEqual(widerVisual[0].geometry.path, narrowerVisual[0].geometry.path);
assert.ok(Math.abs(widerVisual[0].geometry.path[0][1] - 103) < 0.05);
assert.ok(widerVisual[0].geometry.path.every(point => Math.abs(point[1] - 103) < 0.05));

const twoLinerPiece = editedLinerPiece({
    liner_specs_json: JSON.stringify({
        width_cm: 0.6,
        liners: [
            { id: "liner_1", side: "edge_width_top", offset_cm: 0, start_cm: 0, length_cm: 0 },
            { id: "liner_2", side: "edge_width_bottom", offset_cm: 0, start_cm: 0, length_cm: 0 },
        ],
    }),
});
const twoVisual = linerApi.visualDisplayOverlays(twoLinerPiece);
assert.equal(twoVisual.length, 2);
const twoYs = twoVisual.map(item => item.geometry.path[0][1]).sort((a, b) => a - b);
assert.ok(Math.abs(twoYs[0] - 103) < 0.05);
assert.ok(Math.abs(twoYs[1] - 597) < 0.05);

const rotatedOuter = [[100, 100], [500, 100], [500, 600], [100, 600]].map(point => {
    const pivotX = 300;
    const pivotY = 350;
    const x = point[0] - pivotX;
    const y = point[1] - pivotY;
    return [pivotX - y, pivotY + x];
});
const rotatedVisual = linerApi.visualDisplayOverlays(editedLinerPiece({
    rotation_deg: 90,
    geometry: {
        schema_version: 1,
        unit: "mm",
        coordinate_space: "usable_sheet",
        outer: rotatedOuter,
        holes: [],
    },
}));
assert.equal(rotatedVisual.length, 1);
assert.ok(rotatedVisual[0].geometry.path.every(point => Math.abs(point[0] - 547) < 0.05));

const editedFrm = {
    doc: {
        name: "EDITED",
        kerf_mm: 8,
        liner_tool_diameter_mm: 8,
        pieces: [],
    },
};
for (const piece of [widerEdited, narrowerEdited, twoLinerPiece]) {
    const html = renderer.build(editedFrm, editedPlan(piece));
    const marks = html.match(/data-overlay-kind="liner"/g) || [];
    const expected = piece === twoLinerPiece ? 2 : 1;
    assert.equal(marks.length, expected, html);
    assert.match(html, /data-overlay-kind="liner"[^>]*stroke-dasharray="3 2.2"/);
    assert.doesNotMatch(html, /data-overlay-kind="liner"[^>]*d="[^"]*80 /);
}
const uploadedOnly = editedLinerPiece({
    extra_liner: 0,
    liner_reference_side: "",
    liner_width_cm: 0,
    overlays: [{
        kind: "liner",
        layer: "Liner",
        geometry: { path: [[120, 140], [400, 140]], closed: false },
    }],
});
const uploadedHtml = renderer.build(editedFrm, editedPlan(uploadedOnly));
assert.equal((uploadedHtml.match(/data-overlay-kind="liner"/g) || []).length, 1);
assert.equal(linerApi.visualDisplayOverlays(uploadedOnly).length, 0);

const linerPlan = {
    usable_board_width_cm: 122,
    usable_board_length_cm: 244,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    trim_cm: 0.5,
    kerf_mm: 5,
    sheets: [{
        sheet_no: 1,
        pieces: [{
            x: 5,
            y: 5,
            w: 40,
            h: 60,
            original_w: 40,
            original_h: 60,
            label: "1.1",
            piece_type: "Regular",
            rotated: false,
        }],
    }],
};
const linerFrm = {
    doc: {
        name: "26-00103",
        kerf_mm: 5,
        pieces: [{
            extra_liner: 1,
            liner_reference_side: "edge_width_top",
            liner_offset_cm: 0,
            liner_width_cm: 1.8,
            piece_type: "Regular",
            width_cm: 40,
            length_cm: 60,
        }],
    },
};
const linerHtml = renderer.build(linerFrm, linerPlan);
const linerPath = linerHtml.match(/data-overlay-kind="liner"[^>]*d="([^"]+)"/);
assert.ok(linerPath, linerHtml);
assert.equal((linerPath[1].match(/L/g) || []).length, 1);
assert.match(linerPath[1], /^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+$/);
assert.match(linerHtml, /data-overlay-kind="liner"[^>]*stroke-dasharray="3 2.2"/);
assert.doesNotMatch(linerHtml, /data-overlay-kind="liner"[^>]* Z"/);
assert.doesNotMatch(linerHtml, /data-liner-toolpath-error/);
assert.match(linerHtml, /<div class="dco-sheet-card"[\s\S]*data-overlay-kind="liner"/);
const linerYs = linerPath[1].match(/[\d.]+/g).filter((_, index) => index % 2 === 1).map(Number);
assert.equal(linerYs[0], linerYs[1]);
assert.ok(Math.abs(linerYs[0] - 1.5) < 0.05);

vm.runInContext(
    fs.readFileSync(
        path.resolve(__dirname, "../../public/js/door_cutting_order/drawing/door_cutting_order_machining_overlay.js"),
        "utf8"
    ),
    context,
    { filename: "door_cutting_order_machining_overlay.js" }
);

// Real persisted regression CP-2026-00092 / DCO 26-00112. Preview and DXF
// consume this same usable-sheet snapshot. Door 5.1 is inside the opening of
// rotated Glass door 1.1; the opening is void, not obstacle material.
const previewHost = nestedGlassRegressionSnapshot.sheets[0].pieces.find(piece => piece.label === "5.1");
const previewObstacles = fakeWindow.AlmdinaLinerGeometry.sheetObstaclesMm(
    nestedGlassRegressionSnapshot.sheets[0],
    Object.assign({}, previewHost)
);
assert.equal(previewObstacles.length, nestedGlassRegressionSnapshot.sheets[0].pieces.length - 1);
assert.equal(previewObstacles.some(obstacle => obstacle.diagnostic.pieceId === previewHost.id), false);
const previewGlassObstacle = previewObstacles.find(obstacle => obstacle.diagnostic.label === "1.1");
assert.equal(previewGlassObstacle.diagnostic.geometrySource, "placement_with_glass_hole");
assert.equal(previewGlassObstacle.holes.length, 1);

const previewFrm = {
    doc: {
        name: "26-00112",
        // Deliberately different: the frozen plan Kerf (3 mm) is authoritative.
        kerf_mm: 9,
        pieces: [
            {}, {}, {}, {},
            {
                // Deliberately different: a live order edit must not rewrite
                // the already-frozen plan path consumed by Preview and DXF.
                extra_liner: 1,
                liner_reference_side: "edge_width_bottom",
                liner_offset_cm: 1,
                liner_width_cm: 1.8,
                piece_type: "Regular",
                width_cm: 10,
                length_cm: 10,
            },
        ],
    },
};
for (const approvalStatus of ["Draft", "Approved"]) {
    const previewPlan = JSON.parse(JSON.stringify(nestedGlassRegressionSnapshot));
    previewPlan.approval_status = approvalStatus;
    previewPlan.saw_center_status = approvalStatus === "Approved" ? "Generated" : "Absent";
    const previewHtml = renderer.build(previewFrm, previewPlan);
    assert.match(previewHtml, /data-overlay-kind="liner"/);
    assert.doesNotMatch(previewHtml, /data-liner-toolpath-error="liner_extension_hits_piece"/);
    assert.doesNotMatch(previewHtml, /CUT_PATH/);
}

const trueCollisionPlan = JSON.parse(JSON.stringify(nestedGlassRegressionSnapshot));
const trueCollisionGlass = trueCollisionPlan.sheets[0].pieces.find(piece => piece.label === "1.1");
trueCollisionGlass.glass_hole_local_mm = [
    [100, 59], [939, 59], [939, 1939], [100, 1939],
];
rendererDiagnostics.length = 0;
const trueCollisionHtml = renderer.build(previewFrm, trueCollisionPlan);
assert.doesNotMatch(trueCollisionHtml, /data-liner-toolpath-error="liner_extension_hits_piece"/);
assert.match(trueCollisionHtml, /class="dco-addon-cutter-warning"/);
assert.ok(trueCollisionHtml.indexOf("dco-addon-cutter-warning") < trueCollisionHtml.indexOf('class="dco-sheet-card"'));
const trueCollisionDiagnostic = rendererDiagnostics
    .map(args => args[1])
    .find(item => item && item.host && item.host.label === "5.1"
        && item.neighbour && item.neighbour.label === "1.1");
assert.ok(trueCollisionDiagnostic);
assert.equal(trueCollisionDiagnostic.neighbour.geometrySource, "placement_with_glass_hole");
assert.equal(trueCollisionDiagnostic.cutterRadiusMm, 1.5);
assert.equal(JSON.stringify(trueCollisionDiagnostic.linerPathMm[0]), JSON.stringify([80.5, 492.5]));
assert.ok(Number.isFinite(trueCollisionDiagnostic.minimumDistanceMm));
assert.ok([
    "endpoint_in_material",
    "segment_crosses_material_boundary",
    "clearance_below_cutter_radius",
].includes(trueCollisionDiagnostic.rejectCondition));
assert.ok(Array.isArray(trueCollisionDiagnostic.linerPathMm));

const grooveHost = {
    id: "door-3",
    x: 0, y: 0, w: 40, h: 60, original_w: 40, original_h: 60,
    piece_type: "Regular", source_piece_no: 3, label: "3.1",
    extra_back_groove: 1,
    back_groove_reference_side: "edge_width_top",
    back_groove_offset_cm: 1,
    back_groove_width_cm: 0.8,
    back_groove_start_cm: 0,
    back_groove_length_cm: 0,
};
const grooveNeighbor = {
    id: "door-8",
    x: 10, y: -0.2, w: 16, h: 2.2, original_w: 16, original_h: 2.2,
    piece_type: "Regular", source_piece_no: 8, label: "8.1",
};
const groovePlan = {
    usable_board_width_cm: 122,
    usable_board_length_cm: 244,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    trim_cm: 0,
    kerf_mm: 5,
    rear_groove_tool_diameter_mm: 5,
    sheets: [{ sheet_no: 1, pieces: [grooveHost, grooveNeighbor] }],
};
const grooveFrm = { doc: { name: "GROOVE-EXT", kerf_mm: 5, pieces: [] } };
const grooveHtml = renderer.build(grooveFrm, groovePlan);
const grooveBanner = grooveHtml.indexOf("dco-addon-cutter-warning");
assert.ok(grooveBanner >= 0 && grooveBanner < grooveHtml.indexOf('class="dco-sheet-card"'));
assert.match(grooveHtml, /Affected doors 3:/);
assert.match(grooveHtml, /rear groove/);
assert.match(grooveHtml, /cutter extension overlaps another piece/);
assert.match(grooveHtml, /Move the doors apart along that edge/);
assert.doesNotMatch(grooveHtml, /data-liner-toolpath-error="liner_extension_hits_piece"/);
assert.equal((grooveHtml.match(/data-liner-toolpath-error="liner_extension_hits_piece"/g) || []).length, 0);
const clearedGroove = renderer.build(grooveFrm, {
    ...groovePlan,
    sheets: [{ sheet_no: 1, pieces: [grooveHost] }],
});
assert.doesNotMatch(clearedGroove, /dco-addon-cutter-warning/);
assert.doesNotMatch(clearedGroove, /data-liner-toolpath-error="liner_extension_hits_piece"/);

const symbolPlan = {
    usable_board_width_cm: 122,
    usable_board_length_cm: 244,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    trim_cm: 0,
    kerf_mm: 5,
    sheets: [{
        sheet_no: 1,
        pieces: [{
            x: 0,
            y: 0,
            w: 100,
            h: 80,
            original_w: 100,
            original_h: 80,
            label: "1.1",
            piece_type: "Regular",
            rotated: false,
        }],
    }],
};
const symbolFrm = {
    doc: {
        name: "26-SYMBOLS",
        kerf_mm: 5,
        pieces: [{
            extra_liner: 1,
            liner_reference_side: "edge_width_top",
            liner_offset_cm: 10,
            liner_width_cm: 1.8,
            liner_start_cm: 20,
            liner_length_cm: 30,
            extra_back_groove: 1,
            back_groove_reference_side: "edge_long_right",
            back_groove_offset_cm: 4,
            back_groove_width_cm: 0.5,
            back_groove_start_cm: 10,
            back_groove_length_cm: 25,
            extra_recessed_handle_cutout: 1,
            recessed_handle_reference_side: "edge_width_bottom",
            recessed_handle_offset_cm: 2,
            recessed_handle_width_cm: 1.5,
            recessed_handle_start_cm: 15,
            recessed_handle_length_cm: 20,
            piece_type: "Regular",
            width_cm: 100,
            length_cm: 80,
        }],
    },
};
const symbolHtml = renderer.build(symbolFrm, symbolPlan);
const linerSymbol = symbolHtml.match(/data-overlay-kind="liner"[^>]*d="([^"]+)"/);
const grooveSymbol = symbolHtml.match(/data-overlay-kind="back_groove"[^>]*d="([^"]+)"/);
const handleSymbol = symbolHtml.match(/<rect class="dco-extra-overlay-path dco-extra-overlay-handle"[^>]*>/);
assert.ok(linerSymbol);
assert.ok(grooveSymbol);
assert.ok(handleSymbol);
assert.match(symbolHtml, /data-overlay-kind="liner"[^>]*stroke="#1d6fbf"/);
assert.match(symbolHtml, /data-overlay-kind="back_groove"[^>]*stroke="#2a7d4f"/);
assert.match(symbolHtml, /data-overlay-kind="recessed_handle_cutout"[^>]*stroke="#c45c12"/);
assert.doesNotMatch(symbolHtml, /dco-liner-toolpath/);
function pathSpan(path) {
    const values = path.match(/-?[\d.]+/g).map(Number);
    const xs = values.filter((_, index) => index % 2 === 0);
    const ys = values.filter((_, index) => index % 2 === 1);
    return {
        dx: Math.max(...xs) - Math.min(...xs),
        dy: Math.max(...ys) - Math.min(...ys),
    };
}
const linerSpan = pathSpan(linerSymbol[1]);
assert.ok(Math.abs(linerSpan.dx - 30) < 0.2, linerSymbol[1]);
assert.ok(linerSpan.dy < 0.2);
const grooveSpan = pathSpan(grooveSymbol[1]);
assert.ok(Math.abs(grooveSpan.dy - 31.25) < 0.3, grooveSymbol[1]);
assert.ok(grooveSpan.dx < 0.2);
assert.match(handleSymbol[0], /width="20"/);
assert.doesNotMatch(handleSymbol[0], /width="100"/);
function handleRect(markup) {
    const tag = markup.match(/<rect class="dco-extra-overlay-path dco-extra-overlay-handle"[^>]*>/);
    assert.ok(tag);
    const read = (name) => Number(tag[0].match(new RegExp(`${name}="([^"]+)"`))[1]);
    return { x: read("x"), y: read("y"), w: read("width"), h: read("height") };
}
const drawnHandle = handleRect(symbolHtml);
assert.ok(Math.abs(drawnHandle.w - 20) < 0.05, drawnHandle.w);
assert.ok(Math.abs(drawnHandle.h - 1.875) < 0.05, drawnHandle.h);
function placedHandle(lengthCm, widthCm) {
    const nextPlan = JSON.parse(JSON.stringify(symbolPlan));
    const nextFrm = {
        doc: {
            ...symbolFrm.doc,
            pieces: [{
                ...symbolFrm.doc.pieces[0],
                recessed_handle_length_cm: lengthCm,
                recessed_handle_width_cm: widthCm,
            }],
        },
    };
    return handleRect(renderer.build(nextFrm, nextPlan));
}
const longHandle = placedHandle(32.9, 3.8);
const shortHandle = placedHandle(13.6, 3.8);
const narrowHandle = placedHandle(10.3, 0.4);
assert.ok(longHandle.w > shortHandle.w * 2, `${longHandle.w} vs ${shortHandle.w}`);
assert.ok(Math.abs(longHandle.h - shortHandle.h) < 0.05);
assert.ok(Math.abs(longHandle.w - 32.9) < 0.05, longHandle.w);
assert.ok(Math.abs(shortHandle.w - 13.6) < 0.05, shortHandle.w);
assert.ok(Math.abs(longHandle.h - 4.75) < 0.05, longHandle.h);
assert.ok(Math.abs(narrowHandle.h - 0.5) < 0.05, narrowHandle.h);
assert.ok(narrowHandle.h < 1.1);

const diagonalPlan = {
    ...symbolPlan,
    sheets: [{
        sheet_no: 1,
        pieces: [{
            x: 0,
            y: 0,
            w: 40,
            h: 60,
            original_w: 40,
            original_h: 60,
            label: "1.1",
            piece_type: "Clipped Corner",
            clipped_corner_position: "Top Right",
            clipped_corner_width_cm: 10,
            clipped_corner_length_cm: 16,
            rotated: false,
        }],
    }],
};
const diagonalFrm = {
    doc: {
        name: "26-DIAGONAL",
        kerf_mm: 5,
        pieces: [{
            extra_liner: 1,
            liner_reference_side: "edge_break_only",
            liner_offset_cm: 1,
            liner_width_cm: 0.8,
            liner_start_cm: 2,
            liner_length_cm: 4,
            piece_type: "Clipped Corner",
            clipped_corner_position: "Top Right",
            clipped_corner_width_cm: 10,
            clipped_corner_length_cm: 16,
            width_cm: 40,
            length_cm: 60,
        }],
    },
};
const diagonalHtml = renderer.build(diagonalFrm, diagonalPlan);
const diagonalPath = diagonalHtml.match(/data-overlay-kind="liner"[^>]*d="([^"]+)"/);
assert.ok(diagonalPath);
const diagonalSpan = pathSpan(diagonalPath[1]);
assert.ok(diagonalSpan.dx > 1 && diagonalSpan.dy > 1, diagonalPath[1]);

const marginPlan = {
    applied_trim_width_cm: 0,
    applied_trim_length_cm: 0,
    trim_cm: 0.5,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    sheets: [
        {
            sheet_no: 1,
            full_width_cm: 122,
            full_length_cm: 244,
            usable_width_cm: 122,
            usable_length_cm: 244,
            applied_trim_width_cm: 0,
            applied_trim_length_cm: 0,
            pieces: [{ x: 0, y: 0, w: 122, h: 244 }],
        },
        {
            sheet_no: 2,
            full_width_cm: 122,
            full_length_cm: 244,
            usable_width_cm: 121,
            usable_length_cm: 243,
            pieces: [
                { x: 0, y: 203, w: 40, h: 40 },
                { x: 40.3, y: 203, w: 40, h: 40 },
                { x: 80.6, y: 203, w: 40, h: 40 },
            ],
        },
    ],
};
assert.equal(
    JSON.stringify(renderer.originalEdges(marginPlan, marginPlan.sheets[0])),
    JSON.stringify(["right", "left", "top", "bottom"])
);
assert.equal(JSON.stringify(renderer.originalEdges(marginPlan, marginPlan.sheets[1])), "[]");
assert.equal(JSON.stringify(renderer.physicalMarginsMm(marginPlan, marginPlan.sheets[1])), JSON.stringify({
    left: 5,
    right: 9,
    top: 2035,
    bottom: 5,
}));
const marginHtml = renderer.build({ doc: { name: "26-00107" } }, marginPlan);
const trimWidths = [...marginHtml.matchAll(/data-trim-width-cm="([^"]+)"/g)].map(match => match[1]);
assert.deepEqual(trimWidths, ["0", "0.5"]);

const nestedGlassPlan = {
    usable_board_width_cm: 100,
    usable_board_length_cm: 100,
    full_board_width_cm: 100,
    full_board_length_cm: 100,
    kerf_cm: 0.3,
    trim_cm: 0,
    sheets: [{
        sheet_no: 1,
        // Adversarial order: guests before hosts must still paint above openings.
        pieces: [
            {
                id: 3,
                label: "3.1",
                x: 12,
                y: 12,
                w: 10,
                h: 10,
                original_w: 10,
                original_h: 10,
                piece_type: "Regular",
                glass_host_piece_id: 2,
            },
            {
                id: 2,
                label: "2.1",
                x: 6,
                y: 6,
                w: 30,
                h: 30,
                original_w: 30,
                original_h: 30,
                piece_type: "Glass",
                glass_margin_mm: 50,
                glass_hole_local_mm: [[50, 50], [250, 50], [250, 250], [50, 250]],
                glass_host_piece_id: 1,
            },
            {
                id: 4,
                label: "4.1",
                x: 18,
                y: 8,
                w: 8,
                h: 8,
                original_w: 8,
                original_h: 8,
                piece_type: "Regular",
                glass_host_piece_id: 1,
            },
            {
                id: 1,
                label: "1.1",
                x: 0,
                y: 0,
                w: 50,
                h: 50,
                original_w: 50,
                original_h: 50,
                piece_type: "Glass",
                glass_margin_mm: 50,
                glass_hole_local_mm: [[50, 50], [450, 50], [450, 450], [50, 450]],
            },
        ],
    }],
};
const nestedHtml = renderer.build({ doc: { name: "DCO-NEST-PREVIEW" } }, nestedGlassPlan);
assert.equal((nestedHtml.match(/data-piece-type="Glass"/g) || []).length, 2);
assert.equal((nestedHtml.match(/data-piece-type="Regular"/g) || []).length, 2);
assert.match(nestedHtml, /data-glass-host="2"/);
assert.match(nestedHtml, /data-glass-host="1"/);
assert.match(nestedHtml, /data-nest-depth="0"/);
assert.match(nestedHtml, /data-nest-depth="1"/);
assert.match(nestedHtml, /data-nest-depth="2"/);
assert.match(nestedHtml, /z-index:2;/);
assert.match(nestedHtml, /z-index:3;/);
assert.match(nestedHtml, /z-index:4;/);
assert.match(nestedHtml, /fill-rule="evenodd"/);
assert.match(nestedHtml, /dco-vector-piece/);
assert.match(nestedHtml, /dco-piece-number/);
assert.equal((nestedHtml.match(/dco-shaped-piece-outline/g) || []).length, 2);
assert.doesNotMatch(nestedHtml, /undefined/);

const nestedPrintRoot = renderer.build({ doc: { name: "DCO-NEST-PRINT" } }, nestedGlassPlan);
assert.match(nestedPrintRoot, /data-glass-host="1"/);
assert.match(nestedPrintRoot, /data-nest-depth="2"/);
assert.equal((nestedPrintRoot.match(/data-piece-type="/g) || []).length, 4);

console.log("Cutting-plan renderer simulation passed");

// Trim and cosmetic borders must not add manufacturing gaps to the coordinates.
{
    const physical = {
        full_board_width_cm: 102, full_board_length_cm: 102,
        usable_board_width_cm: 100, usable_board_length_cm: 100,
        applied_trim_width_cm: 1, applied_trim_length_cm: 1, trim_cm: 1, kerf_cm: .3,
        sheets: [{ sheet_no: 1, pieces: [
            { id: 1, label: "1.1", x: 0, y: 0, w: 20, h: 100, piece_type: "Regular" },
            { id: 2, label: "1.2", x: 20.3, y: 0, w: 20, h: 100, piece_type: "Regular" },
        ] }],
    };
    const before = JSON.stringify(physical);
    const html = renderer.build({ doc: { pieces: [] } }, physical);
    assert.match(html, /left:20.3%;top:0%;width:20%;height:100%/);
    assert.match(html, /left:0%;top:0%;width:20%;height:100%/);
    assert.match(html, /box-sizing:border-box/);
    assert.equal(JSON.stringify(physical), before);
}

function linerSpecs(face) {
    const body = {
        width_cm: 1.5,
        liners: [
            { id: "liner_1", side: "edge_width_top", offset_cm: 2, start_cm: 0, length_cm: 40 },
        ],
    };
    if (face) body.face = face;
    return JSON.stringify(body);
}

function planPiece(label, face, extra) {
    return Object.assign({
        id: label,
        label,
        source_piece_no: Number(String(label).split(".")[0]),
        x: 0,
        y: 0,
        w: 40,
        h: 60,
        original_w: 40,
        original_h: 60,
        piece_type: "Regular",
        rotated: false,
        extra_liner: face === undefined ? 0 : 1,
        liner_reference_side: face === undefined ? "" : "edge_width_top",
        liner_offset_cm: face === undefined ? 0 : 2,
        liner_width_cm: face === undefined ? 0 : 1.5,
        liner_start_cm: 0,
        liner_length_cm: face === undefined ? 0 : 40,
        liner_specs_json: face === undefined ? "" : linerSpecs(face),
    }, extra || {});
}

function pieceBlocks(html) {
    return html.split('<div class="dco-piece ').slice(1);
}

const facePlan = {
    usable_board_width_cm: 122,
    usable_board_length_cm: 244,
    full_board_width_cm: 122,
    full_board_length_cm: 244,
    kerf_cm: 0.3,
    sheets: [{
        sheet_no: 1,
        pieces: [
            planPiece("1.1", "back", { x: 0 }),
            planPiece("2.1", "front", { x: 40, original_w: 30, original_h: 50, w: 30, h: 50 }),
            planPiece("3.1", null, { x: 70, original_w: 20, original_h: 40, w: 20, h: 40 }),
            planPiece("4.1", undefined, { x: 90, original_w: 15, original_h: 25, w: 15, h: 25 }),
        ],
    }],
};
const faceHtml = renderer.build({
    doc: {
        pieces: [
            { width_cm: 40, length_cm: 60 },
            { width_cm: 30, length_cm: 50 },
            { width_cm: 20, length_cm: 40 },
            { width_cm: 15, length_cm: 25 },
        ],
    },
}, facePlan);
const faceBlocks = pieceBlocks(faceHtml);
assert.equal(faceBlocks.length, 4);
assert.match(faceBlocks[0], /data-liner-face="back"/);
assert.match(faceBlocks[0], /Liner on the back/);
assert.match(faceBlocks[0], /40\*60/);
assert.match(faceBlocks[0], /<span class="dco-piece-size">40\*60<\/span>[\s\S]*dco-piece-back-liner-line/);
const badgeStyle = /class="dco-piece-back-liner(?:\s[^"]*)?"[^>]*style="([^"]*)"/;
const englishBadge = faceBlocks[0].match(badgeStyle);
assert.ok(englishBadge, "back-liner badge style");
assert.match(englishBadge[1], /display:inline-block/);
assert.match(englishBadge[1], /width:auto/);
assert.match(englishBadge[1], /max-width:100%/);
assert.match(englishBadge[1], /background:#1d4ed8/);
assert.match(englishBadge[1], /color:#fff/);
assert.match(englishBadge[1], /border-radius:999px/);
assert.match(englishBadge[1], /text-overflow:ellipsis/);
assert.doesNotMatch(englishBadge[1], /(?:^|;)width:100%/);
assert.doesNotMatch(englishBadge[1], /(?:^|;)width:\d/);
assert.doesNotMatch(faceBlocks[1], /Liner on the back/);
assert.doesNotMatch(faceBlocks[1], /data-liner-face="back"/);
assert.match(faceBlocks[1], /30\*50/);
assert.doesNotMatch(faceBlocks[2], /Liner on the back/);
assert.doesNotMatch(faceBlocks[3], /Liner on the back/);
assert.equal((faceHtml.match(/data-liner-face="back"/g) || []).length, 1);
assert.match(faceHtml, /data-overlay-kind="liner"/);

const rotatedBack = renderer.build({ doc: { pieces: [{ width_cm: 40, length_cm: 60 }] } }, {
    ...facePlan,
    sheets: [{
        sheet_no: 1,
        pieces: [planPiece("1.1", "back", { rotated: true, w: 60, h: 40 })],
    }],
});
const rotatedBlock = pieceBlocks(rotatedBack)[0];
assert.match(rotatedBlock, /data-liner-face="back"/);
assert.match(rotatedBlock, /width:49\.18032786885246%|width:49\.18/);
assert.match(rotatedBlock, /dco-piece-back-liner/);

const smallBack = renderer.build({ doc: { pieces: [{ width_cm: 8, length_cm: 8 }] } }, {
    ...facePlan,
    sheets: [{
        sheet_no: 1,
        pieces: [planPiece("1.1", "back", { w: 8, h: 8, original_w: 8, original_h: 8 })],
    }],
});
assert.match(pieceBlocks(smallBack)[0], /dco-piece-back-liner is-compact/);
assert.match(pieceBlocks(smallBack)[0], /font-size:7px/);
assert.match(pieceBlocks(smallBack)[0], /overflow:hidden/);

const legacySnapshot = renderer.build({
    doc: {
        pieces: [{
            width_cm: 40,
            length_cm: 60,
            extra_liner: 1,
            liner_reference_side: "edge_width_top",
            liner_offset_cm: 2,
            liner_width_cm: 1.5,
            liner_start_cm: 0,
            liner_length_cm: 40,
            liner_specs_json: linerSpecs("back"),
        }],
    },
}, {
    ...facePlan,
    sheets: [{
        sheet_no: 1,
        pieces: [{
            id: 1,
            label: "1.1",
            x: 0,
            y: 0,
            w: 40,
            h: 60,
            original_w: 40,
            original_h: 60,
            piece_type: "Regular",
        }],
    }],
});
assert.match(pieceBlocks(legacySnapshot)[0], /Liner on the back/);

const printStyles = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"),
    "utf8"
);
assert.match(printStyles, /\.dco-piece-back-liner-line \{[\s\S]*display: block !important;[\s\S]*text-align: center !important;/);
assert.match(printStyles, /\.dco-piece-back-liner \{[\s\S]*display: inline-block !important;[\s\S]*width: auto !important;[\s\S]*border: 0\.6pt solid #111 !important;[\s\S]*color: #111 !important;[\s\S]*text-overflow: ellipsis !important;/);

fakeWindow.AlmdinaLocale = {
    translate(message) {
        return message === "Liner on the back" ? "لاينر من الخلف" : message;
    },
};
const arabicBadgeHtml = renderer.build({
    doc: { pieces: [{ width_cm: 40, length_cm: 60 }] },
}, {
    ...facePlan,
    sheets: [{ sheet_no: 1, pieces: [planPiece("1.1", "back")] }],
});
const arabicBlock = pieceBlocks(arabicBadgeHtml)[0];
assert.match(arabicBlock, /لاينر من الخلف/);
assert.doesNotMatch(arabicBlock, /Liner on the back/);
const arabicBadge = arabicBlock.match(badgeStyle);
assert.ok(arabicBadge);
assert.match(arabicBadge[1], /width:auto/);
assert.equal(arabicBadge[1].includes("width:"), englishBadge[1].includes("width:auto"));
fakeWindow.AlmdinaLocale = {
    translate(message) {
        return message === "Liner on the back" ? "Back liner note for a much longer label" : message;
    },
};
const longBadgeHtml = renderer.build({
    doc: { pieces: [{ width_cm: 40, length_cm: 60 }] },
}, {
    ...facePlan,
    sheets: [{ sheet_no: 1, pieces: [planPiece("1.1", "back")] }],
});
const longBadge = pieceBlocks(longBadgeHtml)[0].match(badgeStyle);
assert.ok(longBadge);
assert.equal(longBadge[1], arabicBadge[1]);
assert.match(pieceBlocks(longBadgeHtml)[0], /Back liner note for a much longer label/);
assert.doesNotMatch(longBadge[1], /width:\d+px/);
delete fakeWindow.AlmdinaLocale;
const presenter = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_board_presenter.js"),
    "utf8"
);
assert.match(presenter, /cloneNode\(true\)/);
const catalog = fs.readFileSync(path.resolve(__dirname, "../../translations/ar.csv"), "utf8");
assert.match(catalog, /^Liner on the back,لاينر من الخلف$/m);
assert.match(catalog, /^Liner face,اللاينر على الوجه$/m);
assert.match(catalog, /^Front face,الوجه الأمامي$/m);
assert.match(catalog, /^Back face,الوجه الخلفي$/m);
assert.match(catalog, /^Warning:,تنبيه:$/m);
assert.match(
    catalog,
    /^"\{0\} pieces were not placed on the boards\. Review the measurements, the board size, or the rotation allowance\.",توجد \{0\} قطعة لم تدخل ضمن الألواح\. راجع المقاسات أو مقاس اللوح أو سماحية التدوير\.$/m
);

assert.doesNotMatch(html, /dco-unplaced-pieces-warning/);
assert.doesNotMatch(html, /pieces were not placed on the boards/);

function planWithUnplaced(count) {
    return {
        ...plan,
        sheets: [plan.sheets[0], { ...plan.sheets[0], sheet_no: 2 }],
        unplaced: Array.from({ length: count }, (_, index) => ({
            id: 900 + index,
            label: String(index + 1),
        })),
    };
}

function warningTag(markup) {
    const match = markup.match(/<div class="dco-unplaced-pieces-warning"[^>]*>/);
    assert.ok(match, "unplaced warning must render as one element");
    return match[0];
}

const singleUnplacedHtml = renderer.build(frm, planWithUnplaced(1));
assert.equal((singleUnplacedHtml.match(/dco-unplaced-pieces-warning/g) || []).length, 1);
assert.match(singleUnplacedHtml, /1 pieces were not placed on the boards\. Review the measurements, the board size, or the rotation allowance\./);
assert.match(warningTag(singleUnplacedHtml), /border:1px solid #d9534f;background:#fff5f5;color:#a94442;padding:8px;border-radius:8px/);
assert.match(warningTag(singleUnplacedHtml), /width:100%;box-sizing:border-box/);
const warningIndex = singleUnplacedHtml.indexOf("dco-unplaced-pieces-warning");
const firstBoardIndex = singleUnplacedHtml.indexOf('class="dco-sheet-card"');
const secondBoardIndex = singleUnplacedHtml.indexOf('class="dco-sheet-card"', firstBoardIndex + 1);
assert.ok(warningIndex > singleUnplacedHtml.indexOf("dco-plan-method-line"));
assert.ok(warningIndex < firstBoardIndex);
assert.ok(firstBoardIndex < secondBoardIndex);
assert.equal(singleUnplacedHtml.indexOf("dco-unplaced-pieces-warning", warningIndex + 1), -1);

fakeWindow.AlmdinaLocale = {
    direction: () => "rtl",
    translate(message, values) {
        if (message === "Warning:") return "تنبيه:";
        if (message === "{0} pieces were not placed on the boards. Review the measurements, the board size, or the rotation allowance.") {
            return `توجد ${values[0]} قطعة لم تدخل ضمن الألواح. راجع المقاسات أو مقاس اللوح أو سماحية التدوير.`;
        }
        return message;
    },
};
const rtlWarningHtml = renderer.build(frm, planWithUnplaced(3));
assert.match(warningTag(rtlWarningHtml), /dir="rtl"/);
assert.match(rtlWarningHtml, /توجد 3 قطعة لم تدخل ضمن الألواح\. راجع المقاسات أو مقاس اللوح أو سماحية التدوير\./);
assert.doesNotMatch(rtlWarningHtml, /3 pieces were not placed/);
assert.equal((rtlWarningHtml.match(/dco-unplaced-pieces-warning/g) || []).length, 1);

fakeWindow.AlmdinaLocale = {
    direction: () => "ltr",
    translate(message, values) {
        let output = String(message);
        if (Array.isArray(values)) {
            values.forEach((value, index) => {
                output = output.split("{" + index + "}").join(String(value));
            });
        }
        return output;
    },
};
const ltrWarningHtml = renderer.build(frm, planWithUnplaced(2));
assert.match(warningTag(ltrWarningHtml), /dir="ltr"/);
assert.match(ltrWarningHtml, /2 pieces were not placed on the boards/);
assert.equal(ltrWarningHtml.indexOf("dco-unplaced-pieces-warning") < ltrWarningHtml.indexOf('class="dco-sheet-card"'), true);
delete fakeWindow.AlmdinaLocale;

function addonPlan(pieces) {
    return {
        ...plan,
        kerf_mm: 4,
        liner_tool_diameter_mm: 8,
        handle_recess_tool_diameter_mm: 8,
        rear_groove_tool_diameter_mm: 8,
        sheets: [{ sheet_no: 1, pieces }, { sheet_no: 2, pieces: [] }],
    };
}
const wideLiner = {
    x: 0, y: 0, w: 40, h: 80, original_w: 40, original_h: 80,
    piece_type: "Regular", source_piece_no: 4, label: "4.1",
    extra_liner: 1, liner_reference_side: "edge_width_top",
    liner_offset_cm: 0, liner_width_cm: 0.5,
};
const wideHandle = {
    ...wideLiner, source_piece_no: 9, label: "9.1", extra_liner: 0,
    extra_recessed_handle_cutout: 1,
    recessed_handle_reference_side: "edge_width_bottom",
    recessed_handle_width_cm: 0.4,
};
const bannerHtml = renderer.build(frm, addonPlan([
    wideLiner,
    { ...wideLiner, source_piece_no: 10, label: "10.1" },
    wideHandle,
]));
const bannerAt = bannerHtml.indexOf("dco-addon-cutter-warning");
const boardAt = bannerHtml.indexOf('class="dco-sheet-card"');
assert.ok(bannerAt >= 0 && bannerAt < boardAt);
assert.equal((bannerHtml.match(/class="dco-addon-cutter-warning"/g) || []).length, 1);
assert.doesNotMatch(bannerHtml, /data-liner-toolpath-error="liner_narrower_than_cutter"/);
assert.match(bannerHtml, /Affected doors 4, 10:/);
assert.match(bannerHtml, /Affected doors 9:/);
assert.equal((bannerHtml.match(/Affected doors 4, 10:/g) || []).length, 1);
assert.match(bannerHtml, /5 mm/);
assert.match(bannerHtml, /4 mm/);
assert.match(bannerHtml, /8 mm/);
assert.match(bannerHtml, /Choose a cutter whose diameter is less than or equal to the add-on width/);
const fitting = renderer.build(frm, addonPlan([{
    ...wideLiner, liner_width_cm: 1.8,
}]));
assert.doesNotMatch(fitting, /dco-addon-cutter-warning/);
fakeWindow.AlmdinaLocale = {
    direction: () => "rtl",
    translate(message, values) {
        const arabic = {
            "Warning:": "تنبيه:",
            "Manufacturing error": "خطأ تصنيع",
            "A cutter is wider than an add-on path, so the cutting plan cannot be calculated or approved.": "ريشة القص أعرض من مسار إضافة، لذلك لا يمكن حساب خطة القص ولا اعتمادها.",
            "liner": "لاينر",
            "plunge handle": "مسكة الغطس",
            "Affected doors {0}: the {1} is {2} mm wide and its cutter is {3} mm. The cutter is wider than the add-on, so the cutting plan cannot be calculated or approved.": "الدرف المتأثرة {0}: عرض {1} {2} مم وقطر ريشتها {3} مم.",
            "Choose a cutter whose diameter is less than or equal to the add-on width, or increase the add-on width, then calculate again. Values are not changed automatically.": "اختر ريشة لا تتجاوز عرض الإضافة.",
        };
        let text = arabic[message] || String(message);
        if (Array.isArray(values)) values.forEach((value, index) => {
            text = text.split("{" + index + "}").join(String(value));
        });
        return text;
    },
};
const arabicBanner = renderer.build(frm, addonPlan([wideLiner]));
assert.match(arabicBanner, /dir="rtl"/);
assert.match(arabicBanner, /خطأ تصنيع/);
assert.match(arabicBanner, /الدرف المتأثرة 4: عرض لاينر 5 مم/);
const escapedBanner = renderer.addonCutterBanner([{
    door_no: "<img src=x onerror=alert(1)>",
    kind: "liner",
    width_mm: 5,
    diameter_mm: 8,
    code: "liner_narrower_than_cutter",
}]);
assert.doesNotMatch(escapedBanner, /<img/);
assert.match(escapedBanner, /&lt;img/);
const fallbackMessage = renderer.addonCutterMessage([
    { door_no: 4, kind: "liner", width_mm: 5, diameter_mm: 8, code: "liner_narrower_than_cutter" },
    { door_no: 10, kind: "liner", width_mm: 5, diameter_mm: 8, code: "liner_narrower_than_cutter" },
]);
assert.match(fallbackMessage, /الدرف المتأثرة 4, 10: عرض لاينر 5 مم/);
assert.match(fallbackMessage, /No new cutting plan was saved\./);
delete fakeWindow.AlmdinaLocale;
const styles = fs.readFileSync(
    path.resolve(__dirname, "../../public/js/door_cutting_order/cutting_plan/door_cutting_order_plan_content_styles.js"),
    "utf8"
);
assert.match(styles, /\[data-theme="light"\] \[data-fieldname="cutting_plan_html"\] \.dco-addon-cutter-warning/);
assert.match(styles, /\[data-theme="dark"\] \[data-fieldname="cutting_plan_html"\] \.dco-addon-cutter-warning/);
assert.match(styles, /#fff5f5/);
assert.match(styles, /--alm-status-danger-fg/);
assert.match(
    styles,
    /\[data-fieldname="cutting_plan_html"\] \.dco-drawing-guide__card \{[^}]*flex-direction:row !important;[^}]*align-items:center !important;/
);
assert.match(
    styles,
    /\[data-fieldname="cutting_plan_html"\] \.dco-drawing-guide__title \{[^}]*font-weight:800 !important;/
);
assert.match(
    styles,
    /\[data-fieldname="cutting_plan_html"\] \.dco-extra-addon-legend-item \{[^}]*white-space:nowrap !important;/
);
assert.doesNotMatch(styles, /\.dco-special-raw-coverage\.is-complete/);
assert.match(
    styles,
    /\[data-fieldname="cutting_plan_html"\] \.dco-plan-workspace-coverage-slot:empty \{[^}]*display:\s*none !important;/
);

function specialCoverageHtml(summary, unplaced) {
    const coveragePlan = {
        usable_board_width_cm: 100,
        usable_board_length_cm: 100,
        full_board_width_cm: 100,
        full_board_length_cm: 100,
        used_area_m2: 0,
        total_board_area_m2: 1,
        waste_area_m2: 1,
        method_label: "Auto Pro",
        special_shape_raw_summary: summary,
        sheets: [{ sheet_no: 1, resource_kind: "FULL_BOARD", pieces: [] }],
        unplaced: unplaced || [],
    };
    const coverageFrm = {
        doc: {
            name: "DCO-COVERAGE",
            pieces: [{
                piece_type: "Special",
                qty: summary.requested,
                width_cm: 40,
                length_cm: 60,
            }],
        },
    };
    return renderer.build(coverageFrm, coveragePlan);
}

const completeCoverage = specialCoverageHtml({ requested: 4, placed: 4, complete: true });
assert.doesNotMatch(completeCoverage, /All special doors were placed in the cutting plan/);
assert.doesNotMatch(completeCoverage, /dco-special-raw-coverage/);
assert.doesNotMatch(completeCoverage, /is-complete/);

const countedComplete = specialCoverageHtml({ requested: 2, placed: 2 });
assert.doesNotMatch(countedComplete, /dco-special-raw-coverage/);

const incompleteCoverage = specialCoverageHtml(
    { requested: 4, placed: 1, complete: false },
    [{ label: "unplaced" }]
);
assert.match(incompleteCoverage, /dco-special-raw-coverage is-incomplete/);
assert.match(incompleteCoverage, /Warning: only/);
assert.match(incompleteCoverage, /1 of 4/);
assert.match(incompleteCoverage, /special doors were placed in the cutting plan/);
assert.match(incompleteCoverage, /dco-unplaced-pieces-warning/);
assert.doesNotMatch(incompleteCoverage, /All special doors were placed in the cutting plan/);
