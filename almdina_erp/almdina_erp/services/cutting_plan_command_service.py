from __future__ import annotations

from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, flt, now_datetime

from almdina_erp.almdina_erp.application.cutting.plan_revisions import (
    PlanSettings,
    UpdatePlanSettingsCommand,
    update_settings,
)
from almdina_erp.almdina_erp.application.orders.plan_snapshot_security import (
    sanitize_stored_plan_snapshot_json,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    BOARD_EDITOR,
    DRAFT,
    SUPERSEDED,
    SYSTEM,
    UPLOADED_DXF,
    manufacturing_actions_allowed,
)
from almdina_erp.almdina_erp.domain.cutting.offcut_policy import (
    preserve_offcut_classification,
)
from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
    coerce_deduct_edge_thickness,
)
from almdina_erp.almdina_erp.domain.cutting.plan_settings import (
    PlanSettingsValidationError,
    canonical_default_plan_settings,
    normalize_plan_settings,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    require_cutting_plan_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_command_repository import (
    FrappeCuttingPlanCommandRepository,
)
from almdina_erp.almdina_erp.domain.cutting.plan_freshness import (
    decide_uploaded_manufacturing_trim_mismatch,
)
from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
    compare_manufacturing_tool_diameters,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_runtime_repository import (
    manufacturing_plan_document,
    manufacturing_plan_settings,
    manufacturing_tool_diameters,
)
from almdina_erp.almdina_erp.services.cutting_plan_invalidation_service import (
    sync_uploaded_draft_manufacturing_trim,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_costing_workspace import (
    COST_SNAPSHOT_VERSION,
    apply_plan_costs,
    factory_execution_edge_cost,
    initialize_draft_plan_cost_snapshot,
    refresh_order_commercial_totals,
)
from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
    CalculationCancelled,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    apply_calculation_outcome,
    apply_validated_dxf_snapshot,
    backfill_piece_instance_ids,
    calculate_system_plan,
    freshness_expected_fingerprint,
    plan_input_fingerprint,
)
from almdina_erp.almdina_erp.services.order_cache_revision import bump_order_cache_revision
from almdina_erp.almdina_erp.infrastructure.frappe.optimization_mode_validation import (
    require_executable_optimization_mode,
)
from almdina_erp.almdina_erp.infrastructure.frappe.stage_assignment_access import (
    require_stage_assignment_access,
)
from almdina_erp.almdina_erp.services.order_edit_policy import (
    assert_order_editable,
    user_can_recalculate_drawing_system_plan,
)


_DCO_TO_PLAN_FIELDS = {
    "packing_mode": "optimization_mode",
    "cutting_machine_type": "machine_type",
    "optimization_time_limit_sec": "optimization_time_limit_sec",
    "kerf_mm": "kerf_mm",
    "trim_margin_mm": "trim_margin_mm",
    "deduct_edge_thickness": "deduct_edge_thickness",
}
_NUMERIC_SETTING_FIELDS = frozenset(
    {"optimization_time_limit_sec", "kerf_mm", "trim_margin_mm"}
)
_CHECK_SETTING_FIELDS = frozenset({"deduct_edge_thickness"})
_DXF_COMMAND_CAPABILITIES = frozenset({Capability.UPLOAD_DXF, Capability.REPLACE_DXF})


def _settings_validation_error() -> None:
    frappe.throw(
        _("إحدى قيم إعدادات خطة القص غير صالحة."),
        frappe.ValidationError,
    )


def _settings_from_plan(plan: Any, updates: dict[str, Any] | None = None) -> PlanSettings:
    values = updates or {}

    def value(dco_field: str) -> Any:
        plan_field = _DCO_TO_PLAN_FIELDS[dco_field]
        if dco_field in values:
            return values[dco_field]
        return getattr(plan, plan_field, None)

    try:
        return normalize_plan_settings(
            optimization_mode=value("packing_mode"),
            machine_type=value("cutting_machine_type"),
            optimization_time_limit_sec=value("optimization_time_limit_sec"),
            kerf_mm=value("kerf_mm"),
            preferred_trim_mm=value("trim_margin_mm"),
            deduct_edge_thickness=value("deduct_edge_thickness"),
        )
    except PlanSettingsValidationError:
        _settings_validation_error()
        raise AssertionError("unreachable")


def _same_value(fieldname: str, left: Any, right: Any) -> bool:
    if fieldname in _CHECK_SETTING_FIELDS:
        return coerce_deduct_edge_thickness(left) == coerce_deduct_edge_thickness(right)
    if fieldname in _NUMERIC_SETTING_FIELDS:
        return abs(flt(left) - flt(right)) < 0.000001
    return str(left or "").strip() == str(right or "").strip()


def _changed_settings(plan: Any, updates: dict[str, Any]) -> list[str]:
    return [
        fieldname
        for fieldname, value in updates.items()
        if fieldname in _DCO_TO_PLAN_FIELDS
        and not _same_value(
            fieldname,
            getattr(plan, _DCO_TO_PLAN_FIELDS[fieldname], None),
            value,
        )
    ]


def _requested_updates(
    *,
    packing_mode: str | None,
    cutting_machine_type: str | None,
    kerf_mm: float | None,
    trim_margin_mm: float | None,
    optimization_time_limit_sec: float | None,
    deduct_edge_thickness: int | str | bool | None = None,
) -> dict[str, Any]:
    provided = {
        fieldname: value
        for fieldname, value in {
            "packing_mode": packing_mode,
            "cutting_machine_type": cutting_machine_type,
            "kerf_mm": kerf_mm,
            "trim_margin_mm": trim_margin_mm,
            "optimization_time_limit_sec": optimization_time_limit_sec,
            "deduct_edge_thickness": deduct_edge_thickness,
        }.items()
        if value is not None
    }
    if not provided:
        return {}

    if "packing_mode" in provided:
        # This function is reachable from a whitelisted command, so validate the
        # public mode here as well as in presentation facades. No crafted request
        # may persist or execute a known non-executable catalog entry.
        require_executable_optimization_mode(provided["packing_mode"])

    defaults = canonical_default_plan_settings()
    try:
        normalized = normalize_plan_settings(
            optimization_mode=provided.get("packing_mode", defaults.optimization_mode),
            machine_type=provided.get(
                "cutting_machine_type",
                defaults.machine_type,
            ),
            optimization_time_limit_sec=provided.get(
                "optimization_time_limit_sec",
                defaults.optimization_time_limit_sec,
            ),
            kerf_mm=provided.get("kerf_mm", defaults.kerf_mm),
            preferred_trim_mm=provided.get(
                "trim_margin_mm",
                defaults.preferred_trim_mm,
            ),
            deduct_edge_thickness=provided.get(
                "deduct_edge_thickness",
                defaults.deduct_edge_thickness,
            ),
        )
    except PlanSettingsValidationError:
        _settings_validation_error()
        raise AssertionError("unreachable")

    canonical = {
        "packing_mode": normalized.optimization_mode,
        "cutting_machine_type": normalized.machine_type,
        "kerf_mm": normalized.kerf_mm,
        "trim_margin_mm": normalized.preferred_trim_mm,
        "optimization_time_limit_sec": normalized.optimization_time_limit_sec,
        "deduct_edge_thickness": 1 if normalized.deduct_edge_thickness else 0,
    }
    return {fieldname: canonical[fieldname] for fieldname in provided}


def _assert_recalculation_state(order: Any) -> None:
    drawing_recalculation_allowed = user_can_recalculate_drawing_system_plan(order)

    if getattr(order, "approved_plan", None) and not drawing_recalculation_allowed:
        frappe.throw(
            _("خطة القص المعتمدة لا يمكن إعادة حسابها خارج مرحلة الرسم."),
            frappe.ValidationError,
        )

    if getattr(order, "current_production_stage", None) or getattr(
        order, "production_path", None
    ):
        require_stage_assignment_access(order)
        return

    if drawing_recalculation_allowed:
        return

    assert_order_editable(order)


def _sync_saved_cut_policy(order: Any, value: Any) -> None:
    """Write derived cut sizes after the manufacturing plan has stored the policy."""

    from almdina_erp.almdina_erp.infrastructure.frappe.orders.cut_dimension_adapter import (
        sync_order_cut_dimensions,
    )

    sync_order_cut_dimensions(
        order,
        deduct_edge_thickness=coerce_deduct_edge_thickness(value),
    )


def recalculation_is_allowed(order: Any) -> bool:
    """True when the current user may run a System plan recalculation now."""

    try:
        _assert_recalculation_state(order)
    except (frappe.ValidationError, frappe.PermissionError):
        return False
    return True


def _set_drawing_dxf_status(order: Any, status: str) -> None:
    """Persist only the DCO-owned drawing workflow signal, never Plan data."""

    meta = frappe.get_meta("Door Cutting Order")
    if not meta.has_field("drawing_dxf_status"):
        return
    frappe.db.set_value(
        "Door Cutting Order",
        order.name,
        "drawing_dxf_status",
        status,
        update_modified=False,
    )
    order.drawing_dxf_status = status
    bump_order_cache_revision(order.name)


def _set_approved_plan_relation(order: Any, plan: Any) -> None:
    """Persist the real aggregate relation without mirroring Plan snapshot state."""

    frappe.db.set_value(
        "Door Cutting Order",
        order.name,
        "approved_plan",
        plan.name,
        update_modified=False,
    )
    bump_order_cache_revision(order.name)
    order.approved_plan = plan.name
    if str(plan.source_type or SYSTEM) == UPLOADED_DXF:
        _set_drawing_dxf_status(order, "Approved by Drawing")


def _legacy_plan_source(source_type: str) -> str:
    if source_type == UPLOADED_DXF:
        return "Custom"
    if source_type == BOARD_EDITOR:
        return "BoardEditor"
    return "System"


def _canonical_plan_source(plan_source: str) -> str:
    normalized = str(plan_source or "System").strip().lower()
    if normalized == "system":
        return SYSTEM
    if normalized in {"custom", "uploaded dxf", "uploaded_dxf", "dxf"}:
        return UPLOADED_DXF
    if normalized in {"board editor", "board_editor", "boardeditor", "edited", "manual"}:
        return BOARD_EDITOR
    frappe.throw(_("مصدر خطة القص المحدد غير مدعوم."), frappe.ValidationError)
    raise AssertionError("unreachable")


def _assert_board_editor_manufacturing_ready(plan: Any) -> None:
    from almdina_erp.almdina_erp.domain.cutting.board_editor_manufacturing import (
        BoardEditorManufacturingError,
        assert_board_editor_manufacturing_ready,
        format_missing_geometry_message,
    )

    snapshot = frappe.parse_json(plan.snapshot_json or "{}") or {}
    try:
        assert_board_editor_manufacturing_ready(
            snapshot,
            machine_type=str(getattr(plan, "machine_type", None) or ""),
            kerf_mm=flt(getattr(plan, "kerf_mm", 0)),
        )
    except BoardEditorManufacturingError as exc:
        if exc.code == "missing_geometry":
            frappe.throw(
                format_missing_geometry_message(exc.detail, action="approve", translate=_),
                frappe.ValidationError,
            )
        messages = {
            "empty_plan": _("خطة محرر الألواح لا تحتوي قطعًا جاهزة للتصنيع."),
            "machine_rotation_forbidden": _(
                "زاوية دوران قطعة أو أكثر غير مدعومة لنوع الماكينة المحدد في الخطة."
            ),
            "material_layout_invalid": _(
                "التحقق الهندسي لخطة محرر الألواح فشل (تداخل أو خلوص غير صالح)."
            ),
        }
        frappe.throw(
            messages.get(exc.code) or _("خطة محرر الألواح غير جاهزة للاعتماد."),
            frappe.ValidationError,
        )


def _assert_addon_cutter_approval(plan: Any, *, title: str | None = None) -> None:
    from almdina_erp.almdina_erp.domain.cutting.dxf_issue import ADDON_CUTTER_REJECTED
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        render_error_cards_html,
    )
    from almdina_erp.almdina_erp.services.export_validation_service import (
        validate_cutting_plan_issues,
    )

    issues = [
        item
        for item in validate_cutting_plan_issues(plan)
        if item.code == ADDON_CUTTER_REJECTED
    ]
    if issues:
        frappe.throw(
            render_error_cards_html(issues, context="save"),
            title=title or _("تعذر اعتماد خطة القص"),
        )


def _assert_system_plan_special_outline_approval(plan: Any) -> None:
    """Reject System plan approval when Special doors are rectangular without openings.

    Uploaded DXF and Board Editor plans keep their existing approval gates.
    """

    if str(getattr(plan, "source_type", None) or SYSTEM) != SYSTEM:
        return
    from almdina_erp.almdina_erp.domain.cutting.system_plan_special_outline import (
        collect_system_plan_special_outline_issues,
    )
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        render_error_cards_html,
    )

    snapshot = frappe.parse_json(plan.snapshot_json or "{}") or {}
    issues = collect_system_plan_special_outline_issues(snapshot)
    if issues:
        frappe.throw(
            render_error_cards_html(issues, context="save"),
            title=_("Could not approve the cutting plan"),
        )


def _assert_manufacturing_tool_compatibility(order: Any, plan: Any) -> None:
    """Reject approval when the uploaded DXF was validated with other tools.

    Current diameters are read again here. A saved compatibility flag is not
    the authority, and the uploaded plan's stored diameters are not replaced.
    """

    mismatches = compare_manufacturing_tool_diameters(
        plan,
        manufacturing_tool_diameters(order.name),
    )
    if not mismatches:
        return
    from almdina_erp.almdina_erp.domain.cutting.dxf_issue import (
        CATEGORY_WORKFLOW,
        MANUFACTURING_TOOL_DIAMETERS_MISMATCH,
        issue,
    )
    from almdina_erp.almdina_erp.infrastructure.frappe.error_response import (
        attach_error_response,
    )
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        public_dxf_issues,
        render_error_cards_html,
    )

    found = issue(
        MANUFACTURING_TOOL_DIAMETERS_MISMATCH,
        CATEGORY_WORKFLOW,
        params={
            "order_name": str(getattr(order, "name", "") or ""),
            "cutting_plan": str(getattr(plan, "name", "") or ""),
            "mismatches": [item.as_payload() for item in mismatches],
        },
    )
    attach_error_response(
        operation="plan_approval",
        title=_("The cutting plan could not be approved"),
        issues=public_dxf_issues([found]),
        outcome="rejected",
        validation_coverage="complete",
    )
    frappe.throw(
        render_error_cards_html([found], context="save"),
        title=_("The cutting plan could not be approved"),
    )


def _assert_plan_ready_for_approval(order: Any, plan: Any) -> None:
    if str(plan.status or "") != DRAFT:
        frappe.throw(_("يمكن اعتماد خطة قص في حالة المسودة فقط."), frappe.ValidationError)
    if not manufacturing_actions_allowed(getattr(plan, "source_type", None)):
        frappe.throw(
            _("مصدر خطة القص المحدد لا يدعم الاعتماد والتصنيع."),
            frappe.ValidationError,
        )
    if str(plan.validation_status or "") != "Valid" or not str(plan.snapshot_json or "").strip():
        frappe.throw(
            _("خطة القص غير موجودة أو لم تنجح في التحقق الهندسي."),
            frappe.ValidationError,
        )
    if cint(getattr(plan, "cost_snapshot_version", 0)) < COST_SNAPSHOT_VERSION:
        frappe.throw(
            _("تكلفة خطة القص قديمة. حدّث الخطة أو احفظ إعدادات التكلفة ثم راجع النتيجة قبل الاعتماد."),
            frappe.ValidationError,
        )

    # Uploaded geometry was checked against specific trim and tool diameters.
    # Those comparisons identify the stale setting. The shared recalculation
    # flag is only a fallback for a packing or order-data change.
    if str(plan.source_type or SYSTEM) == UPLOADED_DXF:
        manufacturing = manufacturing_plan_settings(order.name)
        trim_decision = decide_uploaded_manufacturing_trim_mismatch(
            source_type=str(plan.source_type or ""),
            status=str(plan.status or ""),
            uploaded_trim_mm=getattr(plan, "trim_margin_mm", None),
            manufacturing_trim_mm=manufacturing.preferred_trim_mm,
        )
        if trim_decision.should_invalidate:
            frappe.throw(
                _(
                    "The uploaded plan trim margin ({0} mm) does not match the current manufacturing trim ({1} mm). Upload a new DXF that matches the current margin before approval."
                ).format(
                    flt(getattr(plan, "trim_margin_mm", 0)),
                    flt(manufacturing.preferred_trim_mm),
                ),
                frappe.ValidationError,
            )
        _assert_manufacturing_tool_compatibility(order, plan)

    if cint(plan.plan_needs_recalculation):
        frappe.throw(
            _("خطة القص قديمة. أعد حسابها أو ارفع DXF جديدًا ثم راجع النتيجة قبل الاعتماد."),
            frappe.ValidationError,
        )

    expected_fingerprint = freshness_expected_fingerprint(
        order,
        plan,
        str(plan.input_fingerprint or ""),
    )
    if not expected_fingerprint:
        frappe.throw(
            _("Plan compatibility could not be confirmed after the system update. Review the plan before starting new manufacturing."),
            frappe.ValidationError,
        )
    if not str(plan.input_fingerprint or "").strip() or plan.input_fingerprint != expected_fingerprint:
        frappe.throw(
            _("خطة القص لم تعد مطابقة لبيانات الطلب الحالية. حدّث الخطة ثم اعتمدها."),
            frappe.ValidationError,
        )

    snapshot = frappe.parse_json(plan.snapshot_json or "{}") or {}
    if snapshot.get("unplaced"):
        settings = frappe.get_single("Almdina ERP Settings")
        if not cint(settings.allow_unplaced_approval):
            frappe.throw(
                _("خطة القص تحتوي قطعًا غير موضوعة ولا يمكن اعتمادها."),
                frappe.ValidationError,
            )

    if str(plan.source_type or SYSTEM) == UPLOADED_DXF:
        if not str(plan.dxf_file or "").strip() or str(plan.dxf_status or "") != "Validated":
            frappe.throw(
                _("ارفع ملف DXF صالحًا وتحقق منه قبل اعتماد الخطة."),
                frappe.ValidationError,
            )
        # Invalid saw centers fail at upload. Absent paths are generated only
        # after this approval when the manufacturing DXF is exported.
        saw_status = str(getattr(plan, "saw_center_status", None) or "").strip()
        if saw_status not in {"", "Unknown", "Absent", "Present", "Legacy"}:
            frappe.throw(
                _("مسارات القص في ملف DXF غير صالحة ولا يمكن اعتماد خطة تصنيع غير مضمونة."),
                frappe.ValidationError,
            )

    _assert_addon_cutter_approval(plan)
    _assert_system_plan_special_outline_approval(plan)

    if str(plan.source_type or "") == BOARD_EDITOR:
        # Re-validate posed geometry on the server. Browser review is not authority.
        _assert_board_editor_manufacturing_ready(plan)


def plan_payload(plan: Any, order: Any | None = None) -> dict[str, Any]:
    snapshot_json = str(plan.snapshot_json or "")
    payload = {
        "name": getattr(order, "name", None) or plan.door_cutting_order,
        "cutting_plan": plan.name,
        "plan_revision": int(plan.revision or 0),
        "plan_status": str(plan.status or ""),
        "plan_source_type": str(plan.source_type or ""),
        "required_boards": plan.required_boards,
        "waste_area_m2": plan.waste_area_m2,
        "waste_percent": plan.waste_percent,
        "packing_method": plan.method_label,
        "packing_score": (
            f"ألواح: {int(plan.required_boards or 0)} | "
            f"هدر: {flt(plan.waste_percent):.2f}% | "
            f"الخوارزمية: {plan.method_label or plan.optimization_mode or ''}"
        ),
        "packing_mode": plan.optimization_mode,
        "cutting_machine_type": plan.machine_type,
        "kerf_mm": plan.kerf_mm,
        "trim_margin_mm": plan.trim_margin_mm,
        "optimization_time_limit_sec": plan.optimization_time_limit_sec,
        "deduct_edge_thickness": 1 if coerce_deduct_edge_thickness(
            getattr(plan, "deduct_edge_thickness", None)
        ) else 0,
        "liner_tool_diameter_mm": getattr(plan, "liner_tool_diameter_mm", None),
        "handle_recess_tool_diameter_mm": getattr(plan, "handle_recess_tool_diameter_mm", None),
        "rear_groove_tool_diameter_mm": getattr(plan, "rear_groove_tool_diameter_mm", None),
        "plan_needs_recalculation": int(plan.plan_needs_recalculation or 0),
        "cutting_plan_json": sanitize_stored_plan_snapshot_json(snapshot_json, plan),
        "system_plan_json": sanitize_stored_plan_snapshot_json(snapshot_json, plan),
    }
    if order is not None:
        payload["total_area_m2"] = getattr(order, "total_area_m2", 0)
        payload["total_edge_meters"] = getattr(order, "total_edge_meters", 0)
        approved_plan = getattr(order, "approved_plan", None)
        payload["approved_plan"] = approved_plan
        payload["approved_plan_source"] = (
            _legacy_plan_source(str(plan.source_type or SYSTEM))
            if approved_plan == plan.name
            else getattr(order, "approved_plan_source", None)
        )
    return payload


def current_uploaded_dxf_file(order_name: str) -> str:
    repository = FrappeCuttingPlanCommandRepository(Capability.UPLOAD_DXF)
    plan = repository.latest_document(
        order_name,
        source_type=UPLOADED_DXF,
        status=DRAFT,
    )
    return str(getattr(plan, "dxf_file", None) or "") if plan else ""


def _apply_manufacturing_tool_diameters(order: Any, plan: Any) -> None:
    """Store the manufacturing plan's layer bits on the uploaded draft.

    An explicit liner, handle, or rear-groove diameter is copied as itself.
    A blank layer is stored as zero so validation inherits ``kerf_mm`` instead
    of keeping a stale diameter from an older uploaded copy.
    """

    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import TOOL_DIAMETER_FIELDS

    source = manufacturing_plan_document(order.name)
    for fieldname in TOOL_DIAMETER_FIELDS:
        raw = getattr(source, fieldname, None) if source is not None else None
        try:
            number = float(raw)
        except (TypeError, ValueError):
            number = 0.0
        if number != number or number in {float("inf"), float("-inf")} or number <= 0:
            number = 0.0
        setattr(plan, fieldname, number)


def _apply_manufacturing_settings_to_uploaded_draft(order: Any, plan: Any) -> None:
    """Align a successful Uploaded DXF Draft with System manufacturing settings.

    Applied only on the validated save path so a failed upload never mutates an
    existing Uploaded Draft. Does not mark the plan for System recalculation and
    does not rewrite Approved/historical revisions.
    """

    settings = manufacturing_plan_settings(order.name)
    plan.optimization_mode = settings.optimization_mode
    plan.machine_type = settings.machine_type
    plan.optimization_time_limit_sec = settings.optimization_time_limit_sec
    plan.kerf_mm = settings.kerf_mm
    plan.trim_margin_mm = settings.preferred_trim_mm
    plan.deduct_edge_thickness = 1 if settings.deduct_edge_thickness else 0
    # Snapshot validation reads this draft. Copy the manufacturing plan's layer
    # bits first, or a stale uploaded copy keeps the saw diameter.
    _apply_manufacturing_tool_diameters(order, plan)


def save_uploaded_dxf_plan(
    order: Any,
    snapshot: dict[str, Any],
    file_url: str,
    *,
    capability: str,
) -> Any:
    if capability not in _DXF_COMMAND_CAPABILITIES:
        frappe.throw(
            _("صلاحية رفع DXF غير صالحة لهذا الأمر."),
            frappe.PermissionError,
        )
    require_cutting_plan_capability(
        order,
        capability,
        message=_("لا تملك صلاحية رفع أو استبدال DXF لهذا الطلب."),
    )
    backfill_piece_instance_ids(order)

    repository = FrappeCuttingPlanCommandRepository(capability)
    plan = repository.ensure_uploaded_dxf_draft(order)
    # Settings sync happens only after geometry already validated against the
    # same manufacturing settings, and only on this Draft before persist.
    _apply_manufacturing_settings_to_uploaded_draft(order, plan)
    initialize_draft_plan_cost_snapshot(order, plan)
    previous_classification = [
        {
            "piece_instance_id": getattr(piece, "piece_instance_id", None),
            "resource_kind": getattr(piece, "resource_kind", None),
            "offcut_source_party": getattr(piece, "offcut_source_party", None),
            "offcut_execution_party": getattr(piece, "offcut_execution_party", None),
        }
        for piece in (plan.placed_pieces or [])
    ]
    preserve_offcut_classification(snapshot, previous_classification)
    apply_validated_dxf_snapshot(order, plan, snapshot)
    apply_plan_costs(plan, edge_cost_usd=factory_execution_edge_cost(order, plan))
    plan.dxf_file = str(file_url or "").strip()
    plan.dxf_status = "Validated"
    plan.dxf_uploaded_by = frappe.session.user
    plan.dxf_uploaded_on = now_datetime()
    repository.save_document(plan)
    return plan


def finalize_uploaded_dxf_order_state(order: Any, plan: Any) -> None:
    """Refresh only order-owned state after canonical DXF Plan persistence."""

    _set_drawing_dxf_status(order, "Uploaded")
    refresh_order_commercial_totals(order, plan)
    from almdina_erp.almdina_erp.services.final_price_approval_service import (
        maybe_invalidate_final_price_approval,
    )

    maybe_invalidate_final_price_approval(
        order.name,
        reason="cost_plan_basis_changed",
        only_if_basis_changed=True,
        order=order,
    )


def _approval_cut_message(code: str) -> str:
    messages = {
        "kerf_unknown": _("لا يمكن اعتماد الخطة لأن سماكة شفرة القص غير معروفة."),
        "cut_path_does_not_match_approved_centers": _(
            "مسارات القص في ملف DXF لا تطابق هندسة الخطة، لذلك لم تُعتمد الخطة."
        ),
        "approved_cut_paths_missing": _("تعذر حفظ مسارات القص المعتمدة، لذلك لم تُعتمد الخطة."),
        "approved_cut_paths_incomplete": _("مسارات القص المعتمدة ناقصة، لذلك لم تُعتمد الخطة."),
        "approved_cut_paths_mismatch": _("مسارات القص المحفوظة لا تطابق إصدار الخطة، لذلك لم تُعتمد الخطة."),
        "dxf_unreadable": _("تعذر قراءة ملف DXF، لذلك لم تُعتمد الخطة."),
        "geometry_invalid": _("هندسة القص غير صالحة، لذلك لم تُعتمد الخطة."),
        "finished_geometry_missing": _("هندسة الدرف غير مكتملة، لذلك لم تُعتمد الخطة."),
    }
    return messages.get(code, _("تعذر حفظ مسارات القص المعتمدة، لذلك لم تُعتمد الخطة."))


def _snapshot_pieces_for_cut_paths(snapshot: dict[str, Any]) -> list[dict[str, Any]]:
    pieces: list[dict[str, Any]] = []
    for index, sheet in enumerate(snapshot.get("sheets") or []):
        if not isinstance(sheet, dict):
            continue
        sheet_no = int(sheet.get("sheet_no") or index + 1)
        for piece in sheet.get("pieces") or []:
            if not isinstance(piece, dict):
                continue
            row = dict(piece)
            row["sheet_no"] = sheet_no
            pieces.append(row)
    return pieces


def _manufacturing_mode_for_approval(plan: Any) -> str:
    if str(getattr(plan, "source_type", "") or "") != UPLOADED_DXF:
        return "generated"
    status = str(getattr(plan, "saw_center_status", None) or "").strip()
    return {
        "Present": "uploaded_present",
        "Legacy": "uploaded_legacy",
        "Absent": "generated",
    }.get(status, "uploaded_unknown")


def _sealed_snapshot_json(plan: Any) -> str:
    """Build approved cut paths before any approval pointer changes."""

    from copy import deepcopy

    from almdina_erp.almdina_erp.application.cnc.program import build_approved_cut_paths_document
    from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import ApprovedCutPathsError
    from almdina_erp.almdina_erp.infrastructure.cutting.cnc_dxf_source import read_operational_dxf
    from almdina_erp.almdina_erp.infrastructure.frappe.cnc_operational_file_repository import (
        _dxf_disk_path,
    )

    snapshot = deepcopy(frappe.parse_json(plan.snapshot_json or "{}") or {})
    if not isinstance(snapshot, dict):
        frappe.throw(_approval_cut_message("geometry_invalid"), frappe.ValidationError)
    pieces = _snapshot_pieces_for_cut_paths(snapshot)
    mode = _manufacturing_mode_for_approval(plan)
    uploaded: dict[int, dict[str, Any]] = {}
    if mode == "uploaded_present":
        path = _dxf_disk_path(str(getattr(plan, "dxf_file", "") or ""))
        if not path:
            frappe.throw(_approval_cut_message("dxf_unreadable"), frappe.ValidationError)
        kerf = flt(getattr(plan, "kerf_mm", None) or snapshot.get("kerf_mm") or 0)
        allowance = kerf / 2.0 if kerf > 0 else 0.0
        for index, sheet in enumerate(snapshot.get("sheets") or []):
            if not isinstance(sheet, dict) or not sheet.get("pieces"):
                continue
            sheet_no = int(sheet.get("sheet_no") or index + 1)
            try:
                uploaded[sheet_no] = read_operational_dxf(
                    path,
                    sheet_no=sheet_no,
                    boundary_allowance_mm=allowance,
                )
            except Exception:
                frappe.throw(_approval_cut_message("dxf_unreadable"), frappe.ValidationError)
    try:
        snapshot["approved_cut_paths"] = build_approved_cut_paths_document(
            snapshot,
            pieces,
            manufacturing_mode=mode,
            uploaded_by_sheet=uploaded,
        )
    except ApprovedCutPathsError as exc:
        frappe.throw(_approval_cut_message(exc.code), frappe.ValidationError)
    return frappe.as_json(snapshot)


def approve_order_plan(
    order: Any,
    plan_source: str,
    *,
    plan_name: str | None = None,
) -> dict[str, Any]:
    """Approve the reviewed Draft Cutting Plan without recalculation, DCO save, or cost entry."""

    require_cutting_plan_capability(
        order,
        Capability.APPROVE_DXF,
        message=_("لا تملك صلاحية اعتماد خطة القص لهذا الطلب."),
    )
    source_type = _canonical_plan_source(plan_source)
    repository = FrappeCuttingPlanCommandRepository(Capability.APPROVE_DXF)
    explicit_name = str(plan_name or "").strip()
    if explicit_name:
        if not frappe.db.exists("Cutting Plan", explicit_name):
            frappe.throw(_("خطة القص المحددة غير موجودة."), frappe.ValidationError)
        plan = repository.get_document(explicit_name)
        if str(getattr(plan, "door_cutting_order", None) or "") != str(order.name):
            frappe.throw(
                _("خطة القص المحددة لا تنتمي إلى هذا الطلب."),
                frappe.PermissionError,
            )
        if str(getattr(plan, "plan_kind", "Order") or "Order") != "Order":
            frappe.throw(_("خطة القص المحددة ليست خطة طلب."), frappe.ValidationError)
        if str(getattr(plan, "source_type", None) or "") != source_type:
            frappe.throw(
                _("مصدر خطة القص المحددة لا يطابق تبويب الاعتماد."),
                frappe.ValidationError,
            )
        if str(getattr(plan, "status", None) or "") != DRAFT:
            frappe.throw(
                _("يمكن اعتماد خطة قص في حالة المسودة فقط."),
                frappe.ValidationError,
            )
    else:
        plan = repository.latest_document(
            order.name,
            source_type=source_type,
            status=DRAFT,
        )
        if not plan:
            # Historical cancellations that predate geometry-preserving Draft
            # copies can recover the last Cancelled tip once, without recalculation.
            plan = repository.ensure_geometry_draft_from_cancelled(
                order,
                source_type=source_type,
            )
    if not plan:
        if source_type == SYSTEM:
            message = _("لا توجد خطة قص من النظام جاهزة للاعتماد. أعد حساب الخطة أولًا.")
        elif source_type == BOARD_EDITOR:
            message = _(
                "لا توجد خطة معدّلة من محرر الألواح جاهزة للاعتماد. "
                "طبّق التوزيع من المحرر أولًا."
            )
        else:
            message = _("لا توجد خطة DXF صالحة جاهزة للاعتماد. ارفع DXF أولًا.")
        frappe.throw(message, frappe.ValidationError)

    if source_type == BOARD_EDITOR and cint(getattr(plan, "cost_snapshot_version", 0)) < COST_SNAPSHOT_VERSION:
        # Older Board Editor drafts created before cost wiring still use the
        # existing plan-cost path; no new formulas.
        initialize_draft_plan_cost_snapshot(order, plan)
        apply_plan_costs(plan, edge_cost_usd=factory_execution_edge_cost(order, plan))
        repository.save_document(plan)

    _assert_plan_ready_for_approval(order, plan)
    order.ensure_special_shapes_documented()

    # Re-read under the same transaction before mutating approval pointers so a
    # concurrent approve cannot leave a partial supersede + wrong approved_plan.
    current_status = frappe.db.get_value("Cutting Plan", plan.name, "status")
    if str(current_status or "") != DRAFT:
        frappe.throw(
            _("خطة القص لم تعد في حالة المسودة. أعد تحميل مساحة العمل ثم حاول الاعتماد مرة أخرى."),
            frappe.ValidationError,
        )
    current_approved = str(
        frappe.db.get_value("Door Cutting Order", order.name, "approved_plan") or ""
    ).strip()
    if current_approved and current_approved == str(plan.name):
        frappe.throw(
            _("هذه الخطة معتمدة بالفعل لهذا الطلب."),
            frappe.ValidationError,
        )

    # Seal cutter centers before superseding the previous approval. A failed
    # seal leaves every approval pointer unchanged.
    original_snapshot = str(plan.snapshot_json or "")
    sealed_snapshot = _sealed_snapshot_json(plan)

    for previous in repository.approved_documents(order.name, exclude=plan.name):
        previous.status = SUPERSEDED
        repository.save_document(previous, allow_status_transition=True)

    # Reload after supersede writes so status/fingerprint cannot drift mid-flight.
    plan = repository.get_document(plan.name)
    if str(plan.status or "") != DRAFT:
        frappe.throw(
            _("تعارض اعتماد: تغيّرت حالة الخطة أثناء العملية ولم يُغيَّر مؤشر الاعتماد."),
            frappe.ValidationError,
        )
    _assert_plan_ready_for_approval(order, plan)
    if frappe.parse_json(plan.snapshot_json or "{}") != frappe.parse_json(original_snapshot or "{}"):
        frappe.throw(
            _("تعارض اعتماد: تغيّرت هندسة الخطة أثناء العملية ولم يُغيَّر مؤشر الاعتماد."),
            frappe.ValidationError,
        )

    plan.snapshot_json = sealed_snapshot
    plan.status = APPROVED
    plan.approved_by = frappe.session.user
    plan.approved_on = now_datetime()
    repository.save_document(plan, allow_status_transition=True)
    _set_approved_plan_relation(order, plan)
    refresh_order_commercial_totals(order, plan)
    from almdina_erp.almdina_erp.services.final_price_approval_service import (
        maybe_invalidate_final_price_approval,
    )

    # Production status alone must not clear price approval; only a real basis shift.
    # Plan identity alone is ignored when board count and commercial totals match.
    invalidated = maybe_invalidate_final_price_approval(
        order.name,
        reason="cost_plan_authority_changed",
        only_if_basis_changed=True,
        order=order,
    )

    return {
        "name": order.name,
        "status": "Approved",
        "cutting_plan": plan.name,
        "revision": cint(plan.revision),
        "approved_plan_source": _legacy_plan_source(source_type),
        "final_price_approval_invalidated": bool(invalidated),
    }


def _apply_tool_diameters(plan: Any, updates: dict[str, Any]) -> list[str]:
    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import (
        TOOL_DIAMETER_FIELDS,
        explicit_diameter,
    )

    changed: list[str] = []
    for fieldname in TOOL_DIAMETER_FIELDS:
        if fieldname not in updates or updates[fieldname] is None:
            continue
        explicit = explicit_diameter(updates[fieldname], fieldname)
        if explicit is None:
            continue
        current = getattr(plan, fieldname, None)
        if current is not None and abs(flt(current) - explicit) < 0.000001:
            continue
        setattr(plan, fieldname, explicit)
        changed.append(fieldname)
    return changed


def save_system_plan_settings(
    order: Any,
    updates: dict[str, Any],
) -> dict[str, Any]:
    require_cutting_plan_capability(
        order,
        Capability.EDIT_OPTIMIZER_SETTINGS,
        message=_("لا تملك صلاحية تعديل إعدادات خطة القص لهذا الطلب."),
    )
    repository = FrappeCuttingPlanCommandRepository(Capability.EDIT_OPTIMIZER_SETTINGS)
    plan = repository.ensure_system_draft(order)
    changed = _changed_settings(plan, updates)
    if changed:
        update_settings(
            UpdatePlanSettingsCommand(
                plan_name=plan.name,
                settings=_settings_from_plan(plan, updates),
            ),
            repository,
        )
        plan = repository.get_document(plan.name)
        if "deduct_edge_thickness" in changed:
            _sync_saved_cut_policy(order, updates["deduct_edge_thickness"])
    # Layer diameters do not move doors. Persist them without marking the
    # nesting plan stale and without rewriting an approved snapshot.
    diameter_changed = _apply_tool_diameters(plan, updates)
    if diameter_changed:
        _assert_addon_cutter_approval(
            plan,
            title=_("Could not save cutting plan settings"),
        )
        repository.save_document(plan)
        plan = repository.get_document(plan.name)
    # Uploaded DXF fingerprints include the uploaded revision's own trim, so a
    # System trim edit must explicitly realign Uploaded Draft staleness.
    uploaded_trim_sync = sync_uploaded_draft_manufacturing_trim(order)
    result = plan_payload(plan, order)
    result["changed_fields"] = [*changed, *diameter_changed]
    result["uploaded_plan_trim_invalidated"] = bool(uploaded_trim_sync)
    return result


def apply_requested_plan_settings_in_memory(
    plan: Any,
    updates: dict[str, Any] | None = None,
) -> list[str]:
    """Apply requested optimizer settings on a loaded plan without saving."""

    updates = dict(updates or {})
    if not updates:
        return []
    changed = _changed_settings(plan, updates)
    settings = _settings_from_plan(plan, updates)
    plan.optimization_mode = settings.optimization_mode
    plan.machine_type = settings.machine_type
    plan.optimization_time_limit_sec = settings.optimization_time_limit_sec
    plan.kerf_mm = settings.kerf_mm
    plan.trim_margin_mm = settings.preferred_trim_mm
    plan.deduct_edge_thickness = 1 if settings.deduct_edge_thickness else 0
    diameter_changed = _apply_tool_diameters(plan, updates)
    return [*changed, *diameter_changed]


def persist_requested_plan_settings(
    order: Any,
    plan: Any,
    updates: dict[str, Any] | None = None,
    *,
    previous_deduct_edge_thickness: Any = None,
) -> list[str]:
    """Write requested settings onto the live System draft after a successful calculation."""

    updates = dict(updates or {})
    if not updates:
        return []
    repository = FrappeCuttingPlanCommandRepository(Capability.EDIT_OPTIMIZER_SETTINGS)
    if previous_deduct_edge_thickness is None:
        stored = repository.get_document(plan.name)
        previous_deduct = coerce_deduct_edge_thickness(
            getattr(stored, "deduct_edge_thickness", None)
        )
    else:
        previous_deduct = coerce_deduct_edge_thickness(previous_deduct_edge_thickness)
    changed = apply_requested_plan_settings_in_memory(plan, updates)
    if changed:
        require_cutting_plan_capability(
            order,
            Capability.EDIT_OPTIMIZER_SETTINGS,
            message=_("لا تملك صلاحية تغيير خوارزمية أو إعدادات محسن خطة القص."),
        )
        repository.save_document(plan)
    committed_deduct = coerce_deduct_edge_thickness(
        getattr(plan, "deduct_edge_thickness", None)
    )
    if "deduct_edge_thickness" in updates and committed_deduct != previous_deduct:
        _sync_saved_cut_policy(order, committed_deduct)
        if getattr(order, "name", None):
            order.reload()
    elif "deduct_edge_thickness" in changed:
        _sync_saved_cut_policy(order, committed_deduct)
        if getattr(order, "name", None):
            order.reload()
    return changed


def prepare_system_plan_recalculation(
    order: Any,
    updates: dict[str, Any] | None = None,
    *,
    persist_settings: bool = True,
) -> dict[str, Any]:
    """Load a consistent calculation snapshot and finish short writes first."""

    require_cutting_plan_capability(
        order,
        Capability.RECALCULATE_PLAN,
        message=_("لا تملك صلاحية إعادة حساب خطة القص لهذا الطلب."),
    )
    repository = FrappeCuttingPlanCommandRepository(Capability.RECALCULATE_PLAN)
    plan = repository.ensure_system_draft(order)
    initialize_draft_plan_cost_snapshot(order, plan)
    updates = dict(updates or {})
    if "packing_mode" in updates:
        require_executable_optimization_mode(updates["packing_mode"])
        if persist_settings:
            updates.pop("packing_mode")
    changed = _changed_settings(plan, updates)
    diameter_fields = (
        "liner_tool_diameter_mm",
        "handle_recess_tool_diameter_mm",
        "rear_groove_tool_diameter_mm",
    )
    diameter_changed = [
        fieldname
        for fieldname in diameter_fields
        if fieldname in updates
        and updates[fieldname] is not None
        and abs(flt(getattr(plan, fieldname, 0) or 0) - flt(updates[fieldname])) >= 0.000001
    ]
    if changed or diameter_changed:
        require_cutting_plan_capability(
            order,
            Capability.EDIT_OPTIMIZER_SETTINGS,
            message=_("لا تملك صلاحية تغيير خوارزمية أو إعدادات محسن خطة القص."),
        )
        if persist_settings:
            edit_repository = FrappeCuttingPlanCommandRepository(
                Capability.EDIT_OPTIMIZER_SETTINGS
            )
            if changed:
                update_settings(
                    UpdatePlanSettingsCommand(
                        plan_name=plan.name,
                        settings=_settings_from_plan(plan, updates),
                    ),
                    edit_repository,
                )
                plan = repository.get_document(plan.name)
                initialize_draft_plan_cost_snapshot(order, plan)
                if "deduct_edge_thickness" in changed:
                    _sync_saved_cut_policy(order, updates["deduct_edge_thickness"])
            if diameter_changed:
                _apply_tool_diameters(plan, updates)
                edit_repository.save_document(plan)
                plan = repository.get_document(plan.name)
        else:
            apply_requested_plan_settings_in_memory(plan, updates)

    backfill_piece_instance_ids(order)
    fingerprint = plan_input_fingerprint(order, plan)
    return {
        "order_name": order.name,
        "plan_name": plan.name,
        "fingerprint": fingerprint,
        "changed_fields": [*changed, *diameter_changed],
        "order_modified": str(getattr(order, "modified", "") or ""),
        "plan_modified": str(getattr(plan, "modified", "") or ""),
        "plan_status": str(getattr(plan, "status", "") or ""),
        "persist_settings": bool(persist_settings),
        "requested_settings": dict(updates),
    }


def calculate_system_plan_result(order: Any, plan: Any) -> Any:
    """Run the optimizer without writing Door Cutting Order or Cutting Plan."""

    from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import (
        AddonCutterRejected,
        as_dxf_issues,
    )
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import (
        render_error_cards_html,
    )

    try:
        return calculate_system_plan(order, plan, apply_outcome=False)
    except AddonCutterRejected as rejected:
        frappe.throw(
            render_error_cards_html(as_dxf_issues(rejected.findings), context="save"),
            title=_("تعذر حساب خطة القص"),
        )
    except CalculationCancelled:
        raise


def persist_system_plan_result(
    order: Any,
    plan: Any,
    outcome: Any,
    *,
    fingerprint: str,
    changed_fields: list[str] | None = None,
) -> dict[str, Any]:
    """Write a validated calculation only after live inputs still match."""

    live_fingerprint = plan_input_fingerprint(order, plan)
    if str(live_fingerprint or "") != str(fingerprint or ""):
        raise CalculationCancelled()
    apply_calculation_outcome(order, plan, outcome, fingerprint=fingerprint)
    apply_plan_costs(plan, edge_cost_usd=factory_execution_edge_cost(order, plan))
    repository = FrappeCuttingPlanCommandRepository(Capability.RECALCULATE_PLAN)
    repository.save_document(plan)
    refresh_order_commercial_totals(order, plan)
    from almdina_erp.almdina_erp.services.final_price_approval_service import (
        maybe_invalidate_final_price_approval,
    )

    invalidated = maybe_invalidate_final_price_approval(
        order.name,
        reason="cost_plan_basis_changed",
        only_if_basis_changed=True,
        order=order,
    )
    uploaded_trim_sync = sync_uploaded_draft_manufacturing_trim(order)
    result = plan_payload(plan, order)
    result["changed_fields"] = list(changed_fields or [])
    result["final_price_approval_invalidated"] = bool(invalidated)
    result["uploaded_plan_trim_invalidated"] = bool(uploaded_trim_sync)
    return result


def _lock_order_row_for_persist(order_name: str) -> None:
    frappe.db.sql(
        "select name from `tabDoor Cutting Order` where name = %s for update",
        (order_name,),
    )


def recalculate_system_plan(
    order: Any,
    updates: dict[str, Any] | None = None,
    *,
    commit_between_phases: bool = False,
) -> dict[str, Any]:
    prepared = prepare_system_plan_recalculation(order, updates)
    if commit_between_phases:
        frappe.db.commit()
        order = frappe.get_doc("Door Cutting Order", prepared["order_name"])
    repository = FrappeCuttingPlanCommandRepository(Capability.RECALCULATE_PLAN)
    plan = repository.get_document(prepared["plan_name"])
    from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
        cancellation_scope,
    )
    from almdina_erp.almdina_erp.infrastructure.frappe.system_plan_recalculation_job_store import (
        FrappeSystemPlanRecalculationJobStore,
        SavePriorityCancellationToken,
    )

    store = FrappeSystemPlanRecalculationJobStore()
    token = SavePriorityCancellationToken(store, prepared["order_name"])
    with cancellation_scope(token):
        outcome = calculate_system_plan_result(order, plan)
    if commit_between_phases:
        frappe.db.commit()
    _lock_order_row_for_persist(prepared["order_name"])
    if commit_between_phases:
        order = frappe.get_doc("Door Cutting Order", prepared["order_name"])
        plan = repository.get_document(prepared["plan_name"])
    return persist_system_plan_result(
        order,
        plan,
        outcome,
        fingerprint=prepared["fingerprint"],
        changed_fields=prepared["changed_fields"],
    )


@frappe.whitelist()
def recalculate_order_plan(
    order_name: str,
    packing_mode: str | None = None,
    cutting_machine_type: str | None = None,
    kerf_mm: float | None = None,
    trim_margin_mm: float | None = None,
    optimization_time_limit_sec: float | None = None,
    deduct_edge_thickness: int | str | bool | None = None,
) -> dict[str, Any]:
    """Canonical plan-owned replacement for the legacy DCO recalculation save."""

    name = str(order_name or "").strip()
    if not name:
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)

    order = frappe.get_doc("Door Cutting Order", name)
    order.check_permission("read")
    require_cutting_plan_capability(
        order,
        Capability.RECALCULATE_PLAN,
        message=_("لا تملك صلاحية إعادة حساب خطة القص لهذا الطلب."),
    )
    _assert_recalculation_state(order)

    result = recalculate_system_plan(
        order,
        _requested_updates(
            packing_mode=packing_mode,
            cutting_machine_type=cutting_machine_type,
            kerf_mm=kerf_mm,
            trim_margin_mm=trim_margin_mm,
            optimization_time_limit_sec=optimization_time_limit_sec,
            deduct_edge_thickness=deduct_edge_thickness,
        ),
        commit_between_phases=True,
    )
    order.add_comment(
        "Info",
        text=_("تمت إعادة حساب خطة القص {0} بواسطة {1}.").format(
            result.get("cutting_plan") or "",
            frappe.session.user,
        ),
    )
    return result


__all__ = [
    "approve_order_plan",
    "current_uploaded_dxf_file",
    "finalize_uploaded_dxf_order_state",
    "plan_payload",
    "recalculate_order_plan",
    "calculate_system_plan_result",
    "persist_system_plan_result",
    "apply_requested_plan_settings_in_memory",
    "persist_requested_plan_settings",
    "prepare_system_plan_recalculation",
    "recalculate_system_plan",
    "recalculation_is_allowed",
    "save_system_plan_settings",
    "save_uploaded_dxf_plan",
]
