"""Pure helpers for Door Cutting Order operations / shop-floor activity.

Maps Production Stage Event rows (and allowlisted detail keys) into timeline
event payloads. Does not invent events from current order status.
"""

from __future__ import annotations

import json
from typing import Any


EVENT_ORDER_DISPATCHED = "order_dispatched"
EVENT_STAGE_STARTED = "stage_started"
EVENT_STAGE_FINISHED = "stage_finished"
EVENT_STAGE_HANDED_OFF = "stage_handed_off"
EVENT_STAGE_READY_FOR_DELIVERY = "stage_ready_for_delivery"
EVENT_WORKER_REASSIGNED = "worker_reassigned"
EVENT_STAGE_REVERTED = "stage_reverted"
EVENT_STAGE_CANCELLED = "stage_cancelled"
EVENT_STAGE_PAUSED = "stage_paused"
EVENT_STAGE_RESUMED = "stage_resumed"
EVENT_STAGE_CREATED = "stage_created"

# Detail keys that may be copied into the sanitized payload (never raw JSON).
_DETAILS_ALLOWLIST: frozenset[str] = frozenset(
    {
        "path",
        "assignee",
        "assigned_to",
        "previous_assignee",
        "reassigned_by",
        "from_stage",
        "next_stage_type",
        "reason",
        "previous_status",
        "target",
        "shop_floor_dispatch",
        "shop_floor_handoff",
        "shop_floor_reassignment",
        "shop_floor_revert",
        "shop_floor",
        "handoff",
        "reopened",
        "completed_qty",
    }
)


def parse_stage_event_details(raw: Any) -> dict[str, Any]:
    if raw is None or raw == "":
        return {}
    if isinstance(raw, dict):
        data = raw
    elif isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError, json.JSONDecodeError):
            return {}
        data = parsed if isinstance(parsed, dict) else {}
    else:
        return {}
    out: dict[str, Any] = {}
    for key, value in data.items():
        name = str(key or "").strip()
        if name not in _DETAILS_ALLOWLIST:
            continue
        if isinstance(value, (dict, list)):
            continue
        out[name] = value
    return out


def classify_production_stage_event(
    *,
    event_type: str,
    details: dict[str, Any] | None,
) -> dict[str, Any] | None:
    """Return a classified operations event, or None when not user-facing."""

    kind = str(event_type or "").strip()
    info = dict(details or {})

    if kind == "Created" and info.get("shop_floor_dispatch"):
        return {
            "event_type": EVENT_ORDER_DISPATCHED,
            "details": info,
        }
    if kind == "Created" and info.get("shop_floor_handoff"):
        return {
            "event_type": EVENT_STAGE_HANDED_OFF,
            "details": info,
        }
    if kind == "Created":
        return {
            "event_type": EVENT_STAGE_CREATED,
            "details": info,
        }
    if kind == "Start":
        return {
            "event_type": EVENT_STAGE_STARTED,
            "details": info,
        }
    if kind == "Finish":
        if info.get("handoff") and not info.get("next_stage_type"):
            return {
                "event_type": EVENT_STAGE_READY_FOR_DELIVERY,
                "details": info,
            }
        return {
            "event_type": EVENT_STAGE_FINISHED,
            "details": info,
        }
    if kind == "Override" and info.get("shop_floor_reassignment"):
        return {
            "event_type": EVENT_WORKER_REASSIGNED,
            "details": info,
        }
    if kind == "Override" and info.get("shop_floor_revert"):
        return {
            "event_type": EVENT_STAGE_REVERTED,
            "details": info,
        }
    if kind == "Cancel":
        return {
            "event_type": EVENT_STAGE_CANCELLED,
            "details": info,
        }
    if kind == "Pause":
        return {
            "event_type": EVENT_STAGE_PAUSED,
            "details": info,
        }
    if kind == "Resume":
        return {
            "event_type": EVENT_STAGE_RESUMED,
            "details": info,
        }
    if kind == "Override":
        # Generic override without shop-floor flags — still a real audit row.
        return {
            "event_type": EVENT_WORKER_REASSIGNED
            if ("assignee" in info or "previous_assignee" in info)
            else EVENT_STAGE_REVERTED,
            "details": info,
        }
    return None


__all__ = [
    "EVENT_ORDER_DISPATCHED",
    "EVENT_STAGE_CANCELLED",
    "EVENT_STAGE_CREATED",
    "EVENT_STAGE_FINISHED",
    "EVENT_STAGE_HANDED_OFF",
    "EVENT_STAGE_PAUSED",
    "EVENT_STAGE_READY_FOR_DELIVERY",
    "EVENT_STAGE_RESUMED",
    "EVENT_STAGE_REVERTED",
    "EVENT_STAGE_STARTED",
    "EVENT_WORKER_REASSIGNED",
    "classify_production_stage_event",
    "parse_stage_event_details",
]
