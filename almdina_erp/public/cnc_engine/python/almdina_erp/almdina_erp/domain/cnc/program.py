"""Intermediate CNC motion model extracted from approved DXF geometry.

This module does not emit G-code, choose a machine origin, or offset a path
a second time. Closed cutter-center rings keep a deterministic direction.
Connected lines become one path. A branch is split into simple chains instead
of inventing a route through the junction.
"""

from __future__ import annotations

import hashlib
import json
import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace

from almdina_erp.almdina_erp.domain.cnc.operations import (
    CNC_OPERATION_TYPES,
    CNC_OPERATIONS_BY_KEY,
    ILLUSTRATIVE_DXF_LAYERS,
    SHEET_PERIMETER_OPERATION_KEY,
    primary_operation_for_layer,
)
from almdina_erp.almdina_erp.domain.cnc.tool_preset import (
    ToolPresetError,
    ToolPresetValues,
    assert_single_tool_for_file,
    normalize_tool_preset,
)


CHAIN_TOLERANCE_MM = 0.05
_DIAMETER_TOLERANCE_MM = 0.05
_DIAMETER_ISSUE_CODES = frozenset({"tool_diameter_kerf_mismatch", "tool_diameter_plan_mismatch"})
COORDINATE_SPACE = "sheet_bottom_left_y_up_mm"
MACHINE_ORIGIN = "not_established"
DEPTH_CONVENTION = "positive_millimetres"
_ROLE_ISSUES = {
    "region_boundary": "region_not_supported",
    "finished_boundary": "cut_path_is_piece_boundary",
    "unmatched_cut": "cut_path_does_not_match_approved_centers",
    "unverified": "compensation_unverified",
    "invalid": "geometry_invalid",
    "mill_path_unverified": "mill_path_unverified",
    "mill_placement_unknown": "mill_placement_unknown",
    "mill_parameters_missing": "mill_parameters_missing",
    "mill_diameter_required": "mill_diameter_required",
    "source_geometry": "mill_diameter_required",
    "liner_narrower_than_cutter": "liner_narrower_than_cutter",
    "side_unavailable": "side_unavailable",
    "merged_mill_preset_ambiguous": "merged_mill_preset_ambiguous",
}

# Primary layer map excludes sheet_perimeter so shared CUT_PATH geometry stays
# on cut_path unless the entity carries the perimeter path identity.
_OPERATIONS_BY_LAYER = {
    operation.dxf_layer.upper(): operation
    for operation in CNC_OPERATION_TYPES
    if operation.key != SHEET_PERIMETER_OPERATION_KEY
}
_ILLUSTRATIVE = {layer.upper() for layer in ILLUSTRATIVE_DXF_LAYERS}


@dataclass(frozen=True, slots=True)
class CncSourceEntity:
    """One DXF entity already expressed in millimetres, before sheet translation."""

    layer: str
    points: tuple[tuple[float, float], ...]
    closed: bool
    entity_type: str
    role: str
    ring: str = "unknown"
    path_key: str = ""
    piece_instance_id: str = ""
    piece_label: str = ""
    curves: tuple = ()


@dataclass(frozen=True, slots=True)
class CncMotion:
    kind: str
    x_mm: float | None
    y_mm: float | None
    depth_mm: float | None
    i_mm: float | None = None
    j_mm: float | None = None
    clockwise: bool | None = None


class CurveMotionError(ValueError):
    """The geometric primitives do not form the declared CNC path."""


@dataclass(frozen=True, slots=True)
class CncToolpath:
    path_key: str
    operation_key: str
    dxf_layer: str
    piece_instance_id: str
    piece_label: str
    closed: bool
    direction: str
    points: tuple[tuple[float, float], ...]
    start: tuple[float, float] | None
    end: tuple[float, float] | None
    preset_name: str
    preset: dict[str, object] | None
    ready: bool
    issues: tuple[str, ...]
    motions: tuple[CncMotion, ...]
    sequence: int
    issue_details: tuple[dict[str, object], ...] = ()
    curves: tuple[dict, ...] = ()


@dataclass(frozen=True, slots=True)
class CncOperationProgram:
    operation_key: str
    dxf_layer: str
    sequence: int
    toolpaths: tuple[CncToolpath, ...]


@dataclass(frozen=True, slots=True)
class CncBoardProgram:
    sheet_no: int
    ready: bool
    coordinate_space: str
    machine_origin: str
    depth_convention: str
    sheet_width_mm: float | None
    sheet_length_mm: float | None
    cut_path_early: bool
    cut_path_early_confirmed: bool
    issues: tuple[tuple[str, str], ...]
    operations: tuple[CncOperationProgram, ...]
    geometry_ready: bool = False
    machine_ready: bool = False
    nc_export_ready: bool = False


def _finite_point(point: Sequence[float]) -> tuple[float, float] | None:
    if isinstance(point, (str, bytes)) or len(point) < 2:
        return None
    try:
        x = float(point[0])
        y = float(point[1])
    except (TypeError, ValueError):
        return None
    if not math.isfinite(x) or not math.isfinite(y):
        return None
    return (x, y)


def _distance(left: tuple[float, float], right: tuple[float, float]) -> float:
    return math.dist(left, right)


def _endpoint_clusters(
    points: Sequence[tuple[float, float]],
) -> list[int]:
    """Join endpoints that are within the chain tolerance, including bucket edges.

    Rounding each point into its own cell splits a real joint when the two
    ends fall on opposite sides of a 0.05 mm boundary. Neighbor cells are
    compared, and only pairs inside the tolerance become one vertex.
    """

    count = len(points)
    parent = list(range(count))

    def find(index: int) -> int:
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    def union(left: int, right: int) -> None:
        root_left = find(left)
        root_right = find(right)
        if root_left != root_right:
            parent[root_right] = root_left

    cell = CHAIN_TOLERANCE_MM
    buckets: dict[tuple[int, int], list[int]] = {}
    for index, point in enumerate(points):
        key = (math.floor(point[0] / cell), math.floor(point[1] / cell))
        buckets.setdefault(key, []).append(index)
    for index, point in enumerate(points):
        base_x = math.floor(point[0] / cell)
        base_y = math.floor(point[1] / cell)
        for step_x in (-1, 0, 1):
            for step_y in (-1, 0, 1):
                for other in buckets.get((base_x + step_x, base_y + step_y), ()):
                    if other >= index:
                        continue
                    if _distance(point, points[other]) <= CHAIN_TOLERANCE_MM:
                        union(index, other)
    return [find(index) for index in range(count)]


def _same_segment(
    left: tuple[tuple[float, float], tuple[float, float]],
    right: tuple[tuple[float, float], tuple[float, float]],
) -> bool:
    return (
        _distance(left[0], right[0]) <= CHAIN_TOLERANCE_MM
        and _distance(left[1], right[1]) <= CHAIN_TOLERANCE_MM
    ) or (
        _distance(left[0], right[1]) <= CHAIN_TOLERANCE_MM
        and _distance(left[1], right[0]) <= CHAIN_TOLERANCE_MM
    )


def _dedupe_segments(
    segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    unique: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for segment in segments:
        if _distance(segment[0], segment[1]) <= CHAIN_TOLERANCE_MM:
            continue
        if any(_same_segment(segment, existing) for existing in unique):
            continue
        unique.append(segment)
    return unique


def _chain_lines(
    segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
) -> list[tuple[tuple[tuple[float, float], ...], bool]]:
    """Join connected lines. Split at a branch instead of choosing a route."""

    usable = _dedupe_segments(segments)
    if not usable:
        return []
    clusters = _endpoint_clusters([point for segment in usable for point in segment])
    adjacency: dict[int, list[int]] = {}
    ends: list[tuple[int, int]] = []
    for index, _segment in enumerate(usable):
        start_key = clusters[index * 2]
        end_key = clusters[index * 2 + 1]
        ends.append((start_key, end_key))
        adjacency.setdefault(start_key, []).append(index)
        if end_key != start_key:
            adjacency.setdefault(end_key, []).append(index)

    unused = set(range(len(usable)))
    paths: list[tuple[tuple[tuple[float, float], ...], bool]] = []

    def walk(start_edge: int, start_key: int) -> tuple[list[tuple[float, float]], bool]:
        points: list[tuple[float, float]] = []
        edge_index = start_edge
        current = start_key
        origin = start_key
        closed = False
        while edge_index in unused:
            unused.remove(edge_index)
            start, end = usable[edge_index]
            start_node, end_node = ends[edge_index]
            if start_node == current:
                first, second, nxt = start, end, end_node
            else:
                first, second, nxt = end, start, start_node
            if not points:
                points.append(first)
            points.append(second)
            current = nxt
            choices = [item for item in adjacency.get(current, []) if item in unused]
            if not choices:
                closed = origin == current and len(points) >= 4
                break
            if len(choices) > 1 or len(adjacency.get(current, [])) != 2:
                break
            edge_index = choices[0]
        return points, closed

    terminals = [key for key, edges in adjacency.items() if len(edges) != 2]
    terminal_edges: list[tuple[tuple[float, float], int, int]] = []
    for key in terminals:
        for edge_index in adjacency[key]:
            if edge_index not in unused:
                continue
            start, end = usable[edge_index]
            other = end if ends[edge_index][0] == key else start
            terminal_edges.append((other, edge_index, key))
    terminal_edges.sort(key=lambda item: (item[0][0], item[0][1], item[1]))
    for _other, edge_index, key in terminal_edges:
        if edge_index not in unused:
            continue
        points, closed = walk(edge_index, key)
        if len(points) >= 2:
            paths.append((tuple(points), closed))

    while unused:
        edge_index = min(unused)
        points, closed = walk(edge_index, ends[edge_index][0])
        if len(points) >= 2:
            paths.append((tuple(points), closed))
    return paths


def _signed_area(points: Sequence[tuple[float, float]]) -> float:
    area = 0.0
    count = len(points)
    for index, point in enumerate(points):
        nxt = points[(index + 1) % count]
        area += point[0] * nxt[1] - nxt[0] * point[1]
    return area / 2.0


def _rotate_closed(points: list[tuple[float, float]]) -> list[tuple[float, float]]:
    start = min(range(len(points)), key=lambda index: (points[index][0], points[index][1], index))
    return points[start:] + points[:start]


def orient_path(
    points: Sequence[tuple[float, float]],
    *,
    closed: bool,
    ring: str,
) -> tuple[tuple[tuple[float, float], ...], str] | str:
    """Return canonical points and a direction label, or an issue code."""

    cleaned: list[tuple[float, float]] = []
    for point in points:
        finite = _finite_point(point)
        if finite is None:
            return "geometry_invalid"
        if not cleaned or _distance(cleaned[-1], finite) > CHAIN_TOLERANCE_MM:
            cleaned.append(finite)
    if closed and len(cleaned) >= 2 and _distance(cleaned[0], cleaned[-1]) <= CHAIN_TOLERANCE_MM:
        cleaned.pop()
    if closed:
        if len(cleaned) < 3 or abs(_signed_area(cleaned)) <= CHAIN_TOLERANCE_MM:
            return "geometry_invalid"
        if ring not in {"outer", "hole"}:
            return "cut_side_unknown"
        cleaned = _rotate_closed(cleaned)
        positive = _signed_area(cleaned) > 0
        want_positive = ring == "outer"
        if positive != want_positive:
            cleaned = _rotate_closed([cleaned[0], *reversed(cleaned[1:])])
        direction = "ccw" if ring == "outer" else "cw"
        return tuple(cleaned), direction
    if len(cleaned) < 2:
        return "geometry_invalid"
    if (cleaned[-1][0], cleaned[-1][1]) < (cleaned[0][0], cleaned[0][1]):
        cleaned.reverse()
    return tuple(cleaned), "start_to_end"


def _pass_depths(final_depth: float, pass_depth: float | None) -> tuple[float, ...] | str:
    if pass_depth is None:
        return (final_depth,)
    depths: list[float] = []
    depth = 0.0
    while depth + 1e-9 < final_depth:
        depth = min(final_depth, depth + pass_depth)
        depths.append(round(depth, 3))
        if len(depths) > 10000:
            return "geometry_invalid"
    return tuple(depths)


def _arc_motion(segment: Mapping[str, Any], depth: float) -> CncMotion:
    center = segment["center"]
    start = segment["start"]
    end = segment["end"]
    clockwise = not bool(segment.get("ccw", True))
    return CncMotion(
        "arc",
        float(end[0]),
        float(end[1]),
        depth,
        float(center[0]) - float(start[0]),
        float(center[1]) - float(start[1]),
        clockwise,
    )


def reverse_curves(curves: Sequence[Mapping[str, Any]]) -> tuple[dict, ...]:
    return tuple(
        {**segment, "start": segment["end"], "end": segment["start"],
         **({"ccw": not segment.get("ccw", True)} if segment["kind"] in {"arc", "circle"} else {})}
        for segment in reversed(curves)
    )


def _oriented_curves(entity, origin, points, *, closed, direction):
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import map_loops, sample_loop

    primitives = entity.curves
    if not any(segment["kind"] in {"arc", "circle"} for segment in primitives):
        return ()
    curves = tuple(map_loops([{"segments": primitives, "closed": closed}],
                             lambda point: (point[0] - origin[0], point[1] - origin[1]))[0]["segments"])
    if closed:
        walk = sample_loop(curves, closed=True)
        if (_signed_area(walk) > 0) != (direction == "ccw"):
            curves = reverse_curves(curves)
        index = min(range(len(curves)), key=lambda index: math.dist(curves[index]["start"], points[0]))
        return curves[index:] + curves[:index]
    if math.dist(curves[-1]["end"], points[0]) < math.dist(curves[0]["start"], points[0]):
        return reverse_curves(curves)
    return curves


def _motions_from_curves(
    curves: Sequence[Mapping[str, Any]],
    *,
    closed: bool,
    depths: Sequence[float],
) -> tuple[CncMotion, ...]:
    if not curves:
        return ()
    following = list(curves[1:])
    if closed:
        following.append(curves[0])
    if any(math.dist(current["end"], next_["start"]) > 1e-6
           for current, next_ in zip(curves, following)):
        raise CurveMotionError("geometry_invalid")
    if any(segment["kind"] == "circle" for segment in curves) and (len(curves) != 1 or not closed):
        raise CurveMotionError("geometry_invalid")
    motions: list[CncMotion] = []
    start = curves[0]["start"]
    end = curves[0]["start"] if closed else curves[-1]["end"]
    for depth in depths:
        motions.append(CncMotion("travel", float(start[0]), float(start[1]), None))
        motions.append(CncMotion("plunge", float(start[0]), float(start[1]), depth))
        for segment in curves:
            kind = str(segment.get("kind") or "")
            if kind == "line":
                motions.append(CncMotion("cut", float(segment["end"][0]), float(segment["end"][1]), depth))
            elif kind == "arc":
                motions.append(_arc_motion(segment, depth))
            elif kind == "circle":
                center = segment["center"]
                ccw = bool(segment.get("ccw", True))
                first = segment["start"]
                opposite = (2 * center[0] - first[0], 2 * center[1] - first[1])
                motions.append(
                    _arc_motion(
                        {"start": first, "end": opposite, "center": center, "ccw": ccw},
                        depth,
                    )
                )
                motions.append(
                    _arc_motion(
                        {"start": opposite, "end": first, "center": center, "ccw": ccw},
                        depth,
                    )
                )
            else:
                from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import sample_segment

                sampled = sample_segment(segment)
                for point in sampled[1:]:
                    motions.append(CncMotion("cut", float(point[0]), float(point[1]), depth))
        motions.append(CncMotion("retract", float(end[0]), float(end[1]), None))
    return tuple(motions)


def _motions(
    points: Sequence[tuple[float, float]],
    *,
    closed: bool,
    depths: Sequence[float],
) -> tuple[CncMotion, ...]:
    motions: list[CncMotion] = []
    start = points[0]
    end = points[0] if closed else points[-1]
    for depth in depths:
        motions.append(CncMotion("travel", start[0], start[1], None))
        motions.append(CncMotion("plunge", start[0], start[1], depth))
        for point in points[1:]:
            motions.append(CncMotion("cut", point[0], point[1], depth))
        if closed and _distance(points[-1], points[0]) > CHAIN_TOLERANCE_MM:
            motions.append(CncMotion("cut", points[0][0], points[0][1], depth))
        motions.append(CncMotion("retract", end[0], end[1], None))
    return tuple(motions)


def _preset_payload(preset: ToolPresetValues, name: str) -> dict[str, object]:
    return {
        "name": name,
        "preset_name": preset.preset_name,
        "tool_number": preset.tool_number,
        "tool_diameter_mm": preset.tool_diameter_mm,
        "final_depth_mm": preset.final_depth_mm,
        "spindle_speed_rpm": preset.spindle_speed_rpm,
        "feed_rate_mm_min": preset.feed_rate_mm_min,
        "plunge_rate_mm_min": preset.plunge_rate_mm_min,
        "pass_depth_mm": preset.pass_depth_mm,
    }


def _identity(points: Sequence[tuple[float, float]], closed: bool) -> str:
    payload = {
        "closed": closed,
        "points": [[round(point[0], 3), round(point[1], 3)] for point in points],
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:16]


def _closed_rotation(
    points: Sequence[tuple[float, float]],
) -> tuple[tuple[float, float], ...]:
    """Canonical cyclic start without changing travel direction."""

    sequence = tuple(points)
    if not sequence:
        return ()
    minimum = min(sequence)
    candidates = (
        sequence[index:] + sequence[:index]
        for index, point in enumerate(sequence)
        if point == minimum
    )
    return min(candidates)


def directed_path_identity(
    points: Sequence[tuple[float, float]],
    closed: bool,
) -> str:
    """Path identity that ignores only the cyclic start of a closed ring."""

    sequence = tuple(
        (round(float(point[0]), 3), round(float(point[1]), 3))
        for point in points
    )
    if (
        closed
        and len(sequence) > 2
        and math.dist(sequence[0], sequence[-1]) <= CHAIN_TOLERANCE_MM
    ):
        sequence = sequence[:-1]
    if closed:
        sequence = _closed_rotation(sequence)
    return _identity(sequence, closed)


def selectable_vector_id(path_key: str, shape_id: str, *, shared: bool) -> str:
    """Identity of one selectable vector.

    A path key that has a single shape stays unchanged, so older associations
    still resolve. Distinct shapes that share a path key get their own id.
    Depth passes of one shape share it, and reversing the points does not.
    """

    key = str(path_key or "").strip()
    shape = str(shape_id or "").strip()
    if shared and shape:
        return f"{key}#{shape}"
    return key


def stamp_selectable_vector_ids(payload: dict[str, object]) -> dict[str, object]:
    """Publish vector ids from the shapes actually present on the program."""

    shapes_by_key: dict[str, set[str]] = {}
    operations = payload.get("operations") or []
    for operation in operations:
        if not isinstance(operation, dict):
            continue
        for path in operation.get("toolpaths") or []:
            if not isinstance(path, dict):
                continue
            shapes_by_key.setdefault(str(path.get("path_key") or ""), set()).add(
                str(path.get("shape_id") or "")
            )
    for operation in operations:
        if not isinstance(operation, dict):
            continue
        for path in operation.get("toolpaths") or []:
            if not isinstance(path, dict):
                continue
            key = str(path.get("path_key") or "")
            shape = str(path.get("shape_id") or "")
            path["vector_id"] = selectable_vector_id(
                key,
                shape,
                shared=len(shapes_by_key.get(key) or ()) > 1,
            )
    return payload


def direction_invariant_identity(
    points: Sequence[tuple[float, float]],
    closed: bool,
) -> str:
    """Same value for a polyline and its reverse. Depth passes of one shape share it."""

    sequence = tuple(
        (round(float(point[0]), 3), round(float(point[1]), 3))
        for point in points
    )
    if (
        closed
        and len(sequence) > 2
        and math.dist(sequence[0], sequence[-1]) <= CHAIN_TOLERANCE_MM
    ):
        sequence = sequence[:-1]
    if len(sequence) < 2:
        return _identity(sequence, closed)
    if closed:
        forward_points = _closed_rotation(sequence)
        backward_points = _closed_rotation(tuple(reversed(sequence)))
    else:
        forward_points = sequence
        backward_points = tuple(reversed(sequence))
    forward = _identity(forward_points, closed)
    backward = _identity(backward_points, closed)
    return forward if forward <= backward else backward


def _translate(
    points: Sequence[tuple[float, float]],
    origin: tuple[float, float] | None,
) -> list[tuple[float, float]] | None:
    if origin is None:
        return None
    return [(point[0] - origin[0], point[1] - origin[1]) for point in points]


def _layer_operation(layer: str):
    return primary_operation_for_layer(layer) or _OPERATIONS_BY_LAYER.get(
        str(layer or "").strip().upper()
    )


def _entity_operation(entity: CncSourceEntity):
    from almdina_erp.almdina_erp.domain.cnc.perimeter import SHEET_PERIMETER_PATH_KEY

    if str(entity.path_key or "").strip() == SHEET_PERIMETER_PATH_KEY:
        return CNC_OPERATIONS_BY_KEY.get(SHEET_PERIMETER_OPERATION_KEY)
    return _layer_operation(entity.layer)


def _collect_paths(
    entities: Sequence[CncSourceEntity],
    origin: tuple[float, float] | None,
) -> list[dict[str, object]]:
    collected: list[dict[str, object]] = []
    line_groups: dict[tuple[str, str, str, str, str], list[tuple[tuple[float, float], tuple[float, float]]]] = {}
    for entity in entities:
        layer_name = str(entity.layer or "").strip()
        if layer_name.upper() in _ILLUSTRATIVE or _entity_operation(entity) is None:
            continue
        translated = _translate(entity.points, origin)
        if translated is None:
            collected.append({"entity": entity, "issue": "sheet_frame_unknown"})
            continue
        finite = [_finite_point(point) for point in translated]
        if any(point is None for point in finite):
            collected.append({"entity": entity, "issue": "geometry_invalid"})
            continue
        points = [point for point in finite if point is not None]
        entity_type = str(entity.entity_type or "").strip().upper()
        if entity_type == "LINE":
            if len(points) != 2:
                collected.append({"entity": entity, "issue": "geometry_invalid"})
                continue
            key = (
                layer_name.upper(),
                entity.role,
                entity.ring,
                entity.piece_instance_id,
                entity.path_key,
            )
            line_groups.setdefault(key, []).append((points[0], points[1]))
            continue
        collected.append({"entity": entity, "points": tuple(points), "closed": entity.closed})
    for key, segments in line_groups.items():
        layer_name, role, ring, piece_id, path_key = key
        sample = next(entity for entity in entities if entity.layer.upper() == layer_name)
        for points, closed in _chain_lines(segments):
            collected.append(
                {
                    "entity": CncSourceEntity(
                        layer=sample.layer,
                        points=points,
                        closed=closed,
                        entity_type="LINE",
                        role=role,
                        ring="open" if not closed else ring,
                        path_key=path_key,
                        piece_instance_id=piece_id,
                        piece_label=sample.piece_label if piece_id else "",
                    ),
                    "points": points,
                    "closed": closed,
                }
            )
    return collected


def _positive_diameter(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number) or number <= 0:
        return None
    return number


def _source_path_key(
    operation_key: str, points: Sequence[tuple[float, float]], closed: bool
) -> str:
    return f"{operation_key}:center:{_identity(points, closed)}"


def keyed_source_vectors(
    entities: Sequence[CncSourceEntity], operation_key: str
) -> list[CncSourceEntity]:
    """Give sheet-local source geometry the same keys it has in the preview."""

    vectors = []
    for item in _collect_paths(entities, (0.0, 0.0)):
        entity = item["entity"]
        points = item.get("points")
        if not isinstance(entity, CncSourceEntity) or not isinstance(points, tuple):
            continue
        closed = bool(item.get("closed"))
        vectors.append(replace(
            entity,
            points=points,
            closed=closed,
            path_key=entity.path_key or _source_path_key(operation_key, points, closed),
        ))
    return vectors


def approved_operation_diameter(
    operation_key: str,
    approved_diameters: Mapping[str, object] | None,
    approved_kerf_mm: float | None,
) -> float | None:
    """Approved cutter diameter for one operation. Values are diameters, not radii."""

    diameters = approved_diameters if isinstance(approved_diameters, Mapping) else {}
    key = str(operation_key or "")
    if key in {"cut_path", SHEET_PERIMETER_OPERATION_KEY}:
        return _positive_diameter(diameters.get("kerf_mm", approved_kerf_mm))
    if key == "liner":
        return _positive_diameter(diameters.get("liner", diameters.get("liner_tool_diameter_mm")))
    if key == "recessed_handle_cutout":
        return _positive_diameter(
            diameters.get("recessed_handle_cutout", diameters.get("handle_recess_tool_diameter_mm"))
        )
    if key == "back_groove":
        return _positive_diameter(
            diameters.get("back_groove", diameters.get("rear_groove_tool_diameter_mm"))
        )
    return None


def diameter_issue_code(operation_key: str) -> str:
    if str(operation_key or "") in {"cut_path", SHEET_PERIMETER_OPERATION_KEY}:
        return "tool_diameter_kerf_mismatch"
    return "tool_diameter_plan_mismatch"


def build_board_program(
    *,
    sheet_no: int,
    entities: Sequence[CncSourceEntity],
    operation_order: Sequence[str],
    operation_presets: Mapping[str, str],
    path_overrides: Mapping[str, str],
    known_presets: Mapping[str, Mapping[str, object]],
    cut_path_early_confirmed: bool = False,
    units: str = "mm",
    frame_origin_mm: tuple[float, float] | None = (0.0, 0.0),
    sheet_width_mm: float | None = None,
    sheet_length_mm: float | None = None,
    blocked_catalog_paths: Sequence[Mapping[str, str]] = (),
    shared_cut_ambiguous: bool = False,
    approved_kerf_mm: float | None = None,
    approved_diameters: Mapping[str, object] | None = None,
    path_execution_order: Sequence[str] | None = None,
) -> CncBoardProgram:
    """Build one board program. Confirmation never clears a geometric block."""

    order = [str(key) for key in operation_order]
    early = "cut_path" in order and any(
        key in order and order.index(key) > order.index("cut_path")
        for key in ("liner", "recessed_handle_cutout", "back_groove")
    )
    issues: list[tuple[str, str]] = []
    unit_name = str(units or "").strip().lower()
    if unit_name == "unspecified":
        issues.append(("units_unspecified", ""))
        return _empty_program(sheet_no, issues, early, cut_path_early_confirmed, sheet_width_mm, sheet_length_mm)
    if unit_name != "mm":
        issues.append(("units_unknown", ""))
        return _empty_program(sheet_no, issues, early, cut_path_early_confirmed, sheet_width_mm, sheet_length_mm)
    if frame_origin_mm is None:
        issues.append(("sheet_frame_unknown", ""))

    raw_paths = [] if frame_origin_mm is None else _collect_paths(entities, frame_origin_mm)
    selected: list[tuple[dict[str, object], ToolPresetValues | None, str]] = []
    for item in raw_paths:
        entity = item["entity"]
        assert isinstance(entity, CncSourceEntity)
        operation = _entity_operation(entity)
        if operation is None:
            continue
        issue = str(item.get("issue") or "")
        points = item.get("points")
        raw_points = tuple(points) if isinstance(points, tuple) else ()
        closed = bool(item.get("closed"))
        oriented: tuple[tuple[float, float], ...] = ()
        direction = ""
        if not issue:
            mapped = _ROLE_ISSUES.get(entity.role)
            if mapped:
                issue = mapped
            elif entity.role != "tool_center":
                issue = "compensation_unverified"
        if not issue:
            result = orient_path(raw_points, closed=closed, ring=entity.ring if closed else "open")
            if isinstance(result, str):
                issue = result
            else:
                oriented, direction = result
        shown = oriented or raw_points
        path_key = entity.path_key or _source_path_key(operation.key, shown, closed)
        preset_name = str(path_overrides.get(path_key) or operation_presets.get(operation.key) or "").strip()
        preset: ToolPresetValues | None = None
        preset_issue = ""
        if not preset_name:
            preset_issue = "preset_missing"
        else:
            raw = known_presets.get(preset_name)
            if raw is None:
                preset_issue = "preset_not_found"
            else:
                try:
                    preset = normalize_tool_preset(
                        raw,
                        machining_depth_mm=raw.get("machining_depth_mm", raw.get("final_depth_mm")),
                    )
                except ToolPresetError as exc:
                    preset_issue = exc.code
                else:
                    if not preset.enabled:
                        preset_issue = "preset_disabled"
                        preset = None
                    elif preset.final_depth_mm is None:
                        preset_issue = "final_depth_invalid"
                        preset = None
        if not issue:
            issue = preset_issue
        approved_diameter = approved_operation_diameter(
            operation.key,
            approved_diameters,
            approved_kerf_mm,
        )
        diameter_detail: dict[str, object] | None = None
        if (
            not issue
            and preset is not None
            and entity.role == "tool_center"
            and approved_diameter is not None
            and abs(float(preset.tool_diameter_mm) - approved_diameter) > _DIAMETER_TOLERANCE_MM
        ):
            issue = diameter_issue_code(operation.key)
            diameter_detail = {
                "code": issue,
                "path_key": path_key,
                "operation_key": operation.key,
                "approved_diameter_mm": approved_diameter,
                "selected_diameter_mm": float(preset.tool_diameter_mm),
            }
        selected.append(
            (
                {
                    "entity": entity,
                    "operation": operation,
                    "path_key": path_key,
                    "points": shown,
                    "closed": bool(oriented) and closed and not issue,
                    "direction": direction,
                    "issue": issue,
                    "preset_name": preset_name,
                    "issue_details": (diameter_detail,) if diameter_detail else (),
                },
                preset,
                issue,
            )
        )

    usable = [preset for _item, preset, issue in selected if preset is not None and not issue]
    conflict = ""
    try:
        assert_single_tool_for_file(usable)
    except ToolPresetError as exc:
        conflict = exc.code
        issues.append((conflict, ""))

    for catalog in blocked_catalog_paths:
        issues.append((str(catalog.get("code") or "toolpath_missing"), str(catalog.get("path_key") or "")))

    grouped: dict[str, list[CncToolpath]] = {}
    for item, preset, issue in selected:
        entity = item["entity"]
        assert isinstance(entity, CncSourceEntity)
        operation = item["operation"]
        path_issues = [code for code in (issue, conflict) if code]
        if (
            shared_cut_ambiguous
            and operation.key == "cut_path"
            and not str(entity.piece_instance_id or "").strip()
            and "shared_cut_preset_ambiguous" not in path_issues
        ):
            path_issues.append("shared_cut_preset_ambiguous")
            if ("shared_cut_preset_ambiguous", "") not in issues:
                issues.append(("shared_cut_preset_ambiguous", ""))
        for code in path_issues:
            if code in _DIAMETER_ISSUE_CODES:
                pair = (code, str(item["path_key"]))
                if pair not in issues:
                    issues.append(pair)
        ready = not path_issues
        points = item["points"] if isinstance(item["points"], tuple) else ()
        curves = _oriented_curves(entity, frame_origin_mm, points, closed=entity.closed,
                                  direction=str(item["direction"])) if points and frame_origin_mm is not None else ()
        motions: tuple[CncMotion, ...] = ()
        if ready and preset is not None and points:
            depths = _pass_depths(preset.final_depth_mm, preset.pass_depth_mm)
            if isinstance(depths, str):
                path_issues.append(depths)
                ready = False
            else:
                try:
                    motions = (
                        _motions_from_curves(curves, closed=bool(item["closed"]), depths=depths)
                        if curves
                        else _motions(points, closed=bool(item["closed"]), depths=depths)
                    )
                except CurveMotionError:
                    path_issues.append("geometry_invalid")
                    ready = False
        toolpath = CncToolpath(
            path_key=str(item["path_key"]),
            operation_key=operation.key,
            dxf_layer=operation.dxf_layer,
            piece_instance_id=entity.piece_instance_id,
            piece_label=entity.piece_label,
            closed=bool(item["closed"]) if ready else bool(entity.closed),
            direction=str(item["direction"] or ""),
            points=points,
            start=points[0] if points else None,
            end=(points[0] if item["closed"] else points[-1]) if points else None,
            preset_name=str(item["preset_name"]),
            preset=_preset_payload(preset, str(item["preset_name"])) if preset is not None else None,
            ready=ready,
            issues=tuple(path_issues),
            motions=motions,
            sequence=0,
            issue_details=tuple(item["issue_details"]) if isinstance(item.get("issue_details"), tuple) else (),
            curves=curves,
        )
        grouped.setdefault(operation.key, []).append(toolpath)

    for code, path_key in issues:
        if path_key and not any(path.path_key == path_key for paths in grouped.values() for path in paths):
            operation_key = path_key.split(":", 1)[0]
            operation = next((item for item in CNC_OPERATION_TYPES if item.key == operation_key), None)
            if operation is None:
                continue
            grouped.setdefault(operation.key, []).append(
                CncToolpath(
                    path_key=path_key,
                    operation_key=operation.key,
                    dxf_layer=operation.dxf_layer,
                    piece_instance_id="",
                    piece_label="",
                    closed=False,
                    direction="",
                    points=(),
                    start=None,
                    end=None,
                    preset_name="",
                    preset=None,
                    ready=False,
                    issues=(code,),
                    motions=(),
                    sequence=0,
                )
            )

    from almdina_erp.almdina_erp.domain.cnc.perimeter import (
        CUT_PATH_INTERNAL_SEQUENCE_KEY,
        SHEET_PERIMETER_PATH_KEY,
    )

    ordered_path_keys = [str(key) for key in (path_execution_order or ())]
    execution_rank = {key: index for index, key in enumerate(ordered_path_keys)}
    perimeter_rank = execution_rank.get(SHEET_PERIMETER_PATH_KEY)
    internal_rank = execution_rank.get(CUT_PATH_INTERNAL_SEQUENCE_KEY)

    def _path_sort_rank(path: CncToolpath) -> int:
        if perimeter_rank is None and internal_rank is None:
            return execution_rank.get(path.path_key, len(execution_rank))
        if path.path_key == SHEET_PERIMETER_PATH_KEY:
            return perimeter_rank if perimeter_rank is not None else len(execution_rank)
        if path.operation_key == "cut_path":
            # Stable contract: internals share one bucket; only perimeter moves.
            if internal_rank is not None:
                return internal_rank
            return 1 if perimeter_rank == 0 else 0
        return execution_rank.get(path.path_key, len(execution_rank) + 1)

    operations: list[CncOperationProgram] = []
    for key in order:
        paths = grouped.get(key) or []
        paths.sort(
            key=lambda path: (
                _path_sort_rank(path),
                (path.start or (0.0, 0.0))[1],
                (path.start or (0.0, 0.0))[0],
                path.path_key,
            )
        )
        numbered = [
            CncToolpath(
                path_key=path.path_key,
                operation_key=path.operation_key,
                dxf_layer=path.dxf_layer,
                piece_instance_id=path.piece_instance_id,
                piece_label=path.piece_label,
                closed=path.closed,
                direction=path.direction,
                points=path.points,
                start=path.start,
                end=path.end,
                preset_name=path.preset_name,
                preset=path.preset,
                ready=path.ready,
                issues=path.issues,
                motions=path.motions,
                sequence=index,
                issue_details=path.issue_details,
                curves=path.curves,
            )
            for index, path in enumerate(paths, start=1)
        ]
        if not numbered:
            continue
        operations.append(
            CncOperationProgram(
                operation_key=key,
                dxf_layer=numbered[0].dxf_layer,
                sequence=len(operations) + 1,
                toolpaths=tuple(numbered),
            )
        )
    geometry_ready = (
        not issues
        and all(path.ready for operation in operations for path in operation.toolpaths)
        and bool(operations)
    )
    return CncBoardProgram(
        sheet_no=int(sheet_no),
        ready=geometry_ready,
        coordinate_space=COORDINATE_SPACE,
        machine_origin=MACHINE_ORIGIN,
        depth_convention=DEPTH_CONVENTION,
        sheet_width_mm=sheet_width_mm,
        sheet_length_mm=sheet_length_mm,
        cut_path_early=early,
        cut_path_early_confirmed=bool(early and cut_path_early_confirmed),
        issues=tuple(issues),
        operations=tuple(operations),
        geometry_ready=geometry_ready,
        machine_ready=False,
        nc_export_ready=geometry_ready,
    )


def _empty_program(
    sheet_no: int,
    issues: list[tuple[str, str]],
    early: bool,
    confirmed: bool,
    width: float | None,
    length: float | None,
) -> CncBoardProgram:
    return CncBoardProgram(
        sheet_no=int(sheet_no),
        ready=False,
        coordinate_space=COORDINATE_SPACE,
        machine_origin=MACHINE_ORIGIN,
        depth_convention=DEPTH_CONVENTION,
        sheet_width_mm=width,
        sheet_length_mm=length,
        cut_path_early=early,
        cut_path_early_confirmed=bool(early and confirmed),
        issues=tuple(issues),
        operations=(),
        geometry_ready=False,
        machine_ready=False,
        nc_export_ready=False,
    )


def chain_line_paths(
    segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
) -> list[tuple[tuple[tuple[float, float], ...], bool]]:
    """Join connected lines, splitting a branch instead of choosing a route."""

    return _chain_lines(segments)


def program_payload(program: CncBoardProgram) -> dict[str, object]:
    """JSON-ready view. Depth stays a positive millimetre depth, never a Z word."""

    payload = {
        "sheet_no": program.sheet_no,
        "ready": program.ready,
        "geometry_ready": program.geometry_ready,
        "machine_ready": program.machine_ready,
        "nc_export_ready": program.nc_export_ready,
        "coordinate_space": program.coordinate_space,
        "machine_origin": program.machine_origin,
        "depth_convention": program.depth_convention,
        "sheet_width_mm": program.sheet_width_mm,
        "sheet_length_mm": program.sheet_length_mm,
        "cut_path_early": program.cut_path_early,
        "cut_path_early_confirmed": program.cut_path_early_confirmed,
        "issues": [{"code": code, "path_key": path_key} for code, path_key in program.issues],
        "operations": [
            {
                "operation_key": operation.operation_key,
                "dxf_layer": operation.dxf_layer,
                "operational_layer": (
                    "SHEET_PERIMETER"
                    if operation.operation_key == SHEET_PERIMETER_OPERATION_KEY
                    else operation.dxf_layer
                ),
                "sequence": operation.sequence,
                "toolpaths": [
                    {
                        "path_key": path.path_key,
                        "shape_id": direction_invariant_identity(path.points, path.closed),
                        "operation_key": path.operation_key,
                        "dxf_layer": path.dxf_layer,
                        "operational_layer": (
                            "SHEET_PERIMETER"
                            if path.operation_key == SHEET_PERIMETER_OPERATION_KEY
                            else path.dxf_layer
                        ),
                        "piece_instance_id": path.piece_instance_id,
                        "piece_label": path.piece_label,
                        "closed": path.closed,
                        "direction": path.direction,
                        "start": list(path.start) if path.start else None,
                        "end": list(path.end) if path.end else None,
                        "points": [[point[0], point[1]] for point in path.points],
                        "preset_name": path.preset_name,
                        "preset": path.preset,
                        "ready": path.ready,
                        "issues": list(path.issues),
                        "issue_details": [dict(detail) for detail in path.issue_details],
                        "sequence": path.sequence,
                        **({"curves": list(path.curves)} if path.curves else {}),
                        "motions": [
                            {
                                "kind": motion.kind,
                                "x_mm": motion.x_mm,
                                "y_mm": motion.y_mm,
                                "depth_mm": motion.depth_mm,
                                **(
                                    {
                                        "i_mm": motion.i_mm,
                                        "j_mm": motion.j_mm,
                                        "clockwise": motion.clockwise,
                                    }
                                    if motion.kind == "arc"
                                    else {}
                                ),
                            }
                            for motion in path.motions
                        ],
                    }
                    for path in operation.toolpaths
                ],
            }
            for operation in program.operations
        ],
    }
    return stamp_selectable_vector_ids(payload)


def apply_plan_diameter_gate(program: Mapping[str, object]) -> dict[str, object]:
    """Reject a frozen snapshot whose tool diameter no longer matches the plan.

    Points stay as stored. A saved snapshot must not skip the same diameter
    comparison that blocks a new calculation.
    """

    payload = dict(program)
    raw_diameters = payload.get("approved_tool_diameters")
    if not isinstance(raw_diameters, Mapping):
        return payload
    operations = payload.get("operations")
    if not isinstance(operations, list):
        return payload
    board = payload.get("issues")
    issues = list(board) if isinstance(board, list) else []
    for operation in operations:
        if not isinstance(operation, dict):
            continue
        toolpaths = operation.get("toolpaths")
        if not isinstance(toolpaths, list):
            continue
        for path in toolpaths:
            if not isinstance(path, dict) or not path.get("ready"):
                continue
            preset = path.get("preset")
            if not isinstance(preset, Mapping):
                continue
            operation_key = str(path.get("operation_key") or "")
            approved = approved_operation_diameter(
                operation_key,
                raw_diameters,
                _positive_diameter(raw_diameters.get("kerf_mm")),
            )
            selected = _positive_diameter(preset.get("tool_diameter_mm"))
            if approved is None or selected is None:
                continue
            if abs(selected - approved) <= _DIAMETER_TOLERANCE_MM:
                continue
            code = diameter_issue_code(operation_key)
            path_issues = [str(item) for item in path.get("issues") or [] if str(item or "")]
            if code not in path_issues:
                path_issues.append(code)
            detail = {
                "code": code,
                "path_key": str(path.get("path_key") or ""),
                "operation_key": operation_key,
                "approved_diameter_mm": approved,
                "selected_diameter_mm": selected,
            }
            stored = [
                item
                for item in path.get("issue_details") or []
                if isinstance(item, Mapping) and str(item.get("code") or "") != code
            ]
            stored.append(detail)
            path["issues"] = path_issues
            path["issue_details"] = stored
            path["ready"] = False
            path["motions"] = []
            path_key = str(path.get("path_key") or "")
            if not any(
                isinstance(item, Mapping)
                and str(item.get("code") or "") == code
                and str(item.get("path_key") or "") == path_key
                for item in issues
            ):
                issues.append(dict(detail))
    payload["operations"] = operations
    payload["issues"] = issues
    return payload


__all__ = [
    "CHAIN_TOLERANCE_MM",
    "CncBoardProgram",
    "CncMotion",
    "CncOperationProgram",
    "CncSourceEntity",
    "CncToolpath",
    "build_board_program",
    "chain_line_paths",
    "directed_path_identity",
    "direction_invariant_identity",
    "orient_path",
    "apply_plan_diameter_gate",
    "approved_operation_diameter",
    "diameter_issue_code",
    "program_payload",
    "selectable_vector_id",
    "stamp_selectable_vector_ids",
]
