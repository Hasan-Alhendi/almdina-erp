"""Pure helpers for Cutting Plan settings activity (framework-free).

Filters Version ``changed`` tuples to the settings allowlist used by Door Cutting
Order Activity. Does not invent events: empty allowlist intersection means no
settings-activity event for that Version.
"""

from __future__ import annotations

from typing import Any


# Cutting Plan fieldnames only (not Door Cutting Order workspace aliases).
PLAN_SETTINGS_ACTIVITY_FIELDS: frozenset[str] = frozenset(
    {
        "kerf_mm",
        "trim_margin_mm",
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
        "deduct_edge_thickness",
        "machine_type",
        "optimization_time_limit_sec",
        "optimization_mode",
    }
)

# Display order inside one Version event (stable, human-readable).
PLAN_SETTINGS_ACTIVITY_FIELD_ORDER: tuple[str, ...] = (
    "kerf_mm",
    "trim_margin_mm",
    "liner_tool_diameter_mm",
    "handle_recess_tool_diameter_mm",
    "rear_groove_tool_diameter_mm",
    "deduct_edge_thickness",
    "machine_type",
    "optimization_time_limit_sec",
    "optimization_mode",
)

# Never surface these even if a Version somehow lists them beside settings.
_SENSITIVE_FIELD_MARKERS: tuple[str, ...] = (
    "_usd",
    "cost",
    "rate",
    "price",
    "snapshot",
    "fingerprint",
    "board_rate",
)


def is_sensitive_plan_field(fieldname: str) -> bool:
    name = str(fieldname or "").strip().lower()
    if not name:
        return True
    return any(marker in name for marker in _SENSITIVE_FIELD_MARKERS)


def extract_plan_settings_changes(
    version_data: dict[str, Any] | None,
    *,
    readable_fields: frozenset[str] | set[str] | None = None,
) -> list[dict[str, Any]]:
    """Return allowlisted parent-field changes from one Version data payload.

    ``version_data`` is the parsed Frappe Version JSON
    (``{"changed": [[field, old, new], ...], ...}``). Child-table / added /
    removed rows are ignored: settings live on the Cutting Plan parent.
    """

    if not isinstance(version_data, dict):
        return []

    allow = PLAN_SETTINGS_ACTIVITY_FIELDS
    if readable_fields is not None:
        allow = frozenset(allow.intersection(readable_fields))

    by_field: dict[str, dict[str, Any]] = {}
    for entry in version_data.get("changed") or []:
        if not (isinstance(entry, (list, tuple)) and len(entry) >= 3):
            continue
        fieldname = str(entry[0] or "").strip()
        if fieldname not in allow:
            continue
        if is_sensitive_plan_field(fieldname):
            continue
        old_value = entry[1]
        new_value = entry[2]
        if old_value == new_value:
            continue
        by_field[fieldname] = {
            "fieldname": fieldname,
            "old_value": old_value,
            "new_value": new_value,
        }

    ordered: list[dict[str, Any]] = []
    for fieldname in PLAN_SETTINGS_ACTIVITY_FIELD_ORDER:
        if fieldname in by_field:
            ordered.append(by_field.pop(fieldname))
    # Any unexpected allowlisted field keeps a deterministic secondary order.
    for fieldname in sorted(by_field):
        ordered.append(by_field[fieldname])
    return ordered


__all__ = [
    "PLAN_SETTINGS_ACTIVITY_FIELD_ORDER",
    "PLAN_SETTINGS_ACTIVITY_FIELDS",
    "extract_plan_settings_changes",
    "is_sensitive_plan_field",
]
