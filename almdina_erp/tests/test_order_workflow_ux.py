import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DOCTYPE_JSON = ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.json"
HOOKS = ROOT / "frontend_assets.py"
REGISTRY = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_workspace_asset_registry.js"
LIST_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "list_view"
    / "door_cutting_order_list.js"
)
MEASUREMENT_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "measurements"
    / "door_cutting_order_measurement_actions_ux.js"
)
EDGE_COLOR_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "edge_banding"
    / "door_cutting_order_edge_color_ux.js"
)
PRINT_PRESENTER = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "printing"
    / "door_cutting_order_document_print_presenter.js"
)
TOOLBAR_UX = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_toolbar_stability_ux.js"
PRESENTATION_CSS = ROOT / "public" / "css" / "door_cutting_order_form_presentation.css"


def text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_order_search_includes_customer_and_explains_id_or_customer_search():
    doctype = json.loads(text(DOCTYPE_JSON))
    assert doctype["search_fields"] == "customer,board_description"
    source = text(LIST_UX)
    assert 'translate("Search by customer name or order number")' in source
    assert '"customer", "order_date", "status"' in source


def test_measurement_table_has_print_and_full_window_actions():
    source = text(MEASUREMENT_UX)
    assert 'printButton.className = "btn btn-default btn-sm dco-toolbar-icon-button dco-print-measurements"' in source
    assert 'title: translateCopy("Open measurement table in a separate window")' in source
    assert 'openButton.className = "btn btn-default btn-sm dco-toolbar-icon-button dco-open-measurements-window"' in source
    assert "function openEditableMeasurements(frm)" in source
    assert 'const EDITOR_CLASS = "dco-measurement-entry-window"' in source
    assert "window.AlmdinaOrderDocumentPrint" in source
    assert "return Promise.resolve(documents.printMeasurements(frm))" in source
    assert "dco-measurements-print-frame" not in source
    assert "function printDocumentHtml" not in source


def test_measurement_print_is_shared_base_without_quote_details():
    source = text(PRINT_PRESENTER)
    for label in ("Type", "Width", "Length", "Qty", "Custom edge banding", "Notes"):
        assert f'__("{label}")' in source
    assert "function measurementTable(frm)" in source
    assert 'function measurementDocumentBody(frm, customerPhone = "")' in source
    assert 'printHtml(documentHtml(frm, "measurements", printIdentity, null, customerPhone))' in source
    assert "function quoteDetailsHtml(payload)" in source
    assert '${invoice ? quoteDetailsHtml(quotePayload || {}) : ""}' in source
    assert "function invoiceSummary" not in source
    assert "function invoiceLines(frm)" not in source


def test_edge_color_is_kept_in_shared_print_header_without_duplicate_columns():
    edge_source = text(EDGE_COLOR_UX)
    print_source = text(PRINT_PRESENTER)
    measurement_source = text(MEASUREMENT_UX)

    assert "<b>نوع القشاط</b>" not in print_source
    assert print_source.count('__("Edge color")') == 1
    assert "<b>لون القشاط</b>" not in print_source
    assert "<th>لون القشاط</th>" not in print_source
    assert "patchMeasurementTable" not in edge_source
    assert "patchInvoiceLines" not in edge_source
    assert "patchInvoiceMeta" not in edge_source
    assert "removeLegacyColorDuplicates" in edge_source

    assert "orderEdgeColor(frm)" in measurement_source
    assert 'emphasizedValue("Edge color: {0}"' in measurement_source
    assert "function printDocumentHtml" not in measurement_source
    assert "dco-measurements-print-frame" not in measurement_source


def test_toolbar_removes_legacy_edge_button_measurement_duplicate_and_dedupes_actions():
    source = text(TOOLBAR_UX)
    presentation = text(PRESENTATION_CSS)
    assert "إلغاء تخصيص قشاط الدرف" in source
    assert "طباعة جدول القياسات" in source
    assert "dedupeButtons(head)" in source
    assert ".dco-form-presentation-shell .page-head.dco-stable-actions-head .page-actions" in presentation
    compact = "".join(presentation.split())
    assert "max-height:none!important" in compact
    assert "overflow:visible!important" in compact
    assert "MutationObserver" in source
    assert "removeEmptyGroups" not in source
    assert '".custom-actions > button,.custom-actions > a"' in source
    assert 'ASYNC_ACTION_GROUPS = new Set(["صالة الإنتاج"])' in source


def test_all_new_ux_layers_are_loaded_by_their_correct_owner():
    hooks = text(HOOKS)
    registry = text(REGISTRY)
    measurement = "door_cutting_order_measurement_actions_ux.js"
    secure_dxf = "secure_dxf_export.js"
    toolbar = "door_cutting_order_toolbar_stability_ux.js"

    assert "doctype_list_js = {" in hooks
    assert '"Door Cutting Order": "public/js/door_cutting_order/list_view/door_cutting_order_list.js"' in hooks
    assert measurement in hooks
    assert toolbar in hooks
    assert hooks.index(measurement) < hooks.index(toolbar)

    # Secure DXF export belongs only to an activated Plan workspace.
    assert secure_dxf not in hooks
    plan = registry.split("plan: Object.freeze({", 1)[1].split(
        "cost: Object.freeze({", 1
    )[0]
    assert secure_dxf in plan