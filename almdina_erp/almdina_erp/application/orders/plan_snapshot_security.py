from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
    canonicalize_snapshot_geometries,
)
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import overlay_radii_mm
from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
    canonicalize_snapshot_manufacturing_requirements,
)
from almdina_erp.almdina_erp.domain.cutting.offcut_policy import (
    canonicalize_snapshot_allocation,
)


# Cutting-plan snapshots are shared with planning, drawing, production, print,
# and DXF surfaces. They are therefore an operational geometry artifact, never a
# financial transport. Financial approval values live in protected permlevel-1
# fields and the dedicated costing services instead.
_FINANCIAL_PLAN_KEYS = frozenset(
    {
        "approved_cost",
        "costing_currency",
        "customer_quote_status",
        "current_price_approval",
        "price_approval_status",
        "special_shape_price_status",
        "special_shape_price_note",
        "special_shape_price_approved_by",
        "special_shape_price_approved_on",
        "clipped_corner_edge_price_status",
        "clipped_corner_edge_price_note",
        "clipped_corner_edge_price_set_by",
        "clipped_corner_edge_price_set_on",
    }
)
_FINANCIAL_PLAN_PREFIXES = (
    "special_shape_price_",
    "clipped_corner_edge_price_",
)


def is_financial_plan_key(key: Any) -> bool:
    """Return whether one JSON key belongs to the financial data boundary."""

    normalized = str(key or "").strip().lower()
    if not normalized:
        return False
    if normalized in _FINANCIAL_PLAN_KEYS:
        return True
    if normalized.endswith("_usd"):
        return True
    return normalized.startswith(_FINANCIAL_PLAN_PREFIXES)


def _sanitize_plan_value(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {
            key: _sanitize_plan_value(item)
            for key, item in value.items()
            if not is_financial_plan_key(key)
        }
    if isinstance(value, list):
        return [_sanitize_plan_value(item) for item in value]
    if isinstance(value, tuple):
        return [_sanitize_plan_value(item) for item in value]
    return value


def sanitize_plan_snapshot(
    value: Any,
    *,
    tool_radii_mm: Mapping[str, Any] | None = None,
    retain_historical_overlay_margin: bool = False,
) -> Any:
    """Return safe operational plan data with trusted persisted contracts.

    Financial metadata is removed recursively. Declared public DXF ``geometry``
    and manufacturing-requirement contracts are validated and canonicalized;
    malformed declared contracts are rejected instead of being silently discarded.
    Legacy plans that do not declare either contract remain unchanged here; the
    manufacturing/export lifecycle decides whether legacy absence is acceptable.
    """

    sanitized = _sanitize_plan_value(value)
    # Allocation metadata belongs only to an actual plan that already owns at
    # least one physical source. Empty/specialized safe payloads must remain
    # byte-semantically unchanged for the historical snapshot boundary.
    if isinstance(sanitized, Mapping) and sanitized.get("sheets"):
        sanitized = canonicalize_snapshot_allocation(sanitized)
    sanitized = canonicalize_snapshot_manufacturing_requirements(sanitized)
    return canonicalize_snapshot_geometries(
        sanitized,
        tool_radii_mm=tool_radii_mm,
        retain_historical_overlay_margin=retain_historical_overlay_margin,
    )


def sanitize_plan_snapshot_json(
    raw: Any,
    *,
    tool_radii_mm: Mapping[str, Any] | None = None,
    retain_historical_overlay_margin: bool = False,
) -> str:
    """Return a safe serialized plan, failing closed on malformed JSON.

    A write passes the plan radii and leaves the historical margin off. A read
    of a stored plan passes the same radii and keeps the old margin so a
    snapshot saved under that margin still opens.
    """

    text = "" if raw is None else str(raw)
    if not text.strip():
        return text

    try:
        parsed = json.loads(text)
    except (TypeError, ValueError):
        # A malformed payload cannot be proven non-financial. Never return or
        # persist the raw text through an operational plan surface.
        return "{}"

    sanitized = sanitize_plan_snapshot(
        parsed,
        tool_radii_mm=tool_radii_mm,
        retain_historical_overlay_margin=retain_historical_overlay_margin,
    )
    if sanitized == parsed:
        return text
    return json.dumps(
        sanitized,
        ensure_ascii=False,
        separators=(",", ":"),
    )


def sanitize_stored_plan_snapshot_json(raw: Any, plan: Any) -> str:
    """Read one stored plan with its own layer diameters.

    The historical host margin remains acceptable here. Saving a new upload
    does not use this function, so a fresh file is still judged by tool radius.
    """

    radii = overlay_radii_mm(plan)
    return sanitize_plan_snapshot_json(
        raw,
        tool_radii_mm=radii or None,
        retain_historical_overlay_margin=True,
    )


__all__ = [
    "is_financial_plan_key",
    "sanitize_plan_snapshot",
    "sanitize_plan_snapshot_json",
    "sanitize_stored_plan_snapshot_json",
]
