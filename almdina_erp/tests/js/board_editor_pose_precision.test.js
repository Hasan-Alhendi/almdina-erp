"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function loadEditor() {
    const files = [
        "public/js/board_editor/history.js",
        "public/js/board_editor/session_document.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/rotation_geometry.js",
        "public/js/board_editor/alignment_geometry.js",
    ];
    const context = {
        frappe: { utils: { escape_html: (value) => String(value) } },
        __: (message) => message,
        console,
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    files.forEach((relativePath) => {
        vm.runInContext(fs.readFileSync(path.join(root, relativePath), "utf8"), context);
    });
    return context.window.AlmdinaBoardEditor;
}

const { History, SessionDocument, MoveGeometry, RotationGeometry, AlignmentGeometry } = loadEditor();

function rect(x, y, w, h) {
    return [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
    ];
}

function board(sheetNo, originX) {
    return {
        sheet_no: sheetNo,
        origin_x_mm: originX,
        origin_y_mm: 0,
        trim_x_mm: 0,
        trim_y_mm: 0,
        width_mm: 2000,
        height_mm: 2000,
        usable_width_mm: 2000,
        usable_length_mm: 2000,
        title_band_mm: 36,
        rotation_deg: 0,
    };
}

function leaf(instance, id, x, y, w, h, sheetNo) {
    return {
        piece_key: `instance:${instance}`,
        piece_instance_id: instance,
        piece_id: id,
        sheet_no: sheetNo,
        local_x_mm: x,
        local_y_mm: y,
        width_mm: w,
        length_mm: h,
        outline_mm: rect(x, y, w, h),
        rotation_deg: 0,
        editable: true,
        allow_rotation: true,
        allow_rotation_proven: true,
        distribution: "active",
        piece_type: "Regular",
        resource_kind: "FULL_BOARD",
        offcut_source_party: "UNASSIGNED",
        offcut_execution_party: "UNASSIGNED",
        flip_h: false,
        flip_v: false,
        mirrored: false,
        glass_host_piece_id: null,
    };
}

function sessionOf(pieces, boards) {
    const byKey = {};
    pieces.forEach((piece) => {
        byKey[piece.piece_key] = piece;
    });
    return {
        pieces: byKey,
        boards,
        kerf_mm: 4,
        standard_board: null,
        stale_cut_path_sheets: [],
        stale_unbound_text_sheets: [],
    };
}

function freshPair() {
    return sessionOf(
        [
            leaf("a", 1, 0.00006, 0, 100.00003, 80, 1),
            leaf("b", 2, 104.00009, 0, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
}

function outlineX(session, instance) {
    return session.pieces[`instance:${instance}`].outline_mm[0][0];
}

{
    const source = freshPair();
    const gap = MoveGeometry.polygonDistance(
        source.pieces["instance:a"].outline_mm,
        source.pieces["instance:b"].outline_mm
    );
    assert.equal(gap, 4);
    const saved = SessionDocument.exportLayout(source);
    assert.equal(saved.pieces[0].local_x_mm, 0.0001);
    assert.equal(saved.pieces[1].local_x_mm, 104.0001);
    const restored = SessionDocument.applySavedLayout(freshPair(), saved);
    assert.equal(restored.ok, true);
    assert.equal(outlineX(restored.session, "a"), 0.00006);
    assert.equal(outlineX(restored.session, "b"), 104.00009);
    assert.equal(restored.session.pieces["instance:a"].local_x_mm, 0.00006);
    assert.equal(
        MoveGeometry.polygonDistance(
            restored.session.pieces["instance:a"].outline_mm,
            restored.session.pieces["instance:b"].outline_mm
        ),
        4
    );
    assert.equal(
        MoveGeometry.pairConflict(
            MoveGeometry.footprint(restored.session.pieces["instance:a"]),
            MoveGeometry.footprint(restored.session.pieces["instance:b"]),
            4
        ),
        null
    );
}

{
    let layout = SessionDocument.exportLayout(freshPair());
    let session = freshPair();
    for (let turn = 0; turn < 100; turn += 1) {
        const applied = SessionDocument.applySavedLayout(freshPair(), layout);
        assert.equal(applied.ok, true);
        assert.equal(outlineX(applied.session, "a"), 0.00006);
        assert.equal(outlineX(applied.session, "b"), 104.00009);
        const next = SessionDocument.exportLayout(applied.session);
        assert.equal(JSON.stringify(next), JSON.stringify(layout));
        session = applied.session;
        layout = next;
    }
    assert.equal(session.pieces["instance:a"].local_x_mm, 0.00006);
}

{
    const source = sessionOf([leaf("a", 1, 0.00006, 0, 100, 80, 1)], { 1: board(1, 0) });
    const decision = MoveGeometry.validatePieceDrop(source, "instance:a", 50.00006, 0);
    assert.equal(decision.ok, true);
    const quantum = MoveGeometry.round4(50.00006) - MoveGeometry.round4(0.00006);
    assert.equal(decision.delta_x_mm, quantum);
    assert.equal(decision.local_x_mm, 0.00006 + quantum);
    const moved = MoveGeometry.applyPieceMove(source, {
        piece_key: "instance:a",
        target_sheet_no: decision.sheet_no,
        local_x_mm: decision.local_x_mm,
        local_y_mm: decision.local_y_mm,
        delta_x_mm: decision.delta_x_mm,
        delta_y_mm: decision.delta_y_mm,
    });
    assert.equal(moved.pieces["instance:a"].outline_mm[0][0], 0.00006 + quantum);
    const saved = SessionDocument.exportLayout(moved);
    assert.equal(saved.pieces[0].local_x_mm, MoveGeometry.round4(0.00006 + quantum));
    const restored = SessionDocument.applySavedLayout(
        sessionOf([leaf("a", 1, 0.00006, 0, 100, 80, 1)], { 1: board(1, 0) }),
        saved
    );
    assert.equal(restored.ok, true);
    assert.equal(restored.session.pieces["instance:a"].local_x_mm, 0.00006 + quantum);
    assert.equal(restored.session.pieces["instance:a"].outline_mm[0][0], 0.00006 + quantum);

    const history = History.create(source);
    history.commit(moved);
    const undone = history.undo();
    assert.equal(undone.pieces["instance:a"].outline_mm[0][0], 0.00006);
    assert.equal(undone.pieces["instance:a"].local_x_mm, 0.00006);
    const redone = history.redo();
    assert.equal(redone.pieces["instance:a"].outline_mm[0][0], 0.00006 + quantum);
    assert.equal(redone.pieces["instance:a"].local_x_mm, 0.00006 + quantum);
}

{
    const source = sessionOf([leaf("a", 1, 0.00006, 0, 100, 80, 1)], { 1: board(1, 0) });
    const decision = MoveGeometry.validatePieceDrop(source, "instance:a", 0.00009, 0);
    assert.equal(decision.ok, true);
    assert.equal(decision.delta_x_mm, 0);
    assert.equal(decision.local_x_mm, 0.00006);
}

{
    const source = sessionOf(
        [leaf("a", 1, 100, 100, 80, 60, 1)],
        { 1: board(1, 0), 2: board(2, 5000) }
    );
    const decision = MoveGeometry.validatePieceDrop(source, "instance:a", 5100, 100);
    assert.equal(decision.ok, true);
    assert.equal(decision.sheet_no, 2);
    assert.equal(decision.local_x_mm, 100);
    const moved = MoveGeometry.applyPieceMove(source, {
        piece_key: "instance:a",
        target_sheet_no: decision.sheet_no,
        local_x_mm: decision.local_x_mm,
        local_y_mm: decision.local_y_mm,
        delta_x_mm: decision.delta_x_mm,
        delta_y_mm: decision.delta_y_mm,
    });
    const restored = SessionDocument.applySavedLayout(
        sessionOf([leaf("a", 1, 100, 100, 80, 60, 1)], { 1: board(1, 0), 2: board(2, 5000) }),
        SessionDocument.exportLayout(moved)
    );
    assert.equal(restored.ok, true);
    assert.equal(restored.session.pieces["instance:a"].sheet_no, 2);
    assert.equal(restored.session.pieces["instance:a"].local_x_mm, 100);
    assert.equal(restored.session.pieces["instance:a"].outline_mm[0][0], 100);
}

{
    const source = sessionOf(
        [
            leaf("a", 1, 500, 500, 100, 80, 1),
            leaf("b", 2, 900, 500, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
    source.pieces["instance:a"].base_outline_mm = source.pieces["instance:a"].outline_mm.map((point) => point.slice());
    source.pieces["instance:a"].pivot_mm = { x: 550, y: 540 };
    source.pieces["instance:a"].entry_pivot_mm = { x: 550, y: 540 };
    const decision = RotationGeometry.validatePieceRotation(source, "instance:a", 0.00006);
    assert.equal(decision.ok, true, decision.code);
    assert.equal(decision.rotation_deg, 0.0001);
    const turned = RotationGeometry.applyPieceRotation(source, "instance:a", 0.00006);
    assert.equal(turned.pieces["instance:a"].rotation_deg, 0.0001);
    const saved = SessionDocument.exportLayout(turned);
    const savedRow = saved.pieces.find((piece) => piece.piece_instance_id === "a");
    assert.equal(savedRow.rotation_deg, 0.0001);
    const fresh = sessionOf(
        [
            leaf("a", 1, 500, 500, 100, 80, 1),
            leaf("b", 2, 900, 500, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
    fresh.pieces["instance:a"].base_outline_mm = fresh.pieces["instance:a"].outline_mm.map((point) => point.slice());
    fresh.pieces["instance:a"].pivot_mm = { x: 550, y: 540 };
    fresh.pieces["instance:a"].entry_pivot_mm = { x: 550, y: 540 };
    const restored = SessionDocument.applySavedLayout(fresh, saved);
    assert.equal(restored.ok, true);
    assert.equal(restored.session.pieces["instance:a"].rotation_deg, 0.0001);
    assert.deepEqual(
        restored.session.pieces["instance:a"].outline_mm,
        turned.pieces["instance:a"].outline_mm
    );
}

{
    const halfway = [
        [0.00005, 0.0001],
        [-0.00005, -0.0001],
        [2.00005, 2],
        [-2.00005, -2],
        [10.00005, 10],
        [-10.00005, -10],
        [1.00005, 1.0001],
        [-1.00005, -1.0001],
        [104.00005, 104.0001],
        [-104.00005, -104.0001],
        [-90.00005, -90.0001],
        [180.00005, 180],
        [-180.00005, -180],
        [359.99995, 360],
        [0.00025, 0.0003],
        [-0.00025, -0.0003],
        [2.00006, 2.0001],
    ];
    halfway.forEach(([raw, expected]) => {
        assert.equal(SessionDocument.quantizeDraft(raw), expected, raw);
        assert.equal(MoveGeometry.round4(raw), expected, raw);
    });
    const parked = sessionOf([leaf("a", 1, 2.00005, 0, 100, 80, 1)], { 1: board(1, 0) });
    const saved = SessionDocument.exportLayout(parked);
    assert.equal(saved.pieces[0].local_x_mm, 2);
    const restored = SessionDocument.applySavedLayout(
        sessionOf([leaf("a", 1, 2.00005, 0, 100, 80, 1)], { 1: board(1, 0) }),
        saved
    );
    assert.equal(restored.session.pieces["instance:a"].local_x_mm, 2.00005);
    assert.equal(restored.session.pieces["instance:a"].outline_mm[0][0], 2.00005);
}

{
    const source = sessionOf([leaf("a", 1, 0.00006, 0, 100, 80, 1)], { 1: board(1, 0) });
    const decision = MoveGeometry.validatePieceDrop(source, "instance:a", 0.00016, 0);
    assert.equal(decision.ok, true, decision.code);
    assert.equal(decision.delta_x_mm, 0.0001);
    assert.equal(decision.local_x_mm, 0.00016);
}

{
    const source = sessionOf([leaf("a", 1, 0, 0, 100, 80, 1)], { 1: board(1, 0) });
    const decision = MoveGeometry.validatePieceDrop(source, "instance:a", 50.00006, 0);
    assert.equal(decision.ok, true, decision.code);
    assert.equal(decision.local_x_mm, 50.0001);
    assert.equal(decision.delta_x_mm, 50.0001);
}

{
    function gapOf(session) {
        return MoveGeometry.polygonDistance(
            session.pieces["instance:a"].outline_mm,
            session.pieces["instance:b"].outline_mm
        );
    }
    const source = sessionOf(
        [
            leaf("a", 1, 0.00008, 0, 100.00001, 80, 1),
            leaf("b", 2, 104.00009, 0, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
    assert.equal(gapOf(source), 4);
    const proposal = MoveGeometry.proposeGroupMove(
        source,
        ["instance:a", "instance:b"],
        20,
        0
    );
    assert.equal(proposal.ok, true, proposal.code);
    assert.equal(proposal.commands.length, 2);
    assert.equal(proposal.commands[0].delta_x_mm, proposal.commands[1].delta_x_mm);
    let moved = source;
    proposal.commands.forEach((command) => {
        moved = MoveGeometry.applyPieceMove(moved, command);
    });
    assert.equal(gapOf(moved), 4);
    const restored = SessionDocument.applySavedLayout(source, SessionDocument.exportLayout(moved));
    assert.equal(restored.ok, true);
    assert.equal(gapOf(restored.session), 4);

    const divergent = sessionOf(
        [
            leaf("a", 1, 0.00004, 0, 100.00005, 80, 1),
            leaf("b", 2, 104.00009, 0, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
    assert.equal(gapOf(divergent), 4);
    const refused = MoveGeometry.proposeGroupMove(
        divergent,
        ["instance:a", "instance:b"],
        0.00002,
        0
    );
    assert.equal(refused.ok, false);
    assert.equal(refused.commands.length, 0);
    assert.equal(gapOf(divergent), 4);
}

{
    const source = sessionOf(
        [
            leaf("a", 1, 0.00002, 5.00004, 100.00006, 80, 1),
            leaf("b", 2, 104.00008, 20.00008, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
    const before = MoveGeometry.polygonDistance(
        source.pieces["instance:a"].outline_mm,
        source.pieces["instance:b"].outline_mm
    );
    assert.ok(before + 1e-9 >= 4);
    const aligned = AlignmentGeometry.proposeAlignment(
        source,
        ["instance:a", "instance:b"],
        "align_top"
    );
    assert.equal(aligned.ok, true, aligned.code);
    let moved = source;
    aligned.commands.forEach((command) => {
        moved = MoveGeometry.applyPieceMove(moved, command);
    });
    const after = MoveGeometry.polygonDistance(
        moved.pieces["instance:a"].outline_mm,
        moved.pieces["instance:b"].outline_mm
    );
    assert.ok(Math.abs(after - before) < 1e-9);
    assert.equal(
        MoveGeometry.pairConflict(
            MoveGeometry.footprint(moved.pieces["instance:a"]),
            MoveGeometry.footprint(moved.pieces["instance:b"]),
            4
        ),
        null
    );
}

{
    const source = sessionOf(
        [
            leaf("a", 1, 500, 500, 100, 80, 1),
            leaf("b", 2, 900, 500, 100, 80, 1),
        ],
        { 1: board(1, 0) }
    );
    source.pieces["instance:a"].base_outline_mm = source.pieces["instance:a"].outline_mm.map((point) => point.slice());
    source.pieces["instance:a"].pivot_mm = { x: 550, y: 540 };
    source.pieces["instance:a"].entry_pivot_mm = { x: 550, y: 540 };
    const tie = RotationGeometry.validatePieceRotation(source, "instance:a", 2.00005);
    assert.equal(tie.ok, true, tie.code);
    assert.equal(tie.rotation_deg, 2);
    const negative = RotationGeometry.validatePieceRotation(source, "instance:a", -0.00005);
    assert.equal(negative.ok, true, negative.code);
    assert.equal(negative.rotation_deg, 359.9999);
}

{
    const moveSource = fs.readFileSync(path.join(root, "public/js/board_editor/move_geometry.js"), "utf8");
    assert.equal(MoveGeometry.SYSTEM_PLAN_KERF_TOLERANCE_MM, 1e-6);
    assert.match(moveSource, /polygonDistance\(a\.points, b\.points\) \+ SYSTEM_PLAN_KERF_TOLERANCE_MM < gap/);
    assert.doesNotMatch(moveSource, /polygonDistance\(a\.points, b\.points\) \+ 1e-9 < gap/);
    function footprintAt(x) {
        return {
            kind: "polygon",
            points: rect(x, 0, 100, 80),
            bounds: { x, y: 0, w: 100, h: 80 },
        };
    }
    const left = footprintAt(0);
    const expectKerf = {
        5.1: null,
        5: null,
        4.9999999: null,
        4.999999: null,
        4.99999: "kerf_clearance",
        4.95: "kerf_clearance",
        4.9: "kerf_clearance",
        4.89: "kerf_clearance",
        4: "kerf_clearance",
        0: "kerf_clearance",
    };
    Object.entries(expectKerf).forEach(([gap, code]) => {
        assert.equal(
            MoveGeometry.pairConflict(left, footprintAt(100 + Number(gap)), 5),
            code,
            gap
        );
    });
    assert.equal(MoveGeometry.pairConflict(left, footprintAt(99), 5), "piece_overlap");
    const lLeaf = {
        kind: "polygon",
        points: [[0, 0], [200, 0], [200, 80], [80, 80], [80, 160], [0, 160]],
        bounds: { x: 0, y: 0, w: 200, h: 160 },
    };
    function notchGuest(gap) {
        const x = 80 + gap;
        return { kind: "polygon", points: rect(x, 100, 40, 40), bounds: { x, y: 100, w: 40, h: 40 } };
    }
    assert.equal(MoveGeometry.pairConflict(lLeaf, notchGuest(4.999999), 5), null);
    assert.equal(MoveGeometry.pairConflict(lLeaf, notchGuest(4.99999), 5), "kerf_clearance");
    assert.equal(MoveGeometry.pairConflict(lLeaf, notchGuest(-1), 5), "piece_overlap");
    function glassGuest(gap) {
        const x = 100 + gap;
        return { kind: "polygon", points: rect(x, 140, 40, 40), bounds: { x, y: 140, w: 40, h: 40 } };
    }
    const glassHost = { glass_hole_local_mm: rect(100, 100, 200, 200) };
    const hostFootprint = { kind: "polygon", points: rect(0, 0, 400, 400), bounds: { x: 0, y: 0, w: 400, h: 400 } };
    assert.equal(MoveGeometry.materialPairConflict({}, glassGuest(4.999999), glassHost, hostFootprint, 5), null);
    assert.equal(
        MoveGeometry.materialPairConflict({}, glassGuest(4.99999), glassHost, hostFootprint, 5),
        "kerf_clearance"
    );
}

console.log("board_editor_pose_precision.test.js: ok");
