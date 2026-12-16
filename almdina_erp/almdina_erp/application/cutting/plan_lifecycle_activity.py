"""Pure helpers for Cutting Plan approval-lifecycle activity (framework-free).

Reads Version ``changed`` status transitions only. Does not invent approvals from
current ``approved_plan`` pointers. Handles both raw English status values and
Frappe ``get_formatted`` / translated labels observed in historical Versions.
"""

from __future__ import annotations

from typing import Any

from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    CANCELLED,
    DRAFT,
    SUPERSEDED,
)


EVENT_PLAN_APPROVED = "plan_approved"
EVENT_PLAN_CANCELLED = "plan_cancelled"
EVENT_PLAN_SUPERSEDED = "plan_superseded"
EVENT_PLAN_AUTO_INVALIDATED = "plan_auto_invalidated"
EVENT_PLAN_SETTINGS = "plan_settings"

LIFECYCLE_EVENT_TYPES: frozenset[str] = frozenset(
    {
        EVENT_PLAN_APPROVED,
        EVENT_PLAN_CANCELLED,
        EVENT_PLAN_SUPERSEDED,
        EVENT_PLAN_AUTO_INVALIDATED,
    }
)

# Frappe Version.get_diff uses get_formatted for Select fields, so historical
# rows may store translated labels rather than the canonical option value.
_STATUS_ALIASES: dict[str, str] = {
    DRAFT: DRAFT,
    APPROVED: APPROVED,
    SUPERSEDED: SUPERSEDED,
    CANCELLED: CANCELLED,
    "draft": DRAFT,
    "approved": APPROVED,
    "superseded": SUPERSEDED,
    "cancelled": CANCELLED,
    "canceled": CANCELLED,
    "مسودة": DRAFT,
    "معتمد": APPROVED,
    "تم استبدالها بنسخة أحدث": SUPERSEDED,
    "ملغى": CANCELLED,
    "ملغي": CANCELLED,
}

_AUTO_INVALIDATE_KIND = "auto_invalidate"
_AUTO_INVALIDATE_REASON = "order_inputs_changed"


def normalize_plan_status(value: Any) -> str | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw in _STATUS_ALIASES:
        return _STATUS_ALIASES[raw]
    lowered = raw.lower()
    if lowered in _STATUS_ALIASES:
        return _STATUS_ALIASES[lowered]
    return None


def _status_transition(version_data: dict[str, Any]) -> tuple[str, str] | None:
    for entry in version_data.get("changed") or []:
        if not (isinstance(entry, (list, tuple)) and len(entry) >= 3):
            continue
        if str(entry[0] or "").strip() != "status":
            continue
        old_status = normalize_plan_status(entry[1])
        new_status = normalize_plan_status(entry[2])
        if not old_status or not new_status or old_status == new_status:
            return None
        return old_status, new_status
    return None


def _auto_invalidate_meta(version_data: dict[str, Any]) -> dict[str, Any] | None:
    meta = version_data.get("almdina_plan_lifecycle")
    if not isinstance(meta, dict):
        return None
    if str(meta.get("kind") or "").strip() != _AUTO_INVALIDATE_KIND:
        return None
    return {
        "kind": _AUTO_INVALIDATE_KIND,
        "reason": str(meta.get("reason") or _AUTO_INVALIDATE_REASON).strip()
        or _AUTO_INVALIDATE_REASON,
    }


def extract_approved_by(version_data: dict[str, Any] | None) -> str | None:
    """Return approved_by from the same Version when present (approve path)."""

    if not isinstance(version_data, dict):
        return None
    for entry in version_data.get("changed") or []:
        if not (isinstance(entry, (list, tuple)) and len(entry) >= 3):
            continue
        if str(entry[0] or "").strip() != "approved_by":
            continue
        new_value = str(entry[2] or "").strip()
        return new_value or None
    return None


def extract_plan_lifecycle_event(
    version_data: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """Classify one Version into a lifecycle activity event, or None."""

    if not isinstance(version_data, dict):
        return None

    transition = _status_transition(version_data)
    if not transition:
        return None
    old_status, new_status = transition
    auto_meta = _auto_invalidate_meta(version_data)

    if old_status == DRAFT and new_status == APPROVED:
        return {
            "event_type": EVENT_PLAN_APPROVED,
            "old_status": old_status,
            "new_status": new_status,
            "approved_by": extract_approved_by(version_data),
            "auto": False,
            "reason": None,
        }

    if old_status == APPROVED and new_status == CANCELLED:
        if auto_meta:
            return {
                "event_type": EVENT_PLAN_AUTO_INVALIDATED,
                "old_status": old_status,
                "new_status": new_status,
                "approved_by": None,
                "auto": True,
                "reason": auto_meta["reason"],
            }
        # Phase 3.4: Approved→Cancelled also happens from order cancel /
        # return-to-draft. Without an explicit provenance marker, stay neutral —
        # do not claim the cutting-plan “cancel approval” button was used.
        return {
            "event_type": EVENT_PLAN_CANCELLED,
            "old_status": old_status,
            "new_status": new_status,
            "approved_by": None,
            "auto": False,
            "reason": None,
            "neutral": True,
        }

    if old_status == APPROVED and new_status == SUPERSEDED:
        return {
            "event_type": EVENT_PLAN_SUPERSEDED,
            "old_status": old_status,
            "new_status": new_status,
            "approved_by": None,
            "auto": False,
            "reason": None,
        }

    return None


def build_auto_invalidate_version_data(
    *,
    old_status: str = APPROVED,
    new_status: str = CANCELLED,
    reason: str = _AUTO_INVALIDATE_REASON,
) -> dict[str, Any]:
    """Payload for a narrow hand-built Version on automatic approval cancel."""

    return {
        "changed": [["status", old_status, new_status]],
        "added": [],
        "removed": [],
        "row_changed": [],
        "almdina_plan_lifecycle": {
            "kind": _AUTO_INVALIDATE_KIND,
            "reason": reason or _AUTO_INVALIDATE_REASON,
        },
    }


__all__ = [
    "EVENT_PLAN_APPROVED",
    "EVENT_PLAN_AUTO_INVALIDATED",
    "EVENT_PLAN_CANCELLED",
    "EVENT_PLAN_SETTINGS",
    "EVENT_PLAN_SUPERSEDED",
    "LIFECYCLE_EVENT_TYPES",
    "build_auto_invalidate_version_data",
    "extract_approved_by",
    "extract_plan_lifecycle_event",
    "normalize_plan_status",
]
