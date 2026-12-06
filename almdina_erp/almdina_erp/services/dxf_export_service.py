from __future__ import annotations

import base64
import os
from pathlib import Path
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, flt

from almdina_erp.almdina_erp.domain.cutting.piece_cut_dimensions import (
    coerce_deduct_edge_thickness,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
    DxfGeometrySnapshotError,
    DxfTopologyError,
    validate_snapshot_material_layout,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_issue import (
    CATEGORY_CONTOUR,
    CATEGORY_LAYOUT,
    CATEGORY_OVERLAY,
    CUT_INVALID_GEOMETRY,
    DxfIssueTarget,
    DxfValidationIssue,
    KERF_VIOLATION,
    TOOL_DIAMETER_INVALID,
    contour_pair_target,
    issue,
    piece_target,
    topology_error_to_issue,
)
from almdina_erp.almdina_erp.domain.orders.extra_addons import (
    apply_extra_double_text_flags_to_snapshot,
)
from almdina_erp.almdina_erp.domain.cutting.manufacturing_requirements import (
    ManufacturingRequirementsError,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    BOARD_EDITOR,
    DRAFT,
    SYSTEM,
    UPLOADED_DXF,
    is_current_manufacturing_candidate,
    manufacturing_actions_allowed,
)
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import layout_pair_fault
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.authorization_gateway import (
    require_doctype_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    require_cutting_plan_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_runtime_repository import (
    approved_plan_for_order,
    current_working_plan,
    latest_plan,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    freshness_expected_fingerprint,
)
from almdina_erp.almdina_erp.services import export_validation_service as legacy_export
from almdina_erp.almdina_erp.services.dxf_autocad_normalization import (
    rebuild_autocad_dxf,
)
from almdina_erp.almdina_erp.services.order_board_identity import (
    order_board_color,
    order_board_material,
    order_board_thickness_mm,
)


DXF_KERF_NUMERIC_TOLERANCE_CM = 0.01
_ORIGINAL_UPLOAD_SOURCES = frozenset(
    {"custom", "uploaded", "uploaded dxf", "uploaded_dxf", "dxf", "approved"}
)
_MISSING_UPLOADED_DXF_MESSAGE = "لا يوجد ملف DXF مرفوع لهذه الخطة."
_AUTOCAD_DXF_MAX_BYTES = 2 * 1024 * 1024
_AUTOCAD_DXF_VERSION = "AC1024"

_UNSCOPED_UPLOADED_DXF_MESSAGE = (
    "تعذر تنزيل ملف DXF المرفوع لأن الملف غير مرتبط بهذه الخطة."
)


def _require_export_access(
    *,
    order_name: str | None,
    payload: dict[str, Any] | None,
) -> Any | None:
    """Authorize before geometry or plan data is loaded."""

    if order_name:
        order = frappe.get_doc("Door Cutting Order", order_name)
        order.check_permission("read")
        require_cutting_plan_capability(
            order,
            Capability.EXPORT_DXF,
            message=_("You do not have permission to export this order as DXF."),
        )
        return order

    name = str((payload or {}).get("name") or "").strip()
    if name and frappe.db.exists("Door Cutting Order", name):
        order = frappe.get_doc("Door Cutting Order", name)
        order.check_permission("read")
        require_cutting_plan_capability(
            order,
            Capability.EXPORT_DXF,
            message=_("You do not have permission to export this order as DXF."),
        )
        return order

    require_doctype_capability(
        Capability.EXPORT_DXF,
        message=_("You do not have permission to export an unsaved order as DXF."),
    )
    return None


def _topology_pair_context(
    snapshot: dict[str, Any],
    exc: DxfTopologyError,
) -> tuple[int | None, dict[str, Any], dict[str, Any]] | None:
    candidates = []
    for index, sheet in enumerate(snapshot.get("sheets") or [], start=1):
        try:
            sheet_no = int(sheet.get("sheet_no") or index)
        except (TypeError, ValueError):
            continue
        if exc.sheet_no is not None and sheet_no != exc.sheet_no:
            continue
        by_key: dict[str, dict] = {}
        ambiguous = set()
        for piece in sheet.get("pieces") or []:
            try:
                source_piece_no = int(piece.get("source_piece_no"))
            except (TypeError, ValueError):
                continue
            if source_piece_no <= 0:
                continue
            for key in (piece.get("label"), piece.get("id")):
                if key is not None:
                    if str(key) in by_key and by_key[str(key)] is not piece:
                        ambiguous.add(str(key))
                    by_key[str(key)] = piece
        if str(exc.first_key) in ambiguous or str(exc.second_key) in ambiguous:
            continue
        first = by_key.get(str(exc.first_key)) if exc.first_key is not None else None
        second = by_key.get(str(exc.second_key)) if exc.second_key is not None else None
        if first is not None and second is not None:
            candidates.append((sheet_no, first, second))
    # Never resolve a label collision by taking a different board's last row.
    return candidates[0] if len(candidates) == 1 else None


def _topology_export_issue(
    exc: DxfTopologyError,
    snapshot: dict[str, Any],
    *,
    kerf_mm: float,
) -> DxfValidationIssue:
    context = _topology_pair_context(snapshot, exc)
    sheet_no, first, second = context if context else (exc.sheet_no, None, None)
    pair = (int(first["source_piece_no"]), int(second["source_piece_no"])) if context else None
    copies = (first.get("copy_no"), second.get("copy_no")) if context else None
    if copies == (None, None):
        copies = None
    return topology_error_to_issue(
        exc,
        kerf_mm=kerf_mm,
        pair_identity_proven=pair is not None,
        pair_source_piece_nos=pair,
        pair_copy_nos=copies,
        sheet_no=sheet_no,
        geometry_unit_mm=1.0,
    )


def _export_geometry_issue(exc: DxfGeometrySnapshotError) -> DxfValidationIssue:
    return issue(
        CUT_INVALID_GEOMETRY,
        CATEGORY_CONTOUR,
        debug={"exception": type(exc).__name__},
    )


def _kerf_errors(
    snapshot: dict[str, Any],
    *,
    fallback_kerf_mm: float = 0.0,
) -> list[DxfValidationIssue]:
    required_kerf_cm = max(
        0.0,
        flt(snapshot.get("kerf_cm")) or (max(0.0, flt(fallback_kerf_mm)) / 10.0),
    )

    try:
        if validate_snapshot_material_layout(
            snapshot,
            required_clearance_mm=required_kerf_cm * 10.0,
        ):
            return []
    except (DxfGeometrySnapshotError, DxfTopologyError) as exc:
        if isinstance(exc, DxfTopologyError):
            return [_topology_export_issue(exc, snapshot, kerf_mm=required_kerf_cm * 10.0)]
        return [_export_geometry_issue(exc)]

    if required_kerf_cm <= 0:
        return []

    errors: list[DxfValidationIssue] = []
    for sheet in snapshot.get("sheets") or []:
        pieces = sheet.get("pieces") or []
        sheet_no = int(sheet.get("sheet_no") or 0)
        for index, first in enumerate(pieces):
            first_rect = {
                "x": flt(first.get("x")),
                "y": flt(first.get("y")),
                "w": flt(first.get("w")),
                "h": flt(first.get("h")),
            }
            for second in pieces[index + 1 :]:
                second_rect = {
                    "x": flt(second.get("x")),
                    "y": flt(second.get("y")),
                    "w": flt(second.get("w")),
                    "h": flt(second.get("h")),
                }
                first_key = first.get("label") or first.get("id") or index + 1
                second_key = second.get("label") or second.get("id") or index + 2
                pair_issue = layout_pair_fault(
                    first,
                    second,
                    kerf_cm=required_kerf_cm,
                    tolerance=DXF_KERF_NUMERIC_TOLERANCE_CM,
                    sheet_pieces=pieces,
                    first_rect=first_rect,
                    second_rect=second_rect,
                )
                if pair_issue is None:
                    continue
                # Rectangle-fallback layout faults keep the historical kerf code so
                # existing export cards stay stable. Topology overlaps still arrive
                # as MATERIAL_OVERLAP from validate_snapshot_material_layout.
                params: dict[str, Any] = {
                    "kerf_mm": required_kerf_cm * 10.0,
                    "layout_fault": pair_issue,
                }
                if pair_issue == "invalid":
                    first_host = first.get("glass_host_piece_id")
                    second_host = second.get("glass_host_piece_id")
                    first_id = first.get("id")
                    second_id = second.get("id")
                    if first_host not in (None, "") and int(first_host) == int(
                        second_id or -1
                    ):
                        params["glass_frame_guest_label"] = str(first_key)
                        params["glass_frame_host_label"] = str(second_key)
                    elif second_host not in (None, "") and int(second_host) == int(
                        first_id or -1
                    ):
                        params["glass_frame_guest_label"] = str(second_key)
                        params["glass_frame_host_label"] = str(first_key)
                errors.append(
                    issue(
                        KERF_VIOLATION,
                        CATEGORY_LAYOUT,
                        target=contour_pair_target(first_key, second_key, sheet_no=sheet_no),
                        params=params,
                    )
                )
    return errors


def _assert_export_kerf(snapshot: dict[str, Any], *, fallback_kerf_mm: float = 0.0) -> None:
    errors = _kerf_errors(snapshot, fallback_kerf_mm=fallback_kerf_mm)
    if not errors:
        return
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import render_error_cards_html

    frappe.throw(
        render_error_cards_html(errors, context="export"),
        title=_("تعذر تصدير DXF"),
    )


def _plan_manifest(order: Any, plan: Any) -> dict[str, Any]:
    return {
        "order": order.name,
        "customer": order.customer,
        "revision": cint(plan.revision),
        "cutting_plan": plan.name,
        "plan_kind": plan.plan_kind or "Order",
        "units": "mm",
        "engine_version": plan.engine_version,
        "method_key": plan.method_key,
        "method_label": plan.method_label,
        "sheet_count": len(plan.sources or []),
        "sources": [
            {
                "sheet_no": int(row.sheet_no),
                "source_type": row.source_type,
                "remnant": row.remnant,
                "board_item": row.board_item,
                "material": row.material or "",
                "color": row.color or "",
                "thickness_mm": flt(row.thickness_mm),
                "full_width_mm": flt(row.full_width_mm),
                "full_length_mm": flt(row.full_length_mm),
                "usable_width_mm": flt(row.usable_width_mm),
                "usable_length_mm": flt(row.usable_length_mm),
            }
            for row in (plan.sources or [])
        ],
    }


def _draft_manifest(order: Any, snapshot: dict[str, Any]) -> dict[str, Any]:
    return {
        "order": order.name or "UNSAVED",
        "customer": order.customer,
        "revision": cint(order.revision or 1),
        "cutting_plan": None,
        "plan_kind": "Draft Preview",
        "units": "mm",
        "engine_version": snapshot.get("engine_version"),
        "method_key": snapshot.get("method_key"),
        "method_label": snapshot.get("method_label"),
        "sheet_count": len(snapshot.get("sheets") or []),
        "sources": [
            {
                "sheet_no": int(sheet.get("sheet_no") or index + 1),
                "source_type": sheet.get("source_type") or "Full Board",
                "remnant": sheet.get("remnant"),
                "board_item": getattr(order, "board_item", None),
                "material": sheet.get("material") or order_board_material(order),
                "color": sheet.get("color") or order_board_color(order),
                "thickness_mm": flt(
                    sheet.get("thickness_mm") or order_board_thickness_mm(order)
                ),
                "full_width_mm": flt(sheet.get("full_width_cm")) * 10,
                "full_length_mm": flt(sheet.get("full_length_cm")) * 10,
                "usable_width_mm": flt(sheet.get("usable_width_cm")) * 10,
                "usable_length_mm": flt(sheet.get("usable_length_cm")) * 10,
            }
            for index, sheet in enumerate(snapshot.get("sheets") or [])
        ],
    }


def _canonical_saved_plan(order: Any) -> Any | None:
    return approved_plan_for_order(order) or current_working_plan(str(order.name))


def _saved_plan_for_source(order: Any, plan_source: str | None) -> Any | None:
    """Resolve exactly the plan surface the operator chose in the UI.

    Omitting ``plan_source`` keeps the historical export behavior for compatible
    callers. Explicit sources are fail-closed so a System-tab export can never
    silently export an unrelated Approved or Uploaded plan.
    """

    normalized = str(plan_source or "").strip().lower()
    if not normalized:
        return _canonical_saved_plan(order)
    if normalized == "system":
        return (
            latest_plan(order.name, source_type=SYSTEM, status=DRAFT)
            or latest_plan(order.name, source_type=SYSTEM)
        )
    if normalized in {"custom", "uploaded", "uploaded dxf", "uploaded_dxf", "dxf"}:
        return (
            latest_plan(order.name, source_type=UPLOADED_DXF, status=DRAFT)
            or latest_plan(order.name, source_type=UPLOADED_DXF)
        )
    if normalized in {"board editor", "board_editor", "boardeditor", "edited", "manual"}:
        return (
            latest_plan(order.name, source_type=BOARD_EDITOR, status=DRAFT)
            or latest_plan(order.name, source_type=BOARD_EDITOR)
        )
    if normalized == "approved":
        return approved_plan_for_order(order)
    frappe.throw(_("مصدر خطة القص المحدد للتصدير غير مدعوم."), frappe.ValidationError)
    raise AssertionError("unreachable")


def _required_saved_plan(order: Any, plan_source: str | None = None) -> Any:
    plan = _saved_plan_for_source(order, plan_source)
    if plan and not manufacturing_actions_allowed(_plan_field(plan, "source_type")):
        frappe.throw(
            _("مصدر خطة القص المحدد لا يدعم التصدير التصنيعي."),
            frappe.ValidationError,
        )
    if plan and str(_plan_field(plan, "source_type") or "") == BOARD_EDITOR:
        from almdina_erp.almdina_erp.domain.cutting.board_editor_manufacturing import (
            BoardEditorManufacturingError,
            assert_board_editor_manufacturing_ready,
            format_missing_geometry_message,
        )

        snapshot = frappe.parse_json(_plan_field(plan, "snapshot_json") or "{}") or {}
        try:
            assert_board_editor_manufacturing_ready(
                snapshot,
                machine_type=str(_plan_field(plan, "machine_type") or ""),
                kerf_mm=flt(_plan_field(plan, "kerf_mm") or 0),
            )
        except BoardEditorManufacturingError as exc:
            if exc.code == "missing_geometry":
                frappe.throw(
                    format_missing_geometry_message(exc.detail, action="export", translate=_),
                    frappe.ValidationError,
                )
            messages = {
                "empty_plan": _("خطة محرر الألواح لا تحتوي قطعًا جاهزة للتصدير."),
                "machine_rotation_forbidden": _(
                    "زاوية دوران قطعة أو أكثر غير مدعومة لنوع الماكينة المحدد في الخطة."
                ),
                "material_layout_invalid": _(
                    "التحقق الهندسي لخطة محرر الألواح فشل (تداخل أو خلوص غير صالح)."
                ),
            }
            frappe.throw(
                messages.get(exc.code) or _("خطة محرر الألواح غير جاهزة للتصدير."),
                frappe.ValidationError,
            )
    belongs_to_order = bool(
        plan
        and str(_plan_field(plan, "door_cutting_order") or "") == str(order.name)
        and str(_plan_field(plan, "plan_kind", "Order") or "Order") == "Order"
    )
    if not plan or not is_current_manufacturing_candidate(
        status=_plan_field(plan, "status"),
        belongs_to_order=belongs_to_order,
        is_linked_approval=_is_current_approved_plan(order, plan),
    ):
        frappe.throw(
            _(
                "Generating a manufacturing file from a historical or unrelated plan is not allowed. "
                "Choose a current draft or the plan approved for this order."
            ),
            frappe.ValidationError,
        )
    if not plan or not str(getattr(plan, "snapshot_json", None) or "").strip():
        source_labels = {
            "system": _("خطة النظام"),
            "custom": _("الخطة المرفوعة"),
            "approved": _("الخطة المعتمدة"),
        }
        selected = source_labels.get(str(plan_source or "").strip().lower(), _("الخطة الحالية"))
        frappe.throw(
            _("لا توجد {0} صالحة للتصدير. جهّز الخطة أولًا ثم حاول مرة أخرى.").format(selected)
        )
    return plan


def _plan_field(plan: Any, field: str, default: Any = None) -> Any:
    if isinstance(plan, dict):
        return plan.get(field, default)
    return getattr(plan, field, default)


def _is_current_approved_plan(order: Any, plan: Any) -> bool:
    """True only when this Cutting Plan is the order's current production approval."""

    plan_name = str(_plan_field(plan, "name") or "").strip()
    approved_name = str(getattr(order, "approved_plan", None) or "").strip()
    return (
        bool(plan_name)
        and plan_name == approved_name
        and str(_plan_field(plan, "status") or "") == APPROVED
        and str(_plan_field(plan, "door_cutting_order") or "") == str(order.name)
        and str(_plan_field(plan, "plan_kind", "Order") or "Order") == "Order"
    )


def _original_is_manufacturing_ready(plan: Any) -> bool:
    """Uploaded bytes are CNC-ready when they already carry valid cut paths or legacy doors."""

    status = str(_plan_field(plan, "saw_center_status") or "Unknown").strip()
    if status in {"Present", "Legacy"}:
        return True
    if status == "Absent":
        return False
    # Historical plans without the field keep their original attached file.
    return bool(str(_plan_field(plan, "dxf_file") or "").strip())


def prefer_original_uploaded_download(order: Any, plan: Any) -> bool:
    """Whether attached DXF bytes are the correct download for this plan surface.

    Draft / non-current uploaded plans always return the designer file. The current
    production-approved uploaded plan returns its original bytes only when those
    bytes already carry manufacturing-ready cut paths (Present/Legacy/Unknown).
    An approved upload with ``Absent`` saw centers must regenerate from snapshot.
    """

    if not str(_plan_field(plan, "dxf_file") or "").strip():
        return False
    if not _is_current_approved_plan(order, plan):
        return True
    return _original_is_manufacturing_ready(plan)


def _include_saw_centers_for_export(
    plan: Any,
    plan_source: str | None,
    order: Any | None = None,
) -> bool:
    """Saw centers belong to manufacturing DXF after Production plan approval.

    When the Custom/uploaded tab resolves to the order's current approved upload,
    regeneration must include saw centers even though ``plan_source`` is not
    ``approved`` — otherwise the designer file without paths would be rebuilt.
    """

    normalized = str(plan_source or "").strip().lower()
    if normalized == "approved":
        return True
    if order is not None and _is_current_approved_plan(order, plan):
        return True
    if normalized in {
        "system",
        "custom",
        "uploaded",
        "uploaded dxf",
        "uploaded_dxf",
        "dxf",
        "board editor",
        "board_editor",
        "boardeditor",
        "edited",
        "manual",
    }:
        # Design export of a draft surface never publishes manufacturing CUT_PATH.
        return False
    return str(getattr(plan, "status", "") or "") == APPROVED


def _assert_saved_plan_fresh(order: Any, plan: Any) -> None:
    """Reject stale manufacturing plans before any saved geometry is evaluated."""

    if cint(getattr(plan, "plan_needs_recalculation", 0)):
        frappe.throw(
            _("خطة القص الحالية قديمة. أعد حساب الخطة أو أعد استيراد DXF قبل التصدير."),
            frappe.ValidationError,
        )

    stored = str(getattr(plan, "input_fingerprint", "") or "").strip()
    if not stored:
        frappe.throw(
            _("خطة القص الحالية لا تحتوي على بصمة متطلبات تصنيع موثوقة. أعد حساب الخطة أو أعد استيراد DXF."),
            frappe.ValidationError,
        )

    try:
        current = freshness_expected_fingerprint(order, plan, stored)
    except ManufacturingRequirementsError as exc:
        frappe.throw(
            _("مقاسات القص التصنيعية المحفوظة في الطلب غير مكتملة. احفظ الطلب ثم أعد حساب الخطة أو استيراد DXF."),
            frappe.ValidationError,
        )
        raise AssertionError("unreachable") from exc

    if current != stored:
        frappe.throw(
            _("خطة القص الحالية لا تطابق متطلبات التصنيع الحالية. أعد حساب الخطة أو أعد استيراد DXF قبل التصدير."),
            frappe.ValidationError,
        )


def _safe_uploaded_dxf_filename(file_name: Any, file_url: str, order_name: str) -> str:
    candidate = Path(str(file_name or "").strip() or Path(str(file_url or "")).name).name
    if not candidate.lower().endswith(".dxf"):
        safe_order = "".join(
            character if character.isalnum() or character in "-_" else "_"
            for character in str(order_name or "door_cutting_order")
        )
        candidate = f"cutting_plan_{safe_order}.dxf"
    return candidate


def _existing_dxf_disk_path(file_url: str) -> str | None:
    normalized = str(file_url or "").strip().lstrip("/")
    if not normalized or ".." in normalized.split("/"):
        return None
    for candidate in (
        frappe.get_site_path(normalized),
        frappe.get_site_path("public", normalized),
    ):
        if candidate and os.path.isfile(candidate):
            return candidate
    return None


def _dxf_file_row(file_url: str) -> Any | None:
    return frappe.db.get_value(
        "File",
        {"file_url": file_url},
        [
            "name",
            "file_name",
            "file_url",
            "is_private",
            "attached_to_doctype",
            "attached_to_name",
            "attached_to_field",
        ],
        as_dict=True,
    )


def _attach_download_response(filename: str, content: bytes) -> None:
    try:
        response = getattr(frappe.local, "response", None)
    except RuntimeError:
        return
    if response is None:
        return
    # Keep the raw bytes on the response for API/download clients, but do
    # not set type=download: desk ``frappe.call`` must receive JSON so the
    # browser can Blob the original file without a parse error.
    response["filename"] = filename
    response["filecontent"] = content


def _load_original_uploaded_dxf(order: Any, plan_source: str | None) -> tuple[str, bytes, Any]:
    """Return the validated uploaded DXF bytes after attachment-scope checks.

    The client never supplies ``file_url``. The file is resolved from the Cutting
    Plan that belongs to this order, then the File row must be a private
    attachment of that same plan.
    """

    normalized = str(plan_source or "").strip().lower()
    if normalized == "system":
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)
    if normalized and normalized not in _ORIGINAL_UPLOAD_SOURCES:
        frappe.throw(_("مصدر خطة القص المحدد للتصدير غير مدعوم."), frappe.ValidationError)

    plan = _saved_plan_for_source(order, plan_source)
    if not plan or str(getattr(plan, "door_cutting_order", "") or "") != str(order.name):
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)

    file_url = str(getattr(plan, "dxf_file", "") or "").strip()
    if (
        not file_url.startswith("/private/files/")
        or ".." in file_url
        or not file_url.lower().split("?", 1)[0].endswith(".dxf")
    ):
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)

    file_row = _dxf_file_row(file_url)
    if not file_row:
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)
    if not cint(file_row.is_private):
        frappe.throw(_(_UNSCOPED_UPLOADED_DXF_MESSAGE), frappe.PermissionError)
    if (
        str(file_row.attached_to_doctype or "") != "Cutting Plan"
        or str(file_row.attached_to_name or "") != str(plan.name)
        or str(file_row.attached_to_field or "") != "dxf_file"
    ):
        frappe.throw(_(_UNSCOPED_UPLOADED_DXF_MESSAGE), frappe.PermissionError)

    path = _existing_dxf_disk_path(file_url)
    if not path:
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)

    content = Path(path).read_bytes()
    filename = _safe_uploaded_dxf_filename(file_row.file_name, file_url, order.name)
    return filename, content, plan


@frappe.whitelist()
def download_uploaded_dxf(
    order_name: str,
    plan_source: str | None = None,
) -> dict[str, str]:
    """Download the original validated DXF attached to the chosen uploaded plan.

    Desk ``frappe.call`` cannot consume ``type=download`` as JSON, so the
    original bytes are returned as base64 after the same authorization and
    File-scope checks. ``frappe.local.response`` still carries the raw bytes
    for direct/API download clients.

    After delivery the Uploaded tab may retrieve the original designer file
    unchanged for archival comparison. Before delivery, and from the Approved tab,
    non-manufacturing uploads still regenerate CNC paths from the approved snapshot.
    """

    if not str(order_name or "").strip():
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)

    order = _require_export_access(order_name=order_name, payload=None)
    if order is None:
        frappe.throw(_(_MISSING_UPLOADED_DXF_MESSAGE), frappe.ValidationError)

    filename, content, plan = _load_original_uploaded_dxf(order, plan_source)
    source = str(plan_source or "").strip().lower()
    archived_original = (
        str(getattr(order, "status", "") or "").strip() == "Delivered"
        and source in _ORIGINAL_UPLOAD_SOURCES
        and source != "approved"
    )
    if not archived_original and not prefer_original_uploaded_download(order, plan):
        frappe.throw(
            _(
                "ملف DXF الأصلي لهذه الخطة المعتمدة لا يحتوي مسارات قص جاهزة للتصنيع. "
                "أعد تنزيل ملف التصنيع المولَّد من الخطة المعتمدة."
            ),
            frappe.ValidationError,
        )
    _attach_download_response(filename, content)
    return {
        "filename": filename,
        "content_b64": base64.standard_b64encode(content).decode("ascii"),
    }


def _normalized_dxf_filename(order_name: str | None) -> str:
    safe_order = "".join(
        character if character.isalnum() or character in "-_" else "_"
        for character in str(order_name or "door_cutting_order")
    )
    return f"{safe_order}.dxf"



@frappe.whitelist()
def normalize_dxf_for_autocad(
    content_b64: str,
    order_name: str | None = None,
) -> dict[str, str]:
    """Re-serialize client-produced geometry with ezdxf for AutoCAD compatibility."""

    order = _require_export_access(order_name=order_name, payload=None)
    if order_name and order is None:
        frappe.throw(_("تعذر التحقق من صلاحية تصدير ملف DXF."), frappe.PermissionError)

    try:
        raw = base64.b64decode(str(content_b64 or ""), validate=True)
    except (ValueError, TypeError) as exc:
        frappe.throw(_("محتوى ملف DXF غير صالح للتصدير."), frappe.ValidationError)
        raise AssertionError("unreachable") from exc

    if not raw or len(raw) > _AUTOCAD_DXF_MAX_BYTES:
        frappe.throw(_("حجم ملف DXF غير صالح للتصدير."), frappe.ValidationError)

    try:
        content = rebuild_autocad_dxf(raw)
    except Exception as exc:
        try:
            frappe.log_error(
                title="AutoCAD DXF normalization failed",
                message=f"{type(exc).__name__}: {exc}\n{frappe.get_traceback()}",
            )
        except Exception:
            pass
        frappe.throw(_("تعذر تجهيز ملف DXF متوافق مع AutoCAD."), frappe.ValidationError)
        raise AssertionError("unreachable") from exc

    filename = _normalized_dxf_filename(order_name)
    # Desk frappe.call expects one JSON response. Setting filecontent here causes
    # Frappe to concatenate another DXF body with the Base64 download.
    return {
        "filename": filename,
        "content_b64": base64.standard_b64encode(content).decode("ascii"),
    }


def _with_tool_diameters(snapshot: dict[str, Any], plan: Any) -> dict[str, Any]:
    """Attach the plan's own diameters without rewriting the stored snapshot."""

    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record

    resolved = diameters_for_record(plan)
    exported = dict(snapshot)
    exported["kerf_mm"] = resolved["kerf_mm"]
    exported["liner_tool_diameter_mm"] = resolved["liner_tool_diameter_mm"]
    exported["handle_recess_tool_diameter_mm"] = resolved["handle_recess_tool_diameter_mm"]
    exported["rear_groove_tool_diameter_mm"] = resolved["rear_groove_tool_diameter_mm"]
    return exported


def _assert_layer_tool_diameters(snapshot: dict[str, Any]) -> None:
    from almdina_erp.almdina_erp.domain.cutting.tool_diameters import snapshot_tool_errors
    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import render_error_cards_html

    errors = snapshot_tool_errors(snapshot, snapshot)
    if not errors:
        return
    issues = [
        issue(
            TOOL_DIAMETER_INVALID,
            CATEGORY_OVERLAY,
            target=piece_target(label=item.get("label") or None),
            params={"overlay_kind": item.get("kind") or "", "reason": item.get("code") or ""},
        )
        for item in errors
    ]
    frappe.throw(render_error_cards_html(issues, context="export"), title=_("تعذر تصدير DXF"))


def _export_deduct_edge_thickness(value: object) -> int:
    """Return the plan's stored deduction choice. Missing stays on; explicit 0 stays off."""

    return 1 if coerce_deduct_edge_thickness(value) else 0


def _attach_plan_text_outlines(order: Any, plan: Any, snapshot: dict[str, Any]) -> dict[str, Any]:
    """Add approved text in sheet coordinates. The stored plan snapshot stays unchanged."""

    from almdina_erp.almdina_erp.domain.cutting.board_editor_text import (
        attach_approved_text_outlines,
    )
    from almdina_erp.almdina_erp.infrastructure.frappe.board_editor_drawing_store import (
        FrappeBoardEditorDrawingStore,
        drawing_storage_ready,
    )

    if not drawing_storage_ready():
        return snapshot
    rows = FrappeBoardEditorDrawingStore().read_for_plan(str(order.name), str(plan.name))
    return attach_approved_text_outlines(snapshot, rows)


def _attach_stored_cutter_export(snapshot: dict[str, Any]) -> None:
    """Copy sealed cutter centers into the export payload. This does not offset."""

    from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import (
        APPROVED_CUT_PATHS_KEY,
        DISPOSITION_SEALED,
    )

    stored = snapshot.get(APPROVED_CUT_PATHS_KEY)
    if not isinstance(stored, dict) or stored.get("disposition") != DISPOSITION_SEALED:
        raise DxfGeometrySnapshotError("Approved cut paths are not sealed for manufacturing export.")
    by_sheet = {
        int(sheet.get("sheet_no") or 0): sheet
        for sheet in stored.get("sheets") or []
        if isinstance(sheet, dict)
    }
    for index, sheet in enumerate(snapshot.get("sheets") or []):
        if not isinstance(sheet, dict):
            continue
        pieces = [piece for piece in sheet.get("pieces") or [] if isinstance(piece, dict)]
        if not pieces:
            continue
        sealed = by_sheet.get(int(sheet.get("sheet_no") or index + 1))
        paths = list((sealed or {}).get("paths") or [])
        loops = []
        for path in paths:
            segments = path.get("segments") if isinstance(path, dict) else None
            if not segments:
                raise DxfGeometrySnapshotError("Approved cut paths are incomplete for this sheet.")
            loops.append(
                {
                    "closed": bool(path.get("closed")),
                    "role": str(path.get("ring") or "outer"),
                    "segments": segments,
                }
            )
        if not loops:
            raise DxfGeometrySnapshotError("Approved cut paths are missing for this sheet.")
        sheet["cutter_manufacturing"] = loops


def _attach_straight_cutter_export(snapshot: dict[str, Any], kerf_mm: float) -> None:
    """One Python offset for rectangular sheets that have no sealed centers yet."""

    from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import cutter_center_paths
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import paths_to_loops

    radius = max(0.0, float(kerf_mm or 0.0)) / 2.0
    for sheet in snapshot.get("sheets") or []:
        if not isinstance(sheet, dict) or "cutter_manufacturing" in sheet:
            continue
        pieces = [piece for piece in sheet.get("pieces") or [] if isinstance(piece, dict)]
        if not pieces:
            continue
        shapes = []
        for piece in pieces:
            geometry = piece.get("geometry") if isinstance(piece.get("geometry"), dict) else None
            outer = geometry.get("outer") if geometry else None
            holes = geometry.get("holes") if geometry else None
            if not outer:
                try:
                    x = float(piece.get("x") or 0.0) * 10.0
                    y = float(piece.get("y") or 0.0) * 10.0
                    width = float(piece.get("w") or 0.0) * 10.0
                    height = float(piece.get("h") or 0.0) * 10.0
                except (TypeError, ValueError):
                    width = height = 0.0
                    x = y = 0.0
                if width <= 0 or height <= 0:
                    raise DxfGeometrySnapshotError("Sheet is missing piece geometry for cutter export.")
                outer = ((x, y), (x + width, y), (x + width, y + height), (x, y + height))
                holes = ()
            shapes.append(
                (
                    tuple((float(point[0]), float(point[1])) for point in outer),
                    tuple(
                        tuple((float(point[0]), float(point[1])) for point in hole)
                        for hole in holes or []
                    ),
                )
            )
        loops = paths_to_loops(cutter_center_paths(shapes, radius))
        if not loops:
            raise DxfGeometrySnapshotError("Sheet has no cutter paths.")
        sheet["cutter_manufacturing"] = loops


def _attach_curve_cutter_export(snapshot: dict[str, Any], kerf_mm: float) -> None:
    """Attach manufacturing CUT_PATH loops for an approved export.

    Sealed plans are copied. Older plans are offset once here so the browser
    only writes DXF entities. The stored plan is not rewritten.
    """

    from almdina_erp.almdina_erp.domain.cutting.approved_cut_paths import (
        APPROVED_CUT_PATHS_KEY,
        DISPOSITION_LEGACY,
        DISPOSITION_SEALED,
        DISPOSITION_UNVERIFIED,
    )
    from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import (
        CutterCenterGeometryError,
        cutter_center_from_manufacturing,
    )
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import (
        loops_have_curves,
        paths_to_loops,
    )

    stored = snapshot.get(APPROVED_CUT_PATHS_KEY)
    if isinstance(stored, dict):
        disposition = str(stored.get("disposition") or "")
        if disposition == DISPOSITION_SEALED:
            _attach_stored_cutter_export(snapshot)
            return
        if disposition in {DISPOSITION_LEGACY, DISPOSITION_UNVERIFIED}:
            raise DxfGeometrySnapshotError(
                "These cut paths are not verified cutter centers, so the manufacturing DXF was not created."
            )

    radius = max(0.0, float(kerf_mm or 0.0)) / 2.0
    for sheet in snapshot.get("sheets") or []:
        pieces = sheet.get("pieces") or []
        if not any(
            loops_have_curves(((piece.get("geometry") or {}).get("manufacturing") or {}).get("loops") or [])
            for piece in pieces
            if isinstance(piece, dict)
        ):
            continue
        shapes = []
        for piece in pieces:
            geometry = piece.get("geometry") if isinstance(piece, dict) else None
            if not isinstance(geometry, dict):
                raise DxfGeometrySnapshotError("Curved sheet is missing piece geometry for cutter export.")
            outer = tuple((float(point[0]), float(point[1])) for point in geometry.get("outer") or [])
            holes = tuple(
                tuple((float(point[0]), float(point[1])) for point in hole)
                for hole in geometry.get("holes") or []
            )
            loops = ((geometry.get("manufacturing") or {}).get("loops") or [])
            outer_loop = next((item.get("segments") or [] for item in loops if item.get("role") != "hole"), [])
            hole_loops = [item.get("segments") or [] for item in loops if item.get("role") == "hole"]
            while len(hole_loops) < len(holes):
                hole_loops.append([])
            shapes.append((outer, holes, [outer_loop, *hole_loops[: len(holes)]]))
        try:
            cutter_loops = paths_to_loops(cutter_center_from_manufacturing(shapes, radius))
        except CutterCenterGeometryError as exc:
            raise DxfGeometrySnapshotError(str(exc)) from exc
        if not cutter_loops or any(not loop["segments"] for loop in cutter_loops):
            raise DxfGeometrySnapshotError("Curved sheet has incomplete cutter paths.")
        sheet["cutter_manufacturing"] = cutter_loops
    _attach_straight_cutter_export(snapshot, kerf_mm)


@frappe.whitelist()
def get_validated_dxf_plan(
    order_name: str | None = None,
    doc: str | dict[str, Any] | None = None,
    plan_source: str | None = None,
) -> dict[str, Any]:
    """Return validated geometry only after configurable document authorization."""

    payload = None
    if doc is not None:
        payload = frappe.parse_json(doc) if isinstance(doc, str) else dict(doc or {})
        if not isinstance(payload, dict):
            frappe.throw(_("Editable DXF export requires a valid order payload."))

    order = _require_export_access(order_name=order_name, payload=payload)

    if order is not None:
        plan = _required_saved_plan(order, plan_source)
        _assert_saved_plan_fresh(order, plan)
        issues = legacy_export.validate_cutting_plan_issues(plan)
        if issues:
            from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import render_error_cards_html

            frappe.throw(render_error_cards_html(issues, context="export"), title=_("تعذر تصدير DXF"))
        try:
            snapshot = legacy_export._plan_to_export_snapshot(plan)
        except (DxfGeometrySnapshotError, DxfTopologyError) as exc:
            from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import render_error_cards_html

            issues = (
                [_topology_export_issue(exc, plan.snapshot_json and frappe.parse_json(plan.snapshot_json) or {}, kerf_mm=flt(plan.kerf_mm))]
                if isinstance(exc, DxfTopologyError)
                else [_export_geometry_issue(exc)]
            )
            frappe.throw(render_error_cards_html(issues, context="export"), title=_("تعذر تصدير DXF"))
        snapshot = apply_extra_double_text_flags_to_snapshot(snapshot, order.pieces)
        _assert_export_kerf(snapshot, fallback_kerf_mm=flt(plan.kerf_mm))
        snapshot = _with_tool_diameters(snapshot, plan)
        snapshot = _attach_plan_text_outlines(order, plan, snapshot)
        include_saw_centers = _include_saw_centers_for_export(plan, plan_source, order)
        prefer_original = prefer_original_uploaded_download(order, plan)
        if not prefer_original:
            _assert_layer_tool_diameters(snapshot)
            if include_saw_centers:
                try:
                    _attach_curve_cutter_export(snapshot, snapshot["kerf_mm"])
                except DxfGeometrySnapshotError as exc:
                    from almdina_erp.almdina_erp.presentation.cutting.dxf_error_presenter import render_error_cards_html

                    frappe.throw(
                        render_error_cards_html([_export_geometry_issue(exc)], context="export"),
                        title=_("تعذر تصدير DXF"),
                    )
        return {
            "plan": snapshot,
            "deduct_edge_thickness": _export_deduct_edge_thickness(
                getattr(plan, "deduct_edge_thickness", None)
            ),
            "manifest": _plan_manifest(order, plan),
            "cutting_plan": str(plan.name or ""),
            "plan_revision": cint(plan.revision),
            "plan_status": str(plan.status or ""),
            "include_saw_centers": include_saw_centers,
            "cut_path_source": "approved" if include_saw_centers and not prefer_original else "design",
            "saw_center_status": str(getattr(plan, "saw_center_status", None) or "Unknown"),
            "original_is_manufacturing_ready": _original_is_manufacturing_ready(plan),
            "prefer_original_upload": prefer_original,
        }

    if payload is None:
        frappe.throw(
            _(
                "Editable DXF export requires the current Door Cutting Order "
                "document payload."
            )
        )

    editable, snapshot = legacy_export._strict_editable_snapshot(payload)
    snapshot = apply_extra_double_text_flags_to_snapshot(
        snapshot,
        payload.get("pieces") or getattr(editable, "pieces", None),
    )
    _assert_export_kerf(
        snapshot,
        fallback_kerf_mm=flt(getattr(editable, "kerf_mm", 0)),
    )
    return {
        "plan": snapshot,
        "deduct_edge_thickness": _export_deduct_edge_thickness(
            payload.get("deduct_edge_thickness")
        ),
        "manifest": _draft_manifest(editable, snapshot),
        # Unsaved / draft desk export is for designer editing, not CNC.
        "include_saw_centers": False,
        "saw_center_status": "Absent",
        "original_is_manufacturing_ready": False,
        "prefer_original_upload": False,
    }


__all__ = [
    "download_uploaded_dxf",
    "get_validated_dxf_plan",
    "normalize_dxf_for_autocad",
    "prefer_original_uploaded_download",
]
