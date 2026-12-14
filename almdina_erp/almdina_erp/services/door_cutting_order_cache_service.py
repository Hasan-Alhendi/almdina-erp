"""Read-only APIs for the shadow Door Cutting Order official cache.

This module deliberately does not call the form-loading lifecycle, mutate a
document, or expose cutting-plan/workspace payloads.  The browser cache is a
performance projection; Frappe remains the authority and every document is
permission checked independently.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Any

import frappe
from frappe import _

from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    cutting_plan_capability_allowed,
)


DOCTYPE = "Door Cutting Order"
MAX_CANDIDATES = 100
MAX_BATCH = 5
MAX_VERSION_CHECK = 100
MAX_RESPONSE_BYTES = 12 * 1024 * 1024

# Financial fields are never included unless the existing document-scoped
# capability grants them.  DXF/NC/file fields are intentionally excluded from
# this phase even for users who can see them.
FINANCIAL_FIELDS = frozenset({
    "board_rate_usd", "cutting_cost_per_board_usd", "mdf_cost_usd",
    "cutting_cost_usd", "edge_cost_usd", "total_cost_usd",
    "special_shapes_baseline_cost_usd", "special_shapes_estimated_total_usd",
    "special_shapes_final_total_usd", "extra_addons_total_usd",
    "customer_quote_total_usd", "material_variance_cost_usd", "actual_cost_usd",
})
EXCLUDED_FIELDS = frozenset({
    "cutting_plan_html", "operational_files_html", "order_cost_invoice_html",
    "system_plan_json", "cutting_plan_json", "dxf_file", "nc_file",
})


def _names(value: Any, limit: int) -> list[str]:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            value = [value]
    if not isinstance(value, (list, tuple, set)):
        return []
    result: list[str] = []
    for item in value:
        name = str(item or "").strip()
        if name and name not in result:
            result.append(name)
        if len(result) >= limit:
            break
    return result


def _authorized(name: str) -> Any | None:
    order = frappe.get_doc(DOCTYPE, name)
    if not frappe.has_permission(DOCTYPE, ptype="read", doc=order):
        return None
    order.check_permission("read")
    return order


def _can_view_costs(order: Any) -> bool:
    return bool(cutting_plan_capability_allowed(order, Capability.VIEW_COSTS))


def _sanitize(value: Any, *, include_financial: bool) -> Any:
    if isinstance(value, Mapping):
        return {
            str(key): _sanitize(item, include_financial=include_financial)
            for key, item in value.items()
            if str(key) not in EXCLUDED_FIELDS
            and (include_financial or str(key) not in FINANCIAL_FIELDS)
        }
    if isinstance(value, (list, tuple)):
        return [_sanitize(item, include_financial=include_financial) for item in value]
    return value


def _payload(order: Any) -> dict[str, Any]:
    include_financial = _can_view_costs(order)
    payload = _sanitize(order.as_dict(no_nulls=False), include_financial=include_financial)
    payload["doctype"] = DOCTYPE
    payload["name"] = str(order.name)
    payload["modified"] = str(order.modified)
    return payload


def _bounded_response(value: Any) -> Any:
    encoded = json.dumps(value, ensure_ascii=False, default=str, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_RESPONSE_BYTES:
        frappe.throw(_("The requested cache response is too large."), frappe.ValidationError)
    return value


@frappe.whitelist()
def get_order_cache_candidates(limit: int = 100) -> list[dict[str, Any]]:
    """Return a light, permission-filtered candidate list; no full documents."""

    try:
        requested = min(max(int(limit), 1), MAX_CANDIDATES)
    except (TypeError, ValueError):
        requested = MAX_CANDIDATES
    rows = frappe.get_list(
        DOCTYPE,
        fields=["name", "modified", "status", "order_date", "customer"],
        order_by="modified desc, name desc",
        limit_page_length=requested,
    )
    return [
        {
            "name": row.name,
            "modified": str(row.modified),
            "status": row.status,
            "order_date": row.order_date,
            "customer": row.customer,
        }
        for row in rows
    ]


@frappe.whitelist()
def get_order_cache_batch(order_names: Sequence[str] | str | None = None) -> dict[str, Any]:
    names = _names(order_names, MAX_BATCH)
    orders: list[dict[str, Any]] = []
    unavailable: list[str] = []
    for name in names:
        try:
            order = _authorized(name)
        except frappe.DoesNotExistError:
            order = None
        if order is None:
            unavailable.append(name)
            continue
        orders.append(_payload(order))
    return _bounded_response({"orders": orders, "unavailable": unavailable})


@frappe.whitelist()
def check_order_cache_versions(local_versions: Sequence[Mapping[str, Any]] | str | None = None) -> dict[str, Any]:
    if isinstance(local_versions, str):
        try:
            local_versions = json.loads(local_versions)
        except ValueError:
            local_versions = []
    if not isinstance(local_versions, (list, tuple)):
        local_versions = []
    entries = [item for item in local_versions[:MAX_VERSION_CHECK] if isinstance(item, Mapping)]
    names = _names([item.get("name") for item in entries], MAX_VERSION_CHECK)
    local_by_name = {str(item.get("name")): str(item.get("modified") or "") for item in entries}
    rows = frappe.get_list(
        DOCTYPE,
        filters={"name": ["in", names]} if names else {"name": ""},
        fields=["name", "modified"],
        limit_page_length=MAX_VERSION_CHECK,
    )
    server = {str(row.name): str(row.modified) for row in rows}
    unchanged: list[str] = []
    changed: list[dict[str, str]] = []
    unavailable: list[str] = []
    for name in names:
        modified = server.get(name)
        if modified is None:
            unavailable.append(name)
        elif local_by_name.get(name) == modified:
            unchanged.append(name)
        else:
            changed.append({"name": name, "modified": modified})
    return {"unchanged": unchanged, "changed": changed, "unavailable": unavailable}


__all__ = [
    "check_order_cache_versions",
    "get_order_cache_batch",
    "get_order_cache_candidates",
]
