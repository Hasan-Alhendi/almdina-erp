"""Read-only operations / shop-floor activity for Door Cutting Order Timeline.

Primary source: Production Stage Event rows scoped to the order.
Does not invent events from current status. Does not return details_json raw.
"""

from __future__ import annotations

from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, get_datetime

from almdina_erp.almdina_erp.application.orders.operations_activity import (
    classify_production_stage_event,
    parse_stage_event_details,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.authorization_gateway import (
    document_has_capability,
)
from almdina_erp.almdina_erp.services.user_display_name_service import attach_user_labels


_DEFAULT_LIMIT = 50
_MAX_LIMIT = 100


def _normalize_limit(limit: int | str | None) -> int:
    value = cint(limit) if limit is not None else _DEFAULT_LIMIT
    if value <= 0:
        return _DEFAULT_LIMIT
    return min(value, _MAX_LIMIT)


def _stage_labels(stage_names: list[str]) -> dict[str, dict[str, Any]]:
    if not stage_names:
        return {}
    rows = frappe.get_all(
        "Production Stage",
        filters={"name": ["in", stage_names]},
        fields=[
            "name",
            "stage_type",
            "department_label",
            "sequence",
            "assigned_to",
            "status",
        ],
    )
    return {str(row.name): row for row in rows}


def _can_show_assignees(order: Any, user: str) -> bool:
    if user == "Administrator":
        return True
    return bool(
        document_has_capability(order, Capability.VIEW_SHOP_FLOOR_HISTORY, user=user)
    )


def build_order_operations_activity(
    order: Any,
    *,
    user: str | None = None,
    limit: int = _DEFAULT_LIMIT,
    before: str | None = None,
    before_event_id: str | None = None,
) -> dict[str, Any]:
    resolved_user = str(user or frappe.session.user or "")
    if not resolved_user or resolved_user == "Guest":
        frappe.throw(_("يجب تسجيل الدخول."), frappe.PermissionError)

    order.check_permission("read")
    if not document_has_capability(
        order, Capability.VIEW_SHOP_FLOOR_HISTORY, user=resolved_user
    ):
        # Fail closed for shop-floor history: order readers without the history
        # capability do not receive operational stage events.
        return {
            "order_name": order.name,
            "events": [],
            "has_more": False,
            "next_before": None,
            "next_before_event_id": None,
            "limit": _normalize_limit(limit),
        }

    page_limit = _normalize_limit(limit)
    before_value = str(before or "").strip() or None
    before_event_id = str(before_event_id or "").strip() or None
    filters: dict[str, Any] = {"door_cutting_order": order.name}
    if before_value:
        # Inclusive upper bound when an event_id cursor is present so same-timestamp
        # rows after the previous page boundary are not dropped.
        op = "<=" if before_event_id else "<"
        filters["event_time"] = [op, get_datetime(before_value)]

    rows = frappe.get_all(
        "Production Stage Event",
        filters=filters,
        fields=[
            "name",
            "production_stage",
            "stage_type",
            "event_type",
            "event_time",
            "actor",
            "details_json",
            "creation",
        ],
        order_by="event_time desc, name desc",
        # Extra rows: detect has_more and absorb same-timestamp cursor skips.
        limit=page_limit + 20,
    )

    stage_map = _stage_labels(
        [str(row.production_stage) for row in rows if row.production_stage]
    )
    show_assignees = _can_show_assignees(order, resolved_user)

    events: list[dict[str, Any]] = []
    seen: set[str] = set()
    past_cursor = not before_event_id
    for row in rows:
        event_name = str(row.name or "")
        if not event_name or event_name in seen:
            continue
        event_id = f"pse:{event_name}"
        if not past_cursor:
            if event_id == before_event_id:
                past_cursor = True
            continue
        details = parse_stage_event_details(row.details_json)
        classified = classify_production_stage_event(
            event_type=str(row.event_type or ""),
            details=details,
        )
        if not classified:
            continue
        seen.add(event_name)
        stage = stage_map.get(str(row.production_stage or ""), {})
        department_label = str(
            stage.get("department_label")
            or row.stage_type
            or stage.get("stage_type")
            or ""
        ).strip()
        payload_details = dict(classified["details"])
        if not show_assignees:
            for key in (
                "assignee",
                "assigned_to",
                "previous_assignee",
                "reassigned_by",
            ):
                payload_details.pop(key, None)

        events.append(
            {
                "event_id": event_id,
                "event_type": classified["event_type"],
                "event_categories": ["production"],
                "source": "production_stage_event",
                "source_name": event_name,
                "creation": str(row.event_time or row.creation or ""),
                "owner": str(row.actor or ""),
                "stage_name": str(row.production_stage or ""),
                "stage_type": str(row.stage_type or stage.get("stage_type") or ""),
                "department_label": department_label,
                "details": payload_details,
                "can_open_source": False,
            }
        )
        if len(events) > page_limit:
            break

    has_more = len(events) > page_limit
    events = events[:page_limit]
    next_before = events[-1]["creation"] if events and has_more else None
    next_before_event_id = events[-1]["event_id"] if events and has_more else None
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
def get_order_operations_activity(
    order_name: str,
    limit: int | str | None = None,
    before: str | None = None,
    before_event_id: str | None = None,
) -> dict[str, Any]:
    name = str(order_name or "").strip()
    if not name:
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    if not frappe.db.exists("Door Cutting Order", name):
        frappe.throw(_("طلب القص غير موجود."), frappe.ValidationError)

    order = frappe.get_doc("Door Cutting Order", name)
    return build_order_operations_activity(
        order,
        user=frappe.session.user,
        limit=_normalize_limit(limit),
        before=str(before).strip() if before else None,
        before_event_id=str(before_event_id).strip() if before_event_id else None,
    )


__all__ = [
    "build_order_operations_activity",
    "get_order_operations_activity",
]
