"""Manufacturing geometry contract for the rectangle search backend.

Search reserves the complete outer envelope; physical contours remain owned
by the native domain. No notch/void area is offered to this backend.
"""
from __future__ import annotations

from itertools import combinations
import math

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import polygon_area, validate_polygon
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import material_outline_cm
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import printable_corner_outline_cm
from almdina_erp.almdina_erp.domain.cutting.primitives import make_placed_piece, rects_have_clearance

CORNERS = frozenset({"Clipped Corner", "L-Shaped Corner"})
TOL = 1e-7


def supports_envelope(piece, machine_type):
    kind = piece.get("piece_type")
    if piece.get("special_shape_geometry_json"):
        return False
    if kind == "Regular":
        return True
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
