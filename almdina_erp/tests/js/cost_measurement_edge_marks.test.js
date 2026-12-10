"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");
const presenterSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/costing/door_cutting_order_cost_presenter.js"),
    "utf8"
);
const displaySource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js"),
    "utf8"
);
const printSource = fs.readFileSync(
    path.join(root, "almdina_erp/infrastructure/printing/measurements_print_document.py"),
    "utf8"
);
const planSource = fs.readFileSync(
    path.join(root, "public/js/door_cutting_order/cutting_plan/door_cutting_order_cutting_plan_renderer.js"),
    "utf8"
);

function loadCost(display) {
    const installed = [];
    const sandbox = {
        window: {},
        document: {
            getElementById: () => null,
            createElement() { return { id: "", textContent: "" }; },
            head: {
                appendChild(node) { installed.push(String(node.textContent || "")); },
            },
            documentElement: { getAttribute: () => "rtl" },
        },
        frappe: { utils: { escape_html: (value) => String(value ?? "") } },
    };
    sandbox.window = sandbox;
    if (display) sandbox.window.AlmdinaEdgeDisplay = display;
    sandbox.window.AlmdinaPermissions = {
        can: () => true,
        canDocument: () => true,
    };
    vm.runInNewContext(presenterSource, sandbox, { filename: "door_cutting_order_cost_presenter.js" });
    return { cost: sandbox.window.AlmdinaOrderCostUX, installed };
}

function loadDisplay() {
    const sandbox = { window: {} };
    sandbox.window = sandbox;
    vm.runInNewContext(displaySource, sandbox, { filename: "door_cutting_order_edge_display.js" });
    return sandbox.window.AlmdinaEdgeDisplay;
}

function piece(overrides) {
    return {
        name: "piece-1",
        piece_type: "Regular",
        width_cm: 50,
        length_cm: 70,
        qty: 1,
        edge_type: "2cm Gold",
        edge_width_top: 0,
        edge_width_bottom: 0,
        edge_long_right: 0,
        edge_long_left: 0,
        edge_width_top_type_override: "",
        edge_width_bottom_type_override: "",
        edge_long_right_type_override: "",
        edge_long_left_type_override: "",
        ...overrides,
    };
}

function renderRow(source, display) {
    const loaded = loadCost(display);
    const cost = loaded.cost;
    let html = "";
    const frm = {
        doc: {
            pieces: [source],
            default_edge_type: "2cm Gold",
        },
        fields_dict: {
            order_cost_invoice_html: {
                $wrapper: {
                    empty() { html = ""; },
                    html(value) { html = value; },
                    find() { return { on() {} }; },
                },
            },
        },
    };
    assert.equal(cost.render(frm), true);
    const width = html.split('data-edge-marks="')[1];
    const length = html.split('data-edge-marks="')[2];
    return {
        width: states(width),
        length: states(length),
        sheet: loaded.installed.join("\n"),
    };
}

function states(fragment) {
    const body = String(fragment || "").split("</span></span>")[0];
    return [...body.matchAll(/dco-cost-dimension-edge-line( is-custom-edge)?/g)]
        .map((match) => (match[1] ? "custom" : "default"));
}

const display = loadDisplay();
const cases = [
    ["Regular", null],
    ["Special", null],
    ["Clipped Corner", null],
    ["L-Shaped Corner", null],
    ["Glass", null],
    ["Regular", display],
];

for (const [pieceType, activeDisplay] of cases) {
    const oneDefault = renderRow(piece({
        piece_type: pieceType,
        edge_width_top: 1,
    }), activeDisplay);
    assert.deepEqual(oneDefault.width, ["default"], pieceType);
    assert.deepEqual(oneDefault.length, []);

    const twoDefault = renderRow(piece({
        piece_type: pieceType,
        edge_width_top: 1,
        edge_width_bottom: 1,
    }), activeDisplay);
    assert.deepEqual(twoDefault.width, ["default", "default"], pieceType);

    const oneCustom = renderRow(piece({
        piece_type: pieceType,
        edge_long_right: 1,
        edge_long_right_type_override: "1cm Blue",
    }), activeDisplay);
    assert.deepEqual(oneCustom.length, ["custom"], pieceType);
    assert.deepEqual(oneCustom.width, []);

    const twoCustom = renderRow(piece({
        piece_type: pieceType,
        edge_long_right: 1,
        edge_long_left: 1,
        edge_long_right_type_override: "1cm Blue",
        edge_long_left_type_override: "1cm Blue",
    }), activeDisplay);
    assert.deepEqual(twoCustom.length, ["custom", "custom"], pieceType);

    const mixed = renderRow(piece({
        piece_type: pieceType,
        edge_width_top: 1,
        edge_width_bottom: 1,
        edge_width_bottom_type_override: "1cm Blue",
    }), activeDisplay);
    assert.deepEqual(mixed.width, ["default", "custom"], pieceType);

    const sameName = renderRow(piece({
        piece_type: pieceType,
        edge_width_top: 1,
        edge_width_top_type_override: "2cm Gold",
    }), activeDisplay);
    assert.deepEqual(sameName.width, ["custom"], pieceType);

    const none = renderRow(piece({ piece_type: pieceType }), activeDisplay);
    assert.deepEqual(none.width, [], pieceType);
    assert.deepEqual(none.length, [], pieceType);
    assert.match(none.sheet, /\.dco-cost-dimension b\{font-size:12px;font-weight:900\}/);
    assert.match(none.sheet, /width:1\.65rem;height:1\.5px;border-radius:999px;background:#d00000/);
    assert.match(none.sheet, /\.dco-cost-dimension-edge-line\.is-custom-edge\{background:#2563eb\}/);
    assert.match(none.sheet, /gap:2px/);
    assert.doesNotMatch(none.sheet, /\[data-theme="dark"\] \.dco-cost-dimension-edge-line/);
}

assert.equal(display.EDGE_BAND_DEFAULT_COLOR, "#d00000");
assert.equal(display.EDGE_BAND_CUSTOM_COLOR, "#2563eb");
assert.match(planSource, /const EDGE_BAND_DEFAULT_COLOR = "#d00000"/);
assert.match(printSource, /\.dimension-edge-line\{[^}]*background:#d00000/);
assert.match(printSource, /\.dimension-edge-line\.is-custom-edge\{background:#2563eb\}/);
assert.doesNotMatch(presenterSource, /background:var\(--alm-primary,#172033\)\}/);
assert.doesNotMatch(presenterSource, /\[data-theme="dark"\] \.dco-cost-dimension-edge-line/);
