"""General rejoin of connected cutter-center fragments after shared-cut merge."""

from __future__ import annotations

import math

import pytest

from almdina_erp.almdina_erp.application.cnc.nc_export import build_simulation_nc
from almdina_erp.almdina_erp.application.cnc.program import build_approved_cut_paths_document
from almdina_erp.almdina_erp.domain.cnc.program import chain_line_paths
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import (
    classify_saw_center_segments,
    cutter_center_from_manufacturing,
    cutter_center_paths,
    cutter_center_segments,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    arc_segment,
    line_segment,
    sample_loop,
)
from almdina_erp.almdina_erp.domain.cutting.path_rejoin import (
    flatten_cutter_paths,
    rejoin_cutter_paths,
)
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import CutterCenterPath
from almdina_erp.tests.test_approved_cut_paths import _sheet_snapshot, _with_seal
from almdina_erp.tests.test_cnc_toolpath_coverage import PRESETS, _compile, _paths, _piece, _rect
from almdina_erp.tests.test_connected_perimeter_curves import MACHINE


KERF = 5.0
RADIUS = KERF / 2.0


def _ring(x, y, width, height):
    return ((x, y), (x + width, y), (x + width, y + height), (x, y + height))


def _glass(x, y, width, height, margin):
    return (
        _ring(x, y, width, height),
        (_ring(x + margin, y + margin, width - 2 * margin, height - 2 * margin),),
    )


def _coverage_match(shapes, paths, radius=RADIUS):
    observed = flatten_cutter_paths(paths)
    expected = cutter_center_segments(shapes, radius)
    assert classify_saw_center_segments(observed, expected) == "match"
    assert sum(math.dist(*segment) for segment in observed) == pytest.approx(
        sum(math.dist(*segment) for segment in expected),
        abs=0.05,
    )


def _closed_holes(paths):
    return [path for path in paths if path.closed]


def _glass_piece(instance_id, x, y, width, height, margin, label):
    outer = _rect(x, y, width, height)
    hole = _rect(x + margin, y + margin, width - 2 * margin, height - 2 * margin)
    return _piece(
        instance_id,
        outer,
        holes=[hole],
        label=label,
        piece_type="Glass",
        glass_margin_mm=margin,
    )


def test_one_glass_door_keeps_one_closed_inner_path():
    shapes = [_glass(10, 10, 400, 600, 50)]
    paths = cutter_center_paths(shapes, RADIUS)
    assert len(paths) == 2
    assert all(path.closed for path in paths)
    _coverage_match(shapes, paths)


def test_two_adjacent_glass_doors_keep_one_closed_inner_path_each():
    shapes = [_glass(10, 10, 400, 600, 50), _glass(415, 10, 400, 600, 50)]
    paths = cutter_center_paths(shapes, RADIUS)
    holes = _closed_holes(paths)
    assert len(holes) == 2
    assert all(len(path.points) == 4 for path in holes)
    _coverage_match(shapes, paths)


def test_two_separated_glass_doors_keep_closed_rings():
    shapes = [_glass(10, 10, 400, 600, 50), _glass(430, 10, 400, 600, 50)]
    paths = cutter_center_paths(shapes, RADIUS)
    assert len(paths) == 4
    assert all(path.closed for path in paths)
    _coverage_match(shapes, paths)


def test_ten_adjacent_glass_doors_keep_ten_closed_inner_paths():
    shapes = [_glass(10 + index * 405, 10, 400, 600, 50) for index in range(10)]
    paths = cutter_center_paths(shapes, RADIUS)
    assert len(_closed_holes(paths)) == 10
    _coverage_match(shapes, paths)


def test_glass_and_regular_doors_on_the_same_sheet():
    shapes = [
        _glass(10, 10, 400, 600, 50),
        (_ring(415, 10, 300, 600), ()),
        (_ring(10, 615, 300, 400), ()),
    ]
    paths = cutter_center_paths(shapes, RADIUS)
    assert len(_closed_holes(paths)) == 1
    _coverage_match(shapes, paths)


def test_special_door_with_one_rectangular_opening():
    shapes = [(_ring(0, 0, 400, 500), (_ring(80, 90, 180, 220),))]
    paths = cutter_center_paths(shapes, RADIUS)
    assert len(paths) == 2
    assert all(path.closed for path in paths)
    _coverage_match(shapes, paths)


def test_special_door_with_multiple_openings():
    shapes = [(_ring(0, 0, 500, 600), (_ring(40, 40, 120, 140), _ring(250, 300, 160, 180)))]
    paths = cutter_center_paths(shapes, RADIUS)
    assert len(paths) == 3
    assert all(path.closed for path in paths)
    _coverage_match(shapes, paths)


def _stadium_loop(x, y, width, height):
    radius = height / 2.0
    left = (x + radius, y + radius)
    right = (x + width - radius, y + radius)
    return [
        line_segment((left[0], y), (right[0], y)),
        arc_segment((right[0], y), (right[0], y + height), right, radius, ccw=True),
        line_segment((right[0], y + height), (left[0], y + height)),
        arc_segment((left[0], y + height), (left[0], y), left, radius, ccw=True),
    ]


def test_special_door_with_bulged_opening_keeps_arcs():
    outer = _ring(0, 0, 500, 400)
    hole_loop = _stadium_loop(80, 120, 240, 120)
    hole = sample_loop(hole_loop, closed=True)
    outer_loop = [line_segment(a, b) for a, b in zip(outer, [*outer[1:], outer[0]])]
    paths = cutter_center_from_manufacturing(
        [(outer, [hole], [outer_loop, hole_loop])],
        RADIUS,
    )
    assert any(path.closed for path in paths)
    assert any(segment["kind"] == "arc" for path in paths for segment in path.curves)
    hole_paths = [path for path in paths if path.closed and any(segment["kind"] == "arc" for segment in path.curves)]
    assert len(hole_paths) == 1
    observed = flatten_cutter_paths(paths)
    assert observed
    assert sum(math.dist(*segment) for segment in observed) > 0


def test_connected_line_and_arc_fragments_rejoin():
    line = CutterCenterPath(((0.0, 0.0), (40.0, 0.0)), False)
    arc = CutterCenterPath(
        ((40.0, 0.0), (70.0, 30.0), (40.0, 60.0)),
        False,
        (arc_segment((40.0, 0.0), (40.0, 60.0), (40.0, 30.0), 30.0, ccw=True),),
    )
    tail = CutterCenterPath(((40.0, 60.0), (0.0, 60.0)), False)
    rejoined = rejoin_cutter_paths([line, arc, tail])
    assert len(rejoined) == 1
    assert rejoined[0].closed is False
    assert any(segment["kind"] == "arc" for segment in rejoined[0].curves)
    assert flatten_cutter_paths(rejoined)


def test_rejoin_reverses_a_fragment_and_flips_arc_direction():
    first = CutterCenterPath(((0.0, 0.0), (30.0, 0.0)), False)
    arc = CutterCenterPath(
        ((30.0, 40.0), (50.0, 20.0), (30.0, 0.0)),
        False,
        (arc_segment((30.0, 40.0), (30.0, 0.0), (30.0, 20.0), 20.0, ccw=False),),
    )
    rejoined = rejoin_cutter_paths([first, arc])
    assert len(rejoined) == 1
    curves = rejoined[0].curves
    assert curves[0]["kind"] == "line"
    assert curves[1]["kind"] == "arc"
    assert curves[1]["start"] == pytest.approx((30.0, 0.0))
    assert curves[1]["end"] == pytest.approx((30.0, 40.0))
    assert curves[1]["ccw"] is True


def test_shared_cuts_are_not_repeated_after_rejoin():
    shapes = [(_ring(0, 0, 200, 400), ()), (_ring(205, 0, 200, 400), ())]
    paths = cutter_center_paths(shapes, RADIUS)
    observed = flatten_cutter_paths(paths)
    shared = [
        segment
        for segment in observed
        if abs(segment[0][0] - 202.5) < 0.05 and abs(segment[1][0] - 202.5) < 0.05
    ]
    assert len(shared) == 1
    _coverage_match(shapes, paths)


def test_branch_points_are_not_force_joined():
    branch = [
        CutterCenterPath(((0.0, 0.0), (10.0, 0.0)), False),
        CutterCenterPath(((10.0, 0.0), (20.0, 0.0)), False),
        CutterCenterPath(((10.0, 0.0), (10.0, 12.0)), False),
    ]
    rejoined = rejoin_cutter_paths(branch)
    assert len(rejoined) == 3
    chained = chain_line_paths([((0.0, 0.0), (10.0, 0.0)), ((10.0, 0.0), (20.0, 0.0)), ((10.0, 0.0), (10.0, 12.0))])
    assert len(chained) == 3


def test_separated_paths_are_not_joined():
    paths = [
        CutterCenterPath(((0.0, 0.0), (10.0, 0.0)), False),
        CutterCenterPath(((10.2, 0.0), (20.0, 0.0)), False),
    ]
    rejoined = rejoin_cutter_paths(paths)
    assert len(rejoined) == 2


def test_different_operation_groups_are_not_merged():
    paths = [
        CutterCenterPath(((0.0, 0.0), (10.0, 0.0)), False),
        CutterCenterPath(((10.0, 0.0), (20.0, 0.0)), False),
    ]
    rejoined = rejoin_cutter_paths(paths, groups=["CUT_PATH", "Liner"])
    assert len(rejoined) == 2


def test_already_closed_contour_stays_independent():
    closed = CutterCenterPath(_ring(0, 0, 40, 30), True)
    touching = CutterCenterPath(((40.0, 0.0), (60.0, 0.0)), False)
    rejoined = rejoin_cutter_paths([closed, touching])
    assert any(path.closed and path.points == closed.points for path in rejoined)
    assert any(not path.closed for path in rejoined)


def test_rejoin_preserves_coverage_without_adding_or_dropping_cuts():
    fragments = [
        CutterCenterPath(((0.0, 0.0), (20.0, 0.0)), False),
        CutterCenterPath(((20.0, 0.0), (20.0, 15.0)), False),
        CutterCenterPath(((20.0, 15.0), (0.0, 15.0)), False),
        CutterCenterPath(((0.0, 15.0), (0.0, 0.0)), False),
    ]
    before = flatten_cutter_paths(fragments)
    rejoined = rejoin_cutter_paths(fragments)
    after = flatten_cutter_paths(rejoined)
    assert len(rejoined) == 1 and rejoined[0].closed
    assert classify_saw_center_segments(after, before) == "match"


def test_sealed_glass_paths_keep_hole_identity_and_direction():
    pieces = [
        _glass_piece("g1", 10, 10, 400, 600, 50, "1.1"),
        _glass_piece("g2", 415, 10, 400, 600, 50, "2.1"),
    ]
    snapshot = _sheet_snapshot(pieces)
    stored, sealed = _with_seal(pieces, snapshot)
    paths = sealed["sheets"][0]["paths"]
    holes = [path for path in paths if path["closed"] and ":hole:" in path["path_id"]]
    assert len(holes) == 2
    assert {path["piece_instance_id"] for path in holes} == {"g1", "g2"}
    assert all(path["ring"] == "hole" for path in holes)
    program = _compile(pieces, snapshot=stored)
    cuts = _paths(program, "cut_path")
    hole_cuts = [path for path in cuts if path["closed"] and ":hole:" in path["path_key"]]
    assert len(hole_cuts) == 2
    for path in hole_cuts:
        assert sum(1 for motion in path["motions"] if motion["kind"] == "plunge") == 1


def test_connected_perimeter_and_line_chaining_stay_available():
    pieces = [
        _piece("A", _rect(40, 40, 300, 400), label="A"),
        _piece("B", _rect(345, 40, 250, 200), label="B"),
    ]
    separate = _compile(pieces, perimeter_join_mode="separate")
    connected = _compile(pieces, perimeter_join_mode="connected")
    assert separate["ready"] is True
    assert connected["ready"] is True
    assert any(path["path_key"] == "cut_path:sheet_perimeter" for path in _paths(connected, "sheet_perimeter"))
    chained = chain_line_paths([((0.0, 0.0), (10.0, 0.0)), ((10.0, 0.0), (20.0, 0.0))])
    assert len(chained) == 1


def test_generated_absent_upload_and_nc_use_the_same_rejoined_holes():
    pieces = [
        _glass_piece("g1", 10, 10, 400, 600, 50, "1.1"),
        _glass_piece("g2", 415, 10, 400, 600, 50, "2.1"),
    ]
    snapshot = _sheet_snapshot(pieces)
    stored, sealed = _with_seal(pieces, snapshot)
    generated = build_approved_cut_paths_document(snapshot, pieces, manufacturing_mode="generated")
    assert generated["sheets"][0]["paths"] == sealed["sheets"][0]["paths"]
    program = _compile(pieces, snapshot=stored)
    nc = build_simulation_nc(program, machine_profile=MACHINE, sheet_no=1, settings_fingerprint="rejoin")
    hole_cuts = [path for path in _paths(program, "cut_path") if path["closed"] and ":hole:" in path["path_key"]]
    assert len(hole_cuts) == 2
    assert nc["verification"]["ok"] is True
    for path in hole_cuts:
        plunges = [motion for motion in path["motions"] if motion["kind"] == "plunge"]
        retracts = [motion for motion in path["motions"] if motion["kind"] == "retract"]
        assert len(plunges) == 1
        assert len(retracts) == 1

    generated_program = _compile(pieces, snapshot=snapshot, manufacturing_mode="generated")
    generated_holes = [
        path for path in _paths(generated_program, "cut_path") if path["closed"] and ":hole:" in path["path_key"]
    ]
    assert len(generated_holes) == 2


def test_lwpolyline_and_line_fragments_rejoin():
    polyline = CutterCenterPath(((0.0, 0.0), (10.0, 0.0), (10.0, 8.0)), False)
    line = CutterCenterPath(((10.0, 8.0), (0.0, 8.0)), False)
    rejoined = rejoin_cutter_paths([polyline, line])
    assert len(rejoined) == 1
    assert rejoined[0].points[0] == pytest.approx((0.0, 0.0))
    assert rejoined[0].points[-1] == pytest.approx((0.0, 8.0))


def test_lwpolyline_fragments_rejoin_into_one_closed_path():
    left = CutterCenterPath(((0.0, 0.0), (20.0, 0.0), (20.0, 12.0)), False)
    right = CutterCenterPath(((20.0, 12.0), (0.0, 12.0), (0.0, 0.0)), False)
    rejoined = rejoin_cutter_paths([left, right])
    assert len(rejoined) == 1 and rejoined[0].closed
    assert classify_saw_center_segments(
        flatten_cutter_paths(rejoined),
        flatten_cutter_paths([left, right]),
    ) == "match"


def test_arc_fragments_rejoin_and_keep_true_arcs():
    first = CutterCenterPath(
        ((10.0, 0.0), (7.0, 7.0), (0.0, 10.0)),
        False,
        (arc_segment((10.0, 0.0), (0.0, 10.0), (0.0, 0.0), 10.0, ccw=True),),
    )
    second = CutterCenterPath(
        ((0.0, 10.0), (-7.0, 7.0), (-10.0, 0.0)),
        False,
        (arc_segment((0.0, 10.0), (-10.0, 0.0), (0.0, 0.0), 10.0, ccw=True),),
    )
    rejoined = rejoin_cutter_paths([first, second])
    assert len(rejoined) == 1
    assert rejoined[0].closed is False
    assert [segment["kind"] for segment in rejoined[0].curves] == ["arc", "arc"]


def test_arc_and_lwpolyline_fragments_rejoin():
    polyline = CutterCenterPath(((0.0, 0.0), (30.0, 0.0), (30.0, 10.0)), False)
    arc = CutterCenterPath(
        ((30.0, 10.0), (50.0, 30.0), (30.0, 50.0)),
        False,
        (arc_segment((30.0, 10.0), (30.0, 50.0), (30.0, 30.0), 20.0, ccw=True),),
    )
    rejoined = rejoin_cutter_paths([polyline, arc])
    assert len(rejoined) == 1
    assert any(segment["kind"] == "arc" for segment in rejoined[0].curves)
    assert rejoined[0].points[0] == pytest.approx((0.0, 0.0))


def test_special_multi_hole_identity_survives_shared_outer_cuts():
    pieces = [
        _piece(
            "s1",
            _rect(0, 0, 500, 600),
            holes=[_rect(40, 40, 120, 140), _rect(250, 300, 160, 180)],
            label="S1",
            piece_type="Special",
        ),
        _piece("r1", _rect(505, 0, 300, 600), label="R1"),
    ]
    stored, sealed = _with_seal(pieces, _sheet_snapshot(pieces))
    holes = [path for path in sealed["sheets"][0]["paths"] if path["closed"] and path["ring"] == "hole"]
    assert len(holes) == 2
    assert {path["piece_instance_id"] for path in holes} == {"s1"}
    assert all(":hole:" in path["path_id"] for path in holes)
    assert sealed["sheets"][0]["paths"][0]["ring"] == "hole"
    program = _compile(pieces, snapshot=stored)
    hole_cuts = [path for path in _paths(program, "cut_path") if path["closed"] and ":hole:" in path["path_key"]]
    assert len(hole_cuts) == 2
    assert all(sum(1 for motion in path["motions"] if motion["kind"] == "plunge") == 1 for path in hole_cuts)


def test_dxf_operational_and_nc_consume_the_same_rejoined_holes():
    from almdina_erp.almdina_erp.services.dxf_export_service import _attach_curve_cutter_export

    pieces = [
        _glass_piece("g1", 10, 10, 400, 600, 50, "1.1"),
        _glass_piece("g2", 415, 10, 400, 600, 50, "2.1"),
    ]
    snapshot = _sheet_snapshot(pieces)
    snapshot["sheets"][0]["pieces"] = pieces
    stored, sealed = _with_seal(pieces, snapshot)
    export_plan = {
        "kerf_mm": 5,
        "full_board_width_cm": 122,
        "full_board_length_cm": 244,
        "sheets": stored["sheets"],
        "approved_cut_paths": sealed,
    }
    _attach_curve_cutter_export(export_plan, 5)
    loops = export_plan["sheets"][0]["cutter_manufacturing"]
    closed_loops = [loop for loop in loops if loop["closed"]]
    assert len(closed_loops) == 2
    program = _compile(pieces, snapshot=stored)
    hole_cuts = [path for path in _paths(program, "cut_path") if path["closed"] and ":hole:" in path["path_key"]]
    assert len(hole_cuts) == 2
    nc = build_simulation_nc(program, machine_profile=MACHINE, sheet_no=1, settings_fingerprint="rejoin-dxf")
    assert nc["verification"]["ok"] is True
    for path in hole_cuts:
        assert sum(1 for motion in path["motions"] if motion["kind"] == "plunge") == 1
        assert sum(1 for motion in path["motions"] if motion["kind"] == "retract") == 1


def test_board_editor_plan_seals_rejoined_glass_holes():
    from almdina_erp.almdina_erp.domain.cutting.board_editor_plan_materialize import (
        materialize_plan_snapshot,
    )
    from almdina_erp.tests.test_board_editor_plan_materialize import (
        draft_payload,
        layout_rows,
        projection,
        projection_piece,
        source_snapshot,
    )

    pieces = [
        projection_piece(
            "g1",
            1,
            10,
            10,
            400,
            600,
            piece_type="Glass",
            hole=[[50, 50], [350, 50], [350, 550], [50, 550]],
        ),
        projection_piece(
            "g2",
            2,
            415,
            10,
            400,
            600,
            piece_type="Glass",
            hole=[[50, 50], [350, 50], [350, 550], [50, 550]],
        ),
    ]
    snapshot = materialize_plan_snapshot(
        draft=draft_payload(layout_rows(pieces)),
        projection=projection(pieces),
        source_snapshot=source_snapshot(pieces),
        machine_type="CNC Router",
        source_plan_name="PLAN-SRC",
        expected_draft_version=1,
        source_content_revision="rev-1",
        source_input_fingerprint="fp-1",
    )
    snapshot["kerf_mm"] = 5
    sealed_pieces = []
    for sheet in snapshot["sheets"]:
        for piece in sheet["pieces"]:
            piece["sheet_no"] = sheet["sheet_no"]
            sealed_pieces.append(piece)
    stored, sealed = _with_seal(sealed_pieces, snapshot)
    holes = [path for path in sealed["sheets"][0]["paths"] if path["closed"] and path["ring"] == "hole"]
    assert len(holes) == 2
    assert {path["piece_instance_id"] for path in holes} == {"g1", "g2"}
    program = _compile(sealed_pieces, snapshot=stored)
    assert len([path for path in _paths(program, "cut_path") if path["closed"] and ":hole:" in path["path_key"]]) == 2


def test_uploaded_dxf_without_cut_path_generates_rejoined_holes():
    pieces = [
        _glass_piece("g1", 10, 10, 400, 600, 50, "1.1"),
        _glass_piece("g2", 415, 10, 400, 600, 50, "2.1"),
    ]
    snapshot = _sheet_snapshot(pieces)
    snapshot["saw_center_status"] = "Absent"
    generated = build_approved_cut_paths_document(snapshot, pieces, manufacturing_mode="generated")
    holes = [path for path in generated["sheets"][0]["paths"] if path["closed"] and path["ring"] == "hole"]
    assert len(holes) == 2
    program = _compile(pieces, snapshot=snapshot, manufacturing_mode="generated")
    hole_cuts = [path for path in _paths(program, "cut_path") if path["closed"] and ":hole:" in path["path_key"]]
    assert len(hole_cuts) == 2
    assert all(sum(1 for motion in path["motions"] if motion["kind"] == "plunge") == 1 for path in hole_cuts)


def test_stadium_opening_stays_closed_when_outer_cuts_are_shared():
    outer = _ring(0, 0, 500, 400)
    hole_loop = _stadium_loop(80, 120, 240, 120)
    hole = sample_loop(hole_loop, closed=True)
    outer_loop = [line_segment(a, b) for a, b in zip(outer, [*outer[1:], outer[0]])]
    neighbor = _ring(505, 0, 300, 400)
    neighbor_loop = [line_segment(a, b) for a, b in zip(neighbor, [*neighbor[1:], neighbor[0]])]
    paths = cutter_center_from_manufacturing(
        [
            (outer, [hole], [outer_loop, hole_loop]),
            (neighbor, [], [neighbor_loop]),
        ],
        RADIUS,
    )
    holes = [path for path in paths if path.closed and any(segment["kind"] == "arc" for segment in path.curves)]
    assert len(holes) == 1
    assert flatten_cutter_paths(paths)
