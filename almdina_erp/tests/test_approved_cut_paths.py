"""Approved CUT_PATH is the only cutter-center geometry after approval.

These tests prove the operational file and the manufacturing DXF consume the
sealed paths, and that a matching upload is not replaced by a fresh offset.
"""

from __future__ import annotations

import time
from unittest.mock import patch

import pytest

from almdina_erp.almdina_erp.application.cnc.nc_export import build_simulation_nc
from almdina_erp.almdina_erp.application.cnc.program import (
    build_approved_cut_paths_document,
    compile_sheet_program,
)
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
    MachiningSetupError,
    apply_reversed_directions,
    effective_operational_program,
)
from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import (
    ApprovedCutPathsError,
    DISPOSITION_LEGACY,
    DISPOSITION_SEALED,
)
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import (
    classify_saw_center_segments,
    cutter_center_paths,
    cutter_center_segments,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    arc_segment,
    line_segment,
    sample_loop,
)
from almdina_erp.tests.test_cnc_toolpath_coverage import (
    PRESETS,
    _codes,
    _compile,
    _paths,
    _piece,
    _rect,
    _snapshot,
)


MACHINE = {
    "retract_z_mm": 20,
    "production_approved": False,
    "distance_mode": "G90",
    "work_offset": "G54",
}


def _sheet_snapshot(pieces, *, kerf_mm=5, sheet_no=1, length_cm=244, width_cm=122):
    snapshot = _snapshot(kerf_mm=kerf_mm)
    snapshot["sheets"] = [
        {
            "sheet_no": sheet_no,
            "full_width_cm": width_cm,
            "full_length_cm": length_cm,
            "applied_trim_width_cm": 0,
            "applied_trim_length_cm": 0,
            "pieces": [],
        }
    ]
    for piece in pieces:
        piece["sheet_no"] = sheet_no
    return snapshot


def _with_seal(pieces, snapshot, mode="generated", uploaded_by_sheet=None):
    sealed = build_approved_cut_paths_document(
        snapshot,
        pieces,
        manufacturing_mode=mode,
        uploaded_by_sheet=uploaded_by_sheet,
    )
    stored = dict(snapshot)
    stored["approved_cut_paths"] = sealed
    return stored, sealed


def _cut_paths(program):
    return _paths(program, "cut_path")


def _same_cycle(left, right):
    """Closed rings match even when the cut starts at another corner or runs backwards."""

    if len(left) != len(right) or not left:
        return False
    rings = (list(left), list(reversed(left)))
    for ring in rings:
        for index in range(len(ring)):
            if ring[index:] + ring[:index] == list(right):
                return True
    return False


def _network_close(left, right, tolerance=0.05):
    def vertices(paths):
        points = []
        for path in paths:
            for point in path["points"]:
                points.append((float(point[0]), float(point[1])))
        return points

    def near(point, others):
        return any(abs(point[0] - other[0]) <= tolerance and abs(point[1] - other[1]) <= tolerance for other in others)

    left_points = vertices(left)
    right_points = vertices(right)
    return all(near(point, right_points) for point in left_points) and all(
        near(point, left_points) for point in right_points
    )


def _engine_calls():
    return patch.multiple(
        "almdina_erp.almdina_erp.application.cnc.program",
        cutter_center_paths=lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("cutter_center_paths")),
        cutter_center_from_manufacturing=lambda *args, **kwargs: (_ for _ in ()).throw(
            AssertionError("cutter_center_from_manufacturing")
        ),
        cutter_center_segments=lambda *args, **kwargs: (_ for _ in ()).throw(AssertionError("cutter_center_segments")),
    )


def test_rectangular_system_plan_seals_once_and_reuses_the_same_geometry():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    fresh = _compile(pieces, snapshot=snapshot)
    stored, sealed = _with_seal(pieces, snapshot)
    assert sealed["disposition"] == DISPOSITION_SEALED
    assert sealed["coordinate_system"] == "usable_sheet_mm"
    assert sealed["kerf_mm"] == 5
    with _engine_calls():
        again = _compile(pieces, snapshot=stored)
        repeated = _compile(pieces, snapshot=stored, operation_presets={"cut_path": "Shallow"})
    assert again["ready"] is True
    assert _network_close(_cut_paths(fresh), _cut_paths(again))
    assert _network_close(_cut_paths(again), _cut_paths(repeated))
    assert [path["path_key"] for path in _cut_paths(again)] == [path["path_key"] for path in _cut_paths(fresh)]
    shallow = _cut_paths(repeated)[0]["motions"]
    finish = _cut_paths(again)[0]["motions"]
    assert {motion["depth_mm"] for motion in shallow if motion["kind"] == "cut"} != {
        motion["depth_mm"] for motion in finish if motion["kind"] == "cut"
    }
    package = build_simulation_nc(again, machine_profile=MACHINE, sheet_no=1, settings_fingerprint="sealed")
    assert package["verification"]["ok"] is True
    cut_xy = [
        (round(float(motion["x_mm"]), 3), round(float(motion["y_mm"]), 3))
        for motion in finish
        if motion["kind"] == "cut"
    ]
    center_xy = [(round(float(point[0]), 3), round(float(point[1]), 3)) for point in _cut_paths(again)[0]["points"]]
    assert _same_cycle(center_xy, cut_xy)


def test_uploaded_matching_centers_are_not_replaced_by_a_split_network():
    """Two touching doors: the engine splits shared centers, the DXF keeps two rings."""

    kerf = 5.0
    length = 2440.0
    left = _rect(0, 0, 100, 80)
    right = _rect(105, 0, 100, 80)
    pieces = [
        _piece("left", left, label="1.1"),
        _piece("right", right, label="1.2"),
    ]
    snapshot = _sheet_snapshot(pieces)

    def to_sheet(points):
        return [(point[0], length - point[1]) for point in points]

    sheet_shapes = [(to_sheet(left), []), (to_sheet(right), [])]
    placed = []
    for shape in sheet_shapes:
        placed.extend(cutter_center_paths([shape], kerf / 2))
    combined = cutter_center_paths(sheet_shapes, kerf / 2)
    assert len(combined) > len(placed)
    observed = []
    cut_paths = []
    for path in placed:
        points = list(path.points)
        observed.extend(list(zip(points, points[1:])) + [(points[-1], points[0])])
        cut_paths.append({"points": points, "closed": True, "curves": []})
    assert classify_saw_center_segments(observed, cutter_center_segments(sheet_shapes, kerf / 2)) == "match"
    uploaded = {
        "units": "mm",
        "origin": (0.0, 0.0),
        "cut_segments": observed,
        "cut_paths": cut_paths,
        "overlays": [],
    }
    program = _compile(pieces, snapshot=snapshot, manufacturing_mode="uploaded_present", uploaded=uploaded)
    assert "cut_path_does_not_match_approved_centers" not in _codes(program)
    assert len(_cut_paths(program)) == len(placed)
    assert len(_cut_paths(program)) < len(combined)


def test_wrong_uploaded_centers_are_rejected_without_substitution():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    uploaded = {
        "units": "mm",
        "origin": (0.0, 0.0),
        "cut_segments": [((0.0, 0.0), (50.0, 0.0))],
        "cut_paths": [{"points": [(0.0, 0.0), (50.0, 0.0)], "closed": False, "curves": []}],
        "overlays": [],
    }
    program = _compile(pieces, snapshot=snapshot, manufacturing_mode="uploaded_present", uploaded=uploaded)
    assert "cut_path_does_not_match_approved_centers" in _codes(program)
    assert all(path.get("role") != "tool_center" for path in _cut_paths(program)) or not any(
        path.get("ready") for path in _cut_paths(program)
    )


def test_uploaded_without_cut_path_seals_the_generated_centers():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    stored, sealed = _with_seal(pieces, snapshot, mode="generated")
    assert sealed["sheets"][0]["paths"][0]["source"] == "generated"
    with _engine_calls():
        program = _compile(pieces, snapshot=stored, manufacturing_mode="generated")
    assert program["ready"] is True
    assert _cut_paths(program)


def test_legacy_plan_does_not_treat_cut_path_as_a_cutter_center():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    stored, sealed = _with_seal(pieces, snapshot, mode="uploaded_legacy")
    assert sealed["disposition"] == DISPOSITION_LEGACY
    assert sealed["sheets"] == []
    points = [(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 10.0)]
    segments = list(zip(points, points[1:])) + [(points[-1], points[0])]
    with _engine_calls():
        program = _compile(
            pieces,
            snapshot=stored,
            manufacturing_mode="uploaded_legacy",
            uploaded={"units": "mm", "origin": (0.0, 0.0), "cut_segments": segments, "cut_paths": [], "overlays": []},
        )
    assert "cut_path_is_piece_boundary" in _codes(program)


def test_hole_curve_and_shared_straight_edges_round_trip():
    hole = [[40, 40], [70, 40], [70, 70], [40, 70]]
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1", holes=[hole])]
    snapshot = _sheet_snapshot(pieces)
    fresh = _compile(pieces, snapshot=snapshot)
    stored, _sealed = _with_seal(pieces, snapshot)
    with _engine_calls():
        sealed_program = _compile(pieces, snapshot=stored)
    assert len(_cut_paths(sealed_program)) == len(_cut_paths(fresh))
    assert _network_close(_cut_paths(fresh), _cut_paths(sealed_program))


def test_curved_special_door_keeps_the_arc_without_recomputing():
    outer = [(100, 100), (300, 100), (300, 300), (100, 300)]
    arc = arc_segment((300, 200), (200, 300), (200, 200), 100, ccw=True)
    piece = _piece("curve", outer, label="37")
    piece["geometry"]["manufacturing"] = {
        "schema_version": 1,
        "loops": [
            {
                "role": "outer",
                "closed": True,
                "segments": [
                    line_segment((100, 100), (300, 100)),
                    line_segment((300, 100), (300, 200)),
                    arc,
                    line_segment((200, 300), (100, 300)),
                    line_segment((100, 300), (100, 100)),
                ],
            }
        ],
    }
    pieces = [piece]
    snapshot = _sheet_snapshot(pieces)
    stored, sealed = _with_seal(pieces, snapshot)
    kinds = [segment["kind"] for path in sealed["sheets"][0]["paths"] for segment in path["segments"]]
    assert "arc" in kinds
    with _engine_calls():
        program = _compile(pieces, snapshot=stored)
    assert program["ready"] is True
    assert any(segment.get("kind") == "arc" for path in _cut_paths(program) for segment in path.get("curves") or [])
    for path in _cut_paths(program):
        kinds = [motion["kind"] for motion in path["motions"]]
        if "retract" in kinds and "plunge" in kinds:
            assert kinds.index("retract") > kinds.index("plunge")
            middle = kinds[kinds.index("plunge") + 1:kinds.index("retract")]
            assert middle
            assert "retract" not in middle
            assert "plunge" not in middle


def test_multi_sheet_seal_follows_sheet_identity_not_visual_order():
    first = [_piece("a", _rect(0, 0, 100, 80), label="1.1")]
    second = [_piece("b", _rect(0, 0, 150, 90), label="2.1")]
    for piece in second:
        piece["sheet_no"] = 2
    snapshot = _snapshot()
    snapshot["sheets"] = [
        {"sheet_no": 2, "full_width_cm": 122, "full_length_cm": 244, "applied_trim_width_cm": 0, "applied_trim_length_cm": 0},
        {"sheet_no": 1, "full_width_cm": 122, "full_length_cm": 244, "applied_trim_width_cm": 0, "applied_trim_length_cm": 0},
    ]
    pieces = first + second
    stored, sealed = _with_seal(pieces, snapshot)
    assert [sheet["sheet_no"] for sheet in sealed["sheets"]] == [1, 2]
    with _engine_calls():
        sheet_two = compile_sheet_program(
            sheet_no=2,
            pieces=pieces,
            snapshot=stored,
            operation_presets={"cut_path": "Finish"},
            path_overrides={},
            operation_order=["cut_path"],
            known_presets=PRESETS,
            manufacturing_mode="generated",
        )
    assert _cut_paths(sheet_two)
    assert all(path["piece_instance_id"] == "b" for path in _cut_paths(sheet_two))


def test_geometry_change_blocks_stale_paths_and_tool_diameter_still_rejects():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    stored, _sealed = _with_seal(pieces, snapshot)
    moved = [_piece("door-a", _rect(30, 10, 200, 300), label="1.1")]
    with _engine_calls():
        blocked = _compile(moved, snapshot=stored)
    assert "approved_cut_paths_mismatch" in _codes(blocked)
    wide = _compile(pieces, snapshot=stored, operation_presets={"cut_path": "Wide"})
    assert "tool_diameter_kerf_mismatch" in _codes(wide)


def test_reverse_join_and_reload_do_not_recompute_or_move_the_center():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    stored, _sealed = _with_seal(pieces, snapshot)
    with _engine_calls():
        separate = _compile(pieces, snapshot=stored, perimeter_join_mode="separate")
        connected = _compile(pieces, snapshot=stored, perimeter_join_mode="connected")
        reloaded = _compile(pieces, snapshot=stored)
    assert _paths(separate, "sheet_perimeter") == []
    assert _paths(connected, "sheet_perimeter")
    assert _network_close(_cut_paths(separate), _paths(connected, "sheet_perimeter"))
    assert _network_close(_cut_paths(separate), _cut_paths(reloaded))
    reversed_program = apply_reversed_directions(
        separate,
        [{"path_key": _cut_paths(separate)[0]["path_key"], "geometry_id": ""}],
    )
    assert _cut_paths(reversed_program)[0]["points"] != _cut_paths(separate)[0]["points"]
    assert _network_close(_cut_paths(reversed_program), _cut_paths(separate))


def test_saved_operational_path_with_different_geometry_is_refused():
    pieces = [_piece("door-a", _rect(10, 10, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces)
    stored, _sealed = _with_seal(pieces, snapshot)
    program = _compile(pieces, snapshot=stored)
    path = _cut_paths(program)[0]
    compatible = {
        "toolpath_id": "tp-1",
        "paths": [{
            "path_key": path["path_key"],
            "operation_key": "cut_path",
            "closed": path["closed"],
            "points": path["points"],
            "motions": [
                {**motion, "depth_mm": 4.0} if motion.get("kind") == "cut" else motion
                for motion in path["motions"]
            ],
            "curves": path.get("curves") or [],
        }],
    }
    kept = effective_operational_program(program, snapshots=[compatible])
    assert _cut_paths(kept)[0]["points"] == path["points"]
    extra = {
        "toolpath_id": "tp-3",
        "paths": [{
            "path_key": "cut_path:extra",
            "operation_key": "cut_path",
            "closed": False,
            "points": [[0, 0], [10, 0]],
            "motions": [],
        }],
    }
    with pytest.raises(MachiningSetupError):
        effective_operational_program(program, snapshots=[extra])


def test_incomplete_seal_does_not_leave_a_partial_document():
    snapshot = _sheet_snapshot([])
    with pytest.raises(ApprovedCutPathsError) as error:
        build_approved_cut_paths_document(snapshot, [], manufacturing_mode="generated")
    assert error.value.code == "approved_cut_paths_incomplete"
    assert "approved_cut_paths" not in snapshot


def test_manufacturing_dxf_uses_sealed_paths_and_does_not_offset_again():
    from almdina_erp.almdina_erp.services.dxf_export_service import _attach_curve_cutter_export

    pieces = [_piece("door-a", _rect(100, 100, 200, 300), label="1.1")]
    snapshot = _sheet_snapshot(pieces, length_cm=100, width_cm=100)
    snapshot["sheets"][0]["pieces"] = pieces
    stored, sealed = _with_seal(pieces, snapshot)
    export_plan = {
        "kerf_mm": 5,
        "full_board_width_cm": 100,
        "full_board_length_cm": 100,
        "sheets": stored["sheets"],
        "approved_cut_paths": sealed,
    }
    with patch(
        "almdina_erp.almdina_erp.domain.cutting.cutter_center_paths.cutter_center_paths",
        side_effect=AssertionError("export offset"),
    ):
        _attach_curve_cutter_export(export_plan, 5)
    loops = export_plan["sheets"][0]["cutter_manufacturing"]
    assert loops
    sampled = sample_loop(loops[0]["segments"], closed=bool(loops[0]["closed"]))
    program = _compile(pieces, snapshot=stored)
    sheet_points = [(point[0], 1000 - point[1]) for point in sampled]
    assert _network_close([{"points": sheet_points}], _cut_paths(program))


def test_legacy_rectangular_export_still_offsets_once_on_the_server():
    from almdina_erp.almdina_erp.services.dxf_export_service import _attach_curve_cutter_export

    plan = {
        "kerf_mm": 5,
        "sheets": [{
            "sheet_no": 1,
            "pieces": [{"geometry": {"outer": _rect(100, 100, 200, 300), "holes": []}}],
        }],
    }
    _attach_curve_cutter_export(plan, 5)
    assert plan["sheets"][0]["cutter_manufacturing"]


def measure_sealed_versus_generated(sheets=8, doors=6):
    """Return seconds and engine invocations for a repeated operational open."""

    pieces = []
    snapshot = _snapshot()
    snapshot["sheets"] = []
    for sheet_no in range(1, sheets + 1):
        snapshot["sheets"].append({
            "sheet_no": sheet_no,
            "full_width_cm": 122,
            "full_length_cm": 244,
            "applied_trim_width_cm": 0,
            "applied_trim_length_cm": 0,
        })
        for door in range(doors):
            pieces.append(_piece(
                f"s{sheet_no}-d{door}",
                _rect(10 + door * 40, 10, 30, 50),
                label=f"{sheet_no}.{door}",
            ))
            pieces[-1]["sheet_no"] = sheet_no
    calls = {"generated": 0}

    def counting(*args, **kwargs):
        calls["generated"] += 1
        return cutter_center_paths(*args, **kwargs)

    started = time.perf_counter()
    with patch("almdina_erp.almdina_erp.application.cnc.program.cutter_center_paths", counting):
        for sheet_no in range(1, sheets + 1):
            _compile(pieces, snapshot=snapshot, sheet_no=sheet_no)
    generated_seconds = time.perf_counter() - started
    stored, _sealed = _with_seal(pieces, snapshot)
    started = time.perf_counter()
    with _engine_calls():
        for sheet_no in range(1, sheets + 1):
            compile_sheet_program(
                sheet_no=sheet_no,
                pieces=pieces,
                snapshot=stored,
                operation_presets={"cut_path": "Finish"},
                path_overrides={},
                operation_order=["cut_path"],
                known_presets=PRESETS,
                manufacturing_mode="generated",
            )
    sealed_seconds = time.perf_counter() - started
    return {
        "generated_seconds": round(generated_seconds, 4),
        "generated_engine_calls": calls["generated"],
        "sealed_seconds": round(sealed_seconds, 4),
        "sealed_engine_calls": 0,
    }


def _compile(pieces, snapshot, sheet_no=1, **kwargs):
    from almdina_erp.tests.test_cnc_toolpath_coverage import _compile as compile_one

    if sheet_no != 1:
        return compile_sheet_program(
            sheet_no=sheet_no,
            pieces=pieces,
            snapshot=snapshot,
            operation_presets={"cut_path": "Finish", **kwargs.get("operation_presets", {})},
            path_overrides={},
            operation_order=["cut_path"],
            known_presets=PRESETS,
            manufacturing_mode=kwargs.get("manufacturing_mode", "generated"),
        )
    return compile_one(pieces, snapshot=snapshot, **kwargs)
