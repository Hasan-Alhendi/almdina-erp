"""Toolpath coverage: kerf, mill reuse, uploaded plans, and units.

Fixtures are explicit. They do not claim a match to an ArtCAM sample.
"""

from __future__ import annotations

import json
from pathlib import Path

import ezdxf
import pytest

from almdina_erp.almdina_erp.application.cnc.nc_export import build_simulation_nc
from almdina_erp.almdina_erp.application.cnc.program import _hole_keys, _midpoint, compile_sheet_program
from almdina_erp.almdina_erp.application.cnc.machining_setup import (
    accept_sheet_machining,
    calculation_preset_injection,
    freeze_calculated_toolpath,
    remember_toolpath_on_association,
)
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
    MachiningSetupError,
    catalog_rows_from_program,
    effective_operational_program,
    normalize_associations,
    normalize_profile,
    toggle_reversed_path,
    vectors_from_paths,
)
from almdina_erp.almdina_erp.domain.cnc.nc_interpreter import interpret_nc
from almdina_erp.almdina_erp.domain.cnc.tool_preset import ToolPresetError
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import cutter_center_paths
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
    LinerPiece,
    sawn_liner_ends,
    transform_point,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    arc_segment,
    circle_segment,
    line_segment,
    sample_loop,
)
from almdina_erp.almdina_erp.domain.cutting.machining_overlay import (
    generate_liner_set_toolpaths,
    generate_toolpath,
)
from almdina_erp.almdina_erp.infrastructure.cutting.cnc_dxf_source import read_operational_dxf


APP_ROOT = Path(__file__).resolve().parents[1]
APPLICATION = APP_ROOT / "almdina_erp" / "application" / "cnc" / "program.py"


def _raw(**overrides):
    values = {
        "preset_name": "Finish",
        "tool_name": "Finish",
        "tool_number": "T9",
        "tool_diameter_mm": 5,
        "final_depth_mm": 18.5,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_min": 10200,
        "plunge_rate_mm_min": 1800,
        "pass_depth_mm": None,
        "enabled": True,
    }
    values.update(overrides)
    return values


PRESETS = {
    "Finish": _raw(),
    "Shallow": _raw(preset_name="Shallow", final_depth_mm=7, feed_rate_mm_min=8000),
    "Wide": _raw(preset_name="Wide", tool_diameter_mm=8),
}


def _rect(x, y, width, height):
    return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]


def _piece(instance_id, outer, **extra):
    piece = {
        "piece_instance_id": instance_id,
        "label": extra.pop("label", instance_id),
        "sheet_no": 1,
        "piece_type": "Regular",
        "extra_liner": 0,
        "extra_back_groove": 0,
        "extra_recessed_handle_cutout": 0,
        "geometry": {
            "schema_version": 1,
            "unit": "mm",
            "coordinate_space": "usable_sheet",
            "outer": outer,
            "holes": extra.pop("holes", []),
        },
    }
    piece.update(extra)
    return piece


def _snapshot(**extra):
    snapshot = {
        "kerf_mm": 5,
        "full_board_width_cm": 122,
        "full_board_length_cm": 244,
        "sheets": [
            {
                "sheet_no": 1,
                "full_width_cm": 122,
                "full_length_cm": 244,
                "applied_trim_width_cm": 0,
                "applied_trim_length_cm": 0,
            }
        ],
    }
    snapshot.update(extra)
    return snapshot


def _compile(pieces, **kwargs):
    presets = {
        "cut_path": "Finish",
        "liner": "Finish",
        "back_groove": "Finish",
        "recessed_handle_cutout": "Finish",
    }
    presets.update(kwargs.pop("operation_presets", {}))
    return compile_sheet_program(
        sheet_no=1,
        pieces=pieces,
        snapshot=kwargs.pop("snapshot", _snapshot()),
        operation_presets=presets,
        path_overrides=kwargs.pop("path_overrides", {}),
        operation_order=kwargs.pop(
            "operation_order",
            ["liner", "recessed_handle_cutout", "back_groove", "cut_path"],
        ),
        known_presets=PRESETS,
        cut_path_early_confirmed=kwargs.pop("cut_path_early_confirmed", False),
        manufacturing_mode=kwargs.pop("manufacturing_mode", "generated"),
        uploaded=kwargs.pop("uploaded", None),
        perimeter_join_mode=kwargs.pop("perimeter_join_mode", "separate"),
    )


def _paths(program, operation):
    for row in program["operations"]:
        if row["operation_key"] == operation:
            return row["toolpaths"]
    return []


def _motions(program):
    return [
        motion
        for operation in program["operations"]
        for path in operation["toolpaths"]
        for motion in path["motions"]
    ]


def _codes(program):
    found = [issue["code"] for issue in program["issues"]]
    for operation in program["operations"]:
        for path in operation["toolpaths"]:
            found.extend(path["issues"])
    return found


def _placed(piece):
    return {
        "piece_type": piece.get("piece_type") or "Regular",
        "width_cm": piece["original_width_cm"],
        "length_cm": piece["original_length_cm"],
        "x_mm": piece["x_mm"],
        "y_mm": piece["y_mm"],
        "quarter_turns": 1 if piece.get("rotated") else 0,
        "clipped_corner_position": piece.get("clipped_corner_position") or "Top Right",
        "clipped_corner_width_cm": piece.get("clipped_corner_width_cm") or 0,
        "clipped_corner_length_cm": piece.get("clipped_corner_length_cm") or 0,
    }


def _sheet_points(path, placement, *, length_mm=2440, trim_x=0, trim_y=0):
    width = placement["width_cm"] * 10
    height = placement["length_cm"] * 10
    placed = []
    for point in path:
        turned = transform_point(
            point,
            mirrored=False,
            quarter_turns=placement["quarter_turns"],
            width=width,
            height=height,
        )
        placed.append((turned[0] + placement["x_mm"], turned[1] + placement["y_mm"]))
    return [(trim_x + point[0], length_mm - trim_y - point[1]) for point in placed]


def _same_sequence(actual, expected):
    forward = [[round(point[0], 3), round(point[1], 3)] for point in expected]
    backward = list(reversed(forward))
    got = [[round(point[0], 3), round(point[1], 3)] for point in actual]
    return got == forward or got == backward


def _expected_mill(piece, kind, spec, *, diameter=5, length_mm=2440, trim_x=0, trim_y=0, width_mm=1220):
    placement = _placed(piece)
    liner = LinerPiece(
        placement["piece_type"],
        placement["width_cm"],
        placement["length_cm"],
        placement["clipped_corner_position"],
        placement["clipped_corner_width_cm"],
        placement["clipped_corner_length_cm"],
    )
    board = (-trim_x, -trim_y, width_mm - trim_x, length_mm - trim_y)
    start_sawn, end_sawn = sawn_liner_ends(
        liner,
        spec["side"],
        origin_mm=(placement["x_mm"], placement["y_mm"]),
        mirrored=False,
        quarter_turns=placement["quarter_turns"],
        board=board,
        start_cm=spec["start_cm"],
        length_cm=spec["length_cm"],
    )
    path = generate_toolpath(
        kind=kind,
        piece=liner,
        reference_side=spec["side"],
        offset_cm=spec["offset_cm"],
        width_cm=spec["width_cm"],
        start_cm=spec["start_cm"],
        length_cm=spec["length_cm"],
        cutter_diameter_mm=diameter,
        start_sawn=start_sawn,
        end_sawn=end_sawn,
    )
    return _sheet_points(path, placement, length_mm=length_mm, trim_x=trim_x, trim_y=trim_y)


def _mill_piece(instance_id="piece-a", **extra):
    extra.setdefault("original_width_cm", 40)
    extra.setdefault("original_length_cm", 80)
    extra.setdefault("x_mm", 100)
    extra.setdefault("y_mm", 80)
    return _piece(instance_id, _rect(100, 80, 400, 800), **extra)


def test_a_sheet_with_only_cut_path_is_ready_when_the_diameter_matches_the_kerf():
    program = _compile([_piece("piece-a", _rect(10, 20, 200, 300), label="1.1")])
    cuts = _paths(program, "cut_path")
    assert program["ready"] is True
    assert len(cuts) == 1
    assert cuts[0]["closed"] is True
    assert cuts[0]["preset"]["tool_diameter_mm"] == 5
    assert cuts[0]["preset_name"] == "Finish"
    assert _paths(program, "liner") == []
    shape = _rect(10, 20, 200, 300)
    sheet = [(point[0], 2440 - point[1]) for point in shape]
    expected = cutter_center_paths([(sheet, [])], 2.5)[0].points
    assert _same_sequence(cuts[0]["points"], expected)


@pytest.mark.parametrize("join", ["separate", "connected"])
def test_operational_shared_cuts_keep_curved_center_motions(join):
    center = (300.0, 300.0)
    radius = 100.0
    start = (center[0] + radius, center[1])
    end = (center[0], center[1] + radius)
    segments = [
        line_segment(center, start),
        arc_segment(start, end, center, radius, ccw=True),
        line_segment(end, center),
    ]
    if join == "connected":
        top_left, bottom_left, bottom_right = (300.0, 200.0), (300.0, 500.0), (400.0, 500.0)
        segments = [line_segment(top_left, bottom_left), line_segment(bottom_left, bottom_right),
                    line_segment(bottom_right, start), arc_segment(start, top_left, center, radius, ccw=False)]
    curved = _piece("curved", sample_loop(segments, closed=True), label="1.1")
    curved["geometry"]["manufacturing"] = {
        "loops": [{"closed": True, "role": "outer", "segments": segments}]
    }
    regular_shape = _rect(195, 200, 100, 300) if join == "connected" else _rect(195, 300, 100, 100)
    regular = _piece("regular", regular_shape, label="2.1")

    program = _compile([curved, regular], perimeter_join_mode=join)
    cuts = _paths(program, "cut_path") + _paths(program, "sheet_perimeter")

    assert program["ready"] is True, program["issues"]
    assert any(path["closed"] is False and len(path["points"]) == 2 for path in cuts)
    [cut] = [path for path in cuts if any(motion["kind"] == "arc" for motion in path["motions"])]
    [arc] = [motion for motion in cut["motions"] if motion["kind"] == "arc"]
    if join == "separate":
        assert [cut["motions"][0]["x_mm"], cut["motions"][0]["y_mm"]] == cut["points"][0]
        assert any(
            [arc["x_mm"], arc["y_mm"]] == pytest.approx(point)
            for point in cut["points"]
        )
        assert [motion["kind"] for motion in cut["motions"]].count("plunge") == 1
    else:
        assert cut["operation_key"] == "sheet_perimeter"
        assert [motion["kind"] for motion in cut["motions"]].count("plunge") == 1


def test_operational_curve_holes_keep_their_geometry_after_key_ordering():
    centers = [(100, 100), (220, 220)]
    circles = [circle_segment(center, 20) for center in centers]
    holes = [sample_loop([circle], closed=True) for circle in circles]
    if _hole_keys("piece", holes)[0][1] == 0:
        holes.reverse()
        centers.reverse()
        circles.reverse()
    assert _hole_keys("piece", holes)[0][1] == 1
    outer = _rect(30, 30, 300, 300)
    piece = _piece("piece", outer, holes=holes)
    piece["geometry"]["manufacturing"] = {"loops": [
        {"role": "outer", "closed": True, "segments": [
            line_segment(start, end) for start, end in zip(outer, outer[1:] + outer[:1])
        ]},
        *[{"role": "hole", "closed": True, "segments": [circle]} for circle in circles],
    ]}

    program = _compile([piece])
    cuts = {path["path_key"]: path for path in _paths(program, "cut_path")}

    assert program["ready"] is True
    for key, index in _hole_keys("piece", holes):
        points = cuts[key]["points"]
        assert max(point[0] for point in points) == pytest.approx(centers[index][0] + 17.5)


def test_tool_diameter_must_match_the_approved_kerf_and_is_not_recalculated():
    pieces = [_piece("piece-a", _rect(10, 20, 200, 300), label="1.1")]
    matched = _compile(pieces)
    mismatched = _compile(pieces, operation_presets={"cut_path": "Wide"})
    assert matched["ready"] is True
    assert mismatched["ready"] is False
    path = _paths(mismatched, "cut_path")[0]
    assert path["preset"]["tool_diameter_mm"] == 8
    assert path["preset_name"] == "Wide"
    assert "tool_diameter_kerf_mismatch" in path["issues"]
    assert path["motions"] == []
    assert path["points"] == _paths(matched, "cut_path")[0]["points"]
    wide = cutter_center_paths(
        [([(point[0], 2440 - point[1]) for point in _rect(10, 20, 200, 300)], [])],
        4,
    )[0].points
    assert not _same_sequence(path["points"], wide)


def test_cut_path_and_liner_use_the_existing_cutter_center():
    spec = {"side": "edge_width_top", "offset_cm": 2, "width_cm": 1.8, "start_cm": 0, "length_cm": 0}
    piece = _mill_piece(
        extra_liner=1,
        liner_reference_side=spec["side"],
        liner_offset_cm=spec["offset_cm"],
        liner_width_cm=spec["width_cm"],
    )
    program = _compile([piece])
    assert program["ready"] is True
    liner = _paths(program, "liner")
    assert len(liner) == 1
    assert liner[0]["closed"] is False
    assert liner[0]["path_key"] == "liner:piece-a:liner_1"
    assert liner[0]["preset_name"] == "Finish"
    assert _same_sequence(liner[0]["points"], _expected_mill(piece, "liner", spec))
    assert len(_paths(program, "cut_path")) == 1


def _read_uploaded_mills(tmp_path, pieces, overlays):
    document = ezdxf.new("R2010")
    document.header["$INSUNITS"] = 4
    for layer in ("SHEET_OUTLINE", "CUT_PATH", "Rear Groove", "Liner", "Handle Recess"):
        document.layers.add(layer)
    modelspace = document.modelspace()
    modelspace.add_lwpolyline(
        _rect(0, 0, 1220, 2440),
        close=True,
        dxfattribs={"layer": "SHEET_OUTLINE"},
    )
    for path in _paths(_compile(pieces), "cut_path"):
        modelspace.add_lwpolyline(path["points"], close=path["closed"], dxfattribs={"layer": "CUT_PATH"})
    for layer, points in overlays:
        if len(points) == 2:
            modelspace.add_line(*points, dxfattribs={"layer": layer})
        else:
            modelspace.add_lwpolyline(points, dxfattribs={"layer": layer})
    target = tmp_path / "uploaded-mills.dxf"
    document.saveas(target)
    return read_operational_dxf(str(target), sheet_no=1, boundary_allowance_mm=2.5)


def _rear_groove_piece(**extra):
    return _mill_piece(
        extra_back_groove=1,
        back_groove_reference_side="edge_width_top",
        back_groove_offset_cm=0.2,
        back_groove_width_cm=0.8,
        **extra,
    )


@pytest.fixture
def uploaded_rear_groove(tmp_path):
    piece = _rear_groove_piece()
    points = [(97.5, 2355.5), (502.5, 2355.5), (502.5, 2352.5), (97.5, 2352.5)]
    return piece, _read_uploaded_mills(tmp_path, [piece], [("Rear Groove", points)]), points


def test_uploaded_rear_groove_with_outside_midpoint_keeps_its_piece_binding(uploaded_rear_groove):
    """A valid compensated zigzag must not be owned by one sampled point."""

    piece, uploaded, groove_points = uploaded_rear_groove
    midpoint = _midpoint(uploaded["overlays"][0]["points"])

    program = _compile(
        [piece],
        manufacturing_mode="uploaded_present",
        uploaded=uploaded,
    )

    assert midpoint == (502.5, 2354.0)
    assert midpoint[0] > max(point[0] for point in piece["geometry"]["outer"])
    assert "toolpath_missing" not in _codes(program)
    [groove] = _paths(program, "back_groove")
    assert groove["path_key"] == "back_groove:piece-a:primary"
    assert groove["ready"] is True
    assert _same_sequence(groove["points"], groove_points)
    package = build_simulation_nc(
        program,
        machine_profile={
            "retract_z_mm": 20,
            "production_approved": False,
            "distance_mode": "G90",
            "work_offset": "G54",
        },
        sheet_no=1,
        settings_fingerprint="rear-groove-binding",
    )
    assert package["verification"]["ok"] is True


def _calculate_uploaded_association(
    pieces, uploaded, selection, *, local_values=None, saved=None, known_tools=PRESETS,
    tool="Finish", layer_presets=None,
):
    def compile_program(known, overrides):
        return compile_sheet_program(
            sheet_no=1,
            pieces=pieces,
            snapshot=_snapshot(),
            operation_presets={"cut_path": "Finish", **(layer_presets or {})},
            path_overrides=overrides,
            operation_order=["liner", "recessed_handle_cutout", "back_groove", "cut_path"],
            known_presets=known,
            manufacturing_mode="uploaded_present",
            uploaded=uploaded,
        )

    source = compile_program(known_tools, {})
    catalog = catalog_rows_from_program(source)
    if isinstance(selection, str):
        selection = {"kind": "layer", "operation_key": selection}
    elif callable(selection):
        selection = selection(catalog)
    profile = {
        "name": "Milling Profile",
        "profile_id": "profile:milling",
        "tool_preset": tool,
        "final_depth_mm": 10,
        "safe_z_mm": 5,
        "home_x_mm": 0,
        "home_y_mm": 0,
        "home_z_mm": 5,
    }
    saved = saved or {}
    incoming = {
        **saved.get("association", {}),
        "association_id": "association:milling",
        "name": "Milling",
        "profile_id": profile["profile_id"],
        "selection": selection,
        "local_values": {**saved.get("association", {}).get("local_values", {}), **(local_values or {})},
    }
    _, [association] = accept_sheet_machining(
        paths=catalog,
        profiles=[profile],
        associations=[incoming],
        known_tools=known_tools,
        snapshots=saved.get("snapshots", []),
    )
    known, overrides = calculation_preset_injection(association, known_tools, catalog=catalog)
    return source, association, compile_program(known, overrides)


def _selected_overlay(kind, piece_id="piece-a"):
    def select(catalog):
        [row] = [
            row for row in catalog
            if row["operation_key"] == kind and row["piece_instance_id"] == piece_id
        ]
        return {"kind": "selected_vectors", "vector_ids": [row["vector_id"]]}

    return select


@pytest.mark.parametrize("selection,depth", [
    ("back_groove", None),
    ("back_groove", 7),
    (_selected_overlay("back_groove"), None),
])
def test_uploaded_rear_groove_calculate_now_keeps_selected_vector(uploaded_rear_groove, selection, depth):
    piece, uploaded, points = uploaded_rear_groove
    source, association, program = _calculate_uploaded_association(
        [piece], uploaded, selection, local_values={"final_depth_mm": depth} if depth else None,
    )
    [before] = _paths(source, "back_groove")
    assert before["piece_instance_id"] == "piece-a"
    assert before["issues"] == ["mill_diameter_required"]
    [saved] = freeze_calculated_toolpath(
        association=association, toolpath_name="Milling", program=program, snapshots=[],
    )
    [after] = saved["paths"]
    for key in ("piece_instance_id", "vector_id", "path_key", "shape_id"):
        assert after[key] == before[key]
    assert saved["preset"]["tool_diameter_mm"] == 5
    assert _same_sequence(after["points"], points)
    assert {motion["depth_mm"] for motion in after["motions"] if motion["kind"] == "cut"} == {depth or 10}


@pytest.mark.parametrize("selection,expected", [
    ("back_groove", {"piece-a", "piece-b"}),
    (_selected_overlay("back_groove", "piece-b"), {"piece-b"}),
])
def test_uploaded_rear_groove_association_respects_adjacent_door_selection(tmp_path, selection, expected):
    left = _rear_groove_piece()
    right = _rear_groove_piece(instance_id="piece-b", x_mm=515)
    right["geometry"]["outer"] = _rect(515, 80, 400, 800)
    pieces = [left, right]
    generated = _compile(pieces)
    uploaded = _read_uploaded_mills(tmp_path, pieces, [
        ("Rear Groove", path["points"]) for path in _paths(generated, "back_groove")
    ])
    _, association, program = _calculate_uploaded_association(pieces, uploaded, selection)
    [saved] = freeze_calculated_toolpath(
        association=association, toolpath_name="Milling", program=program, snapshots=[],
    )
    assert len(saved["paths"]) == len(expected)
    assert {path["piece_instance_id"] for path in saved["paths"]} == expected
    for path in _paths(program, "back_groove"):
        assert path["ready"] == (path["piece_instance_id"] in expected)
        assert path["preset_name"].startswith("artcam-local:") == path["ready"]


def test_uploaded_association_keeps_independent_liners_and_handle_selectable(tmp_path):
    piece = _handle_piece(
        extra_liner=1,
        liner_width_cm=0.8,
        liner_specs_json=json.dumps({
            "width_cm": 0.8,
            "liners": [
                {"id": "liner_1", "side": "edge_width_top", "offset_cm": 2, "start_cm": 10, "length_cm": 20},
                {"id": "liner_2", "side": "edge_width_bottom", "offset_cm": 2, "start_cm": 10, "length_cm": 20},
            ],
        }),
    )
    generated = _compile([piece])
    uploaded = _read_uploaded_mills(tmp_path, [piece], [
        (layer, path["points"])
        for kind, layer in (("liner", "Liner"), ("recessed_handle_cutout", "Handle Recess"))
        for path in _paths(generated, kind)
    ])

    def select_one(catalog):
        liners = [row for row in catalog if row["operation_key"] == "liner"]
        assert len({row["vector_id"] for row in liners}) == 2
        return {"kind": "selected_vectors", "vector_ids": [liners[0]["vector_id"]]}

    for selection, kind in ((select_one, "liner"), ("recessed_handle_cutout", "recessed_handle_cutout")):
        source, association, program = _calculate_uploaded_association([piece], uploaded, selection)
        [saved] = freeze_calculated_toolpath(
            association=association, toolpath_name="Milling", program=program, snapshots=[],
        )
        [path] = saved["paths"]
        assert path["operation_key"] == kind
        assert [
            row["path_key"] for row in _paths(program, kind) if row["ready"]
        ] == [path["path_key"]]
        assert len(_paths(program, kind)) == len(_paths(source, kind))
        for row in _paths(program, kind):
            if row["vector_id"] != path["vector_id"]:
                assert not row["motions"] and not row["preset_name"]

    # A wrong, unselected liner still invalidates the uploaded group.
    bad_overlays = [{**overlay} for overlay in uploaded["overlays"]]
    upper_liner = max(
        (overlay for overlay in bad_overlays if overlay["layer"] == "Liner"),
        key=lambda overlay: overlay["points"][0][1],
    )
    upper_liner["points"] = [(x, y - 2) for x, y in upper_liner["points"]]
    _, association, program = _calculate_uploaded_association(
        [piece], {**uploaded, "overlays": bad_overlays}, select_one,
    )
    with pytest.raises(MachiningSetupError) as rejected:
        freeze_calculated_toolpath(
            association=association, toolpath_name="Milling", program=program, snapshots=[],
        )
    assert rejected.value.code == "mill_upload_mismatch"


def test_existing_logical_groove_association_still_resolves(uploaded_rear_groove):
    piece, uploaded, points = uploaded_rear_groove
    key = "back_groove:piece-a:primary"
    source, association, program = _calculate_uploaded_association(
        [piece], uploaded, {"kind": "selected_vectors", "vector_ids": [key]},
        layer_presets={"back_groove": "Finish"},
    )
    [before] = _paths(source, "back_groove")
    [saved] = freeze_calculated_toolpath(
        association=association, toolpath_name="Milling", program=program, snapshots=[],
    )
    [after] = saved["paths"]
    assert before["path_key"] == after["path_key"] == key
    assert _same_sequence(after["points"], points)


def test_uploaded_line_uses_the_same_vector_key_after_profile_injection(tmp_path):
    piece = _mill_piece(
        extra_back_groove=1,
        back_groove_reference_side="edge_width_top",
        back_groove_offset_cm=0.2,
        back_groove_width_cm=0.5,
    )
    points = [(97.5, 2355.5), (502.5, 2355.5)]
    uploaded = _read_uploaded_mills(tmp_path, [piece], [("Rear Groove", points)])
    assert uploaded["overlays"][0]["entity_type"] == "LINE"
    source, association, program = _calculate_uploaded_association([piece], uploaded, "back_groove")
    [before] = _paths(source, "back_groove")
    [saved] = freeze_calculated_toolpath(
        association=association, toolpath_name="Milling", program=program, snapshots=[],
    )
    [after] = saved["paths"]
    assert after["vector_id"] == before["vector_id"]
    assert after["shape_id"] == before["shape_id"]
    assert _same_sequence(after["points"], points)


def test_uploaded_groove_reopens_reverses_and_recalculates_frozen_nc(uploaded_rear_groove):
    piece, uploaded, points = uploaded_rear_groove
    selection = _selected_overlay("back_groove")
    source, association, calculated = _calculate_uploaded_association([piece], uploaded, selection)
    snapshots = freeze_calculated_toolpath(
        association=association, toolpath_name="Milling", program=calculated, snapshots=[],
    )
    [stored] = remember_toolpath_on_association([association], snapshots)
    saved = json.loads(json.dumps({"association": stored, "snapshots": snapshots}))
    assert saved["association"]["toolpath_id"] == snapshots[0]["toolpath_id"]
    reopened = effective_operational_program(source, snapshots=saved["snapshots"], associations=[saved["association"]])
    [first] = _paths(reopened, "back_groove")
    assert first["ready"] and _same_sequence(first["points"], points)
    directions = toggle_reversed_path([], reopened, first["path_key"], first["shape_id"])

    source, association, calculated = _calculate_uploaded_association(
        [piece], uploaded, saved["association"]["selection"], saved=saved,
        local_values={"final_depth_mm": 7},
    )
    updated = freeze_calculated_toolpath(
        association=association, toolpath_name="Milling", program=calculated, snapshots=saved["snapshots"],
    )
    [stored] = remember_toolpath_on_association([association], updated)
    effective = effective_operational_program(
        source, snapshots=updated, associations=[stored], reversed_path_keys=directions,
    )
    [reversed_path] = _paths(effective, "back_groove")
    assert reversed_path["ready"] and reversed_path["shape_id"] == first["shape_id"]
    assert reversed_path["points"] == list(reversed(first["points"]))
    package = build_simulation_nc(effective)
    assert package["verification"]["ok"]
    groove_moves = [
        (move.x_mm, move.y_mm, move.z_mm)
        for move in interpret_nc(package["text"]).motions
        if move.kind == "cut" and move.z_mm == -7
    ]
    assert groove_moves == [(x, y, -7) for x, y in reversed_path["points"][1:]]


@pytest.mark.parametrize("variant,code", [
    ("missing_path", "toolpath_missing"),
    ("wrong_geometry", "mill_upload_mismatch"),
    ("wrong_diameter", "tool_diameter_plan_mismatch"),
])
def test_uploaded_groove_calculate_now_rejects_invalid_inputs(uploaded_rear_groove, variant, code):
    piece, uploaded, points = uploaded_rear_groove
    if variant == "missing_path":
        uploaded = {**uploaded, "overlays": []}
    elif variant == "wrong_geometry":
        overlay = {**uploaded["overlays"][0], "points": [(x, y - 10) for x, y in points]}
        uploaded = {**uploaded, "overlays": [overlay]}
    tool = "Wrong" if variant == "wrong_diameter" else "Finish"
    known_tools = {**PRESETS, "Wrong": _raw(preset_name="Wrong", tool_diameter_mm=6)}
    _, association, program = _calculate_uploaded_association(
        [piece], uploaded, "back_groove", known_tools=known_tools, tool=tool,
    )
    with pytest.raises(MachiningSetupError) as rejected:
        freeze_calculated_toolpath(
            association=association, toolpath_name="Milling", program=program, snapshots=[],
        )
    assert rejected.value.code == code


def test_uploaded_groove_calculate_now_rejects_missing_profile_diameter(uploaded_rear_groove):
    piece, uploaded, _ = uploaded_rear_groove
    known_tools = {**PRESETS, "Missing": _raw(preset_name="Missing", tool_diameter_mm=None)}
    with pytest.raises((MachiningSetupError, ToolPresetError)) as rejected:
        _calculate_uploaded_association(
            [piece], uploaded, "back_groove", known_tools=known_tools, tool="Missing",
        )
    assert rejected.value.code == "tool_diameter_invalid"


def test_uploaded_overlay_binding_covers_liner_rear_groove_and_handle_recess():
    cases = (
        ("liner", "liner", "Liner"),
        ("back_groove", "back_groove", "Rear Groove"),
        ("recessed_handle_cutout", "recessed_handle", "Handle Recess"),
    )
    for kind, field_prefix, layer in cases:
        piece = _mill_piece(**{
            f"extra_{kind}": 1,
            f"{field_prefix}_reference_side": "edge_width_top",
            f"{field_prefix}_offset_cm": 0.2,
            f"{field_prefix}_width_cm": 0.8,
        })
        spec = {
            "side": "edge_width_top",
            "offset_cm": 0.2,
            "width_cm": 0.8,
            "start_cm": 0,
            "length_cm": 0,
        }
        generated = _compile([piece])
        cut_points = _paths(generated, "cut_path")[0]["points"]
        cut_segments = list(zip(cut_points, cut_points[1:])) + [(cut_points[-1], cut_points[0])]
        overlay = _expected_mill(piece, kind, spec)
        uploaded = _compile(
            [piece],
            manufacturing_mode="uploaded_present",
            uploaded={
                "units": "mm",
                "origin": (0, 0),
                "cut_segments": cut_segments,
                "overlays": [{
                    "layer": layer,
                    "points": overlay,
                    "closed": False,
                    "entity_type": "LWPOLYLINE",
                }],
            },
        )
        assert uploaded["ready"] is True
        assert "toolpath_missing" not in _codes(uploaded)
        assert _same_sequence(_paths(uploaded, kind)[0]["points"], overlay)


def test_uploaded_overlay_binding_uses_the_final_rotated_and_mirrored_geometry():
    piece = _mill_piece(
        rotated=1,
        corner_mirrored=1,
        extra_back_groove=1,
        back_groove_reference_side="edge_width_top",
        back_groove_offset_cm=0.2,
        back_groove_width_cm=0.8,
    )
    # The approved finished geometry already includes the quarter turn.
    piece["geometry"]["outer"] = _rect(100, 80, 800, 400)
    generated = _compile([piece])
    cut_points = _paths(generated, "cut_path")[0]["points"]
    cut_segments = list(zip(cut_points, cut_points[1:])) + [(cut_points[-1], cut_points[0])]
    approved_groove = _paths(generated, "back_groove")[0]["points"]

    uploaded = _compile(
        [piece],
        manufacturing_mode="uploaded_present",
        uploaded={
            "units": "mm",
            "origin": (0, 0),
            "cut_segments": cut_segments,
            "overlays": [{
                "layer": "Rear Groove",
                "points": approved_groove,
                "closed": False,
                "entity_type": "LWPOLYLINE",
            }],
        },
    )

    assert uploaded["ready"] is True
    assert _same_sequence(_paths(uploaded, "back_groove")[0]["points"], approved_groove)


def test_uploaded_mill_path_still_rejects_missing_and_mismatched_geometry():
    spec = {
        "side": "edge_width_top",
        "offset_cm": 0.2,
        "width_cm": 0.8,
        "start_cm": 0,
        "length_cm": 0,
    }
    piece = _mill_piece(
        extra_back_groove=1,
        back_groove_reference_side=spec["side"],
        back_groove_offset_cm=spec["offset_cm"],
        back_groove_width_cm=spec["width_cm"],
    )
    generated = _compile([piece])
    cut_points = _paths(generated, "cut_path")[0]["points"]
    cut_segments = list(zip(cut_points, cut_points[1:])) + [(cut_points[-1], cut_points[0])]
    base = {"units": "mm", "origin": (0, 0), "cut_segments": cut_segments}

    missing = _compile(
        [piece],
        manufacturing_mode="uploaded_present",
        uploaded={**base, "overlays": []},
    )
    wrong = [(x, y - 10) for x, y in _expected_mill(piece, "back_groove", spec)]
    mismatched = _compile(
        [piece],
        manufacturing_mode="uploaded_present",
        uploaded={
            **base,
            "overlays": [{
                "layer": "Rear Groove",
                "points": wrong,
                "closed": False,
                "entity_type": "LWPOLYLINE",
            }],
        },
    )

    assert "toolpath_missing" in _codes(missing)
    assert missing["ready"] is False
    assert "mill_upload_mismatch" in _codes(mismatched)
    assert mismatched["ready"] is False


def test_uploaded_overlay_with_equal_coverage_of_adjacent_pieces_is_not_guessed():
    left = _piece("piece-a", _rect(100, 80, 400, 800), label="1.1")
    right = _piece("piece-b", _rect(510, 80, 400, 800), label="2.1")
    generated = _compile([left, right])
    cut_segments = []
    for path in _paths(generated, "cut_path"):
        points = path["points"]
        cut_segments.extend(zip(points, points[1:]))
        if path["closed"]:
            cut_segments.append((points[-1], points[0]))

    rejected = _compile(
        [left, right],
        manufacturing_mode="uploaded_present",
        uploaded={
            "units": "mm",
            "origin": (0, 0),
            "cut_segments": cut_segments,
            # 50 mm lies in each door with a 10 mm gap between them.
            "overlays": [{
                "layer": "Rear Groove",
                "points": [(450, 2000), (560, 2000)],
                "closed": False,
                "entity_type": "LINE",
            }],
        },
    )

    assert "mill_overlay_owner_unresolved" in _codes(rejected)
    assert rejected["ready"] is False


def test_parametric_source_vectors_stay_visible_without_layer_presets():
    piece = _mill_piece(
        extra_liner=1,
        liner_reference_side="edge_width_top",
        liner_offset_cm=2,
        liner_width_cm=1.8,
        extra_back_groove=1,
        back_groove_reference_side="edge_long_left",
        back_groove_offset_cm=2,
        back_groove_width_cm=1.8,
        extra_recessed_handle_cutout=1,
        recessed_handle_reference_side="edge_width_bottom",
        recessed_handle_offset_cm=2,
        recessed_handle_width_cm=1.8,
    )
    program = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        operation_order=["liner", "recessed_handle_cutout", "back_groove", "cut_path"],
        known_presets=PRESETS,
    )
    for operation in ("liner", "recessed_handle_cutout", "back_groove"):
        paths = _paths(program, operation)
        assert len(paths) == 1
        assert len(paths[0]["points"]) >= 2
        assert paths[0]["ready"] is False
        assert paths[0]["motions"] == []
        assert "mill_diameter_required" in paths[0]["issues"]


def test_profile_diameter_resolves_source_vector_before_cutter_center():
    piece = _mill_piece(
        extra_liner=1,
        liner_reference_side="edge_width_top",
        liner_offset_cm=2,
        liner_width_cm=1.8,
    )
    source = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        operation_order=["liner", "cut_path"],
        known_presets=PRESETS,
    )
    catalog = catalog_rows_from_program(source)
    profile = normalize_profile(
        {
            "name": "Liner Profile",
            "tool_preset": "Finish",
            "final_depth_mm": 18.5,
            "safe_z_mm": 5,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 5,
        },
        known_tools=PRESETS,
        profile_id="profile:liner",
    )
    association = normalize_associations(
        [{
            "association_id": "association:liner",
            "name": "Liner",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "selected_vectors", "vector_ids": ["liner:piece-a:liner_1"]},
        }],
        profiles=[profile],
        catalog=vectors_from_paths(catalog),
    )[0]
    known, overrides = calculation_preset_injection(
        association,
        PRESETS,
        catalog=catalog,
    )
    calculated = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides=overrides,
        operation_order=["liner", "cut_path"],
        known_presets=known,
    )
    liner = _paths(calculated, "liner")[0]
    assert liner["ready"] is True
    assert liner["preset"]["tool_diameter_mm"] == 5
    assert liner["preset_name"].startswith("artcam-local:association:liner")
    assert len(liner["motions"]) > 0


def _handle_piece(**extra):
    values = {
        "extra_recessed_handle_cutout": 1,
        "recessed_handle_reference_side": "edge_width_bottom",
        "recessed_handle_offset_cm": 2,
        "recessed_handle_width_cm": 1.8,
        "recessed_handle_start_cm": 5,
        "recessed_handle_length_cm": 20,
    }
    values.update(extra)
    return _mill_piece(**values)


def _calculated_handle(piece, tool, *, snapshot=None, vector_id="recessed_handle_cutout:piece-a:primary"):
    source = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=snapshot or _snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        operation_order=["recessed_handle_cutout", "cut_path"],
        known_presets=PRESETS,
    )
    catalog = catalog_rows_from_program(source)
    known_tools = {**PRESETS, tool["preset_name"]: tool}
    profile = normalize_profile(
        {
            "name": "Handle Profile",
            "tool_preset": tool["preset_name"],
            "final_depth_mm": 10,
            "safe_z_mm": 5,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 5,
        },
        known_tools=known_tools,
        profile_id="profile:handle",
    )
    association = normalize_associations(
        [{
            "association_id": "association:handle",
            "name": "Handle",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "selected_vectors", "vector_ids": [vector_id]},
        }],
        profiles=[profile],
        catalog=vectors_from_paths(catalog),
    )[0]
    known, overrides = calculation_preset_injection(association, known_tools, catalog=catalog)
    calculated = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=snapshot or _snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides=overrides,
        operation_order=["recessed_handle_cutout", "cut_path"],
        known_presets=known,
    )
    return calculated, _paths(calculated, "recessed_handle_cutout")


def test_handle_profile_keeps_the_approved_path_and_still_cuts_depth_passes():
    piece = _handle_piece()
    spec = {
        "side": "edge_width_bottom",
        "offset_cm": 2,
        "width_cm": 1.8,
        "start_cm": 5,
        "length_cm": 20,
    }
    approved = _expected_mill(piece, "recessed_handle_cutout", spec, diameter=5)
    fine = _raw(
        preset_name="Handle Fine",
        tool_name="Handle Fine",
        tool_diameter_mm=5,
        stepdown_mm=4,
        stepover_size_mm=2,
        stepover_percent=40,
    )
    coarse = _raw(
        preset_name="Handle Coarse",
        tool_name="Handle Coarse",
        tool_diameter_mm=12,
        stepdown_mm=4,
        stepover_size_mm=1,
        stepover_percent=10,
    )
    without_stepover = _raw(
        preset_name="Handle Plain",
        tool_name="Handle Plain",
        tool_diameter_mm=8,
        stepdown_mm=4,
    )
    calculated, handles = _calculated_handle(piece, fine)
    assert len(handles) == 1
    assert handles[0]["ready"] is True
    assert "stepover_invalid" not in _codes(calculated)
    assert _same_sequence(handles[0]["points"], approved)
    _other, other_handles = _calculated_handle(piece, coarse)
    assert other_handles[0]["ready"] is False
    assert "tool_diameter_plan_mismatch" in other_handles[0]["issues"]
    assert other_handles[0]["motions"] == []
    assert _same_sequence(other_handles[0]["points"], approved)
    plain, plain_handles = _calculated_handle(piece, without_stepover)
    assert plain_handles[0]["ready"] is False
    assert "stepover_invalid" not in _codes(plain)
    assert "tool_diameter_plan_mismatch" in plain_handles[0]["issues"]
    assert _same_sequence(plain_handles[0]["points"], approved)
    cut_depths = {
        float(motion["depth_mm"])
        for motion in handles[0]["motions"]
        if motion["kind"] == "cut"
    }
    assert cut_depths == {4.0, 8.0, 10.0}
    expected_xy = [
        (round(float(point[0]), 6), round(float(point[1]), 6))
        for point in handles[0]["points"][1:]
    ]
    for depth in cut_depths:
        actual_xy = [
            (round(float(motion["x_mm"]), 6), round(float(motion["y_mm"]), 6))
            for motion in handles[0]["motions"]
            if motion["kind"] == "cut" and float(motion["depth_mm"]) == depth
        ]
        assert actual_xy == expected_xy


def test_uploaded_and_stored_handle_paths_are_reused_without_a_new_distribution():
    tool = _raw(
        preset_name="Handle Fine",
        tool_name="Handle Fine",
        tool_diameter_mm=5,
        stepdown_mm=4,
        stepover_size_mm=2,
        stepover_percent=40,
    )
    stored = _handle_piece(
        overlays=[{
            "kind": "recessed_handle_cutout",
            "layer": "Handle Recess",
            "geometry": {
                "unit": "mm",
                "coordinate_space": "usable_sheet",
                "path": [[140, 200], [260, 200], [260, 230], [140, 230]],
                "closed": False,
                "toolpath": True,
                "entity_type": "LWPOLYLINE",
            },
        }],
    )
    stored_program = compile_sheet_program(
        sheet_no=1,
        pieces=[stored],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish", "recessed_handle_cutout": "Handle Fine"},
        path_overrides={},
        operation_order=["recessed_handle_cutout", "cut_path"],
        known_presets={**PRESETS, "Handle Fine": tool},
    )
    stored_handle = _paths(stored_program, "recessed_handle_cutout")[0]
    assert stored_handle["ready"] is True
    assert "stepover_invalid" not in _codes(stored_program)
    assert _same_sequence(
        stored_handle["points"],
        [(140, 2440 - 200), (260, 2440 - 200), (260, 2440 - 230), (140, 2440 - 230)],
    )
    piece = _handle_piece()
    uploaded_points = [(150.0, 2000.0), (280.0, 2000.0), (280.0, 1900.0)]
    uploaded = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish", "recessed_handle_cutout": "Handle Fine"},
        path_overrides={},
        operation_order=["recessed_handle_cutout", "cut_path"],
        known_presets={**PRESETS, "Handle Fine": tool},
        manufacturing_mode="uploaded_present",
        uploaded={
            "units": "mm",
            "origin": (0, 0),
            "cut_segments": [],
            "overlays": [{
                "layer": "Handle Recess",
                "points": uploaded_points,
                "closed": False,
                "entity_type": "LWPOLYLINE",
            }],
        },
    )
    uploaded_handle = _paths(uploaded, "recessed_handle_cutout")[0]
    assert uploaded_handle["ready"] is True
    assert "stepover_invalid" not in _codes(uploaded)
    assert _same_sequence(uploaded_handle["points"], uploaded_points)
    assert uploaded_handle["motions"]


def test_selected_profile_only_calculates_the_selected_liner_source_vector():
    piece = _mill_piece(
        extra_liner=1,
        liner_width_cm=1.8,
        liner_specs_json=json.dumps({
            "width_cm": 1.8,
            "liners": [
                {"id": "liner_1", "side": "edge_width_top", "offset_cm": 2, "start_cm": 0, "length_cm": 20},
                {"id": "liner_2", "side": "edge_long_left", "offset_cm": 2, "start_cm": 0, "length_cm": 20},
            ],
        }),
    )
    source = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        operation_order=["liner", "cut_path"],
        known_presets=PRESETS,
    )
    catalog = catalog_rows_from_program(source)
    profile = normalize_profile(
        {
            "name": "Selected Liner Profile",
            "tool_preset": "Finish",
            "final_depth_mm": 18.5,
            "safe_z_mm": 5,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 5,
        },
        known_tools=PRESETS,
        profile_id="profile:selected-liner",
    )
    association = normalize_associations(
        [{
            "association_id": "association:selected-liner",
            "name": "One liner",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "selected_vectors", "vector_ids": ["liner:piece-a:liner_2"]},
        }],
        profiles=[profile],
        catalog=vectors_from_paths(catalog),
    )[0]
    known, overrides = calculation_preset_injection(association, PRESETS, catalog=catalog)
    calculated = compile_sheet_program(
        sheet_no=1,
        pieces=[piece],
        snapshot=_snapshot(),
        operation_presets={"cut_path": "Finish"},
        path_overrides=overrides,
        operation_order=["liner", "cut_path"],
        known_presets=known,
    )
    liners = _paths(calculated, "liner")
    selected = next(path for path in liners if path["path_key"].endswith("liner_2"))
    untouched = next(path for path in liners if path["path_key"].endswith("liner_1"))
    assert selected["ready"] is True
    assert selected["preset"]["tool_diameter_mm"] == 5
    assert untouched["ready"] is False
    assert "mill_diameter_required" in untouched["issues"]
    assert untouched["motions"] == []


def test_four_operations_and_a_closed_region_are_not_the_same_thing():
    spec = {"side": "edge_long_left", "offset_cm": 3, "width_cm": 1.6, "start_cm": 4, "length_cm": 20}
    piece = _mill_piece(
        extra_liner=1,
        liner_reference_side="edge_width_top",
        liner_offset_cm=2,
        liner_width_cm=1.8,
        extra_back_groove=1,
        back_groove_reference_side=spec["side"],
        back_groove_offset_cm=spec["offset_cm"],
        back_groove_width_cm=spec["width_cm"],
        back_groove_start_cm=spec["start_cm"],
        back_groove_length_cm=spec["length_cm"],
        extra_recessed_handle_cutout=1,
        recessed_handle_reference_side="edge_width_bottom",
        recessed_handle_offset_cm=2,
        recessed_handle_width_cm=1.8,
        recessed_handle_start_cm=10,
        recessed_handle_length_cm=18,
    )
    program = _compile([piece])
    assert program["ready"] is True
    assert [row["operation_key"] for row in program["operations"]] == [
        "liner",
        "recessed_handle_cutout",
        "back_groove",
        "cut_path",
    ]
    groove = _paths(program, "back_groove")[0]
    liner = _paths(program, "liner")[0]
    handle = _paths(program, "recessed_handle_cutout")[0]
    assert groove["closed"] is False and handle["closed"] is False
    assert groove["path_key"] == "back_groove:piece-a:primary"
    assert handle["path_key"] == "recessed_handle_cutout:piece-a:primary"
    assert _same_sequence(groove["points"], _expected_mill(piece, "back_groove", spec))
    assert _same_sequence(
        handle["points"],
        _expected_mill(
            piece,
            "recessed_handle_cutout",
            {"side": "edge_width_bottom", "offset_cm": 2, "width_cm": 1.8, "start_cm": 10, "length_cm": 18},
        ),
    )
    assert liner["display_paths"]
    assert handle["display_paths"]
    assert all(len(path) >= 2 for path in liner["display_paths"])
    assert all(len(path) >= 2 for path in handle["display_paths"])
    assert handle["display_paths"][0] != handle["points"]
    assert handle["motions"], "preview-only source lines must not replace cutter-center NC motions"
    dxf_snapshot = _snapshot(
        liner_tool_diameter_mm=5,
        handle_recess_tool_diameter_mm=5,
        rear_groove_tool_diameter_mm=5,
    )
    dxf_program = _compile([piece], snapshot=dxf_snapshot)
    dxf_liner = _paths(dxf_program, "liner")[0]
    dxf_handle = _paths(dxf_program, "recessed_handle_cutout")[0]
    assert _same_sequence(dxf_liner["display_paths"][0], dxf_liner["points"])
    assert _same_sequence(dxf_handle["display_paths"][0], dxf_handle["points"])
    pending = _compile(
        [piece],
        snapshot=dxf_snapshot,
        operation_presets={
            "liner": "",
            "recessed_handle_cutout": "",
            "back_groove": "",
        },
    )
    pending_liner = _paths(pending, "liner")[0]
    pending_handle = _paths(pending, "recessed_handle_cutout")[0]
    assert pending_liner["ready"] is False and len(pending_liner["points"]) == 2
    assert pending_handle["ready"] is False and len(pending_handle["points"]) == 2
    assert len(pending_liner["display_paths"][0]) > 2
    assert len(pending_handle["display_paths"][0]) > 2
    closed = _compile([
        _piece(
            "piece-a",
            _rect(0, 0, 200, 400),
            overlays=[{
                "kind": "liner",
                "layer": "Liner",
                "geometry": {
                    "schema_version": 1,
                    "unit": "mm",
                    "coordinate_space": "usable_sheet",
                    "path": [[20, 20], [80, 20], [80, 80], [20, 80]],
                    "closed": True,
                },
            }],
        )
    ])
    assert "region_not_supported" in _codes(closed)
    assert _motions(closed) == [] or _paths(closed, "liner")[0]["motions"] == []
    assert closed["ready"] is False


def test_closed_region_with_mill_settings_becomes_the_existing_zigzag():
    piece = _mill_piece(
        extra_liner=1,
        liner_reference_side="edge_width_top",
        liner_offset_cm=2,
        liner_width_cm=1.8,
        overlays=[{
            "kind": "liner",
            "layer": "Liner",
            "geometry": {
                "schema_version": 1,
                "unit": "mm",
                "coordinate_space": "usable_sheet",
                "path": [[110, 90], [490, 90], [490, 110], [110, 110]],
                "closed": True,
            },
        }],
    )
    program = _compile([piece])
    paths = _paths(program, "liner")
    assert program["ready"] is True
    assert len(paths) == 1
    assert paths[0]["closed"] is False
    assert len(paths[0]["points"]) > 4
    assert paths[0]["path_key"].startswith("liner:piece-a:")
    assert _same_sequence(
        paths[0]["points"],
        _expected_mill(
            piece,
            "liner",
            {"side": "edge_width_top", "offset_cm": 2, "width_cm": 1.8, "start_cm": 0, "length_cm": 0},
        ),
    )


def test_five_liners_inherit_one_preset_until_one_path_is_overridden():
    specs = [
        {"id": "liner_1", "side": "edge_width_top", "offset_cm": 2, "start_cm": 0, "length_cm": 30},
        {"id": "liner_2", "side": "edge_long_left", "offset_cm": 3, "start_cm": 5, "length_cm": 20},
        {"id": "liner_3", "side": "edge_long_right", "offset_cm": 3, "start_cm": 5, "length_cm": 20},
        {"id": "liner_4", "side": "edge_width_bottom", "offset_cm": 2, "start_cm": 0, "length_cm": 20},
        {"id": "liner_5", "side": "edge_width_top", "offset_cm": 8, "start_cm": 10, "length_cm": 15},
    ]
    piece = _mill_piece(
        extra_liner=1,
        liner_width_cm=1.6,
        liner_specs_json=json.dumps({"width_cm": 1.6, "liners": specs}),
    )
    program = _compile([piece])
    paths = _paths(program, "liner")
    assert len(paths) == 5
    assert {path["preset_name"] for path in paths} == {"Finish"}
    assert {path["preset"]["final_depth_mm"] for path in paths} == {18.5}
    assert all(path["ready"] and not path["closed"] for path in paths)
    changed = _compile([piece], operation_presets={"liner": "Shallow"})
    assert {path["preset"]["final_depth_mm"] for path in _paths(changed, "liner")} == {7}
    assert {path["preset_name"] for path in _paths(changed, "cut_path")} == {"Finish"}
    target = next(path["path_key"] for path in paths if path["path_key"].endswith("liner_3"))
    overridden = _compile([piece], path_overrides={target: "Shallow"})
    chosen = next(path for path in _paths(overridden, "liner") if path["path_key"] == target)
    others = [path for path in _paths(overridden, "liner") if path["path_key"] != target]
    assert chosen["preset"]["final_depth_mm"] == 7
    assert {path["preset"]["final_depth_mm"] for path in others} == {18.5}
    assert overridden["ready"] is True


def test_overlapping_liners_are_milled_once_and_a_split_preset_is_rejected():
    specs = [
        {"id": "liner_1", "side": "edge_width_top", "offset_cm": 2, "start_cm": 0, "length_cm": 0},
        {"id": "liner_2", "side": "edge_width_top", "offset_cm": 2.4, "start_cm": 0, "length_cm": 0},
    ]
    piece = _mill_piece(
        extra_liner=1,
        liner_width_cm=1.8,
        liner_specs_json=json.dumps({"width_cm": 1.8, "liners": specs}),
    )
    placement = _placed(piece)
    liner = LinerPiece("Regular", 40, 80)
    board = (0, 0, 1220, 2440)
    sawn = [
        sawn_liner_ends(
            liner,
            spec["side"],
            origin_mm=(100, 80),
            mirrored=False,
            quarter_turns=0,
            board=board,
            start_cm=0,
            length_cm=0,
        )
        for spec in specs
    ]
    expected = generate_liner_set_toolpaths(
        piece=liner,
        specs=specs,
        width_cm=1.8,
        cutter_diameter_mm=5,
        start_sawn=[item[0] for item in sawn],
        end_sawn=[item[1] for item in sawn],
    )
    program = _compile([piece])
    paths = _paths(program, "liner")
    assert len(expected) == 2
    assert len(paths) == 2
    assert any(path["path_key"] == "liner:piece-a:liner_1" for path in paths)
    assert not any(path["path_key"].endswith("liner_2") for path in paths)
    assert any(":merged:" in path["path_key"] for path in paths)
    for path in paths:
        assert any(
            _same_sequence(path["points"], _sheet_points(candidate, placement))
            for candidate in expected
        )
    assert program["ready"] is True
    rejected = _compile([piece], path_overrides={"liner:piece-a:liner_2": "Shallow"})
    assert rejected["ready"] is False
    assert "merged_mill_preset_ambiguous" in _codes(rejected)
    assert _paths(rejected, "liner")[0]["motions"] == []


def test_shared_cut_and_piece_bound_vectors_keep_independent_presets():
    pieces = [
        _piece("piece-a", _rect(0, 0, 200, 500), label="1.1"),
        _piece("piece-b", _rect(205, 0, 200, 500), label="1.2"),
    ]
    program = _compile(pieces)
    shared = [
        path for path in _paths(program, "cut_path")
        if path["points"] and all(abs(point[0] - 202.5) < 0.2 for point in path["points"])
    ]
    assert len(shared) == 1
    assert shared[0]["piece_instance_id"] == ""
    assert program["ready"] is True
    overridden = _compile(pieces, path_overrides={"cut_path:piece-a:outer": "Shallow"})
    paths = _paths(overridden, "cut_path")
    shared = [
        path for path in paths
        if path["points"] and all(abs(point[0] - 202.5) < 0.2 for point in path["points"])
    ]
    piece_a = [path for path in paths if path["path_key"] == "cut_path:piece-a:outer"]
    piece_b = [path for path in paths if path["path_key"] == "cut_path:piece-b:outer"]
    assert overridden["ready"] is True
    assert "shared_cut_preset_ambiguous" not in _codes(overridden)
    assert len(shared) == 1 and shared[0]["preset_name"] == "Finish"
    assert piece_a and all(path["preset_name"] == "Shallow" for path in piece_a)
    assert piece_b and all(path["preset_name"] == "Finish" for path in piece_b)


def test_rotated_piece_and_trim_keep_the_same_mill_placement():
    spec = {"side": "edge_width_top", "offset_cm": 2, "width_cm": 1.8, "start_cm": 0, "length_cm": 0}
    piece = _mill_piece(
        rotated=1,
        extra_liner=1,
        liner_reference_side=spec["side"],
        liner_offset_cm=2,
        liner_width_cm=1.8,
    )
    snapshot = _snapshot()
    snapshot["sheets"][0]["applied_trim_width_cm"] = 1
    snapshot["sheets"][0]["applied_trim_length_cm"] = 1
    program = _compile([piece], snapshot=snapshot)
    path = _paths(program, "liner")[0]
    assert _same_sequence(
        path["points"],
        _expected_mill(piece, "liner", spec, length_mm=2440, trim_x=10, trim_y=10, width_mm=1220),
    )


def test_uploaded_present_legacy_unknown_and_unspecified_units_stay_distinct():
    pieces = [_piece("piece-a", _rect(10, 10, 200, 300), label="1.1")]
    generated = _compile(pieces)
    points = _paths(generated, "cut_path")[0]["points"]
    segments = list(zip(points, points[1:])) + [(points[-1], points[0])]
    present = _compile(
        pieces,
        manufacturing_mode="uploaded_present",
        uploaded={"units": "mm", "origin": (0, 0), "cut_segments": segments, "overlays": []},
    )
    assert present["ready"] is True
    assert _paths(present, "cut_path")[0]["points"] == points
    wide = _compile(
        pieces,
        operation_presets={"cut_path": "Wide"},
        manufacturing_mode="uploaded_present",
        uploaded={"units": "mm", "origin": (0, 0), "cut_segments": segments, "overlays": []},
    )
    assert wide["ready"] is False
    assert "tool_diameter_kerf_mismatch" in _codes(wide)
    assert _motions(wide) == []
    legacy = _compile(
        pieces,
        manufacturing_mode="uploaded_legacy",
        uploaded={"units": "mm", "origin": (0, 0), "cut_segments": segments, "overlays": []},
    )
    assert "cut_path_is_piece_boundary" in _codes(legacy)
    assert _motions(legacy) == []
    unknown = _compile(
        pieces,
        manufacturing_mode="uploaded_unknown",
        uploaded={"units": "mm", "origin": (0, 0), "cut_segments": segments, "overlays": []},
    )
    assert "compensation_unverified" in _codes(unknown)
    assert _motions(unknown) == []
    unspecified = _compile(
        pieces,
        manufacturing_mode="uploaded_present",
        uploaded={"units": "unspecified", "origin": (0, 0), "cut_segments": segments, "overlays": []},
    )
    assert unspecified["issues"][0]["code"] == "units_unspecified"
    assert unspecified["operations"] == []
    open_mill = _compile(
        pieces,
        manufacturing_mode="uploaded_present",
        uploaded={
            "units": "mm",
            "origin": (0, 0),
            "cut_segments": segments,
            "overlays": [{"layer": "Liner", "points": [(30, 40), (30, 90)], "closed": False, "entity_type": "LINE"}],
        },
    )
    assert "mill_path_unverified" in _codes(open_mill)
    assert open_mill["ready"] is False


def test_missing_placement_invalid_geometry_and_a_narrow_band_do_not_invent_a_path():
    unplaced = _compile([
        _piece(
            "piece-a",
            _rect(0, 0, 400, 800),
            extra_liner=1,
            liner_reference_side="edge_width_top",
            liner_offset_cm=2,
            liner_width_cm=1.8,
        )
    ])
    assert "mill_placement_unknown" in _codes(unplaced)
    assert _paths(unplaced, "liner")[0]["motions"] == []
    assert _paths(unplaced, "liner")[0]["points"] == []
    invalid = _compile([{
        "piece_instance_id": "piece-a",
        "label": "1.1",
        "sheet_no": 1,
        "geometry": {
            "unit": "mm",
            "coordinate_space": "board",
            "outer": _rect(0, 0, 100, 100),
            "holes": [],
        },
    }])
    assert "geometry_invalid" in _codes(invalid)
    assert _motions(invalid) == []
    narrow = _mill_piece(
        extra_liner=1,
        liner_reference_side="edge_width_top",
        liner_offset_cm=2,
        liner_width_cm=0.3,
    )
    blocked = _compile([narrow])
    assert "liner_narrower_than_cutter" in _codes(blocked)
    assert _paths(blocked, "liner")[0]["motions"] == []


def test_an_open_drawing_path_is_not_a_center_unless_marked_or_calculated():
    unverified = _compile([
        _piece(
            "piece-a",
            _rect(0, 0, 200, 400),
            overlays=[{
                "kind": "liner",
                "layer": "Liner",
                "geometry": {
                    "unit": "mm",
                    "coordinate_space": "usable_sheet",
                    "path": [[20, 30], [20, 120]],
                    "closed": False,
                },
            }],
        )
    ])
    assert "mill_path_unverified" in _codes(unverified)
    assert unverified["ready"] is False
    verified = _compile([
        _piece(
            "piece-a",
            _rect(0, 0, 200, 400),
            overlays=[{
                "kind": "liner",
                "layer": "Liner",
                "geometry": {
                    "unit": "mm",
                    "coordinate_space": "usable_sheet",
                    "path": [[20, 30], [20, 120]],
                    "closed": False,
                    "toolpath": True,
                },
            }],
        )
    ])
    path = _paths(verified, "liner")[0]
    assert path["ready"] is True
    assert _same_sequence(path["points"], [(20, 2440 - 30), (20, 2440 - 120)])


def test_results_are_stable_and_this_compiler_does_not_own_nesting_or_export(tmp_path):
    from almdina_erp.almdina_erp.services.dxf_autocad_normalization import rebuild_autocad_dxf

    piece = _mill_piece(
        extra_liner=1,
        liner_reference_side="edge_width_top",
        liner_offset_cm=2,
        liner_width_cm=1.8,
    )
    assert _compile([piece]) == _compile([piece])
    first = _compile([piece])
    assert first["geometry_ready"] is True
    assert first["machine_ready"] is False
    assert first["nc_export_ready"] is True
    source = APPLICATION.read_text(encoding="utf-8")
    assert "dxf_export_service" not in source
    assert "nesting" not in source
    assert "piece_cost" not in source
    document = ezdxf.new("R2010")
    document.header["$INSUNITS"] = 0
    document.layers.add("SHEET_OUTLINE")
    document.modelspace().add_lwpolyline([(0, 0), (400, 0), (400, 600), (0, 600)], close=True, dxfattribs={"layer": "SHEET_OUTLINE"})
    target = tmp_path / "unspecified.dxf"
    document.saveas(target)
    assert read_operational_dxf(str(target), sheet_no=1)["units"] == "unspecified"
    document.header["$INSUNITS"] = 4
    stated = tmp_path / "millimetres.dxf"
    document.saveas(stated)
    assert read_operational_dxf(str(stated), sheet_no=1)["units"] == "mm"
    raw = (
        "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n"
        "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n1\n0\nLAYER\n2\nSHEET_OUTLINE\n70\n0\n62\n8\n6\nCONTINUOUS\n0\nENDTAB\n0\nENDSEC\n"
        "0\nSECTION\n2\nENTITIES\n0\nLINE\n8\nSHEET_OUTLINE\n10\n0\n20\n0\n11\n10\n21\n0\n0\nENDSEC\n0\nEOF\n"
    ).encode("ascii")
    rebuilt = tmp_path / "rebuilt.dxf"
    rebuilt.write_bytes(rebuild_autocad_dxf(raw))
    assert read_operational_dxf(str(rebuilt), sheet_no=1)["units"] == "mm"
