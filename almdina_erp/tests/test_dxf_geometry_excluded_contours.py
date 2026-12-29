"""Independent closed GEOMETRY contours stay doors; addon regions do not.

LINE and POLYLINE extraction is unchanged. A closed entity the first pass
excludes is assembled alone and returned only when it is an independent door
or a nested opening that does not contain an addon path.
"""

from __future__ import annotations

import math
from pathlib import Path

import ezdxf
import pytest

from almdina_erp.tests.frappe_test_stub import install_if_unavailable

install_if_unavailable()

from types import SimpleNamespace
from unittest.mock import patch

from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import arc_bulge
from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
    present_issues_as_strings,
)
from almdina_erp.almdina_erp.services import dxf_import_service as dxf_service
from almdina_erp.almdina_erp.services.dxf_import_service import DxfImportError

SITE_DXF = Path("/Users/macbook/frappe-v16/sites/site1.local/private/files/test.dxf")
BOARD = (122.0, 244.0)
STUDIED_LINES = (
    (6141.5, 318.0, 6475.5, 634.0),
    (6484.5, 1846.0, 6883.5, 2440.0),
    (6141.5, 639.0, 6479.5, 1537.0),
    (6141.5, 1542.0, 6479.5, 2440.0),
    (5682.5, 192.0, 6136.5, 2440.0),
)
STUDIED_SPECIAL = (
    (6884.5, 371.0, 0.0),
    (6884.5, 1741.0, 0.414),
    (6784.5, 1841.0, 0.0),
    (6484.5, 1841.0, 0.0),
    (6484.5, 271.0, 0.0),
    (6784.5, 271.0, 0.414),
)
STUDIED_PIECES = (
    (33.4, 31.6, "Regular"),
    (39.9, 59.4, "Regular"),
    (33.8, 89.8, "Regular"),
    (33.8, 89.8, "Regular"),
    (45.4, 224.8, "Regular"),
    (40.0, 157.0, "Special"),
)


def _order(pieces, *, kerf_mm=5.0, extras=None):
    fields = {
        "extra_full_door_double": 0,
        "extra_liner": 0,
        "extra_back_groove": 0,
        "extra_recessed_handle_cutout": 0,
        "extra_double": 0,
    }
    fields.update(extras or {})
    return SimpleNamespace(
        trim_margin_mm=0,
        board_width_cm=BOARD[0],
        board_length_cm=BOARD[1],
        kerf_mm=kerf_mm,
        pieces=[
            SimpleNamespace(
                cut_width_cm=width,
                cut_length_cm=length,
                width_cm=width,
                length_cm=length,
                qty=1,
                allow_rotation=0,
                piece_type=kind,
                **fields,
            )
            for width, length, kind in pieces
        ],
    )


def _import(path: Path, pieces, *, kerf_mm=5.0, extras=None):
    with (
        patch.object(dxf_service, "_", side_effect=lambda message, *args, **kwargs: message),
        patch.object(dxf_service.frappe, "get_site_path", return_value=str(path)),
    ):
        return dxf_service.parse_production_dxf(
            "/private/files/mixed.dxf",
            _order(pieces, kerf_mm=kerf_mm, extras=extras),
        )


def _pieces(snapshot):
    return [piece for sheet in snapshot["sheets"] for piece in sheet["pieces"]]


def _message(error: DxfImportError) -> str:
    return "\n".join(present_issues_as_strings(error.issues))


def _sheet(model, x, y, width=1220, height=2440):
    corners = [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]
    for start, end in zip(corners, corners[1:] + corners[:1]):
        model.add_line(start, end, dxfattribs={"layer": "SHEET_OUTLINE"})


def _line_rect(model, x, y, width, height, layer="GEOMETRY"):
    corners = [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]
    for start, end in zip(corners, corners[1:] + corners[:1]):
        model.add_line(start, end, dxfattribs={"layer": layer})


def _closed(model, points, layer="GEOMETRY"):
    model.add_lwpolyline(points, close=True, dxfattribs={"layer": layer})


def _open(model, points, layer):
    model.add_lwpolyline(points, dxfattribs={"layer": layer})


def _studied_dxf(path: Path) -> None:
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 5680, 0)
    for left, bottom, right, top in STUDIED_LINES:
        _line_rect(model, left, bottom, right - left, top - bottom)
    model.add_lwpolyline(STUDIED_SPECIAL, format="xyb", close=True, dxfattribs={"layer": "GEOMETRY"})
    document.saveas(path)


def _door_file(path: Path, *, regions=(), paths=()):
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 100, 100, 400, 600)
    for points in regions:
        _closed(model, points)
    for layer, points in paths:
        _open(model, points, layer)
    document.saveas(path)


def _arcs(piece):
    loops = ((piece.get("geometry") or {}).get("manufacturing") or {}).get("loops") or []
    return [
        segment
        for loop in loops
        if loop.get("role") == "outer"
        for segment in loop.get("segments") or []
        if segment.get("kind") == "arc"
    ]


def _hole_sizes(piece):
    holes = ((piece.get("geometry") or {}).get("holes") or [])
    sizes = []
    for hole in holes:
        xs = [point[0] for point in hole]
        ys = [point[1] for point in hole]
        sizes.append((max(xs) - min(xs), max(ys) - min(ys)))
    return sizes


def test_studied_geometry_accepts_line_doors_and_bulged_lwpolyline(tmp_path):
    path = tmp_path / "studied.dxf"
    _studied_dxf(path)
    pieces = _pieces(_import(path, STUDIED_PIECES))
    assert len(pieces) == 6
    specials = [piece for piece in pieces if piece["piece_type"] == "Special"]
    assert len(specials) == 1
    assert specials[0]["w"] == pytest.approx(40.0, abs=0.05)
    assert specials[0]["h"] == pytest.approx(157.0, abs=0.05)
    assert _hole_sizes(specials[0]) == []
    arcs = _arcs(specials[0])
    assert len(arcs) == 2
    assert all(arc["radius"] > 1.0 for arc in arcs)


def test_site_file_matches_the_studied_geometry_when_present():
    if not SITE_DXF.is_file():
        pytest.skip("studied test.dxf is not on this machine")
    pieces = _pieces(_import(SITE_DXF, STUDIED_PIECES))
    assert len(pieces) == 6
    assert sum(piece["piece_type"] == "Special" for piece in pieces) == 1


def test_same_file_is_extra_for_five_doors_and_missing_for_seven(tmp_path):
    path = tmp_path / "studied.dxf"
    _studied_dxf(path)
    with pytest.raises(DxfImportError) as extra:
        _import(path, STUDIED_PIECES[:-1])
    extra_text = _message(extra.value)
    assert "EXTRA_CUT_PATH" in extra.value.codes
    assert "GEOMETRY" in extra_text
    assert "40" in extra_text and "157" in extra_text
    assert "من CUT_PATH" not in extra_text

    with pytest.raises(DxfImportError) as missing:
        _import(path, (*STUDIED_PIECES, (50.0, 60.0, "Regular")))
    missing_text = _message(missing.value)
    assert "PIECE_MISSING" in missing.value.codes
    assert "GEOMETRY" in missing_text
    assert "50" in missing_text and "60" in missing_text
    assert "على CUT_PATH" not in missing_text


def test_edge_sharing_rear_groove_stays_one_door(tmp_path):
    path = tmp_path / "groove.dxf"
    _door_file(
        path,
        regions=[[(100, 100), (120, 100), (120, 700), (100, 700)]],
        paths=[(
            "Rear Groove",
            [(102.5, 97.5), (102.5, 702.5), (107.5, 702.5), (107.5, 97.5),
             (112.5, 97.5), (112.5, 702.5), (117.5, 702.5), (117.5, 97.5)],
        )],
    )
    pieces = _pieces(_import(path, ((40, 60, "Regular"),), extras={
        "extra_back_groove": 1,
        "back_groove_reference_side": "edge_long_left",
        "back_groove_offset_cm": 0,
        "back_groove_width_cm": 2,
        "back_groove_start_cm": 0,
        "back_groove_length_cm": 0,
    }))
    assert len(pieces) == 1
    assert pieces[0]["piece_type"] == "Regular"
    assert _hole_sizes(pieces[0]) == []
    assert [overlay["kind"] for overlay in pieces[0]["overlays"]] == ["back_groove"]


def test_edge_sharing_liner_is_not_an_extra_door(tmp_path):
    path = tmp_path / "liner.dxf"
    _door_file(
        path,
        regions=[[(120, 100), (135, 100), (135, 700), (120, 700)]],
        paths=[(
            "Liner",
            [(122.5, 97.5), (122.5, 702.5), (127.5, 702.5), (127.5, 97.5),
             (132.5, 97.5), (132.5, 702.5)],
        )],
    )
    pieces = _pieces(_import(path, ((40, 60, "Regular"),), extras={
        "extra_liner": 1,
        "liner_reference_side": "edge_long_left",
        "liner_offset_cm": 2,
        "liner_width_cm": 1.5,
        "liner_start_cm": 0,
        "liner_length_cm": 0,
    }))
    assert len(pieces) == 1
    assert pieces[0]["w"] == pytest.approx(40.0, abs=0.05)
    assert pieces[0]["h"] == pytest.approx(60.0, abs=0.05)
    assert _hole_sizes(pieces[0]) == []
    assert [overlay["kind"] for overlay in pieces[0]["overlays"]] == ["liner"]


def test_nested_region_without_an_overlay_stays_an_opening(tmp_path):
    path = tmp_path / "nested.dxf"
    _door_file(path, regions=[[(120, 120), (135, 120), (135, 680), (120, 680)]])
    with pytest.raises(DxfImportError) as rejected:
        _import(path, ((40, 60, "Regular"),))
    assert "REGULAR_OPENING_UNEXPECTED" in rejected.value.codes


def test_real_hole_survives_a_liner_region_and_a_crossing_path(tmp_path):
    path = tmp_path / "hole.dxf"
    _door_file(
        path,
        regions=[
            [(120, 120), (135, 120), (135, 680), (120, 680)],
            [(220, 300), (340, 300), (340, 500), (220, 500)],
        ],
        paths=[(
            "Liner",
            [(127.5, 122.5), (127.5, 400), (270, 400), (127.5, 420), (127.5, 677.5)],
        )],
    )
    with pytest.raises(DxfImportError) as regular:
        _import(path, ((40, 60, "Regular"),), extras={"extra_liner": 1})
    assert "REGULAR_OPENING_UNEXPECTED" in regular.value.codes

    pieces = _pieces(_import(path, ((40, 60, "Special"),), extras={
        "extra_liner": 1,
        "liner_reference_side": "edge_long_left",
        "liner_offset_cm": 2,
        "liner_width_cm": 1.5,
        "liner_start_cm": 2,
        "liner_length_cm": 0,
    }))
    assert len(pieces) == 1
    assert pieces[0]["piece_type"] == "Special"
    assert pieces[0]["w"] == pytest.approx(40.0, abs=0.05)
    sizes = _hole_sizes(pieces[0])
    assert len(sizes) == 1
    assert sizes[0] == pytest.approx((120.0, 200.0), abs=0.5)
    assert [overlay["kind"] for overlay in pieces[0]["overlays"]] == ["liner"]


def test_geometry_without_cut_path_is_accepted_and_not_duplicated_when_present(tmp_path):
    bare = tmp_path / "geometry-only.dxf"
    _studied_dxf(bare)
    assert len(_pieces(_import(bare, STUDIED_PIECES))) == 6

    both = tmp_path / "both.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 20, 20, 300, 400)
    _line_rect(model, 20, 20, 300, 400, layer="CUT_PATH")
    _closed(model, [(400, 20), (700, 20), (700, 420), (400, 420)])
    _closed(model, [(400, 20), (700, 20), (700, 420), (400, 420)], layer="CUT_PATH")
    document.saveas(both)
    pieces = _pieces(_import(both, ((30, 40, "Regular"), (30, 40, "Regular")), kerf_mm=0))
    assert len(pieces) == 2


def test_legacy_cut_path_still_imports_and_names_that_layer(tmp_path):
    path = tmp_path / "legacy.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 20, 20, 300, 400, layer="CUT_PATH")
    document.saveas(path)
    assert len(_pieces(_import(path, ((30, 40, "Regular"),)))) == 1
    with pytest.raises(DxfImportError) as missing:
        _import(path, ((30, 40, "Regular"), (20, 25, "Regular")))
    text = _message(missing.value)
    assert "PIECE_MISSING" in missing.value.codes
    assert "CUT_PATH" in text
    assert "20" in text and "25" in text


def test_curved_door_round_trip_keeps_arc_radius(tmp_path):
    source = tmp_path / "source.dxf"
    _studied_dxf(source)
    imported = _pieces(_import(source, STUDIED_PIECES))
    special = next(piece for piece in imported if piece["piece_type"] == "Special")
    original = _arcs(special)
    assert len(original) == 2
    outer = next(
        loop for loop in special["geometry"]["manufacturing"]["loops"] if loop.get("role") == "outer"
    )
    points = [
        (
            segment["start"][0],
            segment["start"][1],
            arc_bulge(segment) if segment.get("kind") == "arc" else 0.0,
        )
        for segment in outer["segments"]
    ]
    again = tmp_path / "again.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    model.add_lwpolyline(points, format="xyb", close=True, dxfattribs={"layer": "GEOMETRY"})
    document.saveas(again)
    restored = _pieces(_import(again, ((40.0, 157.0, "Special"),)))
    restored_arcs = _arcs(restored[0])
    assert len(restored_arcs) == 2
    assert sorted(arc["radius"] for arc in restored_arcs) == pytest.approx(
        sorted(arc["radius"] for arc in original),
        abs=0.05,
    )
    assert all(math.isfinite(arc["radius"]) and arc["radius"] > 1.0 for arc in restored_arcs)


def _illustrations_for(paths):
    """Run the real decision with scripted path fractions."""

    entity_ids = sorted({entity_id for path in paths for entity_id, _fraction in path})
    rings = {
        entity_id: [(0, 0), (10, 0), (10, 10), (0, 10), (entity_id, 0)]
        for entity_id in entity_ids
    }
    overlays = [SimpleNamespace(path=[(0, index), (1, index)]) for index, _path in enumerate(paths)]
    lookup = [
        {entity_id: fraction for entity_id, fraction in path}
        for path in paths
    ]

    def fraction(path, ring):
        index = int(path[0][1])
        entity_id = next(entity_id for entity_id, stored in rings.items() if stored is ring)
        return lookup[index].get(entity_id, 0.0)

    with patch.object(dxf_service, "_overlay_length_fraction", side_effect=fraction):
        return dxf_service._illustration_entity_ids(
            [(entity_id, rings[entity_id]) for entity_id in entity_ids],
            overlays,
        )


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        (0.90, 0.20, {1}),
        (0.80, 0.70, set()),
        (0.80, 0.80, set()),
        (0.51, 0.50, set()),
        (0.50, 0.49, {1}),
        (0.49, 0.30, set()),
    ],
)
def test_half_path_exclusion_requires_a_single_qualified_contour(first, second, expected):
    assert _illustrations_for([[(1, first), (2, second)]]) == expected


def test_one_contour_above_half_is_excluded_and_three_rivals_are_not():
    assert _illustrations_for([[(1, 0.75)]]) == {1}
    assert _illustrations_for([[(1, 0.80), (2, 0.60), (3, 0.20)]]) == set()
    assert _illustrations_for([[(1, 0.90), (2, 0.20), (3, 0.10)]]) == {1}


def test_an_ambiguous_path_protects_a_contour_another_path_would_select():
    assert _illustrations_for([
        [(1, 0.90), (2, 0.20)],
        [(1, 0.80), (2, 0.70)],
    ]) == set()
    assert _illustrations_for([
        [(1, 0.10), (2, 0.10), (3, 0.90)],
        [(1, 0.80), (2, 0.70), (3, 0.00)],
    ]) == {3}


def test_separate_addons_exclude_only_their_own_regions():
    assert _illustrations_for([
        [(10, 0.90), (11, 0.00), (12, 0.10)],
        [(10, 0.00), (11, 0.95), (12, 0.00)],
    ]) == {10, 11}


def test_measured_path_length_keeps_the_same_rule():
    path = [(0, 0), (1000, 0)]
    wide = [(-10, -10), (910, -10), (910, 10), (-10, 10)]
    narrow = [(800, -10), (1020, -10), (1020, 10), (800, 10)]
    assert dxf_service._illustration_entity_ids(
        [(1, wide), (2, narrow)],
        [SimpleNamespace(path=path)],
    ) == {1}
    left = [(-10, -10), (820, -10), (820, 10), (-10, 10)]
    right = [(180, -10), (1010, -10), (1010, 10), (180, 10)]
    assert dxf_service._illustration_entity_ids(
        [(1, left), (2, right)],
        [SimpleNamespace(path=path)],
    ) == set()


def test_competing_regions_do_not_drop_a_real_opening(tmp_path):
    path = tmp_path / "competing.dxf"
    _door_file(
        path,
        regions=[
            [(140, 180), (300, 180), (300, 620), (140, 620)],
            [(160, 220), (240, 220), (240, 500), (160, 500)],
            [(360, 300), (470, 300), (470, 500), (360, 500)],
        ],
        paths=[("Liner", [(200, 190), (200, 610)])],
    )
    with pytest.raises(DxfImportError) as rejected:
        _import(path, ((40, 60, "Regular"),))
    assert "REGULAR_OPENING_UNEXPECTED" in rejected.value.codes
    with pytest.raises(DxfImportError) as special:
        _import(path, ((40, 60, "Special"),))
    assert "UNRESOLVED_CONTOUR_OWNERSHIP" in special.value.codes
    assert "SPECIAL_OUTLINE_IS_RECTANGLE" not in special.value.codes
    rows, _diagnostics, _annotations, _curves = dxf_service._read_normalized_geometry(str(path))
    segments = dxf_service._geometry_piece_segments(
        rows,
        dxf_service._collect_extra_overlay_candidates(rows),
    )

    def has_point(point):
        return any(
            math.dist(start, point) <= 0.1 or math.dist(end, point) <= 0.1
            for start, end in segments
        )

    assert has_point((360, 300))
    assert has_point((140, 180))
    assert has_point((160, 220))
