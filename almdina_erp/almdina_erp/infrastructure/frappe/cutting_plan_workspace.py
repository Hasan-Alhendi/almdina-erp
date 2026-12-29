from __future__ import annotations

from dataclasses import replace
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, flt

from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
    BoardGeometry,
    OptimizeOrderPlanCommand,
    OptimizerOptions,
    OptimizationOutcome,
    optimize_order_plan,
)
from almdina_erp.almdina_erp.application.cutting.version import ENGINE_VERSION
from almdina_erp.almdina_erp.application.orders.plan_snapshot_security import (
    sanitize_plan_snapshot,
)
from almdina_erp.almdina_erp.domain.cutting.catalog import DEFAULT_OPTIMIZATION_MODE_ID
from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
    build_manufacturing_requirements,
    require_cut_dimension_cm,
)
from almdina_erp.almdina_erp.domain.orders.cut_dimensions import (
    CutDimensionInput,
    calculate_cut_dimensions,
)
from almdina_erp.almdina_erp.domain.cutting.offcut_policy import decision_from_values
from almdina_erp.almdina_erp.services.order_cache_revision import bump_order_cache_revision
from almdina_erp.almdina_erp.domain.cutting.physical_execution_contract import (
    with_physical_execution_contract,
)
from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
    coerce_deduct_edge_thickness,
    l_shaped_raw_cut,
    persisted_cut_matches_policy,
)
from almdina_erp.almdina_erp.domain.cutting.plan_settings import (
    DEFAULT_KERF_MM,
    DEFAULT_MACHINE_TYPE,
    DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
    DEFAULT_PREFERRED_TRIM_MM,
    EdgeProtectionPolicy,
    PlanSettings,
    PlanSettingsValidationError,
    normalize_plan_settings,
    settings_for_system_search,
)
from almdina_erp.almdina_erp.domain.cutting.plan_fingerprint_contract import (
    FINGERPRINT_CONTRACT_KEY,
    FINGERPRINT_CONTRACT_VERSION,
    MANUFACTURING_BASELINE_VERSION,
    MANUFACTURING_BASELINE_KEY,
    LEGACY_V2_SCHEMAS,
    FingerprintCompatibility,
    PlanFingerprintContractError,
    freeze_geometry_piece,
    freeze_v4_board,
    freeze_v4_execution_settings,
    legacy_omission_is_safe,
    validate_v4_baseline,
)
from almdina_erp.almdina_erp.domain.orders.liner_specs import DoorLinerError
from almdina_erp.almdina_erp.domain.orders.piece_mirroring import piece_mirroring_allowed
from almdina_erp.almdina_erp.domain.cutting.plan_freshness import (
    matching_freshness_fingerprint,
)
from almdina_erp.almdina_erp.domain.orders.plan_fingerprint import fingerprint_payload
from almdina_erp.almdina_erp.infrastructure.frappe.v1_qa_engine import engine_for_current_site
from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import domain_cutting_engine
from almdina_erp.almdina_erp.infrastructure.frappe.orders.cut_dimension_plan_adapter import (
    FrappeCutDimensionPlanAdapter,
)
from almdina_erp.almdina_erp.infrastructure.frappe.historical_plan_piece_reader import (
    historical_geometry_piece,
    historical_plan_settings,
    historical_v1_piece,
)


def _board_dimensions_mm(order: Any) -> tuple[float, float]:
    width = flt(getattr(order, "full_board_width_mm", 0)) or (
        flt(getattr(order, "board_width_cm", 0)) * 10
    )
    length = flt(getattr(order, "full_board_length_mm", 0)) or (
        flt(getattr(order, "board_length_cm", 0)) * 10
    )
    return width, length


_EDGE_SELECTION_FIELDS = (
    "edge_long_right",
    "edge_long_left",
    "edge_width_top",
    "edge_width_bottom",
)


def _edge_selected(row: Any) -> bool:
    return any(cint(getattr(row, fieldname, 0)) for fieldname in _EDGE_SELECTION_FIELDS)


def _policy_cut_row(order: Any, row: Any, data: dict[str, Any], *, deduct: bool) -> dict[str, Any]:
    """Use the saved cut when it already equals the calculated policy size.

    Rows with no selected edge keep their persisted manufacturing identity.
    A selected edge is overlaid only when the saved size is not the size
    calculated from that edge's thickness and the active deduction policy.
    """

    if not _edge_selected(row):
        return data
    expected = _expected_policy_cut(order, row, deduct=deduct)
    if expected is None:
        return data
    width_cm, length_cm = expected
    if persisted_cut_matches_policy(
        persisted_width_cm=data["width_cm"],
        persisted_length_cm=data["length_cm"],
        expected_width_cm=width_cm,
        expected_length_cm=length_cm,
    ):
        return data
    data["width_cm"] = width_cm
    data["length_cm"] = length_cm
    return data


def _expected_policy_cut(
    order: Any, row: Any, *, deduct: bool,
) -> tuple[float, float] | None:
    """Return the cut size for this policy, or None when no thickness is provable.

    A real order resolves the selected edge profiles. A historical row that only
    carries saved axis thicknesses is calculated from those thicknesses. A row
    with a selected edge and no recorded thickness keeps its saved cut.
    """

    if hasattr(order, "default_edge_type"):
        from almdina_erp.almdina_erp.infrastructure.frappe.orders.cut_dimension_adapter import (
            expected_policy_cut_cm,
        )

        return expected_policy_cut_cm(
            order,
            row,
            deduct_edge_thickness=deduct,
        )
    if not deduct:
        return _cut_from_recorded_thickness(row, deduct=False)
    long_selected = cint(getattr(row, "edge_long_right", 0)) or cint(
        getattr(row, "edge_long_left", 0)
    )
    width_selected = cint(getattr(row, "edge_width_top", 0)) or cint(
        getattr(row, "edge_width_bottom", 0)
    )
    if long_selected and flt(getattr(row, "edge_long_thickness_mm", 0)) <= 0:
        return None
    if width_selected and flt(getattr(row, "edge_width_thickness_mm", 0)) <= 0:
        return None
    return _cut_from_recorded_thickness(row, deduct=True)


def _cut_from_recorded_thickness(row: Any, *, deduct: bool) -> tuple[float, float]:
    result = calculate_cut_dimensions(
        CutDimensionInput(
            final_width_cm=flt(getattr(row, "width_cm", 0)),
            final_length_cm=flt(getattr(row, "length_cm", 0)),
            edge_long_right=cint(getattr(row, "edge_long_right", 0)),
            edge_long_left=cint(getattr(row, "edge_long_left", 0)),
            edge_width_top=cint(getattr(row, "edge_width_top", 0)),
            edge_width_bottom=cint(getattr(row, "edge_width_bottom", 0)),
            long_edge_thickness_mm=flt(getattr(row, "edge_long_thickness_mm", 0)),
            width_edge_thickness_mm=flt(getattr(row, "edge_width_thickness_mm", 0)),
            deduct_edge_thickness=deduct,
        )
    )
    return (
        require_cut_dimension_cm(result.cut_width_cm, fieldname="cut_width_cm"),
        require_cut_dimension_cm(result.cut_length_cm, fieldname="cut_length_cm"),
    )


def _piece_rows(order: Any, plan: Any | None = None) -> tuple[dict[str, Any], ...]:
    deduct = True if plan is None else coerce_deduct_edge_thickness(
        _plan_attr(plan, "deduct_edge_thickness", None)
    )
    rows = []
    for row in (order.pieces or []):
        data = FrappeCutDimensionPlanAdapter.piece_row_as_dict(row)
        if plan is not None:
            data = _policy_cut_row(order, row, data, deduct=deduct)
        rows.append(data)
    return tuple(rows)


def _system_piece_rows(order: Any, plan: Any) -> tuple[dict[str, Any], ...]:
    """Project finished L distances into the same cut frame as the outer sizes."""
    rows = _piece_rows(order, plan)
    if not coerce_deduct_edge_thickness(_plan_attr(plan, "deduct_edge_thickness", None)):
        return rows
    from almdina_erp.almdina_erp.infrastructure.frappe.orders.edge_profile_repository import (
        FrappeEdgeProfileRepository,
    )

    profiles = FrappeEdgeProfileRepository(order)
    for index, (source, row) in enumerate(zip(order.pieces or [], rows, strict=True), 1):
        if row["piece_type"] != "L-Shaped Corner" or not (row["edge_break"] or _edge_selected(source)):
            continue
        sides = profiles.effective_profiles(source, index)
        inner = None
        if row["edge_break"]:
            name = str(row["edge_type"] or order.default_edge_type or "").strip()
            inner = profiles.profiles().get(name)
        raw = l_shaped_raw_cut(
            finished_width_cm=row["final_width_cm"], finished_length_cm=row["final_length_cm"],
            notch_width_cm=row["clipped_corner_width_cm"], notch_length_cm=row["clipped_corner_length_cm"],
            position=row["clipped_corner_position"],
            side_thickness_mm={side: profile.thickness_mm for side, profile in sides.items() if profile},
            edge_break=bool(row["edge_break"]), edge_break_thickness_mm=inner.thickness_mm if inner else None,
        )
        if not raw.proven:
            frappe.throw(
                _("Row {0}: The L corner cut requires a verified edge thickness.").format(index),
                frappe.ValidationError,
            )
        row["clipped_corner_width_cm"] = float(raw.raw_notch_width_cm)
        row["clipped_corner_length_cm"] = float(raw.raw_notch_length_cm)
    return rows


def _manufacturing_requirements(order: Any, plan: Any | None = None) -> dict[str, Any]:
    """Capture the cut requirements of one plan revision.

    A plan uses the same policy cut rows as its optimizer. A read without a
    plan keeps the persisted order sizes used by historical checks, and does
    not rewrite those rows.
    """

    policy_rows = _piece_rows(order, plan) if plan is not None else None
    requirements: list[dict[str, Any]] = []
    for source_piece_no, row in enumerate(order.pieces or [], start=1):
        piece = (
            policy_rows[source_piece_no - 1]
            if policy_rows is not None
            else FrappeCutDimensionPlanAdapter.piece_row_as_dict(row)
        )
        base_identity = str(getattr(row, "piece_instance_id", "") or "").strip()
        if not base_identity:
            frappe.throw(
                _(
                    "لا يمكن إنشاء خطة القص لأن إحدى القطع الفيزيائية بلا هوية ثابتة. "
                    "احفظ الطلب أولاً ثم أعد المحاولة."
                ),
                frappe.ValidationError,
            )
        for copy_no in range(1, cint(piece["qty"]) + 1):
            requirements.append(
                {
                    "label": f"{source_piece_no}.{copy_no}",
                    "piece_instance_id": f"{base_identity}:{copy_no}",
                    "source_piece_no": source_piece_no,
                    "copy_no": copy_no,
                    "cut_width_cm": piece["width_cm"],
                    "cut_length_cm": piece["length_cm"],
                    "allow_rotation": bool(cint(row.allow_rotation)),
                    "piece_type": str(row.piece_type or "Regular"),
                }
            )
    return build_manufacturing_requirements(requirements)


def backfill_piece_instance_ids(order: Any) -> bool:
    """Lazily persist missing stable row identities before a modern plan is made.

    This function locks the persisted order before its first write. Existing
    identifiers are intentionally untouched, and this never reads or rewrites
    any historical plan snapshot.
    """

    from uuid import uuid4

    order_name = str(getattr(order, "name", "") or "").strip()
    missing = [
        row
        for row in (getattr(order, "pieces", None) or [])
        if not str(getattr(row, "piece_instance_id", "") or "").strip()
    ]
    if order_name and missing:
        frappe.db.sql(
            "SELECT name FROM `tabDoor Cutting Order` WHERE name = %s FOR UPDATE",
            (order_name,),
        )

    changed = False
    for row in missing:
        identity = f"piece:{uuid4().hex}"
        row.piece_instance_id = identity
        frappe.db.set_value(
            "Door Cutting Order Detail", row.name, "piece_instance_id", identity,
            update_modified=False,
        )
        changed = True
    if changed and order_name:
        bump_order_cache_revision(order_name)
    return changed


def _numeric_or_default(value: Any, default: float) -> Any:
    return default if value is None else value


def _plan_attr(plan: Any, fieldname: str, default: Any = None) -> Any:
    if isinstance(plan, dict):
        return plan.get(fieldname, default)
    return getattr(plan, fieldname, default)


_COMMERCIAL_PIECE_KEYS = (
    "edge_type",
    "edge_rate_usd",
    "edge_cost_usd",
    "edge_long_right_type_override",
    "edge_long_left_type_override",
    "edge_width_top_type_override",
    "edge_width_bottom_type_override",
    "edge_long_type",
    "edge_width_type",
    "edge_long_rate_usd",
    "edge_width_rate_usd",
    "edge_long_cost_usd",
    "edge_width_cost_usd",
    "notes",
    "cut_size_label",
)


def _validated_plan_settings(plan: Any) -> PlanSettings:
    """Translate Frappe storage fields into the canonical PlanSettings contract."""

    try:
        return normalize_plan_settings(
            optimization_mode=(
                str(_plan_attr(plan, "optimization_mode") or "").strip()
                or DEFAULT_OPTIMIZATION_MODE_ID
            ),
            machine_type=(
                str(_plan_attr(plan, "machine_type") or "").strip()
                or DEFAULT_MACHINE_TYPE
            ),
            optimization_time_limit_sec=_numeric_or_default(
                _plan_attr(plan, "optimization_time_limit_sec"),
                DEFAULT_OPTIMIZATION_TIME_LIMIT_SEC,
            ),
            kerf_mm=_numeric_or_default(
                _plan_attr(plan, "kerf_mm"),
                DEFAULT_KERF_MM,
            ),
            preferred_trim_mm=_numeric_or_default(
                _plan_attr(plan, "trim_margin_mm"),
                DEFAULT_PREFERRED_TRIM_MM,
            ),
            deduct_edge_thickness=coerce_deduct_edge_thickness(
                _plan_attr(plan, "deduct_edge_thickness", None)
            ),
        )
    except PlanSettingsValidationError:
        frappe.throw(_("إعدادات خطة القص الحالية غير صالحة."), frappe.ValidationError)
        raise AssertionError("unreachable")


def _plan_settings_payload(plan: Any) -> dict[str, Any]:
    settings = _validated_plan_settings(plan)
    return {
        "optimization_mode": settings.optimization_mode,
        "machine_type": settings.machine_type,
        "time_limit_sec": settings.optimization_time_limit_sec,
        "kerf_mm": settings.kerf_mm,
        "trim_margin_mm": settings.preferred_trim_mm,
    }


def _geometry_piece_rows(
    order: Any,
    *,
    historical: bool = False,
    plan: Any | None = None,
    version: int = FINGERPRINT_CONTRACT_VERSION,
) -> list[dict[str, Any]]:
    rows = []
    if historical:
        return [
            historical_geometry_piece(row, version=version)
            for row in (order.pieces or [])
        ]
    for row in _piece_rows(order, plan):
        piece = dict(row)
        for key in _COMMERCIAL_PIECE_KEYS:
            piece.pop(key, None)
        rows.append(freeze_geometry_piece(piece, version=version))
    return rows


class _BoardLabelOverlay:
    """Keep live geometry while restoring the plan's stored board label."""

    def __init__(self, order: Any, board_description: str) -> None:
        object.__setattr__(self, "_order", order)
        object.__setattr__(self, "board_description", board_description)

    def __getattr__(self, name: str) -> Any:
        return getattr(object.__getattribute__(self, "_order"), name)


def _legacy_plan_input_fingerprint(order: Any, plan: Any) -> str:
    """v1 hash kept only so historical stored fingerprints can still match."""

    width_mm, length_mm = _board_dimensions_mm(order)
    return fingerprint_payload(
        {
            "version": 1,
            "order": order.name,
            "order_revision": cint(getattr(order, "revision", 1)) or 1,
            "board": {
                "description": str(getattr(order, "board_description", "") or "").strip(),
                "width_mm": width_mm,
                "length_mm": length_mm,
            },
            "settings": historical_plan_settings(plan),
            "pieces": [historical_v1_piece(row) for row in (order.pieces or [])],
        }
    )


def _uses_individual_glass_margins(order: Any) -> bool:
    return any(
        str(getattr(row, "piece_type", "") or "") == "Glass"
        and str(getattr(row, "glass_margin_mode", "") or "") == "Individual Sides"
        for row in (order.pieces or [])
    )


def plan_input_fingerprint(
    order: Any, plan: Any, *, version: int | None = None,
    omitted: tuple[str, ...] = (), historical: bool = False,
) -> str:
    """Fingerprint cutting geometry and optimizer settings, not commercial labels.

    Customer name, board description, edge color, and edge-profile names/rates
    stay out of this hash so they do not stale or cancel a production plan.
    """
    if version is None:
        version = (
            MANUFACTURING_BASELINE_VERSION
            if _uses_individual_glass_margins(order)
            else FINGERPRINT_CONTRACT_VERSION
        )
    if version == MANUFACTURING_BASELINE_VERSION and not omitted:
        return fingerprint_payload(manufacturing_baseline_v4(order, plan, historical=historical))
    if (version, omitted) not in ((3, ()), *((2, fields) for _, fields in LEGACY_V2_SCHEMAS)):
        raise PlanFingerprintContractError("unsupported_fingerprint_schema")
    width_mm, length_mm = _board_dimensions_mm(order)
    pieces = _geometry_piece_rows(order, historical=historical, plan=plan, version=version)
    pieces = [{key: value for key, value in row.items() if key not in omitted} for row in pieces]
    return fingerprint_payload(
        {
            "version": version,
            "order": order.name,
            "order_revision": cint(getattr(order, "revision", 1)) or 1,
            "board": {
                "width_mm": width_mm,
                "length_mm": length_mm,
            },
            "settings": historical_plan_settings(plan) if historical else _plan_settings_payload(plan),
            "pieces": pieces,
        }
    )


def manufacturing_baseline_v4(order: Any, plan: Any, *, historical: bool = False) -> dict[str, Any]:
    """Frozen execution inputs; optimizer provenance and order revision stay out.

    V3 remains immutable. A later change to this representation must introduce
    another contract and retain this reader for already persisted V4 plans.
    """

    width_mm, length_mm = _board_dimensions_mm(order)
    return {
        "version": MANUFACTURING_BASELINE_VERSION,
        "order": str(order.name),
        "board": freeze_v4_board(
            width_mm=width_mm,
            length_mm=length_mm,
            material_description=str(getattr(order, "board_description", "") or "").strip(),
            allow_piece_mirroring=piece_mirroring_allowed(
                getattr(order, "allow_piece_mirroring", None)
            ),
        ),
        "execution_settings": freeze_v4_execution_settings(
            machine_type=_plan_attr(plan, "machine_type"),
            kerf_mm=_plan_attr(plan, "kerf_mm"),
            trim_margin_mm=_plan_attr(plan, "trim_margin_mm"),
        ),
        "pieces": _geometry_piece_rows(
            order, historical=historical, plan=plan,
            version=MANUFACTURING_BASELINE_VERSION,
        ),
    }


def plan_fingerprint_compatibility(
    order: Any, plan: Any, stored: str = "", *, snapshot_json: str | None = None,
    previous_order: Any | None = None,
) -> FingerprintCompatibility:
    """One read-only decision shared by display, save, approval and runtime gates."""

    raw = snapshot_json if snapshot_json is not None else _plan_attr(plan, "snapshot_json", "")
    try:
        snapshot = frappe.parse_json(raw or "{}")
    except (TypeError, ValueError):
        return FingerprintCompatibility("REVIEW_REQUIRED", "", reason="invalid_snapshot")
    if not isinstance(snapshot, dict):
        return FingerprintCompatibility("REVIEW_REQUIRED", "", reason="invalid_snapshot")
    declared = snapshot.get(FINGERPRINT_CONTRACT_KEY)
    if declared == MANUFACTURING_BASELINE_VERSION and type(declared) is int:
        baseline = snapshot.get(MANUFACTURING_BASELINE_KEY)
        # The stored digest must bind the exact captured payload. Missing or
        # damaged evidence never becomes an inferred manufacturing change.
        if not isinstance(baseline, dict) or not stored or fingerprint_payload(baseline) != stored:
            return FingerprintCompatibility("REVIEW_REQUIRED", "", "v4", "invalid_manufacturing_baseline")
        try:
            validate_v4_baseline(baseline)
        except PlanFingerprintContractError:
            return FingerprintCompatibility("REVIEW_REQUIRED", "", "v4", "unsupported_manufacturing_baseline")
        validation = snapshot.get("validation")
        if (not isinstance(snapshot.get("sheets"), list) or not snapshot["sheets"]
                or not isinstance(validation, dict) or validation.get("is_valid") is not True
                or snapshot.get("saved_layout_sha256") != fingerprint_payload({"sheets": snapshot["sheets"]})):
            return FingerprintCompatibility("REVIEW_REQUIRED", "", "v4", "invalid_saved_layout")
        try:
            historical = plan_input_fingerprint(
                order, plan, version=MANUFACTURING_BASELINE_VERSION, historical=True,
            )
        except PlanFingerprintContractError:
            return FingerprintCompatibility(
                "REVIEW_REQUIRED", "", "v4", "unsupported_manufacturing_inputs",
            )
        if stored == historical:
            return FingerprintCompatibility("MATCH", stored, "v4", "manufacturing_baseline_proven")
        # A saved plan hashes the cut sizes that plan actually executed. Optional
        # edge deduction stores that overlay, while the historical reader keeps
        # the persisted order cuts. Recomputing the same plan against an
        # unchanged order still matches. An order edit moves this digest too.
        try:
            recorded = plan_input_fingerprint(
                order, plan, version=MANUFACTURING_BASELINE_VERSION, historical=False,
            )
        except PlanFingerprintContractError:
            return FingerprintCompatibility(
                "REVIEW_REQUIRED", "", "v4", "unsupported_manufacturing_inputs",
            )
        if stored == recorded:
            return FingerprintCompatibility("MATCH", stored, "v4", "manufacturing_baseline_proven")
        return FingerprintCompatibility(
            "MISMATCH", historical, "v4", "manufacturing_requirements_changed",
        )
    if declared is not None and (type(declared) is not int or declared != FINGERPRINT_CONTRACT_VERSION):
        return FingerprintCompatibility("REVIEW_REQUIRED", "", reason="unsupported_contract")
    if not stored:
        uncomputed_draft = (
            str(_plan_attr(plan, "status") or "") == "Draft"
            and str(_plan_attr(plan, "source_type") or "") == "System"
            and not snapshot.get("sheets")
            and not _plan_attr(plan, "dxf_file")
            and not cint(_plan_attr(plan, "required_boards"))
            and not (_plan_attr(plan, "placed_pieces") or [])
        )
        return FingerprintCompatibility(
            "REVIEW_REQUIRED", "",
            reason="uncomputed_draft" if uncomputed_draft else "missing_fingerprint",
        )
    try:
        current = plan_input_fingerprint(order, plan, historical=True)
    except PlanFingerprintContractError as exc:
        return FingerprintCompatibility(
            "REVIEW_REQUIRED", "", reason=str(exc) or "unsupported_fingerprint_contract",
        )
    # Never recognize a V4 digest as a V3/legacy match without the recorded V4
    # manufacturing baseline and approved layout. An old declared V3 plan changed
    # its manufacturing requirements; an unversioned hash needs manual review.
    if _uses_individual_glass_margins(order):
        if declared is not None:
            return FingerprintCompatibility("MISMATCH", current, "v3", "order_requirements_changed")
        return FingerprintCompatibility(
            "REVIEW_REQUIRED", "", reason="legacy_individual_glass_unverifiable",
        )
    if stored and stored == current:
        return FingerprintCompatibility("MATCH", stored, "v3", "current_contract")
    if declared is not None:
        return FingerprintCompatibility("MISMATCH", current, "v3", "order_requirements_changed")
    pieces = _geometry_piece_rows(order, historical=True)
    for contract, omitted in LEGACY_V2_SCHEMAS:
        candidate = plan_input_fingerprint(order, plan, version=2, omitted=omitted, historical=True)
        if stored != candidate:
            continue
        try:
            safe = legacy_omission_is_safe(pieces, omitted)
        except DoorLinerError:
            return FingerprintCompatibility("REVIEW_REQUIRED", "", contract, "invalid_liner_data")
        if safe:
            return FingerprintCompatibility("COMPATIBLE", stored, contract, "historical_contract_proven")
        if "extra_double" in omitted and any(
            row.get("extra_double") or str(row.get("extra_double_reference_sides") or "").strip()
            for row in pieces
        ):
            if previous_order is not None and plan_fingerprint_compatibility(
                previous_order, plan, stored, snapshot_json=raw,
            ).compatible:
                return FingerprintCompatibility("MISMATCH", current, contract, "verified_order_inputs_changed")
            return FingerprintCompatibility("REVIEW_REQUIRED", "", contract, "uncaptured_double_requirements")
        return FingerprintCompatibility("MISMATCH", current, contract, "new_machining_requirements")

    # Preserve the existing v1 label-overlay compatibility, without broadening it.
    legacy = _legacy_plan_input_fingerprint(order, plan)
    overlaid = _legacy_plan_input_fingerprint(
        _BoardLabelOverlay(
            order,
            str(_plan_attr(plan, "board_description") or getattr(order, "board_description", "") or "").strip(),
        ), plan,
    )
    if matching_freshness_fingerprint(stored, current, legacy, overlaid) == stored:
        return FingerprintCompatibility("COMPATIBLE", stored, "v1", "historical_contract_proven")

    # Existing captured requirements can prove dimension/quantity/type changes.
    # Absence of that evidence is uncertainty, never a claim that the user edited.
    captured = snapshot.get("manufacturing_requirements")
    if captured is not None:
        from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
            canonicalize_manufacturing_requirements,
        )
        if canonicalize_manufacturing_requirements(captured) != _manufacturing_requirements(order):
            return FingerprintCompatibility("MISMATCH", current, reason="manufacturing_requirements_changed")
    if previous_order is not None:
        before = plan_fingerprint_compatibility(previous_order, plan, stored, snapshot_json=raw)
        if before.compatible:
            return FingerprintCompatibility("MISMATCH", current, before.contract, "verified_order_inputs_changed")
    return FingerprintCompatibility("REVIEW_REQUIRED", "", reason="unverifiable_legacy_contract")


def freshness_expected_fingerprint(order: Any, plan: Any, stored: str = "") -> str:
    """Return a verified expected hash; empty means review and blocks runtime gates."""

    return plan_fingerprint_compatibility(order, plan, stored).expected_fingerprint


def _format_cm(value: float) -> str:
    return f"{float(value):.3f}".rstrip("0").rstrip(".") or "0"


def _addon_span_message(issue: dict[str, Any], *, deduct: bool) -> str:
    door = issue.get("source_piece_no") or ""
    title = _(str(issue.get("title") or issue.get("kind") or ""))
    entered = _format_cm(float(issue.get("entered_cm") or 0))
    available = _format_cm(float(issue.get("available_cm") or 0))
    if issue.get("code") == "liner_span_exceeds_edge" and deduct:
        return _(
            "Door {0} — {1}: the entered length {2} cm exceeds the available length {3} cm after deducting edge thickness. Shorten this add-on or turn deduction off."
        ).format(door, title, entered, available)
    if issue.get("code") == "liner_span_exceeds_edge":
        return _(
            "Door {0} — {1}: the entered length {2} cm exceeds the available length {3} cm for the current cutting size. Shorten this add-on so it fits."
        ).format(door, title, entered, available)
    return _(
        "Door {0} — {1}: this add-on does not fit the cutting size ({2}). Correct its position or size."
    ).format(door, title, issue.get("code") or "")


def _reject_addon_spans(order: Any, plan: Any) -> None:
    """Stop a new system calculation when a manual add-on no longer fits.

    Automatic lengths stay stored as zero and are measured from the policy
    cut, so they are not rewritten here. Uploaded and approved snapshots are
    left untouched because this runs only while calculating a system plan.
    """

    from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
        manufacturing_span_issues,
    )

    deduct = coerce_deduct_edge_thickness(_plan_attr(plan, "deduct_edge_thickness", None))
    messages: list[str] = []
    for index, (source, row) in enumerate(
        zip(getattr(order, "pieces", None) or [], _piece_rows(order, plan), strict=True),
        start=1,
    ):
        piece = dict(row)
        piece["source_piece_no"] = cint(getattr(source, "piece_no", 0)) or index
        for issue in manufacturing_span_issues(piece, deduct_edge_thickness=deduct):
            messages.append(_addon_span_message(issue, deduct=deduct))
    if messages:
        frappe.throw("\n".join(messages), frappe.ValidationError)


def calculate_system_plan(
    order: Any,
    plan: Any,
    *,
    seed_plans=(),
    search_round=0,
    apply_outcome: bool = True,
) -> OptimizationOutcome:
    """Calculate one Draft System plan without mutating Door Cutting Order.

    Door Cutting Order is only the source of customer requirements. Optimizer
    settings and every calculated plan artifact are owned by Cutting Plan.
    When ``apply_outcome`` is false, the geometric result stays in memory so a
    later persist step can accept or reject it after reloading live inputs.
    """

    width_mm, length_mm = _board_dimensions_mm(order)
    factory_settings = frappe.get_cached_doc("Almdina ERP Settings")
    edge_protection = EdgeProtectionPolicy.from_settings(factory_settings)
    plan_settings = settings_for_system_search(_validated_plan_settings(plan))
    plan.optimization_mode = plan_settings.optimization_mode
    fingerprint = plan_input_fingerprint(order, plan)
    from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import (
        AddonCutterRejected,
        assess_piece_addons,
    )
    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record

    diameters = diameters_for_record(plan)
    _reject_addon_spans(order, plan)
    system_rows = _system_piece_rows(order, plan)
    early_findings = []
    for index, row in enumerate(system_rows, start=1):
        piece = dict(row)
        piece.setdefault("source_piece_no", piece.get("source_piece_no") or index)
        early_findings.extend(assess_piece_addons(piece, diameters))
    if early_findings:
        raise AddonCutterRejected(early_findings)
    outcome = optimize_order_plan(
        OptimizeOrderPlanCommand(
            engine_version=ENGINE_VERSION,
            input_fingerprint=fingerprint,
            plan_settings=plan_settings,
            seed_plans=tuple(seed_plans), search_round=int(search_round),
            board=BoardGeometry(
                full_width_cm=width_mm / 10,
                full_length_cm=length_mm / 10,
                trim_cm=plan_settings.preferred_trim_mm / 10,
                kerf_cm=plan_settings.kerf_mm / 10,
            ),
            optimizer=OptimizerOptions(
                edge_protection=edge_protection,
                selected_mode=plan_settings.optimization_mode,
                machine_type=plan_settings.machine_type,
                time_limit_sec=plan_settings.optimization_time_limit_sec,
                exact_piece_limit=cint(factory_settings.optimal_search_piece_limit) or 40,
                min_remnant_width_cm=flt(factory_settings.min_remnant_width_mm) / 10,
                min_remnant_length_cm=flt(factory_settings.min_remnant_length_mm) / 10,
                min_remnant_area_m2=flt(factory_settings.min_remnant_area_m2),
                max_centerable_edge_gap_cm=flt(
                    getattr(factory_settings, "max_centerable_edge_gap_cm", 5.0)
                ),
                alignment_search_budget_sec=flt(
                    getattr(factory_settings, "alignment_search_budget_sec", 1.0)
                ),
                # New System calculations from Recalculate/Preview/Continue use
                # the same bounded ALNS stage. Application caps this allowance
                # to native search time and ten additional seconds. The native
                # search and its completed gallery keep their full allowance.
                alns_search_budget_sec=10.0,
                pattern_search_budget_sec=10.0,
                corner_search_budget_sec=10.0,
            ),
            piece_rows=tuple(
                {**row, "deduct_edge_thickness": plan_settings.deduct_edge_thickness}
                for row in system_rows
            ),
            allow_piece_mirroring=piece_mirroring_allowed(
                getattr(order, "allow_piece_mirroring", None)
            ),
        ),
        engine=engine_for_current_site(domain_cutting_engine),
    )
    outcome = _reject_or_repair_addon_cutters(plan, outcome)
    if apply_outcome:
        apply_calculation_outcome(order, plan, outcome, fingerprint=fingerprint)
    return outcome


def _reject_or_repair_addon_cutters(plan: Any, outcome: OptimizationOutcome) -> OptimizationOutcome:
    """Refuse a cutter that is wider than its add-on, and keep searching for a safe edge groove."""

    from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import (
        AddonCutterRejected,
        assess_piece_addons,
        resolve_exceptional_groove_layout,
    )
    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record

    diameters = diameters_for_record(plan)
    hard = []
    for piece in outcome.expanded_pieces:
        hard.extend(assess_piece_addons(piece, diameters))
    if hard:
        raise AddonCutterRejected(hard)
    kerf_cm = float(diameters.get("kerf_mm") or 0) / 10.0
    sources = (outcome.snapshot, *outcome.candidate_snapshots)
    safe_primary = None
    safe_candidates = []
    blocking = []
    for source in sources:
        repaired, issues = resolve_exceptional_groove_layout(
            source, diameters, kerf_cm=kerf_cm
        )
        if issues:
            blocking = issues
            continue
        if safe_primary is None:
            safe_primary = repaired
        else:
            safe_candidates.append(repaired)
    if safe_primary is None:
        raise AddonCutterRejected(blocking)
    return replace(
        outcome,
        snapshot=safe_primary,
        candidate_snapshots=tuple(safe_candidates),
    )


def _apply_snapshot(
    order: Any,
    plan: Any,
    snapshot: dict[str, Any],
    *,
    fingerprint: str,
    method_label_fallback: str = "",
    engine_version_fallback: str = "",
) -> None:
    snapshot = with_physical_execution_contract(snapshot)
    snapshot["manufacturing_requirements"] = _manufacturing_requirements(order, plan)
    baseline = manufacturing_baseline_v4(order, plan)
    generation_fingerprint = fingerprint
    fingerprint = fingerprint_payload(baseline)
    snapshot[FINGERPRINT_CONTRACT_KEY] = MANUFACTURING_BASELINE_VERSION
    snapshot[MANUFACTURING_BASELINE_KEY] = baseline
    snapshot["generation_input_fingerprint"] = generation_fingerprint
    snapshot["input_fingerprint"] = fingerprint
    snapshot["saved_layout_sha256"] = fingerprint_payload({"sheets": snapshot.get("sheets") or []})
    validation = snapshot.get("validation") or {}
    metrics = snapshot.get("industrial_metrics") or {}
    width_mm, length_mm = _board_dimensions_mm(order)

    plan.board_description = str(order.board_description or "").strip()
    plan.full_board_width_mm = width_mm
    plan.full_board_length_mm = length_mm
    plan.usable_board_width_mm = flt(snapshot.get("usable_board_width_cm")) * 10
    plan.usable_board_length_mm = flt(snapshot.get("usable_board_length_cm")) * 10
    plan.method_key = snapshot.get("method_key") or ""
    plan.method_label = snapshot.get("method_label") or method_label_fallback
    plan.ordering_strategy = snapshot.get("ordering_strategy") or ""
    plan.score = flt(snapshot.get("score"))
    plan.engine_version = snapshot.get("engine_version") or engine_version_fallback
    plan.attempts = cint(snapshot.get("attempts"))
    plan.solver_status = snapshot.get("solver_status") or ""
    plan.search_elapsed_sec = flt(snapshot.get("search_elapsed_sec"))
    plan.estimated_cut_count = cint(metrics.get("estimated_cut_count"))
    plan.estimated_cut_length_m = flt(metrics.get("estimated_cut_length_cm")) / 100
    plan.largest_reusable_free_area_m2 = flt(
        metrics.get("largest_reusable_free_area_m2")
    )
    plan.rotation_count = cint(metrics.get("rotation_count"))
    plan.validation_status = "Valid" if validation.get("is_valid") else "Invalid"
    plan.validation_errors = "\n".join(validation.get("errors") or [])
    plan.required_boards = sum(
        1
        for sheet in (snapshot.get("sheets") or [])
        if decision_from_values(
            sheet.get("resource_kind"),
            sheet.get("offcut_source_party"),
            sheet.get("offcut_execution_party"),
        ).consumes_full_board
    )
    plan.used_area_m2 = flt(snapshot.get("used_area_m2"))
    plan.total_source_area_m2 = flt(snapshot.get("total_board_area_m2"))
    plan.waste_area_m2 = flt(snapshot.get("waste_area_m2"))
    plan.waste_percent = (
        (plan.waste_area_m2 / plan.total_source_area_m2 * 100)
        if plan.total_source_area_m2
        else 0
    )
    plan.input_fingerprint = fingerprint
    plan.plan_needs_recalculation = 0
    saw_center_status = str(snapshot.get("saw_center_status") or "").strip()
    if str(plan.source_type or "") == "System":
        # System design exports omit saw centers until Production approval.
        saw_center_status = "Absent"
        snapshot["saw_center_status"] = "Absent"
    elif saw_center_status not in {"Absent", "Present", "Legacy"}:
        saw_center_status = "Unknown"
        snapshot["saw_center_status"] = saw_center_status
    if hasattr(plan, "saw_center_status"):
        plan.saw_center_status = saw_center_status
    plan.snapshot_json = frappe.as_json(snapshot)

    plan.set("sources", [])
    plan.set("placed_pieces", [])
    for sheet in snapshot.get("sheets") or []:
        sheet_no = cint(sheet.get("sheet_no"))
        source_width_mm = flt(
            sheet.get("full_width_cm") or snapshot.get("full_board_width_cm")
        ) * 10
        source_length_mm = flt(
            sheet.get("full_length_cm") or snapshot.get("full_board_length_cm")
        ) * 10
        usable_width_mm = flt(
            sheet.get("usable_width_cm")
            or sheet.get("w")
            or snapshot.get("usable_board_width_cm")
        ) * 10
        usable_length_mm = flt(
            sheet.get("usable_length_cm")
            or sheet.get("h")
            or snapshot.get("usable_board_length_cm")
        ) * 10
        source_area = flt(sheet.get("source_area_m2")) or (
            usable_width_mm * usable_length_mm / 1_000_000
        )
        used_area = sum(
            flt(piece.get("area_m2")) for piece in (sheet.get("pieces") or [])
        )
        sheet_decision = decision_from_values(
            sheet.get("resource_kind"),
            sheet.get("offcut_source_party"),
            sheet.get("offcut_execution_party"),
        )
        plan.append(
            "sources",
            {
                "sheet_no": sheet_no,
                "resource_kind": sheet_decision.resource_kind.value,
                "source_type": "Full Board",
                "offcut_source_party": sheet_decision.source_party.value,
                "offcut_execution_party": sheet_decision.execution_party.value,
                "board_description": str(order.board_description or "").strip(),
                "full_width_mm": source_width_mm,
                "full_length_mm": source_length_mm,
                "usable_width_mm": usable_width_mm,
                "usable_length_mm": usable_length_mm,
                "source_area_m2": source_area,
                "used_area_m2": used_area,
                "waste_area_m2": max(0, source_area - used_area),
            },
        )
        for piece in sheet.get("pieces") or []:
            plan.append(
                "placed_pieces",
                {
                    "sheet_no": sheet_no,
                    "piece_instance_id": piece.get("piece_instance_id") or "",
                    "resource_kind": piece.get("resource_kind") or sheet_decision.resource_kind.value,
                    "offcut_source_party": piece.get("offcut_source_party") or sheet_decision.source_party.value,
                    "offcut_execution_party": piece.get("offcut_execution_party") or sheet_decision.execution_party.value,
                    "piece_id": piece.get("id"),
                    "piece_label": piece.get("label"),
                    "source_piece_no": cint(piece.get("source_piece_no")),
                    "copy_no": cint(piece.get("copy_no")),
                    "x_mm": flt(piece.get("x")) * 10,
                    "y_mm": flt(piece.get("y")) * 10,
                    "width_mm": flt(piece.get("w")) * 10,
                    "height_mm": flt(piece.get("h")) * 10,
                    "original_width_cm": flt(piece.get("original_w")),
                    "original_length_cm": flt(piece.get("original_h")),
                    "piece_type": piece.get("piece_type") or "Regular",
                    "extra_double": 1 if piece.get("extra_double") else 0,
                    "extra_double_reference_sides": piece.get(
                        "extra_double_reference_sides"
                    ) or "",
                    "clipped_corner_position": piece.get("clipped_corner_position") or "",
                    "clipped_corner_width_cm": flt(piece.get("clipped_corner_width_cm")),
                    "clipped_corner_length_cm": flt(piece.get("clipped_corner_length_cm")),
                    "extra_liner": 1 if piece.get("extra_liner") else 0,
                    "liner_reference_side": piece.get("liner_reference_side") or "",
                    "liner_offset_cm": flt(piece.get("liner_offset_cm")),
                    "liner_width_cm": flt(piece.get("liner_width_cm")),
                    "liner_start_cm": flt(piece.get("liner_start_cm")),
                    "liner_length_cm": flt(piece.get("liner_length_cm")),
                    "liner_specs_json": piece.get("liner_specs_json") or "",
                    "extra_back_groove": 1 if piece.get("extra_back_groove") else 0,
                    "back_groove_reference_side": piece.get("back_groove_reference_side") or "",
                    "back_groove_offset_cm": flt(piece.get("back_groove_offset_cm")),
                    "back_groove_width_cm": flt(piece.get("back_groove_width_cm")),
                    "back_groove_start_cm": flt(piece.get("back_groove_start_cm")),
                    "back_groove_length_cm": flt(piece.get("back_groove_length_cm")),
                    "extra_recessed_handle_cutout": 1 if piece.get("extra_recessed_handle_cutout") else 0,
                    "recessed_handle_reference_side": piece.get("recessed_handle_reference_side") or "",
                    "recessed_handle_offset_cm": flt(piece.get("recessed_handle_offset_cm")),
                    "recessed_handle_width_cm": flt(piece.get("recessed_handle_width_cm")),
                    "recessed_handle_start_cm": flt(piece.get("recessed_handle_start_cm")),
                    "recessed_handle_length_cm": flt(piece.get("recessed_handle_length_cm")),
                    "special_shape_geometry_json": piece.get("special_shape_geometry_json") or "",
                    "rotated": 1 if piece.get("rotated") else 0,
                    "edge_long_right": 1 if piece.get("edge_long_right") else 0,
                    "edge_long_left": 1 if piece.get("edge_long_left") else 0,
                    "edge_width_top": 1 if piece.get("edge_width_top") else 0,
                    "edge_width_bottom": 1 if piece.get("edge_width_bottom") else 0,
                    "edge_break": 1 if piece.get("edge_break") else 0,
                    "edge_break_only": 1 if piece.get("edge_break_only") else 0,
                    "edge_type": piece.get("edge_type") or "",
                    "notes": piece.get("notes") or "",
                },
            )


def _trusted_overlay_radii_mm(plan: Any) -> dict[str, float]:
    """Radii from the plan document. Snapshot JSON is not a diameter source."""

    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import overlay_radii_mm

    return overlay_radii_mm(plan, kerf_mm=flt(getattr(plan, "kerf_mm", 0)))


def apply_calculation_outcome(
    order: Any,
    plan: Any,
    outcome: OptimizationOutcome,
    *,
    fingerprint: str,
) -> None:
    snapshot = sanitize_plan_snapshot(
        outcome.snapshot,
        tool_radii_mm=_trusted_overlay_radii_mm(plan),
    )
    _apply_snapshot(
        order,
        plan,
        snapshot,
        fingerprint=fingerprint,
        method_label_fallback=outcome.method_label or "",
        engine_version_fallback=ENGINE_VERSION,
    )


def apply_validated_dxf_snapshot(
    order: Any,
    plan: Any,
    raw_snapshot: dict[str, Any],
) -> None:
    """Map one already-validated DXF snapshot into the Draft Cutting Plan."""

    snapshot = sanitize_plan_snapshot(
        raw_snapshot,
        tool_radii_mm=_trusted_overlay_radii_mm(plan),
    )
    validation = snapshot.get("validation") or {}
    if not snapshot.get("sheets") or not validation.get("is_valid"):
        frappe.throw(
            _("لا يمكن حفظ ملف DXF كخطة قص قبل نجاح التحقق الهندسي."),
            frappe.ValidationError,
        )

    fingerprint = plan_input_fingerprint(order, plan)
    _apply_snapshot(
        order,
        plan,
        snapshot,
        fingerprint=fingerprint,
        method_label_fallback="DXF",
        engine_version_fallback="DXF Import",
    )


def apply_board_editor_snapshot(
    order: Any,
    plan: Any,
    raw_snapshot: dict[str, Any],
    *,
    method_label: str = "Board Editor",
    engine_version: str = "board-editor-1",
) -> None:
    """Persist one board-editor materialization into a new Draft Cutting Plan.

    Does not mutate the source plan, order approval, or generate CUT_PATH.
    """

    snapshot = sanitize_plan_snapshot(
        raw_snapshot,
        tool_radii_mm=_trusted_overlay_radii_mm(plan),
    )
    validation = snapshot.get("validation") or {}
    if not snapshot.get("sheets") or not validation.get("is_valid"):
        frappe.throw(
            _("Board editor layout is not ready to save as a cutting plan."),
            frappe.ValidationError,
        )
    fingerprint = plan_input_fingerprint(order, plan)
    _apply_snapshot(
        order,
        plan,
        snapshot,
        fingerprint=fingerprint,
        method_label_fallback=method_label,
        engine_version_fallback=engine_version,
    )
    # Board Editor copies are frozen layouts. Auto-recalc must not treat them as
    # optimizer work waiting to overwrite the manual placement.
    plan.plan_needs_recalculation = 0
    if hasattr(plan, "dxf_file"):
        plan.dxf_file = None
    if hasattr(plan, "dxf_status"):
        plan.dxf_status = ""
    if hasattr(plan, "saw_center_status"):
        plan.saw_center_status = "Absent"


__all__ = [
    "apply_board_editor_snapshot",
    "apply_calculation_outcome",
    "apply_validated_dxf_snapshot",
    "backfill_piece_instance_ids",
    "calculate_system_plan",
    "freshness_expected_fingerprint",
    "plan_fingerprint_compatibility",
    "plan_input_fingerprint",
]
