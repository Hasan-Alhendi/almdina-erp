"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../..");

function loadEditor() {
    const files = [
        "public/js/board_editor/history.js",
        "public/js/board_editor/move_geometry.js",
        "public/js/board_editor/alignment_geometry.js",
        "public/js/board_editor/position_geometry.js",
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

const { History, MoveGeometry, PositionGeometry, AlignmentGeometry } = loadEditor();

const KERF_MM = 4;
const REGULAR_KEY = "instance:regular";
const SPECIAL_KEY = "instance:special";
const SPECIAL_B_KEY = "instance:special-b";
const INSET_MM = 15;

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
        origin_y_mm: 36,
        trim_x_mm: 5,
        trim_y_mm: 5,
        width_mm: 2440,
        height_mm: 1220,
        usable_width_mm: 2430,
        usable_length_mm: 1210,
        title_band_mm: 36,
    };
}

function regularPiece(x, y, w, h, sheetNo) {
    return {
        piece_key: REGULAR_KEY,
        piece_instance_id: "regular",
        piece_id: 1,
        label: "Regular",
        piece_type: "Regular",
        editable: true,
        distribution: "active",
        sheet_no: sheetNo,
        reserves_blank: false,
        local_x_mm: x,
        local_y_mm: y,
        outline_mm: rect(x, y, w, h),
        base_outline_mm: rect(x, y, w, h),
        pivot_mm: { x: x + w / 2, y: y + h / 2 },
        placement_cm: { x: x / 10, y: y / 10, w: w / 10, h: h / 10 },
        glass_host_key: null,
    };
}

function blankSpecial(key, instanceId, pieceId, x, y, size, sheetNo) {
    const outline = rect(x + INSET_MM, y + INSET_MM, size - INSET_MM * 2, size - INSET_MM * 2);
    const reservation = rect(x, y, size, size);
    return {
        piece_key: key,
        piece_instance_id: instanceId,
        piece_id: pieceId,
        label: instanceId,
        piece_type: "Special",
        editable: true,
        distribution: "active",
        sheet_no: sheetNo,
        reserves_blank: true,
        local_x_mm: x,
        local_y_mm: y,
        reservation_mm: reservation,
        base_reservation_mm: reservation.map((point) => point.slice()),
        outline_mm: outline,
        base_outline_mm: outline.map((point) => point.slice()),
        pivot_mm: { x: x + size / 2, y: y + size / 2 },
        placement_cm: { x: x / 10, y: y / 10, w: size / 10, h: size / 10 },
        glass_host_key: null,
    };
}

function rawSpecial(x, y, size, sheetNo) {
    const piece = blankSpecial(SPECIAL_KEY, "special", 2, x, y, size, sheetNo);
    piece.reserves_blank = false;
    piece.reservation_mm = null;
    piece.base_reservation_mm = null;
    piece.outline_mm = rect(x, y, size, size);
    piece.base_outline_mm = rect(x, y, size, size);
    return piece;
}

function sessionWith(pieces, sheets) {
    const map = {};
    pieces.forEach((piece) => {
        map[piece.piece_key] = piece;
    });
    const boards = {};
    (sheets || [board(1, 0)]).forEach((sheet) => {
        boards[String(sheet.sheet_no)] = sheet;
    });
    return {
        kerf_mm: KERF_MM,
        pieces: map,
        boards,
        stale_cut_path_sheets: [],
        stale_unbound_text_sheets: [],
    };
}

function reportedScenario() {
    return sessionWith([
        regularPiece(100, 100, 198, 200, 1),
        blankSpecial(SPECIAL_KEY, "special", 2, 500, 100, 200, 1),
    ]);
}

function snapshot(session) {
    return JSON.stringify(session);
}

function applyCommands(session, commands) {
    return (commands || []).reduce(
        (current, command) => MoveGeometry.applyPieceMove(current, command),
        session
    );
}

function assertRejected(result, code) {
    assert.equal(result.ok, false, result.code || result.reason);
    assert.equal(result.code, code);
}

function assertRingsClose(actual, expected) {
    assert.equal(actual.length, expected.length);
    actual.forEach((point, index) => {
        assert.ok(Math.abs(point[0] - expected[index][0]) < 1e-6, point[0]);
        assert.ok(Math.abs(point[1] - expected[index][1]) < 1e-6, point[1]);
    });
}

function testAxisMoveReproduction() {
    const session = reportedScenario();
    const before = snapshot(session);
    const tooClose = PositionGeometry.proposeAxisMove(session, SPECIAL_KEY, "x", 300);
    assertRejected(tooClose, MoveGeometry.DROP_KERF);
    assert.equal(snapshot(session), before);

    const almostKerf = PositionGeometry.proposeAxisMove(session, SPECIAL_KEY, "x", 301.9);
    assertRejected(almostKerf, MoveGeometry.DROP_KERF);
    assert.equal(snapshot(session), before);

    const exact = PositionGeometry.proposeAxisMove(session, SPECIAL_KEY, "x", 302);
    assert.equal(exact.ok, true, exact.code);
    assert.equal(exact.unchanged, false);

    const slack = PositionGeometry.proposeAxisMove(session, SPECIAL_KEY, "x", 302.1);
    assert.equal(slack.ok, true, slack.code);

    const overlap = PositionGeometry.proposeAxisMove(session, SPECIAL_KEY, "x", 200);
    assertRejected(overlap, MoveGeometry.DROP_OVERLAP);
    assert.equal(snapshot(session), before);
}

function testTwoBlankReservations() {
    const session = sessionWith([
        blankSpecial(SPECIAL_KEY, "special", 2, 100, 100, 200, 1),
        blankSpecial(SPECIAL_B_KEY, "special-b", 3, 500, 100, 200, 1),
    ]);
    const before = snapshot(session);
    assertRejected(
        PositionGeometry.proposeAxisMove(session, SPECIAL_B_KEY, "x", 302),
        MoveGeometry.DROP_KERF
    );
    assertRejected(
        PositionGeometry.proposeAxisMove(session, SPECIAL_B_KEY, "x", 200),
        MoveGeometry.DROP_OVERLAP
    );
    assert.equal(snapshot(session), before);
}

function testRegularMovesTowardSpecial() {
    const session = reportedScenario();
    const before = snapshot(session);
    assertRejected(
        PositionGeometry.proposeAxisMove(session, REGULAR_KEY, "x", 300),
        MoveGeometry.DROP_KERF
    );
    const clear = PositionGeometry.proposeAxisMove(session, REGULAR_KEY, "x", 80);
    assert.equal(clear.ok, true, clear.code);
    assert.equal(snapshot(session), before);
}

function testMovingSpecialAwayAndFootprintMatch() {
    const session = reportedScenario();
    const source = session.pieces[SPECIAL_KEY];
    const reservationBefore = source.reservation_mm.map((point) => point.slice());
    const outlineBefore = source.outline_mm.map((point) => point.slice());
    const proposal = PositionGeometry.proposeAxisMove(session, SPECIAL_KEY, "x", 700);
    assert.equal(proposal.ok, true, proposal.code);
    assert.deepEqual(source.reservation_mm, reservationBefore);
    assert.deepEqual(source.outline_mm, outlineBefore);

    const command = proposal.commands[0];
    const posed = { ...source };
    MoveGeometry.reframePieceGeometry(
        posed,
        session.boards,
        source.sheet_no,
        command.target_sheet_no,
        command.delta_x_mm,
        command.delta_y_mm
    );
    const applied = applyCommands(session, proposal.commands);
    const appliedPiece = applied.pieces[SPECIAL_KEY];
    assertRingsClose(
        MoveGeometry.footprint(posed).points,
        MoveGeometry.footprint(appliedPiece).points
    );
    assert.equal(appliedPiece.reservation_mm[0][0] - appliedPiece.outline_mm[0][0], -INSET_MM);
    assert.equal(appliedPiece.reservation_mm[0][1] - appliedPiece.outline_mm[0][1], -INSET_MM);
    assert.equal(appliedPiece.local_x_mm, 700);
    assert.deepEqual(session.pieces[SPECIAL_KEY].reservation_mm, reservationBefore);
}

function testUndoRedoRestoresReservation() {
    const session = reportedScenario();
    const history = History.create(session);
    const proposal = PositionGeometry.proposeAxisMove(history.get(), SPECIAL_KEY, "x", 700);
    assert.equal(proposal.ok, true, proposal.code);
    history.commit(applyCommands(history.get(), proposal.commands));
    assert.equal(history.get().pieces[SPECIAL_KEY].reservation_mm[0][0], 700);
    assert.equal(history.undo().pieces[SPECIAL_KEY].reservation_mm[0][0], 500);
    assert.equal(history.redo().pieces[SPECIAL_KEY].reservation_mm[0][0], 700);
    assert.equal(
        history.get().pieces[SPECIAL_KEY].outline_mm[0][0],
        700 + INSET_MM
    );
}

function testDragSnapAndKeyboard() {
    const session = reportedScenario();
    const origin = MoveGeometry.pieceWorldOrigin(session, SPECIAL_KEY);
    const dragged = MoveGeometry.proposePieceDrop(
        session,
        SPECIAL_KEY,
        origin.x - 200,
        origin.y
    );
    assertRejected(dragged, MoveGeometry.DROP_KERF);
    assert.equal(snapshot(session), snapshot(reportedScenario()));

    const snapped = MoveGeometry.proposePieceDrop(
        session,
        SPECIAL_KEY,
        origin.x - 198,
        origin.y
    );
    assert.equal(snapped.ok, true, snapped.code);

    const atKerf = reportedScenario();
    atKerf.pieces[SPECIAL_KEY] = blankSpecial(SPECIAL_KEY, "special", 2, 302, 100, 200, 1);
    const before = snapshot(atKerf);
    const nudge = PositionGeometry.proposeKeyboardNudge(atKerf, SPECIAL_KEY, "ArrowLeft");
    assertRejected(nudge, MoveGeometry.DROP_KERF);
    assert.equal(snapshot(atKerf), before);
    const open = PositionGeometry.proposeKeyboardNudge(atKerf, SPECIAL_KEY, "ArrowRight");
    assert.equal(open.ok, true, open.code);
}

function testCrossBoard() {
    const sheets = [board(1, 0), board(2, 3000)];
    const session = sessionWith([
        regularPiece(100, 100, 198, 200, 2),
        blankSpecial(SPECIAL_KEY, "special", 2, 500, 100, 200, 1),
    ], sheets);
    const board2 = sheets[1];
    const worldY = 100 + board2.origin_y_mm + board2.trim_y_mm;
    const before = snapshot(session);
    const illegal = MoveGeometry.proposePieceDrop(
        session,
        SPECIAL_KEY,
        300 + board2.origin_x_mm + board2.trim_x_mm,
        worldY
    );
    assertRejected(illegal, MoveGeometry.DROP_KERF);
    assert.equal(snapshot(session), before);

    const legal = MoveGeometry.proposePieceDrop(
        session,
        SPECIAL_KEY,
        302 + board2.origin_x_mm + board2.trim_x_mm,
        worldY
    );
    assert.equal(legal.ok, true, legal.code);
    assert.equal(legal.target_sheet_no, 2);
    const applied = MoveGeometry.applyPieceMove(session, legal);
    assert.equal(applied.pieces[SPECIAL_KEY].sheet_no, 2);
    assert.equal(applied.pieces[SPECIAL_KEY].reservation_mm[0][0], 302);
    assert.equal(
        applied.pieces[SPECIAL_KEY].outline_mm[0][0],
        302 + INSET_MM
    );
}

function testOutsideAndBack() {
    const session = reportedScenario();
    const outside = MoveGeometry.proposePieceDrop(session, SPECIAL_KEY, -400, 200);
    assert.equal(outside.ok, true, outside.code);
    assert.equal(outside.target_sheet_no, null);
    const parked = MoveGeometry.applyPieceMove(session, outside);
    assert.equal(parked.pieces[SPECIAL_KEY].sheet_no, null);
    assert.equal(parked.pieces[SPECIAL_KEY].reservation_mm[0][0], -400);

    const board1 = session.boards["1"];
    const worldY = 100 + board1.origin_y_mm + board1.trim_y_mm;
    const backIllegal = MoveGeometry.proposePieceDrop(
        parked,
        SPECIAL_KEY,
        300 + board1.origin_x_mm + board1.trim_x_mm,
        worldY
    );
    assertRejected(backIllegal, MoveGeometry.DROP_KERF);
    assert.equal(parked.pieces[SPECIAL_KEY].reservation_mm[0][0], -400);

    const backLegal = MoveGeometry.proposePieceDrop(
        parked,
        SPECIAL_KEY,
        302 + board1.origin_x_mm + board1.trim_x_mm,
        worldY
    );
    assert.equal(backLegal.ok, true, backLegal.code);
    const restored = MoveGeometry.applyPieceMove(parked, backLegal);
    assert.equal(restored.pieces[SPECIAL_KEY].sheet_no, 1);
    assert.equal(restored.pieces[SPECIAL_KEY].reservation_mm[0][0], 302);
}

function testGroupMove() {
    const companion = regularPiece(1500, 100, 100, 100, 1);
    companion.piece_key = "instance:companion";
    companion.piece_instance_id = "companion";
    companion.piece_id = 4;
    const session = reportedScenario();
    session.pieces[companion.piece_key] = companion;
    const before = snapshot(session);
    const toward = PositionGeometry.proposeGroupDeltaMove(
        session,
        [SPECIAL_KEY, companion.piece_key],
        -200,
        0
    );
    assertRejected(toward, MoveGeometry.DROP_KERF);
    assert.equal(snapshot(session), before);

    const away = PositionGeometry.proposeGroupDeltaMove(
        session,
        [SPECIAL_KEY, REGULAR_KEY],
        40,
        0
    );
    assert.equal(away.ok, true, away.code);
    const applied = applyCommands(session, away.commands);
    assert.equal(applied.pieces[SPECIAL_KEY].reservation_mm[0][0], 540);
    assert.equal(applied.pieces[REGULAR_KEY].outline_mm[0][0], 140);
    const gap = applied.pieces[SPECIAL_KEY].reservation_mm[0][0]
        - (applied.pieces[REGULAR_KEY].outline_mm[0][0] + 198);
    assert.equal(gap, 202);
}

function testAlignmentKeepsKerf() {
    const session = reportedScenario();
    const before = snapshot(session);
    const crushed = AlignmentGeometry.proposeAlignment(
        session,
        [REGULAR_KEY, SPECIAL_KEY],
        "align_left"
    );
    assert.equal(crushed.ok, false);
    assert.ok(
        crushed.code === MoveGeometry.DROP_OVERLAP || crushed.code === MoveGeometry.DROP_KERF,
        crushed.code
    );
    assert.equal(snapshot(session), before);

    const separated = reportedScenario();
    separated.pieces[SPECIAL_KEY] = blankSpecial(SPECIAL_KEY, "special", 2, 500, 400, 200, 1);
    const aligned = AlignmentGeometry.proposeAlignment(
        separated,
        [REGULAR_KEY, SPECIAL_KEY],
        "align_top"
    );
    assert.equal(aligned.ok, true, aligned.code);
    const applied = applyCommands(separated, aligned.commands);
    const specialX = applied.pieces[SPECIAL_KEY].reservation_mm[0][0];
    const regularRight = applied.pieces[REGULAR_KEY].outline_mm[0][0] + 198;
    assert.ok(specialX - regularRight + 1e-9 >= KERF_MM);
}

function testRawSpecialAndOtherShapes() {
    const raw = sessionWith([
        regularPiece(100, 100, 198, 200, 1),
        rawSpecial(500, 100, 200, 1),
    ]);
    assert.equal(raw.pieces[SPECIAL_KEY].reserves_blank, false);
    assertRejected(
        PositionGeometry.proposeAxisMove(raw, SPECIAL_KEY, "x", 300),
        MoveGeometry.DROP_KERF
    );
    const rawExact = PositionGeometry.proposeAxisMove(raw, SPECIAL_KEY, "x", 302);
    assert.equal(rawExact.ok, true, rawExact.code);

    const lOutline = [[0, 0], [400, 0], [400, 120], [120, 120], [120, 400], [0, 400]];
    const lPiece = {
        piece_key: "instance:l",
        piece_instance_id: "l",
        piece_id: 8,
        piece_type: "L-Shaped Corner",
        editable: true,
        distribution: "active",
        sheet_no: 1,
        reserves_blank: false,
        local_x_mm: 0,
        local_y_mm: 0,
        outline_mm: lOutline,
        base_outline_mm: lOutline.map((point) => point.slice()),
        pivot_mm: { x: 200, y: 200 },
        placement_cm: { x: 0, y: 0, w: 40, h: 40 },
        glass_host_key: null,
    };
    const neighbor = regularPiece(500, 0, 100, 100, 1);
    const shaped = sessionWith([lPiece, neighbor]);
    const lClear = PositionGeometry.proposeAxisMove(shaped, "instance:l", "x", 20);
    assert.equal(lClear.ok, true, lClear.code);
    assertRejected(
        PositionGeometry.proposeAxisMove(shaped, "instance:l", "x", 98),
        MoveGeometry.DROP_KERF
    );

    const clip = [[0, 0], [300, 0], [300, 80], [80, 300], [0, 300]];
    const corner = {
        ...lPiece,
        piece_key: "instance:corner",
        piece_instance_id: "corner",
        piece_id: 9,
        piece_type: "Clipped Corner",
        outline_mm: clip,
        base_outline_mm: clip.map((point) => point.slice()),
        placement_cm: { x: 0, y: 0, w: 30, h: 30 },
    };
    const cornerSession = sessionWith([corner, neighbor]);
    assert.equal(
        PositionGeometry.proposeAxisMove(cornerSession, "instance:corner", "x", 20).ok,
        true
    );

    const hole = rect(140, 140, 220, 220);
    const host = regularPiece(100, 100, 400, 400, 1);
    host.piece_key = "instance:host";
    host.piece_instance_id = "host";
    host.glass_hole_local_mm = hole;
    host.base_hole_mm = hole.map((point) => point.slice());
    const guest = regularPiece(220, 220, 40, 40, 1);
    guest.piece_key = "instance:guest";
    guest.piece_instance_id = "guest";
    guest.piece_id = 11;
    guest.glass_host_key = host.piece_key;
    guest.glass_host_piece_id = host.piece_id;
    const glass = sessionWith([host, guest]);
    const hosted = PositionGeometry.proposeDeltaMove(glass, host.piece_key, 30, 0);
    assert.equal(hosted.ok, true, hosted.code);
    const movedHost = applyCommands(glass, hosted.commands);
    assert.equal(movedHost.pieces[guest.piece_key].outline_mm[0][0], 250);
    assert.equal(movedHost.pieces[guest.piece_key].glass_host_key, host.piece_key);
}

testAxisMoveReproduction();
testTwoBlankReservations();
testRegularMovesTowardSpecial();
testMovingSpecialAwayAndFootprintMatch();
testUndoRedoRestoresReservation();
testDragSnapAndKeyboard();
testCrossBoard();
testOutsideAndBack();
testGroupMove();
testAlignmentKeepsKerf();
testRawSpecialAndOtherShapes();

console.log("board_editor_blank_reservation_move: ok");
