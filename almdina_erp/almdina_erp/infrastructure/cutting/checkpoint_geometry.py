"""Manufacturing geometry contract for the rectangle search backend.

Search reserves the complete outer envelope; physical contours remain owned
by the native domain. No notch/void area is offered to this backend.
"""
from __future__ import annotations

from itertools import combinations
import json
import math
from collections.abc import Mapping

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import polygon_area, validate_polygon
from almdina_erp.almdina_erp.domain.cutting.glass_opening_dxf import placed_glass_hole_mm
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import (
    material_outline_cm, opening_board_rect, finished_part_geometry_cm,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_topology import polygon_strictly_contains_polygon
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import printable_corner_outline_cm
from almdina_erp.almdina_erp.domain.cutting.primitives import make_placed_piece, rects_have_clearance

CORNERS = frozenset({"Clipped Corner", "L-Shaped Corner"})
TOL = 1e-7


def _blank_special(piece):
    raw = piece.get("special_shape_geometry_json")
    return raw is None or isinstance(raw, str) and not raw.strip()


def _special_outline_supported(piece):
    """Accept only a native CNC blank or a proven door-local polygon."""
    if _blank_special(piece):
        return True  # Calculation only; native approval still requires a cut outline.
    raw = piece.get("special_shape_geometry_json")
    try:
        payload = json.loads(raw) if isinstance(raw, str) else raw
        if not isinstance(payload, Mapping):
            return False
        points = payload.get("points")
        if not isinstance(points, (list, tuple)) or any(
                not isinstance(p, (list, tuple)) or len(p) != 2
                or any(isinstance(v, bool) or not isinstance(v, (int, float))
                       or not math.isfinite(v) for v in p) for p in points):
            return False
        if any(isinstance(payload.get(key), bool) or not isinstance(payload.get(key), (int, float))
               or not math.isfinite(payload[key]) for key in ("blank_width_cm", "blank_length_cm")):
            return False
        return material_outline_cm(piece) is not None
    except (ValueError, TypeError, KeyError, ArithmeticError):
        return False


def _glass_opening_supported(piece):
    """Only admit Glass with a native-proven through opening in its cut blank."""
    try:
        ring = placed_glass_hole_mm(piece, rotated=False)
        if not ring or any(not math.isfinite(v) for pt in ring for v in pt):
            return False
        probe = dict(piece, x=0, y=0, w=piece["width_cm"], h=piece["length_cm"],
                     glass_hole_local_mm=ring)
        return opening_board_rect(probe) is not None
    except (ValueError, TypeError, KeyError, ArithmeticError):
        return False


def supports_envelope(piece, machine_type):
    kind = piece.get("piece_type")
    if kind == "Special":
        return machine_type in {"Auto", "CNC Router"} and _special_outline_supported(piece)
    if piece.get("special_shape_geometry_json"):
        return False
    if kind == "Regular":
        return True
    if kind == "Glass":
        return machine_type in {"Auto", "CNC Router"} and _glass_opening_supported(piece)
    return (machine_type in {"Auto", "CNC Router"} and kind in CORNERS
            and printable_corner_outline_cm(piece) is not None)


def _same_ring(actual, expected):
    if len(actual) != len(expected):
        return False
    size = len(actual)
    return any(
        all(math.dist(point, expected[(start + step * i) % size]) <= TOL
            for i, point in enumerate(actual))
        for start in range(size) for step in (1, -1)
    )


def corner_errors(plan, requested):
    """Prove the actual contour and source semantics after every projection."""
    by_id = {p["id"]: p for p in requested}
    errors = []
    for sheet in plan.get("sheets", []):
        for placed in sheet.get("pieces", []):
            source = by_id.get(placed["id"])
            if source is None or source.get("piece_type") not in CORNERS:
                continue
            try:
                expected = make_placed_piece(
                    source, placed["x"], placed["y"], placed["w"], placed["h"],
                    bool(placed.get("rotated")),
                )
                actual = material_outline_cm(placed)
                canonical = material_outline_cm(expected)
                # Corner metadata is not interchangeable even if a symmetric
                # contour happens to be geometrically identical.
                fields = ("piece_type", "clipped_corner_position",
                          "clipped_corner_width_cm", "clipped_corner_length_cm",
                          "original_w", "original_h", "edge_break", "edge_break_only")
                if (any(placed.get(k) != expected.get(k) for k in fields)
                        or not actual or not canonical or len(actual) != len(canonical)
                        or validate_polygon(actual, TOL)
                        or not _same_ring(actual, canonical)):
                    raise ValueError("corner contour differs from source")
                cut_area = source["clipped_corner_width_cm"] * source["clipped_corner_length_cm"]
                if source["piece_type"] == "Clipped Corner":
                    cut_area /= 2
                area = placed["w"] * placed["h"] - cut_area
                if not math.isclose(abs(polygon_area(actual)), area, rel_tol=1e-8, abs_tol=TOL):
                    raise ValueError("corner area differs from source")
            except (ValueError, TypeError, KeyError, ArithmeticError):
                errors.append(f"Piece {placed.get('label')} has invalid corner manufacturing geometry.")
    return errors


def prove_envelope_clearance(sheets, kerf):
    """The worker must not claim space in a notch even if native nesting could."""
    if any(not rects_have_clearance(a, b, kerf)
           for sheet in sheets for a, b in combinations(sheet["pieces"], 2)):
        raise ValueError("candidate violates search envelope clearance")


def special_errors(plan, requested, kerf):
    """Preserve raw stock and exact polygon identity through native projection."""
    by_id = {p["id"]: p for p in requested}
    errors = []
    for sheet in plan.get("sheets", []):
        placed_pieces = sheet.get("pieces", [])
        for placed in placed_pieces:
            source = by_id.get(placed["id"])
            if source is None or source.get("piece_type") != "Special":
                continue
            try:
                expected = make_placed_piece(
                    source, placed["x"], placed["y"], placed["w"], placed["h"],
                    bool(placed.get("rotated")),
                )
                fields = ("piece_type", "special_shape_geometry_json", "original_w", "original_h")
                if any(placed.get(k) != expected.get(k) for k in fields):
                    raise ValueError("Special source geometry differs")
                actual = material_outline_cm(placed)
                canonical = material_outline_cm(expected)
                if _blank_special(source):
                    # Never turn an undrawn blank into a proven cut contour.
                    if actual is not None or placed.get("geometry"):
                        raise ValueError("undrawn Special has invented contour")
                elif (not actual or not canonical or validate_polygon(actual, TOL)
                      or not _same_ring(actual, canonical)):
                    raise ValueError("Special contour differs from source")
                if any(not rects_have_clearance(placed, other, kerf)
                       for other in placed_pieces if other is not placed):
                    raise ValueError("Special stock envelope is not reserved")
            except (ValueError, TypeError, KeyError, ArithmeticError):
                errors.append(f"Piece {placed.get('label')} has invalid Special manufacturing geometry.")
    return errors


def glass_errors(plan, requested, kerf):
    """Reprove the native through-cut and reserve the whole blank, not its hole."""
    by_id = {p["id"]: p for p in requested}
    errors = []
    for sheet in plan.get("sheets", []):
        placed_pieces = sheet.get("pieces", [])
        for placed in placed_pieces:
            source = by_id.get(placed["id"])
            if source is None or source.get("piece_type") != "Glass":
                continue
            try:
                expected = make_placed_piece(
                    source, placed["x"], placed["y"], placed["w"], placed["h"],
                    bool(placed.get("rotated")),
                )
                fields = ("piece_type", "original_w", "original_h", "glass_margin_mm",
                          "glass_margin_mode", "glass_margin_top_mm", "glass_margin_bottom_mm",
                          "glass_margin_left_mm", "glass_margin_right_mm")
                if any(placed.get(k) != expected.get(k) for k in fields):
                    raise ValueError("Glass source margins differ")
                ring = placed.get("glass_hole_local_mm")
                canonical_ring = expected.get("glass_hole_local_mm")
                if (not ring or not canonical_ring or validate_polygon(ring, TOL)
                        or not _same_ring(ring, canonical_ring)):
                    raise ValueError("Glass opening differs from source")
                actual = finished_part_geometry_cm(placed)
                canonical = finished_part_geometry_cm(expected)
                if (not actual or not canonical or len(actual.holes) != 1
                        or len(canonical.holes) != 1
                        or not _same_ring(actual.outer, canonical.outer)
                        or not _same_ring(actual.holes[0], canonical.holes[0])
                        or not polygon_strictly_contains_polygon(actual.outer, actual.holes[0], tolerance=TOL)
                        or placed.get("geometry") or placed.get("glass_host_piece_id") not in (None, "")):
                    raise ValueError("Glass cut geometry cannot be proven")
                if any(not rects_have_clearance(placed, other, kerf)
                       for other in placed_pieces if other is not placed):
                    raise ValueError("Glass stock envelope is not reserved")
            except (ValueError, TypeError, KeyError, ArithmeticError):
                errors.append(f"Piece {placed.get('label')} has invalid Glass manufacturing geometry.")
    return errors
