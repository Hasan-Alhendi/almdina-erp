from __future__ import annotations

import math
from dataclasses import dataclass
from collections.abc import Mapping, Sequence

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import (
    EPSILON,
    point_in_polygon,
    point_near_polygon,
    point_to_polygon_distance,
    points_close,
    polygon_segments,
    segment_distance,
    segments_intersect,
)
from almdina_erp.almdina_erp.domain.orders.extra_addons import (
    EXTRA_OVERLAY_LAYER_BY_KIND,
    extra_overlay_layer_for_kind,
)

Point = tuple[float, float]
Polygon = tuple[Point, ...]
Path = tuple[Point, ...]

# Layer-0 visual frames use this only to associate a box with a mark.
# It is not a tool radius, machining allowance, or piece clearance.
# Historical snapshots that were stored before per-layer radii were enforced
# still canonicalize against it when no trusted radius is supplied.
OVERLAY_HOST_MARGIN_MM = 3.0
_CENTERLINE_SAMPLE_FRACTIONS = (0.0, 0.25, 0.5, 0.75, 1.0)


class ExtraOverlayError(ValueError):
    """Raised when an add-on manufacturing overlay violates the DXF contract."""

    def __init__(
        self,
        code: str,
        *,
        layer: str = "",
        host_key: str | int | None = None,
        kind: str = "",
        label: str = "",
        details: Mapping[str, object] | None = None,
    ) -> None:
        super().__init__(code)
        self.code = code
        self.layer = layer
        self.host_key = host_key
        self.kind = kind
        self.label = label
        self.details = {
            key: value
            for key, value in dict(details or {}).items()
            if value is not None
        }


class ExtraOverlayGroupError(ExtraOverlayError):
    """Several independent overlay violations found in one pass."""

    def __init__(self, errors: Sequence[ExtraOverlayError]) -> None:
        first = errors[0]
        super().__init__(
            first.code,
            layer=first.layer,
            host_key=first.host_key,
            kind=first.kind,
            label=first.label,
            details=first.details,
        )
        self.errors = tuple(errors)


@dataclass(frozen=True, slots=True)
class ExtraOverlayCandidate:
    key: int
    kind: str
    layer: str
    path: Path
    closed: bool = False


@dataclass(frozen=True, slots=True)
class ExtraOverlayHost:
    key: str | int
    piece_type: str
    polygon: Polygon
    selected_codes: tuple[str, ...] = ()
    label: str = ""
    width_cm: float | None = None
    length_cm: float | None = None
    source_piece_no: int | None = None
    copy_no: int | None = None


@dataclass(frozen=True, slots=True)
class AssignedExtraOverlay:
    host_key: str | int
    kind: str
    layer: str
    path: Path
    closed: bool = False


def dedupe_overlay_points(
    points: Sequence[Point],
    *,
    tolerance: float,
    closed: bool = False,
) -> tuple[Point, ...]:
    """Drop consecutive duplicates without forcing the mark into a closed ring."""

    clean: list[Point] = []
    for point in points:
        current = (float(point[0]), float(point[1]))
        if not clean or not points_close(clean[-1], current, tolerance):
            clean.append(current)
    if closed and len(clean) > 2 and points_close(clean[0], clean[-1], tolerance):
        clean.pop()
    return tuple(clean)


def overlay_path_segments(path: Sequence[Point], *, closed: bool) -> tuple[tuple[Point, Point], ...]:
    points = tuple(path)
    if len(points) < 2:
        return ()
    segments = list(zip(points, points[1:]))
    if closed and len(points) >= 3:
        segments.append((points[-1], points[0]))
    return tuple(segments)


def overlay_path_contained_in_polygon(
    container: Sequence[Point],
    path: Sequence[Point],
    *,
    tolerance: float = EPSILON,
    closed: bool = False,
    host_margin: float = 0.0,
) -> bool:
    """True when every overlay vertex lies inside the host outline, including a small outside margin."""

    points = tuple(path)
    if len(container) < 3 or len(points) < 2:
        return False
    if not all(
        point_near_polygon(
            point,
            container,
            tolerance=tolerance,
            margin=host_margin,
        )
        for point in points
    ):
        return False
    if not closed:
        return True
    closing = (points[-1], points[0])
    return not _segment_escapes_polygon(
        closing,
        container,
        tolerance=tolerance,
        host_margin=host_margin,
    )


def overlay_path_hits_polygon(
    path: Sequence[Point],
    polygon: Sequence[Point],
    *,
    tolerance: float = EPSILON,
    closed: bool = False,
    host_margin: float = 0.0,
) -> bool:
    """True when the mark touches or crosses the polygon interior or boundary."""

    points = tuple(path)
    if len(polygon) < 3 or len(points) < 2:
        return False
    if any(
        point_near_polygon(
            point,
            polygon,
            tolerance=tolerance,
            margin=host_margin,
        )
        for point in points
    ):
        return True
    poly_segments = polygon_segments(polygon)
    for segment in overlay_path_segments(points, closed=closed):
        for edge in poly_segments:
            if segments_intersect(segment, edge, tolerance):
                return True
    return False


def _segment_escapes_polygon(
    segment: tuple[Point, Point],
    polygon: Sequence[Point],
    *,
    tolerance: float,
    host_margin: float = 0.0,
) -> bool:
    start, end = segment
    midpoint = ((start[0] + end[0]) / 2.0, (start[1] + end[1]) / 2.0)
    return not point_near_polygon(
        midpoint,
        polygon,
        tolerance=tolerance,
        margin=host_margin,
    )


def _centerline_gap(
    path: Sequence[Point],
    polygon: Sequence[Point],
    *,
    tolerance: float,
    closed: bool,
) -> float:
    """Outside clearance from a centerline to a piece. Zero when the centerline meets it."""

    gap = math.inf
    points = tuple(path)
    for point in points:
        if point_in_polygon(point, polygon, tolerance):
            return 0.0
        gap = min(gap, point_to_polygon_distance(point, polygon))
    for segment in overlay_path_segments(points, closed=closed):
        midpoint = (
            (segment[0][0] + segment[1][0]) / 2.0,
            (segment[0][1] + segment[1][1]) / 2.0,
        )
        if point_in_polygon(midpoint, polygon, tolerance):
            return 0.0
        for edge in polygon_segments(polygon):
            if segments_intersect(segment, edge, tolerance):
                return 0.0
            gap = min(gap, segment_distance(segment, edge, tolerance))
    return gap


def maximum_centerline_extension_mm(
    path: Sequence[Point],
    polygon: Sequence[Point],
    *,
    closed: bool,
    tolerance: float,
) -> float:
    """Largest distance by which a tool centerline leaves a piece outline.

    The stored mark is the cutter center, not the cutter body. Distance is the
    nearest-point distance to the outline, including samples along each
    straight segment, so a slanted or concave edge is not judged by its box.
    A center that stays inside the outline measures zero.
    """

    points = tuple(path)
    if len(polygon) < 3 or len(points) < 2:
        return math.inf
    worst = 0.0
    for start, end in overlay_path_segments(points, closed=closed):
        for fraction in _CENTERLINE_SAMPLE_FRACTIONS:
            point = (
                start[0] + (end[0] - start[0]) * fraction,
                start[1] + (end[1] - start[1]) * fraction,
            )
            if point_in_polygon(point, polygon, tolerance):
                continue
            worst = max(worst, point_to_polygon_distance(point, polygon))
    return worst


def _positive_radius(value: object) -> tuple[str, float | None]:
    """Classify a trusted tool radius. Missing and invalid stay distinct."""

    if value is None or value == "":
        return "missing", None
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return "invalid", None
    if not math.isfinite(number):
        return "invalid", None
    if number <= 0:
        return "invalid", None
    return "ok", number


def _host_details(host: ExtraOverlayHost, **measures: object) -> dict[str, object]:
    details: dict[str, object] = {
        "piece_type": host.piece_type or None,
        "piece_label": host.label or None,
        "piece_width_cm": host.width_cm,
        "piece_length_cm": host.length_cm,
        "source_piece_no": host.source_piece_no,
        "copy_no": host.copy_no,
    }
    details.update(measures)
    return {key: value for key, value in details.items() if value is not None}


def centerline_boundary_errors(
    path: Sequence[Point],
    host: ExtraOverlayHost,
    others: Sequence[ExtraOverlayHost],
    *,
    radius_mm: float,
    tolerance: float,
    closed: bool,
    kind: str,
    layer: str,
) -> tuple[ExtraOverlayError, ...]:
    """Apply one centerline rule: the cutter body, not a second offset.

    A center may leave its door by one tool radius. That is the machining
    lead-out. The numeric tolerance only absorbs calculation error. The same
    radius is the cutter disk used against neighboring doors. It is not added
    again, and it is not a fixed margin.
    """

    extension = maximum_centerline_extension_mm(
        path,
        host.polygon,
        closed=closed,
        tolerance=tolerance,
    )
    errors: list[ExtraOverlayError] = []
    allowed = radius_mm + tolerance
    gap_to_host = _centerline_gap(
        path,
        host.polygon,
        tolerance=tolerance,
        closed=closed,
    )
    common = _host_details(
        host,
        tool_radius_mm=radius_mm,
        tool_diameter_mm=radius_mm * 2.0,
        overlay_kind=kind,
    )
    if gap_to_host > tolerance:
        # A legal lead-out still meets its door. A centerline that never touches
        # the claimed outline is not that door's machining path.
        nearer = [
            item
            for item in others
            if _centerline_gap(path, item.polygon, tolerance=tolerance, closed=closed) <= tolerance
        ]
        neighbor = nearer[0] if nearer else None
        errors.append(
            ExtraOverlayError(
                "extra_overlay_host_not_found",
                layer=layer,
                host_key=host.key,
                kind=kind,
                label=host.label,
                details=_host_details(
                    host,
                    tool_radius_mm=radius_mm,
                    tool_diameter_mm=radius_mm * 2.0,
                    neighbor_label=(neighbor.label or str(neighbor.key)) if neighbor else None,
                    neighbor_piece_type=neighbor.piece_type if neighbor else None,
                    neighbor_source_piece_no=neighbor.source_piece_no if neighbor else None,
                ),
            )
        )
    elif extension > allowed:
        excess = extension - radius_mm
        errors.append(
            ExtraOverlayError(
                "extra_overlay_outside_boundary",
                layer=layer,
                host_key=host.key,
                kind=kind,
                label=host.label,
                details={
                    **common,
                    "actual_extension_mm": extension,
                    "allowed_extension_mm": radius_mm,
                    "numeric_tolerance_mm": tolerance,
                    "excess_mm": excess,
                },
            )
        )
    intrusion_limit = radius_mm - tolerance
    for neighbor in others:
        if neighbor.key == host.key:
            continue
        gap = _centerline_gap(
            path,
            neighbor.polygon,
            tolerance=tolerance,
            closed=closed,
        )
        if gap < intrusion_limit:
            overlap = radius_mm - gap
            errors.append(
                ExtraOverlayError(
                    "extra_overlay_collides",
                    layer=layer,
                    host_key=host.key,
                    kind=kind,
                    label=host.label,
                    details={
                        **common,
                        "neighbor_label": neighbor.label or str(neighbor.key),
                        "neighbor_piece_type": neighbor.piece_type or None,
                        "neighbor_source_piece_no": neighbor.source_piece_no,
                        "neighbor_width_cm": neighbor.width_cm,
                        "neighbor_length_cm": neighbor.length_cm,
                        "overlap_mm": overlap if math.isfinite(overlap) else None,
                        "neighbor_gap_mm": gap if math.isfinite(gap) else None,
                    },
                )
            )
    return tuple(errors)


def _special_hosts(hosts: Sequence[ExtraOverlayHost]) -> tuple[ExtraOverlayHost, ...]:
    return tuple(host for host in hosts if str(host.piece_type or "") == "Special")


def _reject_unbound_overlay(
    overlay: ExtraOverlayCandidate,
    contained: Sequence[ExtraOverlayHost],
    involved: Sequence[ExtraOverlayHost],
) -> None:
    """Fail closed when a mark is not tied to exactly one door."""

    specials = _special_hosts((*contained, *involved))
    if len(contained) != 1 and specials:
        raise ExtraOverlayError(
            "extra_overlay_special_ambiguous",
            layer=overlay.layer,
            kind=overlay.kind,
        )
    if len(contained) > 1 or len(involved) > 1:
        raise ExtraOverlayError("extra_overlay_spans_hosts", layer=overlay.layer)
    raise ExtraOverlayError("extra_overlay_floating", layer=overlay.layer)


def _assign_liner_by_cutter_footprint(
    overlay: ExtraOverlayCandidate,
    hosts: Sequence[ExtraOverlayHost],
    *,
    tolerance: float,
    cutter_radius_mm: float,
    enforce_selection: bool,
) -> AssignedExtraOverlay:
    """Bind one liner path without treating a kerf-zone center as a second door.

    The cutting gap between doors is the cutter kerf, not an extra safety margin.
    A full-edge liner may place its center one cutter radius past the door outline,
    so that center can sit in the kerf. That is not a collision. A collision is the
    cutter disk entering the neighboring door's own area.
    """

    path = overlay.path
    owners: list[ExtraOverlayHost] = []
    intruded: list[ExtraOverlayHost] = []
    intrusion_limit = cutter_radius_mm - tolerance
    for host in hosts:
        gap = _centerline_gap(
            path,
            host.polygon,
            tolerance=tolerance,
            closed=overlay.closed,
        )
        if gap <= tolerance:
            owners.append(host)
        if gap < intrusion_limit:
            intruded.append(host)
    if len(owners) != 1:
        _reject_unbound_overlay(overlay, owners, intruded)
    host = owners[0]
    # Ownership only proves the centerline meets one door. The cutter disk and
    # the allowed lead-out are the same radius, measured once.
    boundary_errors = centerline_boundary_errors(
        path,
        host,
        hosts,
        radius_mm=cutter_radius_mm,
        tolerance=tolerance,
        closed=overlay.closed,
        kind=overlay.kind,
        layer=overlay.layer,
    )
    if boundary_errors:
        if len(boundary_errors) == 1:
            raise boundary_errors[0]
        raise ExtraOverlayGroupError(boundary_errors)
    if enforce_selection and overlay.kind not in host.selected_codes:
        raise ExtraOverlayError(
            "extra_overlay_addon_not_selected",
            layer=overlay.layer,
            host_key=host.key,
            kind=overlay.kind,
            label=host.label,
        )
    return AssignedExtraOverlay(
        host_key=host.key,
        kind=overlay.kind,
        layer=overlay.layer,
        path=path,
        closed=overlay.closed,
    )


def tool_radius_for_kind(kind: str, radii: Mapping[str, object]) -> float:
    """Return one trusted radius or raise a specific diameter error.

    A missing kind is not replaced with another tool or with a fixed margin.
    """

    status, radius = _positive_radius(radii.get(kind))
    layer = ""
    if kind in EXTRA_OVERLAY_LAYER_BY_KIND:
        layer = extra_overlay_layer_for_kind(kind)
    if status == "missing":
        raise ExtraOverlayError(
            "extra_overlay_tool_diameter_missing",
            layer=layer,
            kind=kind,
        )
    if status != "ok" or radius is None:
        raise ExtraOverlayError(
            "extra_overlay_tool_diameter_invalid",
            layer=layer,
            kind=kind,
        )
    return radius


def _radius_for_overlay(
    overlay: ExtraOverlayCandidate,
    *,
    cutter_radii_mm: Mapping[str, object] | None,
    cutter_radius_mm: float,
    tolerance: float,
) -> float | None:
    """Trusted radius for one centerline kind.

    ``None`` means this call still uses the historical host margin. A supplied
    radius map never falls back to that margin or to another kind's tool.
    """

    if cutter_radii_mm is not None:
        if overlay.kind not in EXTRA_OVERLAY_LAYER_BY_KIND:
            return None
        status, radius = _positive_radius(cutter_radii_mm.get(overlay.kind))
        if status == "missing":
            raise ExtraOverlayError(
                "extra_overlay_tool_diameter_missing",
                layer=overlay.layer,
                kind=overlay.kind,
            )
        if status == "invalid" or radius is None:
            raise ExtraOverlayError(
                "extra_overlay_tool_diameter_invalid",
                layer=overlay.layer,
                kind=overlay.kind,
            )
        return radius
    if overlay.kind == "liner" and cutter_radius_mm > tolerance:
        return cutter_radius_mm
    return None


def assign_extra_overlays(
    overlays: Sequence[ExtraOverlayCandidate],
    hosts: Sequence[ExtraOverlayHost],
    *,
    tolerance: float = EPSILON,
    host_margin: float = 0.0,
    cutter_radius_mm: float = 0.0,
    cutter_radii_mm: Mapping[str, object] | None = None,
    enforce_selection: bool = True,
) -> tuple[AssignedExtraOverlay, ...]:
    """Bind add-on overlay marks to their selected host without making cut pieces."""

    assigned: list[AssignedExtraOverlay] = []
    failures: list[ExtraOverlayError] = []
    for overlay in overlays:
        path = overlay.path
        try:
            if len(path) < 2:
                raise ExtraOverlayError(
                    "extra_overlay_invalid_path",
                    layer=overlay.layer,
                    kind=overlay.kind,
                )
            radius = _radius_for_overlay(
                overlay,
                cutter_radii_mm=cutter_radii_mm,
                cutter_radius_mm=float(cutter_radius_mm or 0.0),
                tolerance=tolerance,
            )
            if radius is not None:
                assigned.append(
                    _assign_liner_by_cutter_footprint(
                        overlay,
                        hosts,
                        tolerance=tolerance,
                        cutter_radius_mm=radius,
                        enforce_selection=enforce_selection,
                    )
                )
                continue
        except ExtraOverlayGroupError as exc:
            failures.extend(exc.errors)
            continue
        except ExtraOverlayError as exc:
            failures.append(exc)
            continue
        try:
            contained = tuple(
                host
                for host in hosts
                if overlay_path_contained_in_polygon(
                    host.polygon,
                    path,
                    tolerance=tolerance,
                    closed=overlay.closed,
                    host_margin=host_margin,
                )
            )
            intersecting = tuple(
                host
                for host in hosts
                if overlay_path_hits_polygon(
                    path,
                    host.polygon,
                    tolerance=tolerance,
                    closed=overlay.closed,
                    host_margin=host_margin,
                )
            )
            if len(contained) != 1:
                _reject_unbound_overlay(overlay, contained, intersecting)
            host = contained[0]
            if enforce_selection and overlay.kind not in host.selected_codes:
                raise ExtraOverlayError(
                    "extra_overlay_addon_not_selected",
                    layer=overlay.layer,
                    host_key=host.key,
                    kind=overlay.kind,
                    label=host.label,
                )
            assigned.append(
                AssignedExtraOverlay(
                    host_key=host.key,
                    kind=overlay.kind,
                    layer=overlay.layer,
                    path=path,
                    closed=overlay.closed,
                )
            )
        except ExtraOverlayError as exc:
            failures.append(exc)

    if failures:
        if len(failures) == 1:
            raise failures[0]
        raise ExtraOverlayGroupError(failures)
    if enforce_selection:
        mismatches = extra_overlay_selection_mismatches(hosts, assigned)
        if mismatches:
            raise mismatches[0]
    return tuple(assigned)


def extra_overlay_selection_mismatches(
    hosts: Sequence[ExtraOverlayHost],
    assigned: Sequence[AssignedExtraOverlay],
) -> tuple[ExtraOverlayError, ...]:
    """Return add-on overlay kinds that do not match the order checkboxes.

    Each host must have at least one Liner mark when liner is selected, and
    exactly one mark for back groove and recessed handle. Unselected overlay
    kinds must have none. Intersecting liners may legally produce one or many
    Liner entities. Double / full-door-double are commercial addons, not DXF
    overlay layers.
    """

    found_by_host: dict[str | int, list[str]] = {}
    for item in assigned:
        found_by_host.setdefault(item.host_key, []).append(item.kind)

    errors: list[ExtraOverlayError] = []
    for host in hosts:
        found = found_by_host.get(host.key, [])
        selected = {
            code for code in host.selected_codes if code in EXTRA_OVERLAY_LAYER_BY_KIND
        }
        for kind in EXTRA_OVERLAY_LAYER_BY_KIND:
            count = found.count(kind)
            selected_kind = kind in selected
            if selected_kind and count == 0:
                errors.append(
                    ExtraOverlayError(
                        "extra_overlay_addon_missing",
                        layer=extra_overlay_layer_for_kind(kind),
                        host_key=host.key,
                        kind=kind,
                        label=host.label,
                    )
                )
            elif selected_kind and count > 1 and kind != "liner":
                errors.append(
                    ExtraOverlayError(
                        "extra_overlay_addon_duplicate",
                        layer=extra_overlay_layer_for_kind(kind),
                        host_key=host.key,
                        kind=kind,
                        label=host.label,
                    )
                )
            elif not selected_kind and count:
                errors.append(
                    ExtraOverlayError(
                        "extra_overlay_addon_not_selected",
                        layer=extra_overlay_layer_for_kind(kind),
                        host_key=host.key,
                        kind=kind,
                        label=host.label,
                    )
                )
    return tuple(errors)


__all__ = [
    "AssignedExtraOverlay",
    "ExtraOverlayCandidate",
    "ExtraOverlayError",
    "ExtraOverlayGroupError",
    "ExtraOverlayHost",
    "assign_extra_overlays",
    "centerline_boundary_errors",
    "dedupe_overlay_points",
    "extra_overlay_selection_mismatches",
    "maximum_centerline_extension_mm",
    "overlay_path_contained_in_polygon",
    "overlay_path_hits_polygon",
    "overlay_path_segments",
    "tool_radius_for_kind",
    "OVERLAY_HOST_MARGIN_MM",
]
