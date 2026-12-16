from __future__ import annotations

from typing import Any

import frappe
from frappe import _
from frappe.utils import now_datetime

from almdina_erp.almdina_erp.application.orders.lifecycle_permissions import (
    ACTION_CAPABILITIES,
    OrderLifecycleAction,
    build_lifecycle_context,
    capability_for_action,
    decide_lifecycle_action,
)
from almdina_erp.almdina_erp.infrastructure.frappe.authorization_gateway import (
    document_has_capability,
)
from almdina_erp.almdina_erp.services.order_edit_policy import user_can_edit_order


def _locked_order(order_name: str) -> Any:
    frappe.db.sql(
        "select name from `tabDoor Cutting Order` where name = %s for update",
        (order_name,),
    )
    order = frappe.get_doc("Door Cutting Order", order_name)
    order.check_permission("read")
    return order


def require_lifecycle_action(order: Any, action: str) -> None:
    capability = capability_for_action(action)
    has_permission = document_has_capability(order, capability)
    decision = decide_lifecycle_action(
        action=action,
        status=getattr(order, "status", None),
        revision_state=getattr(order, "revision_state", None),
        has_capability=has_permission,
    )
    if decision.allowed:
        return
    exception = frappe.PermissionError if not has_permission else frappe.ValidationError
    frappe.throw(_(decision.reason), exception)


def lifecycle_context_for_order(order: Any) -> dict[str, object]:
    capability_flags = {
        capability: document_has_capability(order, capability)
        for capability in set(ACTION_CAPABILITIES.values())
    }
    context = build_lifecycle_context(
        status=getattr(order, "status", None),
        revision_state=getattr(order, "revision_state", None),
        capability_flags=capability_flags,
    )
    return {
        **context,
        "order_name": order.name,
        "docstatus": int(getattr(order, "docstatus", 0) or 0),
    }


def _edit_recovery_fields(order: Any, permission: str) -> dict[str, list[str]]:
    levels = {0, *order.get_permlevel_access(permission)}
    result = {}
    for group, meta in (
        ("header", order.meta),
        ("piece", frappe.get_meta("Door Cutting Order Detail")),
    ):
        result[group] = [
            field.fieldname
            for field in meta.fields
            if int(field.permlevel or 0) in levels
            and not field.get("mask")
            and (
                permission == "read"
                or not (field.get("read_only") or field.get("is_virtual") or field.get("disabled"))
            )
        ]
    return result


@frappe.whitelist()
def get_order_lifecycle_context(order_name: str, include_edit_recovery: bool = False) -> dict[str, object]:
    order = frappe.get_doc("Door Cutting Order", order_name)
    order.check_permission("read")
    context = lifecycle_context_for_order(order)
    if not include_edit_recovery:
        return context
    pre_dispatch_draft = context["docstatus"] == 0 and user_can_edit_order(
        order.status,
        revision_state=order.revision_state,
        current_production_stage=order.current_production_stage,
    )
    eligible = pre_dispatch_draft and context["editable"] is True
    return {
        **context,
        "modified": str(order.modified),
        "edit_recovery_eligible": eligible,
        "edit_recovery_pre_dispatch": pre_dispatch_draft,
        "edit_recovery_read_fields": _edit_recovery_fields(order, "read") if eligible else {},
        "edit_recovery_write_fields": _edit_recovery_fields(order, "write") if eligible else {},
    }


@frappe.whitelist()
def submit_order_for_review(order_name: str) -> dict[str, Any]:
    """Move an editable order to review without coupling the action to a role."""

    order = _locked_order(order_name)
    require_lifecycle_action(order, OrderLifecycleAction.SUBMIT_FOR_REVIEW)

    order.flags.allow_status_transition = True
    order.status = "Pending Review"
    order.save(ignore_permissions=True)
    from almdina_erp.almdina_erp.services.user_display_name_service import (
        actor_display_name,
    )

    order.add_comment(
        "Comment",
        text=_("Order submitted for review by {0} on {1}.").format(
            actor_display_name(),
            now_datetime(),
        ),
    )
    return {
        "name": order.name,
        "status": order.status,
        "lifecycle": lifecycle_context_for_order(order),
    }


__all__ = [
    "get_order_lifecycle_context",
    "lifecycle_context_for_order",
    "require_lifecycle_action",
    "submit_order_for_review",
]
