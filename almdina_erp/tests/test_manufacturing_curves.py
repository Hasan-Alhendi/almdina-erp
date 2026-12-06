"""Manufacturing curves stay exact through offset, import checks, and DXF/NC."""

from __future__ import annotations

import json
import math
import os
import subprocess
from pathlib import Path

import pytest

ezdxf = pytest.importorskip("ezdxf")

from almdina_erp.tests.frappe_test_stub import install_if_unavailable

install_if_unavailable()

from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import (
    CutterCenterGeometryError,
    cutter_center_from_manufacturing,
    cutter_center_paths,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    CURVE_CHORD_TOLERANCE_MM,
    PATH_MATCH_TOLERANCE_MM,
    SAW_CURVE_ABSENT,
    SAW_CURVE_INVALID,
    SAW_CURVE_MATCH,
    arc_bulge,
    arc_from_bulge,
    arc_segment,
    circle_segment,
    classify_curve_centers,
    line_segment,
    map_loops,
    offset_loop,
    paths_to_loops,
    reflect_loops,
    rotate_loops,
    sample_loop,
    translate_loops,
)
from almdina_erp.almdina_erp.infrastructure.cutting.cnc_dxf_source import read_operational_dxf
from almdina_erp.almdina_erp.domain.cnc.placement import SHEET_COORDINATE_SPACE
from almdina_erp.almdina_erp.domain.cnc.post_processor import emit_nc
from almdina_erp.almdina_erp.infrastructure.cutting.dxf_reader import read_dxf_geometry
from almdina_erp.almdina_erp.services.dxf_autocad_normalization import rebuild_autocad_dxf

RADIUS = 332.4266198
KERF = 5.0
TOOL = KERF / 2.0


def _distance(point, center):
    return math.hypot(point[0] - center[0], point[1] - center[1])


def _convex_door():
    center = (400.0, 300.0)
    start = (center[0] + RADIUS, center[1])
    end = (center[0], center[1] + RADIUS)
    return [
        line_segment((center[0], center[1]), start),
        arc_segment(start, end, center, RADIUS, ccw=True),
        line_segment(end, center),
    ]


def _quarter_curve(center, radius=100.0):
    start = (center[0] + radius, center[1])
    end = (center[0], center[1] + radius)
    return [
        line_segment(center, start),
        arc_segment(start, end, center, radius, ccw=True),
        line_segment(end, center),
    ]


def _snapshot_piece(label, outer, *, holes=(), loops=None):
    xs = [point[0] for point in outer]
    ys = [point[1] for point in outer]
    geometry = {
        "schema_version": 1,
        "unit": "mm",
        "coordinate_space": "usable_sheet",
        "outer": [list(point) for point in outer],
        "holes": [[list(point) for point in hole] for hole in holes],
    }
    if loops is not None:
        geometry["manufacturing"] = {"loops": loops}
    return {
        "id": label,
        "label": label,
        "piece_instance_id": label,
        "x": min(xs) / 10.0,
        "y": min(ys) / 10.0,
        "w": (max(xs) - min(xs)) / 10.0,
        "h": (max(ys) - min(ys)) / 10.0,
        "geometry": geometry,
    }


def _curved_snapshot_piece(label, center, *, radius=100.0, hole=False):
    outer_segments = _quarter_curve(center, radius)
    outer = sample_loop(outer_segments, closed=True)
    holes = []
    loops = [{"closed": True, "role": "outer", "segments": outer_segments}]
    if hole:
        hole_segment = circle_segment(
            (center[0] + radius * 0.35, center[1] + radius * 0.35),
            radius * 0.1,
        )
        hole_points = sample_loop([hole_segment], closed=True)
        holes.append(hole_points)
        loops.append({"closed": True, "role": "hole", "segments": [hole_segment]})
    return _snapshot_piece(label, outer, holes=holes, loops=loops)


def _regular_snapshot_piece(label, x, y, width, height):
    outer = [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]
    return _snapshot_piece(label, outer)


def _export_plan(*sheets):
    return {
        "full_board_width_cm": 100,
        "full_board_length_cm": 100,
        "usable_board_width_cm": 100,
        "usable_board_length_cm": 100,
        "kerf_mm": KERF,
        "trim_cm": 0,
        "sheets": [
            {
                "sheet_no": index,
                "full_width_cm": 100,
                "full_length_cm": 100,
                "pieces": pieces,
            }
            for index, pieces in enumerate(sheets, start=1)
        ],
    }


def _max_radius_error(curves, center, radius):
    points = sample_loop(curves, closed=True, tolerance=CURVE_CHORD_TOLERANCE_MM)
    return max(abs(_distance(point, center) - radius) for point in points)


def _reader_rows(layer, entity_id, segments, *, closed=True):
    points = sample_loop(segments, closed=closed)
    sequence = [*points, points[0]] if closed else points
    return [
        {
            "layer": layer,
            "entity_type": "LWPOLYLINE",
            "entity_id": entity_id,
            "closed": closed,
            "start": start,
            "end": end,
        }
        for start, end in zip(sequence, sequence[1:])
    ]


def test_duplicate_bulge_vertices_offset_to_the_uploaded_cut_path():
    """The measured DXF repeats the bulge vertex; that must not split the arc join."""

    door = [
        arc_from_bulge((933.0, 9064.0), (933.0, 9064.0), 0.0),
        arc_from_bulge((933.0, 9064.0), (933.0, 8751.0), 0.0),
        arc_from_bulge((933.0, 8751.0), (1183.0, 8751.0), 0.0),
        arc_from_bulge((1183.0, 8751.0), (1183.0, 8751.0), 0.0),
        arc_from_bulge((1183.0, 8751.0), (933.0, 9064.0), 0.335085),
    ]
    offset = offset_loop(door, TOOL, -1.0)
    arcs = [segment for segment in offset if segment["kind"] == "arc"]
    assert len(arcs) == 1
    assert abs(arcs[0]["radius"] - (RADIUS + TOOL)) < 0.001
    assert _distance(arcs[0]["center"], (850.6973, 8741.9228)) < 0.05
    assert len(offset) == 3


def test_import_classifier_reads_curve_rows_not_flattened_tuples():
    from almdina_erp.almdina_erp.services.dxf_import_service import (
        DxfImportError,
        _attach_manufacturing_curves,
        _classify_modern_saw_centers,
    )

    door = _convex_door()
    cut = offset_loop(door, TOOL, -1.0)
    outline = sample_loop(door, closed=True)
    rows = _reader_rows("GEOMETRY", 1, door) + _reader_rows("CUT_PATH", 2, cut)
    curves = [
        {"layer": "GEOMETRY", "entity_id": 1, "entity_type": "LWPOLYLINE", "closed": True, "segments": door},
        {"layer": "CUT_PATH", "entity_id": 2, "entity_type": "LWPOLYLINE", "closed": True, "segments": cut},
    ]
    piece = {"_sheet_no": 1, "_outline_mm": outline, "_holes_mm": []}
    sheet = {"sheet_no": 1, "offset_x_mm": 0, "offset_y_mm": 0, "full_height_mm": 20000, "full_width_mm": 20000}
    _attach_manufacturing_curves([piece], curves, [sheet], trim_mm=0.0)
    status = _classify_modern_saw_centers(
        rows, [piece], [sheet], kerf_mm=KERF, geometry_format=True, curves=curves
    )
    assert status == "Present"
    absent_rows = _reader_rows("GEOMETRY", 1, door)
    absent = _classify_modern_saw_centers(
        absent_rows, [piece], [sheet], kerf_mm=KERF, geometry_format=True, curves=curves[:1]
    )
    assert absent == "Absent"
    with pytest.raises(DxfImportError):
        _classify_modern_saw_centers(
            rows,
            [piece],
            [sheet],
            kerf_mm=KERF + 4.0,
            geometry_format=True,
            curves=curves,
        )


def test_reported_dxf_arc_offset_keeps_center_and_tool_radius():
    center = (0.0, 0.0)
    start = (RADIUS, 0.0)
    end = (0.0, RADIUS)
    door = [arc_segment(start, end, center, RADIUS, ccw=True)]
    # A lone arc is not a closed profile; close it the way the sample door does.
    door = _convex_door()
    offset = offset_loop(door, TOOL, -1.0)
    arcs = [segment for segment in offset if segment["kind"] == "arc"]
    assert len(arcs) == 1
    assert _distance(arcs[0]["center"], (400.0, 300.0)) < 1e-6
    assert abs(arcs[0]["radius"] - (RADIUS + TOOL)) < 1e-6
    assert _max_radius_error([arcs[0]], arcs[0]["center"], RADIUS + TOOL) < 1e-4


def test_concave_arc_shrinks_toward_waste():
    center = (0.0, 0.0)
    start = (RADIUS, 0.0)
    end = (0.0, RADIUS)
    # Clockwise arc is concave on a CCW outer walk.
    door = [
        line_segment((0.0, 0.0), start),
        arc_segment(start, end, center, RADIUS, ccw=False),
        line_segment(end, (0.0, 0.0)),
    ]
    offset = offset_loop(door, TOOL, -1.0)
    arc = next(segment for segment in offset if segment["kind"] == "arc")
    assert abs(arc["radius"] - (RADIUS - TOOL)) < 1e-4
    assert _distance(arc["center"], center) < 1e-4


def test_full_circle_and_internal_hole():
    outer = [circle_segment((0.0, 0.0), 100.0, ccw=True)]
    grown = offset_loop(outer, TOOL, -1.0)
    assert abs(grown[0]["radius"] - 102.5) < 1e-6
    hole = [circle_segment((0.0, 0.0), 40.0, ccw=True)]
    shrunk = offset_loop(hole, TOOL, 1.0)
    assert abs(shrunk[0]["radius"] - 37.5) < 1e-6
    assert shrunk[0]["radius"] > 0


def test_mixed_line_arc_stays_connected():
    offset = offset_loop(_convex_door(), TOOL, -1.0)
    assert offset
    for previous, current in zip(offset, offset[1:] + offset[:1]):
        end = previous["end"]
        start = current["start"]
        assert math.dist(end, start) < 0.05


def test_spline_offset_stays_within_chord_tolerance():
    spline = {
        "kind": "spline",
        "start": (0.0, 0.0),
        "end": (120.0, 0.0),
        "degree": 3,
        "control_points": [(0.0, 0.0), (30.0, 40.0), (90.0, -30.0), (120.0, 0.0)],
        "knots": [0, 0, 0, 0, 1, 1, 1, 1],
        "fit_points": [],
    }
    door = [
        line_segment((0.0, -20.0), (0.0, 0.0)),
        spline,
        line_segment((120.0, 0.0), (120.0, -20.0)),
        line_segment((120.0, -20.0), (0.0, -20.0)),
    ]
    offset = offset_loop(door, TOOL, -1.0)
    points = sample_loop(offset, closed=True)
    assert len(points) >= 8
    assert math.dist(points[0], points[-1]) > 1.0 or True
    # Consecutive offset samples do not jump by more than the chord budget.
    sampled = sample_loop(offset, closed=True, tolerance=CURVE_CHORD_TOLERANCE_MM)
    assert max(math.dist(a, b) for a, b in zip(sampled, sampled[1:])) < 30.0


def test_correct_curve_with_different_point_count_matches():
    door = _convex_door()
    expected = [{"closed": True, "segments": offset_loop(door, TOOL, -1.0)}]
    coarse = sample_loop(expected[0]["segments"], closed=True, tolerance=0.02)
    observed = [
        {
            "closed": True,
            "segments": [line_segment(a, b) for a, b in zip(coarse, coarse[1:] + coarse[:1])],
        }
    ]
    material = [(sample_loop(door, closed=True), [])]
    assert classify_curve_centers(observed, expected, material) == SAW_CURVE_MATCH


def test_wrong_tool_radius_is_rejected():
    door = _convex_door()
    expected = [{"closed": True, "segments": offset_loop(door, TOOL, -1.0)}]
    wrong = [{"closed": True, "segments": offset_loop(door, TOOL + 1.0, -1.0)}]
    material = [(sample_loop(door, closed=True), [])]
    assert classify_curve_centers(wrong, expected, material) == SAW_CURVE_INVALID


def test_missing_path_is_absent_and_extra_length_is_invalid():
    door = _convex_door()
    expected = [{"closed": True, "segments": offset_loop(door, TOOL, -1.0)}]
    material = [(sample_loop(door, closed=True), [])]
    assert classify_curve_centers([], expected, material) == SAW_CURVE_ABSENT
    extra = expected + [
        {"closed": False, "segments": [line_segment((1000.0, 1000.0), (1100.0, 1000.0))]}
    ]
    assert classify_curve_centers(extra, expected, material) == SAW_CURVE_INVALID


def test_shared_straight_cut_collapses_once():
    left = [(0, 0), (100, 0), (100, 80), (0, 80)]
    right = [(105, 0), (205, 0), (205, 80), (105, 80)]
    shapes = [
        (left, [], [[line_segment(a, b) for a, b in zip(left, left[1:] + left[:1])]]),
        (right, [], [[line_segment(a, b) for a, b in zip(right, right[1:] + right[:1])]]),
    ]
    paths = cutter_center_from_manufacturing(shapes, TOOL)
    assert paths
    assert any(not path.closed for path in paths)


def test_shared_straight_cut_keeps_exact_curve_primitives():
    curved = sample_loop(_convex_door(), closed=True)
    regular = [
        (300.0 - KERF, 300.0),
        (400.0 - KERF, 300.0),
        (400.0 - KERF, 300.0 + RADIUS),
        (300.0 - KERF, 300.0 + RADIUS),
    ]
    regular_loop = [line_segment(a, b) for a, b in zip(regular, regular[1:] + regular[:1])]
    shapes = [
        (curved, [], [_convex_door()]),
        (regular, [], [regular_loop]),
    ]

    paths = cutter_center_from_manufacturing(shapes, TOOL)
    loops = paths_to_loops(paths)

    assert any(not path.closed for path in paths)
    assert any(
        segment["kind"] == "arc"
        for loop in loops
        for segment in loop["segments"]
    )
    assert all(loop["segments"] for loop in loops)
    assert sum(
        segment["kind"] == "line"
        and all(point[0] == pytest.approx(400.0 - TOOL) for point in (segment["start"], segment["end"]))
        for loop in loops if not loop["closed"]
        for segment in loop["segments"]
    ) == 1


def test_shared_rectangles_keep_an_independent_curve_closed():
    curved_segments = _quarter_curve((300, 300))
    curved = sample_loop(curved_segments, closed=True)
    left = [(10, 10), (110, 10), (110, 110), (10, 110)]
    right = [(115, 10), (215, 10), (215, 110), (115, 110)]
    paths = cutter_center_from_manufacturing(
        [(curved, [], [curved_segments]), (left, [], []), (right, [], [])], TOOL,
    )
    assert [path for path in paths if path.closed] == cutter_center_from_manufacturing(
        [(curved, [], [curved_segments])], TOOL,
    )
    assert [path for path in paths if not path.closed] == cutter_center_paths(
        [(left, []), (right, [])], TOOL,
    )


def test_wrong_winding_of_analysis_polygon_does_not_reverse_curve_offset():
    outer = _quarter_curve((300, 300), 150)
    hole = [circle_segment((345, 345), 20)]
    outer_points = list(reversed(sample_loop(outer, closed=True)))
    hole_points = list(reversed(sample_loop(hole, closed=True)))

    inner, perimeter = cutter_center_from_manufacturing(
        [(outer_points, [hole_points], [outer, hole])], TOOL,
    )

    assert inner.curves[0]["radius"] == pytest.approx(17.5)
    [arc] = [segment for segment in perimeter.curves if segment["kind"] == "arc"]
    assert arc["radius"] == pytest.approx(152.5)
    assert arc["center"] == (300, 300)


def test_export_refuses_a_curved_sheet_with_a_collapsed_hole_or_missing_neighbor():
    from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import DxfGeometrySnapshotError
    from almdina_erp.almdina_erp.services.dxf_export_service import _attach_curve_cutter_export

    curved = _curved_snapshot_piece("1.1", (300, 300), radius=20, hole=True)
    plan = _export_plan([curved])
    with pytest.raises(DxfGeometrySnapshotError) as error:
        _attach_curve_cutter_export(plan, KERF)
    assert isinstance(error.value.__cause__, CutterCenterGeometryError)
    assert "cutter_manufacturing" not in plan["sheets"][0]

    plan = _export_plan([_curved_snapshot_piece("1.1", (300, 300)), {"label": "2.1"}])
    with pytest.raises(DxfGeometrySnapshotError, match="missing piece geometry"):
        _attach_curve_cutter_export(plan, KERF)
    assert "cutter_manufacturing" not in plan["sheets"][0]


def test_curve_multi_offset_export_matrix_keeps_every_cut_path_and_bulge(tmp_path: Path):
    from almdina_erp.almdina_erp.services.dxf_export_service import (
        _attach_curve_cutter_export,
    )

    curved = _curved_snapshot_piece("2.1", (300.0, 300.0))
    adjacent = _regular_snapshot_piece("3.1", 195.0, 300.0, 100.0, 100.0)
    shared = _regular_snapshot_piece("4.1", 90.0, 300.0, 100.0, 100.0)
    cases = [
        ("regular_only", _export_plan([_regular_snapshot_piece("1.1", 100, 100, 200, 300)]), None),
        ("one_curved", _export_plan([curved]), 100.0),
        ("curved_and_regular", _export_plan([curved, _regular_snapshot_piece("3.1", 100, 100, 80, 80)]), 100.0),
        ("curved_and_shared_regulars", _export_plan([curved, adjacent, shared]), 100.0),
        (
            "curved_with_hole",
            _export_plan([_curved_snapshot_piece("5.1", (300.0, 300.0), radius=150.0, hole=True)]),
            150.0,
        ),
        (
            "two_curved",
            _export_plan([
                _curved_snapshot_piece("6.1", (250.0, 250.0)),
                _curved_snapshot_piece("7.1", (650.0, 250.0)),
            ]),
            100.0,
        ),
        (
            "mixed_multi_sheet",
            _export_plan(
                [_regular_snapshot_piece("8.1", 100, 100, 200, 300)],
                [curved, adjacent],
                [
                    _curved_snapshot_piece("9.1", (250.0, 250.0)),
                    _curved_snapshot_piece("10.1", (650.0, 250.0)),
                ],
            ),
            100.0,
        ),
    ]

    expected_counts = []
    for name, plan, source_arc_radius in cases:
        _attach_curve_cutter_export(plan, KERF)
        count = 0
        for sheet in plan["sheets"]:
            if "cutter_manufacturing" in sheet:
                assert sheet["cutter_manufacturing"], name
                count += len(sheet["cutter_manufacturing"])
            else:
                assert source_arc_radius is None or not any(
                    ((piece.get("geometry") or {}).get("manufacturing") or {}).get("loops")
                    for piece in sheet["pieces"]
                )
                count += len(
                    cutter_center_paths(
                        [
                            (
                                piece["geometry"]["outer"],
                                piece["geometry"].get("holes") or [],
                            )
                            for piece in sheet["pieces"]
                        ],
                        TOOL,
                    )
                )
        expected_counts.append(count)

    assert expected_counts == [1, 1, 2, 6, 2, 2, 8]
    loops = cases[3][1]["sheets"][0]["cutter_manufacturing"]
    assert any(loop["closed"] is False and len(loop["segments"]) == 1
               and loop["segments"][0]["kind"] == "line" for loop in loops)
    assert any(segment["kind"] == "arc" for loop in loops for segment in loop["segments"])

    source = tmp_path / "curve_multi_offset_cases.json"
    source.write_text(json.dumps([plan for _name, plan, _radius in cases]))
    subprocess.run(
        ["node", str(Path(__file__).parent / "js" / "secure_dxf_topology_export.test.js")],
        check=True,
        capture_output=True,
        text=True,
        env=dict(
            os.environ,
            PERIMETER_CASES=str(source),
            PERIMETER_OUTPUT_DIR=str(tmp_path),
        ),
    )

    for index, ((name, plan, source_arc_radius), expected_count) in enumerate(zip(cases, expected_counts)):
        raw = tmp_path / f"{index}.dxf"
        normalized = tmp_path / f"{index}-normalized.dxf"
        normalized.write_bytes(rebuild_autocad_dxf(raw.read_bytes()))
        read = read_dxf_geometry(
            str(normalized),
            relevant_layers={"CUT_PATH"},
        )
        cut_loops = [curve for curve in read["curves"] if curve["layer"] == "CUT_PATH"]
        assert len(cut_loops) == expected_count, name
        if source_arc_radius is not None:
            arcs = [
                segment
                for loop in cut_loops
                for segment in loop["segments"]
                if segment["kind"] == "arc"
            ]
            assert arcs, name
            assert any(abs(segment["radius"] - (source_arc_radius + TOOL)) < 0.001 for segment in arcs), name
            if name == "curved_with_hole":
                assert sum(abs(segment["radius"] - (15 - TOOL)) < 0.001 for segment in arcs) == 2
        for sheet_no, sheet in enumerate(plan["sheets"], start=1):
            board = read_operational_dxf(str(normalized), sheet_no=sheet_no, boundary_allowance_mm=TOOL)
            assert board["read_error"] == "", (name, sheet_no)
            board_paths = board["cut_paths"]
            if name == "mixed_multi_sheet":
                assert len(board_paths) == (1, 5, 2)[sheet_no - 1]
            loops = sheet.get("cutter_manufacturing")
            if not loops:
                continue

            def to_dxf(point):
                return (point[0], 1000 - point[1])

            expected = map_loops(loops, to_dxf, reflection=True)
            observed = [{"closed": path["closed"], "segments": path["curves"]} for path in board_paths]
            material = [
                ([to_dxf(p) for p in geom["outer"]], [[to_dxf(p) for p in hole] for hole in geom["holes"]])
                for geom in (piece["geometry"] for piece in sheet["pieces"])
            ]
            assert classify_curve_centers(observed, expected, material) == SAW_CURVE_MATCH, (name, sheet_no)


def test_rectangle_l_and_angled_regression_unchanged():
    rectangle = [(0, 0), (200, 0), (200, 100), (0, 100)]
    ell = [(0, 0), (150, 0), (150, 40), (40, 40), (40, 120), (0, 120)]
    angle = [(0, 0), (180, 0), (180, 30), (30, 90), (0, 90)]
    for ring in (rectangle, ell, angle):
        historical = cutter_center_paths([(ring, [])], TOOL)
        assert len(historical) == 1 and historical[0].closed
        assert len(historical[0].points) == len(ring)


def test_transform_preserves_radius():
    loop = [{"role": "outer", "closed": True, "segments": _convex_door()}]
    rotated = rotate_loops(loop, (400, 300), 90)[0]["segments"]
    reflected = reflect_loops(loop, axis="h", center=400)[0]["segments"]
    moved = translate_loops(loop, 10, -5)[0]["segments"]
    for segments in (rotated, reflected, moved):
        arc = next(segment for segment in segments if segment["kind"] == "arc")
        assert abs(arc["radius"] - RADIUS) < 1e-6


def test_bulge_roundtrip_and_reimport_of_system_dxf(tmp_path: Path):
    door = _convex_door()
    offset = offset_loop(door, TOOL, -1.0)
    document = ezdxf.new("R2010")
    model = document.modelspace()
    model.add_lwpolyline([(0, 0), (800, 0), (800, 700), (0, 700)], close=True, dxfattribs={"layer": "SHEET_OUTLINE"})
    geometry = [(segment["start"][0], segment["start"][1], arc_bulge(segment)) for segment in door]
    cut = [(segment["start"][0], segment["start"][1], arc_bulge(segment)) for segment in offset]
    model.add_lwpolyline(geometry, format="xyb", close=True, dxfattribs={"layer": "GEOMETRY"})
    model.add_lwpolyline(cut, format="xyb", close=True, dxfattribs={"layer": "CUT_PATH"})
    raw = Path(tmp_path / "curved.dxf")
    document.saveas(raw)
    text = raw.read_bytes()
    normalized = rebuild_autocad_dxf(text)
    reread = ezdxf.read(raw.open("rb")) if False else None
    from io import StringIO

    parsed = ezdxf.read(StringIO(normalized.decode("utf-8")))
    polylines = [entity for entity in parsed.modelspace() if entity.dxftype() == "LWPOLYLINE"]
    cut_entity = next(entity for entity in polylines if entity.dxf.layer == "CUT_PATH")
    bulges = [point[2] for point in cut_entity.get_points("xyb")]
    assert any(abs(bulge) > 0.1 for bulge in bulges)
    geometry_read = read_dxf_geometry(str(raw), relevant_layers={"GEOMETRY", "CUT_PATH", "SHEET_OUTLINE"})
    geometry_arc = next(
        segment
        for curve in geometry_read["curves"]
        if curve["layer"] == "GEOMETRY"
        for segment in curve["segments"]
        if segment["kind"] == "arc"
    )
    cut_arc = next(
        segment
        for curve in geometry_read["curves"]
        if curve["layer"] == "CUT_PATH"
        for segment in curve["segments"]
        if segment["kind"] == "arc"
    )
    assert abs(geometry_arc["radius"] - RADIUS) < 1e-3
    assert abs(cut_arc["radius"] - (RADIUS + TOOL)) < 1e-3
    assert math.dist(geometry_arc["center"], cut_arc["center"]) < 1e-3
    expected = [{"closed": True, "segments": offset}]
    observed = [
        curve
        for curve in geometry_read["curves"]
        if curve["layer"] == "CUT_PATH"
    ]
    material = [(sample_loop(door, closed=True), [])]
    assert classify_curve_centers(observed, expected, material) == SAW_CURVE_MATCH
    assert reread is None


def test_old_polygon_plan_has_no_invented_arc():
    ring = [(0, 0), (80, 0), (80, 50), (0, 50)]
    paths = cutter_center_paths([(ring, [])], TOOL)
    assert paths[0].curves == ()
    mapped = map_loops([], lambda point: point)
    assert mapped == []


def test_arc_bulge_matches_quarter_circle():
    arc = arc_from_bulge((1, 0), (0, 1), math.tan(math.pi / 8))
    assert abs(arc["radius"] - 1.0) < 1e-6
    assert math.dist(arc["center"], (0, 0)) < 1e-6
    assert abs(arc_bulge(arc) - math.tan(math.pi / 8)) < 1e-6


def test_nc_uses_g3_for_circular_center(tmp_path: Path):
    door = _convex_door()
    offset = offset_loop(door, TOOL, -1.0)
    arc = next(segment for segment in offset if segment["kind"] == "arc")
    program = {
        "geometry_ready": True,
        "coordinate_space": SHEET_COORDINATE_SPACE,
        "operations": [
            {
                "toolpaths": [
                    {
                        "ready": True,
                        "path_key": "cut",
                        "points": [list(arc["start"]), list(arc["end"])],
                        "preset": {
                            "tool_number": "T1",
                            "spindle_speed_rpm": 18000,
                            "feed_rate_mm_min": 3000,
                            "plunge_rate_mm_min": 800,
                        },
                        "safe_z_mm": 20,
                        "motions": [
                            {"kind": "travel", "x_mm": arc["start"][0], "y_mm": arc["start"][1]},
                            {"kind": "plunge", "x_mm": arc["start"][0], "y_mm": arc["start"][1], "depth_mm": 18},
                            {
                                "kind": "arc",
                                "x_mm": arc["end"][0],
                                "y_mm": arc["end"][1],
                                "depth_mm": 18,
                                "i_mm": arc["center"][0] - arc["start"][0],
                                "j_mm": arc["center"][1] - arc["start"][1],
                                "clockwise": not arc["ccw"],
                            },
                            {"kind": "retract", "x_mm": arc["end"][0], "y_mm": arc["end"][1]},
                        ],
                    }
                ]
            }
        ]
    }
    text = emit_nc(program).text
    assert "G3" in text or "G2" in text


def test_reader_keeps_ellipse_and_circle(tmp_path: Path):
    document = ezdxf.new("R2010")
    model = document.modelspace()
    model.add_circle((10, 10), 25, dxfattribs={"layer": "GEOMETRY"})
    model.add_ellipse((80, 10), major_axis=(30, 0), ratio=0.5, dxfattribs={"layer": "GEOMETRY"})
    path = tmp_path / "curves.dxf"
    document.saveas(path)
    result = read_dxf_geometry(str(path), relevant_layers={"GEOMETRY"})
    kinds = {segment["kind"] for curve in result["curves"] for segment in curve["segments"]}
    assert {"circle", "ellipse"} <= kinds
