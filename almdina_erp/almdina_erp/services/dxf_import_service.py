from __future__ import annotations

import math
import os
from copy import deepcopy
from dataclasses import replace
from collections import Counter
from typing import Any, Sequence

from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
    paths_to_loops as _paths_to_loops,
)

import frappe
from frappe import _
from frappe.utils import cint, flt

from almdina_erp.almdina_erp.domain.cutting.dxf_default_layer import (
    DESIGNER_DEFAULT_LAYER,
    classify_default_layer_polygons,
    polygon_to_segments,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_issue import (
    CATEGORY_CONTOUR,
    CATEGORY_DIMENSIONS,
    CATEGORY_FILE,
    CATEGORY_IDENTITY,
    CATEGORY_LAYER,
    CATEGORY_LAYOUT,
    CATEGORY_OFFCUT,
    CATEGORY_OVERLAY,
    CATEGORY_PERSISTENCE,
    CATEGORY_READER,
    CATEGORY_SHEET,
    CATEGORY_TOPOLOGY,
    CATEGORY_WORKFLOW,
    BLOCK_NESTING_TOO_DEEP,
    BLOCK_TRANSFORM_FAILED,
    APPLIED_TRIM_OVERFLOW,
    BOARD_INVALID,
    CUT_BRANCHED,
    CUT_DIMENSIONS_MISSING,
    CUT_INVALID_GEOMETRY,
    CUT_LAYER_MISSING,
    CUT_OPEN,
    CUT_SELF_INTERSECTION,
    CUT_SIZE_MISMATCH,
    DXF_LIBRARY_MISSING,
    DXF_UNREADABLE,
    ENTITY_LIMIT_EXCEEDED,
    ENTITY_PARSE_FAILED,
    EXPECTED_PIECE_MISMATCH,
    EXTRA_CUT_PATH,
    SPECIAL_ADDON_GROUP_EXTRA,
    SPECIAL_ADDON_GROUP_MISSING,
    SPECIAL_ADDON_GROUP_SPLIT,
    FILE_MISSING,
    FILE_REQUIRED,
    FILE_UNREADABLE,
    FORBIDDEN_ROTATION,
    GLASS_GEOMETRY_AMBIGUOUS,
    KERF_VIOLATION,
    LEGACY_MESSAGE,
    SAW_CENTER_INVALID,
    LINER_OFFSET_MISMATCH,
    LINER_SHAPE_MISMATCH,
    LINER_SIDE_MISMATCH,
    LINER_WIDTH_MISMATCH,
    LINER_WIDTH_NOT_MEASURABLE,
    MATERIAL_OVERLAP,
    MINSERT_UNSUPPORTED,
    MIXED_RESOURCE_SOURCE,
    OFFCUT_IDENTITY_MISMATCH,
    OPENING_UNMANUFACTURABLE,
    OVERLAY_INVALID_PATH,
    PIECE_IDENTITY_MISSING,
    REGULAR_OPENING_UNEXPECTED,
    PIECE_COUNT_MISMATCH,
    PIECE_INVALID_DIMENSIONS,
    PIECE_MISSING,
    PIECE_OUTSIDE_SHEET,
    SHEET_BRANCHED,
    SHEET_LAYER_MISSING,
    SHEET_NOT_RECTANGLE,
    SHEET_OPEN,
    SHEET_SIZE_MISMATCH,
    TRIM_EXCEEDS_BOARD,
    UNSUPPORTED_ENTITY,
    DxfIssueTarget,
    DxfValidationIssue,
    contour_target,
    file_target,
    issue,
    overlay_error_to_issue,
    layer_target,
    piece_target,
    pair_target,
    sheet_target,
    topology_error_to_issue,
)
from almdina_erp.almdina_erp.domain.cutting.glass_opening_dxf import (
    GlassIdentityContour,
    GlassIdentityExpectation,
    reassign_glass_identity,
    validate_glass_dxf_opening,
)
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import (
    CutterCenterGeometryError,
    SAW_CENTER_ABSENT,
    SAW_CENTER_INVALID as SAW_CENTER_CLASS_INVALID,
    SAW_CENTER_MATCH,
    classify_saw_center_segments,
    cutter_center_from_manufacturing,
    cutter_center_segments,
    internal_center_ring,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import (
    assemble_contours,
    bbox,
    consistent_directed_rings,
    is_axis_aligned_rectangle,
    point_in_polygon,
    point_to_polygon_distance,
    polygon_area,
    polygon_distance,
    polygon_inside_rect,
    polygons_overlap,
    simplify_polygon,
    validate_polygon,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_text_labels import (
    TEXT_LABEL_LAYER,
    matches_text_label_layer,
    serialize_text_label,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
    serialize_geometry_from_cm,
    serialize_overlay_geometry_from_cm,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_topology import (
    ContourCandidate,
    DxfTopologyError,
    ExpectedPieceEvidence,
    PartGeometry,
    PlacedPartGeometry,
    ResolvedTopology,
    containing_hole,
    diagnostic_piece_contours,
    polygon_contains_polygon,
    polygon_strictly_contains_polygon,
    resolve_contour_ownership,
    validate_material_layout,
)
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import (
    GLASS_HOST_PIECE_ID,
)
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
    LinerGeometryError,
    LinerPiece,
    canonical_path,
    liner_parameters_active,
    localize_path,
    obstacles_in_toolpath_frame,
    sawn_liner_ends,
)
from almdina_erp.almdina_erp.domain.cutting.machining_overlay import (
    MACHINING_ADDONS,
    compare_liner_set_paths,
    compare_overlay_path,
    machining_values,
)
from almdina_erp.almdina_erp.domain.cutting.special_addon_match import (
    SpecialContourRecord,
    SpecialExpectedRecord,
    match_special_addon_group,
    overlay_signature,
)
from almdina_erp.almdina_erp.domain.cutting.regular_machining_orientation import (
    match_regular_machining_orientation,
)
from almdina_erp.almdina_erp.domain.cutting.extra_overlays import (
    ExtraOverlayCandidate,
    ExtraOverlayError,
    ExtraOverlayHost,
    assign_extra_overlays,
    dedupe_overlay_points,
    maximum_centerline_extension_mm,
    OVERLAY_HOST_MARGIN_MM,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
    ManufacturingRequirementsError,
    require_cut_dimension_cm,
)
from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
    dimensions_match_exact,
    normalize_cut_cm,
    special_bbox_matches_cut_envelope_with_unrecorded_edge_deduction,
)
from almdina_erp.almdina_erp.domain.cutting.offcut_policy import (
    OffcutPolicyError,
    canonicalize_snapshot_sources,
    validate_source_resource_homogeneity,
)
from almdina_erp.almdina_erp.domain.orders.extra_addons import (
    EXTRA_ADDON_FIELD_BY_CODE,
    EXTRA_OVERLAY_LAYER_BY_KIND,
    EXTRA_OVERLAY_LAYER_NAMES,
    extra_overlay_layer_for_kind,
    physical_cut_quantity,
)
from almdina_erp.almdina_erp.infrastructure.cutting.dxf_reader import (
    DxfReadError,
    SUPPORTED_DXF_ENTITY_TYPES,
    read_dxf_geometry,
)

SHEET_OUTLINE_LAYER = "SHEET_OUTLINE"
CUT_PATH_LAYER = "CUT_PATH"
OFFCUT_LAYER = "OFFCUT"
GEOMETRY_LAYER = "GEOMETRY"
# Finished door contours in the new export are LINE entities. A closed
# LWPOLYLINE on GEOMETRY is an illustrative region (liner strip or addon
# boundary) and is not a door. If a file has GEOMETRY but no LINE, every
# GEOMETRY contour is a candidate so a later save that converted the doors
# is rejected by topology instead of being read from the saw centers.
_GEOMETRY_PIECE_ENTITY_TYPES = frozenset({"LINE", "POLYLINE"})
SHEETS_PER_ROW = 2
SHEET_GAP_MM = 200
CONNECTIVITY_TOLERANCE_MM = 1.5
DIMENSION_TOLERANCE_MM = 2.0
KERF_NUMERIC_TOLERANCE_MM = 0.1
GEOMETRY_TOLERANCE_MM = 0.25
MAX_DIAGNOSTIC_LAYERS = 8
MAX_DIAGNOSTIC_LAYER_NAME_LENGTH = 64
TOLERANCE_MM = CONNECTIVITY_TOLERANCE_MM  # backward-compatible public constant


class DxfImportError(ValueError):
    """Expected, user-fixable DXF validation failure.

    ``issues`` is authoritative. Presentation belongs to the service/UI boundary.
    """

    def __init__(
        self,
        errors: str | list[str] | DxfValidationIssue | list[DxfValidationIssue] | None = None,
        *,
        issues: list[DxfValidationIssue] | None = None,
    ):
        resolved: list[DxfValidationIssue] = []
        if issues:
            resolved.extend(issues)
        if errors is not None:
            if isinstance(errors, DxfValidationIssue):
                resolved.append(errors)
            elif isinstance(errors, list) and any(isinstance(item, DxfValidationIssue) for item in errors):
                for item in errors:
                    if isinstance(item, DxfValidationIssue):
                        resolved.append(item)
                    elif item:
                        resolved.append(
                            issue(
                                LEGACY_MESSAGE,
                                CATEGORY_WORKFLOW,
                                params={"message": str(item)},
                            )
                        )
            else:
                messages = [errors] if isinstance(errors, str) else list(errors or [])
                for message in messages:
                    if not message:
                        continue
                    resolved.append(
                        issue(
                            LEGACY_MESSAGE,
                            CATEGORY_WORKFLOW,
                            params={"message": str(message)},
                        )
                    )
        self.issues = resolved
        super().__init__("; ".join(item.code for item in self.issues) or "DXF validation failed")

    @property
    def codes(self) -> list[str]:
        return [item.code for item in self.issues]


def _num(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _format_cm(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _format_mm(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


def _format_size_counts(counts: Counter[str], *, limit: int = 10) -> str:
    if not counts:
        return "لا توجد"
    visible = [
        f"{size} (×{qty})" if qty > 1 else size
        for size, qty in counts.most_common(limit)
    ]
    suffix = " ..." if len(counts) > limit else ""
    return "، ".join(visible) + suffix


def _bbox_size_label_cm(points: list[tuple[float, float]] | tuple[tuple[float, float], ...]) -> str:
    min_x, min_y, max_x, max_y = bbox(points)
    return f"{_format_cm((max_x - min_x) / 10.0)} × {_format_cm((max_y - min_y) / 10.0)} سم"


def _cut_topology_mismatch_details(
    candidates: tuple[ContourCandidate, ...],
    order: Any,
) -> str:
    """Legacy diagnostic prose kept for debug params only (not user-facing authority)."""
    inventory = _inventory_mismatch_params(candidates, order)
    parts = [
        f"مقاسات DXF: {inventory.get('dxf_sizes_label') or 'لا توجد'}.",
        f"مقاسات القص المطلوبة: {inventory.get('expected_sizes_label') or 'لا توجد'}.",
    ]
    parts.extend(_finished_size_hints(candidates, order)[:2])
    parts.extend(_near_miss_size_hints(candidates, order)[:2])
    return " ".join(parts)


def _diagnostic_piece_candidates(
    candidates: tuple[ContourCandidate, ...],
    expected: list[dict[str, Any]],
    *,
    include_nested_candidates: bool = True,
) -> tuple[ContourCandidate, ...]:
    evidence = tuple(
        ExpectedPieceEvidence(
            width=piece["width_cm"] * 10.0,
            height=piece["length_cm"] * 10.0,
            allow_rotation=bool(piece["allow_rotation"]),
            piece_type=str(piece.get("piece_type") or ""),
        )
        for piece in expected
    )
    return diagnostic_piece_contours(
        candidates,
        evidence,
        dimension_tolerance=DIMENSION_TOLERANCE_MM,
        geometry_tolerance=GEOMETRY_TOLERANCE_MM,
        include_nested_piece_candidates=include_nested_candidates,
    )


def _inventory_residuals(
    actual_sizes: list[tuple[float, float]],
    expected: list[dict[str, Any]],
    rectangular: list[bool | None] | None = None,
) -> tuple[list[int], list[int]]:
    """Return unmatched sizes using persisted CUT precision and Special rules."""
    outline_flags = list(rectangular or [])
    adjacency: list[list[int]] = []
    for actual_index, (width_cm, height_cm) in enumerate(actual_sizes):
        is_rectangle = outline_flags[actual_index] if actual_index < len(outline_flags) else None
        matches = []
        for expected_index, piece in enumerate(expected):
            if piece["piece_type"] == "Special":
                direct = special_bbox_matches_cut_envelope_with_unrecorded_edge_deduction(
                    width_cm,
                    height_cm,
                    piece["width_cm"],
                    piece["length_cm"],
                )
                rotated = bool(piece["allow_rotation"]) and (
                    special_bbox_matches_cut_envelope_with_unrecorded_edge_deduction(
                        width_cm,
                        height_cm,
                        piece["length_cm"],
                        piece["width_cm"],
                    )
                )
            else:
                direct = dimensions_match_exact(
                    width_cm,
                    height_cm,
                    piece["width_cm"],
                    piece["length_cm"],
                )
                rotated = bool(piece["allow_rotation"]) and dimensions_match_exact(
                    width_cm,
                    height_cm,
                    piece["length_cm"],
                    piece["width_cm"],
                )
            if is_rectangle is True and piece["piece_type"] == "Special":
                continue
            if is_rectangle is False and piece["piece_type"] == "Regular":
                continue
            if direct or rotated:
                matches.append(expected_index)
        adjacency.append(matches)

    # Hopcroft-Karp avoids the greedy-order errors and remains practical for
    # large repeated-piece orders where many copies have identical dimensions.
    from collections import deque

    actual_match = [-1] * len(actual_sizes)
    expected_match = [-1] * len(expected)
    distance = [0] * len(actual_sizes)
    infinity = len(actual_sizes) + len(expected) + 1

    def build_layers() -> bool:
        queue = deque()
        for actual_index, matched in enumerate(actual_match):
            if matched == -1:
                distance[actual_index] = 0
                queue.append(actual_index)
            else:
                distance[actual_index] = infinity
        found = False
        while queue:
            actual_index = queue.popleft()
            for expected_index in adjacency[actual_index]:
                next_actual = expected_match[expected_index]
                if next_actual == -1:
                    found = True
                elif distance[next_actual] == infinity:
                    distance[next_actual] = distance[actual_index] + 1
                    queue.append(next_actual)
        return found

    def augment(actual_index: int) -> bool:
        for expected_index in adjacency[actual_index]:
            next_actual = expected_match[expected_index]
            if next_actual == -1 or (
                distance[next_actual] == distance[actual_index] + 1 and augment(next_actual)
            ):
                actual_match[actual_index] = expected_index
                expected_match[expected_index] = actual_index
                return True
        distance[actual_index] = infinity
        return False

    while build_layers():
        for actual_index, matched in enumerate(actual_match):
            if matched == -1:
                augment(actual_index)

    return (
        [index for index, matched in enumerate(actual_match) if matched == -1],
        [index for index, matched in enumerate(expected_match) if matched == -1],
    )


def _inventory_mismatch_params(
    candidates: tuple[ContourCandidate, ...],
    order: Any,
    *,
    include_ambiguous_nested: bool = True,
) -> dict[str, Any]:
    """Count logical cut pieces and report only unmatched size/count residuals."""
    expected = _expected_order_pieces(order)
    logical_candidates = _diagnostic_piece_candidates(
        candidates,
        expected,
        include_nested_candidates=include_ambiguous_nested,
    )

    dxf_sizes: list[tuple[float, float]] = []
    rectangular: list[bool] = []
    for candidate in logical_candidates:
        min_x, min_y, max_x, max_y = bbox(candidate.polygon)
        dxf_sizes.append(((max_x - min_x) / 10.0, (max_y - min_y) / 10.0))
        rectangular.append(is_axis_aligned_rectangle(candidate.polygon, GEOMETRY_TOLERANCE_MM))

    unmatched_dxf_indexes, unmatched_expected_indexes = _inventory_residuals(
        dxf_sizes,
        expected,
        rectangular=rectangular,
    )
    missing_counts = Counter(
        f"{_format_cm(expected[index]['width_cm'])} × {_format_cm(expected[index]['length_cm'])} سم"
        for index in unmatched_expected_indexes
    )
    extra_counts = Counter(
        f"{_format_cm(dxf_sizes[index][0])} × {_format_cm(dxf_sizes[index][1])} سم"
        for index in unmatched_dxf_indexes
    )
    return {
        "actual_count": len(logical_candidates),
        "expected_count": len(expected),
        "missing_count": len(unmatched_expected_indexes),
        "extra_count": len(unmatched_dxf_indexes),
        # Deliberately omit copy labels: DXF geometry alone cannot prove them.
        "missing_labels": [],
        "missing_sizes": [
            f"{size} (×{qty})" if qty > 1 else size
            for size, qty in missing_counts.most_common()
        ],
        "extra_sizes": [
            f"{size} (×{qty})" if qty > 1 else size
            for size, qty in extra_counts.most_common()
        ],
        "dxf_sizes_label": _format_size_counts(
            Counter(_bbox_size_label_cm(candidate.polygon) for candidate in logical_candidates)
        ),
        "expected_sizes_label": _format_size_counts(
            Counter(
                f"{_format_cm(piece['width_cm'])} × {_format_cm(piece['length_cm'])} سم"
                for piece in expected
            )
        ),
        "details": "",  # filled by caller for debug only when needed
    }


def _known_outline_layer(contours: Sequence[dict[str, object]]) -> str | None:
    """The single finished-door layer, '' when layers disagree, None when unknown."""

    layers = {
        str(contour.get("layer") or "").strip().upper()
        for contour in contours
        if str(contour.get("layer") or "").strip()
    }
    if len(layers) == 1:
        return next(iter(layers))
    if len(layers) > 1:
        return ""
    return None


def _expected_piece_mismatch_issue(
    error: DxfTopologyError,
    *,
    candidates: tuple[ContourCandidate, ...],
    order: Any,
    kerf_mm: float,
    include_ambiguous_nested: bool = True,
    outline_layer: str | None = None,
) -> DxfValidationIssue:
    """Map topology inventory failure to missing / extra / size-mismatch issue."""
    params = _inventory_mismatch_params(
        candidates, order, include_ambiguous_nested=include_ambiguous_nested
    )
    details = _cut_topology_mismatch_details(candidates, order)
    params["details"] = details
    params["kerf_mm"] = kerf_mm
    params["topology_code"] = error.code
    if outline_layer is not None:
        params["outline_layer"] = outline_layer

    missing_count = int(params["missing_count"])
    extra_count = int(params["extra_count"])
    if missing_count and not extra_count:
        return issue(
            PIECE_MISSING,
            CATEGORY_IDENTITY,
            target=DxfIssueTarget(kind="order"),
            params=params,
            debug={"topology_code": error.code},
        )
    if extra_count and not missing_count:
        return issue(
            EXTRA_CUT_PATH,
            CATEGORY_IDENTITY,
            target=DxfIssueTarget(kind="order"),
            params=params,
            debug={"topology_code": error.code},
        )
    return issue(
        EXPECTED_PIECE_MISMATCH,
        CATEGORY_IDENTITY,
        target=DxfIssueTarget(kind="order"),
        params=params,
        debug={"topology_code": error.code},
    )


def _size_matches(width: float, height: float, expected_w: float, expected_h: float, *, tol: float) -> bool:
    return abs(width - expected_w) <= tol and abs(height - expected_h) <= tol


def _finished_size_hints(
    candidates: tuple[ContourCandidate, ...],
    order: Any,
) -> list[str]:
    expected = _expected_order_pieces(order)
    tol = DIMENSION_TOLERANCE_MM / 10.0
    hints: list[str] = []
    seen: set[tuple[object, ...]] = set()
    for contour in candidates:
        min_x, min_y, max_x, max_y = bbox(contour.polygon)
        width_cm = (max_x - min_x) / 10.0
        height_cm = (max_y - min_y) / 10.0
        for piece in expected:
            finished_w = _num(piece.get("finished_width_cm"))
            finished_h = _num(piece.get("finished_length_cm"))
            if finished_w <= 0 or finished_h <= 0:
                continue
            matches_finished = _size_matches(
                width_cm, height_cm, finished_w, finished_h, tol=tol
            ) or (
                bool(piece["allow_rotation"])
                and _size_matches(width_cm, height_cm, finished_h, finished_w, tol=tol)
            )
            matches_cut = _size_matches(
                width_cm, height_cm, piece["width_cm"], piece["length_cm"], tol=tol
            ) or (
                bool(piece["allow_rotation"])
                and _size_matches(width_cm, height_cm, piece["length_cm"], piece["width_cm"], tol=tol)
            )
            key = (piece["source_piece_no"], _bbox_size_label_cm(contour.polygon))
            if matches_finished and not matches_cut and key not in seen:
                seen.add(key)
                hints.append(
                    f"محيط {_bbox_size_label_cm(contour.polygon)} يطابق المقاس النهائي للدرفة "
                    f"{piece['source_piece_no']} وليس مقاس القص "
                    f"{_format_cm(piece['width_cm'])} × {_format_cm(piece['length_cm'])} سم."
                )
    return hints


def _near_miss_size_hints(
    candidates: tuple[ContourCandidate, ...],
    order: Any,
) -> list[str]:
    expected = _expected_order_pieces(order)
    match_tol = DIMENSION_TOLERANCE_MM / 10.0
    near_tol = 1.5
    hints: list[str] = []
    seen: set[tuple[str, str]] = set()
    for contour in candidates:
        min_x, min_y, max_x, max_y = bbox(contour.polygon)
        width_cm = (max_x - min_x) / 10.0
        height_cm = (max_y - min_y) / 10.0
        if any(
            _size_matches(width_cm, height_cm, piece["width_cm"], piece["length_cm"], tol=match_tol)
            or (
                bool(piece["allow_rotation"])
                and _size_matches(width_cm, height_cm, piece["length_cm"], piece["width_cm"], tol=match_tol)
            )
            for piece in expected
        ):
            continue
        dxf_label = _bbox_size_label_cm(contour.polygon)
        for piece in expected:
            orientations = [(piece["width_cm"], piece["length_cm"])]
            if piece["allow_rotation"]:
                orientations.append((piece["length_cm"], piece["width_cm"]))
            for expected_w, expected_h in orientations:
                delta_w = abs(width_cm - expected_w)
                delta_h = abs(height_cm - expected_h)
                if max(delta_w, delta_h) > near_tol or (delta_w <= match_tol and delta_h <= match_tol):
                    continue
                key = (dxf_label, piece["label"])
                if key in seen:
                    continue
                seen.add(key)
                hints.append(
                    f"محيط {dxf_label} قريب من مقاس القص {piece['label']} "
                    f"({_format_cm(piece['width_cm'])} × {_format_cm(piece['length_cm'])} سم) "
                    f"بفرق {_format_mm(delta_w * 10.0)} × {_format_mm(delta_h * 10.0)} مم."
                )
    return hints


def _topology_error_issues(
    error: DxfTopologyError,
    *,
    kerf_mm: float = 0.0,
    details: str = "",
    order: Any = None,
) -> list[DxfValidationIssue]:
    """Map precise and grouped domain rotation evidence to stable issue records."""
    evidence = getattr(error, "rotation_evidence", ())
    if error.code != "FORBIDDEN_ROTATION" or not evidence:
        return [
            _topology_error_issue(
                error,
                kerf_mm=kerf_mm,
                details=details,
                order=order,
            )
        ]

    issues: list[DxfValidationIssue] = []
    for group in evidence:
        if group.expected_piece_index is not None and len(group.measurements_mm) == 1:
            actual_width, actual_height, expected_width, expected_height = (
                group.measurements_mm[0]
            )
            precise_error = DxfTopologyError(
                "FORBIDDEN_ROTATION",
                expected_piece_index=group.expected_piece_index,
                actual_width=actual_width,
                actual_height=actual_height,
                expected_width=expected_width,
                expected_height=expected_height,
            )
            mapped = _topology_error_issue(
                precise_error,
                kerf_mm=kerf_mm,
                details=details,
                order=order,
            )
            params = {
                **mapped.params,
                "rotation_count": 1,
                "actual_width_cm": actual_width / 10.0,
                "actual_height_cm": actual_height / 10.0,
                "expected_width_cm": expected_width / 10.0,
                "expected_height_cm": expected_height / 10.0,
            }
            issues.append(
                issue(
                    mapped.code,
                    mapped.category,
                    target=mapped.target,
                    params=params,
                    debug=mapped.debug,
                )
            )
            continue

        measurements_cm = [
            {
                "actual_width_cm": actual_width / 10.0,
                "actual_height_cm": actual_height / 10.0,
                "expected_width_cm": expected_width / 10.0,
                "expected_height_cm": expected_height / 10.0,
            }
            for actual_width, actual_height, expected_width, expected_height
            in group.measurements_mm
        ]
        source_piece_nos = tuple(sorted(set(group.source_piece_nos)))
        target = (
            piece_target(source_piece_no=source_piece_nos[0])
            if len(source_piece_nos) == 1
            else DxfIssueTarget(kind="order")
        )
        params: dict[str, Any] = {
            "kerf_mm": kerf_mm,
            "rotation_count": group.rotation_count,
            "possible_measurements_cm": measurements_cm,
            "identity_ambiguous": True,
        }
        if len(source_piece_nos) > 1:
            params["candidate_source_piece_nos"] = list(source_piece_nos)
        if len(measurements_cm) == 1:
            params.update(measurements_cm[0])
        elif measurements_cm:
            params["actual_sizes_cm"] = sorted({
                (item["actual_width_cm"], item["actual_height_cm"])
                for item in measurements_cm
            })
            params["expected_sizes_cm"] = sorted({
                (item["expected_width_cm"], item["expected_height_cm"])
                for item in measurements_cm
            })
        issues.append(
            issue(
                FORBIDDEN_ROTATION,
                CATEGORY_DIMENSIONS,
                target=target,
                params=params,
                debug={"topology_code": "FORBIDDEN_ROTATION"},
            )
        )
    return issues


def _topology_error_issue(
    error: DxfTopologyError,
    *,
    kerf_mm: float = 0.0,
    details: str = "",
    order: Any = None,
) -> DxfValidationIssue:
    source_piece_no = None
    copy_no = None
    if error.code == "FORBIDDEN_ROTATION" and order is not None:
        pieces = _expected_order_pieces(order)
        piece = (
            pieces[error.expected_piece_index]
            if error.expected_piece_index is not None
            and 0 <= error.expected_piece_index
            and error.expected_piece_index < len(pieces)
            else None
        )
        if piece:
            source_piece_no = int(piece["source_piece_no"])
            copy_no = int(piece["copy_no"])
    return topology_error_to_issue(
        error,
        kerf_mm=kerf_mm,
        details=details,
        source_piece_no=source_piece_no,
        copy_no=copy_no,
    )


def _topology_error_message(
    error: DxfTopologyError,
    *,
    kerf_mm: float = 0.0,
    details: str = "",
    order: Any = None,
) -> str:
    """Compatibility: presented Arabic for a topology error (not authoritative)."""
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        present_issue,
    )

    cards = [
        present_issue(item)
        for item in _topology_error_issues(
            error,
            kerf_mm=kerf_mm,
            details=details,
            order=order,
        )
    ]
    return "\n".join(
        f"ما المشكلة؟ {card.problem} أي درفة/لوح؟ {card.target} ماذا أفعل؟ {card.action}"
        for card in cards
    )


def _overlay_radii_from_diameters(
    cutter_diameters_mm: dict[str, float | None] | None,
) -> dict[str, float] | None:
    """Per-kind radii. A missing map keeps the historical single-radius path."""

    if cutter_diameters_mm is None:
        return None
    radii: dict[str, float] = {}
    for kind in EXTRA_OVERLAY_LAYER_BY_KIND:
        if kind not in cutter_diameters_mm:
            continue
        raw = cutter_diameters_mm.get(kind)
        if raw is None:
            continue
        try:
            diameter = float(raw)
        except (TypeError, ValueError):
            radii[kind] = raw  # type: ignore[assignment]
            continue
        if not math.isfinite(diameter) or diameter <= 0:
            radii[kind] = diameter
            continue
        radii[kind] = diameter / 2.0
    return radii


def _overlay_issues(error: ExtraOverlayError) -> list[DxfValidationIssue]:
    grouped = getattr(error, "errors", None) or (error,)
    return [overlay_error_to_issue(item) for item in grouped]


def _overlay_error_issue(error: ExtraOverlayError) -> DxfValidationIssue:
    return _overlay_issues(error)[0]


def _overlay_error_message(error: ExtraOverlayError) -> str:
    """Compatibility: presented Arabic for an overlay error (not authoritative)."""
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        present_issue,
    )

    card = present_issue(_overlay_error_issue(error))
    return f"ما المشكلة؟ {card.problem} أي درفة/لوح؟ {card.target} ماذا أفعل؟ {card.action}"


def _lwpolyline_segments(current: dict[str, Any]) -> list[dict[str, Any]]:
    layer = str(current.get("layer") or "").strip()
    points = list(current.get("points") or [])
    if not layer or len(points) < 2:
        return []
    if current.get("closed") and points[0] != points[-1]:
        points.append(points[0])
    segments: list[dict[str, Any]] = []
    for start, end in zip(points, points[1:]):
        if start == end:
            continue
        segments.append(
            {
                "type": "LWPOLYLINE",
                "layer": layer,
                "x1": start[0],
                "y1": start[1],
                "x2": end[0],
                "y2": end[1],
            }
        )
    return segments


def _flush_ascii_entity(
    entity_type: str,
    current: dict[str, Any],
    entities: list[dict[str, Any]],
    *,
    section: str,
) -> None:
    if section not in {"", "ENTITIES"}:
        return
    if current.get("paperspace"):
        return
    if entity_type == "LINE" and current:
        entities.append(current)
        return
    if entity_type == "TEXT" and current:
        entities.append(current)
        return
    if entity_type == "LWPOLYLINE" and current:
        entities.extend(_lwpolyline_segments(current))


def _parse_r12_lines(content: str) -> list[dict[str, Any]]:
    """Fallback parser for R12 LINE entities and AutoCAD LWPOLYLINE."""
    if not content:
        return []
    normalized = content.replace("\r\n", "\n").replace("\r", "\n")
    lines = normalized.split("\n")
    if lines and lines[-1] == "":
        lines.pop()

    entities: list[dict[str, Any]] = []
    idx = 0
    current: dict[str, Any] = {}
    entity_type = ""
    section = ""
    while idx + 1 < len(lines):
        code = lines[idx].strip()
        value = lines[idx + 1]
        idx += 2
        if code == "0":
            _flush_ascii_entity(entity_type, current, entities, section=section)
            if value == "SECTION":
                entity_type = "_SECTION"
                current = {}
            elif value in {"EOF", "ENDSEC"}:
                entity_type = ""
                current = {}
                if value == "ENDSEC":
                    section = ""
            elif value == "LINE":
                entity_type = "LINE"
                current = {"type": "LINE"}
            elif value == "TEXT":
                entity_type = "TEXT"
                current = {"type": "TEXT"}
            elif value == "LWPOLYLINE":
                entity_type = "LWPOLYLINE"
                current = {"type": "LWPOLYLINE", "points": []}
            else:
                entity_type = value
                current = {}
            continue
        if entity_type == "_SECTION" and code == "2":
            section = value.strip()
            entity_type = ""
            current = {}
            continue
        if section not in {"", "ENTITIES"}:
            continue
        if entity_type == "LINE":
            if code == "8":
                current["layer"] = value.strip()
            elif code == "67":
                current["paperspace"] = value.strip() not in {"", "0"}
            elif code == "10":
                current["x1"] = _num(value)
            elif code == "20":
                current["y1"] = _num(value)
            elif code == "11":
                current["x2"] = _num(value)
            elif code == "21":
                current["y2"] = _num(value)
            continue
        if entity_type == "TEXT":
            if code == "8":
                current["layer"] = value.strip()
            elif code == "67":
                current["paperspace"] = value.strip() not in {"", "0"}
            elif code == "1":
                current["text"] = value
            elif code == "10":
                current.setdefault("insert_x", _num(value))
                if "x" not in current:
                    current["x"] = _num(value)
            elif code == "20":
                current.setdefault("insert_y", _num(value))
                if "y" not in current:
                    current["y"] = _num(value)
            elif code == "11":
                current["x"] = _num(value)
            elif code == "21":
                current["y"] = _num(value)
            elif code == "40":
                current["height"] = _num(value)
            elif code == "50":
                current["rotation"] = _num(value)
            continue
        if entity_type != "LWPOLYLINE":
            continue
        if code == "8":
            current["layer"] = value.strip()
        elif code == "67":
            current["paperspace"] = value.strip() not in {"", "0"}
        elif code == "70":
            try:
                current["closed"] = bool(int(float(value.strip())) & 1)
            except ValueError:
                pass
        elif code == "10":
            current["_x"] = _num(value)
        elif code == "20":
            current.setdefault("points", []).append((current.pop("_x", 0.0), _num(value)))
    _flush_ascii_entity(entity_type, current, entities, section=section)
    return [row for row in entities if row.get("layer")]


def _read_legacy_content(file_path: str) -> str:
    try:
        with open(file_path, encoding="utf-8", errors="ignore") as handle:
            return handle.read()
    except OSError as exc:
        raise DxfImportError(issues=[issue(FILE_UNREADABLE, CATEGORY_FILE, target=file_target())]) from exc


def _read_normalized_geometry(
    file_path: str,
) -> tuple[list[dict[str, Any]], dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    content_cache: str | None = None

    def legacy_parser() -> list[dict[str, Any]]:
        nonlocal content_cache
        if content_cache is None:
            content_cache = _read_legacy_content(file_path)
        return _parse_r12_lines(content_cache)

    try:
        result = read_dxf_geometry(
            file_path,
            relevant_layers={
                SHEET_OUTLINE_LAYER,
                CUT_PATH_LAYER,
                OFFCUT_LAYER,
                GEOMETRY_LAYER,
                DESIGNER_DEFAULT_LAYER,
                TEXT_LABEL_LAYER,
                *EXTRA_OVERLAY_LAYER_NAMES,
            },
            legacy_line_parser=legacy_parser,
        )
    except DxfReadError as exc:
        read_code = str(getattr(exc, "code", "") or DXF_UNREADABLE)
        mapped = {
            "DXF_LIBRARY_MISSING": DXF_LIBRARY_MISSING,
            "DXF_UNREADABLE": DXF_UNREADABLE,
            "MINSERT_UNSUPPORTED": MINSERT_UNSUPPORTED,
            "ENTITY_LIMIT_EXCEEDED": ENTITY_LIMIT_EXCEEDED,
            "BLOCK_NESTING_TOO_DEEP": BLOCK_NESTING_TOO_DEEP,
            "ENTITY_PARSE_FAILED": ENTITY_PARSE_FAILED,
            "BLOCK_TRANSFORM_FAILED": BLOCK_TRANSFORM_FAILED,
            "UNSUPPORTED_ENTITY": UNSUPPORTED_ENTITY,
        }.get(read_code, DXF_UNREADABLE)
        params = dict(getattr(exc, "params", None) or {})
        raise DxfImportError(
            issues=[issue(
                mapped,
                CATEGORY_READER,
                target=file_target(),
                params=params,
                debug={"reader_message": str(exc), "exception_type": type(exc).__name__},
            )]
        ) from exc

    unsupported = [
        item
        for item in (result.get("unsupported") or [])
        if str(item.get("layer") or "").strip().upper() != DESIGNER_DEFAULT_LAYER
    ]
    if unsupported:
        unique = sorted({f"{item['entity_type']} على {item['layer']}" for item in unsupported})
        supported = ", ".join(sorted(SUPPORTED_DXF_ENTITY_TYPES))
        raise DxfImportError(
            issues=[
                issue(
                    UNSUPPORTED_ENTITY,
                    CATEGORY_READER,
                    target=file_target(),
                    params={
                        "entity": "، ".join(unique),
                        "supported": supported,
                        "message": (
                            "يحتوي ملف DXF على عناصر غير مدعومة داخل طبقات القص: "
                            + "، ".join(unique)
                            + f". العناصر المدعومة هي: {supported}."
                        ),
                    },
                )
            ]
        )
    return (
        result.get("segments") or [],
        result.get("diagnostics") or {},
        result.get("annotations") or [],
        result.get("curves") or [],
    )


def _normalized_segments(file_path: str) -> list[dict[str, Any]]:
    rows, _diagnostics, _annotations, _curves = _read_normalized_geometry(file_path)
    return rows


def _detected_layer_names(diagnostics: dict[str, Any]) -> list[str]:
    detected: list[str] = []
    for layer in diagnostics.get("detected_layers") or []:
        value = str(layer or "").strip()
        if not value:
            continue
        if len(value) > MAX_DIAGNOSTIC_LAYER_NAME_LENGTH:
            value = value[: MAX_DIAGNOSTIC_LAYER_NAME_LENGTH - 3] + "..."
        detected.append(value)

    visible = detected[:MAX_DIAGNOSTIC_LAYERS]
    hidden_count = len(detected) - len(visible)
    if hidden_count:
        visible.append(f"+{hidden_count}")
    return visible


def _missing_role_layer_guidance(diagnostics: dict[str, Any]) -> list[str]:
    detected = {
        str(layer or "").strip().upper()
        for layer in diagnostics.get("detected_layers") or []
        if str(layer or "").strip()
    }
    hints = [
        "إذا وُجدت طبقة GEOMETRY فهي الحدود النهائية للدرفات، وCUT_PATH هو مركز ريشة القص لا حدود الدرفة. "
        "درف OFFCUT الموجودة فقط على OFFCUT تُحسب مع درف GEOMETRY، وإذا تكرر المحيط على الطبقتين يُصنَّف نقصاً دون تكرار. "
        "حدود مناطق الإضافات على GEOMETRY تُرسم للتوضيح ولا تُحسب درفات. "
        "إذا غابت GEOMETRY يبقى التنسيق القديم: محيط الدرفة على CUT_PATH ومحيط الدرفة الناقصة على OFFCUT.",
        "طبقة TEXT أو text لأرقام الدرف داخل DXF فقط ولا تُعد قصًا.",
    ]
    if DESIGNER_DEFAULT_LAYER in detected:
        hints.append(
            "إذا لم تُرسم SHEET_OUTLINE وCUT_PATH، تُقرأ المحيطات المغلقة على الطبقة 0: "
            "مستطيل اللوح بمقاس الطلب كحدود اللوح، وباقي الدرف كمسارات قص. "
            "إذا وُجدت SHEET_OUTLINE دون CUT_PATH، الطبقة 0 تُقرأ كـCUT_PATH. "
            "طبقات along وPIECES لا تُعد قصًا."
        )
    found_overlays = [
        extra_overlay_layer_for_kind(kind)
        for kind, layer_name in EXTRA_OVERLAY_LAYER_BY_KIND.items()
        if layer_name.strip().upper() in detected
    ]
    if found_overlays:
        hints.append(
            "طبقات علامات الإضافات ("
            + "، ".join(found_overlays)
            + ") تُقرأ فوق الدرفة التي فُعّلت عليها الإضافة المطابقة فقط، ولا تغني عن طبقات اللوح والقص."
        )
    if TEXT_LABEL_LAYER.upper() in detected:
        hints.append(
            "طبقة text تحمل أرقام الدرف داخل DXF فقط ولا تُعد قصًا."
        )
    return hints


def _geometry_piece_segments(
    rows: list[dict[str, Any]],
    overlays: Sequence[Any] = (),
) -> list[tuple[tuple[float, float], tuple[float, float]]] | None:
    """Finished contours when the file is the new GEOMETRY export.

    ``None`` means the layer is absent, so the caller keeps the legacy
    CUT_PATH reading. An empty list means the layer exists but has no piece
    lines; CUT_PATH centers must not fill that gap.

    When LINE doors exist, other entity types stay out of the first pass so
    addon regions are not merged into the door outline. A closed excluded
    entity is examined on its own and returned only when it is an independent
    door or a nested opening that is not the region containing an addon path.
    """

    wanted = GEOMETRY_LAYER.upper()
    geometry_rows = [
        row
        for row in rows
        if str(row.get("layer") or "").strip().upper() == wanted
    ]
    if not geometry_rows:
        return None
    has_finished_lines = any(
        str(row.get("entity_type") or "").strip().upper() == "LINE"
        for row in geometry_rows
    )
    chosen = geometry_rows
    excluded: list[dict[str, Any]] = []
    if has_finished_lines:
        chosen = []
        for row in geometry_rows:
            if str(row.get("entity_type") or "").strip().upper() in _GEOMETRY_PIECE_ENTITY_TYPES:
                chosen.append(row)
            else:
                excluded.append(row)
    segments = [(row["start"], row["end"]) for row in chosen]
    if excluded:
        segments.extend(_recovered_excluded_geometry_segments(segments, excluded, overlays))
    return segments


def _open_contour_ring(points: Sequence[Any]) -> list[tuple[float, float]]:
    ring = [(float(point[0]), float(point[1])) for point in points]
    if len(ring) >= 2 and math.dist(ring[0], ring[-1]) <= GEOMETRY_TOLERANCE_MM:
        ring = ring[:-1]
    return ring


def _closed_rings_from_segments(
    segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
) -> list[list[tuple[float, float]]]:
    rings: list[list[tuple[float, float]]] = []
    for contour in assemble_contours(segments, CONNECTIVITY_TOLERANCE_MM):
        if not contour.get("closed"):
            continue
        ring = _open_contour_ring(contour.get("points") or [])
        if len(ring) >= 3:
            rings.append(ring)
    return rings


def _overlay_length_fraction(path: Sequence[Any], ring: Sequence[tuple[float, float]]) -> float:
    """Share of an addon path's length that lies in ``ring``.

    Vertices alone are not evidence: a tool-radius end can sit outside the
    region while almost all of the path length stays inside it.
    """

    if len(path) < 2 or len(ring) < 3:
        return 0.0
    total = 0.0
    inside = 0.0
    for start, end in zip(path, path[1:]):
        origin = (float(start[0]), float(start[1]))
        target = (float(end[0]), float(end[1]))
        length = math.dist(origin, target)
        if length <= 1e-9:
            continue
        steps = max(1, int(math.ceil(length)))
        hits = 0
        for step in range(steps + 1):
            weight = step / steps
            point = (
                origin[0] + (target[0] - origin[0]) * weight,
                origin[1] + (target[1] - origin[1]) * weight,
            )
            if point_in_polygon(point, ring, GEOMETRY_TOLERANCE_MM):
                hits += 1
        total += length
        inside += length * hits / (steps + 1)
    if total <= 1e-9:
        return 0.0
    return inside / total


def _illustration_entity_ids(
    contained: Sequence[tuple[int, list[tuple[float, float]]]],
    overlays: Sequence[Any],
) -> set[int]:
    """Contours that alone contain at least half of an addon path.

    A path qualifies a contour only when that contour is the single one at or
    above half the path length. Two or more contours at or above half stay in
    the ownership check. A contour left ambiguous by one path is not removed
    because a different path would have selected it alone.
    """

    unique: list[int] = []
    ambiguous: set[int] = set()
    for overlay in overlays:
        path = list(getattr(overlay, "path", ()) or ())
        if len(path) < 2:
            continue
        qualified = [
            entity_id
            for entity_id, ring in contained
            if _overlay_length_fraction(path, ring) >= 0.5
        ]
        if len(qualified) == 1:
            unique.append(qualified[0])
        elif len(qualified) > 1:
            ambiguous.update(qualified)
    return {entity_id for entity_id in unique if entity_id not in ambiguous}


def _recovered_excluded_geometry_segments(
    kept_segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
    excluded_rows: Sequence[dict[str, Any]],
    overlays: Sequence[Any],
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    """Return excluded closed entities that are doors or real openings.

    Each excluded entity is assembled alone, so an addon region that shares a
    door edge is not fused into that door before the decision. A region that
    only touches a door stays excluded: that is the historical edge addon.
    A region strictly inside a door is excluded only when it is the only
    contour holding at least half of an addon path. A second contour at or
    above that half keeps both in the ownership check. Anything else strictly
    inside returns to ownership as an opening. A closed contour outside every
    door returns as its own door.
    """

    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in excluded_rows:
        grouped.setdefault(int(row.get("entity_id") or 0), []).append(row)
    entities: list[tuple[int, list[tuple[float, float]], list[tuple[tuple[float, float], tuple[float, float]]]]] = []
    for entity_id, rows in grouped.items():
        if not any(row.get("closed") for row in rows):
            continue
        segments = [(row["start"], row["end"]) for row in rows]
        rings = _closed_rings_from_segments(segments)
        if len(rings) != 1:
            continue
        entities.append((entity_id, rings[0], segments))
    if not entities:
        return []
    containers = _closed_rings_from_segments(kept_segments)
    containers.extend(ring for _entity_id, ring, _segments in entities)
    contained = []
    recovered: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for entity_id, ring, segments in entities:
        others = [container for container in containers if container is not ring]
        strict = any(
            polygon_strictly_contains_polygon(container, ring, tolerance=GEOMETRY_TOLERANCE_MM)
            for container in others
        )
        touching = any(
            polygon_contains_polygon(container, ring, tolerance=GEOMETRY_TOLERANCE_MM)
            for container in others
        )
        if strict:
            contained.append((entity_id, ring, segments))
        elif not touching:
            recovered.extend(segments)
    illustrations = _illustration_entity_ids(
        [(entity_id, ring) for entity_id, ring, _segments in contained],
        overlays,
    )
    for entity_id, _ring, segments in contained:
        if entity_id in illustrations:
            continue
        recovered.extend(segments)
    return recovered


def _segments_for_layer(rows: list[dict[str, Any]], layer: str) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    wanted = str(layer or "").strip().upper()
    return [
        (row["start"], row["end"])
        for row in rows
        if str(row.get("layer") or "").strip().upper() == wanted
    ]


def _overlay_rows_for_layer(rows: list[dict[str, Any]], layer: str) -> list[dict[str, Any]]:
    wanted = str(layer or "").strip().upper()
    return [
        row
        for row in rows
        if str(row.get("layer") or "").strip().upper() == wanted
    ]


def _polyline_from_ordered_segments(
    segments: Sequence[dict[str, Any]],
) -> tuple[tuple[float, float], ...]:
    if not segments:
        return ()
    points = [tuple(segments[0]["start"])]
    for row in segments:
        points.append(tuple(row["end"]))
    return tuple((float(point[0]), float(point[1])) for point in points)


def _overlay_source_paths(
    rows: list[dict[str, Any]],
    layer_name: str,
) -> tuple[tuple[tuple[tuple[tuple[float, float], ...], bool], ...], tuple[str, ...]]:
    """Keep polyline/curve marks as original DXF entities; assemble LINE networks only.

    Handle Recess is often one open LWPOLYLINE whose vertices sit closer than the
    cut-path connectivity tolerance. Assembling those flattened segments as a
    graph falsely reports a branch. LINE rectangles stay assembled from edges.
    """
    layer_rows = _overlay_rows_for_layer(rows, layer_name)
    grouped: dict[int, list[dict[str, Any]]] = {}
    line_segments: list[tuple[tuple[float, float], tuple[float, float]]] = []
    ungrouped: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for row in layer_rows:
        entity_type = str(row.get("entity_type") or "").strip().upper()
        entity_id = row.get("entity_id")
        if entity_type == "LINE":
            line_segments.append((row["start"], row["end"]))
            continue
        if entity_id is None:
            ungrouped.append((row["start"], row["end"]))
            continue
        grouped.setdefault(int(entity_id), []).append(row)

    paths: list[tuple[tuple[tuple[float, float], ...], bool]] = []
    errors: list[str] = []
    for entity_id in sorted(grouped):
        entity_rows = grouped[entity_id]
        points = _polyline_from_ordered_segments(entity_rows)
        closed = bool(entity_rows[0].get("closed"))
        paths.append((points, closed))
    for source in (line_segments, ungrouped):
        if not source:
            continue
        tolerance = (
            CONNECTIVITY_TOLERANCE_MM if source is line_segments else GEOMETRY_TOLERANCE_MM
        )
        for contour_no, contour in enumerate(assemble_contours(source, tolerance), start=1):
            if contour.get("branched"):
                errors.append(
                    f"علامة {layer_name} رقم {contour_no} تحتوي على تفرع أو خطوط زائدة "
                    "ولا تشكل علامة واحدة."
                )
                continue
            points = tuple(tuple(point) for point in (contour.get("points") or ()))
            closed = bool(contour.get("closed"))
            paths.append((points, closed))
    return tuple(paths), tuple(errors)


def _closed_polygons_from_segments(
    segments: list[tuple[tuple[float, float], tuple[float, float]]],
) -> tuple[tuple[tuple[float, float], ...], ...]:
    polygons: list[tuple[tuple[float, float], ...]] = []
    for contour in assemble_contours(segments, CONNECTIVITY_TOLERANCE_MM):
        if contour.get("branched") or not contour.get("closed"):
            continue
        points = simplify_polygon(contour.get("points") or [], GEOMETRY_TOLERANCE_MM)
        if validate_polygon(points, GEOMETRY_TOLERANCE_MM):
            continue
        polygons.append(tuple(tuple(point) for point in points))
    return tuple(polygons)


def _same_polygon_geometry(
    first: Sequence[tuple[float, float]],
    second: Sequence[tuple[float, float]],
    *,
    tolerance: float,
) -> bool:
    """Compare closed contours independent of start vertex and winding."""
    left = tuple(simplify_polygon(first, tolerance))
    right = tuple(simplify_polygon(second, tolerance))
    if len(left) != len(right) or not left:
        return False

    def matches(candidate: Sequence[tuple[float, float]]) -> bool:
        for start in range(len(candidate)):
            if all(
                abs(left[index][0] - candidate[(start + index) % len(candidate)][0]) <= tolerance
                and abs(left[index][1] - candidate[(start + index) % len(candidate)][1]) <= tolerance
                for index in range(len(left))
            ):
                return True
        return False

    return matches(right) or matches(tuple(reversed(right)))


def _offcut_piece_indexes(
    pieces: Sequence[dict[str, Any]],
    offcut_polygons: Sequence[Sequence[tuple[float, float]]],
) -> set[int]:
    """Map OFFCUT contours to exactly one imported piece, or fail closed."""
    marked: set[int] = set()
    for polygon_no, polygon in enumerate(offcut_polygons, start=1):
        matches = [
            index
            for index, piece in enumerate(pieces)
            if _same_polygon_geometry(
                piece.get("_outline_mm") or (),
                polygon,
                tolerance=GEOMETRY_TOLERANCE_MM,
            )
        ]
        if len(matches) != 1:
            raise DxfImportError(
                issues=[
                    issue(
                        OFFCUT_IDENTITY_MISMATCH,
                        CATEGORY_OFFCUT,
                        target=contour_target(polygon_no, layer=OFFCUT_LAYER),
                        params={"match_count": len(matches)},
                    )
                ]
            )
        marked.add(matches[0])
    return marked


def _offcut_only_cut_segments(
    offcut_segments: Sequence[tuple[tuple[float, float], tuple[float, float]]],
    geometry_polygons: Sequence[Sequence[tuple[float, float]]],
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    """Keep exclusive OFFCUT contours for piece assembly.

    Contours that already match a finished GEOMETRY door stay out of cut
    assembly and are classified later. Exclusive or invalid OFFCUT topology
    enters the same piece pipeline so validation remains fail-closed.
    """
    if not offcut_segments:
        return []
    kept: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for contour in assemble_contours(offcut_segments, CONNECTIVITY_TOLERANCE_MM):
        points = simplify_polygon(contour.get("points") or [], GEOMETRY_TOLERANCE_MM)
        is_valid_closed = (
            bool(contour.get("closed"))
            and not bool(contour.get("branched"))
            and not validate_polygon(points, GEOMETRY_TOLERANCE_MM)
        )
        if is_valid_closed and any(
            _same_polygon_geometry(
                points,
                geometry_polygon,
                tolerance=GEOMETRY_TOLERANCE_MM,
            )
            for geometry_polygon in geometry_polygons
        ):
            continue
        kept.extend(contour.get("segments") or [])
    return kept


def _exclusive_offcut_piece_indexes(
    pieces: Sequence[dict[str, Any]],
    offcut_indexes: set[int],
    geometry_polygons: Sequence[Sequence[tuple[float, float]]],
) -> set[int]:
    """OFFCUT doors whose finished outline is not also present on GEOMETRY."""
    exclusive: set[int] = set()
    for index in offcut_indexes:
        outline = pieces[index].get("_outline_mm") or ()
        if any(
            _same_polygon_geometry(
                outline,
                geometry_polygon,
                tolerance=GEOMETRY_TOLERANCE_MM,
            )
            for geometry_polygon in geometry_polygons
        ):
            continue
        exclusive.add(index)
    return exclusive


def _default_layer_role_segments(
    rows: list[dict[str, Any]],
    *,
    expected_width_mm: float,
    expected_height_mm: float,
    overlays: Sequence[ExtraOverlayCandidate],
    infer_sheets: bool = True,
) -> tuple[
    list[tuple[tuple[float, float], tuple[float, float]]],
    list[tuple[tuple[float, float], tuple[float, float]]],
]:
    polygons = _closed_polygons_from_segments(
        _segments_for_layer(rows, DESIGNER_DEFAULT_LAYER)
    )
    if not polygons:
        return [], []
    sheets, cuts = classify_default_layer_polygons(
        polygons,
        expected_width_mm=expected_width_mm,
        expected_height_mm=expected_height_mm,
        overlays=overlays,
        geometry_tolerance=CONNECTIVITY_TOLERANCE_MM,
        infer_sheets=infer_sheets,
    )
    sheet_segments = [
        segment
        for polygon in sheets
        for segment in polygon_to_segments(polygon)
    ]
    cut_segments = [
        segment
        for polygon in cuts
        for segment in polygon_to_segments(polygon)
    ]
    return sheet_segments, cut_segments


def _expected_order_pieces(order: Any) -> list[dict[str, Any]]:
    expected: list[dict[str, Any]] = []
    for group_index, row in enumerate(order.pieces or [], start=1):
        try:
            cut_width_cm = require_cut_dimension_cm(
                getattr(row, "cut_width_cm", None), fieldname="cut_width_cm"
            )
            cut_length_cm = require_cut_dimension_cm(
                getattr(row, "cut_length_cm", None), fieldname="cut_length_cm"
            )
        except ManufacturingRequirementsError as exc:
            raise DxfImportError(
                issues=[
                    issue(
                        CUT_DIMENSIONS_MISSING,
                        CATEGORY_PERSISTENCE,
                        target=piece_target(source_piece_no=group_index),
                    )
                ]
            ) from exc
        finished_width_cm = getattr(row, "finished_width_cm", None)
        finished_length_cm = getattr(row, "finished_length_cm", None)
        if finished_width_cm is None:
            finished_width_cm = getattr(row, "width_cm", 0)
        if finished_length_cm is None:
            finished_length_cm = getattr(row, "length_cm", 0)
        selected_codes = tuple(
            code
            for code, attr in EXTRA_ADDON_FIELD_BY_CODE.items()
            if bool(cint(getattr(row, attr, 0)))
        )
        glass_margin_mm, margin_state = _margin_reading(row)
        for copy_no in range(
            1,
            physical_cut_quantity(
                cint(row.qty),
                full_door_double=bool(cint(getattr(row, "extra_full_door_double", 0))),
            )
            + 1,
        ):
            expected.append(
                {
                    "label": f"{group_index}.{copy_no}",
                    "width_cm": cut_width_cm,
                    "length_cm": cut_length_cm,
                    "finished_width_cm": _num(finished_width_cm),
                    "finished_length_cm": _num(finished_length_cm),
                    "allow_rotation": cint(row.allow_rotation),
                    "piece_type": row.piece_type or "Regular",
                    "clipped_corner_position": str(
                        getattr(row, "clipped_corner_position", "") or ""
                    ),
                    "clipped_corner_width_cm": _num(
                        getattr(row, "clipped_corner_width_cm", 0)
                    ),
                    "clipped_corner_length_cm": _num(
                        getattr(row, "clipped_corner_length_cm", 0)
                    ),
                    "glass_margin_mm": glass_margin_mm,
                    "margin_state": margin_state,
                    "glass_margin_mode": str(getattr(row, "glass_margin_mode", "") or ""),
                    "glass_margin_top_mm": _stored_margin_mm(getattr(row, "glass_margin_top_mm", None))
                    if hasattr(row, "glass_margin_top_mm") else None,
                    "glass_margin_bottom_mm": _stored_margin_mm(getattr(row, "glass_margin_bottom_mm", None))
                    if hasattr(row, "glass_margin_bottom_mm") else None,
                    "glass_margin_right_mm": _stored_margin_mm(getattr(row, "glass_margin_right_mm", None))
                    if hasattr(row, "glass_margin_right_mm") else None,
                    "glass_margin_left_mm": _stored_margin_mm(getattr(row, "glass_margin_left_mm", None))
                    if hasattr(row, "glass_margin_left_mm") else None,
                    "edge_long_left": cint(getattr(row, "edge_long_left", 0)),
                    "edge_long_right": cint(getattr(row, "edge_long_right", 0)),
                    "edge_width_top": cint(getattr(row, "edge_width_top", 0)),
                    "edge_width_bottom": cint(getattr(row, "edge_width_bottom", 0)),
                    "edge_long_thickness_mm": _num(getattr(row, "edge_long_thickness_mm", 0)),
                    "edge_width_thickness_mm": _num(getattr(row, "edge_width_thickness_mm", 0)),
                    "deduct_edge_thickness": bool(getattr(row, "deduct_edge_thickness", True)),
                    "source_piece_no": group_index,
                    "copy_no": copy_no,
                    "selected_codes": selected_codes,
                    "liner_reference_side": str(getattr(row, "liner_reference_side", "") or ""),
                    "liner_offset_cm": _num(getattr(row, "liner_offset_cm", 0)),
                    "liner_width_cm": _num(getattr(row, "liner_width_cm", 0)),
                    "liner_start_cm": _num(getattr(row, "liner_start_cm", 0)),
                    "liner_length_cm": _num(getattr(row, "liner_length_cm", 0)),
                    "liner_specs_json": getattr(row, "liner_specs_json", "") or "",
                    "machining": machining_values(row),
                }
            )
    return expected


def _expected_topology_evidence(order: Any) -> tuple[ExpectedPieceEvidence, ...]:
    return tuple(
        ExpectedPieceEvidence(
            width=piece["width_cm"] * 10.0,
            height=piece["length_cm"] * 10.0,
            allow_rotation=bool(piece["allow_rotation"]),
            arbitrary_outline=piece["piece_type"] == "Special",
            piece_type=str(piece["piece_type"] or ""),
            source_piece_no=int(piece["source_piece_no"]),
            copy_no=int(piece["copy_no"]),
            is_glass=piece["piece_type"] == "Glass",
            glass_margin_mm=(
                None
                if piece.get("glass_margin_mm") in (None, "")
                else _num(piece.get("glass_margin_mm"))
            ),
            glass_margin_mode=str(piece.get("glass_margin_mode") or ""),
            glass_margin_top_mm=piece.get("glass_margin_top_mm"),
            glass_margin_bottom_mm=piece.get("glass_margin_bottom_mm"),
            glass_margin_right_mm=piece.get("glass_margin_right_mm"),
            glass_margin_left_mm=piece.get("glass_margin_left_mm"),
            long_left_mm=_side_band_mm(piece, "edge_long_left", "edge_long_thickness_mm"),
            long_right_mm=_side_band_mm(piece, "edge_long_right", "edge_long_thickness_mm"),
            width_bottom_mm=_side_band_mm(
                piece, "edge_width_bottom", "edge_width_thickness_mm"
            ),
            width_top_mm=_side_band_mm(piece, "edge_width_top", "edge_width_thickness_mm"),
            deduct_edge_thickness=bool(piece.get("deduct_edge_thickness", True)),
            clipped_cut_width_mm=_num(piece.get("clipped_corner_width_cm")) * 10.0,
            clipped_cut_length_mm=_num(piece.get("clipped_corner_length_cm")) * 10.0,
            clipped_corner_position=str(piece.get("clipped_corner_position") or ""),
            addon_signature=overlay_signature(piece.get("selected_codes") or ()),
        )
        for piece in _expected_order_pieces(order)
    )


def _direct_dimensions_match(piece_w: float, piece_h: float, expected_w: float, expected_h: float) -> bool:
    tolerance_cm = DIMENSION_TOLERANCE_MM / 10.0
    return abs(piece_w - expected_w) <= tolerance_cm and abs(piece_h - expected_h) <= tolerance_cm


def _rotated_dimensions_match(piece_w: float, piece_h: float, expected_w: float, expected_h: float) -> bool:
    tolerance_cm = DIMENSION_TOLERANCE_MM / 10.0
    return abs(piece_w - expected_h) <= tolerance_cm and abs(piece_h - expected_w) <= tolerance_cm


def _match_dimensions(a_w: float, a_h: float, b_w: float, b_h: float, tol: float = 0.2) -> bool:
    """Backward-compatible helper retained for contracts/tests; tolerance is in cm."""
    return (abs(a_w - b_w) <= tol and abs(a_h - b_h) <= tol) or (
        abs(a_w - b_h) <= tol and abs(a_h - b_w) <= tol
    )


def _legacy_outline_allows(
    expected_piece: dict[str, Any],
    rectangular: bool | None,
    *,
    hole_count: int = 0,
) -> bool:
    """Keep legacy matching aligned with the owned-opening identity contract."""

    if rectangular is None:
        return True
    kind = str(expected_piece.get("piece_type") or "")
    if kind == "Regular":
        return bool(rectangular) and hole_count == 0
    if kind == "Special":
        if not rectangular:
            return True
        return hole_count > 0
    return True


def _legacy_expected_piece_match(
    *,
    width_cm: float,
    height_cm: float,
    expected: list[dict[str, Any]],
    unmatched_indexes: list[int],
    rectangular: bool | None = None,
) -> tuple[int | None, bool, dict[str, Any] | None]:
    """Match callers that do not yet carry the topology-owned identity index."""
    direct_index = next(
        (
            index
            for index in unmatched_indexes
            if _legacy_outline_allows(expected[index], rectangular)
            and _direct_dimensions_match(
                width_cm,
                height_cm,
                expected[index]["width_cm"],
                expected[index]["length_cm"],
            )
        ),
        None,
    )
    rotated_index = next(
        (
            index
            for index in unmatched_indexes
            if _legacy_outline_allows(expected[index], rectangular)
            and expected[index]["allow_rotation"]
            and _rotated_dimensions_match(
                width_cm,
                height_cm,
                expected[index]["width_cm"],
                expected[index]["length_cm"],
            )
        ),
        None,
    )
    expected_index = direct_index if direct_index is not None else rotated_index
    if expected_index is not None:
        return expected_index, direct_index is None, None

    forbidden_rotation = next(
        (
            expected[index]
            for index in unmatched_indexes
            if _legacy_outline_allows(expected[index], rectangular)
            and not expected[index]["allow_rotation"]
            and dimensions_match_exact(
                width_cm,
                height_cm,
                expected[index]["length_cm"],
                expected[index]["width_cm"],
            )
            and not dimensions_match_exact(
                width_cm,
                height_cm,
                expected[index]["width_cm"],
                expected[index]["length_cm"],
            )
        ),
        None,
    )
    return None, False, forbidden_rotation


def _topology_piece_rotation(
    width_cm: float,
    height_cm: float,
    candidate: dict[str, Any],
) -> bool:
    matches = (
        special_bbox_matches_cut_envelope_with_unrecorded_edge_deduction
        if candidate["piece_type"] == "Special" else dimensions_match_exact
    )
    if matches(
        width_cm,
        height_cm,
        candidate["width_cm"],
        candidate["length_cm"],
    ):
        return False
    return bool(
        candidate["allow_rotation"]
        and matches(
            width_cm,
            height_cm,
            candidate["length_cm"],
            candidate["width_cm"],
        )
    )


def _stored_margin_mm(value: Any) -> float | None:
    if value in (None, ""):
        return None
    return _num(value)


def _margin_reading(row: Any) -> tuple[float | None, str]:
    """Read the saved glass margin without turning a missing field into zero.

    ``absent`` means the import row has no margin attribute. ``blank`` and
    ``zero`` are values actually stored on that row.
    """

    if not hasattr(row, "glass_margin_mm"):
        return None, "absent"
    value = getattr(row, "glass_margin_mm")
    if value in (None, ""):
        return None, "blank"
    number = _num(value)
    if number == 0:
        return 0.0, "zero"
    return number, "stored"


def _side_band_mm(candidate: dict[str, Any], flag: str, thickness_key: str) -> float:
    if not candidate.get(flag):
        return 0.0
    return _num(candidate.get(thickness_key))


def _apply_glass_identity(pieces: list[dict[str, Any]], expected: list[dict[str, Any]]) -> None:
    indexes, error = reassign_glass_identity(
        tuple(
            GlassIdentityContour(
                width_mm=_num(piece.get("w")) * 10.0,
                height_mm=_num(piece.get("h")) * 10.0,
                hole_count=len(piece.get("_holes_mm") or ()),
                expected_index=(
                    int(piece["_expected_piece_index"])
                    if piece.get("_expected_piece_index") is not None
                    else None
                ),
            )
            for piece in pieces
        ),
        tuple(
            GlassIdentityExpectation(
                width_mm=_num(item["width_cm"]) * 10.0,
                height_mm=_num(item["length_cm"]) * 10.0,
                allow_rotation=bool(item["allow_rotation"]),
                is_glass=item["piece_type"] == "Glass",
                piece_type=str(item["piece_type"] or ""),
            )
            for item in expected
        ),
        dimension_tolerance=DIMENSION_TOLERANCE_MM,
    )
    if error:
        raise DxfImportError(
            issues=[
                issue(
                    GLASS_GEOMETRY_AMBIGUOUS,
                    CATEGORY_IDENTITY,
                    target=contour_target(1),
                    params={
                        "identity_unproven": True,
                        "reason": "same_size_opening_not_unique",
                    },
                )
            ]
        )
    for piece, index in zip(pieces, indexes, strict=True):
        if index is not None:
            piece["_expected_piece_index"] = index


def _glass_opening_issues(labeled: list[dict[str, Any]]) -> list[DxfValidationIssue]:
    issues: list[DxfValidationIssue] = []
    for piece in labeled:
        if piece.get("piece_type") != "Glass":
            continue
        spec = piece.get("_glass_spec") or {}
        from almdina_erp.almdina_erp.domain.orders.glass_margins import (
            MODE_INDIVIDUAL,
            resolve_glass_side_margins,
        )

        side_margins = None
        if spec.get("margin_mode") == MODE_INDIVIDUAL:
            side_margins = resolve_glass_side_margins({
                "piece_type": "Glass",
                "glass_margin_mode": MODE_INDIVIDUAL,
                "glass_margin_top_mm": spec.get("margin_top_mm"),
                "glass_margin_bottom_mm": spec.get("margin_bottom_mm"),
                "glass_margin_right_mm": spec.get("margin_right_mm"),
                "glass_margin_left_mm": spec.get("margin_left_mm"),
            })
        decision = validate_glass_dxf_opening(
            outer=piece.get("_outline_mm") or (),
            holes=piece.get("_holes_mm") or (),
            piece_type="Glass",
            margin_mm=spec.get("margin_mm"),
            side_margins=side_margins,
            long_left_mm=spec.get("long_left_mm"),
            long_right_mm=spec.get("long_right_mm"),
            width_bottom_mm=spec.get("width_bottom_mm"),
            width_top_mm=spec.get("width_top_mm"),
            rotated=bool(piece.get("rotated")),
            allow_rotation=bool(spec.get("allow_rotation")),
            tolerance=GEOMETRY_TOLERANCE_MM,
            finished_width_mm=spec.get("finished_width_mm"),
            finished_length_mm=spec.get("finished_length_mm"),
            deduct_edge_thickness=bool(spec.get("deduct_edge_thickness", True)),
        )
        if decision.ok:
            continue
        params = dict(decision.params or {})
        if spec.get("margin_state"):
            params["margin_state"] = spec.get("margin_state")
        issues.append(
            issue(
                decision.code or GLASS_GEOMETRY_AMBIGUOUS,
                decision.category,
                target=piece_target(
                    source_piece_no=piece.get("source_piece_no"),
                    copy_no=piece.get("copy_no"),
                ),
                params=params,
            )
        )
    return issues


def _apply_expected_identity(
    piece: dict[str, Any],
    candidate: dict[str, Any],
    width_cm: float,
    height_cm: float,
    expected_index: int,
) -> None:
    """Copy one order row onto a contour without inventing a door number."""

    piece["_expected_piece_index"] = expected_index
    piece["label"] = candidate["label"]
    piece["source_piece_no"] = candidate["source_piece_no"]
    piece["copy_no"] = candidate["copy_no"]
    piece["original_w"] = candidate["width_cm"]
    piece["original_h"] = candidate["length_cm"]
    piece["rotated"] = _topology_piece_rotation(width_cm, height_cm, candidate)
    piece["piece_type"] = candidate["piece_type"]
    piece["_glass_spec"] = {
        "margin_mm": candidate.get("glass_margin_mm"),
        "margin_state": candidate.get("margin_state") or "",
        "margin_mode": candidate.get("glass_margin_mode") or "",
        "margin_top_mm": candidate.get("glass_margin_top_mm"),
        "margin_bottom_mm": candidate.get("glass_margin_bottom_mm"),
        "margin_right_mm": candidate.get("glass_margin_right_mm"),
        "margin_left_mm": candidate.get("glass_margin_left_mm"),
        "long_left_mm": _side_band_mm(candidate, "edge_long_left", "edge_long_thickness_mm"),
        "long_right_mm": _side_band_mm(candidate, "edge_long_right", "edge_long_thickness_mm"),
        "width_bottom_mm": _side_band_mm(candidate, "edge_width_bottom", "edge_width_thickness_mm"),
        "width_top_mm": _side_band_mm(candidate, "edge_width_top", "edge_width_thickness_mm"),
        "allow_rotation": bool(candidate.get("allow_rotation")),
        "finished_width_mm": _num(candidate.get("finished_width_cm")) * 10.0,
        "finished_length_mm": _num(candidate.get("finished_length_cm")) * 10.0,
        "deduct_edge_thickness": bool(candidate.get("deduct_edge_thickness", True)),
    }
    piece["_extra_selected_codes"] = tuple(candidate.get("selected_codes") or ())
    piece["_liner_side"] = str(candidate.get("liner_reference_side") or "")
    piece["_liner_offset_cm"] = _num(candidate.get("liner_offset_cm"))
    piece["_liner_width_cm"] = _num(candidate.get("liner_width_cm"))
    piece["_liner_start_cm"] = _num(candidate.get("liner_start_cm"))
    piece["_liner_length_cm"] = _num(candidate.get("liner_length_cm"))
    piece["_machining"] = candidate.get("machining") or {}
    if "_material_area_m2" in piece:
        piece["area_m2"] = round(_num(piece["_material_area_m2"]), 4)
    else:
        piece["area_m2"] = round((width_cm * height_cm) / 10000.0, 4)


def _special_group_issue(result: Any, assigned: Sequence[Any], pieces: list[dict[str, Any]]) -> DxfValidationIssue:
    params = dict(result.params)
    if result.code == "SPECIAL_ADDON_GROUP_MISSING":
        kind = str(params.get("overlay_kind") or "")
        regular_ids = {
            int(piece["id"])
            for piece in pieces
            if str(piece.get("piece_type") or "") == "Regular"
        }
        if kind and any(
            item.kind == kind and int(item.host_key) in regular_ids
            for item in assigned
        ):
            params["found_on_piece_type"] = "Regular"
    if result.code == "FORBIDDEN_ROTATION":
        source = params.get("source_piece_no")
        target = (
            piece_target(
                source_piece_no=int(source),
                copy_no=int(params.get("copy_no") or 1),
            )
            if source
            else DxfIssueTarget(kind="order")
        )
        return issue(
            FORBIDDEN_ROTATION,
            CATEGORY_DIMENSIONS,
            target=target,
            params=params,
        )
    target = DxfIssueTarget(kind="order")
    if result.code == "SPECIAL_ADDON_GROUP_EXTRA":
        return issue(SPECIAL_ADDON_GROUP_EXTRA, CATEGORY_OVERLAY, target=target, params=params)
    if result.code == "SPECIAL_ADDON_GROUP_MISSING":
        return issue(SPECIAL_ADDON_GROUP_MISSING, CATEGORY_OVERLAY, target=target, params=params)
    return issue(SPECIAL_ADDON_GROUP_SPLIT, CATEGORY_OVERLAY, target=target, params=params)


def _configured_kind_diameter_mm(
    kind: str,
    cutter_diameter_mm: float | None,
    cutter_diameters_mm: dict[str, float | None] | None,
) -> float | None:
    """Diameter used for this overlay kind. A supplied map does not borrow kerf."""

    if cutter_diameters_mm is not None:
        raw = cutter_diameters_mm.get(kind)
        try:
            value = float(raw) if raw not in (None, "") else 0.0
        except (TypeError, ValueError):
            return None
        return value if math.isfinite(value) and value > 0 else None
    try:
        value = float(cutter_diameter_mm) if cutter_diameter_mm not in (None, "") else 0.0
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) and value > 0 else None


def _measured_centerline_extension_mm(kind_paths: Sequence[Any], outer: Sequence[Any]) -> float | None:
    worst = 0.0
    found = False
    for path in kind_paths:
        value = maximum_centerline_extension_mm(
            path,
            outer,
            closed=False,
            tolerance=GEOMETRY_TOLERANCE_MM,
        )
        if math.isfinite(value):
            found = True
            worst = max(worst, value)
    return worst if found else None


def _dedupe_issues(items: Sequence[DxfValidationIssue]) -> list[DxfValidationIssue]:
    seen: set[tuple[Any, ...]] = set()
    unique: list[DxfValidationIssue] = []
    for item in items:
        params = item.params or {}
        key = (
            item.code,
            item.target.source_piece_no,
            item.target.copy_no,
            params.get("reason_code"),
            params.get("overlay_kind"),
            params.get("property_code"),
        )
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique


def _regular_addon_candidates(
    piece: dict[str, Any],
    expected: Sequence[tuple[int, dict[str, Any]]],
    assigned: Sequence[Any],
    sheets: Sequence[dict[str, Any]],
    trim_mm: float,
    cutter_diameter_mm: float | None,
    cutter_diameters_mm: dict[str, float | None] | None = None,
) -> tuple[frozenset[int], tuple[DxfValidationIssue, ...]]:
    """Constrain the group matcher and keep a failed machining measurement.

    A same-size row stays eligible when its machining is absent or agrees with
    the drawing. A row whose drawn path contradicts the current tool is not an
    identity candidate. That measurement is returned so a later group failure
    can name the machining problem instead of an unproven piece.
    """
    sheet = next(sheet for sheet in sheets if sheet["sheet_no"] == piece["_sheet_no"])
    outer = tuple((x * 10.0, y * 10.0) for x, y in piece["_outline_cm"])
    paths: dict[str, list] = {}
    for mark in assigned:
        if mark.host_key != piece["id"]:
            continue
        path = _to_plan_points(list(mark.path), sheet=sheet, trim_mm=trim_mm)
        paths.setdefault(mark.kind, []).append(
            localize_path(tuple((x * 10.0, y * 10.0) for x, y in path), outer)
        )
    sheet_paths: dict[str, list] = {}
    for mark in assigned:
        if mark.host_key != piece["id"]:
            continue
        sheet_paths.setdefault(mark.kind, []).append(tuple(mark.path))
    drawn = overlay_signature(paths.keys())
    compatible: set[int] = set()
    failures: list[DxfValidationIssue] = []
    for index, candidate in expected:
        width, height = candidate["width_cm"], candidate["length_cm"]
        direct = dimensions_match_exact(piece["w"], piece["h"], width, height)
        swapped = dimensions_match_exact(piece["w"], piece["h"], height, width)
        turns = tuple(
            turn for turn in range(4)
            if (direct if turn % 2 == 0 else swapped)
            and (turn == 0 or candidate["allow_rotation"])
        )
        if not turns:
            continue
        result = match_regular_machining_orientation(
            piece=LinerPiece("Regular", width, height),
            overlay_paths=paths,
            settings=candidate["machining"],
            candidate_turns=turns,
            # This probe establishes row compatibility only. Strict validation
            # still owns the physical orientation and edge binding.
            edge_bands={},
            cutter_diameter_mm=cutter_diameter_mm,
            cutter_diameters_mm=cutter_diameters_mm,
            obstacles=obstacles_in_toolpath_frame(
                sheet.get("pieces") or (),
                piece,
                outer,
                mirrored=False,
                quarter_turns=0,
                width_mm=float(width) * 10.0,
                height_mm=float(height) * 10.0,
            ) or None,
            origin_mm=(piece["x"] * 10.0, piece["y"] * 10.0),
            board_mm=(
                -trim_mm, -trim_mm,
                sheet["full_width_mm"] - trim_mm,
                sheet["full_height_mm"] - trim_mm,
            ),
        )
        if result.reason != "invalid":
            compatible.add(index)
            continue
        if result.failure is None or not drawn:
            continue
        if overlay_signature(candidate.get("selected_codes") or ()) != drawn:
            continue
        kind = str(result.failed_kind or "liner")
        found = _liner_issue(
            result.failure,
            source_piece_no=int(candidate["source_piece_no"]),
            copy_no=int(candidate["copy_no"]),
            piece_type="Regular",
            overlay_kind=kind,
        )
        if found is None:
            continue
        params = dict(found.params)
        params["overlay_kind"] = kind
        diameter = _configured_kind_diameter_mm(kind, cutter_diameter_mm, cutter_diameters_mm)
        if diameter is not None:
            params["tool_diameter_mm"] = diameter
        if str(result.failure.reason_code or "") in {"end_not_closed", "extension_short"} and diameter is not None:
            params["required_end_extension_mm"] = diameter / 2.0
            measured = _measured_centerline_extension_mm(
                sheet_paths.get(kind) or (),
                tuple(piece.get("_outline_mm") or ()),
            )
            if measured is not None:
                params["measured_centerline_extension_mm"] = measured
        failures.append(replace(found, params=params))
    return frozenset(compatible), tuple(failures)


def _reconcile_addon_groups(
    pieces: list[dict[str, Any]],
    order: Any,
    overlays: Sequence[ExtraOverlayCandidate],
    *,
    cutter_diameter_mm: float | None,
    piece_type: str = "Special",
    sheets: Sequence[dict[str, Any]] = (),
    trim_mm: float = 0.0,
    cutter_diameters_mm: dict[str, float | None] | None = None,
) -> None:
    """Reassign interchangeable doors as a group before enforcing selection."""

    expected = _expected_order_pieces(order)
    group_expected = [
        (index, piece)
        for index, piece in enumerate(expected)
        if piece.get("piece_type") == piece_type
    ]
    group_pieces = [piece for piece in pieces if piece.get("piece_type") == piece_type]
    if not group_pieces and not group_expected:
        return
    if piece_type == "Regular":
        if len(group_pieces) < 2 or not any(
            overlay_signature(piece.get("selected_codes") or ())
            for _, piece in group_expected
        ):
            return
        # Geometry, not DXF entity order, fixes copy numbering for equivalent doors.
        group_pieces = sorted(group_pieces, key=lambda p: (p["_sheet_no"], p["x"], p["y"]))
    hosts = tuple(
        ExtraOverlayHost(
            key=int(piece["id"]),
            piece_type=str(piece.get("piece_type") or "Regular"),
            polygon=tuple(tuple(point) for point in piece.get("_outline_mm") or ()),
            selected_codes=(),
            label=str(piece.get("label") or piece["id"]),
        )
        for piece in pieces
    )
    try:
        assigned = assign_extra_overlays(
            overlays,
            hosts,
            tolerance=GEOMETRY_TOLERANCE_MM,
            host_margin=OVERLAY_HOST_MARGIN_MM,
            cutter_radius_mm=(float(cutter_diameter_mm or 0.0) / 2.0),
            cutter_radii_mm=_overlay_radii_from_diameters(cutter_diameters_mm),
            enforce_selection=False,
        )
    except ExtraOverlayError as exc:
        raise DxfImportError(issues=_overlay_issues(exc)) from exc

    found: dict[int, set[str]] = {}
    for item in assigned:
        found.setdefault(int(item.host_key), set()).add(item.kind)
    machining_failures: list[DxfValidationIssue] = []
    contour_rows: list[SpecialContourRecord] = []
    for piece in group_pieces:
        compatible: frozenset[int] | None = None
        if piece_type == "Regular":
            compatible, failures = _regular_addon_candidates(
                piece, group_expected, assigned, sheets, trim_mm, cutter_diameter_mm,
                cutter_diameters_mm,
            )
            drawn = overlay_signature(found.get(int(piece["id"]), ()))
            same_signature_ok = any(
                overlay_signature(candidate.get("selected_codes") or ()) == drawn
                for index, candidate in group_expected
                if index in compatible
            )
            if failures and drawn and not same_signature_ok:
                machining_failures.extend(failures)
        contour_rows.append(
            SpecialContourRecord(
                key=int(piece["id"]),
                width_cm=_num(piece.get("w")),
                height_cm=_num(piece.get("h")),
                signature=overlay_signature(found.get(int(piece["id"]), ())),
                current_expected_index=(
                    int(piece["_expected_piece_index"])
                    if piece_type == "Special" and piece.get("_expected_piece_index") is not None
                    else None
                ),
                compatible_expected_indexes=compatible,
            )
        )
    contours = tuple(contour_rows)
    expected_records = tuple(
        SpecialExpectedRecord(
            index=index,
            width_cm=_num(piece["width_cm"]),
            height_cm=_num(piece["length_cm"]),
            allow_rotation=bool(piece["allow_rotation"]),
            signature=overlay_signature(piece.get("selected_codes") or ()),
            source_piece_no=int(piece["source_piece_no"]),
            copy_no=int(piece["copy_no"]),
            piece_type=piece_type,
        )
        for index, piece in group_expected
    )
    result = match_special_addon_group(
        contours,
        expected_records,
        tolerance_cm=DIMENSION_TOLERANCE_MM / 10.0,
    )
    if not result.ok:
        if piece_type == "Regular":
            # Report machining only when the overlay signatures still identify
            # the rows. An extra or missing mark stays an identity failure.
            # An unproven identity also attaches edge-band deduction guidance.
            if machining_failures and match_special_addon_group(
                tuple(replace(contour, compatible_expected_indexes=None) for contour in contours),
                expected_records,
                tolerance_cm=DIMENSION_TOLERANCE_MM / 10.0,
            ).ok:
                raise DxfImportError(issues=_dedupe_issues(machining_failures))
            raise DxfImportError(issues=[issue(
                PIECE_IDENTITY_MISSING, CATEGORY_IDENTITY,
                target=DxfIssueTarget(kind="order"),
                params={"identity_unproven": True},
            )])
        raise DxfImportError(issues=[_special_group_issue(result, assigned, pieces)])
    by_id = {int(piece["id"]): piece for piece in pieces}
    for contour_key, expected_index in result.mapping.items():
        piece = by_id[int(contour_key)]
        if piece.get("_expected_piece_index") == expected_index:
            continue
        _apply_expected_identity(
            piece,
            expected[expected_index],
            _num(piece.get("w")),
            _num(piece.get("h")),
            expected_index,
        )


def _match_pieces_to_order(
    pieces: list[dict[str, Any]],
    order: Any,
    *,
    outline_layer: str | None = None,
) -> list[dict[str, Any]]:
    expected = _expected_order_pieces(order)
    if any(piece["piece_type"] == "Glass" for piece in expected):
        _apply_glass_identity(pieces, expected)
    # Topology indexes are discovery evidence only. Prove a complete bijection
    # using persisted cut precision before copying any order-row identity.
    by_size: dict[tuple, set[int]] = {}
    special_indexes = set()
    for index, candidate in enumerate(expected):
        if candidate["piece_type"] == "Special":
            special_indexes.add(index)
            continue
        size = (
            normalize_cut_cm(candidate["width_cm"]),
            normalize_cut_cm(candidate["length_cm"]),
        )
        by_size.setdefault(size, set()).add(index)
        # Keep swapped sizes available for forbidden-rotation diagnosis. The
        # group matcher independently enforces the row's rotation permission.
        by_size.setdefault(size[::-1], set()).add(index)
    contours = []
    candidate_sets: dict[tuple, frozenset[int]] = {}
    for piece in pieces:
        size = (normalize_cut_cm(piece["w"]), normalize_cut_cm(piece["h"]))
        rectangular = (
            piece["piece_type"] == "Regular"
            if piece.get("piece_type") in {"Regular", "Special"}
            else None
        )
        hole_count = len(piece.get("_holes_mm") or ())
        key = (size, rectangular, hole_count > 0)
        if key not in candidate_sets:
            candidate_sets[key] = frozenset(
                index
                for index in by_size.get(size, set()) | special_indexes
                if _legacy_outline_allows(
                    expected[index],
                    rectangular,
                    hole_count=hole_count,
                )
            )
        contours.append(
            SpecialContourRecord(
                key=int(piece["id"]),
                width_cm=piece["w"],
                height_cm=piece["h"],
                signature=frozenset(),
                current_expected_index=piece.get("_expected_piece_index"),
                compatible_expected_indexes=candidate_sets[key],
            )
        )
    assignment = match_special_addon_group(
        contours,
        tuple(
            SpecialExpectedRecord(
                index=index,
                width_cm=piece["width_cm"],
                height_cm=piece["length_cm"],
                allow_rotation=bool(piece["allow_rotation"]),
                signature=frozenset(),
                source_piece_no=piece["source_piece_no"],
                copy_no=piece["copy_no"],
                piece_type=piece["piece_type"],
            )
            for index, piece in enumerate(expected)
        ),
        tolerance_cm=DIMENSION_TOLERANCE_MM / 10.0,
    )
    if not assignment.ok:
        if assignment.code == "FORBIDDEN_ROTATION":
            raise DxfImportError(issues=[_special_group_issue(assignment, (), pieces)])
        raise DxfImportError(
            issues=[
                _expected_piece_mismatch_issue(
                    DxfTopologyError("EXPECTED_PIECE_MISMATCH"),
                    candidates=tuple(
                        ContourCandidate(int(piece["id"]), tuple(piece["_outline_mm"]))
                        for piece in pieces
                    ),
                    order=order,
                    kerf_mm=max(0.0, flt(order.kerf_mm)),
                    outline_layer=outline_layer,
                )
            ]
        )
    labeled: list[dict[str, Any]] = []
    for piece in pieces:
        expected_index = assignment.mapping[int(piece["id"])]
        _apply_expected_identity(
            piece,
            expected[expected_index],
            _num(piece.get("w")),
            _num(piece.get("h")),
            expected_index,
        )
        labeled.append(piece)
    glass_issues = _glass_opening_issues(labeled)
    if glass_issues:
        raise DxfImportError(issues=glass_issues)
    _assign_nested_glass_hosts(labeled)
    return labeled


def _assign_nested_glass_hosts(labeled: list[dict[str, Any]]) -> None:
    """Record the innermost Glass host for pieces that sit in a proven opening."""

    geometries = {
        int(piece["id"]): _piece_material_geometry(piece, units="mm")
        for piece in labeled
    }
    for piece in labeled:
        piece_id = int(piece["id"])
        guest = geometries[piece_id]
        hosts = [
            other
            for other in labeled
            if int(other["id"]) != piece_id
            and str(other.get("piece_type") or "") == "Glass"
            and containing_hole(
                geometries[int(other["id"])],
                guest.outer,
                tolerance=GEOMETRY_TOLERANCE_MM,
            )
            is not None
        ]
        if not hosts:
            continue
        tight = [
            host
            for host in hosts
            if not any(
                int(other["id"]) != int(host["id"])
                and polygon_strictly_contains_polygon(
                    geometries[int(host["id"])].outer,
                    geometries[int(other["id"])].outer,
                    tolerance=GEOMETRY_TOLERANCE_MM,
                )
                for other in hosts
            )
        ]
        if len(tight) != 1:
            continue
        piece[GLASS_HOST_PIECE_ID] = int(tight[0]["id"])


def _validate_sheet_contours(
    contours: list[dict[str, object]],
    *,
    expected_width_mm: float,
    expected_height_mm: float,
    annotations: Sequence[dict[str, Any]] = (),
) -> list[dict[str, Any]]:
    if not contours:
        raise DxfImportError(
            issues=[
                issue(
                    SHEET_LAYER_MISSING,
                    CATEGORY_LAYER,
                    target=layer_target(SHEET_OUTLINE_LAYER),
                )
            ]
        )
    issues: list[DxfValidationIssue] = []
    sheets: list[dict[str, Any]] = []
    for index, contour in enumerate(contours, start=1):
        points = contour.get("points") or []
        if contour.get("branched"):
            issues.append(
                issue(SHEET_BRANCHED, CATEGORY_SHEET, target=sheet_target(index, layer=SHEET_OUTLINE_LAYER))
            )
            continue
        if not contour.get("closed"):
            issues.append(
                issue(SHEET_OPEN, CATEGORY_SHEET, target=sheet_target(index, layer=SHEET_OUTLINE_LAYER))
            )
            continue
        if not is_axis_aligned_rectangle(points, CONNECTIVITY_TOLERANCE_MM):
            issues.append(
                issue(
                    SHEET_NOT_RECTANGLE,
                    CATEGORY_SHEET,
                    target=sheet_target(index, layer=SHEET_OUTLINE_LAYER),
                )
            )
            continue
        min_x, min_y, max_x, max_y = bbox(points)
        width_mm = max_x - min_x
        height_mm = max_y - min_y
        if not dimensions_match_exact(
            width_mm / 10.0,
            height_mm / 10.0,
            expected_width_mm / 10.0,
            expected_height_mm / 10.0,
        ):
            issues.append(
                issue(
                    SHEET_SIZE_MISMATCH,
                    CATEGORY_SHEET,
                    target=sheet_target(index, layer=SHEET_OUTLINE_LAYER),
                    params={
                        "actual_width_mm": width_mm,
                        "actual_height_mm": height_mm,
                        "expected_width_mm": expected_width_mm,
                        "expected_height_mm": expected_height_mm,
                    },
                )
            )
            continue
        sheets.append(
            {
                "offset_x_mm": min_x,
                "offset_y_mm": min_y,
                "full_width_mm": width_mm,
                "full_height_mm": height_mm,
                "outline_points_mm": simplify_polygon(points, CONNECTIVITY_TOLERANCE_MM),
                "pieces": [],
            }
        )
    if issues:
        raise DxfImportError(issues=issues)
    # Generated DXF displays the first print row at the top of the drawing.
    # Its numeric TEXT labels sit just above each sheet, outside door geometry.
    # Use a complete, unambiguous set of labels; older/unlabeled uploads keep
    # their historical bottom-to-top ordering.
    numbered: dict[int, int] = {}
    conflicting_labels = False
    for item in annotations:
        if not matches_text_label_layer(item.get("layer")):
            continue
        label = str(item.get("text") or "").strip()
        if (not label.isascii() or not label.isdecimal() or label.startswith("0")
                or len(label) > len(str(len(sheets)))):
            continue
        try:
            x, y = float(item["x"]), float(item["y"])
        except (TypeError, ValueError, KeyError):
            continue
        hosts = [
            sheet for sheet in sheets
            if sheet["offset_x_mm"] <= x <= sheet["offset_x_mm"] + sheet["full_width_mm"]
            and sheet["offset_y_mm"] + sheet["full_height_mm"] < y
            <= sheet["offset_y_mm"] + sheet["full_height_mm"] + 100
        ]
        if len(hosts) == 1:
            key = id(hosts[0])
            if key in numbered:
                conflicting_labels = True
            numbered[key] = int(label)
    if (not conflicting_labels and len(numbered) == len(sheets)
            and set(numbered.values()) == set(range(1, len(sheets) + 1))):
        sheets.sort(key=lambda row: numbered[id(row)])
    else:
        sheets.sort(key=lambda row: (row["offset_y_mm"], row["offset_x_mm"]))
    for sheet_no, sheet in enumerate(sheets, start=1):
        sheet["sheet_no"] = sheet_no
    return sheets


def _sheet_for_piece(points: list[tuple[float, float]], sheets: list[dict[str, Any]]) -> dict[str, Any] | None:
    matches = []
    for sheet in sheets:
        min_x = _num(sheet["offset_x_mm"])
        min_y = _num(sheet["offset_y_mm"])
        max_x = min_x + _num(sheet["full_width_mm"])
        max_y = min_y + _num(sheet["full_height_mm"])
        if polygon_inside_rect(
            points,
            min_x=min_x,
            min_y=min_y,
            max_x=max_x,
            max_y=max_y,
            tolerance=CONNECTIVITY_TOLERANCE_MM,
        ):
            matches.append(sheet)
    return matches[0] if len(matches) == 1 else None


def _to_plan_points(
    points_mm: list[tuple[float, float]],
    *,
    sheet: dict[str, Any],
    trim_mm: float,
) -> list[tuple[float, float]]:
    offset_x = _num(sheet["offset_x_mm"])
    offset_y = _num(sheet["offset_y_mm"])
    full_height = _num(sheet["full_height_mm"])
    return [
        (
            (x - offset_x - trim_mm) / 10.0,
            (full_height - trim_mm - (y - offset_y)) / 10.0,
        )
        for x, y in points_mm
    ]


def _validated_cut_candidates(contours: list[dict[str, object]]) -> tuple[ContourCandidate, ...]:
    issues: list[DxfValidationIssue] = []
    candidates: list[ContourCandidate] = []
    for contour_no, contour in enumerate(contours, start=1):
        raw_points = contour.get("points") or []
        source_layer = str(contour.get("layer") or CUT_PATH_LAYER)
        if contour.get("branched"):
            issues.append(
                issue(
                    CUT_BRANCHED,
                    CATEGORY_CONTOUR,
                    target=contour_target(contour_no, layer=source_layer),
                    params={"outline_layer": source_layer},
                )
            )
            continue
        if not contour.get("closed"):
            issues.append(
                issue(
                    CUT_OPEN,
                    CATEGORY_CONTOUR,
                    target=contour_target(contour_no, layer=source_layer),
                    params={"outline_layer": source_layer},
                )
            )
            continue
        points_mm = simplify_polygon(raw_points, GEOMETRY_TOLERANCE_MM)
        geometry_errors = validate_polygon(points_mm, GEOMETRY_TOLERANCE_MM)
        if "self_intersection" in geometry_errors:
            issues.append(
                issue(
                    CUT_SELF_INTERSECTION,
                    CATEGORY_CONTOUR,
                    target=contour_target(contour_no, layer=source_layer),
                    params={"outline_layer": source_layer},
                )
            )
            continue
        if geometry_errors:
            issues.append(
                issue(
                    CUT_INVALID_GEOMETRY,
                    CATEGORY_CONTOUR,
                    target=contour_target(contour_no, layer=source_layer),
                    params={
                        "geometry_errors": list(geometry_errors),
                        "outline_layer": source_layer,
                    },
                )
            )
            continue
        candidates.append(ContourCandidate(key=contour_no, polygon=tuple(points_mm)))
    if issues:
        raise DxfImportError(issues=issues)
    return tuple(candidates)


def _contour_addon_signatures(
    candidates: Sequence[ContourCandidate],
    overlays: Sequence[Any],
) -> dict[int, frozenset[str]]:
    """Bind add-on paths to the innermost containing cut contour.

    A path that is not inside exactly one contour is ignored here. Overlay
    validation still rejects a path that spans hosts.
    """

    buckets: dict[int, set[str]] = {}
    for overlay in overlays:
        path = list(getattr(overlay, "path", ()) or ())
        if not path:
            continue
        sample = path[len(path) // 2]
        owners = [
            contour
            for contour in candidates
            if point_in_polygon(sample, contour.polygon, GEOMETRY_TOLERANCE_MM)
        ]
        tight = [
            owner
            for owner in owners
            if not any(
                other.key != owner.key
                and polygon_strictly_contains_polygon(
                    owner.polygon,
                    other.polygon,
                    tolerance=GEOMETRY_TOLERANCE_MM,
                )
                for other in owners
            )
        ]
        if len(tight) != 1:
            continue
        buckets.setdefault(tight[0].key, set()).add(str(getattr(overlay, "kind", "") or ""))
    return {key: overlay_signature(kinds) for key, kinds in buckets.items()}


def _opening_accepts_cutter(
    outer: Sequence[Sequence[float]],
    hole: Sequence[Sequence[float]],
    radius_mm: float,
) -> bool:
    ring = internal_center_ring(outer, hole, radius_mm)
    if ring is None:
        return False
    if radius_mm <= GEOMETRY_TOLERANCE_MM:
        return True
    if validate_polygon(ring, GEOMETRY_TOLERANCE_MM):
        return False
    if not polygon_strictly_contains_polygon(
        hole,
        ring,
        tolerance=GEOMETRY_TOLERANCE_MM,
    ):
        return False
    # The cutter disk must stay inside the opening. A ring that is merely
    # inside a hole narrower than the kerf still cuts through the finished edge.
    clearance = polygon_distance(hole, ring, tolerance=GEOMETRY_TOLERANCE_MM)
    return clearance + GEOMETRY_TOLERANCE_MM >= radius_mm


def _opening_manufacturing_issues(
    pieces: Sequence[dict[str, Any]],
    kerf_mm: float,
) -> list[DxfValidationIssue]:
    radius = max(0.0, float(kerf_mm or 0.0)) / 2.0
    issues: list[DxfValidationIssue] = []
    for piece in pieces:
        holes = piece.get("_holes_mm") or ()
        if str(piece.get("piece_type") or "") == "Regular" and holes:
            issues.append(
                issue(
                    REGULAR_OPENING_UNEXPECTED,
                    CATEGORY_TOPOLOGY,
                    target=DxfIssueTarget(kind="order"),
                    params={"identity_unproven": True, "opening_count": len(holes)},
                )
            )
            continue
        outer = piece.get("_outline_mm") or ()
        for hole in holes:
            if _opening_accepts_cutter(outer, hole, radius):
                continue
            issues.append(
                issue(
                    OPENING_UNMANUFACTURABLE,
                    CATEGORY_TOPOLOGY,
                    target=piece_target(
                        source_piece_no=piece.get("source_piece_no"),
                        copy_no=piece.get("copy_no"),
                    ),
                    params={"kerf_mm": float(kerf_mm or 0.0)},
                )
            )
            break
    return issues


def _resolve_cut_topology(
    contours: list[dict[str, object]],
    order: Any,
    overlays: Sequence[Any] = (),
) -> ResolvedTopology:
    candidates = _validated_cut_candidates(contours)
    outline_layer = _known_outline_layer(contours)
    try:
        return resolve_contour_ownership(
            candidates,
            _expected_topology_evidence(order),
            dimension_tolerance=DIMENSION_TOLERANCE_MM,
            geometry_tolerance=GEOMETRY_TOLERANCE_MM,
            contour_signatures=_contour_addon_signatures(candidates, overlays),
        )
    except DxfTopologyError as exc:
        if exc.code == "EXPECTED_PIECE_MISMATCH":
            raise DxfImportError(
                issues=[
                    _expected_piece_mismatch_issue(
                        exc,
                        candidates=candidates,
                        order=order,
                        kerf_mm=max(0.0, flt(order.kerf_mm)),
                        outline_layer=outline_layer,
                    )
                ]
            ) from exc
        if exc.code in {
            "AMBIGUOUS_CONTOUR_OWNERSHIP",
            "UNRESOLVED_CONTOUR_OWNERSHIP",
        }:
            # Independent roots are cut paths by topology evidence. When there
            # are more roots than required copies, report their size residuals;
            # nested candidates stay excluded because their ownership is unclear.
            root_inventory = _inventory_mismatch_params(
                candidates, order, include_ambiguous_nested=False
            )
            if root_inventory["actual_count"] > root_inventory["expected_count"]:
                raise DxfImportError(
                    issues=[
                        _expected_piece_mismatch_issue(
                            exc,
                            candidates=candidates,
                            order=order,
                            kerf_mm=max(0.0, flt(order.kerf_mm)),
                            include_ambiguous_nested=False,
                            outline_layer=outline_layer,
                        )
                    ]
                ) from exc
        raise DxfImportError(
            issues=_topology_error_issues(
                exc,
                kerf_mm=max(0.0, flt(order.kerf_mm)),
                order=order,
            )
        ) from exc


def _same_undirected_ring(
    left: Sequence[tuple[float, float]],
    right: Sequence[tuple[float, float]],
    tolerance: float,
) -> bool:
    def edges(points: Sequence[tuple[float, float]]) -> list[tuple[tuple[float, float], tuple[float, float]]]:
        ring = list(points)
        if len(ring) > 1 and math.dist(ring[0], ring[-1]) <= tolerance:
            ring = ring[:-1]
        return [
            (ring[index], ring[(index + 1) % len(ring)])
            for index in range(len(ring))
        ]

    left_edges = edges(left)
    right_edges = edges(right)
    if len(left_edges) != len(right_edges) or len(left_edges) < 3:
        return False
    unused = set(range(len(right_edges)))
    for start, end in left_edges:
        match = next(
            (
                index
                for index in unused
                if (
                    math.dist(start, right_edges[index][0]) <= tolerance
                    and math.dist(end, right_edges[index][1]) <= tolerance
                )
                or (
                    math.dist(start, right_edges[index][1]) <= tolerance
                    and math.dist(end, right_edges[index][0]) <= tolerance
                )
            ),
            None,
        )
        if match is None:
            return False
        unused.remove(match)
    return not unused


def _extract_pieces(
    topology: ResolvedTopology,
    *,
    sheets: list[dict[str, Any]],
    trim_mm: float,
    usable_width_cm: float,
    usable_length_cm: float,
    directed_rings_mm: Sequence[Sequence[tuple[float, float]]] | None = None,
) -> list[dict[str, Any]]:
    issues: list[DxfValidationIssue] = []
    pieces: list[dict[str, Any]] = []
    for piece_no, part in enumerate(topology.parts, start=1):
        points_mm = list(part.geometry.outer)
        target_sheet = _sheet_for_piece(points_mm, sheets)
        if target_sheet is None:
            issues.append(
                issue(
                    PIECE_OUTSIDE_SHEET,
                    CATEGORY_LAYOUT,
                    target=contour_target(piece_no, layer=SHEET_OUTLINE_LAYER),
                    params={"identity_unproven": True, "trim_mm": trim_mm},
                )
            )
            continue
        plan_points = _to_plan_points(points_mm, sheet=target_sheet, trim_mm=trim_mm)
        if not polygon_inside_rect(
            plan_points,
            min_x=0.0,
            min_y=0.0,
            max_x=usable_width_cm,
            max_y=usable_length_cm,
            tolerance=0.01,
        ):
            issues.append(
                issue(
                    PIECE_OUTSIDE_SHEET,
                    CATEGORY_LAYOUT,
                    target=contour_target(piece_no),
                    params={"identity_unproven": True, "trim_mm": trim_mm},
                )
            )
            continue

        holes_mm = [list(hole) for hole in part.geometry.holes]
        holes_cm = [
            _to_plan_points(hole, sheet=target_sheet, trim_mm=trim_mm)
            for hole in holes_mm
        ]
        min_x, min_y, max_x, max_y = bbox(plan_points)
        piece = {
            "id": piece_no,
            "x": min_x,
            "y": min_y,
            "w": max_x - min_x,
            "h": max_y - min_y,
            "piece_type": "Regular" if is_axis_aligned_rectangle(points_mm, GEOMETRY_TOLERANCE_MM) else "Special",
            "_outline_mm": points_mm,
            "_holes_mm": holes_mm,
            "_outline_cm": plan_points,
            "_holes_cm": holes_cm,
            "_sheet_no": target_sheet["sheet_no"],
            "_expected_piece_index": part.expected_piece_index,
        }
        material_area_mm2 = polygon_area(points_mm) - sum(
            polygon_area(hole) for hole in holes_mm
        )
        piece["_material_area_m2"] = max(0.0, material_area_mm2) / 1_000_000.0
        for ring in directed_rings_mm or ():
            ring_points = [(float(point[0]), float(point[1])) for point in ring]
            if not _same_undirected_ring(points_mm, ring_points, CONNECTIVITY_TOLERANCE_MM):
                continue
            piece["_directed_outline_cm"] = _to_plan_points(
                ring_points,
                sheet=target_sheet,
                trim_mm=trim_mm,
            )
            break
        pieces.append(piece)
        target_sheet["pieces"].append(piece)
    if issues:
        raise DxfImportError(issues=issues)
    return pieces


def _piece_material_geometry(piece: dict[str, Any], *, units: str) -> PartGeometry:
    outer_key = f"_outline_{units}"
    holes_key = f"_holes_{units}"
    return PartGeometry(
        outer=tuple(tuple(point) for point in piece.get(outer_key) or ()),
        holes=tuple(
            tuple(tuple(point) for point in hole)
            for hole in (piece.get(holes_key) or ())
        ),
    )


def _validate_piece_spacing(pieces: list[dict[str, Any]], *, kerf_mm: float) -> None:
    by_sheet: dict[int, list[dict[str, Any]]] = {}
    for piece in pieces:
        by_sheet.setdefault(int(piece["_sheet_no"]), []).append(piece)
    for sheet_no, sheet_pieces in by_sheet.items():
        placed = tuple(
            PlacedPartGeometry(
                key=int(piece["id"]),
                geometry=_piece_material_geometry(piece, units="mm"),
            )
            for piece in sheet_pieces
        )
        try:
            validate_material_layout(
                placed,
                required_clearance=max(0.0, kerf_mm),
                geometry_tolerance=GEOMETRY_TOLERANCE_MM,
                numeric_tolerance=KERF_NUMERIC_TOLERANCE_MM,
            )
        except DxfTopologyError as exc:
            raise DxfImportError(
                issues=[
                    topology_error_to_issue(
                        exc,
                        kerf_mm=kerf_mm,
                        pair_identity_proven=False,
                        sheet_no=sheet_no,
                        geometry_unit_mm=1.0,
                    )
                ]
            ) from exc


def _collect_extra_overlay_candidates(rows: list[dict[str, Any]]) -> tuple[ExtraOverlayCandidate, ...]:
    issues: list[DxfValidationIssue] = []
    candidates: list[ExtraOverlayCandidate] = []
    next_key = 1
    for kind, layer_name in EXTRA_OVERLAY_LAYER_BY_KIND.items():
        source_paths, source_errors = _overlay_source_paths(rows, layer_name)
        for message in source_errors:
            issues.append(
                issue(
                    OVERLAY_INVALID_PATH,
                    CATEGORY_OVERLAY,
                    target=layer_target(layer_name),
                    params={"layer": layer_name, "overlay_kind": kind, "message": message},
                )
            )
        for contour_no, (raw_points, closed_flag) in enumerate(
            source_paths,
            start=1,
        ):
            points_mm = dedupe_overlay_points(
                raw_points,
                tolerance=GEOMETRY_TOLERANCE_MM,
            )
            if len(points_mm) < 2:
                issues.append(
                    issue(
                        OVERLAY_INVALID_PATH,
                        CATEGORY_OVERLAY,
                        target=DxfIssueTarget(
                            kind="overlay",
                            layer=layer_name,
                            contour_no=contour_no,
                        ),
                        params={"layer": layer_name, "overlay_kind": kind},
                    )
                )
                continue
            closed = bool(closed_flag) and len(points_mm) >= 3
            points_mm = dedupe_overlay_points(
                points_mm,
                tolerance=GEOMETRY_TOLERANCE_MM,
                closed=closed,
            )
            closed = closed and len(points_mm) >= 3
            candidates.append(
                ExtraOverlayCandidate(
                    key=next_key,
                    kind=kind,
                    layer=extra_overlay_layer_for_kind(kind),
                    path=points_mm,
                    closed=closed,
                )
            )
            next_key += 1
    if issues:
        raise DxfImportError(issues=issues)
    return tuple(candidates)


_LINER_ISSUE_BY_CODE = {
    "liner_offset_mismatch": LINER_OFFSET_MISMATCH,
    "liner_width_mismatch": LINER_WIDTH_MISMATCH,
    "liner_side_mismatch": LINER_SIDE_MISMATCH,
    "liner_shape_mismatch": LINER_SHAPE_MISMATCH,
    "liner_width_not_measurable": LINER_WIDTH_NOT_MEASURABLE,
}


def liner_geometry_issue(
    measurement,
    *,
    source_piece_no: int,
    copy_no: int,
    piece_type: str,
    overlay_kind: str = "liner",
):
    return _liner_issue(
        measurement,
        source_piece_no=source_piece_no,
        copy_no=copy_no,
        piece_type=piece_type,
        overlay_kind=overlay_kind,
    )


def _liner_issue(
    measurement,
    *,
    source_piece_no: int,
    copy_no: int,
    piece_type: str,
    overlay_kind: str = "liner",
):
    if measurement.ok:
        return None
    params = {
        "property_code": measurement.property_code,
        "expected": measurement.expected,
        "measured": measurement.measured,
        "reason_code": measurement.reason_code,
        "piece_type": piece_type,
    }
    if overlay_kind and overlay_kind != "liner":
        params["overlay_kind"] = overlay_kind
    return issue(
        _LINER_ISSUE_BY_CODE[measurement.code],
        CATEGORY_OVERLAY,
        target=piece_target(source_piece_no=source_piece_no, copy_no=copy_no),
        params=params,
    )


def _regular_overlay_params(piece: dict[str, Any], kind: str) -> dict[str, Any]:
    spec = (piece.get("_machining") or {}).get(kind) or {}
    if kind == "liner":
        liners = tuple(spec.get("liners") or ())
        return {
            "enabled": "liner" in tuple(piece.get("_extra_selected_codes") or ()),
            "side": str(piece.get("_liner_side") or spec.get("side") or ""),
            "offset_cm": _num(piece.get("_liner_offset_cm", spec.get("offset_cm"))),
            "width_cm": _num(piece.get("_liner_width_cm", spec.get("width_cm"))),
            "start_cm": piece.get("_liner_start_cm", spec.get("start_cm")),
            "length_cm": piece.get("_liner_length_cm", spec.get("length_cm")),
            "liners": liners,
        }
    return {
        "enabled": kind in tuple(piece.get("_extra_selected_codes") or ()),
        "side": str(spec.get("side") or ""),
        "offset_cm": _num(spec.get("offset_cm")),
        "width_cm": _num(spec.get("width_cm")),
        "start_cm": spec.get("start_cm"),
        "length_cm": spec.get("length_cm"),
        "liners": (),
    }


def _regular_liner_issue(
    piece: dict[str, Any],
    items,
    sheet: dict[str, Any],
    trim_mm: float,
    cutter_diameter_mm: float | None = None,
    kind: str = "liner",
):
    """Geometric machining check for a rectangular door once its 0/90 orientation is known."""

    piece_type = str(piece.get("piece_type") or "Regular")
    if piece_type != "Regular":
        return None
    params = _regular_overlay_params(piece, kind)
    side = params["side"]
    offset_cm = params["offset_cm"]
    width_cm = params["width_cm"]
    if not liner_parameters_active(
        enabled=params["enabled"],
        side=side,
        offset_cm=offset_cm,
        width_cm=width_cm,
    ):
        return None
    marks = [item for item in items if item.kind == kind]
    liner_specs = tuple(params.get("liners") or ())
    if kind != "liner" and len(marks) != 1:
        return None
    if kind == "liner" and not marks:
        return None
    outline = tuple((point[0] * 10.0, point[1] * 10.0) for point in piece.get("_outline_cm") or ())
    if len(outline) < 3:
        return None
    width_mm = _num(piece.get("original_w")) * 10.0
    height_mm = _num(piece.get("original_h")) * 10.0
    quarter_turns = 1 if piece.get("rotated") else 0
    liner_piece = LinerPiece(piece_type, _num(piece.get("original_w")), _num(piece.get("original_h")))
    trim = max(0.0, float(trim_mm or 0.0))
    canonical_paths = []
    for mark in marks:
        path_cm = _to_plan_points(list(mark.path), sheet=sheet, trim_mm=trim_mm)
        local = localize_path(tuple((point[0] * 10.0, point[1] * 10.0) for point in path_cm), outline)
        canonical_paths.append(
            canonical_path(
                local,
                mirrored=False,
                quarter_turns=quarter_turns,
                width_mm=width_mm,
                height_mm=height_mm,
            )
        )
    frame_obstacles = obstacles_in_toolpath_frame(
        sheet.get("pieces") or (),
        piece,
        outline,
        mirrored=False,
        quarter_turns=quarter_turns,
        width_mm=width_mm,
        height_mm=height_mm,
    ) or None
    if kind == "liner" and (len(liner_specs) > 1 or len(canonical_paths) != 1):
        specs = liner_specs or (
            {
                "side": side,
                "offset_cm": offset_cm,
                "start_cm": params["start_cm"],
                "length_cm": params["length_cm"],
            },
        )
        measurement = compare_liner_set_paths(
            canonical_paths,
            liner_piece,
            specs,
            width_cm,
            cutter_diameter_mm,
            obstacles=frame_obstacles,
        )
    else:
        try:
            start_sawn, end_sawn = sawn_liner_ends(
                liner_piece,
                side,
                origin_mm=(_num(piece.get("x")) * 10.0, _num(piece.get("y")) * 10.0),
                mirrored=False,
                quarter_turns=quarter_turns,
                board=(
                    -trim,
                    -trim,
                    _num(sheet.get("full_width_mm")) - trim,
                    _num(sheet.get("full_height_mm")) - trim,
                ),
                start_cm=params["start_cm"],
                length_cm=params["length_cm"],
            )
        except LinerGeometryError:
            start_sawn, end_sawn = None, None
        measurement = compare_overlay_path(
            canonical_paths[0],
            liner_piece,
            kind,
            side,
            offset_cm,
            width_cm,
            cutter_diameter_mm,
            params["start_cm"],
            params["length_cm"],
            start_sawn=start_sawn,
            end_sawn=end_sawn,
            obstacles=frame_obstacles,
        )
    return _liner_issue(
        measurement,
        source_piece_no=int(piece.get("source_piece_no") or 0),
        copy_no=int(piece.get("copy_no") or 1),
        piece_type=piece_type,
        overlay_kind=kind,
    )


def _import_tool_diameters(order: Any) -> tuple[float | None, dict[str, float | None]]:
    """Assignment uses the largest tool. Each layer is measured with its own."""

    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
        LAYER_FIELDS,
        diameters_for_record,
    )

    resolved = diameters_for_record(order, kerf_mm=flt(getattr(order, "kerf_mm", 0)))
    largest = max(resolved["kerf_mm"], *(resolved[field] for _kind, field in LAYER_FIELDS))
    kind_diameters = {
        kind: resolved[kind] if resolved[kind] > 0 else None
        for kind, _field in LAYER_FIELDS
    }
    return (largest if largest > 0 else None), kind_diameters


def _regular_machining_issues(
    piece: dict[str, Any],
    items,
    sheet: dict[str, Any],
    trim_mm: float,
    cutter_diameter_mm: float | None = None,
    cutter_diameters_mm: dict[str, float | None] | None = None,
):
    issues = []
    for addon in MACHINING_ADDONS:
        if cutter_diameters_mm is not None:
            diameter = cutter_diameters_mm.get(addon.kind)
        else:
            diameter = cutter_diameter_mm
        found = _regular_liner_issue(
            piece,
            items,
            sheet,
            trim_mm,
            diameter,
            addon.kind,
        )
        if found is not None:
            issues.append(found)
    return issues


def _attach_extra_overlays(
    pieces: list[dict[str, Any]],
    *,
    overlays: Sequence[ExtraOverlayCandidate],
    sheets: list[dict[str, Any]],
    trim_mm: float,
    cutter_diameter_mm: float | None = None,
    validate_regular_machining: bool = True,
    cutter_diameters_mm: dict[str, float | None] | None = None,
) -> None:
    hosts = tuple(
        ExtraOverlayHost(
            key=int(piece["id"]),
            piece_type=str(piece.get("piece_type") or "Regular"),
            polygon=tuple(tuple(point) for point in piece.get("_outline_mm") or ()),
            selected_codes=tuple(piece.get("_extra_selected_codes") or ()),
            label=str(piece.get("label") or piece["id"]),
            width_cm=_num(piece.get("w")) if piece.get("w") not in (None, "") else None,
            length_cm=_num(piece.get("h")) if piece.get("h") not in (None, "") else None,
            source_piece_no=(
                int(piece["source_piece_no"])
                if piece.get("source_piece_no") not in (None, "")
                else None
            ),
            copy_no=(
                int(piece["copy_no"])
                if piece.get("copy_no") not in (None, "")
                else None
            ),
        )
        for piece in pieces
    )
    if not overlays and not any(
        code in EXTRA_OVERLAY_LAYER_BY_KIND
        for host in hosts
        for code in host.selected_codes
    ):
        return
    try:
        assigned = assign_extra_overlays(
            overlays,
            hosts,
            tolerance=GEOMETRY_TOLERANCE_MM,
            host_margin=OVERLAY_HOST_MARGIN_MM,
            cutter_radius_mm=(float(cutter_diameter_mm or 0.0) / 2.0),
            cutter_radii_mm=_overlay_radii_from_diameters(cutter_diameters_mm),
        )
    except ExtraOverlayError as exc:
        raise DxfImportError(issues=_overlay_issues(exc)) from exc

    sheets_by_no = {int(sheet["sheet_no"]): sheet for sheet in sheets}
    grouped: dict[int, list] = {}
    for item in assigned:
        grouped.setdefault(int(item.host_key), []).append(item)
    # Strict imports validate machining only after persisted dimensions and
    # piece identity have been proved, so 180° and 270° are not guessed here.
    # Standalone legacy callers retain their original early check.
    if validate_regular_machining:
        liner_issues = []
        for piece in pieces:
            sheet = sheets_by_no.get(int(piece["_sheet_no"]))
            if sheet is None:
                continue
            liner_issues.extend(
                _regular_machining_issues(
                    piece,
                    grouped.get(int(piece["id"])) or [],
                    sheet,
                    trim_mm,
                    cutter_diameter_mm,
                    cutter_diameters_mm,
                )
            )
        if liner_issues:
            raise DxfImportError(issues=liner_issues)
    for piece in pieces:
        items = grouped.get(int(piece["id"])) or []
        if not items:
            continue
        sheet = sheets_by_no[int(piece["_sheet_no"])]
        piece["overlays"] = [
            {
                "kind": item.kind,
                "layer": item.layer,
                "geometry": serialize_overlay_geometry_from_cm(
                    tuple(
                        _to_plan_points(
                            list(item.path),
                            sheet=sheet,
                            trim_mm=trim_mm,
                        )
                    ),
                    closed=item.closed,
                ),
            }
            for item in items
        ]


def _sheet_for_point(
    point: tuple[float, float],
    sheets: list[dict[str, Any]],
) -> dict[str, Any] | None:
    matches: list[dict[str, Any]] = []
    x, y = point
    for sheet in sheets:
        min_x = _num(sheet["offset_x_mm"])
        min_y = _num(sheet["offset_y_mm"])
        max_x = min_x + _num(sheet["full_width_mm"])
        max_y = min_y + _num(sheet["full_height_mm"])
        if (
            min_x - GEOMETRY_TOLERANCE_MM <= x <= max_x + GEOMETRY_TOLERANCE_MM
            and min_y - GEOMETRY_TOLERANCE_MM <= y <= max_y + GEOMETRY_TOLERANCE_MM
        ):
            matches.append(sheet)
    return matches[0] if len(matches) == 1 else None


def _attach_text_labels(
    sheets: list[dict[str, Any]],
    *,
    annotations: Sequence[dict[str, Any]],
    trim_mm: float,
) -> None:
    grouped: dict[int, list[dict[str, Any]]] = {
        int(sheet["sheet_no"]): [] for sheet in sheets
    }
    for item in annotations:
        if not matches_text_label_layer(item.get("layer")):
            continue
        content = str(item.get("text") or "").strip()
        if not content:
            continue
        try:
            point = (float(item["x"]), float(item["y"]))
            height_mm = float(item.get("height") or 0)
            rotation_deg = float(item.get("rotation") or 0)
        except (TypeError, ValueError, KeyError):
            continue
        host = _sheet_for_point(point, sheets)
        if host is None:
            continue
        plan_cm = _to_plan_points([point], sheet=host, trim_mm=trim_mm)[0]
        grouped[int(host["sheet_no"])].append(
            serialize_text_label(
                text=content,
                x_mm=plan_cm[0] * 10.0,
                y_mm=plan_cm[1] * 10.0,
                height_mm=height_mm,
                rotation_deg=rotation_deg,
            )
        )
    for sheet in sheets:
        labels = grouped.get(int(sheet["sheet_no"])) or []
        if labels:
            sheet["text_labels"] = labels


def _public_piece(piece: dict[str, Any]) -> dict[str, Any]:
    public_piece = {key: value for key, value in piece.items() if not key.startswith("_")}
    geometry = serialize_geometry_from_cm(_piece_material_geometry(piece, units="cm"))
    if piece.get("_manufacturing_usable"):
        from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
            manufacturing_payload,
        )

        stored = manufacturing_payload(piece["_manufacturing_usable"])
        if stored is not None:
            geometry["manufacturing"] = stored
    public_piece["geometry"] = geometry
    directed = piece.get("_directed_outline_cm")
    if isinstance(directed, list) and len(directed) >= 3:
        # Import-only orientation evidence. Strict validation removes it before
        # the uploaded snapshot can be stored.
        public_piece["directed_contour_mm"] = [
            [float(point[0]) * 10.0, float(point[1]) * 10.0]
            for point in directed
        ]
    return public_piece


def _expected_saw_center_segments(
    pieces: Sequence[dict[str, Any]],
    sheets: Sequence[dict[str, Any]],
    *,
    kerf_mm: float,
) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    """Saw centers from finished DXF outlines in absolute file coordinates."""

    radius = max(0.0, float(kerf_mm or 0.0)) / 2.0
    by_sheet: dict[int, list[dict[str, Any]]] = {}
    for piece in pieces:
        sheet_no = int(piece.get("_sheet_no") or 0)
        by_sheet.setdefault(sheet_no, []).append(piece)
    expected: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for sheet in sheets:
        sheet_no = int(sheet.get("sheet_no") or 0)
        shapes = []
        for piece in by_sheet.get(sheet_no) or []:
            outer = tuple(
                (float(point[0]), float(point[1]))
                for point in (piece.get("_outline_mm") or ())
            )
            if len(outer) < 3:
                continue
            holes = tuple(
                tuple((float(point[0]), float(point[1])) for point in hole)
                for hole in (piece.get("_holes_mm") or ())
                if len(hole or ()) >= 3
            )
            shapes.append((outer, holes))
        if not shapes:
            continue
        min_x = float(sheet.get("offset_x_mm") or 0.0)
        min_y = float(sheet.get("offset_y_mm") or 0.0)
        board = (
            min_x,
            min_y,
            min_x + float(sheet.get("full_width_mm") or 0.0),
            min_y + float(sheet.get("full_height_mm") or 0.0),
        )
        expected.extend(cutter_center_segments(shapes, radius, board=board))
    return expected


def _curve_matches_ring(segments: Sequence[dict[str, Any]], ring: Sequence[tuple[float, float]]) -> bool:
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import sample_loop

    samples = sample_loop(list(segments), closed=True)
    polygon = [(float(point[0]), float(point[1])) for point in ring]
    if len(samples) < 3 or len(polygon) < 3:
        return False
    limit = GEOMETRY_TOLERANCE_MM + 1e-6
    if any(point_to_polygon_distance(point, polygon) > limit for point in samples):
        return False
    return all(point_to_polygon_distance(tuple(point), samples) <= limit for point in polygon)


def _attach_manufacturing_curves(
    pieces: list[dict[str, Any]],
    curves: Sequence[dict[str, Any]],
    sheets: Sequence[dict[str, Any]],
    *,
    trim_mm: float,
) -> None:
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
        loops_have_curves,
        map_loops,
    )

    sheets_by_no = {int(sheet["sheet_no"]): sheet for sheet in sheets}
    geometry_curves = [
        curve
        for curve in curves
        if str(curve.get("layer") or "").upper() == GEOMETRY_LAYER and curve.get("segments")
    ]
    for piece in pieces:
        sheet = sheets_by_no.get(int(piece.get("_sheet_no") or 0))
        if sheet is None:
            continue
        matched: list[dict[str, Any]] = []
        file_loops: list[dict[str, Any]] = []
        rings = [("outer", piece.get("_outline_mm") or ())]
        rings.extend(("hole", hole) for hole in piece.get("_holes_mm") or ())
        for curve in geometry_curves:
            role = next(
                (
                    name
                    for name, ring in rings
                    if _curve_matches_ring(curve["segments"], ring)
                ),
                None,
            )
            if role is None:
                continue

            def mapper(point: tuple[float, float], host: dict[str, Any] = sheet) -> tuple[float, float]:
                planned = _to_plan_points([point], sheet=host, trim_mm=trim_mm)[0]
                return (planned[0] * 10.0, planned[1] * 10.0)

            matched.extend(
                map_loops(
                    [{"role": role, "closed": True, "segments": list(curve["segments"])}],
                    mapper,
                    reflection=True,
                )
            )
            file_loops.append(
                {"role": role, "closed": True, "segments": list(curve["segments"])}
            )
        if matched and loops_have_curves(matched):
            piece["_manufacturing_usable"] = matched
            piece["_manufacturing_file"] = file_loops




def _observed_curve_loops(
    rows: Sequence[dict[str, Any]],
    curves: Sequence[dict[str, Any]],
) -> list[dict[str, Any]]:
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import line_segment

    by_entity = {
        int(curve["entity_id"]): curve
        for curve in curves
        if str(curve.get("layer") or "").upper() == CUT_PATH_LAYER and curve.get("segments")
    }
    grouped: dict[int, list[dict[str, Any]]] = {}
    for row in _overlay_rows_for_layer(list(rows), CUT_PATH_LAYER):
        grouped.setdefault(int(row["entity_id"]), []).append(row)
    loops = []
    for entity_id, segments in grouped.items():
        curve = by_entity.get(entity_id)
        if curve is not None:
            loops.append(
                {
                    "closed": bool(curve.get("closed")),
                    "segments": list(curve["segments"]),
                    "role": "outer",
                }
            )
            continue
        points = [tuple(segments[0]["start"])]
        for segment in segments:
            points.append(tuple(segment["end"]))
        closed = bool(segments[0].get("closed"))
        primitive = [
            line_segment(points[index], points[index + 1])
            for index in range(len(points) - 1)
        ]
        loops.append({"closed": closed, "segments": primitive, "role": "outer"})
    return loops


def _classify_modern_saw_centers(
    rows: list[dict[str, Any]],
    pieces: Sequence[dict[str, Any]],
    sheets: Sequence[dict[str, Any]],
    *,
    kerf_mm: float,
    geometry_format: bool,
    curves: Sequence[dict[str, Any]] | None = None,
) -> str:
    """Return snapshot status for modern GEOMETRY files; legacy stays Legacy."""

    if not geometry_format:
        return "Legacy"
    curved = [piece for piece in pieces if piece.get("_manufacturing_file")]
    if curved:
        from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
            SAW_CURVE_ABSENT,
            SAW_CURVE_INVALID,
            SAW_CURVE_MATCH,
            classify_curve_centers,
        )

        radius = max(0.0, float(kerf_mm or 0.0)) / 2.0
        shapes = []
        material = []
        for piece in pieces:
            outer = tuple((float(point[0]), float(point[1])) for point in (piece.get("_outline_mm") or ()))
            holes = tuple(
                tuple((float(point[0]), float(point[1])) for point in hole)
                for hole in (piece.get("_holes_mm") or ())
                if len(hole or ()) >= 3
            )
            if len(outer) < 3:
                continue
            material.append((outer, holes))
            file_loops = list(piece.get("_manufacturing_file") or [])
            outer_loop = next((item["segments"] for item in file_loops if item.get("role") == "outer"), [])
            hole_loops = [item["segments"] for item in file_loops if item.get("role") == "hole"]
            while len(hole_loops) < len(holes):
                hole_loops.append([])
            shapes.append((outer, holes, [outer_loop, *hole_loops[: len(holes)]]))
        try:
            expected = _paths_to_loops(cutter_center_from_manufacturing(shapes, radius))
        except CutterCenterGeometryError as exc:
            raise DxfImportError(
                issues=[issue(SAW_CENTER_INVALID, CATEGORY_LAYOUT, target=layer_target(CUT_PATH_LAYER))]
            ) from exc
        observed = _observed_curve_loops(rows, curves or [])
        classification = classify_curve_centers(observed, expected, material)
        if classification == SAW_CURVE_INVALID:
            raise DxfImportError(
                issues=[
                    issue(
                        SAW_CENTER_INVALID,
                        CATEGORY_LAYOUT,
                        target=layer_target(CUT_PATH_LAYER),
                        params={
                            "observed_count": len(observed),
                            "expected_count": len(expected),
                        },
                    )
                ]
            )
        if classification == SAW_CURVE_MATCH:
            return "Present"
        if classification == SAW_CURVE_ABSENT:
            return "Absent"
        return "Absent"
    observed = _segments_for_layer(rows, CUT_PATH_LAYER)
    expected = _expected_saw_center_segments(pieces, sheets, kerf_mm=kerf_mm)
    classification = classify_saw_center_segments(observed, expected)
    if classification == SAW_CENTER_CLASS_INVALID:
        raise DxfImportError(
            issues=[
                issue(
                    SAW_CENTER_INVALID,
                    CATEGORY_LAYOUT,
                    target=layer_target(CUT_PATH_LAYER),
                    params={
                        "observed_count": len(observed),
                        "expected_count": len(expected),
                    },
                )
            ]
        )
    if classification == SAW_CENTER_MATCH:
        return "Present"
    if classification == SAW_CENTER_ABSENT:
        return "Absent"
    return "Absent"


def validate_imported_plan_issues(
    plan: dict[str, Any],
    order: Any,
    *,
    geometry_by_piece_id: dict[int, list[tuple[float, float]]] | None = None,
    topology_by_piece_id: dict[int, PartGeometry] | None = None,
) -> list[DxfValidationIssue]:
    issues: list[DxfValidationIssue] = []
    expected_count = sum(
        physical_cut_quantity(
            cint(row.qty),
            full_door_double=bool(cint(getattr(row, "extra_full_door_double", 0))),
        )
        for row in (order.pieces or [])
    )
    placed_count = sum(len(sheet.get("pieces") or []) for sheet in (plan.get("sheets") or []))
    if placed_count != expected_count:
        issues.append(issue(PIECE_COUNT_MISMATCH, CATEGORY_IDENTITY, target=DxfIssueTarget(kind="order"), params={"actual_count": placed_count, "expected_count": expected_count}))

    kerf_cm = max(0.0, flt(plan.get("kerf_cm")))
    for sheet in plan.get("sheets") or []:
        # A fixed imported layout can have different applied trims per board.
        usable_w = flt(sheet.get("usable_width_cm", plan.get("usable_board_width_cm")))
        usable_h = flt(sheet.get("usable_length_cm", plan.get("usable_board_length_cm")))
        pieces = sheet.get("pieces") or []
        for piece in pieces:
            x, y = flt(piece.get("x")), flt(piece.get("y"))
            w, h = flt(piece.get("w")), flt(piece.get("h"))
            label = piece.get("label") or piece.get("id") or "؟"
            try:
                source_piece_no = int(piece.get("source_piece_no")) if piece.get("source_piece_no") is not None else None
                copy_no = int(piece.get("copy_no")) if piece.get("copy_no") is not None else None
            except (TypeError, ValueError):
                source_piece_no, copy_no = None, None
            contour_no = int(piece.get("id") or 0) or None
            target = (
                piece_target(source_piece_no=source_piece_no, copy_no=copy_no)
                if source_piece_no is not None
                else DxfIssueTarget(kind="contour", contour_no=contour_no, sheet_no=sheet.get("sheet_no"))
            )
            if w <= 0 or h <= 0:
                issues.append(issue(PIECE_INVALID_DIMENSIONS, CATEGORY_DIMENSIONS, target=target, params={"actual_width_cm": w, "actual_height_cm": h}))
            if x < -1e-8 or y < -1e-8 or x + w > usable_w + 1e-8 or y + h > usable_h + 1e-8:
                issues.append(issue(PIECE_OUTSIDE_SHEET, CATEGORY_LAYOUT, target=target, params={"sheet_no": sheet.get("sheet_no")}))

        if topology_by_piece_id is not None:
            placed: list[PlacedPartGeometry] = []
            for piece in pieces:
                piece_id = int(piece.get("id") or 0)
                geometry = topology_by_piece_id.get(piece_id)
                if geometry is None:
                    issues.append(issue(CUT_INVALID_GEOMETRY, CATEGORY_CONTOUR, target=contour_target(piece_id)))
                    continue
                placed.append(PlacedPartGeometry(key=piece.get("label") or piece_id, geometry=geometry))
            if len(placed) == len(pieces):
                try:
                    validate_material_layout(
                        placed,
                        required_clearance=kerf_cm,
                        geometry_tolerance=GEOMETRY_TOLERANCE_MM / 10.0,
                        numeric_tolerance=KERF_NUMERIC_TOLERANCE_MM / 10.0,
                    )
                except DxfTopologyError as exc:
                    source_by_label = {
                        str(piece.get("label") or piece.get("id")): piece.get("source_piece_no")
                        for piece in pieces
                    }
                    pair = None
                    if exc.first_key is not None and exc.second_key is not None:
                        first_no = source_by_label.get(str(exc.first_key))
                        second_no = source_by_label.get(str(exc.second_key))
                        if first_no is not None and second_no is not None and int(first_no) != int(second_no):
                            pair = (int(first_no), int(second_no))
                    issues.append(topology_error_to_issue(exc, kerf_mm=kerf_cm * 10.0, pair_identity_proven=True, pair_source_piece_nos=pair))
            continue

        for index, first in enumerate(pieces):
            first_outline = (geometry_by_piece_id or {}).get(int(first.get("id") or 0))
            if first_outline is None:
                first_outline = [
                    (flt(first.get("x")), flt(first.get("y"))),
                    (flt(first.get("x")) + flt(first.get("w")), flt(first.get("y"))),
                    (flt(first.get("x")) + flt(first.get("w")), flt(first.get("y")) + flt(first.get("h"))),
                    (flt(first.get("x")), flt(first.get("y")) + flt(first.get("h"))),
                ]
            for second in pieces[index + 1 :]:
                second_outline = (geometry_by_piece_id or {}).get(int(second.get("id") or 0))
                if second_outline is None:
                    second_outline = [
                        (flt(second.get("x")), flt(second.get("y"))),
                        (flt(second.get("x")) + flt(second.get("w")), flt(second.get("y"))),
                        (flt(second.get("x")) + flt(second.get("w")), flt(second.get("y")) + flt(second.get("h"))),
                        (flt(second.get("x")), flt(second.get("y")) + flt(second.get("h"))),
                    ]
                if polygons_overlap(first_outline, second_outline, tolerance=1e-6):
                    first_no, second_no = first.get("source_piece_no"), second.get("source_piece_no")
                    pair_proven = first_no is not None and second_no is not None and int(first_no) != int(second_no)
                    pair = pair_target(int(first_no), int(second_no), sheet_no=sheet.get("sheet_no")) if pair_proven else DxfIssueTarget(kind="order")
                    issues.append(issue(MATERIAL_OVERLAP, CATEGORY_LAYOUT, target=pair))
                elif kerf_cm > 0 and polygon_distance(first_outline, second_outline, tolerance=1e-6) + 0.01 < kerf_cm:
                    first_no, second_no = first.get("source_piece_no"), second.get("source_piece_no")
                    pair_proven = first_no is not None and second_no is not None and int(first_no) != int(second_no)
                    pair = pair_target(int(first_no), int(second_no), sheet_no=sheet.get("sheet_no")) if pair_proven else DxfIssueTarget(kind="order")
                    issues.append(issue(KERF_VIOLATION, CATEGORY_LAYOUT, target=pair, params={"kerf_mm": kerf_cm * 10}))
    return issues


def validate_imported_plan(
    plan: dict[str, Any],
    order: Any,
    *,
    geometry_by_piece_id: dict[int, list[tuple[float, float]]] | None = None,
    topology_by_piece_id: dict[int, PartGeometry] | None = None,
) -> dict[str, Any]:
    """Compatibility wrapper retaining the legacy snapshot validation shape."""
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import present_issues_as_strings

    issues = validate_imported_plan_issues(
        plan,
        order,
        geometry_by_piece_id=geometry_by_piece_id,
        topology_by_piece_id=topology_by_piece_id,
    )
    return {"is_valid": not issues, "errors": present_issues_as_strings(issues)}


def _diagnose_layout_failure(
    failure, pieces, order, overlays, sheets, trim_mm, *, validate_regular_machining, outline_layer=None
):
    from almdina_erp.almdina_erp.domain.cutting.layout_diagnostics import (
        MAX_IDENTITY_DIAGNOSTIC_PIECES, MAX_IDENTITY_DIAGNOSTIC_VERTICES, layout_preview,
    )

    identities = {}
    vertex_count = sum(
        len(piece.get("_outline_mm") or ())
        + sum(len(hole) for hole in piece.get("_holes_mm") or ())
        for piece in pieces
    )
    if (len(pieces) <= MAX_IDENTITY_DIAGNOSTIC_PIECES
            and vertex_count <= MAX_IDENTITY_DIAGNOSTIC_VERTICES):
        try:
            detached_pieces, detached_sheets = deepcopy((pieces, sheets))
            labeled = _identify_imported_pieces(
                detached_pieces, order, overlays, detached_sheets, trim_mm,
                validate_regular_machining=validate_regular_machining,
                outline_layer=outline_layer,
            )
            identities = {piece["id"]: piece for piece in labeled}
        except DxfImportError:
            # A separate identity/add-on failure cannot replace the original
            # layout rejection or justify using discovery indexes as door IDs.
            pass
        except Exception:
            # Optional diagnostics must never mask the manufacturing failure.
            # No exception text or request data crosses the public boundary.
            identities = {}
    diagnosed = []
    for item in failure.issues:
        keys = item.target.pair_contour_nos
        if not keys:
            diagnosed.append(item)
            continue
        target = item.target
        first, second = (identities.get(key) for key in keys)
        if first is not None and second is not None:
            target = pair_target(
                first["source_piece_no"], second["source_piece_no"],
                sheet_no=target.sheet_no,
                copy_nos=(first.get("copy_no"), second.get("copy_no")),
            )
        preview = layout_preview(pieces, keys)
        params = {**item.params}
        if preview:
            params["layout_preview"] = preview
        diagnosed.append(replace(item, target=target, params=params))
    return DxfImportError(issues=diagnosed)


def _identify_imported_pieces(
    pieces, order, overlays, sheets, trim_mm, *, validate_regular_machining, outline_layer=None
):
    """Canonical identity/add-on pipeline, shared by import and read-only diagnosis."""
    labeled = _match_pieces_to_order(pieces, order, outline_layer=outline_layer)
    opening_issues = _opening_manufacturing_issues(labeled, max(0.0, flt(order.kerf_mm)))
    if opening_issues:
        raise DxfImportError(issues=opening_issues)
    cutter_diameter_mm, kind_diameters = _import_tool_diameters(order)
    _reconcile_addon_groups(
        labeled,
        order,
        overlays,
        cutter_diameter_mm=cutter_diameter_mm,
        cutter_diameters_mm=kind_diameters,
    )
    _reconcile_addon_groups(
        labeled,
        order,
        overlays,
        cutter_diameter_mm=cutter_diameter_mm,
        piece_type="Regular",
        sheets=sheets,
        trim_mm=trim_mm,
        cutter_diameters_mm=kind_diameters,
    )
    _attach_extra_overlays(
        labeled,
        overlays=overlays,
        sheets=sheets,
        trim_mm=trim_mm,
        cutter_diameter_mm=cutter_diameter_mm,
        cutter_diameters_mm=kind_diameters,
        validate_regular_machining=validate_regular_machining,
    )
    return labeled


def parse_production_dxf(
    file_url: str, order: Any, *, validate_regular_machining: bool = True
) -> dict[str, Any]:
    """Parse production DXF; strict callers own the final machining check."""
    if not file_url:
        raise DxfImportError(issues=[issue(FILE_REQUIRED, CATEGORY_FILE, target=file_target())])

    file_path = frappe.get_site_path("public", file_url.lstrip("/"))
    if not os.path.exists(file_path):
        file_path = frappe.get_site_path(file_url.lstrip("/"))
    if not os.path.exists(file_path):
        raise DxfImportError(issues=[issue(FILE_MISSING, CATEGORY_FILE, target=file_target())])

    rows, diagnostics, annotations, curves = _read_normalized_geometry(file_path)
    trim_mm = max(0.0, flt(order.trim_margin_mm))
    full_board_width_cm = flt(order.board_width_cm) or flt(order.full_board_width_mm) / 10
    full_board_length_cm = flt(order.board_length_cm) or flt(order.full_board_length_mm) / 10
    if full_board_width_cm <= 0 or full_board_length_cm <= 0:
        raise DxfImportError(issues=[issue(BOARD_INVALID, CATEGORY_SHEET)])
    trim_cm = trim_mm / 10.0
    usable_board_width_cm = max(0.0, full_board_width_cm - (2 * trim_cm))
    usable_board_length_cm = max(0.0, full_board_length_cm - (2 * trim_cm))
    if usable_board_width_cm <= 0 or usable_board_length_cm <= 0:
        raise DxfImportError(issues=[issue(TRIM_EXCEEDS_BOARD, CATEGORY_SHEET)])

    overlays = _collect_extra_overlay_candidates(rows)
    sheet_segments = _segments_for_layer(rows, SHEET_OUTLINE_LAYER)
    offcut_segments = _segments_for_layer(rows, OFFCUT_LAYER)
    geometry_piece_segments = _geometry_piece_segments(rows, overlays)
    geometry_format = geometry_piece_segments is not None
    geometry_polygons: tuple[tuple[tuple[float, float], ...], ...] = ()
    if geometry_format:
        # New export: GEOMETRY is the finished door. CUT_PATH is the saw
        # center and must not be assembled as another door. Exclusive OFFCUT
        # remnants still enter the same piece pipeline; dual-layer contours
        # stay classification-only so they are not counted twice.
        cut_segments = list(geometry_piece_segments or [])
        geometry_polygons = _closed_polygons_from_segments(geometry_piece_segments or [])
        if offcut_segments:
            offcut_only_segments = _offcut_only_cut_segments(
                offcut_segments,
                geometry_polygons,
            )
            if offcut_only_segments:
                cut_segments = [*cut_segments, *offcut_only_segments]
    else:
        cut_segments = _segments_for_layer(rows, CUT_PATH_LAYER)
        if offcut_segments:
            # OFFCUT is an input classification, not a validation bypass. Its
            # contours enter the same topology, spacing, bounds and exact-size
            # pipeline as ordinary CUT_PATH contours.
            cut_segments = [*cut_segments, *offcut_segments]
    if not sheet_segments or not cut_segments:
        fallback_sheets, fallback_cuts = _default_layer_role_segments(
            rows,
            expected_width_mm=full_board_width_cm * 10.0,
            expected_height_mm=full_board_length_cm * 10.0,
            overlays=overlays,
            infer_sheets=not sheet_segments,
        )
        if not sheet_segments:
            sheet_segments = fallback_sheets
        if not cut_segments:
            cut_segments = fallback_cuts
    missing_issues: list[DxfValidationIssue] = []
    if not sheet_segments:
        missing_issues.append(
            issue(
                SHEET_LAYER_MISSING,
                CATEGORY_LAYER,
                target=layer_target(SHEET_OUTLINE_LAYER),
                params={"detected_layers": _detected_layer_names(diagnostics)},
            )
        )
    if not cut_segments:
        missing_issues.append(
            issue(
                CUT_LAYER_MISSING,
                CATEGORY_LAYER,
                target=layer_target(CUT_PATH_LAYER),
                params={"detected_layers": _detected_layer_names(diagnostics)},
            )
        )
    if missing_issues:
        raise DxfImportError(issues=missing_issues)

    directed_rings = consistent_directed_rings(cut_segments, CONNECTIVITY_TOLERANCE_MM)
    sheet_contours = assemble_contours(sheet_segments, CONNECTIVITY_TOLERANCE_MM)
    sheets = _validate_sheet_contours(
        sheet_contours,
        expected_width_mm=full_board_width_cm * 10.0,
        expected_height_mm=full_board_length_cm * 10.0,
        annotations=annotations,
    )
    cut_contours = assemble_contours(cut_segments, CONNECTIVITY_TOLERANCE_MM)
    # Finished doors on GEOMETRY must not be reported as CUT_PATH failures.
    # Legacy files still assemble the door outline from CUT_PATH.
    finished_layer = GEOMETRY_LAYER if geometry_format else CUT_PATH_LAYER
    for contour in cut_contours:
        contour["layer"] = finished_layer
    topology = _resolve_cut_topology(cut_contours, order, overlays)
    pieces = _extract_pieces(
        topology,
        sheets=sheets,
        trim_mm=trim_mm,
        usable_width_cm=usable_board_width_cm,
        usable_length_cm=usable_board_length_cm,
        directed_rings_mm=directed_rings,
    )
    offcut_polygons = _closed_polygons_from_segments(offcut_segments)
    offcut_indexes = _offcut_piece_indexes(pieces, offcut_polygons)
    exclusive_offcut_indexes = (
        _exclusive_offcut_piece_indexes(pieces, offcut_indexes, geometry_polygons)
        if geometry_format
        else set()
    )
    for piece_index, piece in enumerate(pieces):
        if piece_index in offcut_indexes:
            piece["resource_kind"] = "OFFCUT"
            piece["offcut_source_party"] = "UNASSIGNED"
            piece["offcut_execution_party"] = "UNASSIGNED"
        if piece_index in exclusive_offcut_indexes:
            piece["_exclusive_offcut"] = True

    expected_count = len(_expected_order_pieces(order))
    actual_count = len(pieces)
    if actual_count != expected_count:
        count_code = PIECE_MISSING if actual_count < expected_count else EXTRA_CUT_PATH
        raise DxfImportError(
            issues=[
                issue(
                    count_code,
                    CATEGORY_IDENTITY,
                    target=DxfIssueTarget(kind="order"),
                    params={
                        "actual_count": actual_count,
                        "expected_count": expected_count,
                        "missing_count": max(0, expected_count - actual_count),
                        "extra_count": max(0, actual_count - expected_count),
                        "outline_layer": finished_layer,
                    },
                )
            ]
        )

    try:
        _validate_piece_spacing(pieces, kerf_mm=max(0.0, flt(order.kerf_mm)))
    except DxfImportError as failure:
        # The layout remains rejected. Identity enrichment uses the exact same
        # pipeline on detached memory and can never permit persistence.
        try:
            diagnosed = _diagnose_layout_failure(
                failure, pieces, order, overlays, sheets, trim_mm,
                validate_regular_machining=validate_regular_machining,
                outline_layer=finished_layer,
            )
        except Exception:
            # The optional presenter/enrichment path must not replace a known
            # manufacturing rejection, even on malformed diagnostic metadata.
            raise failure
        raise diagnosed from failure
    labeled = _identify_imported_pieces(
        pieces, order, overlays, sheets, trim_mm,
        validate_regular_machining=validate_regular_machining,
        outline_layer=finished_layer,
    )
    cutter_diameter_mm = flt(order.kerf_mm)
    _attach_text_labels(
        sheets,
        annotations=annotations,
        trim_mm=trim_mm,
    )
    by_id = {int(piece["id"]): piece for piece in labeled}
    for sheet in sheets:
        sheet["pieces"] = [by_id[int(piece["id"])] for piece in sheet["pieces"]]
        sheet["full_width_cm"] = _num(sheet["full_width_mm"]) / 10.0
        sheet["full_length_cm"] = _num(sheet["full_height_mm"]) / 10.0
        sheet["usable_width_cm"] = usable_board_width_cm
        sheet["usable_length_cm"] = usable_board_length_cm
        sheet["w"] = usable_board_width_cm
        sheet["h"] = usable_board_length_cm
        sheet["source_type"] = "Full Board"
    try:
        validate_source_resource_homogeneity(sheets)
    except OffcutPolicyError as exc:
        raise DxfImportError(
            issues=[
                issue(
                    MIXED_RESOURCE_SOURCE,
                    CATEGORY_OFFCUT,
                    params={"message": str(exc)},
                )
            ]
        ) from exc

    for sheet in sheets:
        sheet["resource_kind"] = (
            "OFFCUT"
            if sheet.get("pieces") and all(
                str(piece.get("resource_kind") or "FULL_BOARD").upper() == "OFFCUT"
                for piece in sheet.get("pieces") or []
            )
            else "FULL_BOARD"
        )
        sheet["offcut_source_party"] = "UNASSIGNED"
        sheet["offcut_execution_party"] = "UNASSIGNED"

    canonicalize_snapshot_sources({"sheets": sheets})

    # Exclusive OFFCUT remnants are finished doors for count/size/layout checks,
    # but modern CUT_PATH matching stays tied to GEOMETRY-backed doors. Their
    # manufacturing centers are generated later from the approved snapshot.
    saw_center_pieces = [
        piece for piece in labeled if not piece.get("_exclusive_offcut")
    ]
    _attach_manufacturing_curves(
        saw_center_pieces,
        curves,
        sheets,
        trim_mm=trim_mm,
    )
    saw_center_status = _classify_modern_saw_centers(
        rows,
        saw_center_pieces,
        sheets,
        kerf_mm=flt(order.kerf_mm),
        geometry_format=geometry_format,
        curves=curves,
    )

    geometry_by_piece_id = {int(piece["id"]): piece["_outline_cm"] for piece in labeled}
    topology_by_piece_id = {
        int(piece["id"]): _piece_material_geometry(piece, units="cm")
        for piece in labeled
    }
    all_public_pieces = [_public_piece(piece) for piece in labeled]
    public_by_id = {int(piece["id"]): piece for piece in all_public_pieces}
    used_area_m2 = sum(flt(piece.get("area_m2")) for piece in all_public_pieces)
    full_board_sheets = [
        sheet
        for sheet in sheets
        if str(sheet.get("resource_kind") or "FULL_BOARD").upper() == "FULL_BOARD"
    ]
    total_board_area_m2 = len(full_board_sheets) * (full_board_width_cm * full_board_length_cm) / 10000.0
    waste_area_m2 = max(0.0, total_board_area_m2 - used_area_m2)

    snapshot = {
        "engine_version": "dxf-import-v2",
        "optimization_mode": "Custom DXF",
        "method_key": "custom_dxf",
        "method_label": _("Uploaded DXF"),
        "full_board_width_cm": full_board_width_cm,
        "full_board_length_cm": full_board_length_cm,
        "usable_board_width_cm": usable_board_width_cm,
        "usable_board_length_cm": usable_board_length_cm,
        "kerf_cm": flt(order.kerf_mm) / 10.0,
        "trim_cm": trim_cm,
        "saw_center_status": saw_center_status,
        "used_area_m2": used_area_m2,
        "total_board_area_m2": total_board_area_m2,
        "waste_area_m2": waste_area_m2,
        "required_full_boards": len(full_board_sheets),
        "sheets": [
            {
                "sheet_no": sheet["sheet_no"],
                "source_type": sheet["source_type"],
                "full_width_cm": sheet["full_width_cm"],
                "full_length_cm": sheet["full_length_cm"],
                "usable_width_cm": sheet["usable_width_cm"],
                "usable_length_cm": sheet["usable_length_cm"],
                # The UI and print output project this authoritative source
                # classification. Without it OFFCUT silently becomes a board.
                "resource_kind": sheet.get("resource_kind") or "FULL_BOARD",
                "offcut_source_party": sheet.get("offcut_source_party") or "UNASSIGNED",
                "offcut_execution_party": sheet.get("offcut_execution_party") or "UNASSIGNED",
                "w": sheet["w"],
                "h": sheet["h"],
                "pieces": [public_by_id[int(piece["id"])] for piece in sheet["pieces"]],
                **({"text_labels": sheet["text_labels"]} if sheet.get("text_labels") else {}),
            }
            for sheet in sheets
        ],
        "unplaced": [],
        "validation": {"is_valid": True, "errors": []},
    }
    validation_issues = validate_imported_plan_issues(
        snapshot,
        order,
        geometry_by_piece_id=geometry_by_piece_id,
        topology_by_piece_id=topology_by_piece_id,
    )
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import present_issues_as_strings
    snapshot["validation"] = {"is_valid": not validation_issues, "errors": present_issues_as_strings(validation_issues)}
    if validation_issues:
        raise DxfImportError(issues=validation_issues)
    return snapshot


__all__ = [
    "CUT_PATH_LAYER",
    "GEOMETRY_LAYER",
    "OFFCUT_LAYER",
    "DIMENSION_TOLERANCE_MM",
    "DxfImportError",
    "SHEET_OUTLINE_LAYER",
    "TOLERANCE_MM",
    "parse_production_dxf",
    "validate_imported_plan",
]
