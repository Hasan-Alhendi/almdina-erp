"""Rejoin geometrically connected cutter-center fragments.

Shared-cut merging collapses overlapping centers and can explode independent
rings into separate primitives. This module reconnects fragments that share a
true topological endpoint, including lines, arcs, and mixed polylines. It does
not invent travel, join across a gap, choose a route through a branch, or
rewrite an already closed path.
"""

from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    CURVE_CHORD_TOLERANCE_MM,
    arc_segment,
    line_segment,
    sample_loop,
)

Point = tuple[float, float]
REJOIN_TOLERANCE_MM = 0.05


@dataclass(slots=True)
class _Primitive:
    kind: str
    start: Point
    end: Point
    payload: dict[str, Any]
    group: str = ""


def rejoin_cutter_paths(
    paths: Sequence[Any],
    *,
    tolerance: float = REJOIN_TOLERANCE_MM,
    groups: Sequence[str] | None = None,
) -> list[Any]:
    """Reconnect open fragments that meet at unique endpoints.

    Closed paths stay independent. Open paths may reverse so a shared endpoint
    continues the walk. A vertex whose degree is not two is a branch and stops
    the chain. Coverage of the input primitives is preserved.
    """

    if not paths:
        return []
    labels = list(groups) if groups is not None else [""] * len(paths)
    if len(labels) != len(paths):
        raise ValueError("Each cutter path needs one rejoin group.")

    closed: list[tuple[int, Any]] = []
    open_by_group: dict[str, list[_Primitive]] = {}
    for index, path in enumerate(paths):
        group = str(labels[index] or "")
        if path.closed:
            closed.append((index, path))
            continue
        open_by_group.setdefault(group, []).extend(_primitives_from_path(path, group))

    rejoined: list[Any] = []
    for group in dict.fromkeys(labels):
        primitives = open_by_group.get(group) or []
        if primitives:
            rejoined.extend(_rejoin_primitives(primitives, tolerance))

    ordered_closed = [path for _index, path in closed]
    return _order_paths([*ordered_closed, *rejoined])


def flatten_cutter_paths(paths: Sequence[Any]) -> list[tuple[Point, Point]]:
    """Return the line/chord segments covered by ``paths``."""

    segments: list[tuple[Point, Point]] = []
    for path in paths:
        if path.curves:
            points = sample_loop(path.curves, closed=path.closed)
        else:
            points = list(path.points)
        if path.closed and len(points) >= 3 and math.dist(points[0], points[-1]) > 1e-9:
            sequence = [*points, points[0]]
        else:
            sequence = points
        segments.extend(zip(sequence, sequence[1:]))
    return segments


def _primitives_from_path(path: Any, group: str) -> list[_Primitive]:
    curves = tuple(path.curves or ())
    if curves:
        primitives = []
        for segment in curves:
            primitive = _primitive_from_curve(segment, group)
            if primitive is not None:
                primitives.append(primitive)
        return primitives
    points = [(float(point[0]), float(point[1])) for point in path.points]
    primitives = []
    for start, end in zip(points, points[1:]):
        if math.dist(start, end) <= 1e-9:
            continue
        primitives.append(_Primitive("line", start, end, line_segment(start, end), group))
    return primitives


def _primitive_from_curve(segment: Mapping[str, Any], group: str) -> _Primitive | None:
    kind = str(segment.get("kind") or "")
    start = (float(segment["start"][0]), float(segment["start"][1]))
    end = (float(segment["end"][0]), float(segment["end"][1]))
    if kind == "circle":
        return None
    if kind == "arc":
        payload = arc_segment(
            start,
            end,
            segment["center"],
            float(segment["radius"]),
            ccw=bool(segment.get("ccw", True)),
        )
        return _Primitive("arc", start, end, payload, group)
    if math.dist(start, end) <= 1e-9:
        return None
    return _Primitive("line", start, end, line_segment(start, end), group)


def _rejoin_primitives(primitives: Sequence[_Primitive], tolerance: float) -> list[Any]:
    unique = _dedupe(primitives, tolerance)
    split = _split_at_contacts(unique, tolerance)
    if not split:
        return []
    clusters = _endpoint_clusters([point for item in split for point in (item.start, item.end)], tolerance)
    adjacency: dict[int, list[int]] = {}
    ends: list[tuple[int, int]] = []
    for index, _item in enumerate(split):
        start_key = clusters[index * 2]
        end_key = clusters[index * 2 + 1]
        ends.append((start_key, end_key))
        adjacency.setdefault(start_key, []).append(index)
        if end_key != start_key:
            adjacency.setdefault(end_key, []).append(index)

    unused = set(range(len(split)))
    paths: list[Any] = []

    def walk(start_edge: int, start_key: int) -> list[_Primitive]:
        chain: list[_Primitive] = []
        edge_index = start_edge
        current = start_key
        origin = start_key
        while edge_index in unused:
            unused.remove(edge_index)
            item = split[edge_index]
            start_node, end_node = ends[edge_index]
            oriented = item if start_node == current else _reverse_primitive(item)
            chain.append(oriented)
            current = end_node if start_node == current else start_node
            choices = [candidate for candidate in adjacency.get(current, []) if candidate in unused]
            if not choices:
                break
            if len(choices) > 1 or len(adjacency.get(current, [])) != 2:
                break
            if current == origin:
                break
            edge_index = choices[0]
        return chain

    terminals = [key for key, edges in adjacency.items() if len(edges) != 2]
    terminal_edges: list[tuple[Point, int, int]] = []
    for key in terminals:
        for edge_index in adjacency[key]:
            item = split[edge_index]
            other = item.end if ends[edge_index][0] == key else item.start
            terminal_edges.append((other, edge_index, key))
    terminal_edges.sort(key=lambda item: (item[0][0], item[0][1], item[1]))
    for _other, edge_index, key in terminal_edges:
        if edge_index not in unused:
            continue
        chain = walk(edge_index, key)
        path = _path_from_chain(chain, closed=False, tolerance=tolerance)
        if path is not None:
            paths.append(path)

    while unused:
        edge_index = min(unused, key=lambda index: (split[index].start, split[index].end, index))
        start_key = ends[edge_index][0]
        chain = walk(edge_index, start_key)
        closed = bool(chain) and _points_close(chain[0].start, chain[-1].end, tolerance) and len(chain) >= 2
        path = _path_from_chain(chain, closed=closed, tolerance=tolerance)
        if path is not None:
            paths.append(path)
    return paths


def _path_from_chain(
    chain: Sequence[_Primitive],
    *,
    closed: bool,
    tolerance: float,
) -> Any:
    from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import CutterCenterPath

    if not chain:
        return None
    curves = tuple(item.payload for item in chain)
    has_arc = any(item.kind == "arc" for item in chain)
    if has_arc:
        points = sample_loop(curves, closed=closed, tolerance=CURVE_CHORD_TOLERANCE_MM)
    else:
        points = [chain[0].start, *[item.end for item in chain]]
        if closed and points and _points_close(points[0], points[-1], tolerance):
            points = points[:-1]
    if len(points) < 2:
        return None
    if closed and len(points) >= 3 and _signed_area(points) < 0:
        reversed_chain = [_reverse_primitive(item) for item in reversed(chain)]
        return _path_from_chain(reversed_chain, closed=True, tolerance=tolerance)
    stored_curves = curves if has_arc else ()
    return CutterCenterPath(tuple((float(x), float(y)) for x, y in points), closed, stored_curves)


def _order_paths(paths: Sequence[Any]) -> list[Any]:
    closed = [path for path in paths if path.closed]
    opened = [path for path in paths if not path.closed]
    holes: list[Any] = []
    outers: list[Any] = []
    for path in closed:
        if _is_hole_loop(path, closed):
            holes.append(path)
        else:
            outers.append(path)
    holes.sort(key=_path_sort_key)
    outers.sort(key=_path_sort_key)
    opened.sort(key=_path_sort_key)
    return [*holes, *outers, *opened]


def _is_hole_loop(path: Any, closed: Sequence[Any]) -> bool:
    probe = _interior_probe(path)
    if probe is None:
        return False
    for other in closed:
        if other is path or len(other.points) < 3:
            continue
        if _point_in_ring(probe, other.points):
            return True
    return False


def _interior_probe(path: Any) -> Point | None:
    points = list(path.points)
    if len(points) < 3:
        return None
    return (
        sum(point[0] for point in points) / len(points),
        sum(point[1] for point in points) / len(points),
    )


def _path_sort_key(path: Any) -> tuple:
    points = path.points or ((0.0, 0.0),)
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return (min(xs), min(ys), max(xs), max(ys), len(points), path.closed)


def _dedupe(primitives: Sequence[_Primitive], tolerance: float) -> list[_Primitive]:
    unique: list[_Primitive] = []
    for item in primitives:
        if item.kind == "line" and math.dist(item.start, item.end) <= tolerance:
            continue
        if any(_same_primitive(item, existing, tolerance) for existing in unique):
            continue
        unique.append(item)
    return unique


def _same_primitive(left: _Primitive, right: _Primitive, tolerance: float) -> bool:
    if left.kind != right.kind:
        return False
    same_dir = _points_close(left.start, right.start, tolerance) and _points_close(left.end, right.end, tolerance)
    flipped = _points_close(left.start, right.end, tolerance) and _points_close(left.end, right.start, tolerance)
    if not (same_dir or flipped):
        return False
    if left.kind != "arc":
        return True
    return (
        _points_close(tuple(left.payload["center"]), tuple(right.payload["center"]), tolerance)
        and abs(float(left.payload["radius"]) - float(right.payload["radius"])) <= tolerance
    )


def _split_at_contacts(primitives: Sequence[_Primitive], tolerance: float) -> list[_Primitive]:
    vertices = [point for item in primitives for point in (item.start, item.end)]
    split: list[_Primitive] = []
    for item in primitives:
        cuts = _contact_points(item, vertices, tolerance)
        split.extend(_split_primitive(item, cuts, tolerance))
    return split


def _contact_points(item: _Primitive, vertices: Sequence[Point], tolerance: float) -> list[Point]:
    found: list[Point] = []
    for point in vertices:
        if _points_close(point, item.start, tolerance) or _points_close(point, item.end, tolerance):
            continue
        contact = _point_on_primitive(point, item, tolerance)
        if contact is None:
            continue
        if any(_points_close(contact, existing, tolerance) for existing in found):
            continue
        found.append(contact)
    return found


def _point_on_primitive(point: Point, item: _Primitive, tolerance: float) -> Point | None:
    if item.kind == "line":
        projected = _project_on_segment(point, item.start, item.end)
        if projected is None:
            return None
        if math.dist(point, projected) > tolerance:
            return None
        if math.dist(projected, item.start) <= tolerance or math.dist(projected, item.end) <= tolerance:
            return None
        return projected
    center = (float(item.payload["center"][0]), float(item.payload["center"][1]))
    radius = float(item.payload["radius"])
    if radius <= tolerance:
        return None
    distance = math.dist(point, center)
    if abs(distance - radius) > tolerance:
        return None
    if distance <= 1e-12:
        return None
    scale = radius / distance
    projected = (center[0] + (point[0] - center[0]) * scale, center[1] + (point[1] - center[1]) * scale)
    if not _angle_on_arc(projected, item, tolerance):
        return None
    if math.dist(projected, item.start) <= tolerance or math.dist(projected, item.end) <= tolerance:
        return None
    return projected


def _split_primitive(item: _Primitive, cuts: Sequence[Point], tolerance: float) -> list[_Primitive]:
    if not cuts:
        return [item]
    ordered = sorted(cuts, key=lambda point: _primitive_parameter(item, point))
    points = [item.start, *ordered, item.end]
    pieces: list[_Primitive] = []
    for start, end in zip(points, points[1:]):
        if math.dist(start, end) <= tolerance and item.kind == "line":
            continue
        if item.kind == "arc":
            payload = arc_segment(
                start,
                end,
                item.payload["center"],
                float(item.payload["radius"]),
                ccw=bool(item.payload.get("ccw", True)),
            )
            pieces.append(_Primitive("arc", start, end, payload, item.group))
        else:
            pieces.append(_Primitive("line", start, end, line_segment(start, end), item.group))
    return pieces or [item]


def _primitive_parameter(item: _Primitive, point: Point) -> float:
    if item.kind == "line":
        dx = item.end[0] - item.start[0]
        dy = item.end[1] - item.start[1]
        length_sq = dx * dx + dy * dy or 1.0
        return ((point[0] - item.start[0]) * dx + (point[1] - item.start[1]) * dy) / length_sq
    return _arc_parameter(item, point)


def _arc_parameter(item: _Primitive, point: Point) -> float:
    center = (float(item.payload["center"][0]), float(item.payload["center"][1]))
    start_angle = math.atan2(item.start[1] - center[1], item.start[0] - center[0])
    angle = math.atan2(point[1] - center[1], point[0] - center[0])
    sweep = _arc_sweep(item)
    delta = angle - start_angle
    if item.payload.get("ccw", True):
        while delta < 0:
            delta += math.tau
        while delta > math.tau:
            delta -= math.tau
    else:
        while delta > 0:
            delta -= math.tau
        while delta < -math.tau:
            delta += math.tau
        delta = abs(delta)
    return delta / max(abs(sweep), 1e-12)


def _arc_sweep(item: _Primitive) -> float:
    center = (float(item.payload["center"][0]), float(item.payload["center"][1]))
    start_angle = math.atan2(item.start[1] - center[1], item.start[0] - center[0])
    end_angle = math.atan2(item.end[1] - center[1], item.end[0] - center[0])
    sweep = end_angle - start_angle
    if item.payload.get("ccw", True) and sweep <= 1e-12:
        sweep += math.tau
    if not item.payload.get("ccw", True) and sweep >= -1e-12:
        sweep -= math.tau
    return sweep


def _angle_on_arc(point: Point, item: _Primitive, tolerance: float) -> bool:
    parameter = _arc_parameter(item, point)
    radius = max(float(item.payload["radius"]), tolerance)
    slack = tolerance / radius
    return -slack <= parameter <= 1.0 + slack


def _project_on_segment(point: Point, start: Point, end: Point) -> Point | None:
    dx = end[0] - start[0]
    dy = end[1] - start[1]
    length_sq = dx * dx + dy * dy
    if length_sq <= 1e-18:
        return None
    ratio = ((point[0] - start[0]) * dx + (point[1] - start[1]) * dy) / length_sq
    if ratio <= 0.0 or ratio >= 1.0:
        return None
    return (start[0] + ratio * dx, start[1] + ratio * dy)


def _reverse_primitive(item: _Primitive) -> _Primitive:
    if item.kind == "arc":
        payload = arc_segment(
            item.end,
            item.start,
            item.payload["center"],
            float(item.payload["radius"]),
            ccw=not bool(item.payload.get("ccw", True)),
        )
        return _Primitive("arc", item.end, item.start, payload, item.group)
    return _Primitive("line", item.end, item.start, line_segment(item.end, item.start), item.group)


def _endpoint_clusters(points: Sequence[Point], tolerance: float) -> list[int]:
    parent = list(range(len(points)))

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

    cell = max(tolerance, 1e-9)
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
                    if math.dist(point, points[other]) <= tolerance:
                        union(index, other)
    return [find(index) for index in range(len(points))]


def _points_close(left: Point, right: Point, tolerance: float) -> bool:
    return math.dist(left, right) <= tolerance


def _signed_area(points: Sequence[Point]) -> float:
    area = 0.0
    count = len(points)
    for index, point in enumerate(points):
        nxt = points[(index + 1) % count]
        area += point[0] * nxt[1] - nxt[0] * point[1]
    return area / 2.0


def _point_in_ring(point: Point, ring: Sequence[Point]) -> bool:
    inside = False
    count = len(ring)
    for index, start in enumerate(ring):
        end = ring[(index + 1) % count]
        if (start[1] > point[1]) != (end[1] > point[1]):
            at_x = (end[0] - start[0]) * (point[1] - start[1]) / ((end[1] - start[1]) or 1e-18) + start[0]
            if point[0] < at_x:
                inside = not inside
    return inside


__all__ = [
    "REJOIN_TOLERANCE_MM",
    "flatten_cutter_paths",
    "rejoin_cutter_paths",
]
