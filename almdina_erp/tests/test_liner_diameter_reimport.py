"""Re-import a liner centerline under a different current tool diameter.

Acceptance follows the existing cutter-end and lead-out rules. A changed
diameter is not itself a reason to reject the file, and a failed check is a
machining error rather than a missing piece identity.
"""

from __future__ import annotations

import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import ezdxf
import pytest

from almdina_erp.almdina_erp.domain.cutting.catalog import DEFAULT_OPTIMIZATION_MODE_ID
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
    LinerPiece,
    compare_liner_path,
    liner_strip_polygon_mm,
    liner_toolpath_mm,
)
from almdina_erp.almdina_erp.domain.cutting.plan_settings import (
    DEFAULT_MACHINE_TYPE,
    DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
    normalize_plan_settings,
)
from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import present_issue
from almdina_erp.almdina_erp.services import dxf_import_service
from almdina_erp.almdina_erp.services.dxf_autocad_normalization import rebuild_autocad_dxf
from almdina_erp.almdina_erp.services.dxf_import_service import DxfImportError
from almdina_erp.almdina_erp.services.strict_dxf_import_service import parse_production_dxf

FULL_HEIGHT_MM = 2440.0
TRIM_MM = 5.0
SAW_MM = 5.0
DOOR = (40.0, 80.0)
LINER = (10.0, 1.8, "edge_long_left")


def _settings():
    return normalize_plan_settings(
        optimization_mode=DEFAULT_OPTIMIZATION_MODE_ID,
        machine_type=DEFAULT_MACHINE_TYPE,
        optimization_time_limit_sec=DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
        kerf_mm=SAW_MM,
        preferred_trim_mm=TRIM_MM,
    )


def _row(
    *,
    instance: str,
    liner: bool = False,
    groove: bool = False,
    width_cm: float = DOOR[0],
    length_cm: float = DOOR[1],
    liner_offset_cm: float = LINER[0],
    liner_width_cm: float = LINER[1],
    liner_side: str = LINER[2],
):
    return SimpleNamespace(
        piece_instance_id=instance,
        qty=1,
        piece_type="Regular",
        width_cm=width_cm,
        length_cm=length_cm,
        cut_width_cm=width_cm,
        cut_length_cm=length_cm,
        allow_rotation=0,
        extra_liner=1 if liner else 0,
        extra_back_groove=1 if groove else 0,
        extra_full_door_double=0,
        extra_recessed_handle_cutout=0,
        extra_double=0,
        liner_reference_side=liner_side if liner else "",
        liner_offset_cm=liner_offset_cm if liner else 0,
        liner_width_cm=liner_width_cm if liner else 0,
        liner_start_cm=0,
        liner_length_cm=0,
        back_groove_reference_side="edge_long_right" if groove else "",
        back_groove_offset_cm=8 if groove else 0,
        back_groove_width_cm=1.6 if groove else 0,
        back_groove_start_cm=0,
        back_groove_length_cm=0,
        edge_long_right=0,
        edge_long_left=0,
        edge_width_top=0,
        edge_width_bottom=0,
        edge_break=0,
    )


def _order(*rows):
    return SimpleNamespace(
        board_width_cm=122,
        board_length_cm=244,
        full_board_width_mm=1220,
        full_board_length_mm=2440,
        default_edge_type="",
        pieces=list(rows),
    )


def _sheet_point(point, origin):
    origin_x, origin_y = origin
    x, y = point
    return (
        TRIM_MM + origin_x + x,
        FULL_HEIGHT_MM - TRIM_MM - (origin_y + y),
    )


def _toolpath(kind, diameter, origin, *, side, offset_cm, width_cm):
    piece = LinerPiece("Regular", DOOR[0], DOOR[1])
    width_mm = DOOR[0] * 10.0
    height_mm = DOOR[1] * 10.0
    outline = ((0.0, 0.0), (width_mm, 0.0), (width_mm, height_mm), (0.0, height_mm))
    path = liner_toolpath_mm(
        piece,
        side,
        offset_cm,
        width_cm,
        diameter,
        0,
        0,
        addon_kind=kind,
    )
    return (
        tuple(_sheet_point(point, origin) for point in outline),
        [_sheet_point(point, origin) for point in path],
    )


def _write(parts):
    document = ezdxf.new("R2010")
    modelspace = document.modelspace()
    for layer_name in ("SHEET_OUTLINE", "CUT_PATH", "Liner", "Rear Groove", "text"):
        if layer_name not in document.layers:
            document.layers.add(name=layer_name)
    sheet = ((0, 0), (1220, 0), (1220, 2440), (0, 2440))
    for start, end in zip(sheet, (*sheet[1:], sheet[0])):
        modelspace.add_line(start, end, dxfattribs={"layer": "SHEET_OUTLINE"})
    for outline, liner, groove, label in parts:
        for start, end in zip(outline, (*outline[1:], outline[0])):
            modelspace.add_line(start, end, dxfattribs={"layer": "CUT_PATH"})
        if liner:
            modelspace.add_lwpolyline(liner, dxfattribs={"layer": "Liner"}, close=False)
        if groove:
            modelspace.add_lwpolyline(groove, dxfattribs={"layer": "Rear Groove"}, close=False)
        modelspace.add_text(label, dxfattribs={"layer": "text", "insert": outline[0], "height": 12})
    handle = tempfile.NamedTemporaryFile(suffix=".dxf", delete=False)
    handle.close()
    document.saveas(handle.name)
    Path(handle.name).write_bytes(rebuild_autocad_dxf(Path(handle.name).read_bytes()))
    return handle.name


def _import(path, order, *, liner_mm, groove_mm=4.0):
    with patch.object(dxf_import_service.frappe, "get_site_path", return_value=path):
        return parse_production_dxf(
            path,
            order,
            settings=_settings(),
            tool_diameters={
                "liner_tool_diameter_mm": liner_mm,
                "handle_recess_tool_diameter_mm": SAW_MM,
                "rear_groove_tool_diameter_mm": groove_mm,
            },
        )


def _liner_pair(export_mm, *, gap_mm=80.0):
    first = _toolpath("liner", export_mm, (0.0, 0.0), side=LINER[2], offset_cm=LINER[0], width_cm=LINER[1])
    second = _toolpath(
        "liner",
        export_mm,
        (DOOR[0] * 10.0 + gap_mm, 0.0),
        side=LINER[2],
        offset_cm=LINER[0],
        width_cm=LINER[1],
    )
    return _write((
        (first[0], first[1], None, "1"),
        (second[0], second[1], None, "2"),
    ))


def _reject(path, order, **diameters):
    with pytest.raises(DxfImportError) as caught:
        _import(path, order, **diameters)
    return caught.value


def _two_liners():
    return _order(
        _row(instance="piece-1", liner=True),
        _row(instance="piece-2", liner=True),
    )


@pytest.mark.parametrize("diameter", [8.0, 10.0])
def test_export_and_import_use_the_same_liner_diameter(diameter):
    path = _liner_pair(diameter)
    snapshot = _import(path, _two_liners(), liner_mm=diameter)
    pieces = [piece for sheet in snapshot["sheets"] for piece in sheet["pieces"]]
    assert len(pieces) == 2
    assert all(any(item["kind"] == "liner" for item in piece["overlays"]) for piece in pieces)


def test_a_small_diameter_change_stays_valid_when_the_path_still_fits():
    # Radius changes by 0.1 mm, inside the existing 0.25 mm numeric tolerance.
    path = _liner_pair(8.0)
    snapshot = _import(path, _two_liners(), liner_mm=8.2)
    pieces = [piece for sheet in snapshot["sheets"] for piece in sheet["pieces"]]
    assert len(pieces) == 2


def test_eight_millimetre_path_is_incompatible_with_a_ten_millimetre_liner():
    path = _liner_pair(8.0)
    error = _reject(path, _two_liners(), liner_mm=10.0)
    assert "PIECE_IDENTITY_MISSING" not in error.codes
    assert "PERSISTED_CUT_SPECS" not in error.codes
    assert "UNEXPECTED_ERROR" not in error.codes
    assert error.codes
    assert all(code == "LINER_SHAPE_MISMATCH" for code in error.codes)
    issue = error.issues[0]
    assert issue.params["reason_code"] == "extension_short"
    assert issue.params["overlay_kind"] == "liner"
    assert issue.params["tool_diameter_mm"] == 10.0
    assert issue.params["required_end_extension_mm"] == 5.0
    assert issue.params["measured_centerline_extension_mm"] == pytest.approx(4.0, abs=0.05)
    assert "original" not in issue.params
    assert issue.target.source_piece_no in {1, 2}
    card = present_issue(issue)
    assert "10" in card.problem
    assert "4" in card.problem
    assert "5" in card.problem
    assert "deduct" not in f"{card.problem} {card.action}".lower()
    assert "PIECE_IDENTITY" not in card.problem


def test_ten_millimetre_path_is_incompatible_with_an_eight_millimetre_liner():
    path = _liner_pair(10.0)
    error = _reject(path, _two_liners(), liner_mm=8.0)
    assert "PIECE_IDENTITY_MISSING" not in error.codes
    assert "PERSISTED_CUT_SPECS" not in error.codes
    assert "UNEXPECTED_ERROR" not in error.codes
    assert error.codes[0] == "OVERLAY_OUTSIDE_ALLOWED_BOUNDARY"
    issue = error.issues[0]
    assert float(issue.params["tool_diameter_mm"]) == pytest.approx(8.0)
    assert float(issue.params["actual_extension_mm"]) == pytest.approx(5.0, abs=0.05)
    assert float(issue.params["allowed_extension_mm"]) == pytest.approx(4.0)


def test_saw_diameter_does_not_replace_the_liner_diameter():
    path = _liner_pair(8.0)
    snapshot = _import(path, _two_liners(), liner_mm=8.0)
    assert snapshot["sheets"][0]["pieces"]
    error = _reject(path, _two_liners(), liner_mm=SAW_MM)
    assert "PIECE_IDENTITY_MISSING" not in error.codes
    assert error.codes[0] == "OVERLAY_OUTSIDE_ALLOWED_BOUNDARY"
    assert float(error.issues[0].params["tool_diameter_mm"]) == pytest.approx(SAW_MM)


def test_same_size_doors_stay_distinct_when_their_machining_differs():
    liner = _toolpath("liner", 8.0, (0.0, 0.0), side=LINER[2], offset_cm=LINER[0], width_cm=LINER[1])
    groove = _toolpath(
        "back_groove",
        4.0,
        (DOOR[0] * 10.0 + 80.0, 0.0),
        side="edge_long_right",
        offset_cm=8.0,
        width_cm=1.6,
    )
    path = _write((
        (liner[0], liner[1], None, "liner"),
        (groove[0], None, groove[1], "groove"),
    ))
    order = _order(
        _row(instance="piece-1", liner=True),
        _row(instance="piece-2", groove=True),
    )
    snapshot = _import(path, order, liner_mm=8.0, groove_mm=4.0)
    pieces = {piece["source_piece_no"]: piece for sheet in snapshot["sheets"] for piece in sheet["pieces"]}
    assert {item["kind"] for item in pieces[1]["overlays"]} == {"liner"}
    assert {item["kind"] for item in pieces[2]["overlays"]} == {"back_groove"}


def test_a_missing_liner_mark_remains_an_identity_failure():
    outline = _toolpath("liner", 8.0, (0.0, 0.0), side=LINER[2], offset_cm=LINER[0], width_cm=LINER[1])[0]
    other = _toolpath(
        "liner",
        8.0,
        (DOOR[0] * 10.0 + 80.0, 0.0),
        side=LINER[2],
        offset_cm=LINER[0],
        width_cm=LINER[1],
    )[0]
    path = _write(((outline, None, None, "1"), (other, None, None, "2")))
    error = _reject(path, _two_liners(), liner_mm=8.0)
    assert error.codes[0] == "PIECE_IDENTITY_MISSING"


def test_a_different_cut_size_stays_a_dimension_mismatch():
    path = _liner_pair(8.0)
    order = _order(
        _row(instance="piece-1", liner=True, width_cm=41.0),
        _row(instance="piece-2", liner=True, width_cm=41.0),
    )
    error = _reject(path, order, liner_mm=8.0)
    assert error.codes == ["EXPECTED_PIECE_MISMATCH"]
    assert error.issues[0].params["dxf_sizes_label"].startswith("40 × 80")
    assert error.issues[0].params["expected_sizes_label"].startswith("41 × 80")


def test_liner_width_and_position_keep_their_own_errors():
    path = _liner_pair(8.0)
    wide = _order(
        _row(instance="piece-1", liner=True, liner_width_cm=2.4),
        _row(instance="piece-2", liner=True, liner_width_cm=2.4),
    )
    width_error = _reject(path, wide, liner_mm=8.0)
    assert "PIECE_IDENTITY_MISSING" not in width_error.codes
    assert "PERSISTED_CUT_SPECS" not in width_error.codes
    assert width_error.codes[0] == "LINER_SHAPE_MISMATCH"
    assert width_error.issues[0].params["reason_code"] == "coverage_gap"

    shifted = _order(
        _row(instance="piece-1", liner=True, liner_offset_cm=15.0),
        _row(instance="piece-2", liner=True, liner_offset_cm=15.0),
    )
    offset_error = _reject(path, shifted, liner_mm=8.0)
    assert "PIECE_IDENTITY_MISSING" not in offset_error.codes
    assert "PERSISTED_CUT_SPECS" not in offset_error.codes
    assert offset_error.codes[0] == "LINER_SHAPE_MISMATCH"
    assert offset_error.issues[0].params["reason_code"] == "coverage_gap"

    piece = LinerPiece("Regular", 40, 60)
    strip = liner_strip_polygon_mm(piece, "edge_width_top", 2, 1.5)
    assert compare_liner_path(strip, piece, "edge_width_top", 2, 1.5).ok
    offset = compare_liner_path([(x, y + 10) for x, y in strip], piece, "edge_width_top", 2, 1.5)
    assert offset.code == "liner_offset_mismatch"
    assert offset.expected == "2.000"
    assert offset.measured == "3.000"
    wider = liner_strip_polygon_mm(piece, "edge_width_top", 2, 3)
    width = compare_liner_path(wider, piece, "edge_width_top", 2, 1.5)
    assert width.code == "liner_width_mismatch"
    assert width.expected == "1.500"
    assert width.measured == "3.000"


def test_a_liner_that_enters_the_next_door_is_a_collision():
    # The doors stay farther apart than the 5 mm saw. The centerline stops
    # 2 mm short of the next door, and the 16 mm cutter disk still enters it.
    first = _toolpath("liner", 16.0, (0.0, 0.0), side=LINER[2], offset_cm=LINER[0], width_cm=LINER[1])
    second = _toolpath(
        "liner",
        16.0,
        (0.0, DOOR[1] * 10.0 + 10.0),
        side=LINER[2],
        offset_cm=LINER[0],
        width_cm=LINER[1],
    )
    path = _write((
        (first[0], first[1], None, "1"),
        (second[0], second[1], None, "2"),
    ))
    error = _reject(path, _two_liners(), liner_mm=16.0)
    assert "PIECE_IDENTITY_MISSING" not in error.codes
    assert "KERF_VIOLATION" not in error.codes
    assert "OVERLAY_COLLIDES_WITH_ADJACENT_PIECE" in error.codes
