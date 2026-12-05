from __future__ import annotations

import csv
import json
from io import StringIO
from pathlib import Path


APP_ROOT = Path(__file__).resolve().parents[1]
DETAIL_JSON = APP_ROOT / "almdina_erp" / "doctype" / "door_cutting_order_detail" / "door_cutting_order_detail.json"
ORDER_JSON = APP_ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.json"
SETTINGS_JSON = APP_ROOT / "almdina_erp" / "doctype" / "almdina_erp_settings" / "almdina_erp_settings.json"
ORDER_PY = APP_ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.py"
PIECE_POLICY = APP_ROOT / "almdina_erp" / "infrastructure" / "frappe" / "orders" / "piece_policy_adapter.py"
COSTING_ADAPTER = APP_ROOT / "almdina_erp" / "infrastructure" / "frappe" / "orders" / "costing_adapter.py"
COSTING_DOMAIN = APP_ROOT / "almdina_erp" / "domain" / "orders" / "costing.py"
OPTIMIZE_APPLICATION = APP_ROOT / "almdina_erp" / "application" / "cutting" / "optimize_order_plan.py"
PLAN_RENDERER = APP_ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_cutting_plan_renderer.js"
SERVICE_PY = APP_ROOT / "almdina_erp" / "services" / "special_shape_service.py"
OPERATOR_UX = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "door_cutting_order_operator_ux.js"
)
EDITOR_ENTRY = APP_ROOT / "public" / "js" / "door_cutting_order" / "drawing" / "special_shape_facade.js"
DOCUMENTATION = APP_ROOT / "public" / "js" / "special_shape_documentation"
DOCUMENTATION_CSS = APP_ROOT / "public" / "css" / "special_shape_documentation.css"
DOCUMENTATION_VALIDATOR = APP_ROOT / "almdina_erp" / "services" / "special_shape_drawing_validation_service.py"
COST_PRESENTER = APP_ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_cost_presenter.js"
COST_PERMISSIONS = APP_ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_cost_permissions_ux.js"
CUTTING_PLAN_COMMAND_SERVICE = APP_ROOT / "almdina_erp" / "services" / "cutting_plan_command_service.py"
CUTTING_PLAN_WORKSPACE = APP_ROOT / "almdina_erp" / "infrastructure" / "frappe" / "cutting_plan_workspace.py"
REMNANT_PLANNING = APP_ROOT / "almdina_erp" / "services" / "remnant_planning.py"
CUTTING_PLAN_PIECE_JSON = APP_ROOT / "almdina_erp" / "doctype" / "cutting_plan_piece" / "cutting_plan_piece.json"
HOOKS = APP_ROOT / "frontend_assets.py"


def _fields(path: Path) -> dict[str, dict]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return {field["fieldname"]: field for field in payload["fields"]}


def test_special_piece_schema_keeps_documentation_and_accounting_price_separate():
    fields = _fields(DETAIL_JSON)
    assert fields["piece_type"]["options"] == "Regular\nClipped Corner\nL-Shaped Corner\nSpecial\nGlass"
    assert fields["special_shape_drawing_json"]["fieldtype"] == "Long Text"
    assert fields["special_shape_status"]["read_only"] == 1
    for fieldname in (
        "special_shape_estimated_unit_price_usd",
        "special_shape_custom_unit_price_usd",
        "special_shape_final_unit_price_usd",
        "special_shape_price_status",
        "special_shape_price_note",
        "special_shape_price_approved_by",
        "special_shape_price_approved_on",
    ):
        assert fields[fieldname]["permlevel"] == 1
        assert fields[fieldname]["read_only"] == 1


def test_order_schema_has_customer_quote_separate_from_internal_planned_cost():
    fields = _fields(ORDER_JSON)
    assert fields["total_cost_usd"]["label"] == "Planned Total Cost USD"
    assert fields["customer_quote_total_usd"]["label"] == "Customer Quote Total USD"
    assert "Estimated" in fields["customer_quote_status"]["options"]
    assert "Approved" in fields["customer_quote_status"]["options"]


def _catalog_has(catalog: str, source: str, arabic: str) -> bool:
    return any(len(row) >= 2 and row[0] == source and row[1] == arabic for row in csv.reader(StringIO(catalog)))


def test_special_estimate_defaults_are_configurable_and_start_at_zero():
    fields = _fields(SETTINGS_JSON)
    for fieldname in (
        "default_special_design_fee_usd",
        "default_special_cnc_fee_usd",
        "default_special_manual_edge_fee_usd",
        "default_special_margin_percent",
    ):
        assert fields[fieldname]["default"] == "0"
        assert fields[fieldname]["non_negative"] == 1


def test_operator_opens_only_new_documentation_runtime():
    operator = OPERATOR_UX.read_text(encoding="utf-8")
    entry = EDITOR_ENTRY.read_text(encoding="utf-8")
    shell = (DOCUMENTATION / "presentation" / "workspace_shell.js").read_text(encoding="utf-8")
    controller = (DOCUMENTATION / "presentation" / "workspace_controller.js").read_text(encoding="utf-8")
    pen = (DOCUMENTATION / "application" / "smart_pen.js").read_text(encoding="utf-8")
    templates = (DOCUMENTATION / "application" / "templates.js").read_text(encoding="utf-8")
    css = DOCUMENTATION_CSS.read_text(encoding="utf-8")
    hooks = HOOKS.read_text(encoding="utf-8")

    assert 'data-field="piece_type"' in operator
    assert "dco-special-sketch-button" in operator
    assert '"public/js/door_cutting_order/drawing/special_shape_facade.js"' in hooks
    assert "__documentationOnly: true" in entry
    assert "__manufacturingGeometrySeparated: true" in entry
    assert "function hasBlankDimensions(row)" in entry
    catalog = (APP_ROOT / "translations" / "ar.csv").read_text(encoding="utf-8")
    assert '__("Enter the door width and length first, then open the shape documentation.")' in entry
    assert _catalog_has(
        catalog,
        "Enter the door width and length first, then open the shape documentation.",
        "أدخل عرض الدرفة وطولها أولًا، ثم افتح توثيق الشكل.",
    )
    assert entry.index("if (!hasBlankDimensions(row))") < entry.index("await persistedRow")
    assert "function requirePieceDimensions(frm, row, tr)" in operator
    assert 'if (!row || !requirePieceDimensions(frm, row, tr)) return { ok: false, reason: "dimensions" };' in operator
    assert 'openPieceShape(currentFrm, sketch.closest("tr[data-row-name]"))' in operator
    shape = operator.split("function openPieceShape(frm, tr)", 1)[1].split("function openPieceShapeFor", 1)[0]
    assert shape.index("requirePieceDimensions(frm, row, tr)") < shape.index("const special = window.AlmdinaSpecialShapeEditor")
    assert 'if (editable && typeof special.open === "function") special.open(frm, row)' in shape
    assert 'else if (typeof special.view === "function") special.view(frm, row)' in shape
    assert "door_drawing_v4" not in entry
    for tool in ("select", "pen", "line", "rect", "ellipse", "dimension", "text"):
        assert f'tool("{tool}"' in shell
    for label, arabic in (
        ("Upload an image", "رفع صورة"),
        ("Scan", "مسح بالسكانر"),
        ("Capture with the camera", "التقاط بالكاميرا"),
        ("Ready-made shape", "شكل جاهز"),
        ("Designer notes", "ملاحظات المصمم"),
    ):
        assert label in shell
        assert _catalog_has(catalog, label, arabic)
    assert "Api.save(context.order.name, context.piece.name, D.toStored(document))" in controller
    assert "geometry" not in controller.lower()
    assert "function simplify(" in pen
    assert "suggestClose" in pen
    for template_id in ("clipped-corner", "top-arch", "side-arch", "trapezoid", "inner-opening", "slanted-edge"):
        assert template_id in templates
    assert ".ald-doc-toolbar" in css
    assert "touch-action:none" in css
    for retired in (
        "door_cutting_order_sketch_engine.js",
        "door_cutting_order_exact_line_ux.js",
        "door_cutting_order_figma_editor_ux.js",
        "door_cutting_order_drawing_workspace_ux.js",
    ):
        assert retired not in hooks


def test_drawing_validation_and_special_measurement_edge_disable_remain_authoritative():
    service = DOCUMENTATION_VALIDATOR.read_text(encoding="utf-8")
    policy = PIECE_POLICY.read_text(encoding="utf-8")
    domain_policy = (
        APP_ROOT / "almdina_erp" / "domain" / "orders" / "piece_policy.py"
    ).read_text(encoding="utf-8")
    costing = COSTING_DOMAIN.read_text(encoding="utf-8")
    adapter = COSTING_ADAPTER.read_text(encoding="utf-8")
    operator = OPERATOR_UX.read_text(encoding="utf-8")
    assert "validate_special_shape_drawing" in service
    assert "MAX_DRAWING_BYTES" in service
    assert "MAX_DRAWING_ELEMENTS" in service
    assert "DOCUMENTATION_ELEMENT_TYPES" in service
    assert '"stroke", "line", "rect", "ellipse", "arrow", "dimension", "text"' in service
    assert "validate_special_shape_drawing(current_raw)" in policy
    assert "apply_special_measurement_edge_policy" in policy
    assert "_apply_special_measurement_edges" in policy
    assert "measurement_edges_disabled_for_piece" in domain_policy
    assert "apply_special_measurement_edge_policy" in domain_policy
    assert '"long_right": (' in costing
    assert "bool(piece.edge_long_right)" in costing
    assert '"width_top": (' in costing
    assert "bool(piece.edge_width_top)" in costing
    assert "long_meters = right_meters + left_meters" in costing
    assert "width_meters = top_meters + bottom_meters" in costing
    assert "summary = calculate_piece_costs(" in adapter
    assert "dco-special-edges-disabled" in operator
    assert 'if ((row.piece_type || "Regular") === "Special") return 0' in operator
    assert "clearSpecialMeasurementEdges" in operator
    assert "Edge banding is disabled for special doors in the measurements table" in operator


def test_price_approval_is_capability_checked_audited_and_invalidated_by_geometry_changes():
    service = SERVICE_PY.read_text(encoding="utf-8")
    cost_service = (APP_ROOT / "almdina_erp" / "services" / "cost_permission_service.py").read_text(encoding="utf-8")
    policy = PIECE_POLICY.read_text(encoding="utf-8")
    permissions = COST_PERMISSIONS.read_text(encoding="utf-8")

    assert "SPECIAL_PRICE_APPROVAL_CAPABILITIES" not in service
    assert "has_special_price_approval_permission" not in service
    assert "doctype_has_any_capability" not in service
    assert "approve_special_piece_price as save_special_price" in service
    assert "SPECIAL_PRICE_APPROVER_ROLES" not in service
    assert '"special_shape_price_approved_by": frappe.session.user if approved else None' in cost_service
    assert '"special_shape_price_approved_on": now_datetime() if approved else None' in cost_service
    assert "order.save(ignore_permissions=True)" not in service

    assert "function canEditInlinePiecePrice(frm, piece)" in permissions
    assert '"edit_cost_settings"' in permissions
    assert "function applyInlinePriceToPiece(piece, kind, rawValue)" in permissions
    assert "function flushPendingPriceEdits(frm, options = {})" in permissions
    assert "costApi.saveWorkspace" in permissions
    assert 'note: piece.special_shape_price_note || ""' in permissions

    assert "old_special_geometry != special_geometry" in policy
    assert "decision = evaluate_special_shape(" in policy
    assert "if decision.reset_price:" in policy
    assert "Special prices must be saved from the Cost edit session." in policy


def test_customer_quote_uses_full_board_and_cutting_costs_with_special_price():
    costing = COSTING_DOMAIN.read_text(encoding="utf-8")
    adapter = COSTING_ADAPTER.read_text(encoding="utf-8")
    presenter = COST_PRESENTER.read_text(encoding="utf-8")
    permissions = COST_PERMISSIONS.read_text(encoding="utf-8")

    assert "invoice_base_total = board_and_cutting_cost + regular_edge_total" in costing
    assert "invoice_base_total + final_total + extra_addons_total" in costing
    assert "total_cost_usd=round_value(mdf_cost + cutting_cost + edge_cost, 3)" in costing
    assert "self.document.customer_quote_total_usd = (" in adapter
    assert "self.document.total_cost_usd = summary.total_cost_usd" in adapter
    assert "boardCount * boardRate" in presenter
    assert "boardCount * cuttingRate" in presenter
    assert "function quoteTotal(frm)" in presenter
    assert "costApi.saveWorkspace" in permissions
    assert "frm.doc.customer_quote_total_usd = costUx.quoteTotal(frm)" in permissions


def test_review_and_production_keep_special_drawing_optional_and_plan_approval_independent_of_price():
    order = ORDER_PY.read_text(encoding="utf-8")
    command_service = CUTTING_PLAN_COMMAND_SERVICE.read_text(encoding="utf-8")
    workspace = CUTTING_PLAN_WORKSPACE.read_text(encoding="utf-8")
    invoice = (
        APP_ROOT / "almdina_erp" / "services" / "cost_document_service.py"
    ).read_text(encoding="utf-8")
    placed_piece_fields = _fields(CUTTING_PLAN_PIECE_JSON)
    approval = command_service.split("def approve_order_plan", 1)[1].split(
        "def save_system_plan_settings", 1
    )[0]

    assert "def ensure_special_shapes_documented" in order
    assert "special-door drawing is optional metadata" in order
    assert "self._gateway().ensure_special_shapes_documented()" not in order
    assert "order.ensure_special_shapes_documented()" in approval
    assert "def ensure_special_prices_approved" in order
    assert "ensure_special_prices_approved" not in approval
    assert "pending_custom_edge_price_labels" in invoice
    assert "قبل طباعة الفاتورة" in invoice
    assert placed_piece_fields["piece_type"]["options"] == "Regular\nClipped Corner\nL-Shaped Corner\nSpecial\nGlass"
    assert '"piece_type": piece.get("piece_type") or "Regular"' in workspace


def test_cutting_plan_visually_audits_every_special_raw_piece():
    order_js = PLAN_RENDERER.read_text(encoding="utf-8")
    optimization = OPTIMIZE_APPLICATION.read_text(encoding="utf-8")
    remnant_planning = REMNANT_PLANNING.read_text(encoding="utf-8")
    assert "render_special_raw_coverage(frm, plan)" in order_js
    assert "dco-special-raw-piece" in order_js
    assert 'htmlText("Special door · CNC raw")' in order_js
    assert "pieceWithEdgeTypeSpec(" in order_js
    assert "pieceWithDoubleSpec(frm, pieceWithLinerSpec(frm, piece))" in order_js
    assert "geometry.resolve(manufacturingPiece)" in order_js
    assert "render_piece_edge_lines(manufacturingPiece, geometryModel, clipId, frm)" in order_js
    assert '"special_shape_raw_summary": summarize_special_shapes(expanded, plan)' in optimization
    assert '"piece_type": row.piece_type or "Regular"' in remnant_planning
