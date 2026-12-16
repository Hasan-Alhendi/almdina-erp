from __future__ import annotations

from typing import Any, Mapping

import frappe
from frappe import _

from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
    OptimizationOutcome,
)
from almdina_erp.almdina_erp.domain.cutting.plan_fingerprint_contract import MANUFACTURING_BASELINE_VERSION
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    apply_calculation_outcome,
    plan_input_fingerprint,
)


_SETTING_TO_PLAN_FIELD = {
    "packing_mode": "optimization_mode",
    "cutting_machine_type": "machine_type",
    "kerf_mm": "kerf_mm",
    "trim_margin_mm": "trim_margin_mm",
    "optimization_time_limit_sec": "optimization_time_limit_sec",
    "deduct_edge_thickness": "deduct_edge_thickness",
    "liner_tool_diameter_mm": "liner_tool_diameter_mm",
    "handle_recess_tool_diameter_mm": "handle_recess_tool_diameter_mm",
    "rear_groove_tool_diameter_mm": "rear_groove_tool_diameter_mm",
}


def apply_exact_system_preview(
    order: Any,
    plan: Any,
    *,
    settings: Mapping[str, Any],
    snapshot: Mapping[str, Any],
    expected_input_fingerprint: str,
) -> None:
    """Project one trusted preview onto a canonical System Draft exactly once.

    No optimizer is invoked here. The input fingerprint is recomputed after the
    preview settings are applied, so a changed order cannot accept an old
    geometry snapshot. Projection reuses the public calculation-outcome port,
    keeping this adapter independent from private workspace implementation APIs.
    """

    for setting_name, plan_field in _SETTING_TO_PLAN_FIELD.items():
        if setting_name in settings:
            setattr(plan, plan_field, settings[setting_name])

    live_fingerprint = plan_input_fingerprint(order, plan)
    live_baseline = plan_input_fingerprint(order, plan, version=MANUFACTURING_BASELINE_VERSION)
    if (not expected_input_fingerprint or live_baseline != expected_input_fingerprint
            or snapshot.get("generation_input_fingerprint") != live_fingerprint):
        frappe.throw(
            _(
                "تغيّرت بيانات الطلب أو إعدادات الخطة بعد إنشاء المعاينة. "
                "أعد معاينة الخطة قبل الحفظ."
            ),
            frappe.ValidationError,
        )

    trusted_snapshot = dict(snapshot)
    validation = trusted_snapshot.get("validation") or {}
    if not trusted_snapshot.get("sheets") or not validation.get("is_valid"):
        frappe.throw(
            _("المعاينة الحالية لم تنجح في التحقق الهندسي ولا يمكن حفظها."),
            frappe.ValidationError,
        )

    apply_calculation_outcome(
        order,
        plan,
        OptimizationOutcome(
            snapshot=trusted_snapshot,
            packing_score="",
            required_boards=len(trusted_snapshot.get("sheets") or []),
            method_label=str(trusted_snapshot.get("method_label") or ""),
            expanded_pieces=(),
        ),
        fingerprint=live_fingerprint,
    )


__all__ = ["apply_exact_system_preview"]
