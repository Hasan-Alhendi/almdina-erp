from __future__ import annotations

from typing import Any

import frappe
from frappe import _
from frappe.utils import flt

from almdina_erp.almdina_erp.application.orders.plan_snapshot_security import (
    sanitize_plan_snapshot_json,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.authorization_gateway import (
    require_document_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_costing_workspace import (
    authoritative_cost_values,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_runtime_repository import (
    resolve_canonical_cost_plan,
)
from almdina_erp.almdina_erp.services.order_cache_revision import bump_order_cache_revision


def get_order_cost_summary(order_name: str) -> dict[str, Any]:
    order = frappe.get_doc("Door Cutting Order", order_name)
    plan = resolve_canonical_cost_plan(order)
    planned_cost = flt(authoritative_cost_values(order, plan=plan)["total_cost_usd"])

    return {
        "planned_cost_usd": planned_cost,
        # Retained as a zero-valued compatibility key for existing callers.
        # Inventory consumption and variance accounting are outside the product.
        "material_variance_cost_usd": 0.0,
        "actual_cost_usd": planned_cost,
        "variance_usd": 0.0,
    }


def sync_order_costs(order_name: str) -> dict[str, Any]:
    summary = get_order_cost_summary(order_name)
    frappe.db.set_value(
        "Door Cutting Order",
        order_name,
        {
            "actual_cost_usd": summary["actual_cost_usd"],
            "material_variance_cost_usd": summary["material_variance_cost_usd"],
        },
        update_modified=True,
    )
    bump_order_cache_revision(order_name)
    return summary


def _sanitize_cutting_plan_snapshot(doc: Any) -> None:
    """Persist Cutting Plan geometry without embedded financial metadata.

    The radii are the plan's own layer diameters. This second pass runs from
    the document hook after import already accepted the snapshot, so it must
    not fall back to the historical fixed margin.
    """

    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import overlay_radii_mm

    current = str(getattr(doc, "snapshot_json", None) or "")
    if not current:
        return
    radii = overlay_radii_mm(doc, kerf_mm=flt(getattr(doc, "kerf_mm", 0)))
    sanitized = sanitize_plan_snapshot_json(current, tool_radii_mm=radii or None)
    if sanitized == current:
        return

    doc.snapshot_json = sanitized
    if getattr(doc, "name", None):
        frappe.db.set_value(
            "Cutting Plan",
            doc.name,
            "snapshot_json",
            sanitized,
            update_modified=False,
        )


def on_order_plan_update(doc: Any, method: str | None = None) -> None:
    _sanitize_cutting_plan_snapshot(doc)

    if (doc.plan_kind or "Order") != "Order" or doc.status != "Approved" or not doc.door_cutting_order:
        return

    # Approval persistence runs immediately before the DCO relation is linked.
    frappe.db.set_value(
        "Door Cutting Order",
        doc.door_cutting_order,
        {
            "actual_cost_usd": flt(doc.total_cost_usd),
            "material_variance_cost_usd": 0,
        },
        update_modified=True,
    )
    bump_order_cache_revision(doc.door_cutting_order)


@frappe.whitelist()
def refresh_order_costs(order_name: str) -> dict[str, Any]:
    """Refresh derived cost totals only for users allowed to view order costs."""

    doc = frappe.get_doc("Door Cutting Order", order_name)
    doc.check_permission("read")
    require_document_capability(
        doc,
        Capability.VIEW_COSTS,
        message=_("لا تملك صلاحية عرض أو تحديث تكلفة هذا الطلب."),
    )
    return sync_order_costs(order_name)
