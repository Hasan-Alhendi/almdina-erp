from __future__ import annotations

import hashlib
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, flt

from almdina_erp.almdina_erp.application.orders.plan_snapshot_security import (
    sanitize_stored_plan_snapshot_json,
)
from almdina_erp.almdina_erp.domain.cutting.catalog import (
    machine_type_catalog,
    optimization_catalog,
    public_mode_value,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
    ManufacturingRequirementsError,
)
from almdina_erp.almdina_erp.domain.cutting.plan_freshness import (
    decide_uploaded_manufacturing_tool_mismatch,
    decide_uploaded_manufacturing_trim_mismatch,
    manufacturing_trim_matches,
    select_uploaded_workspace_plan,
)
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
    compare_manufacturing_tool_diameters,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    BOARD_EDITOR,
    DRAFT,
    SYSTEM,
    select_board_editor_surface_plan,
)
from almdina_erp.almdina_erp.domain.cutting.offcut_policy import (
    business_state_options,
    offcut_assignment_projection,
    offcut_summary,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    cutting_plan_capability_allowed,
    require_cutting_plan_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_runtime_repository import (
    factory_default_plan_settings,
    manufacturing_plan_settings,
    manufacturing_tool_diameters,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    plan_fingerprint_compatibility,
)
from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import (
    overlay_background_recalculation,
)


# Keep the revision scan lightweight. Geometry snapshots can be large, so they are
# fetched only for the at-most-three rows that survive capability/lifecycle selection.
_PLAN_FIELDS = (
    "name",
    "source_type",
    "revision",
    "based_on_plan",
    "status",
    "approved_by",
    "approved_on",
    "optimization_mode",
    "machine_type",
    "optimization_time_limit_sec",
    "method_key",
    "method_label",
    "ordering_strategy",
    "score",
    "engine_version",
    "attempts",
    "solver_status",
    "search_elapsed_sec",
    "validation_status",
    "validated_on",
    "validation_errors",
    "board_description",
    "full_board_width_mm",
    "full_board_length_mm",
    "usable_board_width_mm",
    "usable_board_length_mm",
    "kerf_mm",
    "deduct_edge_thickness",
    "liner_tool_diameter_mm",
    "handle_recess_tool_diameter_mm",
    "rear_groove_tool_diameter_mm",
    "trim_margin_mm",
    "plan_needs_recalculation",
    "input_fingerprint",
    "estimated_cut_count",
    "estimated_cut_length_m",
    "largest_reusable_free_area_m2",
    "rotation_count",
    "required_boards",
    "used_area_m2",
    "total_source_area_m2",
    "waste_area_m2",
    "waste_percent",
    "dxf_file",
    "dxf_status",
    "saw_center_status",
    "dxf_uploaded_by",
    "dxf_uploaded_on",
    "modified",
)


def _authorized_order(order_name: str) -> Any:
    name = str(order_name or "").strip()
    if not name:
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    order = frappe.get_doc("Door Cutting Order", name)
    order.check_permission("read")
    require_cutting_plan_capability(
        order,
        Capability.VIEW_CUTTING_PLAN,
        message=_("لا تملك صلاحية عرض خطة القص لهذا الطلب."),
    )
    return order


def _capabilities(order: Any) -> dict[str, bool]:
    return {
        "view_system": cutting_plan_capability_allowed(order, Capability.VIEW_SYSTEM_CUTTING_PLAN),
        "view_uploaded": cutting_plan_capability_allowed(order, Capability.VIEW_UPLOADED_CUTTING_PLAN),
        "view_approved": cutting_plan_capability_allowed(order, Capability.VIEW_APPROVED_CUTTING_PLAN),
        "edit_settings": cutting_plan_capability_allowed(order, Capability.EDIT_OPTIMIZER_SETTINGS),
        "recalculate": cutting_plan_capability_allowed(order, Capability.RECALCULATE_PLAN),
        "upload_dxf": cutting_plan_capability_allowed(order, Capability.UPLOAD_DXF),
        "replace_dxf": cutting_plan_capability_allowed(order, Capability.REPLACE_DXF),
        "approve": cutting_plan_capability_allowed(order, Capability.APPROVE_DXF),
        "print": cutting_plan_capability_allowed(order, Capability.PRINT_CUTTING_PLAN),
        "export_dxf": cutting_plan_capability_allowed(order, Capability.EXPORT_DXF),
        "set_offcut_execution_owner": cutting_plan_capability_allowed(order, Capability.SET_OFFCUT_EXECUTION_OWNER),
    }


def _stored_deduct_edge_thickness(value: Any) -> int:
    from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
        coerce_deduct_edge_thickness,
    )

    return 1 if coerce_deduct_edge_thickness(value) else 0


def _plan_settings(plan: Any) -> dict[str, Any]:
    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record

    resolved = diameters_for_record(plan)
    return {
        "packing_mode": public_mode_value(plan.get("optimization_mode")),
        "cutting_machine_type": str(plan.get("machine_type") or "Auto"),
        "optimization_time_limit_sec": flt(plan.get("optimization_time_limit_sec")),
        "kerf_mm": flt(plan.get("kerf_mm")),
        "trim_margin_mm": flt(plan.get("trim_margin_mm")),
        "deduct_edge_thickness": _stored_deduct_edge_thickness(plan.get("deduct_edge_thickness")),
        "liner_tool_diameter_mm": resolved["liner_tool_diameter_mm"],
        "handle_recess_tool_diameter_mm": resolved["handle_recess_tool_diameter_mm"],
        "rear_groove_tool_diameter_mm": resolved["rear_groove_tool_diameter_mm"],
    }


def _prefer_original_upload_for_row(order: Any | None, plan: Any) -> bool:
    """Server-owned download mode for uploaded DXF bytes vs manufacturing regen."""

    if order is None:
        return True
    from almdina_erp.almdina_erp.services.dxf_export_service import (
        prefer_original_uploaded_download,
    )

    return prefer_original_uploaded_download(order, plan)


def _plan_row(plan: Any, snapshot_json: str = "", order: Any | None = None) -> dict[str, Any]:
    snapshot = frappe.parse_json(snapshot_json or "{}") or {}
    offcut_pieces = [
        piece
        for sheet in (snapshot.get("sheets") or [])
        for piece in (sheet.get("pieces") or [])
        if str(piece.get("resource_kind") or "FULL_BOARD").upper() == "OFFCUT"
    ]
    offcut_assignments = [
        offcut_assignment_projection(piece)
        for piece in offcut_pieces
    ]
    return {
        "name": plan.get("name"),
        "source_type": str(plan.get("source_type") or ""),
        "revision": cint(plan.get("revision")),
        "based_on_plan": plan.get("based_on_plan"),
        "status": str(plan.get("status") or ""),
        "approved_by": plan.get("approved_by"),
        "approved_on": plan.get("approved_on"),
        "settings": _plan_settings(plan),
        "engine": {
            "method_key": plan.get("method_key"),
            "method_label": plan.get("method_label"),
            "ordering_strategy": plan.get("ordering_strategy"),
            "score": flt(plan.get("score")),
            "engine_version": plan.get("engine_version"),
            "attempts": cint(plan.get("attempts")),
            "solver_status": plan.get("solver_status"),
            "search_elapsed_sec": flt(plan.get("search_elapsed_sec")),
        },
        "validation": {
            "status": str(plan.get("validation_status") or "Pending"),
            "validated_on": plan.get("validated_on"),
            "errors": plan.get("validation_errors"),
            "needs_recalculation": bool(cint(plan.get("plan_needs_recalculation"))),
        },
        "board": {
            "description": plan.get("board_description"),
            "full_width_mm": flt(plan.get("full_board_width_mm")),
            "full_length_mm": flt(plan.get("full_board_length_mm")),
            "usable_width_mm": flt(plan.get("usable_board_width_mm")),
            "usable_length_mm": flt(plan.get("usable_board_length_mm")),
        },
        "quality": {
            "estimated_cut_count": cint(plan.get("estimated_cut_count")),
            "estimated_cut_length_m": flt(plan.get("estimated_cut_length_m")),
            "largest_reusable_free_area_m2": flt(plan.get("largest_reusable_free_area_m2")),
            "rotation_count": cint(plan.get("rotation_count")),
        },
        "totals": {
            "required_boards": cint(plan.get("required_boards")),
            "used_area_m2": flt(plan.get("used_area_m2")),
            "total_source_area_m2": flt(plan.get("total_source_area_m2")),
            "waste_area_m2": flt(plan.get("waste_area_m2")),
            "waste_percent": flt(plan.get("waste_percent")),
        },
        "offcut": {
            "count": len(offcut_pieces),
            "label": "نقص" if offcut_pieces else "",
            "summary": offcut_summary(offcut_pieces),
            "state_options": business_state_options(),
            "assignments": offcut_assignments,
        },
        "dxf": {
            "file": plan.get("dxf_file"),
            "status": str(plan.get("dxf_status") or "None"),
            "saw_center_status": str(plan.get("saw_center_status") or "Unknown"),
            "prefer_original_upload": _prefer_original_upload_for_row(order, plan),
            "uploaded_by": plan.get("dxf_uploaded_by"),
            "uploaded_on": plan.get("dxf_uploaded_on"),
        },
        "snapshot_json": sanitize_stored_plan_snapshot_json(str(snapshot_json or ""), plan),
        "modified": plan.get("modified"),
    }


def _latest(rows: list[Any], *, status: str, source_type: str | None = None) -> Any | None:
    for row in rows:
        if str(row.get("status") or "") != status:
            continue
        if source_type is not None and str(row.get("source_type") or "") != source_type:
            continue
        return row
    return None


def _system_plan(rows: list[Any]) -> Any | None:
    # A system revision remains downloadable after Draft becomes Approved/Superseded.
    return _latest(rows, status=DRAFT, source_type=SYSTEM) or next(
        (row for row in rows if str(row.get("source_type") or "") == SYSTEM),
        None,
    )


def _board_editor_plan(rows: list[Any], order: Any) -> Any | None:
    """Latest applied Board Editor copy for the Edited tab.

    Payload key remains ``board_editor_draft`` for compatibility, but the row may
    be Draft or the current Approved Board Editor tip. Approving the tip must not
    fall back to an older leftover Draft.
    """

    return select_board_editor_surface_plan(
        rows,
        approved_plan_name=str(getattr(order, "approved_plan", None) or ""),
    )


def _approved(rows: list[Any], order: Any) -> Any | None:
    approved_name = str(getattr(order, "approved_plan", None) or "").strip()
    if not approved_name:
        return None
    for row in rows:
        if row.get("name") == approved_name and str(row.get("status") or "") == APPROVED:
            return row
    return None


def _calculation_settings(rows: list[Any]) -> dict[str, Any]:
    """Describe the settings the next system calculation will use, read-only.

    This is intentionally available to RECALCULATE_PLAN holders even when they
    cannot edit optimizer settings. EDIT_OPTIMIZER_SETTINGS controls whether the
    same values may be changed; it must not be a hidden prerequisite for running
    the engine with the already-configured/default values.
    """

    target = (
        _latest(rows, status=DRAFT, source_type=SYSTEM)
        or _latest(rows, status=APPROVED)
        or (rows[0] if rows else None)
    )
    if target:
        return _plan_settings(target)

    defaults = factory_default_plan_settings()
    factory = frappe.get_cached_doc("Almdina ERP Settings")
    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import initial_diameters

    seeded = initial_diameters(kerf_mm=defaults.kerf_mm, factory=factory)
    return {
        "packing_mode": public_mode_value(defaults.optimization_mode),
        "cutting_machine_type": defaults.machine_type,
        "optimization_time_limit_sec": flt(defaults.optimization_time_limit_sec),
        "kerf_mm": flt(defaults.kerf_mm),
        "trim_margin_mm": flt(defaults.trim_margin_mm),
        "deduct_edge_thickness": 1 if defaults.deduct_edge_thickness else 0,
        "liner_tool_diameter_mm": seeded["liner_tool_diameter_mm"] or defaults.kerf_mm,
        "handle_recess_tool_diameter_mm": seeded["handle_recess_tool_diameter_mm"] or defaults.kerf_mm,
        "rear_groove_tool_diameter_mm": seeded["rear_groove_tool_diameter_mm"] or defaults.kerf_mm,
    }


def _selected_snapshot_json(rows: list[Any | None]) -> dict[str, str]:
    names = list(
        dict.fromkeys(
            str(row.get("name") or "").strip()
            for row in rows
            if row and str(row.get("name") or "").strip()
        )
    )
    if not names:
        return {}

    snapshots = frappe.get_all(
        "Cutting Plan",
        filters={"name": ["in", names]},
        fields=["name", "snapshot_json"],
    )
    return {
        str(row.get("name") or ""): str(row.get("snapshot_json") or "")
        for row in snapshots
        if row.get("name")
    }


def _plan_content_identity(plan: Any, snapshot_json: str = "") -> str:
    """Stable paint/cache identity: plan name + revision + content fingerprint."""

    name = str(plan.get("name") or "").strip()
    revision = cint(plan.get("revision"))
    modified = str(plan.get("modified") or "").strip()
    fingerprint = str(plan.get("input_fingerprint") or "").strip()
    # Include a short snapshot digest so layout-only edits still bust paint cache
    # even when the input fingerprint is unchanged. Prefer blake2s for speed and
    # stability across processes (avoid PYTHONHASHSEED-randomized hash()).
    digest = ""
    raw = str(snapshot_json or "")
    if raw:
        digest = hashlib.blake2s(raw.encode("utf-8"), digest_size=8).hexdigest()
    return "|".join([name, str(revision), modified, fingerprint, digest])


def _board_editor_unapplied_draft_hint(order_name: str, plan_name: str) -> dict[str, Any]:
    """Metadata-only hint that a saved editor draft is newer than the last apply.

    Never returns layout geometry or financial fields. Missing table/columns fail
    closed to ``present=False``.
    """

    empty = {
        "present": False,
        "unapplied": False,
        "draft_version": 0,
        "last_created_draft_version": 0,
        "last_created_plan": "",
    }
    name = str(plan_name or "").strip()
    order = str(order_name or "").strip()
    if not name or not order:
        return empty
    if not frappe.db.table_exists("Board Editor Draft"):
        return empty
    from almdina_erp.almdina_erp.domain.cutting.board_editor_draft import draft_key

    fields = ["draft_version"]
    has_tracking = (
        frappe.db.has_column("Board Editor Draft", "last_created_plan")
        and frappe.db.has_column("Board Editor Draft", "last_created_draft_version")
    )
    if has_tracking:
        fields.extend(["last_created_plan", "last_created_draft_version"])
    row = frappe.db.get_value(
        "Board Editor Draft",
        {"draft_key": draft_key(order, name)},
        fields,
        as_dict=True,
    )
    if not row:
        return empty
    draft_version = cint(row.get("draft_version"))
    last_created_version = cint(row.get("last_created_draft_version")) if has_tracking else 0
    last_created_plan = (
        str(row.get("last_created_plan") or "").strip() if has_tracking else ""
    )
    unapplied = bool(
        draft_version > 0
        and (draft_version > last_created_version or not last_created_plan)
    )
    return {
        "present": True,
        "unapplied": unapplied,
        "draft_version": draft_version,
        "last_created_draft_version": last_created_version,
        "last_created_plan": last_created_plan,
    }


def _apply_uploaded_trim_alignment(order: Any, plan: Any, payload: dict[str, Any]) -> None:
    """Expose manufacturing vs validated trim and stale-mark Draft mismatches.

    Covers orders that never saved System settings after this gate existed: the
    read model compares live manufacturing trim to the Uploaded plan's stored
    trim without rewriting that stored value.
    """

    if str(plan.get("source_type") or "") != "Uploaded DXF":
        return

    manufacturing = manufacturing_plan_settings(order.name)
    validated_trim = flt(plan.get("trim_margin_mm"))
    manufacturing_trim = flt(manufacturing.preferred_trim_mm)
    tool_mismatches = compare_manufacturing_tool_diameters(
        plan,
        manufacturing_tool_diameters(order.name),
    )
    payload["settings_alignment"] = {
        "manufacturing_trim_margin_mm": manufacturing_trim,
        "validated_trim_margin_mm": validated_trim,
        "trim_matches": manufacturing_trim_matches(validated_trim, manufacturing_trim),
        "tool_mismatches": [item.as_payload() for item in tool_mismatches],
    }

    decision = decide_uploaded_manufacturing_trim_mismatch(
        source_type=str(plan.get("source_type") or ""),
        status=str(plan.get("status") or ""),
        uploaded_trim_mm=validated_trim,
        manufacturing_trim_mm=manufacturing_trim,
    )
    tool_decision = decide_uploaded_manufacturing_tool_mismatch(
        source_type=str(plan.get("source_type") or ""),
        status=str(plan.get("status") or ""),
        mismatches=tool_mismatches,
    )
    if not decision.should_invalidate and not tool_decision.should_invalidate:
        return

    validation = payload.setdefault("validation", {})
    validation["needs_recalculation"] = True
    state = str(validation.get("freshness_state") or "")
    # Trim and tool reasons stay distinct. An existing order-input reason is
    # kept. Trim is shown when it mismatches; otherwise the tool reason is.
    reason = (
        decision.reason
        if decision.should_invalidate
        else tool_decision.reason
    )
    if state in {"", "COMPATIBLE", "PERSISTED_STALE"}:
        validation["freshness_reason"] = reason
    if state in {"", "COMPATIBLE"}:
        validation["freshness_state"] = "MISMATCH"


def _plan_row_with_freshness(order: Any, plan: Any, snapshot_json: str) -> dict[str, Any]:
    payload = _plan_row(plan, snapshot_json, order=order)
    status = str(plan.get("status") or "")
    linked_approval = (
        status == APPROVED
        and str(plan.get("name") or "")
        == str(getattr(order, "approved_plan", None) or "")
    )
    payload["display_context"] = (
        "current_draft" if status == DRAFT
        else "current_approved" if linked_approval
        else "historical"
    )
    payload["content_identity"] = _plan_content_identity(plan, snapshot_json)
    try:
        compatibility = plan_fingerprint_compatibility(
            order, plan, str(plan.get("input_fingerprint") or ""),
            snapshot_json=snapshot_json,
        )
    except (ManufacturingRequirementsError, frappe.ValidationError):
        payload["validation"].update(needs_recalculation=True, freshness_state="REVIEW_REQUIRED")
        _apply_uploaded_trim_alignment(order, plan, payload)
        return payload
    persisted_stale = payload["validation"]["needs_recalculation"]
    payload["validation"].update(
        needs_recalculation=persisted_stale or not compatibility.compatible,
        freshness_state="PERSISTED_STALE" if persisted_stale and compatibility.compatible else compatibility.state,
        freshness_reason=compatibility.reason,
        fingerprint_contract=compatibility.contract,
    )
    _apply_uploaded_trim_alignment(order, plan, payload)
    return payload


@frappe.whitelist()
def get_plan_workspace_snapshot(order_name: str) -> dict[str, Any]:
    """Return a plan-only read model for the unified order workspace.

    The payload intentionally excludes every monetary field. Capability filtering
    happens before individual source snapshots are exposed; mutation endpoints keep
    their own stricter lifecycle/assignment authorization.
    """

    order = _authorized_order(order_name)
    capabilities = _capabilities(order)
    rows = frappe.get_all(
        "Cutting Plan",
        filters={
            "door_cutting_order": order.name,
            "plan_kind": "Order",
        },
        fields=list(_PLAN_FIELDS),
        order_by="revision desc, modified desc",
    )

    system = _system_plan(rows) if capabilities["view_system"] else None
    uploaded = (
        select_uploaded_workspace_plan(rows)
        if capabilities["view_uploaded"]
        else None
    )
    board_editor = (
        _board_editor_plan(rows, order) if capabilities["view_system"] else None
    )
    approved = _approved(rows, order) if capabilities["view_approved"] else None
    current_approved_name = str((approved or {}).get("name") or "").strip() or None
    calculation_settings = (
        _calculation_settings(rows)
        if capabilities["recalculate"] or capabilities["edit_settings"]
        else None
    )
    snapshot_json = _selected_snapshot_json([system, uploaded, board_editor, approved])
    uploaded_payload = (
        _plan_row_with_freshness(order, uploaded, snapshot_json.get(str(uploaded.get("name") or ""), ""))
        if uploaded else None
    )
    board_editor_payload = (
        _plan_row_with_freshness(
            order,
            board_editor,
            snapshot_json.get(str(board_editor.get("name") or ""), ""),
        )
        if board_editor
        else None
    )
    if board_editor_payload is not None:
        # Posed Board Editor copies may be approved/exported once geometry and
        # machine-angle checks pass. Only Draft rows remain approvable; an
        # Approved tip stays visible on Edited without falling back to older Draft.
        validation = board_editor_payload.get("validation") or {}
        status = str(board_editor_payload.get("status") or "").strip()
        ready = (
            str(validation.get("status") or "") == "Valid"
            and not validation.get("needs_recalculation")
            and bool(str(board_editor_payload.get("snapshot_json") or "").strip())
        )
        board_editor_payload["manufacturing_blocked"] = status == DRAFT and not ready
        board_editor_payload["manufacturing_block_reason"] = (
            "board_editor_plan_not_ready"
            if status == DRAFT and not ready
            else None
        )
        board_editor_payload["can_approve"] = status == DRAFT and ready
        board_editor_payload["can_export"] = ready
        board_editor_payload["surface_role"] = "board_editor_applied"
        board_editor_payload["is_current_approved_tip"] = (
            status == APPROVED
            and str(board_editor_payload.get("name") or "") == (current_approved_name or "")
        )
        unapplied = _board_editor_unapplied_draft_hint(
            str(order.name),
            str(board_editor_payload.get("name") or ""),
        )
        board_editor_payload["editor_draft"] = {
            "present": bool(unapplied.get("present")),
            "unapplied": bool(unapplied.get("unapplied")),
            "draft_version": cint(unapplied.get("draft_version")),
            "last_created_draft_version": cint(unapplied.get("last_created_draft_version")),
            "last_created_plan": str(unapplied.get("last_created_plan") or ""),
        }

    return {
        "order_name": order.name,
        "background_recalculation": overlay_background_recalculation(order.name),
        "order_status": str(getattr(order, "status", None) or "Draft"),
        "revision_state": str(getattr(order, "revision_state", None) or "Current"),
        "current_production_stage": getattr(order, "current_production_stage", None),
        "production_path": getattr(order, "production_path", None),
        "approved_plan": current_approved_name,
        "capabilities": capabilities,
        "optimization_catalog": optimization_catalog(),
        "machine_type_catalog": machine_type_catalog(),
        "calculation_settings": calculation_settings,
        "editable_settings": calculation_settings if capabilities["edit_settings"] else None,
        "plans": {
            "system_draft": (
                _plan_row_with_freshness(
                    order, system,
                    snapshot_json.get(str(system.get("name") or ""), ""),
                )
                if system else None
            ),
            "uploaded_draft": uploaded_payload,
            "board_editor_draft": board_editor_payload,
            "approved": (
                _plan_row_with_freshness(
                    order, approved,
                    snapshot_json.get(str(approved.get("name") or ""), ""),
                )
                if approved else None
            ),
        },
    }


__all__ = ["get_plan_workspace_snapshot"]
