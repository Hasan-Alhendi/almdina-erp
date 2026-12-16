"""Read-only Cutting Plan activity for Door Cutting Order Timeline.

Surfaces existing Cutting Plan ``Version`` rows for:
- plan settings edits (Phase 3.2)
- approval lifecycle transitions (Phase 3.3)

Does not create Versions on Door Cutting Order. Automatic invalidation Versions
are written by ``cutting_plan_invalidation_service`` when status changes via
``db.set_value``.
"""

from __future__ import annotations

import json
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, get_datetime

from almdina_erp.almdina_erp.application.cutting.plan_lifecycle_activity import (
    EVENT_PLAN_SETTINGS,
    LIFECYCLE_EVENT_TYPES,
    extract_plan_lifecycle_event,
)
from almdina_erp.almdina_erp.application.cutting.plan_settings_activity import (
    PLAN_SETTINGS_ACTIVITY_FIELDS,
    extract_plan_settings_changes,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    BOARD_EDITOR,
    SYSTEM,
    UPLOADED_DXF,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    cutting_plan_capability_allowed,
    require_cutting_plan_capability,
)


_DEFAULT_LIMIT = 50
_MAX_LIMIT = 100
_VERSION_SCAN_CAP = 400
_VERSION_BATCH = 80

_SOURCE_CAPABILITY = {
    SYSTEM: Capability.VIEW_SYSTEM_CUTTING_PLAN,
    UPLOADED_DXF: Capability.VIEW_UPLOADED_CUTTING_PLAN,
    # Board Editor surface follows the system-plan visibility gate used by the
    # cutting-plan workspace payload (not a separate view_* capability).
    BOARD_EDITOR: Capability.VIEW_SYSTEM_CUTTING_PLAN,
}


def _normalize_limit(limit: int | str | None) -> int:
    value = cint(limit) if limit is not None else _DEFAULT_LIMIT
    if value <= 0:
        return _DEFAULT_LIMIT
    return min(value, _MAX_LIMIT)


def _parse_version_data(raw: Any) -> dict[str, Any] | None:
    if raw is None or raw == "":
        return None
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str):
        return None
    try:
        parsed = json.loads(raw)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def _readable_settings_fields(user: str) -> frozenset[str]:
    """Intersect the settings allowlist with Cutting Plan field-level access."""

    meta = frappe.get_meta("Cutting Plan")
    try:
        allowed_levels = set(meta.get_permlevel_access("read", user=user) or [0])
    except TypeError:
        allowed_levels = set(meta.get_permlevel_access("read") or [0])
    except Exception:
        allowed_levels = {0}
    if not allowed_levels:
        allowed_levels = {0}

    readable: set[str] = set()
    for fieldname in PLAN_SETTINGS_ACTIVITY_FIELDS:
        df = meta.get_field(fieldname)
        if not df:
            continue
        level = cint(getattr(df, "permlevel", 0) or 0)
        if level in allowed_levels:
            readable.add(fieldname)
    return frozenset(readable)


def _can_open_version(user: str) -> bool:
    if user == "Administrator":
        return True
    try:
        return bool(frappe.has_permission("Version", "read", user=user))
    except Exception:
        return False


def _source_capability(source_type: str) -> str | None:
    return _SOURCE_CAPABILITY.get(str(source_type or "").strip())


def _visible_plans_for_order(order: Any, user: str) -> list[dict[str, Any]]:
    """Return Cutting Plans owned by the order that the user may view."""

    rows = frappe.get_all(
        "Cutting Plan",
        filters={
            "door_cutting_order": order.name,
            "plan_kind": "Order",
        },
        fields=["name", "source_type", "revision", "status", "creation"],
        order_by="creation asc",
        limit=500,
    )
    visible: list[dict[str, Any]] = []
    for row in rows:
        capability = _source_capability(str(row.get("source_type") or ""))
        if not capability:
            continue
        if not cutting_plan_capability_allowed(order, capability, user=user):
            continue
        # Approved tip visibility is not required for historical status/settings
        # activity once the source view capability already passed.
        visible.append(row)
    return visible


def _load_version_rows(
    plan_names: list[str],
    *,
    before: str | None,
    scan_limit: int,
    inclusive: bool = False,
) -> list[dict[str, Any]]:
    if not plan_names:
        return []
    filters: dict[str, Any] = {
        "ref_doctype": "Cutting Plan",
        "docname": ["in", plan_names],
    }
    if before:
        filters["creation"] = ["<=" if inclusive else "<", get_datetime(before)]
    return frappe.get_all(
        "Version",
        filters=filters,
        fields=["name", "owner", "creation", "docname", "data"],
        order_by="creation desc, name desc",
        limit=scan_limit,
    )


def _event_identity(version_name: str, event_type: str) -> str:
    return f"{version_name}:{event_type}"


def _base_event(
    *,
    version_name: str,
    creation: str,
    owner: str,
    plan: dict[str, Any],
    plan_name: str,
    can_open: bool,
    event_type: str,
) -> dict[str, Any]:
    return {
        "event_id": _event_identity(version_name, event_type),
        "event_type": event_type,
        "version_name": version_name,
        "creation": creation,
        "owner": owner,
        "plan_name": plan_name,
        "plan_revision": cint(plan.get("revision")),
        "plan_status": str(plan.get("status") or ""),
        "source_type": str(plan.get("source_type") or ""),
        "can_open_version": can_open,
    }


def _events_from_version_row(
    row: dict[str, Any],
    *,
    plan: dict[str, Any],
    readable: frozenset[str],
    can_open: bool,
) -> list[dict[str, Any]]:
    """Emit zero or more sanitized activity events from one Cutting Plan Version.

    Lifecycle and settings from the same Version stay separate events with
    distinct ``event_id`` values so neither hides the other under pagination.
    """

    version_name = str(row.get("name") or "")
    plan_name = str(row.get("docname") or "")
    creation = str(row.get("creation") or "")
    owner = str(row.get("owner") or "")
    data = _parse_version_data(row.get("data"))
    if not version_name or not data:
        return []

    emitted: list[dict[str, Any]] = []

    lifecycle = extract_plan_lifecycle_event(data)
    if lifecycle:
        event = _base_event(
            version_name=version_name,
            creation=creation,
            owner=owner,
            plan=plan,
            plan_name=plan_name,
            can_open=can_open,
            event_type=str(lifecycle["event_type"]),
        )
        event.update(
            {
                "old_status": lifecycle.get("old_status"),
                "new_status": lifecycle.get("new_status"),
                "approved_by": lifecycle.get("approved_by"),
                "auto": bool(lifecycle.get("auto")),
                "neutral": bool(lifecycle.get("neutral")),
                "reason": lifecycle.get("reason"),
                "changes": [],
            }
        )
        emitted.append(event)

    changes = extract_plan_settings_changes(data, readable_fields=readable)
    if changes:
        event = _base_event(
            version_name=version_name,
            creation=creation,
            owner=owner,
            plan=plan,
            plan_name=plan_name,
            can_open=can_open,
            event_type=EVENT_PLAN_SETTINGS,
        )
        event["changes"] = changes
        emitted.append(event)

    return emitted


def build_order_plan_settings_activity(
    order: Any,
    *,
    user: str | None = None,
    limit: int = _DEFAULT_LIMIT,
    before: str | None = None,
    before_event_id: str | None = None,
) -> dict[str, Any]:
    """Assemble sanitized Cutting Plan activity events for one Door Cutting Order.

    Includes settings edits and approval lifecycle transitions. Events are
    ordered by Version ``creation`` descending. Pagination uses ``before`` plus
    optional ``before_event_id`` so same-timestamp / multi-event Versions are not
    dropped between pages.
    """

    resolved_user = str(user or frappe.session.user or "")
    if not resolved_user or resolved_user == "Guest":
        frappe.throw(_("يجب تسجيل الدخول."), frappe.PermissionError)

    order.check_permission("read")
    require_cutting_plan_capability(
        order,
        Capability.VIEW_CUTTING_PLAN,
        user=resolved_user,
        message=_("لا تملك صلاحية عرض بيانات خطة القص لهذا الطلب."),
    )

    page_limit = _normalize_limit(limit)
    plans = _visible_plans_for_order(order, resolved_user)
    plan_by_name = {str(row["name"]): row for row in plans}
    plan_names = list(plan_by_name.keys())
    if not plan_names:
        return {
            "order_name": order.name,
            "events": [],
            "has_more": False,
            "next_before": None,
            "next_before_event_id": None,
            "limit": page_limit,
        }

    readable = _readable_settings_fields(resolved_user)
    can_open = _can_open_version(resolved_user)

    events: list[dict[str, Any]] = []
    scanned = 0
    cursor = str(before or "").strip() or None
    cursor_event_id = str(before_event_id or "").strip() or None
    has_more = False
    seen_event_ids: set[str] = set()
    past_cursor = not cursor_event_id
    inclusive = bool(cursor_event_id)

    while len(events) < page_limit and scanned < _VERSION_SCAN_CAP:
        batch_size = min(_VERSION_BATCH, _VERSION_SCAN_CAP - scanned)
        rows = _load_version_rows(
            plan_names,
            before=cursor,
            scan_limit=batch_size,
            inclusive=inclusive and scanned == 0,
        )
        if not rows:
            break
        scanned += len(rows)
        for idx, row in enumerate(rows):
            plan_name = str(row.get("docname") or "")
            plan = plan_by_name.get(plan_name)
            if not plan:
                continue
            for event in _events_from_version_row(
                row,
                plan=plan,
                readable=readable,
                can_open=can_open,
            ):
                event_id = str(event.get("event_id") or "")
                if not event_id or event_id in seen_event_ids:
                    continue
                if not past_cursor:
                    if event_id == cursor_event_id:
                        past_cursor = True
                    continue
                seen_event_ids.add(event_id)
                event = dict(event)
                event["event_categories"] = ["plans"]
                events.append(event)
                if len(events) >= page_limit:
                    has_more = (idx + 1) < len(rows) or len(rows) >= batch_size
                    break
            if len(events) >= page_limit:
                break
        cursor = str(rows[-1].get("creation") or "") or cursor
        inclusive = False
        if len(rows) < batch_size:
            break
        if len(events) >= page_limit:
            break
        if scanned >= _VERSION_SCAN_CAP and len(events) < page_limit:
            has_more = True
            break

    next_before = events[-1]["creation"] if events and has_more else None
    next_before_event_id = events[-1]["event_id"] if events and has_more else None

    from almdina_erp.almdina_erp.services.user_display_name_service import (
        attach_user_labels,
    )

    return attach_user_labels(
        {
            "order_name": order.name,
            "events": events,
            "has_more": bool(has_more),
            "next_before": next_before,
            "next_before_event_id": next_before_event_id,
            "limit": page_limit,
        },
        events,
    )


@frappe.whitelist()
def get_order_plan_settings_activity(
    order_name: str,
    limit: int | str | None = None,
    before: str | None = None,
    before_event_id: str | None = None,
) -> dict[str, Any]:
    """Whitelist RPC: sanitized Cutting Plan activity Versions for one order."""

    name = str(order_name or "").strip()
    if not name:
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    if not frappe.db.exists("Door Cutting Order", name):
        frappe.throw(_("طلب القص غير موجود."), frappe.ValidationError)

    # Never accept plan names from the client — ownership is resolved server-side.
    order = frappe.get_doc("Door Cutting Order", name)
    return build_order_plan_settings_activity(
        order,
        user=frappe.session.user,
        limit=_normalize_limit(limit),
        before=str(before).strip() if before else None,
        before_event_id=str(before_event_id).strip() if before_event_id else None,
    )


__all__ = [
    "LIFECYCLE_EVENT_TYPES",
    "build_order_plan_settings_activity",
    "get_order_plan_settings_activity",
]
