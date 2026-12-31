"""Deterministic ownership for uploaded CNC milling vectors.

Operational vectors are polylines, not filled regions.  Ownership therefore
uses the exact length of the vector covered by each finished piece material.
This works for open cutter centres and closed outline-style vectors without
depending on one sampled point or a polygon centroid.
"""

from __future__ import annotations

import math
from collections.abc import Sequence
from dataclasses import dataclass

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import (
    EPSILON,
    Point,
    point_in_polygon,
    points_close,
    polygon_segments,
)


@dataclass(frozen=True, slots=True)
class OverlayHost:
    piece_instance_id: str
    outer: tuple[Point, ...]
    holes: tuple[tuple[Point, ...], ...] = ()


@dataclass(frozen=True, slots=True)
class OverlayBinding:
    status: str
    piece_instance_id: str = ""
    covered_length_mm: float = 0.0
    total_length_mm: float = 0.0
    candidate_piece_ids: tuple[str, ...] = ()


def _cross(first: Point, second: Point) -> float:
    return first[0] * second[1] - first[1] * second[0]


def _subtract(first: Point, second: Point) -> Point:
    return (first[0] - second[0], first[1] - second[1])


def _segment_parameter(point: Point, start: Point, delta: Point) -> float:
    denominator = delta[0] * delta[0] + delta[1] * delta[1]
    if denominator <= EPSILON:
        return 0.0
    return (
        (point[0] - start[0]) * delta[0]
        + (point[1] - start[1]) * delta[1]
    ) / denominator


def _intersection_parameters(
    start: Point,
    end: Point,
    edge_start: Point,
    edge_end: Point,
) -> list[float]:
    """Return path parameters where one segment meets a polygon edge."""

    path_delta = _subtract(end, start)
    edge_delta = _subtract(edge_end, edge_start)
    denominator = _cross(path_delta, edge_delta)
    offset = _subtract(edge_start, start)
    if abs(denominator) > EPSILON:
        path_parameter = _cross(offset, edge_delta) / denominator
        edge_parameter = _cross(offset, path_delta) / denominator
        if (
            -EPSILON <= path_parameter <= 1.0 + EPSILON
            and -EPSILON <= edge_parameter <= 1.0 + EPSILON
        ):
            return [min(1.0, max(0.0, path_parameter))]
        return []
    if abs(_cross(offset, path_delta)) > EPSILON:
        return []
    return [
        min(1.0, max(0.0, parameter))
        for parameter in (
            _segment_parameter(edge_start, start, path_delta),
            _segment_parameter(edge_end, start, path_delta),
        )
        if -EPSILON <= parameter <= 1.0 + EPSILON
    ]


def _point_segment_distance(point: Point, start: Point, end: Point) -> float:
    delta = _subtract(end, start)
    parameter = min(1.0, max(0.0, _segment_parameter(point, start, delta)))
    projection = (start[0] + parameter * delta[0], start[1] + parameter * delta[1])
    return math.dist(point, projection)


def _strictly_inside_hole(point: Point, hole: Sequence[Point], tolerance_mm: float) -> bool:
    if not point_in_polygon(point, hole, tolerance=tolerance_mm):
        return False
    return all(
        _point_segment_distance(point, start, end) > tolerance_mm
        for start, end in polygon_segments(hole)
    )


def _inside_material(point: Point, host: OverlayHost, tolerance_mm: float) -> bool:
    return point_in_polygon(point, host.outer, tolerance=tolerance_mm) and not any(
        _strictly_inside_hole(point, hole, tolerance_mm)
        for hole in host.holes
    )


def _path_segments(
    points: Sequence[Point],
    *,
    closed: bool,
    tolerance_mm: float,
) -> list[tuple[Point, Point]]:
    segments = list(zip(points, points[1:]))
    if closed and len(points) > 2 and not points_close(points[0], points[-1], tolerance_mm):
        segments.append((points[-1], points[0]))
    return [segment for segment in segments if math.dist(*segment) > EPSILON]


def _covered_length(
    segments: Sequence[tuple[Point, Point]],
    host: OverlayHost,
    tolerance_mm: float,
) -> float:
    boundaries = list(polygon_segments(host.outer))
    for hole in host.holes:
        boundaries.extend(polygon_segments(hole))
    covered = 0.0
    for start, end in segments:
        length = math.dist(start, end)
        parameters = [0.0, 1.0]
        for edge_start, edge_end in boundaries:
            parameters.extend(_intersection_parameters(start, end, edge_start, edge_end))
        ordered: list[float] = []
        for parameter in sorted(parameters):
            if not ordered or abs(parameter - ordered[-1]) > EPSILON:
                ordered.append(parameter)
        for lower, upper in zip(ordered, ordered[1:]):
            if upper - lower <= EPSILON:
                continue
            middle = (lower + upper) / 2.0
            sample = (
                start[0] + (end[0] - start[0]) * middle,
                start[1] + (end[1] - start[1]) * middle,
            )
            if _inside_material(sample, host, tolerance_mm):
                covered += length * (upper - lower)
    return covered


def bind_overlay_host(
    points: Sequence[Point],
    *,
    closed: bool,
    hosts: Sequence[OverlayHost],
    tolerance_mm: float,
) -> OverlayBinding:
    """Bind a vector to its unique best-covered finished piece, or fail closed."""

    tolerance = max(0.0, float(tolerance_mm))
    normalized = tuple((float(point[0]), float(point[1])) for point in points)
    if len(normalized) < 2 or any(
        not math.isfinite(value)
        for point in normalized
        for value in point
    ):
        return OverlayBinding(status="unresolved")
    segments = _path_segments(normalized, closed=closed, tolerance_mm=tolerance)
    total = sum(math.dist(start, end) for start, end in segments)
    if total <= EPSILON:
        return OverlayBinding(status="unresolved", total_length_mm=total)
    scores = [
        (_covered_length(segments, host, tolerance), host.piece_instance_id)
        for host in hosts
        if host.piece_instance_id and len(host.outer) >= 3
    ]
    scores = [item for item in scores if item[0] > EPSILON]
    if not scores:
        return OverlayBinding(status="unresolved", total_length_mm=total)
    scores.sort(key=lambda item: (-item[0], item[1]))
    best_length = scores[0][0]
    tied = tuple(
        sorted(
            piece_id
            for length, piece_id in scores
            if best_length - length <= tolerance
        )
    )
    if len(tied) != 1:
        return OverlayBinding(
            status="ambiguous",
            covered_length_mm=best_length,
            total_length_mm=total,
            candidate_piece_ids=tied,
        )
    return OverlayBinding(
        status="bound",
        piece_instance_id=tied[0],
        covered_length_mm=best_length,
        total_length_mm=total,
        candidate_piece_ids=tied,
    )


__all__ = ["OverlayBinding", "OverlayHost", "bind_overlay_host"]
