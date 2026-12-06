"""Door contours on GEOMETRY are not selected by entity type.

A closed LWPOLYLINE is a door when it is a root outline, and an illustrative
addon region only when it is the smallest contour containing that addon's path.
"""

from __future__ import annotations

import math
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import ezdxf
import pytest

from almdina_erp.tests.frappe_test_stub import install_if_unavailable

install_if_unavailable()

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


def _order(pieces, *, kerf_mm=5.0):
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
                extra_full_door_double=0,
                extra_liner=0,
                extra_back_groove=0,
                extra_recessed_handle_cutout=0,
                extra_double=0,
            )
            for width, length, kind in pieces
        ],
    )


def _import(path: Path, pieces, *, kerf_mm=5.0):
    with (
        patch.object(dxf_service, "_", side_effect=lambda message, *args, **kwargs: message),
        patch.object(dxf_service.frappe, "get_site_path", return_value=str(path)),
    ):
        return dxf_service.parse_production_dxf("/private/files/mixed.dxf", _order(pieces, kerf_mm=kerf_mm))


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


def _studied_dxf(path: Path) -> None:
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 5680, 0)
    for left, bottom, right, top in STUDIED_LINES:
        _line_rect(model, left, bottom, right - left, top - bottom)
    model.add_lwpolyline(STUDIED_SPECIAL, format="xyb", close=True, dxfattribs={"layer": "GEOMETRY"})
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


def test_studied_geometry_accepts_line_doors_and_bulged_lwpolyline(tmp_path):
    path = tmp_path / "studied.dxf"
    _studied_dxf(path)
    pieces = _pieces(_import(path, STUDIED_PIECES))
    assert len(pieces) == 6
    specials = [piece for piece in pieces if piece["piece_type"] == "Special"]
    assert len(specials) == 1
    assert specials[0]["w"] == pytest.approx(40.0, abs=0.05)
    assert specials[0]["h"] == pytest.approx(157.0, abs=0.05)
    arcs = _arcs(specials[0])
    assert len(arcs) == 2
    assert all(arc["radius"] > 1.0 for arc in arcs)
    assert {arc.get("ccw") for arc in arcs} <= {True, False}


def test_site_file_matches_the_studied_geometry_when_present():
    if not SITE_DXF.is_file():
        pytest.skip("studied test.dxf is not on this machine")
    pieces = _pieces(_import(SITE_DXF, STUDIED_PIECES))
    assert len(pieces) == 6
    assert sum(piece["piece_type"] == "Special" for piece in pieces) == 1


def test_same_file_is_extra_for_five_doors_and_missing_for_seven(tmp_path):
    path = tmp_path / "studied.dxf"
    _studied_dxf(path)
    five = STUDIED_PIECES[:-1]
    with pytest.raises(DxfImportError) as extra:
        _import(path, five)
    extra_text = _message(extra.value)
    assert "EXTRA_CUT_PATH" in extra.value.codes
    assert "GEOMETRY" in extra_text
    assert "40" in extra_text and "157" in extra_text
    assert "من CUT_PATH" not in extra_text

    seven = (*STUDIED_PIECES, (50.0, 60.0, "Regular"))
    with pytest.raises(DxfImportError) as missing:
        _import(path, seven)
    missing_text = _message(missing.value)
    assert "PIECE_MISSING" in missing.value.codes
    assert "GEOMETRY" in missing_text
    assert "50" in missing_text and "60" in missing_text
    assert "على CUT_PATH" not in missing_text


def test_closed_lwpolyline_rectangle_counts_beside_line_doors(tmp_path):
    path = tmp_path / "mixed-rects.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 20, 20, 300, 400)
    model.add_lwpolyline(
        [(360, 20), (760, 20), (760, 420), (360, 420)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    document.saveas(path)
    pieces = _pieces(_import(path, ((30, 40, "Regular"), (40, 40, "Regular"))))
    assert len(pieces) == 2
    assert {piece["piece_type"] for piece in pieces} == {"Regular"}


def test_ellipse_contour_counts_beside_a_line_door(tmp_path):
    path = tmp_path / "ellipse.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 20, 20, 300, 400)
    model.add_ellipse(
        (700, 300),
        major_axis=(200, 0),
        ratio=0.5,
        dxfattribs={"layer": "GEOMETRY"},
    )
    document.saveas(path)
    pieces = _pieces(_import(path, ((30, 40, "Regular"), (40, 20, "Special"))))
    assert len(pieces) == 2
    assert sum(piece["piece_type"] == "Special" for piece in pieces) == 1


def test_circle_and_arc_contour_count_beside_a_line_door(tmp_path):
    path = tmp_path / "curves.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 20, 20, 300, 400)
    model.add_circle((700, 220), 150, dxfattribs={"layer": "GEOMETRY"})
    model.add_line((150, 500), (350, 500), dxfattribs={"layer": "GEOMETRY"})
    model.add_line((350, 500), (350, 700), dxfattribs={"layer": "GEOMETRY"})
    model.add_line((350, 700), (150, 700), dxfattribs={"layer": "GEOMETRY"})
    model.add_arc((150, 600), 100, 90, 270, dxfattribs={"layer": "GEOMETRY"})
    document.saveas(path)
    pieces = _pieces(_import(
        path,
        ((30, 40, "Regular"), (30, 30, "Special"), (30, 20, "Special")),
    ))
    assert len(pieces) == 3
    assert sum(piece["piece_type"] == "Special" for piece in pieces) == 2


def test_liner_region_is_not_a_door_and_a_sibling_polyline_is(tmp_path):
    from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
        LinerPiece,
        merged_liner_region_polygons_mm,
        merged_liner_toolpaths_mm,
    )

    piece = LinerPiece("Regular", 40, 60)
    specs = [
        {"side": "edge_width_top", "offset_cm": 2, "start_cm": 2, "length_cm": 0},
        {"side": "edge_long_left", "offset_cm": 2, "start_cm": 2, "length_cm": 0},
    ]
    origin = (40.0, 2000.0)

    def place(point):
        return (origin[0] + point[0], origin[1] - point[1])

    path = tmp_path / "liner.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    outline = [(0, 0), (400, 0), (400, 600), (0, 600)]
    for start, end in zip(outline, outline[1:] + outline[:1]):
        model.add_line(place(start), place(end), dxfattribs={"layer": "GEOMETRY"})
    ring = merged_liner_region_polygons_mm(piece, specs, 1.5)[0]
    toolpath = merged_liner_toolpaths_mm(piece, specs, 1.5, 5.0)[0]
    model.add_lwpolyline([place(point) for point in ring], close=True, dxfattribs={"layer": "GEOMETRY"})
    model.add_lwpolyline([place(point) for point in toolpath], dxfattribs={"layer": "Liner"})
    model.add_lwpolyline(
        [(500, 40), (800, 40), (800, 440), (500, 440)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    document.saveas(path)
    order = _order(((40, 60, "Regular"), (30, 40, "Regular")), kerf_mm=3)
    order.pieces[0].piece_instance_id = "liner-host"
    order.pieces[1].piece_instance_id = "polyline-door"
    order.pieces[0].extra_liner = 1
    order.pieces[0].default_edge_type = ""
    order.pieces[0].liner_reference_side = "edge_width_top"
    order.pieces[0].liner_offset_cm = 2
    order.pieces[0].liner_width_cm = 1.5
    order.pieces[0].liner_start_cm = 2
    order.pieces[0].liner_length_cm = 0
    order.pieces[0].liner_specs_json = (
        '{"width_cm": 1.5, "liners": ['
        '{"id": "liner_1", "side": "edge_width_top", "offset_cm": 2, "start_cm": 2, "length_cm": 0},'
        '{"id": "liner_2", "side": "edge_long_left", "offset_cm": 2, "start_cm": 2, "length_cm": 0}'
        ']}'
    )
    order.deduct_edge_thickness = False
    from almdina_erp.almdina_erp.domain.cutting.plan_settings import PlanSettings
    from almdina_erp.almdina_erp.services.strict_dxf_import_service import (
        parse_production_dxf,
    )

    with patch.object(dxf_service.frappe, "get_site_path", return_value=str(path)):
        snapshot = parse_production_dxf(
            "/private/files/liner.dxf",
            order,
            settings=PlanSettings("Auto", "CNC", 5, 3, 0, deduct_edge_thickness=False),
            tool_diameters={"liner_tool_diameter_mm": 5.0},
        )
    pieces = _pieces(snapshot)
    assert len(pieces) == 2
    assert {piece["piece_type"] for piece in pieces} == {"Regular"}
    liner_hosts = [
        piece for piece in pieces
        if any(overlay.get("kind") == "liner" for overlay in piece.get("overlays") or [])
    ]
    assert len(liner_hosts) == 1


def test_nested_region_without_an_overlay_is_not_silently_ignored(tmp_path):
    path = tmp_path / "ambiguous.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _line_rect(model, 20, 20, 400, 600)
    model.add_lwpolyline(
        [(80, 80), (200, 80), (200, 220), (80, 220)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    document.saveas(path)
    with pytest.raises(DxfImportError) as caught:
        _import(path, ((40, 60, "Regular"),))
    assert caught.value.codes == ["REGULAR_OPENING_UNEXPECTED"]


def test_special_opening_stays_owned_by_its_outer(tmp_path):
    path = tmp_path / "hole.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    model.add_lwpolyline(
        [(40, 40), (440, 40), (440, 840), (40, 840)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    model.add_lwpolyline(
        [(120, 200), (280, 200), (280, 500), (120, 500)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    document.saveas(path)
    pieces = _pieces(_import(path, ((40, 80, "Special"),)))
    assert len(pieces) == 1
    assert pieces[0]["piece_type"] == "Special"
    holes = (pieces[0].get("geometry") or {}).get("holes") or []
    assert len(holes) == 1


def test_offcut_remnant_is_counted_once(tmp_path):
    path = tmp_path / "offcut.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _sheet(model, 1400, 0)
    _line_rect(model, 20, 20, 300, 400)
    _line_rect(model, 20, 20, 300, 400, layer="OFFCUT")
    _line_rect(model, 1460, 40, 200, 300, layer="OFFCUT")
    document.saveas(path)
    snapshot = _import(path, ((30, 40, "Regular"), (20, 30, "Regular")))
    pieces = _pieces(snapshot)
    assert len(pieces) == 2
    assert sorted((round(piece["w"], 1), round(piece["h"], 1)) for piece in pieces) == [
        (20.0, 30.0),
        (30.0, 40.0),
    ]
    assert [len(sheet["pieces"]) for sheet in snapshot["sheets"]] == [1, 1]


def test_two_sheets_keep_mixed_entity_doors(tmp_path):
    path = tmp_path / "sheets.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    _sheet(model, 1400, 0)
    _line_rect(model, 30, 30, 400, 600)
    model.add_lwpolyline(
        [(1460, 40), (1760, 40), (1760, 440), (1460, 440)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    document.saveas(path)
    snapshot = _import(path, ((40, 60, "Regular"), (30, 40, "Regular")))
    occupied = [sheet["sheet_no"] for sheet in snapshot["sheets"] if sheet["pieces"]]
    assert occupied == [1, 2]
    assert sum(len(sheet["pieces"]) for sheet in snapshot["sheets"]) == 2


def test_one_extracted_sheet_reimports(tmp_path):
    path = tmp_path / "sheet-two.dxf"
    document = ezdxf.new("R2010")
    model = document.modelspace()
    _sheet(model, 0, 0)
    model.add_circle((250, 250), 150, dxfattribs={"layer": "GEOMETRY"})
    _line_rect(model, 500, 40, 300, 400)
    document.saveas(path)
    pieces = _pieces(_import(path, ((30, 30, "Special"), (30, 40, "Regular"))))
    assert len(pieces) == 2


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
    model.add_lwpolyline(
        [(400, 20), (700, 20), (700, 420), (400, 420)],
        close=True,
        dxfattribs={"layer": "GEOMETRY"},
    )
    model.add_lwpolyline(
        [(400, 20), (700, 20), (700, 420), (400, 420)],
        close=True,
        dxfattribs={"layer": "CUT_PATH"},
    )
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
    pieces = _pieces(_import(path, ((30, 40, "Regular"),)))
    assert len(pieces) == 1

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
    loops = special["geometry"]["manufacturing"]["loops"]
    outer = next(loop for loop in loops if loop.get("role") == "outer")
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
    assert len(restored) == 1
    restored_arcs = _arcs(restored[0])
    assert len(restored_arcs) == 2
    assert sorted(arc["radius"] for arc in restored_arcs) == pytest.approx(
        sorted(arc["radius"] for arc in original),
        abs=0.05,
    )
    assert all(math.isfinite(arc["radius"]) and arc["radius"] > 1.0 for arc in restored_arcs)
