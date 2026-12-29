"""Proven finished cut outlines used by manufacturing consumers.

These helpers describe an already placed piece. They do not search, pack,
or optimize a cutting plan.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import validate_polygon
from almdina_erp.almdina_erp.domain.cutting.dxf_topology import PartGeometry
from almdina_erp.almdina_erp.domain.cutting.glass_opening_dxf import placed_glass_hole_mm
from almdina_erp.almdina_erp.domain.cutting.primitives import num

_GEOMETRY_TOLERANCE_CM = 1e-7
_SPECIAL_EPSILON_CM = 0.001
_MAX_SPECIAL_VERTICES = 64
_CORNER_TYPES = frozenset({"Clipped Corner", "L-Shaped Corner"})
_ROTATED_CORNER = {
    "Top Left": "Top Right",
    "Top Right": "Bottom Right",
    "Bottom Right": "Bottom Left",
    "Bottom Left": "Top Left",
}


def _rect(piece: Mapping[str, Any]) -> dict[str, float]:
    return {
        "x": num(piece.get("x")),
        "y": num(piece.get("y")),
        "w": num(piece.get("w")),
        "h": num(piece.get("h")),
    }


def _strictly_inside(
    inner: Mapping[str, float],
    outer: Mapping[str, float],
    tolerance: float,
) -> bool:
    return (
        num(inner["x"]) > num(outer["x"]) + tolerance
        and num(inner["y"]) > num(outer["y"]) + tolerance
        and num(inner["x"]) + num(inner["w"]) < num(outer["x"]) + num(outer["w"]) - tolerance
        and num(inner["y"]) + num(inner["h"]) < num(outer["y"]) + num(outer["h"]) - tolerance
    )


def opening_board_rect(placed: Mapping[str, Any]) -> dict[str, float] | None:
    """Finished Glass hole in usable-sheet centimetres.

    ``glass_hole_local_mm`` is already in the placed rectangle, including the
    one 90° mapping ``record_glass_opening`` applied. Sheet Y grows downward
    from the top of the usable area, matching the stored piece origin.
    """

    if str(placed.get("piece_type") or "") != "Glass":
        return None
    ring = placed.get("glass_hole_local_mm")
    if not isinstance(ring, (list, tuple)) or len(ring) < 4:
        return None
    points: list[tuple[float, float]] = []
    for point in ring:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            return None
        points.append((float(point[0]), float(point[1])))
    min_x = min(point[0] for point in points)
    max_x = max(point[0] for point in points)
    min_y = min(point[1] for point in points)
    max_y = max(point[1] for point in points)
    if max_x - min_x <= 0.05 or max_y - min_y <= 0.05:
        return None
    for x_mm, y_mm in points:
        on_vertical = abs(x_mm - min_x) <= 0.05 or abs(x_mm - max_x) <= 0.05
        on_horizontal = abs(y_mm - min_y) <= 0.05 or abs(y_mm - max_y) <= 0.05
        if not on_vertical or not on_horizontal:
            return None
    rect = {
        "x": num(placed.get("x")) + (min_x / 10.0),
        "y": num(placed.get("y")) + (min_y / 10.0),
        "w": (max_x - min_x) / 10.0,
        "h": (max_y - min_y) / 10.0,
    }
    host = _rect(placed)
    if not _strictly_inside(rect, host, _GEOMETRY_TOLERANCE_CM):
        return None
    return rect


def geometry_reserves_blank(piece: Mapping[str, Any]) -> bool:
    """True when the stored contour is interior and the blank stays reserved."""

    raw = piece.get("special_shape_geometry_json")
    if isinstance(raw, str):
        if not raw.strip():
            return False
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            return False
    elif isinstance(raw, Mapping):
        payload = raw
    else:
        return False
    return isinstance(payload, Mapping) and payload.get("reservation") == "blank"


def occupancy_outline_cm(piece: Mapping[str, Any]) -> tuple[tuple[float, float], ...] | None:
    """Area other pieces may not enter. Interior contours reserve the whole blank."""

    if geometry_reserves_blank(piece):
        stored = piece.get("blank_reservation_cm")
        if isinstance(stored, (list, tuple)) and len(stored) >= 3:
            points: list[tuple[float, float]] = []
            for point in stored:
                if not isinstance(point, (list, tuple)) or len(point) < 2:
                    return None
                points.append((float(point[0]), float(point[1])))
            return tuple(points)
        return _rectangle_outline(_as_placed_source(piece))
    return material_outline_cm(piece)


def _rings_match(
    left: tuple[tuple[float, float], ...] | None,
    right: tuple[tuple[float, float], ...] | None,
    tolerance: float = 0.05,
) -> bool:
    if not left or not right or len(left) != len(right):
        return False
    count = len(left)

    def aligned(shift: int, reverse: bool) -> bool:
        for index, point in enumerate(left):
            other_index = (shift - index) % count if reverse else (index + shift) % count
            other = right[other_index]
            if abs(point[0] - other[0]) > tolerance or abs(point[1] - other[1]) > tolerance:
                return False
        return True

    return any(aligned(shift, reverse) for shift in range(count) for reverse in (False, True))


def _baked_sheet_outline_cm(piece: Mapping[str, Any]) -> tuple[tuple[float, float], ...] | None:
    """Posed usable-sheet contour already stored in millimetres."""

    geometry = piece.get("geometry")
    if not isinstance(geometry, Mapping):
        return None
    if str(geometry.get("unit") or "mm") != "mm":
        return None
    outer = geometry.get("outer")
    if not isinstance(outer, (list, tuple)) or len(outer) < 3:
        return None
    points: list[tuple[float, float]] = []
    for point in outer:
        if not isinstance(point, (list, tuple)) or len(point) < 2:
            return None
        points.append((float(point[0]) / 10.0, float(point[1]) / 10.0))
    return tuple(points)


def material_outline_cm(piece: Mapping[str, Any]) -> tuple[tuple[float, float], ...] | None:
    """Board-centimetre cut outline. ``None`` means the shape is not proven."""

    stored = piece.get("placement_outline_cm")
    if isinstance(stored, (list, tuple)) and len(stored) >= 3:
        points: list[tuple[float, float]] = []
        for point in stored:
            if not isinstance(point, (list, tuple)) or len(point) < 2:
                return None
            points.append((float(point[0]), float(point[1])))
        return tuple(points)
    placed = _as_placed_source(piece)
    kind = str(placed.get("piece_type") or "Regular")
    if kind in _CORNER_TYPES:
        return _corner_outline(placed)
    if kind == "Special":
        if geometry_reserves_blank(placed):
            baked = _baked_sheet_outline_cm(placed)
            # A stored stock rectangle is not the interior cut. The JSON contour
            # keeps its door-local offset until a posed contour replaces it.
            if baked is not None and not _rings_match(baked, _rectangle_outline(placed)):
                return baked
        return _special_outline(placed)
    if kind == "Glass":
        if _glass_ring(placed) is None:
            return None
        return _rectangle_outline(placed)
    if kind == "Regular":
        return _rectangle_outline(placed)
    return None


def finished_part_geometry_cm(piece: Mapping[str, Any]) -> PartGeometry | None:
    """Proven finished cut geometry in board centimetres, including Glass holes."""

    return _part_geometry(piece)


def _part_geometry(piece: Mapping[str, Any]) -> PartGeometry | None:
    outer = occupancy_outline_cm(piece)
    if outer is None:
        return None
    return PartGeometry(outer=outer, holes=_glass_holes(piece))


def _as_placed_source(piece: Mapping[str, Any]) -> dict[str, Any]:
    placed = dict(piece)
    if num(placed.get("w")) > 0 and num(placed.get("h")) > 0:
        return placed
    placed["x"] = 0.0
    placed["y"] = 0.0
    placed["w"] = num(placed.get("width_cm"))
    placed["h"] = num(placed.get("length_cm"))
    placed["rotated"] = False
    return placed


def _rectangle_outline(
    placed: Mapping[str, Any],
) -> tuple[tuple[float, float], ...] | None:
    width = num(placed.get("w"))
    height = num(placed.get("h"))
    if width <= 0 or height <= 0:
        return None
    x_pos = num(placed.get("x"))
    y_pos = num(placed.get("y"))
    return (
        (x_pos, y_pos),
        (x_pos + width, y_pos),
        (x_pos + width, y_pos + height),
        (x_pos, y_pos + height),
    )


def _corner_outline(
    placed: Mapping[str, Any],
) -> tuple[tuple[float, float], ...] | None:
    oriented = _outline_from_recorded_orientation(placed)
    if oriented is not None:
        return oriented
    width = num(placed.get("w"))
    height = num(placed.get("h"))
    if width <= 0 or height <= 0:
        return None
    position = str(placed.get("clipped_corner_position") or "")
    cut_x = num(placed.get("clipped_corner_width_cm"))
    cut_y = num(placed.get("clipped_corner_length_cm"))
    if placed.get("rotated"):
        position = _ROTATED_CORNER.get(position, "")
        cut_x, cut_y = cut_y, cut_x
    if cut_x <= 0 or cut_y <= 0 or cut_x >= width or cut_y >= height:
        return None
    local = _corner_local(
        width,
        height,
        cut_x,
        cut_y,
        position,
        str(placed.get("piece_type") or ""),
    )
    if local is None or validate_polygon(local, _GEOMETRY_TOLERANCE_CM):
        return None
    x_pos = num(placed.get("x"))
    y_pos = num(placed.get("y"))
    return tuple((x_pos + point[0], y_pos + point[1]) for point in local)


def _special_outline(
    placed: Mapping[str, Any],
) -> tuple[tuple[float, float], ...] | None:
    raw = placed.get("special_shape_geometry_json")
    if isinstance(raw, str):
        if not raw.strip():
            return None
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError:
            return None
    elif isinstance(raw, Mapping):
        payload = raw
    else:
        return None
    if (
        not isinstance(payload, Mapping)
        or payload.get("version") != 1
        or payload.get("kind") != "polygon"
        or payload.get("units") != "cm"
        or payload.get("exact") is False
    ):
        return None
    blank_w = round(num(payload.get("blank_width_cm")), 3)
    blank_h = round(num(payload.get("blank_length_cm")), 3)
    expected_w = num(
        placed.get("original_w")
        or placed.get("original_width_cm")
        or placed.get("width_cm")
        or blank_w
    )
    expected_h = num(
        placed.get("original_h")
        or placed.get("original_length_cm")
        or placed.get("length_cm")
        or blank_h
    )
    if blank_w <= 0 or blank_h <= 0:
        return None
    if abs(blank_w - expected_w) > _SPECIAL_EPSILON_CM or abs(blank_h - expected_h) > _SPECIAL_EPSILON_CM:
        return None
    points = _normalized_special_points(payload.get("points"))
    if points is None or not (3 <= len(points) <= _MAX_SPECIAL_VERTICES):
        return None
    if any(
        point[0] < -_SPECIAL_EPSILON_CM
        or point[1] < -_SPECIAL_EPSILON_CM
        or point[0] > blank_w + _SPECIAL_EPSILON_CM
        or point[1] > blank_h + _SPECIAL_EPSILON_CM
        for point in points
    ):
        return None
    reservation = str(payload.get("reservation") or "")
    if reservation not in {"", "blank"}:
        return None
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    # Historical polygons must still span the blank. Interior drawing contours
    # are marked reservation=blank and keep their stored offset.
    if reservation != "blank" and (
        abs(min(xs)) > _SPECIAL_EPSILON_CM
        or abs(max(xs) - blank_w) > _SPECIAL_EPSILON_CM
        or abs(min(ys)) > _SPECIAL_EPSILON_CM
        or abs(max(ys) - blank_h) > _SPECIAL_EPSILON_CM
    ):
        return None
    if validate_polygon(points, _SPECIAL_EPSILON_CM):
        return None
    if placed.get("rotated"):
        points = tuple((blank_h - point[1], point[0]) for point in points)
        scale_w, scale_h = blank_h, blank_w
    else:
        scale_w, scale_h = blank_w, blank_h
    viewport_w = num(placed.get("w"))
    viewport_h = num(placed.get("h"))
    if viewport_w <= 0 or viewport_h <= 0 or scale_w <= 0 or scale_h <= 0:
        return None
    x_pos = num(placed.get("x"))
    y_pos = num(placed.get("y"))
    outline = tuple(
        (
            x_pos + (point[0] / scale_w) * viewport_w,
            y_pos + (point[1] / scale_h) * viewport_h,
        )
        for point in points
    )
    if validate_polygon(outline, _GEOMETRY_TOLERANCE_CM):
        return None
    return outline


def _normalized_special_points(points: Any) -> tuple[tuple[float, float], ...] | None:
    if not isinstance(points, (list, tuple)):
        return None
    normalized: list[tuple[float, float]] = []
    for point in points:
        if not isinstance(point, (list, tuple)) or len(point) != 2:
            return None
        normalized.append((round(num(point[0]), 3), round(num(point[1]), 3)))
    if len(normalized) > 1 and normalized[0] == normalized[-1]:
        normalized.pop()
    return tuple(normalized)


def _glass_ring(placed: Mapping[str, Any]) -> list[list[float]] | None:
    stored = placed.get("glass_hole_local_mm")
    if isinstance(stored, (list, tuple)) and len(stored) >= 4:
        return stored
    ring = placed_glass_hole_mm(placed, rotated=bool(placed.get("rotated")))
    return ring


def _glass_holes(piece: Mapping[str, Any]) -> tuple[tuple[tuple[float, float], ...], ...]:
    polygon = _hole_polygon(piece)
    if polygon is None:
        return ()
    return (polygon,)


def _hole_polygon(host: Mapping[str, Any]) -> tuple[tuple[float, float], ...] | None:
    rect = opening_board_rect(host)
    if rect is None:
        ring = _glass_ring(host)
        if ring is None:
            return None
        probe = dict(host)
        probe["piece_type"] = "Glass"
        probe["glass_hole_local_mm"] = ring
        if num(probe.get("w")) <= 0:
            probe["w"] = num(probe.get("width_cm"))
            probe["h"] = num(probe.get("length_cm"))
            probe["x"] = num(probe.get("x"))
            probe["y"] = num(probe.get("y"))
        rect = opening_board_rect(probe)
    if rect is None:
        return None
    x_pos = num(rect["x"])
    y_pos = num(rect["y"])
    return (
        (x_pos, y_pos),
        (x_pos + num(rect["w"]), y_pos),
        (x_pos + num(rect["w"]), y_pos + num(rect["h"])),
        (x_pos, y_pos + num(rect["h"])),
    )


def _l_polygons(
    width: float, height: float, cut_x: float, cut_y: float
) -> dict[str, tuple[tuple[float, float], ...]]:
    return {
        "Top Right": (
            (0.0, 0.0),
            (width - cut_x, 0.0),
            (width - cut_x, cut_y),
            (width, cut_y),
            (width, height),
            (0.0, height),
        ),
        "Top Left": (
            (cut_x, 0.0),
            (width, 0.0),
            (width, height),
            (0.0, height),
            (0.0, cut_y),
            (cut_x, cut_y),
        ),
        "Bottom Right": (
            (0.0, 0.0),
            (width, 0.0),
            (width, height - cut_y),
            (width - cut_x, height - cut_y),
            (width - cut_x, height),
            (0.0, height),
        ),
        "Bottom Left": (
            (0.0, 0.0),
            (width, 0.0),
            (width, height),
            (cut_x, height),
            (cut_x, height - cut_y),
            (0.0, height - cut_y),
        ),
    }


def _clipped_polygons(
    width: float, height: float, cut_x: float, cut_y: float
) -> dict[str, tuple[tuple[float, float], ...]]:
    return {
        "Top Right": (
            (0.0, 0.0),
            (width - cut_x, 0.0),
            (width, cut_y),
            (width, height),
            (0.0, height),
        ),
        "Top Left": (
            (cut_x, 0.0),
            (width, 0.0),
            (width, height),
            (0.0, height),
            (0.0, cut_y),
        ),
        "Bottom Right": (
            (0.0, 0.0),
            (width, 0.0),
            (width, height - cut_y),
            (width - cut_x, height),
            (0.0, height),
        ),
        "Bottom Left": (
            (0.0, 0.0),
            (width, 0.0),
            (width, height),
            (cut_x, height),
            (0.0, height - cut_y),
        ),
    }


def _outline_from_recorded_orientation(
    placed: Mapping[str, Any],
) -> tuple[tuple[float, float], ...] | None:
    """Draw a corner from its stored position plus the shared transform.

    Historical pieces that only have ``rotated`` stay on the one-swap path.
    A recorded quarter-turn or mirror is applied once, to the original local
    polygon, and is not combined with that swap.
    """

    turns = placed.get("corner_rotation_quarter_turns")
    if not isinstance(turns, int):
        recorded = placed.get("placement_quarter_turns")
        turns = recorded if isinstance(recorded, int) else None
    from .placement_orientation import recorded_mirror

    if not isinstance(turns, int) and not recorded_mirror(placed):
        return None
    mirrored = recorded_mirror(placed)
    width = num(placed.get("original_w")) or num(placed.get("width_cm"))
    height = num(placed.get("original_h")) or num(placed.get("length_cm"))
    if width <= 0 or height <= 0:
        return None
    position = str(placed.get("clipped_corner_position") or "")
    cut_x = num(placed.get("clipped_corner_width_cm"))
    cut_y = num(placed.get("clipped_corner_length_cm"))
    if cut_x <= 0 or cut_y <= 0 or cut_x >= width or cut_y >= height:
        return None
    local = _corner_local(
        width,
        height,
        cut_x,
        cut_y,
        position,
        str(placed.get("piece_type") or ""),
    )
    if local is None or validate_polygon(local, _GEOMETRY_TOLERANCE_CM):
        return None
    from .placement_orientation import PlacementOrientation, transform_ring

    moved = transform_ring(
        local,
        PlacementOrientation(mirrored, int(turns or 0) % 4),
        width=width,
        height=height,
    )
    x_pos = num(placed.get("x"))
    y_pos = num(placed.get("y"))
    return tuple((x_pos + point[0], y_pos + point[1]) for point in moved)


def _corner_local(
    width: float,
    height: float,
    cut_x: float,
    cut_y: float,
    position: str,
    piece_type: str,
) -> tuple[tuple[float, float], ...] | None:
    table = (
        _l_polygons(width, height, cut_x, cut_y)
        if piece_type == "L-Shaped Corner"
        else _clipped_polygons(width, height, cut_x, cut_y)
    )
    return table.get(position)
