from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import frappe
from frappe.utils import cint

from almdina_erp.almdina_erp.domain.cutting.catalog import DEFAULT_OPTIMIZATION_MODE_ID
from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
    ManufacturingRequirementsError,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    DRAFT,
    SYSTEM,
    UPLOADED_DXF,
    is_current_manufacturing_candidate,
)
from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
    coerce_deduct_edge_thickness,
)
from almdina_erp.almdina_erp.domain.cutting.plan_settings import (
    DEFAULT_KERF_MM,
    DEFAULT_MACHINE_TYPE,
    DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
    DEFAULT_PREFERRED_TRIM_MM,
    PlanSettings,
    normalize_plan_settings,
)
from almdina_erp.almdina_erp.domain.cutting.offcut_policy import OffcutPolicyError
from almdina_erp.almdina_erp.domain.cutting.physical_execution_contract import physical_execution_for_snapshot
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    freshness_expected_fingerprint,
)


@dataclass(frozen=True, slots=True)
class ProductionPlanFacts:
    plan_name: str | None
    approved_plan_name: str | None
    has_cutting_plan: bool
    plan_needs_recalculation: bool
    has_approved_plan: bool
    approved_plan_source_type: str | None = None
    has_factory_work: bool = True


def _plan_rows(order_name: str, **filters: Any) -> list[Any]:
    return frappe.get_all(
        "Cutting Plan",
        filters={
            "door_cutting_order": order_name,
            "plan_kind": "Order",
            **filters,
        },
        fields=["name", "revision", "status", "source_type", "modified"],
        order_by="revision desc, modified desc, creation desc",
    )


def latest_plan(order_name: str, **filters: Any) -> Any | None:
    rows = _plan_rows(order_name, **filters)
    return frappe.get_doc("Cutting Plan", rows[0].name) if rows else None


def current_working_plan(order_name: str) -> Any | None:
    """Resolve the current editable revision, never an approved/history fallback."""

    return latest_plan(order_name, status=DRAFT)


def _numeric_or_default(value: Any, default: float) -> Any:
    return default if value is None else value


def factory_default_plan_settings() -> PlanSettings:
    """Return defaults only for a plan that has no revision lineage yet.

    Zero is an explicit valid value for kerf and preferred trim, so defaults are
    applied only when Frappe returns ``None`` for a genuinely missing numeric
    value. Factory settings never rewrite an existing Cutting Plan lineage.
    """

    settings = frappe.get_cached_doc("Almdina ERP Settings")
    return normalize_plan_settings(
        optimization_mode=(
            str(settings.default_packing_mode or "").strip()
            or DEFAULT_OPTIMIZATION_MODE_ID
        ),
        machine_type=(
            str(settings.default_cutting_machine_type or "").strip()
            or DEFAULT_MACHINE_TYPE
        ),
        optimization_time_limit_sec=_numeric_or_default(
            settings.default_optimization_time_limit_sec,
            DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
        ),
        kerf_mm=_numeric_or_default(settings.default_kerf_mm, DEFAULT_KERF_MM),
        preferred_trim_mm=_numeric_or_default(
            settings.default_trim_margin_mm,
            DEFAULT_PREFERRED_TRIM_MM,
        ),
        deduct_edge_thickness=coerce_deduct_edge_thickness(
            getattr(settings, "default_deduct_edge_thickness", None)
        ),
    )


def plan_settings(plan: Any) -> PlanSettings:
    """Read one plan's own settings without reapplying current factory defaults."""

    return normalize_plan_settings(
        optimization_mode=(
            str(getattr(plan, "optimization_mode", None) or "").strip()
            or DEFAULT_OPTIMIZATION_MODE_ID
        ),
        machine_type=(
            str(getattr(plan, "machine_type", None) or "").strip()
            or DEFAULT_MACHINE_TYPE
        ),
        optimization_time_limit_sec=_numeric_or_default(
            getattr(plan, "optimization_time_limit_sec", None),
            DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
        ),
        kerf_mm=_numeric_or_default(
            getattr(plan, "kerf_mm", None),
            DEFAULT_KERF_MM,
        ),
        preferred_trim_mm=_numeric_or_default(
            getattr(plan, "trim_margin_mm", None),
            DEFAULT_PREFERRED_TRIM_MM,
        ),
        deduct_edge_thickness=coerce_deduct_edge_thickness(
            getattr(plan, "deduct_edge_thickness", None)
        ),
    )


def seed_plan_settings(order_name: str) -> PlanSettings:
    """Seed from plan lineage first; use factory defaults only for the first plan."""

    existing = latest_plan(order_name)
    return plan_settings(existing) if existing else factory_default_plan_settings()


def manufacturing_plan_document(order_name: str) -> Any | None:
    """The plan whose kerf a system-plan DXF is measured against."""

    system = latest_plan(order_name, source_type=SYSTEM, status=DRAFT)
    if system is not None:
        return system
    return latest_plan(order_name)


def manufacturing_tool_diameters(order_name: str) -> dict[str, float]:
    """Layer diameters for DXF export, import, validation, and uploaded save.

    The document is the system draft when one exists. Each add-on uses its own
    stored diameter. A blank diameter inherits that plan's kerf; kerf is never
    written over an explicit layer diameter.
    """

    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record

    settings = manufacturing_plan_settings(order_name)
    return diameters_for_record(
        manufacturing_plan_document(order_name),
        kerf_mm=settings.kerf_mm,
    )


def manufacturing_plan_settings(order_name: str) -> PlanSettings:
    """Settings the operator edits, which a system-plan DXF export cuts with.

    Optimizer fields are saved on the system draft. An older uploaded revision
    keeps the kerf it was created with, and revision order would otherwise make
    that stale copy win. A toolpath cut at 5 mm is then measured as a 3 mm bit
    and rejected even though the file was not edited.
    """

    system = latest_plan(order_name, source_type=SYSTEM, status=DRAFT)
    if system is not None:
        return plan_settings(system)
    return seed_plan_settings(order_name)


def _plan_is_stale(order: Any, plan: Any) -> bool:
    if cint(getattr(plan, "plan_needs_recalculation", 0)):
        return True
    stored = str(getattr(plan, "input_fingerprint", None) or "").strip()
    if not stored:
        return True
    try:
        return stored != freshness_expected_fingerprint(order, plan, stored)
    except ManufacturingRequirementsError:
        # Incomplete cut dimensions cannot be fingerprinted. Treat the plan as
        # stale so list/shop-floor reads stay available without trusting it.
        return True


def approved_plan_for_order(order: Any) -> Any | None:
    """Resolve the real DCO→Cutting Plan approval relation fail-closed.

    Replacement and production flows must inherit plan-owned settings/costs from
    this exact approved revision, never from compatibility projections on DCO or
    from an unrelated newer draft.
    """

    name = str(getattr(order, "approved_plan", None) or "").strip()
    if not name or not frappe.db.exists("Cutting Plan", name):
        return None
    plan = frappe.get_doc("Cutting Plan", name)
    if str(getattr(plan, "door_cutting_order", None) or "") != str(order.name):
        return None
    if str(getattr(plan, "plan_kind", None) or "Order") != "Order":
        return None
    if str(getattr(plan, "status", None) or "") != APPROVED:
        return None
    return plan


def resolve_canonical_cost_plan(order: Any | str) -> Any | None:
    """Resolve the single Cutting Plan authoritative for cost and execution reads.

    The explicit DCO approval relation always wins. Before approval, an Uploaded
    DXF Draft represents the operator-reviewed physical layout and therefore owns
    commercial/execution projections ahead of the System Draft. No timestamp on a
    newer Draft may supersede an official Approved plan implicitly.
    """

    order_doc = (
        frappe.get_doc("Door Cutting Order", order)
        if isinstance(order, str)
        else order
    )
    order_name = str(getattr(order_doc, "name", None) or "").strip()
    if not order_name:
        return None

    approved = approved_plan_for_order(order_doc)
    if approved is not None:
        return approved

    uploaded = latest_plan(
        order_name,
        status=DRAFT,
        source_type=UPLOADED_DXF,
    )
    if uploaded is not None:
        return uploaded

    return latest_plan(
        order_name,
        status=DRAFT,
        source_type=SYSTEM,
    )


def production_plan_facts(order: Any) -> ProductionPlanFacts:
    """Build shop-floor plan facts exclusively from canonical Cutting Plan state.

    ``approved_plan_name`` preserves whether the order has an explicit approval
    relation, while ``has_approved_plan`` means that exact relation is still a
    current, non-stale production approval. Source type is read from the approved
    Cutting Plan itself and is never mirrored back onto Door Cutting Order.
    """

    approved_plan_name = str(getattr(order, "approved_plan", None) or "").strip() or None
    approved = approved_plan_for_order(order)
    approved_source = (
        str(getattr(approved, "source_type", None) or "").strip() or None
        if approved is not None
        else None
    )
    candidate = approved or current_working_plan(str(order.name))
    if candidate and not is_current_manufacturing_candidate(
        status=getattr(candidate, "status", None),
        belongs_to_order=(
            str(getattr(candidate, "door_cutting_order", None) or "") == str(order.name)
            and str(getattr(candidate, "plan_kind", "Order") or "Order") == "Order"
        ),
        is_linked_approval=bool(approved and candidate.name == approved.name),
    ):
        candidate = None
    if not candidate:
        return ProductionPlanFacts(
            plan_name=None,
            approved_plan_name=approved_plan_name,
            has_cutting_plan=False,
            plan_needs_recalculation=True,
            has_approved_plan=False,
            approved_plan_source_type=approved_source,
            has_factory_work=True,
        )

    has_snapshot = bool(str(getattr(candidate, "snapshot_json", None) or "").strip())
    snapshot = frappe.parse_json(getattr(candidate, "snapshot_json", None) or "{}") or {}
    try:
        execution = physical_execution_for_snapshot(snapshot)
        # Legacy plans retain their historical production/cost behavior and do
        # not become customer-only merely because they predate stable identities.
        has_factory_work = True if execution is None else execution.has_factory_work
    except OffcutPolicyError:
        # Invalid snapshots must never dispatch production optimistically.
        has_factory_work = False
    stale = _plan_is_stale(order, candidate) if has_snapshot else True
    return ProductionPlanFacts(
        plan_name=str(candidate.name),
        approved_plan_name=approved_plan_name,
        has_cutting_plan=has_snapshot,
        plan_needs_recalculation=stale,
        has_approved_plan=bool(approved and has_snapshot and not stale),
        approved_plan_source_type=approved_source,
        has_factory_work=has_factory_work,
    )


__all__ = [
    "ProductionPlanFacts",
    "approved_plan_for_order",
    "current_working_plan",
    "factory_default_plan_settings",
    "latest_plan",
    "plan_settings",
    "production_plan_facts",
    "resolve_canonical_cost_plan",
    "seed_plan_settings",
]
