"""Physical inset frames and occupied spans shared by readers and positioning."""

from __future__ import annotations

from typing import Any

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import DxfGeometrySnapshotError
from almdina_erp.almdina_erp.domain.cutting.primitives import num


def resolved_sheet_trim_cm(
    sheet: dict[str, Any] | None,
    plan: dict[str, Any] | None = None,
    *,
    axis: str,
) -> float:
    """Trim that places usable-frame coordinates on the physical board.

    Piece ``x``/``y`` stay in the sheet's usable frame: top-left origin, x to
    the right, y downward, centimetres. Physical position is that coordinate
    plus this trim. An explicit sheet value, including zero, wins. A missing
    value is recovered from ``full - usable`` before the plan-level applied
    trim, so a plan-wide zero does not erase a sheet that recovered slack.
    Equal full/usable dimensions prove zero trim; preferred trim must not
    invent an inset. Contradictory dimensions cannot prove a physical frame.
    """

    source = sheet or {}
    owner = plan or {}
    trim_key = "applied_trim_width_cm" if axis == "x" else "applied_trim_length_cm"
    if trim_key in source and source.get(trim_key) is not None:
        return max(0.0, num(source.get(trim_key)))

    kind = str(source.get("source_type") or "Full Board").strip().lower()
    if kind not in {"", "full board", "full_board"}:
        if trim_key in owner and owner.get(trim_key) is not None:
            return max(0.0, num(owner.get(trim_key)))
        return 0.0

    full_key = "full_width_cm" if axis == "x" else "full_length_cm"
    usable_key = "usable_width_cm" if axis == "x" else "usable_length_cm"
    size_key = "w" if axis == "x" else "h"
    sheet_full = num(source.get(full_key))
    sheet_usable = num(source.get(usable_key)) or num(source.get(size_key))
    if sheet_full > 0 and sheet_usable > 0:
        if sheet_usable > sheet_full:
            raise DxfGeometrySnapshotError("sheet usable dimensions exceed physical dimensions.")
        return (sheet_full - sheet_usable) / 2.0

    if trim_key in owner and owner.get(trim_key) is not None:
        return max(0.0, num(owner.get(trim_key)))

    plan_full_key = "full_board_width_cm" if axis == "x" else "full_board_length_cm"
    plan_usable_key = "usable_board_width_cm" if axis == "x" else "usable_board_length_cm"
    plan_full = num(owner.get(plan_full_key))
    plan_usable = num(owner.get(plan_usable_key))
    if plan_full > 0 and plan_usable > 0:
        if plan_usable > plan_full:
            raise DxfGeometrySnapshotError("plan usable dimensions exceed physical dimensions.")
        return (plan_full - plan_usable) / 2.0
    return max(0.0, num(owner.get("trim_cm")))


def physical_edge_margins_mm(
    sheet: dict[str, Any],
    plan: dict[str, Any] | None = None,
) -> dict[str, float]:
    """Door-to-board gaps in millimetres, in the physical sheet frame.

    ``top`` is the gap above the highest door. ``bottom`` is the gap under the
    lowest door. A gap of zero is an original board edge.
    """

    pieces = list(sheet.get("pieces") or [])
    trim_w = resolved_sheet_trim_cm(sheet, plan, axis="x")
    trim_h = resolved_sheet_trim_cm(sheet, plan, axis="y")
    full_w = num(sheet.get("full_width_cm")) or num((plan or {}).get("full_board_width_cm"))
    full_h = num(sheet.get("full_length_cm")) or num((plan or {}).get("full_board_length_cm"))
    if not pieces:
        return {"left": 0.0, "right": 0.0, "top": 0.0, "bottom": 0.0}
    min_x = min(num(piece.get("x")) for piece in pieces)
    max_x = max(num(piece.get("x")) + num(piece.get("w")) for piece in pieces)
    min_y = min(num(piece.get("y")) for piece in pieces)
    max_y = max(num(piece.get("y")) + num(piece.get("h")) for piece in pieces)
    return {
        "left": round((trim_w + min_x) * 10, 3),
        "right": round((full_w - trim_w - max_x) * 10, 3),
        "top": round((trim_h + min_y) * 10, 3),
        "bottom": round((full_h - trim_h - max_y) * 10, 3),
    }


def _occupied_span(pieces: list[dict[str, Any]], axis: str) -> tuple[float, float]:
    if axis == "x":
        start = min(num(piece.get("x")) for piece in pieces)
        end = max(num(piece.get("x")) + num(piece.get("w")) for piece in pieces)
        return start, end
    start = min(num(piece.get("y")) for piece in pieces)
    end = max(num(piece.get("y")) + num(piece.get("h")) for piece in pieces)
    return start, end
