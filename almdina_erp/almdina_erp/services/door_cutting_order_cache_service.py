"""Read-only APIs for the Door Cutting Order official cache.

The browser stores an authorized form snapshot so Desk can render a previously
opened order without waiting for ``getdoc``. Frappe remains the authority for
permissions, saves, approvals, and fresh data. This module does not mutate
documents, does not mark them seen, and does not store DXF/NC bytes, passwords,
or session tokens.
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
    doctype_has_capability,
    granted_capabilities,
)


DOCTYPE = "Door Cutting Order"
MAX_CANDIDATES = 100
MAX_BATCH = 5
MAX_VERSION_CHECK = 100
MAX_RESPONSE_BYTES = 12 * 1024 * 1024
PROJECTION_VERSION = 5
SNAPSHOT_SCHEMA_VERSION = 1
RESOURCE_BYTE_CAP = 1_500_000
PER_ORDER_BYTE_CAP = 2_000_000
BINARY_KEYS = frozenset({
    "dxf_file", "nc_file", "nc_content", "dxf_content", "filedata", "file_data",
    "password", "api_secret", "csrf_token", "session_id", "pwd", "access_token",
    "refresh_token",
})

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


class _ListedOrder:
    """Readable list row. Version checks must not load the full document."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.doctype = DOCTYPE
        self.status = ""
        self._listed_only = True

    def is_new(self) -> bool:
        return False


def _can_view_costs(order: Any) -> bool:
    if getattr(order, "_listed_only", False):
        user = str(frappe.session.user or "")
        if user == "Administrator":
            return True
        if not user or user == "Guest":
            return False
        return bool(doctype_has_capability(Capability.VIEW_COSTS, user=user))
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


def _quiet(producer: Any) -> Any:
    try:
        return producer()
    except Exception:
        clear = getattr(frappe, "clear_last_message", None)
        if clear:
            clear()
        return None


def _strip_binary(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {
            str(key): _strip_binary(item)
            for key, item in value.items()
            if str(key) not in BINARY_KEYS
        }
    if isinstance(value, (list, tuple)):
        return [_strip_binary(item) for item in value]
    return value


def _json_size(value: Any) -> int:
    return len(json.dumps(value, ensure_ascii=False, default=str).encode("utf-8"))


def _store_resource(
    label: str,
    producer: Any,
    resources: dict[str, Any],
    completeness: dict[str, Any],
    *,
    include_financial: bool,
) -> None:
    value = _quiet(producer)
    if value is None:
        completeness[label] = False
        return
    cleaned = _strip_binary(_sanitize(value, include_financial=include_financial))
    if _json_size(cleaned) > RESOURCE_BYTE_CAP:
        completeness[label] = False
        resources[f"{label}_status"] = "deferred_large"
        return
    resources[label] = cleaned
    completeness[label] = True


def _form_context(order: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    include_financial = _can_view_costs(order)
    context: dict[str, Any] = {"docinfo": None, "link_titles": {}}
    completeness = {"activities": False, "link_titles": False}

    def load_docinfo() -> Any:
        from frappe.desk.form.load import get_docinfo

        get_docinfo(order)
        info = frappe.response.pop("docinfo", None)
        if isinstance(info, Mapping) and isinstance(info.get("attachments"), list):
            info = dict(info)
            info["attachments"] = [
                {
                    key: item.get(key)
                    for key in ("name", "file_name", "file_url", "is_private", "file_size")
                    if isinstance(item, Mapping) and item.get(key) not in (None, "")
                }
                for item in info["attachments"]
                if isinstance(item, Mapping)
            ]
        return info

    info = _quiet(load_docinfo)
    if info is not None:
        context["docinfo"] = _strip_binary(_sanitize(info, include_financial=include_financial))
        completeness["activities"] = True

    def load_titles() -> dict[str, Any]:
        from frappe.desk.form.load import (
            get_title_values_for_link_and_dynamic_link_fields,
            get_title_values_for_table_and_multiselect_fields,
        )

        titles: dict[str, Any] = {}
        titles.update(get_title_values_for_link_and_dynamic_link_fields(order) or {})
        titles.update(get_title_values_for_table_and_multiselect_fields(order) or {})
        return titles

    titles = _quiet(load_titles)
    if isinstance(titles, Mapping):
        context["link_titles"] = {str(key): value for key, value in titles.items()}
        completeness["link_titles"] = True
    return context, completeness


def _collect_resources(order: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    include_financial = _can_view_costs(order)
    resources: dict[str, Any] = {}
    completeness: dict[str, Any] = {
        "notes": False,
        "lifecycle": False,
        "plan_workspace": False,
        "stage_context": False,
        "operational_files": False,
        "costs": "not_permitted" if not include_financial else False,
    }

    def notes() -> Any:
        from almdina_erp.almdina_erp.services.notes_service import get_order_notes_context

        return get_order_notes_context(order.name)

    def lifecycle() -> Any:
        from almdina_erp.almdina_erp.services.order_lifecycle_permission_service import (
            get_order_lifecycle_context,
        )

        return get_order_lifecycle_context(order.name)

    def plan() -> Any:
        from almdina_erp.almdina_erp.services.cutting_plan_workspace_query_service import (
            get_plan_workspace_snapshot,
        )

        return get_plan_workspace_snapshot(order.name)

    def stage() -> Any:
        from almdina_erp.almdina_erp.services.shop_floor_query_service import (
            get_current_stage_context,
        )

        return get_current_stage_context(order.name)

    def operational() -> Any:
        from almdina_erp.almdina_erp.services.cnc_operational_file_service import (
            get_cnc_operational_workspace,
        )

        return get_cnc_operational_workspace(order.name)

    def costs() -> Any:
        from almdina_erp.almdina_erp.services.cost_permission_service import (
            get_order_cost_snapshot,
        )

        return get_order_cost_snapshot(order.name)

    _store_resource("notes", notes, resources, completeness, include_financial=False)
    _store_resource("lifecycle", lifecycle, resources, completeness, include_financial=False)
    _store_resource("plan_workspace", plan, resources, completeness, include_financial=False)
    _store_resource("stage_context", stage, resources, completeness, include_financial=False)
    _store_resource("operational_files", operational, resources, completeness, include_financial=False)
    if include_financial:
        _store_resource("costs", costs, resources, completeness, include_financial=True)
    return resources, completeness


def _resource_versions(order: Any, resources: Mapping[str, Any]) -> dict[str, Any]:
    plans = resources.get("plan_workspace") if isinstance(resources.get("plan_workspace"), Mapping) else {}
    plan_rows = plans.get("plans") if isinstance(plans, Mapping) else {}
    plan_modified: list[str] = []
    if isinstance(plan_rows, Mapping):
        for row in plan_rows.values():
            if isinstance(row, Mapping):
                plan_modified.append(str(row.get("modified") or row.get("name") or ""))
    return {
        "document_modified": str(order.modified),
        "cache_revision": int(getattr(order, "cache_revision", 0) or 0),
        "plan_workspace": "|".join(plan_modified) or None,
        "notes": "stored" if "notes" in resources else None,
        "costs": "stored" if "costs" in resources else None,
        "operational_files": "stored" if "operational_files" in resources else None,
    }


def _fit_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
    drop_order = ("operational_files", "plan_workspace", "costs", "notes", "stage_context", "lifecycle")
    while _json_size(snapshot) > PER_ORDER_BYTE_CAP:
        resources = snapshot.get("resources")
        if not isinstance(resources, dict):
            break
        key = next((item for item in drop_order if item in resources), None)
        if key is None:
            break
        resources.pop(key, None)
        resources[f"{key}_status"] = "omitted_for_size"
        completeness = snapshot.get("completeness")
        if isinstance(completeness, dict):
            completeness[key] = False
    return snapshot


def _form_snapshot(order: Any) -> dict[str, Any]:
    document = _strip_binary(_payload(order))
    form_context, context_completeness = _form_context(order)
    resources, resource_completeness = _collect_resources(order)
    completeness = {"document": True, **context_completeness, **resource_completeness}
    snapshot = {
        "name": document["name"],
        "modified": document["modified"],
        "cache_revision": document["cache_revision"],
        "snapshot_schema_version": SNAPSHOT_SCHEMA_VERSION,
        "_cache_projection_version": PROJECTION_VERSION,
        "document": document,
        "form_context": form_context,
        "resources": resources,
        "completeness": completeness,
        "resource_versions": _resource_versions(order, resources),
    }
    return _fit_snapshot(snapshot)


def _display_permissions(order: Any) -> dict[str, int]:
    from frappe.permissions import get_doc_permissions

    raw = get_doc_permissions(order) or {}
    return {str(key): int(bool(value)) for key, value in dict(raw).items()}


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
        try:
            orders.append(_form_snapshot(order))
        except Exception:
            clear = getattr(frappe, "clear_last_message", None)
            if clear:
                clear()
            unavailable.append(name)
            continue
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
    # get_list already applied read permission. Fingerprints for those rows use
    # the same projection inputs without loading child tables for every order.
    permission_fingerprints: dict[str, str] = {}
    unchanged: list[str] = []
    changed: list[dict[str, str]] = []
    permission_changed: list[dict[str, str]] = []
    unavailable: list[str] = []
    for name in names:
        current = server.get(name)
        if current is None:
            unavailable.append(name)
            continue
        server_fingerprint = _permission_fingerprint(_ListedOrder(name))
        permission_fingerprints[name] = server_fingerprint
        local = local_by_name.get(name, (None, None, ""))
        if local[:2] != current:
            changed.append({"name": name, "modified": current[0], "cache_revision": current[1]})
            continue
        if not server_fingerprint or str(local[2] or "") != server_fingerprint:
            permission_changed.append({"name": name, "permission_fingerprint": server_fingerprint or ""})
        else:
            unchanged.append(name)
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
    snapshot_schema_version: int | str | None = None,
) -> dict[str, Any]:
    """Confirm whether a stored form snapshot may stay on screen.

    A matching version and permission fingerprint allows display reuse only
    when the client holds the current snapshot schema. It does not authorize
    save, approval, or any other mutation. Transport failures stay on the
    client; this method reports only a checked authorization result.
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
    try:
        requested_schema = int(snapshot_schema_version)
    except (TypeError, ValueError):
        requested_schema = 0
    if requested_schema != SNAPSHOT_SCHEMA_VERSION:
        return {
            "status": "cache_miss",
            "reason": "projection_incomplete_for_form_sync",
            "permission_fingerprint": current_fingerprint,
            "modified": str(order.modified),
            "cache_revision": int(getattr(order, "cache_revision", 0) or 0),
            "projection_version": PROJECTION_VERSION,
            "reuse_allowed": False,
        }
    return {
        "status": "cache_hit",
        "reuse_allowed": True,
        "permission_fingerprint": current_fingerprint,
        "permissions": _display_permissions(order),
        "modified": str(order.modified),
        "cache_revision": int(getattr(order, "cache_revision", 0) or 0),
        "projection_version": PROJECTION_VERSION,
        "snapshot_schema_version": SNAPSHOT_SCHEMA_VERSION,
    }


__all__ = [
    "check_order_cache_versions",
    "get_order_cache_batch",
    "get_order_cache_candidates",
    "validate_order_cache_open",
]
