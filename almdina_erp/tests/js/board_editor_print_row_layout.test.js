"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function load(...relativePaths) {
    const context = {
        frappe: { utils: { escape_html: (value) => String(value) } },
        __: (message) => message,
        console,
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    relativePaths.forEach((relativePath) => {
        vm.runInContext(
            fs.readFileSync(path.join(root, relativePath), "utf8"),
            context,
            { filename: relativePath }
        );
    });
    return context.window.AlmdinaBoardEditor;
}

function manySheets(count, mutator) {
    return Array.from({ length: count }, (_, index) => {
        const sheet = {
            sheet_no: index + 1,
            full_width_cm: 122,
            full_length_cm: 244,
        };
        return mutator ? mutator(sheet, index) : sheet;
    });
}

function rowMembership(layout, count) {
    const byY = new Map();
    for (let sheetNo = 1; sheetNo <= count; sheetNo += 1) {
        const pos = layout.positions[String(sheetNo)];
        assert.ok(pos, `missing board ${sheetNo}`);
        const key = String(pos.originY);
        if (!byY.has(key)) byY.set(key, []);
        byY.get(key).push(sheetNo);
    }
    return [...byY.entries()]
        .sort((left, right) => Number(left[0]) - Number(right[0]))
        .map((entry) => entry[1].length);
}

const editor = load(
    "public/js/board_editor/move_geometry.js",
    "public/js/board_editor/rotation_geometry.js",
    "public/js/board_editor/history.js",
    "public/js/board_editor/session_document.js",
    "public/js/board_editor/canvas_renderer.js"
);
const { CanvasRenderer, SessionDocument, History } = editor;

const expected = {
    1: [1],
    2: [2],
    3: [3],
    4: [4],
    5: [5],
    6: [6],
    7: [4, 3],
    8: [4, 4],
    9: [5, 4],
    10: [5, 5],
    11: [5, 5, 1],
    12: [5, 5, 2],
    15: [5, 5, 5],
    // Chunks of 10 use printRowSizes per chunk: 10→[5,5] + 7→[4,3].
    17: [5, 5, 4, 3],
};

Object.keys(expected).forEach((key) => {
    const count = Number(key);
    // Spread VM-realm arrays so node:assert/strict can deep-compare them.
    assert.deepEqual([...CanvasRenderer.editorBoardRowSizes(count)], expected[count]);
    const layout = CanvasRenderer.sheetLayout(manySheets(count));
    assert.deepEqual([...layout.rowSizes], expected[count]);
    assert.deepEqual(rowMembership(layout, count), expected[count]);
    assert.equal(layout.columns, Math.max(...expected[count]));
});

// Unequal board widths pack left-to-right without overlap.
{
    const sheets = [
        { sheet_no: 1, full_width_cm: 100, full_length_cm: 200 },
        { sheet_no: 2, full_width_cm: 122, full_length_cm: 244 },
        { sheet_no: 3, full_width_cm: 80, full_length_cm: 160 },
    ];
    const layout = CanvasRenderer.sheetLayout(sheets);
    assert.deepEqual([...layout.rowSizes], [3]);
    assert.equal(layout.positions["1"].originY, layout.positions["2"].originY);
    assert.equal(layout.positions["2"].originY, layout.positions["3"].originY);
    assert.equal(layout.positions["1"].originX, 0);
    assert.equal(
        layout.positions["2"].originX,
        layout.positions["1"].widthMm + 48
    );
    assert.equal(
        layout.positions["3"].originX,
        layout.positions["2"].originX + layout.positions["2"].widthMm + 48
    );
    assert.ok(layout.fitBounds.width >= layout.positions["3"].originX + layout.positions["3"].widthMm);
}

// Viewport-independent: sheetLayout ignores any legacy columns argument.
{
    const a = CanvasRenderer.sheetLayout(manySheets(8), 1);
    const b = CanvasRenderer.sheetLayout(manySheets(8), 2);
    assert.deepEqual([...a.rowSizes], [4, 4]);
    assert.deepEqual([...b.rowSizes], [4, 4]);
    assert.equal(a.positions["5"].originY, a.positions["8"].originY);
    assert.ok(a.positions["5"].originY > a.positions["1"].originY);
}

// User-moved boards stay put when unmoved boards are relaid out.
{
    const sheets = manySheets(6);
    const layout = CanvasRenderer.sheetLayout(sheets);
    const session = SessionDocument.buildFromProjection({ sheets, pieces: [] }, layout);
    session.boards["2"].origin_x_mm = 999;
    session.boards["2"].origin_y_mm = 777;
    session.boards["2"].user_moved = true;
    const next = SessionDocument.relayoutUnmovedBoards(session, layout);
    assert.equal(next.boards["2"].origin_x_mm, 999);
    assert.equal(next.boards["2"].origin_y_mm, 777);
    assert.equal(next.boards["2"].user_moved, true);
    assert.equal(next.boards["1"].origin_x_mm, layout.positions["1"].originX);
    assert.equal(next.boards["3"].origin_x_mm, layout.positions["3"].originX);
}

// Opening without edits keeps a stable distribution fingerprint.
{
    const sheets = manySheets(7);
    const layout = CanvasRenderer.sheetLayout(sheets);
    const first = SessionDocument.buildFromProjection({ sheets, pieces: [] }, layout);
    const second = SessionDocument.buildFromProjection({ sheets, pieces: [] }, layout);
    assert.equal(
        SessionDocument.distributionFingerprint(first),
        SessionDocument.distributionFingerprint(second)
    );
    const history = History.create(first);
    const afterRelayout = SessionDocument.relayoutUnmovedBoards(history.get(), layout);
    assert.equal(
        SessionDocument.distributionFingerprint(afterRelayout),
        SessionDocument.distributionFingerprint(first)
    );
}

// Legacy 2-column draft origins (no user_moved) snap to print-style rows on open.
{
    const sheets = manySheets(13);
    const layout = CanvasRenderer.sheetLayout(sheets);
    const session = SessionDocument.buildFromProjection({ sheets, pieces: [] }, layout);
    // Simulate an old viewport 2-column draft: boards alternate x=0/1268.
    Object.keys(session.boards).forEach((key, index) => {
        const board = session.boards[key];
        board.origin_x_mm = index % 2 === 0 ? 0 : 1268;
        board.origin_y_mm = Math.floor(index / 2) * 2500 + 36;
        board.user_moved = false;
    });
    session.boards["4"].origin_x_mm = 9999;
    session.boards["4"].origin_y_mm = 8888;
    session.boards["4"].user_moved = true;
    const snapped = SessionDocument.relayoutUnmovedBoards(session, layout);
    assert.equal(snapped.boards["1"].origin_x_mm, layout.positions["1"].originX);
    assert.equal(snapped.boards["1"].origin_y_mm, layout.positions["1"].originY);
    assert.equal(snapped.boards["6"].origin_x_mm, layout.positions["6"].originX);
    assert.equal(snapped.boards["4"].origin_x_mm, 9999);
    assert.equal(snapped.boards["4"].origin_y_mm, 8888);
    assert.equal(snapped.boards["4"].user_moved, true);
    assert.deepEqual([...layout.rowSizes], [5, 5, 3]);
}

const page = fs.readFileSync(path.join(root, "almdina_erp/page/board_editor/board_editor.js"), "utf8");
assert.match(page, /canvas_renderer\.js\?v=63/);
assert.match(page, /controller\.js\?v=63/);
assert.match(page, /session_document\.js\?v=28/);
assert.match(
    fs.readFileSync(path.join(root, "public/js/board_editor/controller.js"), "utf8"),
    /relayoutUnmovedBoards\(session, layout\)/
);

console.log("board_editor_print_row_layout.test.js: ok");
