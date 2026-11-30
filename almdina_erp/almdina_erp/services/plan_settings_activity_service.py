"""Read-only Cutting Plan settings activity for Door Cutting Order Timeline.

Surfaces existing Cutting Plan ``Version`` rows that touch settings fields.
Does not create Versions on Door Cutting Order or Cutting Plan.
"""

from __future__ import annotations

import json
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, get_datetime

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
    # Settings fields are permlevel 0 today. Still fail closed for any elevated
    # field that lands on the allowlist without a matching read permlevel.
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
        # Bounded: one order's plan history, not global Version scan.
        limit=500,
    )
    visible: list[dict[str, Any]] = []
    for row in rows:
        capability = _source_capability(str(row.get("source_type") or ""))
        if not capability:
            continue
        if not cutting_plan_capability_allowed(order, capability, user=user):
            continue
        if str(row.get("status") or "") == "Approved":
            # Approved tip visibility follows VIEW_APPROVED when present; still
            # allow historical settings activity when the source view capability
            # already passed (settings are not an approved-snapshot secret).
            pass
        visible.append(row)
    return visible


def _load_version_rows(
    plan_names: list[str],
    *,
    before: str | None,
    scan_limit: int,
) -> list[dict[str, Any]]:
    if not plan_names:
        return []
    filters: dict[str, Any] = {
        "ref_doctype": "Cutting Plan",
        "docname": ["in", plan_names],
    }
    if before:
        # Exclusive upper bound so pagination does not repeat the previous page.
        filters["creation"] = ["<", get_datetime(before)]
    return frappe.get_all(
        "Version",
        filters=filters,
        fields=["name", "owner", "creation", "docname", "data"],
        order_by="creation desc",
        limit=scan_limit,
    )


def build_order_plan_settings_activity(
    order: Any,
    *,
    user: str | None = None,
    limit: int = _DEFAULT_LIMIT,
    before: str | None = None,
) -> dict[str, Any]:
    """Assemble sanitized settings-activity events for one Door Cutting Order."""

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
            "limit": page_limit,
        }

    readable = _readable_settings_fields(resolved_user)
    can_open = _can_open_version(resolved_user)

    events: list[dict[str, Any]] = []
    scanned = 0
    cursor = before
    has_more = False
    seen_versions: set[str] = set()

    while len(events) < page_limit and scanned < _VERSION_SCAN_CAP:
        batch_size = min(_VERSION_BATCH, _VERSION_SCAN_CAP - scanned)
        rows = _load_version_rows(plan_names, before=cursor, scan_limit=batch_size)
        if not rows:
            break
        scanned += len(rows)
        for idx, row in enumerate(rows):
            version_name = str(row.get("name") or "")
            if not version_name or version_name in seen_versions:
                continue
            seen_versions.add(version_name)
            plan_name = str(row.get("docname") or "")
            plan = plan_by_name.get(plan_name)
            if not plan:
                # Fail closed: Version must belong to a plan already scoped to
                # this order and visible to the user.
                continue
            data = _parse_version_data(row.get("data"))
            changes = extract_plan_settings_changes(data, readable_fields=readable)
            if not changes:
                # Recalculation / lifecycle Versions without settings edits.
                continue
            events.append(
                {
                    "version_name": version_name,
                    "creation": str(row.get("creation") or ""),
                    "owner": str(row.get("owner") or ""),
                    "plan_name": plan_name,
                    "plan_revision": cint(plan.get("revision")),
                    "plan_status": str(plan.get("status") or ""),
                    "source_type": str(plan.get("source_type") or ""),
                    "can_open_version": can_open,
                    "changes": changes,
                }
            )
            if len(events) >= page_limit:
                # More Version rows may remain in this batch or later pages.
                has_more = (idx + 1) < len(rows) or len(rows) >= batch_size
                break
        cursor = str(rows[-1].get("creation") or "") or cursor
        if len(rows) < batch_size:
            break
        if len(events) >= page_limit:
            break
        if scanned >= _VERSION_SCAN_CAP and len(events) < page_limit:
            # Hit the scan budget with a short page — signal more may exist.
            has_more = True
            break

    next_before = events[-1]["creation"] if events and has_more else None

    return {
        "order_name": order.name,
        "events": events,
        "has_more": bool(has_more),
        "next_before": next_before,
        "limit": page_limit,
    }


@frappe.whitelist()
def get_order_plan_settings_activity(
    order_name: str,
    limit: int | str | None = None,
    before: str | None = None,
) -> dict[str, Any]:
    """Whitelist RPC: sanitized Cutting Plan settings Versions for one order."""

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
    )


__all__ = [
    "build_order_plan_settings_activity",
    "get_order_plan_settings_activity",
]
