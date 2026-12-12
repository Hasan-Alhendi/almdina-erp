"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function load() {
    const files = [
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/rotation_geometry.js",
        "public/js/board_editor/transform_geometry.js",
        "public/js/board_editor/canvas_renderer.js",
    ];
    const context = {
        frappe: { utils: { escape_html: (value) => String(value) } },
        __: (message, values) => {
            let text = String(message);
            (values || []).forEach((value, index) => {
                text = text.split(`{${index}}`).join(String(value));
            });
            return text;
        },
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
    return context.window.AlmdinaBoardEditor;
}

function piece(instance, pieceId, sheetNo, x, y) {
    return {
        piece_instance_id: instance,
        piece_id: pieceId,
        label: instance,
        sheet_no: sheetNo,
        piece_type: "Regular",
        geometry_source: "cnc_raw_rect",
        placement_cm: { x, y, w: 40, h: 50, rotated: false },
    };
}

const editor = load();
const { CanvasRenderer, SessionDocument } = editor;

assert.equal(CanvasRenderer.planBoardNumber(2, 1), 1);
assert.equal(CanvasRenderer.planBoardNumber(1, 2), 2);
assert.equal(CanvasRenderer.planBoardNumber(1, null), 1);
assert.equal(CanvasRenderer.planBoardNumber(4, 0), 4);

const projection = {
    board: { kerf_cm: 0.4, full_width_cm: 122, full_length_cm: 244 },
    sheets: [
        { sheet_no: 2, display_board_no: 1, resource_kind: "FULL_BOARD", full_width_cm: 122, full_length_cm: 244 },
        { sheet_no: 1, display_board_no: 2, resource_kind: "FULL_BOARD", full_width_cm: 122, full_length_cm: 244 },
    ],
    pieces: [
        piece("tail", 1, 2, 3, 4),
        piece("head-a", 2, 1, 10, 11),
        piece("head-b", 3, 1, 60, 11),
    ],
    elements: [],
};
const layout = CanvasRenderer.sheetLayout(projection.sheets);
const session = SessionDocument.buildFromProjection(projection, layout);
const byInstance = {};
Object.values(session.pieces).forEach((row) => {
    byInstance[row.piece_instance_id] = row;
});
assert.equal(byInstance.tail.sheet_no, 2);
assert.equal(byInstance.tail.local_x_mm, 30);
assert.equal(byInstance["head-a"].sheet_no, 1);
assert.equal(byInstance["head-b"].sheet_no, 1);
assert.equal(session.boards["2"].sheet_no, 2);
assert.equal(session.boards["1"].sheet_no, 1);

const restored = SessionDocument.applySavedLayout(session, SessionDocument.exportLayout(session));
assert.equal(restored.ok, true);
const restoredTail = Object.values(restored.session.pieces).find((row) => row.piece_instance_id === "tail");
const restoredHead = Object.values(restored.session.pieces).find((row) => row.piece_instance_id === "head-a");
assert.equal(restoredTail.sheet_no, 2);
assert.equal(restoredTail.local_x_mm, 30);
assert.equal(restoredHead.sheet_no, 1);

const movedLayout = SessionDocument.exportLayout(session);
const headRow = movedLayout.pieces.find((row) => row.piece_instance_id === "head-a");
headRow.sheet_no = 2;
headRow.local_x_mm = 500;
const moved = SessionDocument.applySavedLayout(session, movedLayout);
assert.equal(moved.ok, true);
const movedHead = Object.values(moved.session.pieces).find((row) => row.piece_instance_id === "head-a");
const stayed = Object.values(moved.session.pieces).find((row) => row.piece_instance_id === "tail");
assert.equal(movedHead.sheet_no, 2);
assert.equal(movedHead.local_x_mm, 500);
assert.equal(stayed.sheet_no, 2);
assert.equal(stayed.local_x_mm, 30);
