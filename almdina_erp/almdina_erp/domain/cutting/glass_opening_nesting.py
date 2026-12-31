"""Place proven cut outlines inside Glass openings after the base pack.

The base MaxRects, Shelf, Guillotine, Skyline, and CP-SAT searches stay
unchanged. This pass runs once on the winning plan. A nest is accepted when
the guest outlines sit inside the real openings with kerf and without overlap.
Board count, remnant area, and ``industrial_rank`` do not reject that nest.
Between two valid nests, more guests win, then a larger guest area, then rank.

Guests are moved into the openings of the current layout first. Repacking the
other pieces is optional: it can replace the direct nest when it is also valid
and better, and its failure leaves the direct nest in place.

Clearance uses the plan Kerf once: the usable opening is the finished hole
inset by that Kerf, and pieces inside it keep the same Kerf between each
other. Final acceptance uses the real cut outline. A Glass guest may host one
further piece, and no host chain may go deeper than that.
"""

from __future__ import annotations

import math
from .calculation_control import check_cancelled
import json
import time
from copy import deepcopy
from typing import Any, Mapping, Sequence

from .catalog import MACHINE_TYPES as MACHINE_CATALOG
from .dxf_geometry import polygon_distance, validate_polygon
from .dxf_topology import (
    PartGeometry,
    containing_hole,
    material_footprints_overlap,
    polygon_strictly_contains_polygon,
)
from .finished_outline import (
    _as_placed_source,
    _part_geometry,
    _rectangle_outline,
    finished_part_geometry_cm,
    geometry_reserves_blank,
    material_outline_cm,
    occupancy_outline_cm,
    opening_board_rect,
    _hole_polygon,
)
from .glass_opening_dxf import GlassOpeningError, placed_glass_hole_mm
from .primitives import (
    make_placed_piece,
    num,
    orientations_for,
    rect_intersects,
    rects_have_clearance,
)

GLASS_HOST_PIECE_ID = "glass_host_piece_id"
# Board glass, a glass inside it, then one more piece. No fourth level.
MAX_NESTING_DEPTH = 2
_PANEL_SAW_ID = next(
    machine.id for machine in MACHINE_CATALOG if machine.id == "Panel Saw"
)
_GEOMETRY_TOLERANCE_CM = 1e-7
_REPACK_METHOD = "MaxRects Best Short Side"


from .search_trace import trace_event, traced


def nesting_time_budget_sec(time_limit_sec: float) -> float:
    """Bound the post-pass to a slice of the caller's existing time limit."""

    limit = max(0.0, float(time_limit_sec or 0))
    if limit <= 0:
        return 0.0
    return min(limit, max(0.25, limit * 0.25))


def nested_piece_count(plan: Mapping[str, Any]) -> int:
    """Unique pieces whose placement declares one Glass host."""

    seen: set[int] = set()
    for sheet in plan.get("sheets") or []:
        for piece in sheet.get("pieces") or []:
            if piece.get(GLASS_HOST_PIECE_ID) in (None, ""):
                continue
            piece_id = _piece_id(piece)
            if piece_id is not None:
                seen.add(piece_id)
    return len(seen)


def nested_guest_area(plan: Mapping[str, Any]) -> float:
    """Cut area of unique pieces sitting in a Glass opening."""

    seen: set[int] = set()
    area = 0.0
    for sheet in plan.get("sheets") or []:
        for piece in sheet.get("pieces") or []:
            if piece.get(GLASS_HOST_PIECE_ID) in (None, ""):
                continue
            piece_id = _piece_id(piece)
            if piece_id is None or piece_id in seen:
                continue
            seen.add(piece_id)
            width = num(piece.get("w"))
            height = num(piece.get("h"))
            area += width * height if width > 0 and height > 0 else num(piece.get("area_m2")) * 10000
    return area


def nested_plan_is_better(
    candidate: Mapping[str, Any],
    baseline: Mapping[str, Any],
) -> bool:
    """Choose between two already valid nests.

    More guests win, then a larger guest area. Industrial rank is only the
    tie-break. It never decides whether a valid nest may replace a plan that
    has not used the opening.
    """

    candidate_count = nested_piece_count(candidate)
    baseline_count = nested_piece_count(baseline)
    if candidate_count != baseline_count:
        return candidate_count > baseline_count
    candidate_area = nested_guest_area(candidate)
    baseline_area = nested_guest_area(baseline)
    if abs(candidate_area - baseline_area) > 1e-6:
        return candidate_area > baseline_area
    candidate_rank = tuple(candidate.get("industrial_rank") or ())
    baseline_rank = tuple(baseline.get("industrial_rank") or ())
    if not candidate_rank or not baseline_rank:
        return False
    if len(candidate_rank) != len(baseline_rank):
        return False
    return candidate_rank < baseline_rank


def guest_is_eligible(piece: Mapping[str, Any]) -> bool:
    """Any order piece whose real cut outline can be proven.

    Banding and machining stay on the piece and move with it. A Special door
    without an exact manufacturing polygon is not eligible. A Glass door is
    eligible only when its own opening can be produced.
    """

    return material_outline_cm(_as_placed_source(piece)) is not None


def classify_piece_pair(
    first: Mapping[str, Any],
    second: Mapping[str, Any],
    *,
    kerf_cm: float,
    tolerance: float = _GEOMETRY_TOLERANCE_CM,
    sheet_pieces: Sequence[Mapping[str, Any]] | None = None,
) -> str:
    """Classify one pair as ``nested``, ``invalid``, or ``separate``.

    ``separate`` leaves the caller on the ordinary rectangle rules. A proven
    nest puts the guest's real cut outline inside the host opening by at least
    one Kerf. A deeper piece is accepted against an outer Glass only when its
    host chain reaches that Glass.
    """

    first_hosts = _declared_host_id(second) == _piece_id(first)
    second_hosts = _declared_host_id(first) == _piece_id(second)
    if first_hosts and second_hosts:
        return "invalid"
    if first_hosts:
        return "nested" if _proven_nest(second, first, kerf_cm, tolerance) else "invalid"
    if second_hosts:
        return "nested" if _proven_nest(first, second, kerf_cm, tolerance) else "invalid"
    catalog = sheet_pieces if sheet_pieces is not None else (first, second)
    for guest, host in ((second, first), (first, second)):
        indirect = _indirect_relation(guest, host, kerf_cm, tolerance, catalog)
        if indirect is not None:
            return indirect
    return "separate"


def host_link_issue_codes(
    placed_pieces: list[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Same host-link failures as ``host_link_errors``, as stable codes."""

    by_id: dict[int, Mapping[str, Any]] = {}
    sheet_of: dict[int, Any] = {}
    issues: list[dict[str, Any]] = []
    for placed in placed_pieces:
        piece_id = _piece_id(placed)
        if piece_id is None:
            continue
        by_id[piece_id] = placed
        sheet_of[piece_id] = placed.get("_sheet_no")

    for placed in placed_pieces:
        piece_id = _piece_id(placed)
        host_id = _declared_host_id(placed)
        if piece_id is None or host_id is None:
            continue
        if host_id == piece_id or host_id not in by_id:
            issues.append(
                {"code": "hosting_missing", "piece_id": piece_id, "host_id": host_id}
            )
            continue
        if sheet_of.get(host_id) != placed.get("_sheet_no"):
            issues.append(
                {
                    "code": "hosting_cross_sheet",
                    "piece_id": piece_id,
                    "host_id": host_id,
                }
            )
        seen = {piece_id}
        cursor = host_id
        depth = 0
        while cursor is not None:
            check_cancelled()
            depth += 1
            if depth > MAX_NESTING_DEPTH:
                issues.append(
                    {"code": "hosting_depth", "piece_id": piece_id, "host_id": host_id}
                )
                break
            if cursor in seen:
                issues.append(
                    {"code": "hosting_cycle", "piece_id": piece_id, "host_id": host_id}
                )
                break
            seen.add(cursor)
            cursor = _declared_host_id(by_id[cursor]) if cursor in by_id else None
    return issues


def host_link_errors(
    placed_pieces: list[Mapping[str, Any]],
) -> list[str]:
    """Reject missing, circular, or cross-sheet host links."""

    labels = {
        _piece_id(placed): placed.get("label")
        for placed in placed_pieces
        if _piece_id(placed) is not None
    }
    sentences = {
        "hosting_missing": "declares a Glass host that is not in the plan.",
        "hosting_cross_sheet": "declares a Glass host on a different sheet.",
        "hosting_depth": "exceeds the Glass nesting depth.",
        "hosting_cycle": "is part of a circular Glass host relation.",
    }
    return [
        f"Piece {labels.get(issue['piece_id'])} {sentences[issue['code']]}"
        for issue in host_link_issue_codes(placed_pieces)
    ]


def _without_guests(
    plan: Mapping[str, Any],
    guest_ids: set[int],
) -> dict[str, Any]:
    """Copy a layout with the selected guests removed from their old positions."""

    copied = deepcopy(plan)
    for sheet in copied.get("sheets") or []:
        sheet["pieces"] = [
            piece
            for piece in (sheet.get("pieces") or [])
            if _piece_id(piece) not in guest_ids
        ]
    copied["sheets"] = [
        sheet for sheet in (copied.get("sheets") or []) if sheet.get("pieces")
    ]
    copied["unplaced"] = [
        piece
        for piece in (copied.get("unplaced") or [])
        if _piece_id(piece) not in guest_ids
    ]
    return copied


def nest_glass_openings(
    baseline: dict[str, Any],
    pieces: list[dict[str, Any]],
    board_w_cm: float,
    board_h_cm: float,
    kerf_cm: float,
    *,
    machine_type: str,
    time_limit_sec: float,
    min_remnant_width_cm: float,
    min_remnant_length_cm: float,
    min_remnant_area_m2: float,
    guest_exclusions: frozenset[int] = frozenset(),
    preserve_existing: bool = False,
) -> dict[str, Any]:
    """Compare a few complete, validated opening assignments in one budget."""
    from copy import deepcopy
    from .optimizer import _candidate_is_better

    if machine_type == _PANEL_SAW_ID or time_limit_sec <= 0:
        return _nest_glass_openings(baseline, pieces, board_w_cm, board_h_cm, kerf_cm,
            machine_type=machine_type, time_limit_sec=time_limit_sec,
            min_remnant_width_cm=min_remnant_width_cm, min_remnant_length_cm=min_remnant_length_cm,
            min_remnant_area_m2=min_remnant_area_m2)
    deadline = time.monotonic() + nesting_time_budget_sec(time_limit_sec)
    best = None
    variants = ({}, {"small_openings_first": True},
                {"small_openings_first": True, "guest_order": "width"})
    for index, assignment_options in enumerate(variants):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        candidate = _nest_glass_openings(deepcopy(baseline), pieces, board_w_cm, board_h_cm, kerf_cm,
            machine_type=machine_type, time_limit_sec=time_limit_sec,
            min_remnant_width_cm=min_remnant_width_cm, min_remnant_length_cm=min_remnant_length_cm,
            min_remnant_area_m2=min_remnant_area_m2, assignment_options={**assignment_options,
                "excluded_guest_ids": guest_exclusions, "preserve_existing": preserve_existing},
            deadline=time.monotonic() + remaining / (len(variants) - index))
        if best is None or _candidate_is_better(candidate, best):
            best = candidate
    return best if best is not None else baseline


def _nest_glass_openings(
    baseline: dict[str, Any],
    pieces: list[dict[str, Any]],
    board_w_cm: float,
    board_h_cm: float,
    kerf_cm: float,
    *,
    machine_type: str,
    time_limit_sec: float,
    min_remnant_width_cm: float,
    min_remnant_length_cm: float,
    min_remnant_area_m2: float,
    assignment_options: dict[str, Any] | None = None,
    deadline: float | None = None,
) -> dict[str, Any]:
    """Return a better nested plan, or the original baseline."""

    def _finish(plan: dict[str, Any], **diagnostics: Any) -> dict[str, Any]:
        plan["glass_nesting_diagnostics"] = {
            "openings_found": int(diagnostics.get("openings_found") or 0),
            "guests_selected": list(diagnostics.get("guests_selected") or ()),
            "outcome": str(diagnostics.get("outcome") or "skipped"),
            "baseline_rank": tuple(baseline.get("industrial_rank") or ()),
            "candidate_rank": diagnostics.get("candidate_rank"),
            "baseline_nested_count": nested_piece_count(baseline),
            "candidate_nested_count": int(diagnostics.get("candidate_nested_count") or 0),
            "validation_error_count": int(diagnostics.get("validation_error_count") or 0),
        }
        return plan

    if machine_type == _PANEL_SAW_ID:
        return _finish(baseline, outcome="panel_saw")
    budget = nesting_time_budget_sec(time_limit_sec)
    assignment_options = assignment_options or {}
    if deadline is not None:
        budget = min(budget, max(0.0, deadline - time.monotonic()))
    if budget <= 0 or not baseline.get("industrial_rank"):
        return _finish(baseline, outcome="no_budget")
    started = time.monotonic()
    assignment_options = {**assignment_options, "deadline": started + budget}
    openings = _openings(baseline, kerf_cm, respect_existing=bool(assignment_options.get("preserve_existing")))
    if not openings:
        return _finish(baseline, outcome="no_openings", openings_found=0)
    assignments: list[dict[str, Any]] = []
    selected = _select_guests(pieces, openings, kerf_cm, assignment_records=assignments, **assignment_options)
    selected_ids = [int(piece["id"]) for piece in selected]
    if not selected:
        return _finish(
            baseline,
            outcome="no_guests",
            openings_found=len(openings),
        )
    check_cancelled()
    if time.monotonic() - started > budget:
        return _finish(
            baseline,
            outcome="budget",
            openings_found=len(openings),
            guests_selected=selected_ids,
        )

    from .evaluation import VALIDATION_DEADLINE_EXCEEDED, validate_plan
    from .optimizer import enrich_plan_metrics
    from .registry import METHOD_CONFIGS, run_single_method

    selected_id_set = set(selected_ids)
    method_key = str(baseline.get("method_key") or "")
    if method_key not in METHOD_CONFIGS:
        method_key = _REPACK_METHOD
    context = {
        "openings_found": len(openings),
        "guests_selected": selected_ids,
    }

    def _expired(plan: dict[str, Any] | None) -> dict[str, Any] | None:
        check_cancelled()
        if time.monotonic() - started <= budget:
            return None
        if plan is not None:
            return _finish(
                plan,
                outcome="accepted",
                candidate_rank=tuple(plan.get("industrial_rank") or ()),
                candidate_nested_count=nested_piece_count(plan),
                **context,
            )
        return _finish(baseline, outcome="budget", **context)

    def _prepare(placed: dict[str, Any] | None) -> tuple[dict[str, Any] | None, str]:
        if placed is None:
            return None, "place_failed"
        candidate = placed
        for key in (
            "optimization_mode",
            "ordering_strategy",
            "attempts",
            "search_elapsed_sec",
            "search_time_limit_sec",
            "solver_status",
            "solver_wall_time_sec",
            "method_key",
            "method_label",
            "complexity",
        ):
            if key in baseline:
                candidate[key] = baseline[key]
        used_area = sum(num(piece.get("area_m2")) for piece in pieces)
        board_area = len(candidate.get("sheets") or []) * (
            board_w_cm * board_h_cm / 10000
        )
        candidate["used_area_m2"] = used_area
        candidate["total_board_area_m2"] = board_area
        candidate["waste_area_m2"] = max(0.0, board_area - used_area)
        expired = _expired(None)
        if expired is not None:
            return None, "budget"
        candidate = enrich_plan_metrics(
            candidate,
            str(candidate.get("method_key") or method_key),
            machine_type,
            min_remnant_width_cm=min_remnant_width_cm,
            min_remnant_length_cm=min_remnant_length_cm,
            min_remnant_area_m2=min_remnant_area_m2,
        )
        errors = validate_plan(
            candidate,
            pieces,
            board_w_cm,
            board_h_cm,
            kerf_cm=kerf_cm,
            deadline_monotonic=started + budget,
        )
        if errors == [VALIDATION_DEADLINE_EXCEEDED]:
            return None, "budget"
        if errors:
            return candidate, "rejected_validation"
        return candidate, "accepted"

    direct_source = _without_guests(baseline, selected_id_set)
    try:
        direct_placed = _place_guests(direct_source, selected, kerf_cm, assignments=assignments, **assignment_options)
    except GlassOpeningError:
        direct_placed = None
    accepted, failure = _prepare(direct_placed)
    if failure == "budget" and accepted is None:
        return _finish(baseline, outcome="budget", **context)
    if accepted is not None and failure != "accepted":
        accepted = None

    expired = _expired(accepted if failure == "accepted" else None)
    if expired is not None:
        return expired
    if assignment_options.get("preserve_existing"):
        # Joint exploration already owns rigid groups. Repacking source pieces
        # here would silently discard those proven shape/host assignments.
        return _finish(accepted if accepted is not None else baseline,
            outcome="accepted" if accepted is not None else failure,
            candidate_rank=tuple(accepted.get("industrial_rank") or ()) if accepted else None,
            candidate_nested_count=nested_piece_count(accepted) if accepted else nested_piece_count(baseline),
            **context)

    remainder = [piece for piece in pieces if int(piece["id"]) not in selected_id_set]
    repack_plan: dict[str, Any] | None = None
    repacked = run_single_method(
        remainder,
        board_w_cm,
        board_h_cm,
        kerf_cm,
        method_key,
    )
    expired = _expired(accepted)
    if expired is not None:
        return expired
    repack_failure = failure if failure != "accepted" else "repack_unplaced"
    if not repacked.get("unplaced"):
        try:
            repack_placed = _place_guests(repacked, selected, kerf_cm, **assignment_options)
        except GlassOpeningError:
            repack_placed = None
        repack_plan, repack_failure = _prepare(repack_placed)
        if repack_failure == "budget":
            expired = _expired(accepted)
            if expired is not None:
                return expired
            return _finish(baseline, outcome="budget", **context)
        if repack_failure == "accepted" and (
            accepted is None or nested_plan_is_better(repack_plan, accepted)
        ):
            accepted = repack_plan

    if accepted is None:
        return _finish(
            baseline,
            outcome=repack_failure if repack_failure != "accepted" else failure,
            candidate_rank=tuple((repack_plan or {}).get("industrial_rank") or ())
            if repack_failure == "rejected_validation"
            else None,
            candidate_nested_count=nested_piece_count(repack_plan)
            if repack_failure == "rejected_validation" and repack_plan is not None
            else 0,
            validation_error_count=1 if repack_failure == "rejected_validation" else 0,
            **context,
        )
    return _finish(
        accepted,
        outcome="accepted",
        candidate_rank=tuple(accepted.get("industrial_rank") or ()),
        candidate_nested_count=nested_piece_count(accepted),
        **context,
    )


def _openings(plan: Mapping[str, Any], kerf_cm: float, *, respect_existing: bool = False) -> list[dict[str, Any]]:
    openings: list[dict[str, Any]] = []
    for sheet in plan.get("sheets") or []:
        for placed in sheet.get("pieces") or []:
            hole = opening_board_rect(placed)
            if hole is None:
                continue
            usable = _inset(hole, _edge_gap(kerf_cm))
            if usable["w"] <= _GEOMETRY_TOLERANCE_CM or usable["h"] <= _GEOMETRY_TOLERANCE_CM:
                continue
            sheet_pieces = sheet.get("pieces") or []
            occupied = [{"x": num(p.get("x"))-usable["x"], "y": num(p.get("y"))-usable["y"],
                         "w": num(p.get("w")), "h": num(p.get("h"))}
                        for p in sheet_pieces if _declared_host_id(p) == _piece_id(placed)] if respect_existing else []
            openings.append(
                {
                    "host_id": int(placed["id"]),
                    "sheet_no": sheet.get("sheet_no"),
                    "usable": usable,
                    "depth": _nesting_depth(placed, sheet_pieces) if respect_existing else 0,
                    "occupied": occupied,
                }
            )
    openings.sort(
        key=lambda opening: (
            -(opening["usable"]["w"] * opening["usable"]["h"]),
            opening["host_id"],
        )
    )
    return openings


def _select_guests(
    pieces: list[dict[str, Any]],
    openings: list[dict[str, Any]],
    kerf_cm: float,
    assignment_records: list[dict[str, Any]] | None = None,
    **assignment_options: Any,
) -> list[dict[str, Any]]:
    eligible = [piece for piece in pieces if guest_is_eligible(piece)]
    assignments = _assign_into_openings(eligible, openings, kerf_cm, **assignment_options)
    if assignment_records is not None:
        assignment_records.extend(assignments)
    return [assignment["guest"] for assignment in assignments]


@traced("_place_guests")
def _place_guests(
    plan: dict[str, Any],
    guests: list[dict[str, Any]],
    kerf_cm: float,
    assignments: list[dict[str, Any]] | None = None,
    **assignment_options: Any,
) -> dict[str, Any] | None:
    openings = _openings(plan, kerf_cm, respect_existing=bool(assignment_options.get("preserve_existing")))
    if not openings:
        return None
    if assignments is None:
        assignments = _assign_into_openings(guests, openings, kerf_cm, **assignment_options)
    if len(assignments) != len(guests):
        return None
    for assignment in assignments:
        opening = assignment["opening"]
        local = assignment["local"]
        # Keep the proven guest→host choice. A nested Glass host may itself
        # have moved; resolve its live opening instead of re-running First Fit.
        found = next(((sheet, host) for sheet in plan.get("sheets") or []
                      for host in sheet.get("pieces") or [] if _piece_id(host) == opening["host_id"]), None)
        if found is None:
            return None
        sheet, host = found
        hole = opening_board_rect(host)
        if hole is None:
            return None
        usable = _inset(hole, _edge_gap(kerf_cm))
        placed = make_placed_piece(
            assignment["guest"],
            usable["x"] + local["x"],
            usable["y"] + local["y"],
            local["w"],
            local["h"],
            bool(local["rotated"]),
        )
        placed[GLASS_HOST_PIECE_ID] = opening["host_id"]
        sheet.setdefault("pieces", []).append(placed)
        trace_event("nesting", reason="guest_placed", group=opening["host_id"],
                    piece_instance_id=placed.get("piece_instance_id"), sheet_no=sheet.get("sheet_no"),
                    x=placed["x"], y=placed["y"])
    plan["unplaced"] = []
    return plan


def _assign_into_openings(
    guests: list[dict[str, Any]],
    openings: list[dict[str, Any]],
    kerf_cm: float,
    *,
    small_openings_first: bool = False,
    guest_order: str = "area",
    deadline: float | None = None,
    excluded_guest_ids: frozenset[int] = frozenset(),
    preserve_existing: bool = False,
) -> list[dict[str, Any]]:
    """Greedy largest-first placement. A nested Glass publishes its opening."""

    working = [dict(opening, depth=int(opening.get("depth") or 0)) for opening in openings]
    if small_openings_first:
        working.sort(key=lambda opening: (opening["usable"]["w"] * opening["usable"]["h"], opening["host_id"]))
    occupancy: dict[int, list[dict[str, float]]] = {
        opening["host_id"]: list(opening.get("occupied") or []) if preserve_existing else [] for opening in working
    }
    ordered = sorted(
        guests,
        key=lambda piece: (
            -max(num(piece.get("width_cm")), num(piece.get("length_cm"))) if guest_order == "width"
            else -(num(piece.get("width_cm")) * num(piece.get("length_cm"))),
            int(piece["id"]),
        ),
    )
    assignments: list[dict[str, Any]] = []
    for guest in ordered:
        if _piece_id(guest) in excluded_guest_ids:
            continue
        check_cancelled()
        if deadline is not None and time.monotonic() >= deadline:
            break
        placed_into = None
        for opening in working:
            if int(opening["depth"]) + 1 > MAX_NESTING_DEPTH:
                continue
            if _piece_id(guest) in _host_chain(opening["host_id"], working):
                continue
            local = _place_in_usable(
                guest,
                opening["usable"],
                occupancy[opening["host_id"]],
                kerf_cm,
            )
            if local is None:
                continue
            occupancy[opening["host_id"]].append(local)
            placed_into = (opening, local)
            break
        if placed_into is None:
            continue
        opening, local = placed_into
        assignments.append({"guest": guest, "opening": opening, "local": local})
        _publish_nested_opening(guest, opening, local, working, occupancy, kerf_cm)
    return assignments


def _place_in_usable(
    guest: Mapping[str, Any],
    usable: Mapping[str, float],
    occupied: list[dict[str, float]],
    kerf_cm: float,
) -> dict[str, float] | None:
    gap = max(0.0, num(kerf_cm))
    tolerance = _GEOMETRY_TOLERANCE_CM
    for orientation in orientations_for(dict(guest)):
        for x_pos, y_pos in _candidate_positions(occupied, gap):
            rect = {
                "x": x_pos,
                "y": y_pos,
                "w": num(orientation["w"]),
                "h": num(orientation["h"]),
                "rotated": bool(orientation["rotated"]),
            }
            if (
                rect["x"] < -tolerance
                or rect["y"] < -tolerance
                or rect["x"] + rect["w"] > num(usable["w"]) + tolerance
                or rect["y"] + rect["h"] > num(usable["h"]) + tolerance
            ):
                continue
            if any(rect_intersects(rect, other) for other in occupied):
                continue
            if any(
                not rects_have_clearance(rect, other, gap, tolerance)
                for other in occupied
            ):
                continue
            return rect
    return None


def _candidate_positions(
    occupied: list[dict[str, float]],
    gap: float,
) -> list[tuple[float, float]]:
    positions = [(0.0, 0.0)]
    for rect in occupied:
        positions.append((num(rect["x"]) + num(rect["w"]) + gap, num(rect["y"])))
        positions.append((num(rect["x"]), num(rect["y"]) + num(rect["h"]) + gap))
        positions.append((num(rect["x"]) + num(rect["w"]) + gap, 0.0))
        positions.append((0.0, num(rect["y"]) + num(rect["h"]) + gap))
    unique = {(round(x_pos, 6), round(y_pos, 6)) for x_pos, y_pos in positions}
    return sorted(unique)


def _proven_nest(
    guest: Mapping[str, Any],
    host: Mapping[str, Any],
    kerf_cm: float,
    tolerance: float,
) -> bool:
    if str(host.get("piece_type") or "") != "Glass":
        return False
    return _outline_in_hole(guest, host, kerf_cm, tolerance)


def _indirect_relation(
    guest: Mapping[str, Any],
    host: Mapping[str, Any],
    kerf_cm: float,
    tolerance: float,
    pieces: Sequence[Mapping[str, Any]],
) -> str | None:
    host_id = _piece_id(host)
    if host_id is None or str(host.get("piece_type") or "") != "Glass":
        return None
    if _declared_host_id(guest) in (None, host_id):
        return None
    inside = _outline_in_hole(guest, host, kerf_cm, tolerance)
    if not inside:
        return None
    if not _chain_reaches(guest, host_id, pieces):
        return "invalid"
    if _nesting_depth(guest, pieces) > MAX_NESTING_DEPTH:
        return "invalid"
    return "nested"


def _outline_in_hole(
    guest: Mapping[str, Any],
    host: Mapping[str, Any],
    kerf_cm: float,
    tolerance: float,
) -> bool:
    outer = occupancy_outline_cm(guest)
    hole = _hole_polygon(host)
    if outer is None or hole is None:
        return False
    if not polygon_strictly_contains_polygon(hole, outer):
        return False
    return polygon_distance(hole, outer) + tolerance >= _edge_gap(kerf_cm)


def material_pair_issue(
    first: Mapping[str, Any],
    second: Mapping[str, Any],
    *,
    kerf_cm: float,
    tolerance: float,
) -> str | None:
    """Compare real cut material for two pieces that participate in a nest."""

    first_part = _part_geometry(first)
    second_part = _part_geometry(second)
    if first_part is None or second_part is None:
        return "unproven"
    if material_footprints_overlap(first_part, second_part):
        return "overlap"
    hole = containing_hole(first_part, second_part.outer)
    other = second_part.outer
    if hole is None:
        hole = containing_hole(second_part, first_part.outer)
        other = first_part.outer
    gap = _edge_gap(kerf_cm)
    if hole is not None:
        if polygon_distance(hole, other) + tolerance < gap:
            return "kerf"
        return None
    if polygon_distance(first_part.outer, second_part.outer) + tolerance < gap:
        return "kerf"
    return None


def undeclared_opening_containment(
    first: Mapping[str, Any],
    second: Mapping[str, Any],
    *,
    tolerance: float = _GEOMETRY_TOLERANCE_CM,
) -> bool:
    """True when one outline sits in the other's Glass hole without a host link."""

    if _declared_host_id(first) is not None or _declared_host_id(second) is not None:
        return False
    first_part = _part_geometry(first)
    second_part = _part_geometry(second)
    if first_part is None or second_part is None:
        return False
    if containing_hole(first_part, second_part.outer, tolerance=tolerance) is not None:
        return True
    if containing_hole(second_part, first_part.outer, tolerance=tolerance) is not None:
        return True
    return False


def layout_pair_fault(
    first: Mapping[str, Any],
    second: Mapping[str, Any],
    *,
    kerf_cm: float,
    tolerance: float = _GEOMETRY_TOLERANCE_CM,
    sheet_pieces: Sequence[Mapping[str, Any]] | None = None,
    first_rect: Mapping[str, float] | None = None,
    second_rect: Mapping[str, float] | None = None,
) -> str | None:
    """Shared layout fault for optimizer validation and DXF export.

    Returns ``None`` when the pair is clear, otherwise ``overlap``, ``kerf``, or
    ``invalid``. Proven Glass nests are accepted only after real-outline checks.
    Bounding boxes are the fallback when either outline is unproven.
    """

    relation = classify_piece_pair(
        first,
        second,
        kerf_cm=kerf_cm,
        tolerance=tolerance,
        sheet_pieces=sheet_pieces,
    )
    if relation == "nested":
        return None
    if relation == "invalid":
        return "invalid"
    hosted = _declared_host_id(first) is not None or _declared_host_id(second) is not None
    if hosted or (
        material_outline_cm(first) is not None and material_outline_cm(second) is not None
    ):
        if not hosted and undeclared_opening_containment(
            first, second, tolerance=tolerance
        ):
            return "overlap"
        issue = material_pair_issue(
            first,
            second,
            kerf_cm=kerf_cm,
            tolerance=tolerance,
        )
        if issue is None:
            return None
        return issue
    rect_a = first_rect or _rect(first)
    rect_b = second_rect or _rect(second)
    if rect_intersects(rect_a, rect_b):
        return "overlap"
    gap = max(0.0, num(kerf_cm))
    if gap and not rects_have_clearance(rect_a, rect_b, gap, tolerance):
        return "kerf"
    return None


def is_undrawn_special(piece: Mapping[str, Any]) -> bool:
    """Only absence of a drawing permits the CNC-raw planning contract."""
    raw = piece.get("special_shape_geometry_json")
    return piece.get("piece_type") == "Special" and (
        raw is None or isinstance(raw, str) and not raw.strip()
    )


def raw_special_reservation_cm(piece: Mapping[str, Any]) -> tuple[tuple[float, float], ...] | None:
    """Posed stock envelope for a canonical undrawn Special. No cut outline."""
    if not is_undrawn_special(piece) or any(piece.get(key) for key in (
        "placement_outline_cm", "geometry", "blank_reservation_cm", "glass_host_piece_id",
        "glass_hole_local_mm",
    )):
        return None
    if not all(type(piece.get(key)) in (int, float) and math.isfinite(piece[key])
               for key in ("x", "y", "w", "h")):
        return None
    return _rectangle_outline(piece)




def _publish_nested_opening(
    guest: Mapping[str, Any],
    parent: Mapping[str, Any],
    local: Mapping[str, float],
    openings: list[dict[str, Any]],
    occupancy: dict[int, list[dict[str, float]]],
    kerf_cm: float,
) -> None:
    parent_depth = int(parent.get("depth") or 0)
    if str(guest.get("piece_type") or "") != "Glass":
        return
    if parent_depth + 1 >= MAX_NESTING_DEPTH:
        return
    guest_id = _piece_id(guest)
    if guest_id is None or guest_id in occupancy:
        return
    probe = dict(guest)
    probe["x"] = num(parent["usable"]["x"]) + num(local["x"])
    probe["y"] = num(parent["usable"]["y"]) + num(local["y"])
    probe["w"] = num(local["w"])
    probe["h"] = num(local["h"])
    probe["rotated"] = bool(local["rotated"])
    ring = placed_glass_hole_mm(probe, rotated=bool(local["rotated"]))
    if not ring:
        return
    probe["glass_hole_local_mm"] = ring
    hole = opening_board_rect(probe)
    if hole is None:
        return
    usable = _inset(hole, _edge_gap(kerf_cm))
    if usable["w"] <= _GEOMETRY_TOLERANCE_CM or usable["h"] <= _GEOMETRY_TOLERANCE_CM:
        return
    openings.append(
        {
            "host_id": guest_id,
            "sheet_no": parent.get("sheet_no"),
            "usable": usable,
            "depth": parent_depth + 1,
            "host_chain": (*_host_chain(parent["host_id"], openings), guest_id),
        }
    )
    occupancy[guest_id] = []


def _host_chain(host_id: int, openings: Sequence[Mapping[str, Any]]) -> tuple[int, ...]:
    for opening in openings:
        if opening.get("host_id") == host_id:
            chain = opening.get("host_chain")
            if chain:
                return tuple(chain)
            return (host_id,)
    return (host_id,)


def _chain_reaches(
    guest: Mapping[str, Any],
    host_id: int,
    pieces: Sequence[Mapping[str, Any]],
) -> bool:
    by_id = {
        piece_id: piece
        for piece in pieces
        if (piece_id := _piece_id(piece)) is not None
    }
    cursor = _declared_host_id(guest)
    seen = {_piece_id(guest)}
    steps = 0
    while cursor is not None:
        check_cancelled()
        steps += 1
        if steps > MAX_NESTING_DEPTH or cursor in seen or cursor not in by_id:
            return False
        if cursor == host_id:
            return True
        seen.add(cursor)
        cursor = _declared_host_id(by_id[cursor])
    return False


def _nesting_depth(
    guest: Mapping[str, Any],
    pieces: Sequence[Mapping[str, Any]],
) -> int:
    by_id = {
        piece_id: piece
        for piece in pieces
        if (piece_id := _piece_id(piece)) is not None
    }
    depth = 0
    cursor = _declared_host_id(guest)
    seen: set[int] = set()
    while cursor is not None:
        check_cancelled()
        if cursor in seen or cursor not in by_id:
            return MAX_NESTING_DEPTH + 1
        seen.add(cursor)
        depth += 1
        cursor = _declared_host_id(by_id[cursor])
    return depth






def _declared_host_id(piece: Mapping[str, Any]) -> int | None:
    value = piece.get(GLASS_HOST_PIECE_ID)
    if value in (None, ""):
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _piece_id(piece: Mapping[str, Any]) -> int | None:
    try:
        return int(piece["id"])
    except (KeyError, TypeError, ValueError):
        return None


def _rect(piece: Mapping[str, Any]) -> dict[str, float]:
    return {
        "x": num(piece.get("x")),
        "y": num(piece.get("y")),
        "w": num(piece.get("w")),
        "h": num(piece.get("h")),
    }


def _inset(rect: Mapping[str, float], gap: float) -> dict[str, float]:
    return {
        "x": num(rect["x"]) + gap,
        "y": num(rect["y"]) + gap,
        "w": num(rect["w"]) - (2.0 * gap),
        "h": num(rect["h"]) - (2.0 * gap),
    }


def _edge_gap(kerf_cm: float) -> float:
    gap = max(0.0, num(kerf_cm))
    if gap <= _GEOMETRY_TOLERANCE_CM:
        return _GEOMETRY_TOLERANCE_CM * 2.0
    return gap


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
