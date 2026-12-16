"""Read-only APIs for the shadow Door Cutting Order official cache.

This module deliberately does not call the form-loading lifecycle, mutate a
document, or expose cutting-plan/workspace payloads.  The browser cache is a
performance projection; Frappe remains the authority and every document is
permission checked independently.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from typing import Any

import frappe
from frappe import _

from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    cutting_plan_capability_allowed,
)
from almdina_erp.almdina_erp.infrastructure.frappe.authorization_gateway import (
    granted_capabilities,
)


DOCTYPE = "Door Cutting Order"
MAX_CANDIDATES = 100
MAX_BATCH = 5
MAX_VERSION_CHECK = 100
MAX_RESPONSE_BYTES = 12 * 1024 * 1024
PROJECTION_VERSION = 4

# Financial fields are never included unless the existing document-scoped
# capability grants them.  DXF/NC/file fields are intentionally excluded from
# this phase even for users who can see them.
FINANCIAL_FIELDS = frozenset({
    "board_rate_usd", "cutting_cost_per_board_usd", "mdf_cost_usd",
    "cutting_cost_usd", "edge_cost_usd", "total_cost_usd",
    "special_shapes_baseline_cost_usd", "special_shapes_estimated_total_usd",
    "special_shapes_final_total_usd", "extra_addons_total_usd",
    "customer_quote_total_usd", "material_variance_cost_usd", "actual_cost_usd",
    "customer_quote_status", "current_price_approval",
    "edge_break_rate_usd", "edge_break_cost_usd", "edge_long_rate_usd",
    "edge_width_rate_usd", "edge_long_cost_usd", "edge_width_cost_usd",
    "edge_rate_usd", "special_shape_estimated_unit_price_usd",
    "special_shape_custom_unit_price_usd", "special_shape_final_unit_price_usd",
    "special_shape_price_status", "special_shape_price_note",
    "special_shape_price_approved_by", "special_shape_price_approved_on",
    "clipped_corner_edge_price_usd", "clipped_corner_edge_price_status",
    "clipped_corner_edge_price_note", "clipped_corner_edge_price_set_by",
    "clipped_corner_edge_price_set_on", "extra_double_unit_price_usd",
    "extra_double_total_usd", "extra_full_door_double_unit_price_usd",
    "extra_full_door_double_total_usd", "extra_liner_unit_price_usd",
    "extra_liner_total_usd", "extra_back_groove_unit_price_usd",
    "extra_back_groove_total_usd", "extra_recessed_handle_cutout_unit_price_usd",
    "extra_recessed_handle_cutout_total_usd", "extra_addons_total_usd",
})
EXCLUDED_FIELDS = frozenset({
    "cutting_plan_html", "operational_files_html", "order_cost_invoice_html",
    "system_plan_json", "cutting_plan_json", "dxf_file", "nc_file",
    "cancellation_snapshot",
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
    try:
        order = frappe.get_doc(DOCTYPE, name)
        if not frappe.has_permission(DOCTYPE, ptype="read", doc=order):
            return None
        order.check_permission("read")
        return order
    except (frappe.DoesNotExistError, frappe.PermissionError):
        # A requested name is already known to the caller. Returning it as
        # unavailable does not disclose whether it exists or is inaccessible.
        return None


def _read_availability() -> str:
    """Return the caller's effective collection-read state without disclosure."""

    return "available" if frappe.has_permission(DOCTYPE, ptype="read") else "denied"


def _denied_response() -> dict[str, Any]:
    return {
        "availability": "denied",
        "scope_denied": True,
        "reason": "doctype_read_denied",
        "projection_version": PROJECTION_VERSION,
    }


def _can_view_costs(order: Any) -> bool:
    return bool(cutting_plan_capability_allowed(order, Capability.VIEW_COSTS))


def _permission_fingerprint(order: Any | None = None) -> str:
    """Fingerprint effective projection inputs, not role names."""

    parts: list[str] = [f"projection:{PROJECTION_VERSION}", f"user:{frappe.session.user}"]
    for doctype in (DOCTYPE, "Door Cutting Order Detail"):
        meta = frappe.get_meta(doctype)
        levels = sorted(meta.get_permlevel_access("read", user=frappe.session.user))
        fields = sorted(
            f"{df.fieldname}:{df.permlevel}"
            for df in meta.fields
            if (df.permlevel or 0) in levels
        )
        parts.extend([doctype, ",".join(map(str, levels)), ",".join(fields)])
    parts.append(",".join(sorted(granted_capabilities(user=frappe.session.user))))
    if order is not None:
        parts.extend([f"order:{order.name}", f"view_costs:{int(_can_view_costs(order))}"])
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()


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
    projected = order.copy_with_fieldlevel_read_permissions()
    payload = _sanitize(projected.as_dict(no_nulls=False), include_financial=include_financial)
    payload["doctype"] = DOCTYPE
    payload["name"] = str(order.name)
    payload["modified"] = str(order.modified)
    payload["cache_revision"] = int(getattr(order, "cache_revision", 0) or 0)
    payload["_cache_projection_version"] = PROJECTION_VERSION
    return payload


def _bounded_response(value: Any) -> Any:
    encoded = json.dumps(value, ensure_ascii=False, default=str, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_RESPONSE_BYTES:
        frappe.throw(_("The requested cache response is too large."), frappe.ValidationError)
    return value


@frappe.whitelist()
def get_order_cache_candidates(limit: int = 100) -> dict[str, Any]:
    """Return a light, permission-filtered candidate list; no full documents."""

    try:
        requested = min(max(int(limit), 1), MAX_CANDIDATES)
    except (TypeError, ValueError):
        requested = MAX_CANDIDATES
    if _read_availability() == "denied":
        return _denied_response()
    rows = frappe.get_list(
        DOCTYPE,
        fields=["name", "modified", "cache_revision", "status", "order_date", "customer"],
        order_by="modified desc, name desc",
        limit_page_length=requested,
    )
    permission_fingerprint = _permission_fingerprint()
    return {
        "availability": "available",
        "scope_denied": False,
        "orders": [
        {
            "name": row.name,
            "modified": str(row.modified),
            "cache_revision": int(getattr(row, "cache_revision", 0) or 0),
            "status": row.status,
            "order_date": row.order_date,
            "customer": row.customer,
            "permission_fingerprint": permission_fingerprint,
            "projection_version": PROJECTION_VERSION,
        }
        for row in rows
        ],
        "permission_fingerprint": permission_fingerprint,
        "projection_version": PROJECTION_VERSION,
    }


@frappe.whitelist()
def get_order_cache_batch(order_names: Sequence[str] | str | None = None) -> dict[str, Any]:
    if _read_availability() == "denied":
        return _denied_response()
    names = _names(order_names, MAX_BATCH)
    orders: list[dict[str, Any]] = []
    permission_fingerprints: dict[str, str] = {}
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
        permission_fingerprints[str(order.name)] = _permission_fingerprint(order)
    return _bounded_response({
        "availability": "available",
        "scope_denied": False,
        "orders": orders,
        "unavailable": unavailable,
        "permission_fingerprint": _permission_fingerprint(),
        "permission_fingerprints": permission_fingerprints,
        "projection_version": PROJECTION_VERSION,
    })


@frappe.whitelist()
def check_order_cache_versions(local_versions: Sequence[Mapping[str, Any]] | str | None = None) -> dict[str, Any]:
    if _read_availability() == "denied":
        return _denied_response()
    if isinstance(local_versions, str):
        try:
            local_versions = json.loads(local_versions)
        except ValueError:
            local_versions = []
    if not isinstance(local_versions, (list, tuple)):
        local_versions = []
    entries = [item for item in local_versions[:MAX_VERSION_CHECK] if isinstance(item, Mapping)]
    names = _names([item.get("name") for item in entries], MAX_VERSION_CHECK)
    local_by_name = {
        str(item.get("name")): (
            str(item.get("modified") or ""),
            int(item.get("cache_revision") or 0),
            str(item.get("permission_fingerprint") or ""),
        )
        for item in entries
    }
    rows = frappe.get_list(
        DOCTYPE,
        filters={"name": ["in", names]} if names else {"name": ""},
        fields=["name", "modified", "cache_revision"],
        limit_page_length=MAX_VERSION_CHECK,
    )
    server = {
        str(row.name): (str(row.modified), int(getattr(row, "cache_revision", 0) or 0))
        for row in rows
    }
    permission_fingerprints: dict[str, str] = {}
    for row in rows:
        order = _authorized(str(row.name))
        if order is not None:
            permission_fingerprints[str(row.name)] = _permission_fingerprint(order)
    unchanged: list[str] = []
    changed: list[dict[str, str]] = []
    permission_changed: list[dict[str, str]] = []
    unavailable: list[str] = []
    for name in names:
        current = server.get(name)
        if current is None:
            unavailable.append(name)
        elif local_by_name.get(name, (None, None, ""))[:2] == current:
            local_fingerprint = local_by_name[name][2]
            server_fingerprint = permission_fingerprints.get(name)
            if not server_fingerprint or str(local_fingerprint or "") != server_fingerprint:
                permission_changed.append({"name": name, "permission_fingerprint": server_fingerprint or ""})
            else:
                unchanged.append(name)
        else:
            changed.append({"name": name, "modified": current[0], "cache_revision": current[1]})
    return {
        "availability": "available",
        "scope_denied": False,
        "unchanged": unchanged,
        "changed": changed,
        "permission_changed": permission_changed,
        "unavailable": unavailable,
        "permission_fingerprint": _permission_fingerprint(),
        "permission_fingerprints": permission_fingerprints,
        "projection_version": PROJECTION_VERSION,
    }


@frappe.whitelist()
def validate_order_cache_open(
    order_name: str,
    modified: str | None = None,
    cache_revision: int | str | None = None,
    permission_fingerprint: str | None = None,
    projection_version: int | str | None = None,
) -> dict[str, Any]:
    """Validate one candidate before any future form-cache reuse.

    The current official projection intentionally is not a complete Form
    document. Therefore an exact version/permission match is reported as a
    safe miss until a form-complete projection or server completion contract
    exists. The browser never treats a fresh IndexedDB row as authorization.
    """

    if _read_availability() == "denied":
        return {"status": "scope_denied", "projection_version": PROJECTION_VERSION}
    name = str(order_name or "").strip()
    order = _authorized(name) if name else None
    if order is None:
        return {"status": "unavailable", "projection_version": PROJECTION_VERSION}
    try:
        requested_projection = int(projection_version)
        requested_revision = int(cache_revision)
    except (TypeError, ValueError):
        return {
            "status": "version_mismatch",
            "reason": "invalid_cache_revision",
            "projection_version": PROJECTION_VERSION,
        }
    if requested_revision < 0:
        return {
            "status": "version_mismatch",
            "reason": "invalid_cache_revision",
            "projection_version": PROJECTION_VERSION,
        }
    if requested_projection != PROJECTION_VERSION:
        return {"status": "projection_mismatch", "projection_version": PROJECTION_VERSION}
    if str(modified or "") != str(order.modified or "") or requested_revision != int(
        getattr(order, "cache_revision", 0) or 0
    ):
        return {
            "status": "version_mismatch",
            "modified": str(order.modified),
            "cache_revision": int(getattr(order, "cache_revision", 0) or 0),
            "projection_version": PROJECTION_VERSION,
        }
    current_fingerprint = _permission_fingerprint(order)
    if str(permission_fingerprint or "") != current_fingerprint:
        return {
            "status": "permission_changed",
            "permission_fingerprint": current_fingerprint,
            "projection_version": PROJECTION_VERSION,
        }
    return {
        "status": "cache_miss",
        "reason": "projection_incomplete_for_form_sync",
        "permission_fingerprint": current_fingerprint,
        "modified": str(order.modified),
        "cache_revision": int(getattr(order, "cache_revision", 0) or 0),
        "projection_version": PROJECTION_VERSION,
        "reuse_allowed": False,
    }


__all__ = [
    "check_order_cache_versions",
    "get_order_cache_batch",
    "get_order_cache_candidates",
    "validate_order_cache_open",
]
