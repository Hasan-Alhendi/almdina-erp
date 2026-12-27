"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");

function load() {
    const files = [
        "public/js/board_editor/history.js",
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/marquee_geometry.js",
        "public/js/board_editor/move_interaction.js",
        "public/js/board_editor/marquee_interaction.js",
        "public/js/board_editor/store.js",
        "public/js/board_editor/canvas_renderer.js",
    ];
    const context = {
        frappe: { utils: { escape_html: (value) => String(value) }, ui: { form: { on() {} } } },
        __: (message) => message,
        document: {
            createElementNS: (_ns, tag) => {
                const attrs = {};
                return {
                    tagName: String(tag || "").toUpperCase(),
                    attrs,
                    setAttribute(name, value) { attrs[name] = String(value); },
                    getAttribute(name) { return attrs[name]; },
                    removeAttribute(name) { delete attrs[name]; },
                    remove() {},
                    classList: { toggle() {}, contains() { return false; } },
                    style: {},
                    appendChild() {},
                };
            },
        },
    };
    context.window = context;
    context.globalThis = context;
    const vm = require("node:vm");
    vm.createContext(context);
    files.forEach((relative) => {
        vm.runInContext(fs.readFileSync(path.join(root, relative), "utf8"), context);
    });
    return context.window.AlmdinaBoardEditor;
}

const editor = load();
const {
    History,
    SessionDocument,
    MoveGeometry,
    MarqueeGeometry,
    CanvasRenderer,
    createStore,
    createMarqueeInteraction,
    createMoveInteraction,
    MOVE_THRESHOLD_PX,
} = editor;

assert.ok(MarqueeGeometry);
assert.ok(typeof createMarqueeInteraction === "function");
assert.ok(typeof CanvasRenderer.patchMarqueeOverlay === "function");
assert.ok(typeof CanvasRenderer.patchMarqueePreview === "function");
assert.ok(typeof CanvasRenderer.marqueeBlockedTarget === "function");

const projection = {
    board: { kerf_cm: 0.4 },
    layers: [{ match_key: "GEOMETRY", original_name: "GEOMETRY" }],
    sheets: [
        {
            sheet_no: 1,
            full_width_cm: 100,
            full_length_cm: 100,
            applied_trim_width_cm: 0,
            applied_trim_length_cm: 0,
            usable_width_cm: 100,
            usable_length_cm: 100,
        },
    ],
    pieces: [
        {
            piece_id: 1,
            piece_instance_id: "pi-a",
            label: "A",
            sheet_no: 1,
            placement_cm: { x: 10, y: 10, w: 20, h: 20 },
        },
        {
            piece_id: 2,
            piece_instance_id: "pi-b",
            label: "B",
            sheet_no: 1,
            placement_cm: { x: 50, y: 10, w: 20, h: 20 },
        },
        {
            piece_id: 3,
            piece_instance_id: "pi-c",
            label: "C",
            sheet_no: 1,
            placement_cm: { x: 10, y: 50, w: 20, h: 20 },
        },
        {
            piece_id: 4,
            piece_instance_id: "pi-l",
            label: "L",
            sheet_no: 1,
            placement_cm: { x: 70, y: 60, w: 20, h: 20 },
        },
    ],
    elements: [
        {
            element_id: "a",
            kind: "finished_outline",
            piece_id: 1,
            piece_instance_id: "pi-a",
            sheet_no: 1,
            layer_match_key: "GEOMETRY",
            geometry: { outer: [[100, 100], [300, 100], [300, 300], [100, 300]] },
        },
        {
            element_id: "b",
            kind: "finished_outline",
            piece_id: 2,
            piece_instance_id: "pi-b",
            sheet_no: 1,
            layer_match_key: "GEOMETRY",
            geometry: { outer: [[500, 100], [700, 100], [700, 300], [500, 300]] },
        },
        {
            element_id: "c",
            kind: "finished_outline",
            piece_id: 3,
            piece_instance_id: "pi-c",
            sheet_no: 1,
            layer_match_key: "GEOMETRY",
            geometry: { outer: [[100, 500], [300, 500], [300, 700], [100, 700]] },
        },
        {
            element_id: "l",
            kind: "finished_outline",
            piece_id: 4,
            piece_instance_id: "pi-l",
            sheet_no: 1,
            layer_match_key: "GEOMETRY",
            // L-shape: AABB spans 700..900 / 600..800 but the corner cutout is empty.
            geometry: {
                outer: [
                    [700, 600], [900, 600], [900, 700], [800, 700], [800, 800], [700, 800],
                ],
            },
        },
    ],
};

const layout = {
    positions: {
        1: { originX: 0, originY: 36, widthMm: 1000, heightMm: 1000, trimX: 0, trimY: 0 },
    },
};

const session = SessionDocument.buildFromProjection(projection, layout);
const keyA = "instance:pi-a";
const keyB = "instance:pi-b";
const keyC = "instance:pi-c";
const keyL = "instance:pi-l";

assert.equal(session.pieces[keyA].piece_instance_id, "pi-a");
assert.equal(session.pieces[keyB].piece_instance_id, "pi-b");

// Session world Y includes the board title band (36 mm).
const worldA = MoveGeometry.worldFootprint(session.pieces[keyA], session.boards);
const worldB = MoveGeometry.worldFootprint(session.pieces[keyB], session.boards);
const worldL = MoveGeometry.worldFootprint(session.pieces[keyL], session.boards);
assert.ok(worldA.bounds.y > 100);

function sortedKeys(keys) {
    return Array.from(keys || []).slice().sort();
}

// 1) Fully inside selects in both Window and Crossing.
{
    const rect = MarqueeGeometry.normalizeRect(
        worldA.bounds.x - 10,
        worldA.bounds.y - 10,
        worldA.bounds.x + worldA.bounds.w + 10,
        worldA.bounds.y + worldA.bounds.h + 10
    );
    assert.deepStrictEqual(sortedKeys(MarqueeGeometry.hitTestPieceKeys(session, rect, "window")), [keyA]);
    assert.deepStrictEqual(sortedKeys(MarqueeGeometry.hitTestPieceKeys(session, rect, "crossing")), [keyA]);
}

// 2) Partial touch selects only in Crossing.
{
    const rect = MarqueeGeometry.normalizeRect(
        worldA.bounds.x + worldA.bounds.w - 20,
        worldA.bounds.y + 40,
        worldA.bounds.x + worldA.bounds.w + 20,
        worldA.bounds.y + 80
    );
    const crossingHits = MarqueeGeometry.hitTestPieceKeys(session, rect, "crossing");
    const windowHits = MarqueeGeometry.hitTestPieceKeys(session, rect, "window");
    assert.ok(crossingHits.includes(keyA));
    assert.equal(crossingHits.includes(keyB), false);
    assert.equal(windowHits.includes(keyA), false);
}

// 3) No intersection.
{
    const rect = MarqueeGeometry.normalizeRect(
        worldA.bounds.x + worldA.bounds.w + 20,
        worldA.bounds.y + worldA.bounds.h + 20,
        worldA.bounds.x + worldA.bounds.w + 80,
        worldA.bounds.y + worldA.bounds.h + 80
    );
    const hits = MarqueeGeometry.hitTestPieceKeys(session, rect);
    assert.deepStrictEqual(sortedKeys(hits), []);
}

// 4) Direction chooses Window vs Crossing; vertical drag does not change the mode.
{
    const x1 = worldA.bounds.x - 10;
    const y1 = worldA.bounds.y - 10;
    const x2 = worldB.bounds.x + worldB.bounds.w + 10;
    const y2 = worldB.bounds.y + worldB.bounds.h + 10;
    const expected = MarqueeGeometry.normalizeRect(x1, y1, x2, y2);
    [
        [x1, y1, x2, y2],
        [x1, y2, x2, y1],
    ].forEach((coords) => {
        const rect = MarqueeGeometry.normalizeRect(...coords);
        assert.deepStrictEqual(rect, expected);
        assert.equal(MarqueeGeometry.selectionModeFromDrag(coords[0], coords[2]), "window");
        assert.deepStrictEqual(
            sortedKeys(MarqueeGeometry.hitTestPieceKeys(session, rect, "window")),
            sortedKeys([keyA, keyB])
        );
    });
    [
        [x2, y2, x1, y1],
        [x2, y1, x1, y2],
    ].forEach((coords) => {
        const rect = MarqueeGeometry.normalizeRect(...coords);
        assert.deepStrictEqual(rect, expected);
        assert.equal(MarqueeGeometry.selectionModeFromDrag(coords[0], coords[2]), "crossing");
        assert.deepStrictEqual(
            sortedKeys(MarqueeGeometry.hitTestPieceKeys(session, rect, "crossing")),
            sortedKeys([keyA, keyB])
        );
    });
    assert.equal(MarqueeGeometry.selectionModeFromDrag(40, 40, "crossing"), "crossing");
    assert.equal(MarqueeGeometry.selectionModeFromDrag(40, 80, "crossing"), "window");
    assert.equal(MarqueeGeometry.selectionModeFromDrag(80, 20, "window"), "crossing");
}

// Geometric touch on L arm only (AABB would also hit, but empty corner must miss).
{
    const touchArm = MarqueeGeometry.normalizeRect(
        worldL.bounds.x + 10,
        worldL.bounds.y + 10,
        worldL.bounds.x + 30,
        worldL.bounds.y + 30
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(session, touchArm, "crossing").includes(keyL));
    assert.equal(MarqueeGeometry.hitTestPieceKeys(session, touchArm, "window").includes(keyL), false);
    const missCutout = MarqueeGeometry.normalizeRect(
        worldL.bounds.x + worldL.bounds.w - 80,
        worldL.bounds.y + worldL.bounds.h - 80,
        worldL.bounds.x + worldL.bounds.w - 20,
        worldL.bounds.y + worldL.bounds.h - 20
    );
    assert.equal(MarqueeGeometry.hitTestPieceKeys(session, missCutout, "crossing").includes(keyL), false);
    assert.equal(MarqueeGeometry.hitTestPieceKeys(session, missCutout, "window").includes(keyL), false);
}

// Outside-board pieces (sheet_no null) remain marquee-selectable.
{
    // Park C left of the board so a mixed marquee can cover A+C without B.
    const outsideDrop = MoveGeometry.proposePieceDrop(session, keyC, -500, 120);
    assert.equal(outsideDrop.ok, true);
    const outsideSession = MoveGeometry.applyPieceMove(session, outsideDrop);
    assert.equal(outsideSession.pieces[keyC].sheet_no, null);
    assert.equal(MarqueeGeometry.isSelectablePiece(outsideSession.pieces[keyC]), true);
    const worldOutside = MoveGeometry.worldFootprint(
        outsideSession.pieces[keyC],
        outsideSession.boards
    );
    assert.ok(worldOutside.bounds.x + worldOutside.bounds.w < 0
        || worldOutside.bounds.x < worldA.bounds.x);
    // Fully outside the board and fully inside the marquee.
    const fullOutside = MarqueeGeometry.normalizeRect(
        worldOutside.bounds.x - 5,
        worldOutside.bounds.y - 5,
        worldOutside.bounds.x + worldOutside.bounds.w + 5,
        worldOutside.bounds.y + worldOutside.bounds.h + 5
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(outsideSession, fullOutside, "window").includes(keyC));
    assert.equal(MarqueeGeometry.hitTestPieceKeys(outsideSession, fullOutside, "window").includes(keyA), false);
    // Partial touch while still outside the board.
    const partialOutside = MarqueeGeometry.normalizeRect(
        worldOutside.bounds.x + worldOutside.bounds.w - 15,
        worldOutside.bounds.y + 10,
        worldOutside.bounds.x + worldOutside.bounds.w + 40,
        worldOutside.bounds.y + 40
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(outsideSession, partialOutside, "crossing").includes(keyC));
    assert.equal(MarqueeGeometry.hitTestPieceKeys(outsideSession, partialOutside, "window").includes(keyC), false);
    // Mixed: on-board A + outside C in one marquee (stops before B).
    const mixed = MarqueeGeometry.normalizeRect(
        worldOutside.bounds.x - 10,
        Math.min(worldA.bounds.y, worldOutside.bounds.y) - 10,
        worldA.bounds.x + worldA.bounds.w + 10,
        Math.max(worldA.bounds.y + worldA.bounds.h, worldOutside.bounds.y + worldOutside.bounds.h) + 10
    );
    assert.deepStrictEqual(
        sortedKeys(MarqueeGeometry.hitTestPieceKeys(outsideSession, mixed, "window")),
        sortedKeys([keyA, keyC])
    );
    // Excluded pieces stay out of marquee hits.
    const excludedSession = JSON.parse(JSON.stringify(outsideSession));
    excludedSession.pieces[keyC].distribution = "excluded";
    assert.equal(MarqueeGeometry.isSelectablePiece(excludedSession.pieces[keyC]), false);
    assert.equal(
        MarqueeGeometry.hitTestPieceKeys(excludedSession, fullOutside, "crossing").includes(keyC),
        false
    );
}

const store = createStore({ projection });
const history = History.create(session);
store.attachSession(history.get(), history);

// 5) Replace previous selection on plain marquee commit path.
store.selectPiece(3, { pieceKey: keyC, mode: "replace" });
assert.deepStrictEqual(sortedKeys(store.snapshot().selectedPieceKeys), [keyC]);
store.selectPieces([keyA, keyB], { mode: "replace" });
assert.deepStrictEqual(sortedKeys(store.snapshot().selectedPieceKeys), sortedKeys([keyA, keyB]));

// 6) Shift/add keeps previous and appends.
store.selectPiece(3, { pieceKey: keyC, mode: "replace" });
store.selectPieces([keyA], { mode: "add" });
assert.deepStrictEqual(sortedKeys(store.snapshot().selectedPieceKeys), sortedKeys([keyA, keyC]));

// 7) No duplicates.
store.selectPieces([keyA, keyA, keyC], { mode: "add" });
assert.equal(store.snapshot().selectedPieceKeys.filter((key) => key === keyA).length, 1);
assert.deepStrictEqual(
    sortedKeys(MarqueeGeometry.mergePieceKeys([keyA], [keyA, keyB], "add")),
    sortedKeys([keyA, keyB])
);

// Empty replace clears.
store.selectPieces([], { mode: "replace" });
assert.deepStrictEqual(sortedKeys(store.snapshot().selectedPieceKeys), []);

// 8–9) Group move keeps relative spacing for marquee-selected keys.
store.selectPieces([keyA, keyB], { mode: "replace" });
const plan = MoveGeometry.groupMovePlan(store.snapshot().session, store.snapshot().selectedPieceKeys, keyA);
assert.deepStrictEqual(sortedKeys(plan.roots), sortedKeys([keyA, keyB]));
const gapBefore = MoveGeometry.pieceWorldOrigin(store.snapshot().session, keyB).x
    - MoveGeometry.pieceWorldOrigin(store.snapshot().session, keyA).x;
const proposed = MoveGeometry.proposeGroupMove(store.snapshot().session, plan.roots, 25, 15);
assert.equal(proposed.ok, true);
let moved = store.snapshot().session;
proposed.commands.forEach((command) => {
    moved = MoveGeometry.applyPieceMove(moved, command);
});
const gapAfter = MoveGeometry.pieceWorldOrigin(moved, keyB).x
    - MoveGeometry.pieceWorldOrigin(moved, keyA).x;
assert.ok(Math.abs(gapBefore - gapAfter) < 0.01);

// 10) Zoom/pan-aware client→world conversion remains consistent.
{
    const svg = {
        getBoundingClientRect: () => ({ left: 40, top: 20, width: 400, height: 300 }),
        getAttribute: (name) => (name === "width" ? "800" : name === "height" ? "600" : null),
    };
    const metrics = {
        minX: -100,
        minY: 50,
        width: 1000,
        height: 800,
        scale: 0.5,
        padX: 16,
        padY: 16,
        contentWidth: 800,
        contentHeight: 600,
    };
    const mapped = CanvasRenderer.clientToWorldViaMetrics(svg, metrics, 140, 80);
    const mappedAgain = CanvasRenderer.clientToWorldViaMetrics(svg, metrics, 140, 80);
    assert.ok(mapped);
    assert.equal(mapped.x, mappedAgain.x);
    assert.equal(mapped.y, mappedAgain.y);
    const metricsZoomed = { ...metrics, scale: 1.25 };
    const worldZoomed = CanvasRenderer.clientToWorldViaMetrics(svg, metricsZoomed, 140, 80);
    assert.notEqual(worldZoomed.x, mapped.x);
    // Hit test still uses world geometry after a different camera.
    const hits = MarqueeGeometry.hitTestPieceKeys(
        session,
        MarqueeGeometry.normalizeRect(
            worldA.bounds.x,
            worldA.bounds.y,
            worldA.bounds.x + worldA.bounds.w,
            worldA.bounds.y + worldA.bounds.h
        ),
        "window"
    );
    assert.deepStrictEqual(sortedKeys(hits), [keyA]);
}

// 11) Measure/rotate/piece targets block marquee start; empty sheet does not.
assert.equal(
    CanvasRenderer.marqueeBlockedTarget({
        closest: (sel) => (sel.includes("data-abe-rotate-handle") ? {} : null),
    }),
    true
);
assert.equal(
    CanvasRenderer.marqueeBlockedTarget({
        closest: (sel) => (sel.includes("data-piece-key") ? {} : null),
    }),
    true
);
assert.equal(
    CanvasRenderer.marqueeBlockedTarget({
        closest: (sel) => (sel.includes("data-board-drag") ? {} : null),
    }),
    true
);
assert.equal(
    CanvasRenderer.marqueeBlockedTarget({
        closest: () => null,
    }),
    false
);

// Interaction: no selection change without real drag; shift add; replace; overlay path.
function makeMarqueeHarness(initialKeys) {
    const overlayRects = [];
    const selections = [];
    const dragStore = createStore({ projection });
    const dragHistory = History.create(SessionDocument.buildFromProjection(projection, layout));
    dragStore.attachSession(dragHistory.get(), dragHistory);
    if (Array.isArray(initialKeys) && initialKeys.length) {
        dragStore.selectPieces(initialKeys, { mode: "replace" });
    }
    const stage = {
        classList: {
            _set: new Set(),
            toggle(name, on) {
                if (on) this._set.add(name);
                else this._set.delete(name);
            },
            contains(name) { return this._set.has(name); },
            add(name) { this._set.add(name); },
            remove(name) { this._set.delete(name); },
        },
        style: { cursor: "" },
        setPointerCapture() {},
        releasePointerCapture() {},
    };
    const svg = {
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
        getAttribute: (name) => (name === "width" ? "1000" : name === "height" ? "800" : null),
    };
    const host = {
        querySelector(sel) {
            if (sel === ".abe-world") {
                const kids = [];
                return {
                    querySelector(inner) {
                        return kids.find((node) => node.getAttribute
                            && node.getAttribute("data-abe-marquee") === "1") || null;
                    },
                    querySelectorAll() { return []; },
                    appendChild(node) { kids.push(node); },
                    _kids: kids,
                };
            }
            return null;
        },
    };
    const interaction = createMarqueeInteraction({
        store: dragStore,
        getStageEl: () => stage,
        getSvgEl: () => svg,
        getCanvasHost: () => host,
        getWorldMetrics: () => ({
            minX: 0,
            minY: 0,
            width: 1000,
            height: 800,
            scale: 1,
            padX: 0,
            padY: 0,
            contentWidth: 1000,
            contentHeight: 800,
        }),
        onOverlay: (rect) => overlayRects.push(rect),
        onSelectKeys: (keys, meta) => {
            selections.push({ keys: keys.slice(), meta });
            dragStore.selectPieces(keys, { mode: "replace" });
        },
    });
    return { interaction, store: dragStore, overlayRects, selections, stage };
}

function pointer(type, x, y, extra) {
    return {
        type,
        pointerId: 1,
        button: 0,
        clientX: x,
        clientY: y,
        pointerType: "mouse",
        shiftKey: false,
        preventDefault() {},
        stopPropagation() {},
        currentTarget: { setPointerCapture() {}, releasePointerCapture() {} },
        ...(extra || {}),
    };
}

const dragFromA = {
    x1: worldA.bounds.x - 10,
    y1: worldA.bounds.y - 10,
    x2: worldB.bounds.x + worldB.bounds.w + 10,
    y2: worldB.bounds.y + worldB.bounds.h + 10,
};
const dragOnlyA = {
    x1: worldA.bounds.x - 10,
    y1: worldA.bounds.y - 10,
    x2: worldA.bounds.x + worldA.bounds.w + 10,
    y2: worldA.bounds.y + worldA.bounds.h + 10,
};
const dragMiss = {
    x1: worldA.bounds.x + worldA.bounds.w + 30,
    y1: worldA.bounds.y + worldA.bounds.h + 30,
    x2: worldA.bounds.x + worldA.bounds.w + 90,
    y2: worldA.bounds.y + worldA.bounds.h + 90,
};

// 12) Empty click (no real drag) clears selection; Shift keeps it.
{
    const h = makeMarqueeHarness([keyC]);
    assert.equal(h.interaction.begin(pointer("pointerdown", 40, 40)), true);
    h.interaction.onPointerMove(pointer("pointermove", 42, 41));
    h.interaction.onPointerUp(pointer("pointerup", 42, 41));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), []);
    assert.equal(h.selections.length, 0);
    assert.equal(h.interaction.isActive(), false);
    assert.equal(h.interaction.consumeClickSuppression(), true);
}
{
    const h = makeMarqueeHarness([keyC]);
    assert.equal(h.interaction.begin(pointer("pointerdown", 40, 40, { shiftKey: true })), true);
    h.interaction.onPointerMove(pointer("pointermove", 42, 41, { shiftKey: true }));
    h.interaction.onPointerUp(pointer("pointerup", 42, 41, { shiftKey: true }));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), [keyC]);
    assert.equal(h.interaction.consumeClickSuppression(), true);
}
// Marquee drag replace must not clear-then-lose the new selection via empty-click path.
{
    const h = makeMarqueeHarness([keyC]);
    h.interaction.begin(pointer("pointerdown", dragFromA.x1, dragFromA.y1));
    h.interaction.onPointerMove(pointer(
        "pointermove",
        dragFromA.x1 + MOVE_THRESHOLD_PX + 1,
        dragFromA.y1
    ));
    assert.equal(h.interaction.isSelecting(), true);
    // Selection still previous until commit on pointerup.
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), [keyC]);
    h.interaction.onPointerMove(pointer("pointermove", dragFromA.x2, dragFromA.y2));
    h.interaction.onPointerUp(pointer("pointerup", dragFromA.x2, dragFromA.y2));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), sortedKeys([keyA, keyB]));
}

// Real marquee replace.
{
    const h = makeMarqueeHarness([keyC]);
    assert.equal(h.interaction.begin(pointer("pointerdown", dragFromA.x1, dragFromA.y1)), true);
    h.interaction.onPointerMove(pointer(
        "pointermove",
        dragFromA.x1 + MOVE_THRESHOLD_PX + 1,
        dragFromA.y1
    ));
    assert.equal(h.interaction.isSelecting(), true);
    h.interaction.onPointerMove(pointer("pointermove", dragFromA.x2, dragFromA.y2));
    h.interaction.onPointerUp(pointer("pointerup", dragFromA.x2, dragFromA.y2));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), sortedKeys([keyA, keyB]));
    assert.equal(h.selections.length, 1);
    assert.equal(h.selections[0].meta.mode, "replace");
    assert.ok(h.overlayRects.some((rect) => rect && rect.w > 0));
    assert.equal(h.overlayRects[h.overlayRects.length - 1], null);
}

// Shift marquee adds.
{
    const h = makeMarqueeHarness([keyC]);
    h.interaction.begin(pointer("pointerdown", dragOnlyA.x1, dragOnlyA.y1, { shiftKey: true }));
    h.interaction.onPointerMove(pointer(
        "pointermove",
        dragOnlyA.x1 + MOVE_THRESHOLD_PX + 2,
        dragOnlyA.y1,
        { shiftKey: true }
    ));
    h.interaction.onPointerMove(pointer("pointermove", dragOnlyA.x2, dragOnlyA.y2, { shiftKey: true }));
    h.interaction.onPointerUp(pointer("pointerup", dragOnlyA.x2, dragOnlyA.y2, { shiftKey: true }));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), sortedKeys([keyA, keyC]));
    assert.equal(h.selections[0].meta.mode, "add");
}

// Empty marquee clears on replace.
{
    const h = makeMarqueeHarness([keyA, keyB]);
    h.interaction.begin(pointer("pointerdown", dragMiss.x1, dragMiss.y1));
    h.interaction.onPointerMove(pointer(
        "pointermove",
        dragMiss.x1 + MOVE_THRESHOLD_PX + 2,
        dragMiss.y1
    ));
    h.interaction.onPointerMove(pointer("pointermove", dragMiss.x2, dragMiss.y2));
    h.interaction.onPointerUp(pointer("pointerup", dragMiss.x2, dragMiss.y2));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), []);
}

// Empty marquee with Shift keeps previous.
{
    const h = makeMarqueeHarness([keyA]);
    h.interaction.begin(pointer("pointerdown", dragMiss.x1, dragMiss.y1, { shiftKey: true }));
    h.interaction.onPointerMove(pointer(
        "pointermove",
        dragMiss.x1 + MOVE_THRESHOLD_PX + 2,
        dragMiss.y1,
        { shiftKey: true }
    ));
    h.interaction.onPointerMove(pointer("pointermove", dragMiss.x2, dragMiss.y2, { shiftKey: true }));
    h.interaction.onPointerUp(pointer("pointerup", dragMiss.x2, dragMiss.y2, { shiftKey: true }));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), [keyA]);
}

// Move interaction still owns piece gestures after marquee multi-select.
{
    const moveStore = createStore({ projection });
    const moveHistory = History.create(SessionDocument.buildFromProjection(projection, layout));
    moveStore.attachSession(moveHistory.get(), moveHistory);
    moveStore.selectPieces([keyA, keyB], { mode: "replace" });
    const move = createMoveInteraction({
        store: moveStore,
        getStageEl: () => ({
            classList: { toggle() {}, contains() { return false; }, add() {}, remove() {} },
            style: {},
            getBoundingClientRect: () => ({ left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800 }),
            scrollLeft: 0,
            scrollTop: 0,
        }),
        getSvgEl: () => ({
            getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 800 }),
            getAttribute: (name) => (name === "width" ? "1000" : name === "height" ? "800" : null),
        }),
        getWorldMetrics: () => ({
            minX: 0,
            minY: 0,
            width: 1000,
            height: 800,
            scale: 1,
            padX: 0,
            padY: 0,
            contentWidth: 1000,
            contentHeight: 800,
        }),
        getScale: () => 1,
    });
    const beforeGap = MoveGeometry.pieceWorldOrigin(moveStore.snapshot().session, keyB).x
        - MoveGeometry.pieceWorldOrigin(moveStore.snapshot().session, keyA).x;
    const startX = worldA.bounds.x + 20;
    const startY = worldA.bounds.y + 20;
    move.beginPieceGesture(keyA, pointer("pointerdown", startX, startY), { pieceId: 1 });
    move.onPointerMove(pointer("pointermove", startX + MOVE_THRESHOLD_PX + 4, startY));
    assert.equal(move.getPhase(), "dragging");
    const planRoots = MoveGeometry.groupMovePlan(
        moveStore.snapshot().session,
        moveStore.snapshot().selectedPieceKeys,
        keyA
    ).roots;
    assert.deepStrictEqual(sortedKeys(planRoots), sortedKeys([keyA, keyB]));
    move.onPointerMove(pointer("pointermove", startX + 40, startY + 12));
    move.onPointerUp(pointer("pointerup", startX + 40, startY + 12));
    const afterGap = MoveGeometry.pieceWorldOrigin(moveStore.snapshot().session, keyB).x
        - MoveGeometry.pieceWorldOrigin(moveStore.snapshot().session, keyA).x;
    assert.ok(Math.abs(beforeGap - afterGap) < 0.01);
    assert.notEqual(
        MoveGeometry.pieceWorldOrigin(moveStore.snapshot().session, keyA).x,
        worldA.bounds.x
    );
}

// Window vs Crossing interaction: LTR window, RTL crossing, live direction reverse.
{
    const partial = {
        x1: worldA.bounds.x + worldA.bounds.w - 20,
        y1: worldA.bounds.y + 40,
        x2: worldA.bounds.x + worldA.bounds.w + 30,
        y2: worldA.bounds.y + 90,
    };
    const leftToRight = makeMarqueeHarness([]);
    leftToRight.interaction.begin(pointer("pointerdown", partial.x1, partial.y1));
    leftToRight.interaction.onPointerMove(pointer("pointermove", partial.x1 + MOVE_THRESHOLD_PX + 2, partial.y1));
    leftToRight.interaction.onPointerMove(pointer("pointermove", partial.x2, partial.y2));
    leftToRight.interaction.onPointerUp(pointer("pointerup", partial.x2, partial.y2));
    assert.deepStrictEqual(sortedKeys(leftToRight.store.snapshot().selectedPieceKeys), []);

    const rightToLeft = makeMarqueeHarness([]);
    rightToLeft.interaction.begin(pointer("pointerdown", partial.x2, partial.y2));
    rightToLeft.interaction.onPointerMove(pointer("pointermove", partial.x2 - MOVE_THRESHOLD_PX - 2, partial.y2));
    rightToLeft.interaction.onPointerMove(pointer("pointermove", partial.x1, partial.y1));
    rightToLeft.interaction.onPointerUp(pointer("pointerup", partial.x1, partial.y1));
    assert.deepStrictEqual(sortedKeys(rightToLeft.store.snapshot().selectedPieceKeys), [keyA]);
    assert.equal(rightToLeft.selections[0].meta.selectionMode, "crossing");
}

{
    const h = makeMarqueeHarness([keyC]);
    const startX = worldA.bounds.x + 40;
    const startY = worldA.bounds.y + 40;
    h.interaction.begin(pointer("pointerdown", startX, startY));
    h.interaction.onPointerMove(pointer("pointermove", startX + MOVE_THRESHOLD_PX + 8, startY + 30));
    assert.equal(h.interaction.getGesture().mode, "window");
    assert.equal(h.overlayRects.filter(Boolean).slice(-1)[0].mode, "window");
    h.interaction.onPointerMove(pointer("pointermove", startX - 50, startY - 20));
    assert.equal(h.interaction.getGesture().mode, "crossing");
    assert.equal(h.overlayRects.filter(Boolean).slice(-1)[0].mode, "crossing");
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), [keyC]);
    h.interaction.onPointerCancel(pointer("pointercancel", startX - 50, startY - 20));
    assert.deepStrictEqual(sortedKeys(h.store.snapshot().selectedPieceKeys), [keyC]);
    assert.equal(h.interaction.isActive(), false);
    assert.equal(h.overlayRects[h.overlayRects.length - 1], null);
}

{
    const up = makeMarqueeHarness([]);
    up.interaction.begin(pointer("pointerdown", dragOnlyA.x1, dragOnlyA.y2));
    up.interaction.onPointerMove(pointer("pointermove", dragOnlyA.x1 + MOVE_THRESHOLD_PX + 2, dragOnlyA.y2 - 8));
    up.interaction.onPointerMove(pointer("pointermove", dragOnlyA.x2, dragOnlyA.y1));
    up.interaction.onPointerUp(pointer("pointerup", dragOnlyA.x2, dragOnlyA.y1));
    assert.deepStrictEqual(sortedKeys(up.store.snapshot().selectedPieceKeys), [keyA]);
    assert.equal(up.selections[0].meta.selectionMode, "window");

    const down = makeMarqueeHarness([]);
    down.interaction.begin(pointer("pointerdown", dragOnlyA.x2, dragOnlyA.y1));
    down.interaction.onPointerMove(pointer("pointermove", dragOnlyA.x2 - MOVE_THRESHOLD_PX - 2, dragOnlyA.y1 + 8));
    down.interaction.onPointerMove(pointer("pointermove", dragOnlyA.x1, dragOnlyA.y2));
    down.interaction.onPointerUp(pointer("pointerup", dragOnlyA.x1, dragOnlyA.y2));
    assert.deepStrictEqual(sortedKeys(down.store.snapshot().selectedPieceKeys), [keyA]);
    assert.equal(down.selections[0].meta.selectionMode, "crossing");
}

{
    const touch = makeMarqueeHarness([]);
    touch.interaction.begin(pointer("pointerdown", dragOnlyA.x1, dragOnlyA.y1, { pointerType: "touch" }));
    touch.interaction.onPointerMove(pointer("pointermove", dragOnlyA.x2, dragOnlyA.y2, { pointerType: "touch" }));
    touch.interaction.onPointerUp(pointer("pointerup", dragOnlyA.x2, dragOnlyA.y2, { pointerType: "touch" }));
    assert.deepStrictEqual(sortedKeys(touch.store.snapshot().selectedPieceKeys), [keyA]);
}

// Rotated rectangle: Window requires full containment of the rotated outline.
{
    const rotated = JSON.parse(JSON.stringify(session));
    const outline = rotated.pieces[keyA].outline_mm;
    const xs = outline.map((point) => point[0]);
    const ys = outline.map((point) => point[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const angle = Math.PI / 6;
    rotated.pieces[keyA].outline_mm = outline.map((point) => {
        const dx = point[0] - cx;
        const dy = point[1] - cy;
        return [
            cx + dx * Math.cos(angle) - dy * Math.sin(angle),
            cy + dx * Math.sin(angle) + dy * Math.cos(angle),
        ];
    });
    rotated.pieces[keyA].rotation_deg = 30;
    const rotatedWorld = MoveGeometry.worldFootprint(rotated.pieces[keyA], rotated.boards);
    const originalBox = MarqueeGeometry.normalizeRect(
        worldA.bounds.x,
        worldA.bounds.y,
        worldA.bounds.x + worldA.bounds.w,
        worldA.bounds.y + worldA.bounds.h
    );
    assert.equal(MarqueeGeometry.hitTestPieceKeys(rotated, originalBox, "window").includes(keyA), false);
    const around = MarqueeGeometry.normalizeRect(
        rotatedWorld.bounds.x - 4,
        rotatedWorld.bounds.y - 4,
        rotatedWorld.bounds.x + rotatedWorld.bounds.w + 4,
        rotatedWorld.bounds.y + rotatedWorld.bounds.h + 4
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(rotated, around, "window").includes(keyA));
    const grazePoint = rotatedWorld.points[1];
    const graze = MarqueeGeometry.normalizeRect(
        grazePoint[0] - 6,
        grazePoint[1] - 6,
        grazePoint[0] + 10,
        grazePoint[1] + 10
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(rotated, graze, "crossing").includes(keyA));
    assert.equal(MarqueeGeometry.hitTestPieceKeys(rotated, graze, "window").includes(keyA), false);
}

// K-shape uses the actual outline, not the AABB.
{
    const kSession = JSON.parse(JSON.stringify(session));
    kSession.pieces[keyL].outline_mm = [
        [700, 600], [730, 600], [730, 680], [780, 600], [810, 600],
        [750, 700], [810, 800], [780, 800], [730, 720], [730, 800],
        [700, 800],
    ];
    const worldK = MoveGeometry.worldFootprint(kSession.pieces[keyL], kSession.boards);
    const fullK = MarqueeGeometry.normalizeRect(
        worldK.bounds.x - 4,
        worldK.bounds.y - 4,
        worldK.bounds.x + worldK.bounds.w + 4,
        worldK.bounds.y + worldK.bounds.h + 4
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(kSession, fullK, "window").includes(keyL));
    let emptyBay = null;
    for (let x = worldK.bounds.x + 4; x < worldK.bounds.x + worldK.bounds.w - 16 && !emptyBay; x += 6) {
        for (let y = worldK.bounds.y + 4; y < worldK.bounds.y + worldK.bounds.h - 16; y += 6) {
            const candidate = MarqueeGeometry.normalizeRect(x, y, x + 10, y + 10);
            if (!MarqueeGeometry.polygonIntersectsRect(worldK.points, candidate)) {
                emptyBay = candidate;
                break;
            }
        }
    }
    assert.ok(emptyBay, "K-shape fixture must expose an empty bay inside its AABB");
    assert.equal(MarqueeGeometry.hitTestPieceKeys(kSession, emptyBay, "crossing").includes(keyL), false);
    assert.equal(MarqueeGeometry.hitTestPieceKeys(kSession, emptyBay, "window").includes(keyL), false);
}

// Special piece without outline uses the displayed placement rectangle.
{
    const special = JSON.parse(JSON.stringify(session));
    special.pieces[keyB].outline_mm = null;
    special.pieces[keyB].base_outline_mm = null;
    const worldSpecial = MoveGeometry.worldFootprint(special.pieces[keyB], special.boards);
    const full = MarqueeGeometry.normalizeRect(
        worldSpecial.bounds.x - 2,
        worldSpecial.bounds.y - 2,
        worldSpecial.bounds.x + worldSpecial.bounds.w + 2,
        worldSpecial.bounds.y + worldSpecial.bounds.h + 2
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(special, full, "window").includes(keyB));
    const partial = MarqueeGeometry.normalizeRect(
        worldSpecial.bounds.x + worldSpecial.bounds.w - 10,
        worldSpecial.bounds.y + 8,
        worldSpecial.bounds.x + worldSpecial.bounds.w + 16,
        worldSpecial.bounds.y + 28
    );
    assert.equal(MarqueeGeometry.hitTestPieceKeys(special, partial, "window").includes(keyB), false);
    assert.ok(MarqueeGeometry.hitTestPieceKeys(special, partial, "crossing").includes(keyB));
}

// Hole interior is not piece body.
{
    const holed = JSON.parse(JSON.stringify(session));
    const outline = holed.pieces[keyA].outline_mm;
    const xs = outline.map((point) => point[0]);
    const ys = outline.map((point) => point[1]);
    const minX = Math.min(...xs);
    const minY = Math.min(...ys);
    const maxX = Math.max(...xs);
    const maxY = Math.max(...ys);
    holed.pieces[keyA].glass_hole_local_mm = [
        [minX + 40, minY + 40],
        [maxX - 40, minY + 40],
        [maxX - 40, maxY - 40],
        [minX + 40, maxY - 40],
    ];
    const holeWorld = MarqueeGeometry.worldHoleRings(holed.pieces[keyA], holed.boards)[0];
    const holeRect = MarqueeGeometry.normalizeRect(
        holeWorld[0][0] + 8,
        holeWorld[0][1] + 8,
        holeWorld[2][0] - 8,
        holeWorld[2][1] - 8
    );
    assert.equal(MarqueeGeometry.hitTestPieceKeys(holed, holeRect, "crossing").includes(keyA), false);
    const holeEdge = MarqueeGeometry.normalizeRect(
        holeWorld[0][0] - 6,
        holeWorld[0][1] + 10,
        holeWorld[0][0] + 6,
        holeWorld[0][1] + 30
    );
    assert.ok(MarqueeGeometry.hitTestPieceKeys(holed, holeEdge, "crossing").includes(keyA));
}

// Pieces on two boards can be selected together.
{
    const twoBoards = JSON.parse(JSON.stringify(projection));
    twoBoards.sheets.push({
        sheet_no: 2,
        full_width_cm: 100,
        full_length_cm: 100,
        applied_trim_width_cm: 0,
        applied_trim_length_cm: 0,
        usable_width_cm: 100,
        usable_length_cm: 100,
    });
    twoBoards.pieces.push({
        piece_id: 5,
        piece_instance_id: "pi-d",
        label: "D",
        sheet_no: 2,
        placement_cm: { x: 10, y: 10, w: 20, h: 20 },
    });
    twoBoards.elements.push({
        element_id: "d",
        kind: "finished_outline",
        piece_id: 5,
        piece_instance_id: "pi-d",
        sheet_no: 2,
        layer_match_key: "GEOMETRY",
        geometry: { outer: [[100, 100], [300, 100], [300, 300], [100, 300]] },
    });
    const twoLayout = {
        positions: {
            1: { originX: 0, originY: 36, widthMm: 1000, heightMm: 1000, trimX: 0, trimY: 0 },
            2: { originX: 1200, originY: 36, widthMm: 1000, heightMm: 1000, trimX: 0, trimY: 0 },
        },
    };
    const twoSession = SessionDocument.buildFromProjection(twoBoards, twoLayout);
    const keyD = "instance:pi-d";
    const worldD = MoveGeometry.worldFootprint(twoSession.pieces[keyD], twoSession.boards);
    const worldA2 = MoveGeometry.worldFootprint(twoSession.pieces[keyA], twoSession.boards);
    const span = MarqueeGeometry.normalizeRect(
        worldA2.bounds.x - 8,
        Math.min(worldA2.bounds.y, worldD.bounds.y) - 8,
        worldD.bounds.x + worldD.bounds.w + 8,
        Math.max(worldA2.bounds.y + worldA2.bounds.h, worldD.bounds.y + worldD.bounds.h) + 8
    );
    const hits = MarqueeGeometry.hitTestPieceKeys(twoSession, span, "window");
    assert.ok(hits.includes(keyA));
    assert.ok(hits.includes(keyD));
}

// Overlay colors and dash follow Window / Crossing, including a live mode switch.
{
    const nodes = [];
    const host = {
        querySelector(sel) {
            if (sel !== ".abe-world") return null;
            return {
                querySelector(inner) {
                    return nodes.find((node) => node.getAttribute("data-abe-marquee") === "1") || null;
                },
                querySelectorAll() { return []; },
                appendChild(node) { nodes.push(node); },
            };
        },
    };
    CanvasRenderer.patchMarqueeOverlay(host, { x: 10, y: 12, w: 40, h: 20, mode: "window" });
    assert.equal(nodes[0].getAttribute("data-abe-marquee-mode"), "window");
    assert.equal(nodes[0].getAttribute("stroke"), "#0b5fff");
    assert.equal(nodes[0].getAttribute("stroke-dasharray"), undefined);
    CanvasRenderer.patchMarqueeOverlay(host, { x: 10, y: 12, w: 40, h: 20, mode: "crossing" });
    assert.equal(nodes[0].getAttribute("data-abe-marquee-mode"), "crossing");
    assert.equal(nodes[0].getAttribute("stroke"), "#1f9d4d");
    assert.equal(nodes[0].getAttribute("stroke-dasharray"), "6 4");
    assert.equal(nodes[0].getAttribute("vector-effect"), "non-scaling-stroke");
    const previousTheme = global.document && global.document.documentElement
        && global.document.documentElement.getAttribute
        && global.document.documentElement.getAttribute("data-theme");
    if (global.document && global.document.documentElement && global.document.documentElement.setAttribute) {
        global.document.documentElement.setAttribute("data-theme", "dark");
        CanvasRenderer.patchMarqueeOverlay(host, { x: 10, y: 12, w: 40, h: 20, mode: "window" });
        assert.equal(nodes[0].getAttribute("stroke"), "#4da3ff");
        CanvasRenderer.patchMarqueeOverlay(host, { x: 10, y: 12, w: 40, h: 20, mode: "crossing" });
        assert.equal(nodes[0].getAttribute("stroke"), "#3ddc84");
        if (previousTheme == null) global.document.documentElement.removeAttribute("data-theme");
        else global.document.documentElement.setAttribute("data-theme", previousTheme);
    }
}

// Selection alone does not dirty the session; group move undo restores geometry.
{
    const historyStore = createStore({ projection });
    const history = History.create(SessionDocument.buildFromProjection(projection, layout));
    historyStore.attachSession(history.get(), history);
    const before = JSON.stringify(historyStore.snapshot().session.pieces[keyA].outline_mm);
    historyStore.selectPieces([keyA, keyB], { mode: "replace" });
    assert.equal(historyStore.snapshot().canUndo, false);
    const plan = MoveGeometry.groupMovePlan(historyStore.snapshot().session, [keyA, keyB], keyA);
    const proposed = MoveGeometry.proposeGroupMove(historyStore.snapshot().session, plan.roots, 18, 9);
    assert.equal(proposed.ok, true);
    let moved = historyStore.snapshot().session;
    proposed.commands.forEach((command) => {
        moved = MoveGeometry.applyPieceMove(moved, command);
    });
    historyStore.commitSession(moved);
    assert.equal(historyStore.snapshot().canUndo, true);
    historyStore.undo();
    assert.equal(JSON.stringify(historyStore.snapshot().session.pieces[keyA].outline_mm), before);
}

// Large-plan hit testing stays local and finishes quickly.
{
    const large = JSON.parse(JSON.stringify(session));
    for (let i = 0; i < 240; i += 1) {
        const key = `instance:bulk-${i}`;
        const x = 20 + (i % 20) * 40;
        const y = 20 + Math.floor(i / 20) * 40;
        large.pieces[key] = {
            piece_key: key,
            piece_instance_id: `bulk-${i}`,
            sheet_no: 1,
            outline_mm: [[x, y], [x + 24, y], [x + 24, y + 24], [x, y + 24]],
            placement_cm: { x: x / 10, y: y / 10, w: 2.4, h: 2.4 },
        };
    }
    const rect = MarqueeGeometry.normalizeRect(0, 0, 500, 500);
    const started = Date.now();
    let hits = [];
    for (let n = 0; n < 25; n += 1) {
        hits = MarqueeGeometry.hitTestPieceKeys(large, rect, n % 2 ? "window" : "crossing");
    }
    const elapsed = Date.now() - started;
    assert.ok(hits.length > 10);
    assert.ok(elapsed < 1500, `large marquee hit-test took ${elapsed}ms`);
}

// Source wiring smoke checks.
const canvasSource = fs.readFileSync(path.join(root, "public/js/board_editor/canvas_renderer.js"), "utf8");
const controllerSource = fs.readFileSync(path.join(root, "public/js/board_editor/controller.js"), "utf8");
const pageSource = fs.readFileSync(
    path.join(root, "almdina_erp/page/board_editor/board_editor.js"),
    "utf8"
);
assert.match(canvasSource, /beginMarqueeGesture/);
assert.match(canvasSource, /patchMarqueeOverlay/);
assert.match(canvasSource, /patchMarqueePreview/);
assert.match(controllerSource, /createMarqueeInteraction/);
assert.match(controllerSource, /beginMarqueeGesture/);
assert.match(controllerSource, /event\.code === "KeyZ"/);
assert.match(pageSource, /marquee_geometry\.js\?v=3/);
assert.match(pageSource, /marquee_interaction\.js\?v=3/);
assert.match(pageSource, /canvas_renderer\.js\?v=69/);
const cssSource = fs.readFileSync(path.join(root, "public/css/board_editor.css"), "utf8");
assert.match(cssSource, /\.abe-marquee\.is-window/);
assert.match(cssSource, /\.abe-marquee\.is-crossing/);
assert.match(cssSource, /\[data-theme="dark"\] \.abe-marquee\.is-window/);
assert.match(cssSource, /\[data-theme="dark"\] \.abe-marquee\.is-crossing/);

console.log("board_editor_marquee_selection.test.js: ok");
