"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function loadEditor() {
    const files = [
        "public/js/door_cutting_order/drawing/door_cutting_order_clipped_corner_ux.js",
        "public/js/board_editor/history.js",
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/snap_geometry.js",
        "public/js/board_editor/rotation_geometry.js",
        "public/js/door_cutting_order/cutting_plan/door_cutting_order_edge_display.js",
        "public/js/board_editor/plan_display_style.js",
        "public/js/board_editor/plan_edge_marks.js",
        "public/js/board_editor/position_geometry.js",
        "public/js/board_editor/alignment_geometry.js",
        "public/js/board_editor/store.js",
        "public/js/board_editor/canvas_renderer.js",
        "public/js/board_editor/sidebar_renderer.js",
    ];
    const context = {
        frappe: {
            utils: {
                escape_html: (value) => String(value),
                icon: (name) => `<svg><use href="#icon-${name}"></use></svg>`,
            },
            ui: { form: { on() {} } },
        },
        __: (message, replace) => {
            if (!Array.isArray(replace) || !replace.length) return message;
            return replace.reduce(
                (text, value, index) => text.replace(`{${index}}`, String(value)),
                message
            );
        },
        document: {
            createElementNS: () => ({
                setAttribute() {},
                style: {},
                appendChild() {},
            }),
        },
        console,
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    files.forEach((relative) => {
        vm.runInContext(fs.readFileSync(path.join(root, relative), "utf8"), context);
    });
    return context.window.AlmdinaBoardEditor;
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
            if (sel === ".abe-layers-scroll" || sel === ".abe-tree-scroll") {
                return { scrollTop: 0 };
            }
            if (sel === "[data-abe-position-bar]") {
                if (!this.__html.includes("data-abe-position-bar")) return null;
                return { querySelectorAll: () => [], querySelector: () => null };
            }
            return {
                onclick: null,
                addEventListener() {},
                querySelector() { return null; },
                querySelectorAll() { return []; },
                appendChild() {},
                classList: { add() {}, remove() {}, contains() { return false; } },
                style: {},
                getBoundingClientRect() {
                    return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 };
                },
            };
        },
        querySelectorAll() { return []; },
        addEventListener() {},
        closest() { return null; },
    };
}

const {
    SessionDocument,
    History,
    createStore,
    CanvasRenderer,
    SidebarRenderer,
} = loadEditor();

const projection = {
    board: { usable_width_cm: 122, usable_length_cm: 244 },
    layers: [
        { match_key: "CUT_PATH", original_name: "CUT_PATH", aci_color: 1, content_state: "projected" },
        { match_key: "GEOMETRY", original_name: "GEOMETRY", aci_color: 7, content_state: "projected" },
        { match_key: "TEXT", original_name: "TEXT", aci_color: 5, content_state: "empty" },
    ],
    sheets: [{
        sheet_no: 1,
        resource_kind: "FULL_BOARD",
        pieces: [{ piece_id: 1, piece_instance_id: "pi-1", label: "1.1", sheet_no: 1 }],
        hosting: { roots: [{ piece_id: 1, piece_key: "instance:pi-1", label: "1.1", guests: [] }] },
    }],
    pieces: [{
        piece_id: 1,
        piece_instance_id: "pi-1",
        label: "1.1",
        sheet_no: 1,
        placement_cm: { x: 5, y: 5, w: 20, h: 30, rotated: false },
        fill_role: "regular",
    }],
    elements: [
        {
            element_id: "sheet:1:outline",
            kind: "sheet_outline",
            layer_match_key: "SHEET_OUTLINE",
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
            element_id: "sheet:1:piece:1:placement",
            kind: "placement_rect",
            layer_match_key: "GEOMETRY",
            layer_original_name: "GEOMETRY",
            sheet_no: 1,
            piece_id: 1,
            piece_instance_id: "pi-1",
            payload: {
                placement_cm: { x: 5, y: 5, w: 20, h: 30, rotated: false },
                fill_role: "regular",
                geometry_source: "placement_rect",
            },
        },
        {
            element_id: "reference:entity:16:idx:0",
            kind: "reference",
            layer_match_key: "CUT_PATH",
            layer_original_name: "CUT_PATH",
            layer_role: "CUT_PATH",
            sheet_no: 1,
            aci_color: 1,
            payload: { start: [0, 0], end: [100, 0], entity_id: 16 },
        },
        {
            element_id: "cut:legacy",
            kind: "cut_path",
            layer_match_key: "CUT_PATH",
            layer_original_name: "CUT_PATH",
            sheet_no: 1,
            aci_color: 1,
            payload: { start: [0, 10], end: [100, 10] },
        },
    ],
};

const layout = CanvasRenderer.sheetLayout(projection.sheets, 1);
const session = SessionDocument.buildFromProjection(projection, layout);
const history = History.create(session);
const store = createStore({ projection, order_name: "O", plan_name: "P" });
store.attachSession(history.get(), history);
store.setViewport({
    scale: 0.25,
    opened: true,
    userAdjusted: true,
    columns: 1,
    scrollX: 0,
    scrollY: 0,
    fitted: false,
    cameraToken: 1,
});

{
    const canvasHost = makeHost();
    CanvasRenderer.render(canvasHost, store.snapshot(), {});
    assert.match(canvasHost.innerHTML, /abe-piece|abe-sheet/);
    assert.doesNotMatch(canvasHost.innerHTML, /data-element-id="reference:entity:16:idx:0"/);
    assert.doesNotMatch(canvasHost.innerHTML, /data-element-id="cut:legacy"/);
}

{
    const sideHost = makeHost();
    SidebarRenderer.render(sideHost, store.snapshot(), {
        setLayerVisible() {},
        setAllLayersVisible() {},
        showOnlyLayer() {},
        toggleSheet() {},
        selectSheet() {},
        selectPiece() {},
        setSidebarSplit() {},
    });
    assert.match(sideHost.innerHTML, /data-layer-key="GEOMETRY"/);
    assert.match(sideHost.innerHTML, /data-layer-key="TEXT"/);
    assert.doesNotMatch(sideHost.innerHTML, /data-layer-key="CUT_PATH"/);
    assert.match(sideHost.innerHTML, /data-abe-layer-state="all-visible"/);
}

{
    assert.equal(store.snapshot().layerVisibility.CUT_PATH, true);
    store.setLayerVisible("CUT_PATH", false);
    assert.equal(store.snapshot().layerVisibility.CUT_PATH, true);
    store.setAllLayersVisible(false);
    assert.equal(store.snapshot().layerVisibility.GEOMETRY, false);
    assert.equal(store.snapshot().layerVisibility.TEXT, false);
    assert.equal(store.snapshot().layerVisibility.CUT_PATH, true);
    store.setAllLayersVisible(true);
    assert.equal(store.snapshot().layerVisibility.GEOMETRY, true);
    assert.equal(store.snapshot().layerVisibility.CUT_PATH, true);

    const sideHost = makeHost();
    SidebarRenderer.render(sideHost, {
        ...store.snapshot(),
        layerVisibility: { CUT_PATH: false, GEOMETRY: true, TEXT: true },
    }, {
        setLayerVisible() {},
        setAllLayersVisible() {},
        showOnlyLayer() {},
        toggleSheet() {},
        selectSheet() {},
        selectPiece() {},
        setSidebarSplit() {},
    });
    assert.match(sideHost.innerHTML, /data-abe-layer-state="all-visible"/);
    assert.doesNotMatch(sideHost.innerHTML, /data-layer-key="CUT_PATH"/);
}

{
    assert.ok(store.snapshot().projection.layers.some((layer) => layer.match_key === "CUT_PATH"));
    assert.ok(store.snapshot().projection.elements.some((element) => (
        element.kind === "cut_path" || element.layer_match_key === "CUT_PATH"
    )));
}

const page = fs.readFileSync(path.join(root, "almdina_erp/page/board_editor/board_editor.js"), "utf8");
assert.match(page, /store\.js\?v=25/);
assert.match(page, /canvas_renderer\.js\?v=59/);
assert.match(page, /sidebar_renderer\.js\?v=22/);

console.log("board editor CUT_PATH presentation hide passed");
