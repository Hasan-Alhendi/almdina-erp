from __future__ import annotations

from typing import Any

import frappe
from frappe import _
from frappe.utils import cint
from almdina_erp.almdina_erp.infrastructure.frappe.error_response import record_unexpected_errors

from almdina_erp.almdina_erp.application.security.drawing_action_policy import (
    DrawingActionDenied,
    DrawingActionState,
    required_upload_capability,
    validate_assigned_drawing_action,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    require_cutting_plan_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_runtime_repository import (
    manufacturing_plan_document,
    manufacturing_plan_settings,
    manufacturing_tool_diameters,
)
from almdina_erp.almdina_erp.infrastructure.frappe.order_tracking_repository import (
    get_order,
)
from almdina_erp.almdina_erp.infrastructure.frappe.stage_assignment_access import (
    require_stage_assignment_access,
)
from almdina_erp.almdina_erp.services.order_cache_revision import bump_order_cache_revision

MAX_DXF_FILE_SIZE = 10 * 1024 * 1024

_POLICY_MESSAGES = {
    "not_at_drawing": "هذا الإجراء متاح فقط عندما يكون الطلب في مرحلة الرسم.",
    "designer_not_assigned": "أسند الطلب إلى مستخدم قبل تنفيذ هذا الإجراء.",
    "not_assigned_designer": "فقط المستخدم المسند لهذا الطلب يمكنه تنفيذ هذا الإجراء.",
    "plan_already_approved": "الخطة معتمدة ومقفلة ولا يمكن استبدال ملف DXF.",
}


def _drawing_state(order: Any, *, production_dxf: str | None = None) -> DrawingActionState:
    return DrawingActionState(
        status=str(order.status or ""),
        production_path=str(order.production_path or ""),
        current_department=str(order.current_department or ""),
        current_assignee=str(order.current_assignee or ""),
        session_user=str(frappe.session.user or ""),
        approved_plan=str(order.approved_plan or ""),
        production_dxf=str(production_dxf or ""),
    )


def _throw_policy_error(error: DrawingActionDenied) -> None:
    frappe.throw(
        _(_POLICY_MESSAGES.get(error.code, "لا يسمح سير العمل الحالي بتنفيذ إجراء الرسم هذا.")),
        frappe.PermissionError,
    )


def _authorize_order(
    order: Any,
    capability: str,
    *,
    require_unlocked_plan: bool = True,
    require_assigned_designer: bool = True,
    require_assignment: bool = True,
) -> Any:
    order.check_permission("read")
    require_cutting_plan_capability(order, capability)
    if require_assignment:
        require_stage_assignment_access(order)
    if require_assigned_designer:
        try:
            validate_assigned_drawing_action(
                _drawing_state(order),
                require_unlocked_plan=require_unlocked_plan,
            )
        except DrawingActionDenied as error:
            _throw_policy_error(error)
    elif require_unlocked_plan and order.approved_plan:
        status = str(getattr(order, "status", None) or "Draft").strip()
        has_stage = bool(str(getattr(order, "current_production_stage", None) or "").strip())
        if status != "Draft" or has_stage:
            _throw_policy_error(DrawingActionDenied("plan_already_approved"))
    return order


def _get_authorized_order(
    order_name: str,
    capability: str,
    *,
    require_unlocked_plan: bool = True,
    require_assigned_designer: bool = True,
    require_assignment: bool = True,
) -> Any:
    order = get_order(order_name)
    return _authorize_order(
        order,
        capability,
        require_unlocked_plan=require_unlocked_plan,
        require_assigned_designer=require_assigned_designer,
        require_assignment=require_assignment,
    )


def _validate_dxf_file_metadata(file_url: str, *, file_id: str | None = None) -> tuple[str, Any]:
    """Accept only a private, unattached DXF staging file.

    The browser uploads the file before any plan mutation. Keeping the staged
    File unattached prevents an unauthorized or invalid upload from becoming a
    document attachment before authorization and geometry validation succeed.
    """

    normalized_url = str(file_url or "").strip()
    from almdina_erp.almdina_erp.domain.cutting.dxf_issue import (
        CATEGORY_FILE,
        FILE_ATTACHED_ELSEWHERE,
        FILE_INVALID_EXTENSION,
        FILE_MISSING,
        FILE_NOT_PRIVATE,
        FILE_REQUIRED,
        FILE_TOO_LARGE,
        DxfIssueTarget,
        issue,
    )
    from almdina_erp.almdina_erp.services.dxf_import_service import DxfImportError

    if not normalized_url:
        raise DxfImportError(issues=[issue(FILE_REQUIRED, CATEGORY_FILE, target=DxfIssueTarget(kind="file"))])
    if not normalized_url.lower().split("?", 1)[0].endswith(".dxf"):
        raise DxfImportError(issues=[issue(FILE_INVALID_EXTENSION, CATEGORY_FILE, target=DxfIssueTarget(kind="file"))])

    fields = [
            "name",
            "file_size",
            "is_private",
            "attached_to_doctype",
            "attached_to_name",
            "attached_to_field",
        ]
    if file_id:
        # Different File rows can share a deduplicated URL. Bind the exact
        # uploader result rather than whichever row the database returns first.
        file_row = frappe.db.get_value(
            "File", {"name": str(file_id), "file_url": normalized_url}, fields, as_dict=True,
        )
    else:
        # Compatibility for older clients: prefer the current user's private,
        # unattached staging row, not a historical attachment at the same URL.
        file_row = frappe.db.get_value("File", {
            "file_url": normalized_url, "owner": frappe.session.user, "is_private": 1,
            "attached_to_doctype": ["is", "not set"],
            "attached_to_name": ["is", "not set"],
            "attached_to_field": ["is", "not set"],
        }, fields, as_dict=True)
        if file_row is None:
            file_row = frappe.db.get_value("File", {"file_url": normalized_url}, fields, as_dict=True)
    if not file_row:
        raise DxfImportError(issues=[issue(FILE_MISSING, CATEGORY_FILE, target=DxfIssueTarget(kind="file"))])
    if not cint(file_row.is_private):
        raise DxfImportError(issues=[issue(FILE_NOT_PRIVATE, CATEGORY_FILE, target=DxfIssueTarget(kind="file"))])
    if (
        file_row.attached_to_doctype
        or file_row.attached_to_name
        or file_row.attached_to_field
    ):
        raise DxfImportError(issues=[issue(FILE_ATTACHED_ELSEWHERE, CATEGORY_FILE, target=DxfIssueTarget(kind="file"))])

    file_size = int(file_row.file_size or 0)
    if file_size > MAX_DXF_FILE_SIZE:
        raise DxfImportError(issues=[issue(FILE_TOO_LARGE, CATEGORY_FILE, target=DxfIssueTarget(kind="file"), params={"maximum_mb": 10, "actual_bytes": file_size})])
    # The read-only failure preview must not become a way to inspect someone
    # else's private staging upload. Reuse native File ownership/sharing rules.
    frappe.get_doc("File", file_row.name).check_permission("read")
    return normalized_url, file_row


def _attach_validated_dxf_file(plan: Any, file_row: Any) -> None:
    """Attach only a staging file that has passed authorization and validation."""

    frappe.db.set_value(
        "File",
        file_row.name,
        {
            "attached_to_doctype": "Cutting Plan",
            "attached_to_name": plan.name,
            "attached_to_field": "dxf_file",
        },
        update_modified=False,
    )


def reject_known_snapshot_error(error: Exception, *, order_name: str = "") -> None:
    """Turn a known geometry rejection into a public validation error.

    A snapshot failure without structured issues is a programming error and is
    re-raised unchanged.
    """

    known = list(getattr(error, "issues", ()) or ())
    if not known:
        raise error
    from dataclasses import replace

    stamped = []
    for item in known:
        params = dict(item.params)
        if order_name:
            params.setdefault("order_name", order_name)
        stamped.append(replace(item, params=params))
    _throw_dxf_validation_errors(issues=stamped, validation_coverage="complete")


def _throw_dxf_validation_errors(
    errors: list[str] | None = None,
    *,
    issues: list | None = None,
    validation_coverage: str = "partial",
) -> None:
    from almdina_erp.almdina_erp.domain.cutting.dxf_issue import (
        CATEGORY_WORKFLOW,
        LEGACY_MESSAGE,
        issue,
    )
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        render_error_cards_html,
        public_dxf_issues,
    )
    from almdina_erp.almdina_erp.infrastructure.frappe.error_response import attach_error_response

    resolved = list(issues or [])
    if not resolved:
        for message in errors or []:
            text = str(message).strip()
            if text:
                resolved.append(
                    issue(
                        LEGACY_MESSAGE,
                        CATEGORY_WORKFLOW,
                        params={"message": text},
                    )
                )
    message = render_error_cards_html(resolved, context="upload")
    attach_error_response(
        operation="dxf_upload", title=_("The DXF file could not be accepted"),
        issues=public_dxf_issues(resolved), outcome="rejected",
        validation_coverage=validation_coverage,
    )
    frappe.throw(message, title=_("تعذر قبول ملف DXF"))


@frappe.whitelist()
def mark_dxf_exported(order_name: str) -> dict[str, Any]:
    order = _get_authorized_order(
        order_name,
        Capability.EXPORT_DXF,
        require_assigned_designer=False,
        require_assignment=True,
        require_unlocked_plan=False,
    )
    current = order.drawing_dxf_status or "None"
    if current in {"None", "Exported"}:
        frappe.db.set_value(
            "Door Cutting Order",
            order.name,
            "drawing_dxf_status",
            "Exported",
            update_modified=True,
        )
        bump_order_cache_revision(order.name)
    return {
        "name": order.name,
        "drawing_dxf_status": frappe.db.get_value(
            "Door Cutting Order",
            order.name,
            "drawing_dxf_status",
        ),
    }


def _uploaded_dxf_import_context(order_name: str) -> tuple[Any, Any | None]:
    """Validate Uploaded DXF against current manufacturing (System) settings.

    An existing Uploaded DXF Draft may still hold stale trim/kerf from an older
    revision. Import authority is the operator-edited System manufacturing
    settings so validation, save, display, and later approve stay aligned.
    """
    return manufacturing_plan_settings(order_name), manufacturing_plan_document(order_name)


@frappe.whitelist()
@record_unexpected_errors("dxf_upload")
def upload_production_dxf(order_name: str, file_url: str, file_id: str | None = None) -> dict[str, Any]:
    # Security order is intentional and regression-tested:
    # private+unattached staging -> authorization -> geometry validation ->
    # Cutting Plan persistence -> File attachment -> order-owned workflow state.
    from almdina_erp.almdina_erp.services.dxf_import_service import DxfImportError
    try:
        normalized_url, file_row = (
            _validate_dxf_file_metadata(file_url, file_id=file_id)
            if file_id else _validate_dxf_file_metadata(file_url)
        )
    except DxfImportError as error:
        _throw_dxf_validation_errors(issues=error.issues)

    order = get_order(order_name)
    from almdina_erp.almdina_erp.services.cutting_plan_command_service import (
        current_uploaded_dxf_file,
        finalize_uploaded_dxf_order_state,
        save_uploaded_dxf_plan,
    )

    existing_file = current_uploaded_dxf_file(order.name)
    upload_capability = required_upload_capability(
        _drawing_state(order, production_dxf=existing_file)
    )
    order = _authorize_order(
        order,
        upload_capability,
        require_assigned_designer=False,
        require_assignment=True,
    )
    replacing_existing_file = bool(existing_file)

    from almdina_erp.almdina_erp.services.strict_dxf_import_service import (
        parse_production_dxf,
    )

    try:
        settings, _plan_document = _uploaded_dxf_import_context(order.name)
        custom_snapshot = parse_production_dxf(
            normalized_url,
            order,
            settings=settings,
            tool_diameters=manufacturing_tool_diameters(order.name),
        )
    except DxfImportError as error:
        _throw_dxf_validation_errors(issues=getattr(error, "issues", None))

    validation = custom_snapshot.get("validation") or {}
    if not validation.get("is_valid"):
        _throw_dxf_validation_errors(validation.get("errors") or [])

    from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
        DxfGeometrySnapshotError,
    )

    try:
        plan = save_uploaded_dxf_plan(
            order,
            custom_snapshot,
            normalized_url,
            capability=upload_capability,
        )
    except DxfGeometrySnapshotError as error:
        reject_known_snapshot_error(error, order_name=str(getattr(order, "name", "") or ""))

    # The file is linked only after all business authorization, geometry checks,
    # and canonical plan persistence have succeeded.
    _attach_validated_dxf_file(plan, file_row)
    finalize_uploaded_dxf_order_state(order, plan)

    order.add_comment(
        "Info",
        text=_("DXF file {0} by {1}.").format(
            _("replaced") if replacing_existing_file else _("uploaded"),
            frappe.session.user,
        ),
    )
    return {
        "name": order.name,
        "cutting_plan": plan.name,
        "production_dxf": normalized_url,
        "drawing_dxf_status": "Uploaded",
        "custom_plan_json": str(plan.snapshot_json or ""),
        "required_capability": upload_capability,
    }


@frappe.whitelist()
def recalculate_drawing_plan(
    order_name: str,
    packing_mode: str | None = None,
    cutting_machine_type: str | None = None,
    kerf_mm: float | None = None,
    trim_margin_mm: float | None = None,
    optimization_time_limit_sec: float | None = None,
) -> dict[str, Any]:
    """Compatibility facade for the canonical focused cutting-plan command."""

    from almdina_erp.almdina_erp.services.order_plan_permission_service import (
        recalculate_order,
    )

    return recalculate_order(
        order_name=order_name,
        packing_mode=packing_mode,
        cutting_machine_type=cutting_machine_type,
        kerf_mm=kerf_mm,
        trim_margin_mm=trim_margin_mm,
        optimization_time_limit_sec=optimization_time_limit_sec,
    )


@frappe.whitelist()
def approve_production_dxf(
    order_name: str,
    plan_source: str = "System",
    plan_name: str | None = None,
) -> dict[str, Any]:
    """Compatibility facade for the focused capability-managed approval service."""

    from almdina_erp.almdina_erp.services.drawing_approval_service import (
        approve_production_dxf as approve_drawing_plan,
    )

    return approve_drawing_plan(
        order_name=order_name,
        plan_source=plan_source,
        plan_name=plan_name,
    )


__all__ = [
    "approve_production_dxf",
    "mark_dxf_exported",
    "recalculate_drawing_plan",
    "upload_production_dxf",
]
