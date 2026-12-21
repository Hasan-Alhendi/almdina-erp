from __future__ import annotations

from dataclasses import dataclass
from math import hypot
from typing import Any, Sequence

from .dxf_geometry import (
    EPSILON,
    bbox,
    is_axis_aligned_rectangle,
    point_in_polygon,
    polygon_distance,
    polygons_overlap,
    validate_polygon,
)
from .piece_cut_dimensions import dimensions_match_exact

Point = tuple[float, float]
Polygon = tuple[Point, ...]


@dataclass(frozen=True, slots=True)
class ForbiddenRotationEvidence:
    """A minimum, globally feasible set of confirmed forbidden rotations."""

    rotation_count: int
    source_piece_nos: tuple[int, ...]
    measurements_mm: tuple[tuple[float, float, float, float], ...]
    expected_piece_index: int | None = None


class DxfTopologyError(ValueError):
    """Deterministic, framework-free DXF topology failure."""

    def __init__(
        self,
        code: str,
        *,
        first_key: str | int | None = None,
        second_key: str | int | None = None,
        expected_piece_index: int | None = None,
        expected_width: float | None = None,
        expected_height: float | None = None,
        actual_width: float | None = None,
        actual_height: float | None = None,
        actual_clearance: float | None = None,
        required_clearance: float | None = None,
        sheet_no: int | None = None,
        rotation_evidence: Sequence[ForbiddenRotationEvidence] = (),
    ) -> None:
        self.code = code
        self.first_key = first_key
        self.second_key = second_key
        self.expected_piece_index = expected_piece_index
        self.expected_width = expected_width
        self.expected_height = expected_height
        self.actual_width = actual_width
        self.actual_height = actual_height
        # Evidence in the caller's geometry units; never used to decide validity.
        self.actual_clearance = actual_clearance
        self.required_clearance = required_clearance
        self.sheet_no = sheet_no
        self.rotation_evidence = tuple(rotation_evidence)
        super().__init__(code)


@dataclass(frozen=True, slots=True)
class ContourCandidate:
    key: int
    polygon: Polygon


@dataclass(frozen=True, slots=True)
class ExpectedPieceEvidence:
    width: float
    height: float
    allow_rotation: bool
    # Shape freedom is distinct from manufacturing-envelope freedom. A Special
    # bbox must still match the persisted cut dimensions below.
    arbitrary_outline: bool = False
    # Empty leaves the historical dimension-only match. Regular requires an
    # axis-aligned rectangle and no through-cut opening. Special accepts a
    # non-rectangle with or without openings, and a rectangle only after it
    # owns at least one opening. Glass and corner types keep their own checks.
    piece_type: str = ""
    source_piece_no: int | None = None
    copy_no: int | None = None
    # Optional Glass evidence used only to demote a uniquely proven opening
    # contour that otherwise matches another piece size (fail-closed otherwise).
    is_glass: bool = False
    glass_margin_mm: float | None = None
    long_left_mm: float = 0.0
    long_right_mm: float = 0.0
    width_bottom_mm: float = 0.0
    width_top_mm: float = 0.0
    clipped_cut_width_mm: float = 0.0
    clipped_cut_length_mm: float = 0.0
    clipped_corner_position: str = ""
    # Missing historical evidence keeps the current deduction. Explicit False
    # measures the opening from the finished edge of an undeducted blank.
    deduct_edge_thickness: bool = True
    glass_margin_mode: str = ""
    glass_margin_top_mm: float | None = None
    glass_margin_bottom_mm: float | None = None
    glass_margin_right_mm: float | None = None
    glass_margin_left_mm: float | None = None
    # Add-on paths already bound to the order row. Used only to separate
    # geometrically identical Glass and Special candidates. Empty means the
    # row has no liner, rear groove, or handle-recess evidence.
    addon_signature: frozenset[str] = frozenset()


@dataclass(frozen=True, slots=True)
class PartGeometry:
    outer: Polygon
    holes: tuple[Polygon, ...] = ()


@dataclass(frozen=True, slots=True)
class PlacedPartGeometry:
    key: str | int
    geometry: PartGeometry


@dataclass(frozen=True, slots=True)
class ResolvedPartGeometry:
    contour_key: int
    geometry: PartGeometry
    hole_contour_keys: tuple[int, ...] = ()
    expected_piece_index: int | None = None


@dataclass(frozen=True, slots=True)
class ResolvedTopology:
    parts: tuple[ResolvedPartGeometry, ...]

    @property
    def actual_contour_keys(self) -> tuple[int, ...]:
        return tuple(part.contour_key for part in self.parts)

    @property
    def hole_contour_keys(self) -> tuple[int, ...]:
        return tuple(
            hole_key
            for part in self.parts
            for hole_key in part.hole_contour_keys
        )


def _open_ring(points: Sequence[Point]) -> Polygon:
    polygon = tuple((float(x), float(y)) for x, y in points)
    if len(polygon) > 1 and polygon[0] == polygon[-1]:
        polygon = polygon[:-1]
    return polygon


def _canonical_ring(points: Sequence[Point]) -> Polygon:
    polygon = _open_ring(points)
    if not polygon:
        return ()
    forward = [polygon[index:] + polygon[:index] for index in range(len(polygon))]
    reversed_polygon = tuple(reversed(polygon))
    backward = [
        reversed_polygon[index:] + reversed_polygon[:index]
        for index in range(len(reversed_polygon))
    ]
    return min((*forward, *backward))


def _contour_sort_key(contour: ContourCandidate) -> tuple[object, ...]:
    min_x, min_y, max_x, max_y = bbox(contour.polygon)
    return (min_x, min_y, max_x, max_y, _canonical_ring(contour.polygon))


def polygon_contains_polygon(
    container: Sequence[Point],
    nested: Sequence[Point],
    *,
    tolerance: float = EPSILON,
) -> bool:
    """Return True when the nested polygon lies wholly inside, including boundary contact."""
    outer = _open_ring(container)
    inner = _open_ring(nested)
    if len(outer) < 3 or len(inner) < 3:
        return False
    return all(point_in_polygon(point, outer, tolerance) for point in inner)


def polygon_strictly_contains_polygon(
    container: Sequence[Point],
    nested: Sequence[Point],
    *,
    tolerance: float = EPSILON,
) -> bool:
    """Return True only when the nested polygon is wholly inside with no boundary touch."""
    outer = _open_ring(container)
    inner = _open_ring(nested)
    if len(outer) < 3 or len(inner) < 3:
        return False
    if not polygon_contains_polygon(outer, inner, tolerance=tolerance):
        return False
    return polygon_distance(outer, inner, tolerance) > tolerance


def containing_hole(
    owner: PartGeometry,
    nested_outer: Sequence[Point],
    *,
    tolerance: float = EPSILON,
) -> Polygon | None:
    matches = tuple(
        hole
        for hole in owner.holes
        if polygon_strictly_contains_polygon(hole, nested_outer, tolerance=tolerance)
    )
    if len(matches) == 1:
        return matches[0]
    return None


def material_footprints_overlap(
    first: PartGeometry,
    second: PartGeometry,
    *,
    tolerance: float = EPSILON,
) -> bool:
    """Return whether the two MDF material footprints overlap.

    A part nested wholly inside exactly one owned hole does not collide with the
    hole owner because the owner's material is ``outer - holes``. Ordinary solid
    containment remains an overlap.
    """
    if not polygons_overlap(first.outer, second.outer, tolerance=tolerance):
        return False
    if containing_hole(first, second.outer, tolerance=tolerance) is not None:
        return False
    if containing_hole(second, first.outer, tolerance=tolerance) is not None:
        return False
    return True


def _outer_bounds(polygon: Sequence[Point]) -> tuple[float, float, float, float]:
    xs = [float(point[0]) for point in polygon]
    ys = [float(point[1]) for point in polygon]
    return min(xs), min(ys), max(xs), max(ys)


def _bounds_clear(first: tuple[float, float, float, float], second: tuple[float, float, float, float], clearance: float) -> bool:
    """True when axis-aligned bounds cannot violate overlap or clearance."""

    return (
        first[2] + clearance <= second[0]
        or second[2] + clearance <= first[0]
        or first[3] + clearance <= second[1]
        or second[3] + clearance <= first[1]
    )


def material_layout_issues(
    parts: Sequence[PlacedPartGeometry],
    *,
    required_clearance: float,
    geometry_tolerance: float = EPSILON,
    numeric_tolerance: float = 0.0,
) -> list[dict[str, Any]]:
    """Pair faults from the same material rule as ``validate_material_layout``.

    Axis-aligned bounds only skip pairs that are already far enough apart.
    Overlap and kerf still use the outline minus its holes.
    """

    clearance = max(0.0, float(required_clearance))
    ordered = tuple(sorted(parts, key=lambda part: str(part.key)))
    issues: list[dict[str, Any]] = []
    for index, first in enumerate(ordered):
        first_bounds = _outer_bounds(first.geometry.outer)
        for second in ordered[index + 1 :]:
            if _bounds_clear(first_bounds, _outer_bounds(second.geometry.outer), clearance):
                continue
            if material_footprints_overlap(
                first.geometry,
                second.geometry,
                tolerance=geometry_tolerance,
            ):
                issues.append(
                    {
                        "code": "MATERIAL_FOOTPRINT_OVERLAP",
                        "first_key": first.key,
                        "second_key": second.key,
                    }
                )
                continue
            first_hole = containing_hole(
                first.geometry,
                second.geometry.outer,
                tolerance=geometry_tolerance,
            )
            second_hole = containing_hole(
                second.geometry,
                first.geometry.outer,
                tolerance=geometry_tolerance,
            )
            if first_hole is not None:
                distance = polygon_distance(first_hole, second.geometry.outer, geometry_tolerance)
                violation_code = "HOLE_CLEARANCE_VIOLATION"
            elif second_hole is not None:
                distance = polygon_distance(second_hole, first.geometry.outer, geometry_tolerance)
                violation_code = "HOLE_CLEARANCE_VIOLATION"
            else:
                distance = polygon_distance(
                    first.geometry.outer,
                    second.geometry.outer,
                    geometry_tolerance,
                )
                violation_code = "PART_CLEARANCE_VIOLATION"
            if distance + numeric_tolerance < clearance:
                issues.append(
                    {
                        "code": violation_code,
                        "first_key": first.key,
                        "second_key": second.key,
                        "actual_clearance": distance,
                        "required_clearance": clearance,
                    }
                )
    return issues


def validate_material_layout(
    parts: Sequence[PlacedPartGeometry],
    *,
    required_clearance: float,
    geometry_tolerance: float = EPSILON,
    numeric_tolerance: float = 0.0,
) -> None:
    """Validate MDF collision and canonical pairwise/hole-boundary clearance."""

    issues = material_layout_issues(
        parts,
        required_clearance=required_clearance,
        geometry_tolerance=geometry_tolerance,
        numeric_tolerance=numeric_tolerance,
    )
    if not issues:
        return
    first = issues[0]
    raise DxfTopologyError(
        str(first["code"]),
        first_key=first.get("first_key"),
        second_key=first.get("second_key"),
        actual_clearance=first.get("actual_clearance"),
        required_clearance=first.get("required_clearance"),
    )


def outline_compatible_with_piece_type(
    polygon: Sequence[Point],
    piece_type: str,
    *,
    tolerance: float,
    holes: Sequence[Sequence[Point]] = (),
    require_special_openings: bool = False,
) -> bool:
    """Match an outer contour to Regular or Special once openings are known.

    Regular is an axis-aligned rectangle with no through-cut opening. Special
    is any other valid outer contour, and a rectangle only when it owns at
    least one opening. Callers that have not established hole ownership yet
    pass ``require_special_openings=False`` so a rectangular Special candidate
    is not rejected early. Glass and corner pieces are not reclassified here.
    """

    kind = str(piece_type or "")
    if kind not in {"Regular", "Special"}:
        return True
    rectangular = is_axis_aligned_rectangle(polygon, tolerance)
    if kind == "Regular":
        return rectangular and not holes
    if not rectangular:
        return True
    if not require_special_openings:
        return True
    return bool(holes)


def _corner_outline_type(
    polygon: Sequence[Point], *, tolerance: float,
) -> str | None:
    """Use proven concavity to distinguish equal-bbox corner types.

    Neither contour order nor a DXF TEXT label proves which door was cut.
    Degenerate and sub-tolerance contours remain unclassified.
    """
    ring = tuple(polygon)
    if len(ring) > 1 and hypot(
        ring[0][0] - ring[-1][0], ring[0][1] - ring[-1][1],
    ) <= tolerance:
        ring = ring[:-1]
    if len(ring) < 5:
        return None
    signs: set[int] = set()
    for index, point in enumerate(ring):
        previous, following = ring[index - 1], ring[(index + 1) % len(ring)]
        before = (point[0] - previous[0], point[1] - previous[1])
        after = (following[0] - point[0], following[1] - point[1])
        cross = before[0] * after[1] - before[1] * after[0]
        threshold = tolerance * (hypot(*before) + hypot(*after))
        if abs(cross) > threshold:
            signs.add(1 if cross > 0 else -1)
    if len(signs) == 2 and len(ring) >= 6:
        return "L-Shaped Corner"
    if len(signs) == 1:
        return "Clipped Corner"
    return None


def _size_match(
    contour: ContourCandidate,
    expected: ExpectedPieceEvidence,
    *,
    dimension_tolerance: float,
) -> bool:
    min_x, min_y, max_x, max_y = bbox(contour.polygon)
    width = max_x - min_x
    height = max_y - min_y
    direct = (
        abs(width - expected.width) <= dimension_tolerance
        and abs(height - expected.height) <= dimension_tolerance
    )
    if direct:
        return True
    return bool(
        expected.allow_rotation
        and abs(width - expected.height) <= dimension_tolerance
        and abs(height - expected.width) <= dimension_tolerance
    )


def _dimensions_match(
    contour: ContourCandidate,
    expected: ExpectedPieceEvidence,
    *,
    dimension_tolerance: float,
    geometry_tolerance: float = EPSILON,
) -> bool:
    if not _size_match(
        contour,
        expected,
        dimension_tolerance=dimension_tolerance,
    ):
        return False
    return outline_compatible_with_piece_type(
        contour.polygon,
        expected.piece_type,
        tolerance=geometry_tolerance,
        require_special_openings=False,
    )


def _matches_any_expected(
    contour: ContourCandidate,
    expected: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float = EPSILON,
) -> bool:
    return any(
        _dimensions_match(
            contour,
            expected_piece,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
        for expected_piece in expected
    )


def _owned_hole_map(
    selected: Sequence[ContourCandidate],
    holes: Sequence[ContourCandidate],
    *,
    geometry_tolerance: float,
) -> dict[int, tuple[ContourCandidate, ...]]:
    """Attach leftovers that sit strictly inside exactly one selected outer."""

    owned: dict[int, list[ContourCandidate]] = {contour.key: [] for contour in selected}
    for hole in holes:
        containers = [
            owner
            for owner in selected
            if owner.key != hole.key
            and polygon_strictly_contains_polygon(
                owner.polygon,
                hole.polygon,
                tolerance=geometry_tolerance,
            )
        ]
        tight = _innermost_owners(containers, geometry_tolerance=geometry_tolerance)
        if len(tight) == 1:
            owned[tight[0].key].append(hole)
    return {
        key: tuple(sorted(value, key=_contour_sort_key))
        for key, value in owned.items()
    }


def _competes_as_non_glass(
    contour: ContourCandidate,
    piece: ExpectedPieceEvidence,
    holes: Sequence[ContourCandidate],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float,
) -> bool:
    if piece.is_glass or str(piece.piece_type or "") == "Glass":
        return False
    if not _size_match(contour, piece, dimension_tolerance=dimension_tolerance):
        return False
    return outline_compatible_with_piece_type(
        contour.polygon,
        piece.piece_type,
        tolerance=geometry_tolerance,
        holes=tuple(hole.polygon for hole in holes),
        require_special_openings=True,
    )


def _assignment_compatible(
    contour: ContourCandidate,
    piece: ExpectedPieceEvidence,
    holes: Sequence[ContourCandidate],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float,
) -> bool:
    """Compatibility of one complete contour, including the openings it owns."""

    if not _size_match(contour, piece, dimension_tolerance=dimension_tolerance):
        return False
    kind = str(piece.piece_type or "")
    if kind in {"L-Shaped Corner", "Clipped Corner"}:
        return _corner_outline_type(contour.polygon, tolerance=geometry_tolerance) == kind
    if kind == "Glass" or piece.is_glass:
        competitors = [
            other
            for other in expected
            if other is not piece
            and _competes_as_non_glass(
                contour,
                other,
                holes,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            )
        ]
        if not competitors:
            return True
        if len(holes) != 1:
            return False
        return _proven_glass_opening_pair(
            contour,
            holes[0],
            piece,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
    return outline_compatible_with_piece_type(
        contour.polygon,
        piece.piece_type,
        tolerance=geometry_tolerance,
        holes=tuple(hole.polygon for hole in holes),
        require_special_openings=True,
    )


def _identity_rows(
    selected: Sequence[ContourCandidate],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    holes_by_key: dict[int, tuple[ContourCandidate, ...]] | None,
    dimension_tolerance: float,
    geometry_tolerance: float,
    excluded_edge: tuple[int, int] | None = None,
) -> list[list[int]] | None:
    rows: list[list[int]] = []
    owned = holes_by_key or {}
    for contour_index, contour in enumerate(selected):
        holes = owned.get(contour.key, ())
        matches = [
            index
            for index, expected_piece in enumerate(expected)
            if (contour_index, index) != excluded_edge
            and _assignment_compatible(
                contour,
                expected_piece,
                holes,
                expected,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            )
        ]
        if not matches:
            return None
        rows.append(matches)
    return rows


def _assign_identity_rows(rows: Sequence[Sequence[int]]) -> tuple[int, ...] | None:
    """Injective assignment. Free expected rows are tried before occupied ones."""

    if any(not options for options in rows):
        return None
    expected_owner: dict[int, int] = {}

    def assign(contour_index: int, visited: set[int]) -> bool:
        options = rows[contour_index]
        for expected_index in sorted(options, key=lambda index: index in expected_owner):
            if expected_index in visited:
                continue
            visited.add(expected_index)
            previous_contour = expected_owner.get(expected_index)
            if previous_contour is None or assign(previous_contour, visited):
                expected_owner[expected_index] = contour_index
                return True
        return False

    order = sorted(range(len(rows)), key=lambda index: (len(rows[index]), index))
    if not all(assign(contour_index, set()) for contour_index in order):
        return None
    contour_to_expected = {
        contour_index: expected_index
        for expected_index, contour_index in expected_owner.items()
    }
    return tuple(contour_to_expected[index] for index in range(len(rows)))


def _piece_type_assignment_ambiguous(
    rows: Sequence[Sequence[int]],
    expected: Sequence[ExpectedPieceEvidence],
) -> bool:
    """True when another perfect matching would change a contour's piece type.

    Interchangeable copies of one piece type are not ambiguous. Entity order
    is not used to pick between Glass and Special.
    """

    assignment = _assign_identity_rows(rows)
    if assignment is None:
        return False
    for contour_index, expected_index in enumerate(assignment):
        assigned_type = str(expected[expected_index].piece_type or "")
        if expected[expected_index].is_glass:
            assigned_type = "Glass"
        alternatives = []
        for index in rows[contour_index]:
            other_type = "Glass" if expected[index].is_glass else str(expected[index].piece_type or "")
            if other_type != assigned_type:
                alternatives.append(index)
        if not alternatives:
            continue
        reduced = [list(row) for row in rows]
        reduced[contour_index] = alternatives
        if _assign_identity_rows(reduced) is not None:
            return True
    return False


def _narrow_identity_rows(
    selected: Sequence[ContourCandidate],
    rows: Sequence[Sequence[int]],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    contour_signatures: dict[int, frozenset[str]] | None,
    identity_locks: dict[int, int] | None,
) -> list[list[int]]:
    """Apply trusted locks and add-on signatures without inventing a priority."""

    narrowed: list[list[int]] = [list(row) for row in rows]
    signatures = contour_signatures or {}
    if signatures:
        for contour_index, contour in enumerate(selected):
            signature = signatures.get(contour.key, frozenset())
            filtered = [
                index
                for index in narrowed[contour_index]
                if frozenset(expected[index].addon_signature) == signature
            ]
            if filtered:
                narrowed[contour_index] = filtered
    locks = identity_locks or {}
    for contour_index, contour in enumerate(selected):
        lock = locks.get(contour.key)
        if lock in narrowed[contour_index]:
            narrowed[contour_index] = [int(lock)]
    return narrowed


def _inventory_assignment(
    selected: Sequence[ContourCandidate],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float = EPSILON,
    excluded_edge: tuple[int, int] | None = None,
    holes_by_key: dict[int, tuple[ContourCandidate, ...]] | None = None,
    contour_signatures: dict[int, frozenset[str]] | None = None,
    identity_locks: dict[int, int] | None = None,
    reject_type_ambiguity: bool = False,
) -> tuple[int, ...] | None:
    """Return one expected-piece index per selected contour, if injective.

    Every piece is bound to its persisted manufacturing envelope. Regular also
    requires a rectangle without openings. Special requires a non-rectangle, or
    a rectangle that already owns at least one opening. Glass competes with
    those candidates only when its configured opening is proven. A Glass/Special
    assignment that can still be swapped is rejected instead of picking a winner.
    """
    if len(selected) > len(expected):
        return None

    candidate_indexes = _identity_rows(
        selected,
        expected,
        holes_by_key=holes_by_key,
        dimension_tolerance=dimension_tolerance,
        geometry_tolerance=geometry_tolerance,
        excluded_edge=excluded_edge,
    )
    if candidate_indexes is None:
        return None
    if identity_locks:
        candidate_indexes = _narrow_identity_rows(
            selected,
            candidate_indexes,
            expected,
            contour_signatures=None,
            identity_locks=identity_locks,
        )
        if any(not row for row in candidate_indexes):
            return None
    if reject_type_ambiguity and _piece_type_assignment_ambiguous(candidate_indexes, expected):
        candidate_indexes = _narrow_identity_rows(
            selected,
            candidate_indexes,
            expected,
            contour_signatures=contour_signatures,
            identity_locks=None,
        )
        if any(not row for row in candidate_indexes) or _piece_type_assignment_ambiguous(
            candidate_indexes,
            expected,
        ):
            raise DxfTopologyError("PIECE_IDENTITY_AMBIGUOUS")
    if any(not row for row in candidate_indexes):
        return None

    expected_owner: dict[int, int] = {}

    def assign(contour_index: int, visited: set[int]) -> bool:
        for expected_index in candidate_indexes[contour_index]:
            if expected_index in visited:
                continue
            visited.add(expected_index)
            previous_contour = expected_owner.get(expected_index)
            if previous_contour is None or assign(previous_contour, visited):
                expected_owner[expected_index] = contour_index
                return True
        return False

    order = sorted(
        range(len(selected)),
        key=lambda index: (len(candidate_indexes[index]), index),
    )
    if not all(assign(contour_index, set()) for contour_index in order):
        return None

    contour_to_expected = {
        contour_index: expected_index
        for expected_index, contour_index in expected_owner.items()
    }
    return tuple(contour_to_expected[index] for index in range(len(selected)))


def _minimum_cost_assignment(
    costs: Sequence[Sequence[int | None]],
) -> tuple[int, tuple[int, ...], tuple[int, ...], tuple[int, ...]] | None:
    """Find a deterministic minimum-cost perfect matching in O(n^3)."""
    size = len(costs)
    if any(len(row) != size for row in costs):
        return None
    if size == 0:
        return 0, (), (), ()

    infinity = 10**12
    row_potential = [0] * (size + 1)
    column_potential = [0] * (size + 1)
    column_owner = [0] * (size + 1)
    previous_column = [0] * (size + 1)

    for row_number in range(1, size + 1):
        column_owner[0] = row_number
        current_column = 0
        best_slack = [infinity] * (size + 1)
        visited_columns = [False] * (size + 1)
        while True:
            visited_columns[current_column] = True
            current_row = column_owner[current_column]
            delta = infinity
            next_column = 0
            for column_number in range(1, size + 1):
                if visited_columns[column_number]:
                    continue
                cost = costs[current_row - 1][column_number - 1]
                if cost is not None:
                    reduced_cost = (
                        cost
                        - row_potential[current_row]
                        - column_potential[column_number]
                    )
                    if reduced_cost < best_slack[column_number]:
                        best_slack[column_number] = reduced_cost
                        previous_column[column_number] = current_column
                # Equal slack permits the same optimal cost. Prefer a free
                # column instead of walking already matched duplicate copies.
                if best_slack[column_number] < delta or (
                    best_slack[column_number] == delta
                    and column_owner[next_column] != 0
                    and column_owner[column_number] == 0
                ):
                    delta = best_slack[column_number]
                    next_column = column_number
            if delta == infinity:
                return None
            for column_number in range(size + 1):
                if visited_columns[column_number]:
                    row_potential[column_owner[column_number]] += delta
                    column_potential[column_number] -= delta
                else:
                    best_slack[column_number] -= delta
            current_column = next_column
            if column_owner[current_column] == 0:
                break

        while True:
            prior_column = previous_column[current_column]
            column_owner[current_column] = column_owner[prior_column]
            current_column = prior_column
            if current_column == 0:
                break

    assignment = [-1] * size
    for column_number in range(1, size + 1):
        assignment[column_owner[column_number] - 1] = column_number - 1
    if any(column < 0 for column in assignment):
        return None
    if any(costs[row][column] is None for row, column in enumerate(assignment)):
        return None
    total = sum(costs[row][column] for row, column in enumerate(assignment))
    return total, tuple(assignment), tuple(row_potential), tuple(column_potential)


def _strong_components(graph: Sequence[Sequence[int]]) -> tuple[int, ...]:
    """Return strongly connected component IDs using iterative Kosaraju traversal."""
    reverse_graph: list[list[int]] = [[] for _ in graph]
    for node, neighbours in enumerate(graph):
        for neighbour in neighbours:
            reverse_graph[neighbour].append(node)

    visited: set[int] = set()
    finishing_order: list[int] = []
    for start in range(len(graph)):
        if start in visited:
            continue
        visited.add(start)
        stack = [(start, 0)]
        while stack:
            node, offset = stack[-1]
            if offset < len(graph[node]):
                neighbour = graph[node][offset]
                stack[-1] = (node, offset + 1)
                if neighbour not in visited:
                    visited.add(neighbour)
                    stack.append((neighbour, 0))
            else:
                finishing_order.append(node)
                stack.pop()

    component_ids = [-1] * len(graph)
    component_id = 0
    for start in reversed(finishing_order):
        if component_ids[start] != -1:
            continue
        component_ids[start] = component_id
        stack = [start]
        while stack:
            node = stack.pop()
            for neighbour in reverse_graph[node]:
                if component_ids[neighbour] == -1:
                    component_ids[neighbour] = component_id
                    stack.append(neighbour)
        component_id += 1
    return tuple(component_ids)


def _optimal_assignment_edges(
    costs: Sequence[Sequence[int | None]],
    assignment: Sequence[int],
    row_potential: Sequence[int],
    column_potential: Sequence[int],
) -> tuple[set[tuple[int, int]], tuple[int, ...]]:
    """Return edges participating in any minimum-cost perfect matching."""
    size = len(costs)
    graph: list[list[int]] = [[] for _ in range(size * 2)]
    tight_edges: set[tuple[int, int]] = set()
    for row in range(size):
        for column in range(size):
            cost = costs[row][column]
            if cost is None:
                continue
            if cost == row_potential[row + 1] + column_potential[column + 1]:
                tight_edges.add((row, column))
                if assignment[row] == column:
                    graph[size + column].append(row)
                else:
                    graph[row].append(size + column)

    component_ids = _strong_components(graph)
    possible_edges = {
        (row, column)
        for row, column in tight_edges
        if assignment[row] == column
        or component_ids[row] == component_ids[size + column]
    }
    return possible_edges, component_ids


def _matching_components(
    size: int,
    possible_edges: set[tuple[int, int]],
) -> tuple[tuple[tuple[int, ...], tuple[int, ...]], ...]:
    """Partition the optimal-edge graph into independent matching components."""
    graph: list[list[int]] = [[] for _ in range(size * 2)]
    for row, column in possible_edges:
        contour_node = size + column
        graph[row].append(contour_node)
        graph[contour_node].append(row)

    visited: set[int] = set()
    components = []
    for start, neighbours in enumerate(graph):
        if start in visited or not neighbours:
            continue
        visited.add(start)
        stack = [start]
        nodes = []
        while stack:
            node = stack.pop()
            nodes.append(node)
            for neighbour in graph[node]:
                if neighbour not in visited:
                    visited.add(neighbour)
                    stack.append(neighbour)
        rows = tuple(sorted(node for node in nodes if node < size))
        contours = tuple(sorted(node - size for node in nodes if node >= size))
        components.append((rows, contours))
    return tuple(sorted(components, key=lambda item: item[0][0] if item[0] else size))


def _forbidden_rotation_error(
    contours: Sequence[ContourCandidate],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float = EPSILON,
) -> DxfTopologyError | None:
    """Diagnose the minimum forbidden rotations across all feasible assignments.

    The minimum-cost bipartite matching separates the existence and count of
    rotation violations from the identity of interchangeable copies. Tight-edge
    components identify which assignments are equally valid; only edges that
    occur in every optimum retain individual copy identity.
    """
    relaxed = tuple(
        ExpectedPieceEvidence(
            width=piece.width,
            height=piece.height,
            allow_rotation=True,
            arbitrary_outline=piece.arbitrary_outline,
            piece_type=piece.piece_type,
            source_piece_no=piece.source_piece_no,
            copy_no=piece.copy_no,
        )
        for piece in expected
    )
    candidates = tuple(
        contour
        for contour in contours
        if _matches_any_expected(
            contour,
            relaxed,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
    )
    size = len(expected)
    if len(candidates) != size or size == 0:
        return None

    costs: list[list[int | None]] = []
    measurements: dict[tuple[int, int], tuple[float, float, float, float]] = {}
    for piece in expected:
        row_costs: list[int | None] = []
        direct_piece = ExpectedPieceEvidence(
            width=piece.width,
            height=piece.height,
            allow_rotation=False,
            arbitrary_outline=piece.arbitrary_outline,
            piece_type=piece.piece_type,
            source_piece_no=piece.source_piece_no,
            copy_no=piece.copy_no,
        )
        for contour_index, contour in enumerate(candidates):
            if _dimensions_match(
                contour,
                direct_piece,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            ):
                row_costs.append(0)
                continue

            min_x, min_y, max_x, max_y = bbox(contour.polygon)
            actual_width = max_x - min_x
            actual_height = max_y - min_y
            actual_width_cm = actual_width / 10.0
            actual_height_cm = actual_height / 10.0
            expected_width_cm = piece.width / 10.0
            expected_height_cm = piece.height / 10.0
            exact_rotated = dimensions_match_exact(
                actual_width_cm,
                actual_height_cm,
                expected_height_cm,
                expected_width_cm,
            )
            if piece.allow_rotation and _dimensions_match(
                contour,
                piece,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            ):
                row_costs.append(0)
            elif exact_rotated and (
                not piece.arbitrary_outline or piece.piece_type in {"Regular", "Special"}
            ):
                row_costs.append(1)
                measurements[(len(costs), contour_index)] = (
                    actual_width,
                    actual_height,
                    piece.width,
                    piece.height,
                )
            else:
                row_costs.append(None)
        costs.append(row_costs)

    solved = _minimum_cost_assignment(costs)
    if solved is None:
        return None
    minimum_rotations, assignment, row_potential, column_potential = solved
    if minimum_rotations <= 0:
        return None

    possible_edges, component_ids = _optimal_assignment_edges(
        costs,
        assignment,
        row_potential,
        column_potential,
    )
    evidence: list[ForbiddenRotationEvidence] = []
    for expected_indexes, contour_indexes in _matching_components(size, possible_edges):
        chosen_rotations = [
            (row, assignment[row])
            for row in expected_indexes
            if costs[row][assignment[row]] == 1
        ]
        if not chosen_rotations:
            continue

        forced_rotations = [
            (row, column)
            for row, column in chosen_rotations
            if component_ids[row] != component_ids[size + column]
        ]
        for row, column in forced_rotations:
            measurement = measurements[(row, column)]
            source_piece_no = expected[row].source_piece_no
            evidence.append(
                ForbiddenRotationEvidence(
                    rotation_count=1,
                    source_piece_nos=(source_piece_no,) if source_piece_no is not None else (),
                    measurements_mm=(measurement,),
                    expected_piece_index=row,
                )
            )

        remaining_count = len(chosen_rotations) - len(forced_rotations)
        if remaining_count <= 0:
            continue
        forced_edges = set(forced_rotations)
        possible_rotation_edges = [
            (row, column)
            for row in expected_indexes
            for column in contour_indexes
            if (row, column) in possible_edges
            and costs[row][column] == 1
            and (row, column) not in forced_edges
        ]
        source_piece_nos = tuple(sorted({
            int(expected[row].source_piece_no)
            for row, _column in possible_rotation_edges
            if expected[row].source_piece_no is not None
        }))
        possible_measurements = tuple(sorted({
            measurements[(row, column)]
            for row, column in possible_rotation_edges
        }))
        evidence.append(
            ForbiddenRotationEvidence(
                rotation_count=remaining_count,
                source_piece_nos=source_piece_nos,
                measurements_mm=possible_measurements,
            )
        )

    if not evidence or sum(item.rotation_count for item in evidence) != minimum_rotations:
        return None

    only = evidence[0] if len(evidence) == 1 else None
    only_measurement = only.measurements_mm[0] if only and len(only.measurements_mm) == 1 else None
    return DxfTopologyError(
        "FORBIDDEN_ROTATION",
        expected_piece_index=only.expected_piece_index if only else None,
        actual_width=only_measurement[0] if only_measurement else None,
        actual_height=only_measurement[1] if only_measurement else None,
        expected_width=only_measurement[2] if only_measurement else None,
        expected_height=only_measurement[3] if only_measurement else None,
        rotation_evidence=evidence,
    )


def _root_contours(
    contours: Sequence[ContourCandidate],
    *,
    geometry_tolerance: float,
) -> tuple[ContourCandidate, ...]:
    """Return contours that cannot structurally be holes of another contour."""
    return tuple(
        contour
        for contour in contours
        if not any(
            owner.key != contour.key
            and polygon_strictly_contains_polygon(
                owner.polygon,
                contour.polygon,
                tolerance=geometry_tolerance,
            )
            for owner in contours
        )
    )


def _validate_part_topology(
    geometry: PartGeometry,
    *,
    tolerance: float,
) -> bool:
    if validate_polygon(geometry.outer, tolerance):
        return False
    for hole in geometry.holes:
        if validate_polygon(hole, tolerance):
            return False
        if not polygon_strictly_contains_polygon(
            geometry.outer,
            hole,
            tolerance=tolerance,
        ):
            return False
    for index, first in enumerate(geometry.holes):
        for second in geometry.holes[index + 1 :]:
            if polygons_overlap(first, second, tolerance=tolerance):
                return False
            if polygon_distance(first, second, tolerance) <= tolerance:
                return False
    return True


# Matches glass_opening_nesting.MAX_NESTING_DEPTH: outer Glass → inner Glass →
# one more guest. Contour ownership must not invent deeper hole chains.
_MAX_HOLE_NESTING_DEPTH = 2


def _innermost_owners(
    owners: Sequence[ContourCandidate],
    *,
    geometry_tolerance: float,
) -> tuple[ContourCandidate, ...]:
    """Owners that do not themselves contain another candidate owner."""

    return tuple(
        owner
        for owner in owners
        if not any(
            other.key != owner.key
            and polygon_strictly_contains_polygon(
                owner.polygon,
                other.polygon,
                tolerance=geometry_tolerance,
            )
            for other in owners
        )
    )


def _contour_bbox_area(contour: ContourCandidate) -> float:
    min_x, min_y, max_x, max_y = bbox(contour.polygon)
    return max(0.0, max_x - min_x) * max(0.0, max_y - min_y)


def _measured_axis_insets(
    outer: Polygon,
    hole: Polygon,
    *,
    tolerance: float,
) -> dict[str, float] | None:
    if not is_axis_aligned_rectangle(outer, tolerance) or not is_axis_aligned_rectangle(
        hole, tolerance
    ):
        return None
    outer_box = bbox(outer)
    hole_box = bbox(hole)
    return {
        "left": hole_box[0] - outer_box[0],
        "right": outer_box[2] - hole_box[2],
        "bottom": hole_box[1] - outer_box[1],
        "top": outer_box[3] - hole_box[3],
    }


def _expected_glass_insets(evidence: ExpectedPieceEvidence) -> dict[str, float] | None:
    if evidence.glass_margin_mode == "Individual Sides":
        margins = {
            "left": evidence.glass_margin_left_mm,
            "right": evidence.glass_margin_right_mm,
            "bottom": evidence.glass_margin_bottom_mm,
            "top": evidence.glass_margin_top_mm,
        }
        if any(value is None for value in margins.values()):
            return None
    else:
        margin = evidence.glass_margin_mm
        if margin is None:
            return None
        margins = {
            "left": float(margin),
            "right": float(margin),
            "bottom": float(margin),
            "top": float(margin),
        }
    if evidence.deduct_edge_thickness:
        bands = {
            "left": float(evidence.long_left_mm or 0.0),
            "right": float(evidence.long_right_mm or 0.0),
            "bottom": float(evidence.width_bottom_mm or 0.0),
            "top": float(evidence.width_top_mm or 0.0),
        }
    else:
        bands = {"left": 0.0, "right": 0.0, "bottom": 0.0, "top": 0.0}
    return {side: float(margins[side]) - bands[side] for side in margins}


def _proven_glass_opening_pair(
    host: ContourCandidate,
    hole: ContourCandidate,
    evidence: ExpectedPieceEvidence,
    *,
    dimension_tolerance: float,
    geometry_tolerance: float,
) -> bool:
    """True when hole is the unique finished Glass opening of host."""

    if not evidence.is_glass:
        return False
    if not _dimensions_match(
        host,
        evidence,
        dimension_tolerance=dimension_tolerance,
        geometry_tolerance=geometry_tolerance,
    ):
        return False
    expected_insets = _expected_glass_insets(evidence)
    if expected_insets is None:
        return False
    if any(value <= geometry_tolerance for value in expected_insets.values()):
        return False
    if not polygon_strictly_contains_polygon(
        host.polygon, hole.polygon, tolerance=geometry_tolerance
    ):
        return False
    if validate_polygon(hole.polygon, geometry_tolerance):
        return False
    measured = _measured_axis_insets(
        host.polygon,
        hole.polygon,
        tolerance=geometry_tolerance,
    )
    if measured is None:
        return False
    # Direct orientation and 180° share axis pairs; 90° swaps width/length hosts
    # are already filtered by _dimensions_match when rotation is allowed.
    direct = all(
        abs(measured[side] - expected_insets[side]) <= geometry_tolerance
        for side in ("left", "right", "bottom", "top")
    )
    flipped = all(
        abs(measured[side] - expected_insets[pair]) <= geometry_tolerance
        for side, pair in (
            ("left", "right"),
            ("right", "left"),
            ("bottom", "top"),
            ("top", "bottom"),
        )
    )
    return direct or flipped


def _demote_proven_glass_openings(
    selected: Sequence[ContourCandidate],
    leftovers: Sequence[ContourCandidate],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float,
) -> tuple[tuple[ContourCandidate, ...], tuple[ContourCandidate, ...]] | None:
    """Demote nested piece-like contours that uniquely prove to be Glass openings.

    Used only when selected count exceeds expected count. Never guesses: each
    demoted contour must match exactly one Glass host's finished opening, and
    the resulting selected set must match the expected inventory exactly.
    """

    excess = len(selected) - len(expected)
    if excess <= 0:
        return None
    glass_evidence = tuple(item for item in expected if item.is_glass)
    if not glass_evidence:
        return None

    nested = tuple(
        contour
        for contour in selected
        if any(
            owner.key != contour.key
            and polygon_strictly_contains_polygon(
                owner.polygon,
                contour.polygon,
                tolerance=geometry_tolerance,
            )
            for owner in selected
        )
    )
    if len(nested) < excess:
        return None

    proposals: list[tuple[ContourCandidate, ContourCandidate, ExpectedPieceEvidence]] = []
    for hole in nested:
        containers = [
            owner
            for owner in selected
            if owner.key != hole.key
            and polygon_strictly_contains_polygon(
                owner.polygon,
                hole.polygon,
                tolerance=geometry_tolerance,
            )
        ]
        tight = _innermost_owners(containers, geometry_tolerance=geometry_tolerance)
        if len(tight) != 1:
            continue
        host = tight[0]
        matches = [
            evidence
            for evidence in glass_evidence
            if _proven_glass_opening_pair(
                host,
                hole,
                evidence,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            )
        ]
        if len(matches) != 1:
            continue
        proposals.append((hole, host, matches[0]))

    if len(proposals) < excess:
        return None

    # Prefer larger demoted openings first so a host keeps its finished hole
    # rather than a smaller nested piece of the same size class.
    proposals = sorted(
        proposals,
        key=lambda item: (-_contour_bbox_area(item[0]), item[0].key, item[1].key),
    )
    chosen: list[ContourCandidate] = []
    used_hosts: set[int] = set()
    used_evidence: set[int] = set()
    for hole, host, evidence in proposals:
        if len(chosen) >= excess:
            break
        evidence_id = id(evidence)
        if host.key in used_hosts or evidence_id in used_evidence:
            continue
        # A Glass row owns at most one opening.
        used_hosts.add(host.key)
        used_evidence.add(evidence_id)
        chosen.append(hole)

    if len(chosen) != excess:
        return None
    demote_keys = {contour.key for contour in chosen}
    next_selected = tuple(
        contour for contour in selected if contour.key not in demote_keys
    )
    if len(next_selected) != len(expected):
        return None
    if (
        _inventory_assignment(
            next_selected,
            expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
            holes_by_key=_owned_hole_map(
                next_selected,
                (*leftovers, *chosen),
                geometry_tolerance=geometry_tolerance,
            ),
        )
        is None
    ):
        return None
    next_leftovers = tuple(
        sorted(
            (*leftovers, *chosen),
            key=_contour_sort_key,
        )
    )
    return next_selected, next_leftovers


def _hole_nesting_depth_ok(
    parts: Sequence[ResolvedPartGeometry],
    *,
    geometry_tolerance: float,
) -> bool:
    """Reject host chains deeper than the optimizer nesting contract."""

    by_key = {part.contour_key: part for part in parts}

    def host_of(part: ResolvedPartGeometry) -> int | None:
        containers = [
            other
            for other in parts
            if other.contour_key != part.contour_key
            and any(
                polygon_strictly_contains_polygon(
                    hole,
                    part.geometry.outer,
                    tolerance=geometry_tolerance,
                )
                for hole in other.geometry.holes
            )
        ]
        if not containers:
            return None
        # Innermost host among parts that own a containing hole.
        tight = [
            owner
            for owner in containers
            if not any(
                other.contour_key != owner.contour_key
                and polygon_strictly_contains_polygon(
                    owner.geometry.outer,
                    other.geometry.outer,
                    tolerance=geometry_tolerance,
                )
                for other in containers
            )
        ]
        if len(tight) != 1:
            return None
        return tight[0].contour_key

    for part in parts:
        depth = 0
        cursor: int | None = part.contour_key
        seen: set[int] = set()
        while cursor is not None:
            if cursor in seen:
                return False
            seen.add(cursor)
            host = host_of(by_key[cursor])
            if host is None:
                break
            depth += 1
            if depth > _MAX_HOLE_NESTING_DEPTH:
                return False
            cursor = host
    return True


def _classify_selection(
    selected: Sequence[ContourCandidate],
    leftovers: Sequence[ContourCandidate],
    *,
    geometry_tolerance: float,
    expected_piece_indexes: dict[int, int],
) -> ResolvedTopology | None:
    """Attach each proven hole to exactly one selected outer contour.

    When several selected outers contain the same leftover (Glass inside Glass),
    ownership goes to the innermost outer. Material overlap and Kerf remain a
    separate domain validation step so classification never hides a placement
    error behind a generic ownership failure.
    """
    holes_by_owner: dict[int, list[ContourCandidate]] = {
        contour.key: [] for contour in selected
    }
    for hole in leftovers:
        owners = [
            owner
            for owner in selected
            if polygon_strictly_contains_polygon(
                owner.polygon,
                hole.polygon,
                tolerance=geometry_tolerance,
            )
        ]
        tight = _innermost_owners(owners, geometry_tolerance=geometry_tolerance)
        if len(tight) != 1:
            return None
        holes_by_owner[tight[0].key].append(hole)

    parts: list[ResolvedPartGeometry] = []
    for contour in selected:
        owned_holes = sorted(
            holes_by_owner[contour.key],
            key=_contour_sort_key,
        )
        geometry = PartGeometry(
            outer=_open_ring(contour.polygon),
            holes=tuple(_open_ring(hole.polygon) for hole in owned_holes),
        )
        if not _validate_part_topology(
            geometry,
            tolerance=geometry_tolerance,
        ):
            return None
        parts.append(
            ResolvedPartGeometry(
                contour_key=contour.key,
                geometry=geometry,
                hole_contour_keys=tuple(hole.key for hole in owned_holes),
                expected_piece_index=expected_piece_indexes.get(contour.key),
            )
        )

    # Keep the original CUT_PATH contour order for downstream piece IDs/labels.
    # Ownership itself does not depend on this order; it is only a compatibility
    # guarantee for existing no-hole DXF snapshots and equal-dimension pieces.
    return ResolvedTopology(parts=tuple(sorted(parts, key=lambda part: part.contour_key)))


def diagnostic_piece_contours(
    contours: Sequence[ContourCandidate],
    expected_pieces: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float = EPSILON,
    include_nested_piece_candidates: bool = True,
) -> tuple[ContourCandidate, ...]:
    """Return contours with the same piece evidence used by topology resolution.

    This inventory view is diagnostic only. It does not accept or reject a DXF;
    it excludes structural holes while retaining nested contours whose dimensions
    prove they may be independent pieces.
    """
    ordered = tuple(sorted(contours, key=_contour_sort_key))
    roots = _root_contours(ordered, geometry_tolerance=geometry_tolerance)
    if not include_nested_piece_candidates:
        return roots
    root_keys = {contour.key for contour in roots}
    selected_keys = root_keys | {
        contour.key
        for contour in ordered
        if _matches_any_expected(
            contour,
            expected_pieces,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
    }
    return tuple(contour for contour in ordered if contour.key in selected_keys)


def _outline_class_mismatch(
    contours: Sequence[ContourCandidate],
    expected: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float,
    holes_by_key: dict[int, tuple[ContourCandidate, ...]] | None = None,
) -> DxfTopologyError | None:
    """Report a size match rejected only because Regular/Special geometry differs."""

    owned = holes_by_key or {}
    for contour in contours:
        dimension_hits = [
            piece
            for piece in expected
            if _size_match(
                contour,
                piece,
                dimension_tolerance=dimension_tolerance,
            )
        ]
        if not dimension_hits:
            continue
        holes = owned.get(contour.key, ())
        if any(
            _assignment_compatible(
                contour,
                piece,
                holes,
                expected,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            )
            for piece in dimension_hits
        ):
            continue
        kinds = {str(piece.piece_type or "") for piece in dimension_hits}
        if any(piece.is_glass for piece in dimension_hits):
            kinds.add("Glass")
        min_x, min_y, max_x, max_y = bbox(contour.polygon)
        actual_width = max_x - min_x
        actual_height = max_y - min_y
        sample = dimension_hits[0]
        rectangular = is_axis_aligned_rectangle(contour.polygon, geometry_tolerance)
        if rectangular and holes and kinds == {"Regular"}:
            return DxfTopologyError(
                "REGULAR_OPENING_UNEXPECTED",
                actual_width=actual_width,
                actual_height=actual_height,
                expected_width=sample.width,
                expected_height=sample.height,
            )
        if rectangular and not holes and "Special" in kinds and "Regular" not in kinds and "Glass" not in kinds:
            return DxfTopologyError(
                "SPECIAL_OUTLINE_IS_RECTANGLE",
                actual_width=actual_width,
                actual_height=actual_height,
                expected_width=sample.width,
                expected_height=sample.height,
            )
        if not rectangular and "Regular" in kinds and "Special" not in kinds and "Glass" not in kinds:
            return DxfTopologyError(
                "REGULAR_OUTLINE_NOT_RECTANGLE",
                actual_width=actual_width,
                actual_height=actual_height,
                expected_width=sample.width,
                expected_height=sample.height,
            )
    return None


def resolve_contour_ownership(
    contours: Sequence[ContourCandidate],
    expected_pieces: Sequence[ExpectedPieceEvidence],
    *,
    dimension_tolerance: float,
    geometry_tolerance: float = EPSILON,
    contour_signatures: dict[int, frozenset[str]] | None = None,
    identity_locks: dict[int, int] | None = None,
) -> ResolvedTopology:
    """Resolve actual DCO contours and owned holes from expected-piece evidence.

    The decision is deterministic and intentionally fail-closed:

    * a contour not contained by another contour must be an actual piece;
    * every actual piece, including Special, must match the persisted cut-width
      and cut-length envelope (or its allowed rotation);
    * hole ownership is established before Regular/Special shape-class checks;
    * a Regular outer must be an axis-aligned rectangle with no opening;
    * a Special outer may be non-rectangular with or without openings, and a
      rectangle only when it owns at least one opening;
    * Glass is not inferred from a rectangle alone. It competes with Special
      only when the single opening matches that Glass row's margins;
    * a nested contour matching expected piece dimensions remains an actual piece
      candidate (supporting pieces placed inside proven holes);
    * a nested contour without piece evidence can be considered a hole only when
      it is strictly contained by exactly one selected outer contour;
    * if Glass and Special both remain possible after add-on signatures and
      validated identity locks, the assignment is rejected;
    * if there are more piece-like contours than expected pieces, ownership is
      ambiguous and the DXF is rejected instead of guessing from contour order,
      nesting parity, or size.

    This avoids combinatorial contour-subset searches on plans with many internal
    openings while preserving exact order-piece identity as the source of truth.
    ``identity_locks`` maps a contour key to an expected-piece index that a
    caller has already validated. DXF text is not a lock.
    """
    ordered_contours = tuple(sorted(contours, key=_contour_sort_key))
    expected = tuple(expected_pieces)
    if len(ordered_contours) < len(expected):
        raise DxfTopologyError("EXPECTED_PIECE_MISMATCH")
    if not expected:
        if ordered_contours:
            raise DxfTopologyError("UNRESOLVED_CONTOUR_OWNERSHIP")
        return ResolvedTopology(parts=())

    from .shape_aware_nesting import admit_clipped_void_topology

    admitted = admit_clipped_void_topology(
        ordered_contours,
        expected,
        geometry_tolerance=geometry_tolerance,
    )
    if admitted is not None:
        return admitted

    roots = _root_contours(
        ordered_contours,
        geometry_tolerance=geometry_tolerance,
    )
    dimension_candidates = tuple(
        contour
        for contour in ordered_contours
        if _matches_any_expected(
            contour,
            expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
    )
    selected_keys = {
        contour.key for contour in (*roots, *dimension_candidates)
    }
    selected = tuple(
        contour for contour in ordered_contours if contour.key in selected_keys
    )
    leftovers = tuple(
        contour for contour in ordered_contours if contour.key not in selected_keys
    )
    owned_holes = _owned_hole_map(
        selected,
        leftovers,
        geometry_tolerance=geometry_tolerance,
    )

    if len(selected) < len(expected):
        diagnostic = _forbidden_rotation_error(
            ordered_contours, expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
        if diagnostic is not None:
            raise diagnostic
        outline_error = _outline_class_mismatch(
            ordered_contours,
            expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
            holes_by_key=owned_holes,
        )
        if outline_error is not None:
            raise outline_error
        raise DxfTopologyError("EXPECTED_PIECE_MISMATCH")
    if len(selected) > len(expected):
        demoted = _demote_proven_glass_openings(
            selected,
            leftovers,
            expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
        if demoted is None:
            if _inventory_assignment(
                roots,
                expected,
                dimension_tolerance=dimension_tolerance,
                geometry_tolerance=geometry_tolerance,
            ) is None:
                raise DxfTopologyError("UNRESOLVED_CONTOUR_OWNERSHIP")
            raise DxfTopologyError("AMBIGUOUS_CONTOUR_OWNERSHIP")
        selected, leftovers = demoted
        owned_holes = _owned_hole_map(
            selected,
            leftovers,
            geometry_tolerance=geometry_tolerance,
        )
    assignment = _inventory_assignment(
        selected,
        expected,
        dimension_tolerance=dimension_tolerance,
        geometry_tolerance=geometry_tolerance,
        holes_by_key=owned_holes,
        contour_signatures=contour_signatures,
        identity_locks=identity_locks,
        reject_type_ambiguity=True,
    )
    if assignment is None:
        diagnostic = _forbidden_rotation_error(
            ordered_contours, expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
        )
        if diagnostic is not None:
            raise diagnostic
        outline_error = _outline_class_mismatch(
            selected,
            expected,
            dimension_tolerance=dimension_tolerance,
            geometry_tolerance=geometry_tolerance,
            holes_by_key=owned_holes,
        )
        if outline_error is not None:
            raise outline_error
        raise DxfTopologyError("EXPECTED_PIECE_MISMATCH")

    topology = _classify_selection(
        selected,
        leftovers,
        geometry_tolerance=geometry_tolerance,
        expected_piece_indexes={
            contour.key: assignment[index]
            for index, contour in enumerate(selected)
        },
    )
    if topology is None:
        raise DxfTopologyError(
            "UNRESOLVED_CONTOUR_OWNERSHIP" if leftovers else "INVALID_PART_TOPOLOGY"
        )
    if not _hole_nesting_depth_ok(
        topology.parts,
        geometry_tolerance=geometry_tolerance,
    ):
        raise DxfTopologyError("UNRESOLVED_CONTOUR_OWNERSHIP")
    return topology


__all__ = [
    "ContourCandidate",
    "DxfTopologyError",
    "ExpectedPieceEvidence",
    "PartGeometry",
    "PlacedPartGeometry",
    "ResolvedPartGeometry",
    "ResolvedTopology",
    "containing_hole",
    "diagnostic_piece_contours",
    "material_footprints_overlap",
    "polygon_contains_polygon",
    "polygon_strictly_contains_polygon",
    "outline_compatible_with_piece_type",
    "resolve_contour_ownership",
    "validate_material_layout",
]
