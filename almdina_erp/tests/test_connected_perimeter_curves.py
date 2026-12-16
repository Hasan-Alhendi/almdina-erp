"""Connected perimeter reorders approved cuts and keeps their arcs.

The perimeter is not a new offset. Straight sheets, curved outer doors, and
internal openings must keep the same covered edges and the same arc radii.
"""

from __future__ import annotations

import math
from unittest.mock import patch

from almdina_erp.almdina_erp.application.cnc.nc_export import build_simulation_nc
from almdina_erp.almdina_erp.application.cnc.program import (
    _apply_connected_perimeter,
    _entity,
    build_approved_cut_paths_document,
    compile_sheet_program,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import (
    segment_edge_multiset,
    split_segments_at_vertices,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    _sweep,
    arc_segment,
    circle_segment,
    line_segment,
    sample_segment,
)
from almdina_erp.tests.test_approved_cut_paths import _sheet_snapshot, _with_seal
from almdina_erp.tests.test_cnc_toolpath_coverage import (
    PRESETS,
    _compile,
    _piece,
    _rect,
)


MACHINE = {
    "retract_z_mm": 20,
    "production_approved": False,
    "distance_mode": "G90",
    "work_offset": "G54",
}


def _curved_piece(instance_id, label, x, y=20, size=160):
    outer = [(x, y), (x + size, y), (x + size, y + size), (x, y + size)]
    arc = arc_segment(
        (x + size, y + size / 2),
        (x + size / 2, y + size),
        (x + size / 2, y + size / 2),
        size / 2,
        ccw=True,
    )
    piece = _piece(instance_id, outer, label=label)
    piece["geometry"]["manufacturing"] = {
        "schema_version": 1,
        "loops": [{
            "role": "outer",
            "closed": True,
            "segments": [
                line_segment(outer[0], outer[1]),
                line_segment(outer[1], (x + size, y + size / 2)),
                arc,
                line_segment((x + size / 2, y + size), outer[3]),
                line_segment(outer[3], outer[0]),
            ],
        }],
    }
    return piece


def _ready_paths(program):
    paths = []
    for operation in program["operations"]:
        if operation["operation_key"] not in {"cut_path", "sheet_perimeter"}:
            continue
        paths.extend(path for path in operation["toolpaths"] if path.get("ready"))
    return paths


def _segments(program):
    segments = []
    for path in _ready_paths(program):
        points = [(float(point[0]), float(point[1])) for point in path["points"]]
        for start, end in zip(points, points[1:]):
            segments.append((start, end))
        if path.get("closed") and len(points) >= 3 and points[0] != points[-1]:
            segments.append((points[-1], points[0]))
    return segments


def _arcs(program):
    found = []
    for path in _ready_paths(program):
        for curve in path.get("curves") or []:
            if curve.get("kind") in {"arc", "circle"}:
                found.append(curve)
    return found


def _same_coverage(left, right):
    """Equal after a shared planar split, so a joined line matches its junction pieces."""

    left_segments = _segments(left)
    right_segments = _segments(right)
    vertices = [point for segment in left_segments + right_segments for point in segment]
    return segment_edge_multiset(
        split_segments_at_vertices(left_segments, extra_vertices=vertices, quantum=0.05),
        quantum=0.05,
    ) == segment_edge_multiset(
        split_segments_at_vertices(right_segments, extra_vertices=vertices, quantum=0.05),
        quantum=0.05,
    )


def _continuous(path):
    kinds = [motion["kind"] for motion in path["motions"]]
    plunges = [index for index, kind in enumerate(kinds) if kind == "plunge"]
    retracts = [index for index, kind in enumerate(kinds) if kind == "retract"]
    assert plunges and retracts
    for plunge in plunges:
        nxt = next(index for index in retracts if index > plunge)
        middle = kinds[plunge + 1:nxt]
        assert middle
        assert "plunge" not in middle
        assert "retract" not in middle


def _sealed(pieces):
    snapshot = _sheet_snapshot(pieces)
    for piece in pieces:
        piece["sheet_no"] = 1
    stored, sealed = _with_seal(pieces, snapshot)
    return stored, sealed


def test_rectangular_sheet_perimeter_preserves_straight_coverage():
    pieces = [
        _piece("a", _rect(0, 0, 100, 80), label="1.1"),
        _piece("b", _rect(105, 0, 100, 80), label="1.2"),
    ]
    stored, _sealed_doc = _sealed(pieces)
    separate = _compile(pieces, snapshot=stored)
    connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
    assert connected["ready"] is True
    assert _same_coverage(separate, connected)
    assert _arcs(connected) == []
    assert any(path["path_key"] == "cut_path:sheet_perimeter" for path in _ready_paths(connected))


def test_one_closed_curved_door_becomes_the_perimeter_and_keeps_the_arc():
    pieces = [_curved_piece("curve", "37", 40)]
    stored, sealed = _sealed(pieces)
    source_arc = next(
        segment for path in sealed["sheets"][0]["paths"] for segment in path["segments"] if segment["kind"] == "arc"
    )
    separate = _compile(pieces, snapshot=stored)
    connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
    assert connected["ready"] is True
    assert _same_coverage(separate, connected)
    arcs = _arcs(connected)
    separate_arcs = _arcs(separate)
    assert len(arcs) == 1
    assert arcs[0]["kind"] == "arc"
    assert arcs[0]["radius"] == source_arc["radius"] == separate_arcs[0]["radius"]
    assert arcs[0]["center"] == separate_arcs[0]["center"]
    perimeter = next(path for path in _ready_paths(connected) if path["path_key"] == "cut_path:sheet_perimeter")
    _continuous(perimeter)
    depths = {motion["depth_mm"] for motion in perimeter["motions"] if motion["kind"] == "cut"}
    separate_perimeter = next(path for path in _ready_paths(separate) if "cut_path" in path["path_key"])
    separate_depths = {motion["depth_mm"] for motion in separate_perimeter["motions"] if motion["kind"] == "cut"}
    assert depths == separate_depths == {18.5}
    package = build_simulation_nc(connected, machine_profile=MACHINE, sheet_no=1, settings_fingerprint="curve")
    assert package["verification"]["ok"] is True


def test_curved_outer_door_beside_a_rectangle_keeps_radius_and_coverage():
    pieces = [
        _piece("plain", _rect(0, 20, 100, 160), label="1.1"),
        _curved_piece("curve", "37", 105),
    ]
    stored, sealed = _sealed(pieces)
    source_radii = sorted(
        round(float(segment["radius"]), 6)
        for path in sealed["sheets"][0]["paths"]
        for segment in path["segments"]
        if segment["kind"] == "arc"
    )
    separate = _compile(pieces, snapshot=stored)
    connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
    assert separate["ready"] and connected["ready"]
    assert _same_coverage(separate, connected)
    assert sorted(round(float(arc["radius"]), 6) for arc in _arcs(connected)) == source_radii
    assert abs(sum(abs(_sweep(arc)) for arc in _arcs(separate)) - sum(abs(_sweep(arc)) for arc in _arcs(connected))) < 1e-6


def test_several_curved_outer_doors_keep_every_arc():
    pieces = [_curved_piece("left", "37.1", 0), _curved_piece("right", "37.2", 165)]
    stored, _sealed_doc = _sealed(pieces)
    separate = _compile(pieces, snapshot=stored)
    connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
    assert connected["ready"] is True
    assert len(_arcs(connected)) == len(_arcs(separate)) == 2
    assert _same_coverage(separate, connected)


def test_internal_curve_and_hole_stay_out_of_the_perimeter():
    hole = [[80, 80], [140, 80], [140, 140], [80, 140]]
    piece = _piece("body", _rect(0, 0, 400, 300), label="1.1", holes=[hole])
    inner = _curved_piece("inner", "37", 180, y=160, size=80)
    stored, _sealed_doc = _sealed([piece, inner])
    separate = _compile([piece, inner], snapshot=stored)
    connected = _compile([piece, inner], snapshot=stored, perimeter_join_mode="connected")
    assert connected["ready"] is True
    assert _same_coverage(separate, connected)
    perimeter = next(path for path in _ready_paths(connected) if path["path_key"] == "cut_path:sheet_perimeter")
    assert not any(curve.get("kind") in {"arc", "circle"} for curve in perimeter.get("curves") or [])
    assert any(path["path_key"].startswith("cut_path:body:hole") for path in _ready_paths(connected))
    assert any(
        curve.get("kind") == "arc"
        for path in _ready_paths(connected)
        if path is not perimeter
        for curve in path.get("curves") or []
    )


def test_disconnected_curved_sheet_is_rejected_and_coverage_is_not_invented():
    pieces = [_curved_piece("left", "37.1", 0), _piece("far", _rect(400, 400, 80, 60), label="9.1")]
    stored, _sealed_doc = _sealed(pieces)
    connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
    assert connected["ready"] is False
    assert "perimeter_components_disconnected" in {issue["code"] for issue in connected["issues"]}


def test_switching_perimeter_mode_does_not_change_or_recompute_approved_paths():
    pieces = [_piece("plain", _rect(0, 20, 100, 160), label="1.1"), _curved_piece("curve", "37", 105)]
    stored, sealed = _sealed(pieces)
    fingerprint = sealed["geometry_fingerprint"]
    with patch("almdina_erp.almdina_erp.application.cnc.program.cutter_center_paths", side_effect=AssertionError("offset")):
        for _ in range(3):
            separate = _compile(pieces, snapshot=stored)
            connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
            assert separate["ready"] and connected["ready"]
            assert _same_coverage(separate, connected)
    assert stored["approved_cut_paths"]["geometry_fingerprint"] == fingerprint
    again = build_approved_cut_paths_document(stored, pieces, manufacturing_mode="generated")
    assert again["geometry_fingerprint"] == fingerprint


def test_depth_change_and_reopen_keep_the_curved_perimeter():
    pieces = [_curved_piece("curve", "37", 40)]
    stored, _sealed_doc = _sealed(pieces)
    finish = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
    shallow = _compile(
        pieces,
        snapshot=stored,
        perimeter_join_mode="connected",
        operation_presets={"cut_path": "Shallow"},
    )
    assert _same_coverage(finish, shallow)
    assert [arc["radius"] for arc in _arcs(finish)] == [arc["radius"] for arc in _arcs(shallow)]
    finish_depths = {motion["depth_mm"] for path in _ready_paths(finish) for motion in path["motions"] if motion["kind"] == "cut"}
    shallow_depths = {motion["depth_mm"] for path in _ready_paths(shallow) for motion in path["motions"] if motion["kind"] == "cut"}
    assert finish_depths != shallow_depths
    multipass = dict(PRESETS)
    multipass["Finish"] = {**PRESETS["Finish"], "pass_depth_mm": 6}
    layered = compile_sheet_program(
        sheet_no=1,
        pieces=pieces,
        snapshot=stored,
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        operation_order=["cut_path"],
        known_presets=multipass,
        perimeter_join_mode="connected",
    )
    perimeter = next(path for path in _ready_paths(layered) if path["path_key"] == "cut_path:sheet_perimeter")
    depths = {motion["depth_mm"] for motion in perimeter["motions"] if motion["kind"] == "cut"}
    assert {6.0, 12.0, 18.5} <= depths
    _continuous(perimeter)


def test_internal_circle_is_not_flattened_or_made_part_of_the_perimeter():
    circle = circle_segment((40, 40), 15)
    sampled = sample_segment(circle)
    opening = _entity(
        layer="CUT_PATH",
        points=sampled,
        closed=True,
        entity_type="CIRCLE",
        role="tool_center",
        ring="hole",
        curves=(circle,),
    )
    frame = _entity(
        layer="CUT_PATH",
        points=[(0, 0), (120, 0), (120, 80), (0, 80)],
        closed=True,
        entity_type="LWPOLYLINE",
        role="tool_center",
        ring="outer",
    )
    blocked = []
    rebuilt = _apply_connected_perimeter(
        [frame, opening],
        uploaded=None,
        blocked_path=lambda code, _key: blocked.append(code),
    )
    assert blocked == []
    circles = [curve for entity in rebuilt if entity.role == "tool_center" for curve in entity.curves if curve.get("kind") == "circle"]
    assert len(circles) == 1
    assert circles[0]["radius"] == 15
    assert circles[0]["center"] == (40, 40)
    perimeter = next(entity for entity in rebuilt if entity.path_key == "cut_path:sheet_perimeter")
    assert all(curve.get("kind") != "circle" for curve in perimeter.curves)


def test_arc_split_at_a_real_junction_stays_on_the_same_circle():
    """A perimeter vertex in the middle of an approved arc becomes a sub-arc."""

    arc = arc_segment((0, 0), (80, 0), (40, 0), 40, ccw=True)
    sampled = sample_segment(arc)
    junction = sampled[len(sampled) // 2]
    line = [(junction[0] - 30, junction[1]), junction, (junction[0] + 30, junction[1])]
    # The arc is the outer bulge. The line crosses it at a sample point, so the
    # network junction is real and the two arc pieces must share center and radius.
    bulge = _entity(
        layer="CUT_PATH",
        points=sampled,
        closed=False,
        entity_type="LWPOLYLINE",
        role="tool_center",
        ring="outer",
        curves=(arc,),
    )
    cross = _entity(
        layer="CUT_PATH",
        points=line,
        closed=False,
        entity_type="LWPOLYLINE",
        role="tool_center",
        ring="open",
    )
    frame = _entity(
        layer="CUT_PATH",
        points=[(-20, -20), (100, -20), (100, 80), (-20, 80)],
        closed=True,
        entity_type="LWPOLYLINE",
        role="tool_center",
        ring="outer",
    )
    blocked = []
    rebuilt = _apply_connected_perimeter(
        [frame, bulge, cross],
        uploaded=None,
        blocked_path=lambda code, _key: blocked.append(code),
    )
    assert blocked == []
    restored = [
        curve
        for entity in rebuilt
        if entity.role == "tool_center"
        for curve in entity.curves
        if curve.get("kind") == "arc"
    ]
    assert restored
    assert {round(float(curve["radius"]), 6) for curve in restored} == {40.0}
    assert {tuple(round(float(value), 6) for value in curve["center"]) for curve in restored} == {(40.0, 0.0)}
    assert math.isclose(sum(abs(_sweep(curve)) for curve in restored), abs(_sweep(arc)), abs_tol=1e-6)
