"""Read-only historical Door Cutting Order Version activity for Timeline.

Fetches Versions beyond Frappe form load's first-10 window. Never returns raw
``Version.data``. Never accepts a client-supplied doctype/docname other than the
order name used for ownership checks.
"""

from __future__ import annotations

import json
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, get_datetime

from almdina_erp.almdina_erp.application.orders.order_version_activity import (
    CATEGORY_ALL,
    CATEGORY_FILTERS,
    classify_order_version_categories,
    order_version_event_id,
    sanitize_order_version_data,
    version_matches_category,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.authorization_gateway import (
    document_has_capability,
)


_DEFAULT_LIMIT = 25
_MAX_LIMIT = 50
_SCAN_CAP = 400
_BATCH = 80
_MAX_EXCLUDE = 120
_REF_DOCTYPE = "Door Cutting Order"


def _normalize_limit(limit: int | str | None) -> int:
    value = cint(limit) if limit is not None else _DEFAULT_LIMIT
    if value <= 0:
        return _DEFAULT_LIMIT
    return min(value, _MAX_LIMIT)


def _normalize_category(category: str | None) -> str:
    value = str(category or CATEGORY_ALL).strip() or CATEGORY_ALL
    return value if value in CATEGORY_FILTERS else CATEGORY_ALL


def _parse_exclude_names(raw: Any) -> set[str]:
    if raw is None or raw == "":
        return set()
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except (TypeError, ValueError, json.JSONDecodeError):
            # Single name or comma-separated fallback.
            parts = [part.strip() for part in raw.split(",") if part.strip()]
            return set(parts[:_MAX_EXCLUDE])
        raw = parsed
    if isinstance(raw, (list, tuple, set)):
        out: set[str] = set()
        for item in raw:
            name = str(item or "").strip()
            if name:
                out.add(name)
            if len(out) >= _MAX_EXCLUDE:
                break
        return out
    return set()


def _can_open_version(user: str) -> bool:
    if user == "Administrator":
        return True
    try:
        return bool(frappe.has_permission("Version", "read", user=user))
    except Exception:
        return False


def _can_view_costs(order: Any, user: str) -> bool:
    if user == "Administrator":
        return True
    return bool(document_has_capability(order, Capability.VIEW_COSTS, user=user))


def _load_version_rows(
    order_name: str,
    *,
    before: str | None,
    scan_limit: int,
    inclusive: bool,
) -> list[dict[str, Any]]:
    filters: dict[str, Any] = {
        "ref_doctype": _REF_DOCTYPE,
        "docname": order_name,
    }
    if before:
        filters["creation"] = ["<=" if inclusive else "<", get_datetime(before)]
    return frappe.get_all(
        "Version",
        filters=filters,
        fields=["name", "owner", "creation", "data"],
        order_by="creation desc, name desc",
        limit=scan_limit,
    )


def build_order_version_activity(
    order: Any,
    *,
    user: str | None = None,
    limit: int = _DEFAULT_LIMIT,
    before: str | None = None,
    before_event_id: str | None = None,
    category: str | None = None,
    exclude_names: Any = None,
) -> dict[str, Any]:
    resolved_user = str(user or frappe.session.user or "")
    if not resolved_user or resolved_user == "Guest":
        frappe.throw(_("يجب تسجيل الدخول."), frappe.PermissionError)

    order.check_permission("read")
    page_limit = _normalize_limit(limit)
    selected = _normalize_category(category)
    excluded = _parse_exclude_names(exclude_names)
    include_financial = _can_view_costs(order, resolved_user)
    can_open = _can_open_version(resolved_user)

    events: list[dict[str, Any]] = []
    scanned = 0
    cursor = str(before or "").strip() or None
    cursor_event_id = str(before_event_id or "").strip() or None
    # before_event_id is stored as dco-version:NAME — also accept bare Version name.
    cursor_version = None
    if cursor_event_id:
        if cursor_event_id.startswith("dco-version:"):
            cursor_version = cursor_event_id.split(":", 1)[1].strip() or None
        else:
            cursor_version = cursor_event_id
    past_cursor = not cursor_version
    inclusive = bool(cursor_version) or bool(cursor and excluded)
    has_more = False
    last_scanned_name = ""
    last_scanned_creation = cursor or ""

    while len(events) < page_limit and scanned < _SCAN_CAP:
        batch_size = min(_BATCH, _SCAN_CAP - scanned)
        rows = _load_version_rows(
            order.name,
            before=cursor,
            scan_limit=batch_size,
            inclusive=inclusive and scanned == 0,
        )
        if not rows:
            break
        scanned += len(rows)
        last_scanned_name = str(rows[-1].get("name") or "").strip()
        last_scanned_creation = str(rows[-1].get("creation") or "") or last_scanned_creation
        for idx, row in enumerate(rows):
            version_name = str(row.get("name") or "").strip()
            if not version_name:
                continue
            if not past_cursor:
                if version_name == cursor_version:
                    past_cursor = True
                continue
            if version_name in excluded:
                continue

            sanitized = sanitize_order_version_data(
                row.get("data"),
                include_financial=include_financial,
            )
            if not sanitized:
                continue
            categories = classify_order_version_categories(sanitized)
            if not version_matches_category(categories, selected):
                continue

            events.append(
                {
                    "event_id": order_version_event_id(version_name),
                    "event_categories": categories,
                    "source": "door_cutting_order_version",
                    "version_name": version_name,
                    "creation": str(row.get("creation") or ""),
                    "owner": str(row.get("owner") or ""),
                    "can_open_version": can_open,
                    # Sanitized allowlisted payload only — never raw Version.data.
                    "data": sanitized,
                }
            )
            if len(events) >= page_limit:
                has_more = (idx + 1) < len(rows) or len(rows) >= batch_size
                break

        cursor = last_scanned_creation or cursor
        inclusive = False
        if len(events) >= page_limit:
            break
        if len(rows) < batch_size:
            # Exhausted Version history for this order.
            break
        if scanned >= _SCAN_CAP:
            # Hit scan budget before filling the page — more rows may still exist.
            has_more = True
            break
        # Full batch consumed without filling the page (exclude / filter / sanitize).
        # Continue scanning; do not declare has_more until we stop.

    if events:
        next_before = events[-1]["creation"] if has_more else None
        next_before_event_id = events[-1]["event_id"] if has_more else None
    elif has_more and last_scanned_creation:
        # Empty accepted page but older Versions remain — advance past the scan window.
        next_before = last_scanned_creation
        next_before_event_id = (
            order_version_event_id(last_scanned_name) if last_scanned_name else None
        )
    else:
        next_before = None
        next_before_event_id = None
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
            "category": selected,
        },
        events,
    )


@frappe.whitelist()
def get_order_version_activity(
    order_name: str,
    limit: int | str | None = None,
    before: str | None = None,
    before_event_id: str | None = None,
    category: str | None = None,
    exclude_names: str | None = None,
) -> dict[str, Any]:
    name = str(order_name or "").strip()
    if not name:
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    if not frappe.db.exists(_REF_DOCTYPE, name):
        frappe.throw(_("طلب القص غير موجود."), frappe.ValidationError)

    order = frappe.get_doc(_REF_DOCTYPE, name)
    return build_order_version_activity(
        order,
        user=frappe.session.user,
        limit=_normalize_limit(limit),
        before=str(before).strip() if before else None,
        before_event_id=str(before_event_id).strip() if before_event_id else None,
        category=category,
        exclude_names=exclude_names,
    )


__all__ = [
    "build_order_version_activity",
    "get_order_version_activity",
]
