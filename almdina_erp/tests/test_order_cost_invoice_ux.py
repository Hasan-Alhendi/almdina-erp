from pathlib import Path
import json


ROOT = Path(__file__).resolve().parents[1]
DOCTYPE = ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.json"
COST_PRESENTER = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_cost_presenter.js"
MULTI_EDGE_DOCUMENTS = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_multi_edge_documents_ux.js"
PRINT_PRESENTER = ROOT / "public" / "js" / "door_cutting_order" / "printing" / "door_cutting_order_document_print_presenter.js"
PRINT_THEME = ROOT / "public" / "js" / "door_cutting_order" / "printing" / "door_cutting_order_document_print_theme.js"
INVOICE_TOOLBAR = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_customer_invoice_toolbar_ux.js"
FINANCIAL_DOCUMENTS = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_financial_documents_ux.js"
HEADER_UX = ROOT / "public" / "js" / "door_cutting_order" / "responsive" / "door_cutting_order_header_ux.js"
PRESENTATION_CSS = ROOT / "public" / "css" / "door_cutting_order_form_presentation.css"
RESPONSIVE_CSS = ROOT / "public" / "css" / "door_cutting_order_responsive.css"
HOOKS = ROOT / "frontend_assets.py"
REGISTRY = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_workspace_asset_registry.js"


def _source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_primary_tabs_are_order_cutting_plan_then_order_cost():
    doc = json.loads(DOCTYPE.read_text(encoding="utf-8"))
    order = doc["field_order"].index("order_tab")
    plan = doc["field_order"].index("results_tab")
    cost = doc["field_order"].index("cost_tab")
    assert order < plan < cost
    fields = {row["fieldname"]: row for row in doc["fields"]}
    assert fields["cost_tab"]["fieldtype"] == "Tab Break"
    assert fields["order_cost_invoice_html"]["fieldtype"] == "HTML"
    assert doc["field_order"].index("board_rate_usd") > cost
    assert doc["field_order"].index("cutting_cost_per_board_usd") > cost
    assert doc["field_order"].index("board_rate_usd") < doc["field_order"].index("order_cost_invoice_html")


def test_primary_tab_bar_is_fixed_on_scroll_and_labels_are_arabic():
    src = HEADER_UX.read_text(encoding="utf-8")
    css = PRESENTATION_CSS.read_text(encoding="utf-8")
    assert ".dco-sticky-tabs" in css
    assert ".dco-sticky-tabs.dco-tabs-is-fixed" in css
    assert "position: fixed !important" in css
    assert 'order_tab: "Order"' in src
    assert 'results_tab: "Cutting Plan"' in src
    assert 'cost_tab: "Order Cost"' in src
    assert 'frm.set_df_property(fieldname, "label", label)' in src
    assert "width: 100%;" in css
    assert "max-width: var(--dco-tab-shell-max, 1440px);" in css
    assert "width: calc(100% - (2 * var(--dco-tab-content-gutter, 20px)))" not in css
    assert "margin: 0 auto var(--dco-section-stack-gap, 8px) !important" in css
    assert "z-index: 1020 !important" in css
    assert "body.modal-open .dco-operator-form .dco-sticky-tabs.dco-tabs-is-fixed" in css
    assert "const anchorRect = placeholder.getBoundingClientRect()" in src
    assert 'writePx(tabs.style, "left", quantizePx(anchorRect.left))' in src
    assert 'writePx(tabs.style, "width", quantizePx(anchorRect.width))' in src
    assert "--alm-primary" in css
    assert "--alm-on-primary" in css
    assert "border-bottom: none !important" in css
    # Fixed primary tabs keep the same card radius as the resting shell.
    fixed = css.split(".dco-operator-form .dco-sticky-tabs.dco-tabs-is-fixed {", 1)[1].split("}", 1)[0]
    assert "border-radius: var(--alm-radius-card, 16px) !important" in fixed
    assert "border-radius: 0" not in fixed
    assert "box-shadow: none" not in fixed
    assert "border: 1px solid var(--alm-card-border, #e4e8ee) !important" in fixed
    assert "var(--alm-canvas, #eef1f6)" in fixed
    assert "calc(-1 * var(--alm-radius-card, 16px)) 0 0 0" in fixed
    assert "var(--alm-radius-card, 16px) 0 0 0" in fixed
    # Outer non-sticky wrapper stays visually transparent around the sticky shell.
    assert "border-radius: 0 !important" in css
    assert "@media (min-width: 721px)" in css
    assert "function reconcileSearchPlacement" in _source(
        ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_toolbar_stability_ux.js"
    )
    assert ".standard-items-section" in css
    assert "flex-direction: column" in css
    assert '[data-dco-mobile-slot="primary"]' in css
    assert '[data-dco-mobile-slot="utility-notes"]' in css
    assert "search-bar[data-dco-mobile-slot=\"utility-search\"]" in css
    # The responsive shell owns this native-control token after the CSS split.
    assert "--control-bg" in _source(RESPONSIVE_CSS)
    assert "--alm-border" in _source(RESPONSIVE_CSS)
    assert "min-width: 0 !important" in css


def test_cost_measurements_are_compact_and_custom_edge_details_have_one_owner():
    cost = _source(COST_PRESENTER)
    edges = _source(MULTI_EDGE_DOCUMENTS)

    assert "Order measurement table" in cost
    assert "<th>طول القشاط (م)</th>" not in cost
    assert "<th>طول القشاط م</th>" not in cost
    assert 'htmlText("Edge type")' in cost
    assert '<th class="text-start">${htmlText("Notes")}</th><th>${htmlText("Edge type")}</th>' in cost

    # The focused edge-document presenter decorates only exceptional/custom
    # per-side edge choices; the cost presenter remains the table owner.
    assert 'translate("Custom edge banding")' in edges
    assert "customEdgeSummaryHtml(data[index].details)" in edges
    assert "dco-notes-col" in edges


def test_cost_measurements_table_shows_print_style_edge_dimension_marks():
    cost = _source(COST_PRESENTER)

    assert "function dimensionMark(value, states)" in cost
    assert '["width_top", "edge_width_top", "edge_width_top_type_override"]' in cost
    assert '["width_bottom", "edge_width_bottom", "edge_width_bottom_type_override"]' in cost
    assert '["long_right", "edge_long_right", "edge_long_right_type_override"]' in cost
    assert '["long_left", "edge_long_left", "edge_long_left_type_override"]' in cost
    assert 'dimensionMark(row.width, edgeLineStates(row.source, "width"))' in cost
    assert 'dimensionMark(row.length, edgeLineStates(row.source, "length"))' in cost
    assert "display.sideIsCustom(source, side)" in cost
    assert "dco-cost-dimension-edge-line" in cost
    assert ".slice(0, 2)" in cost
    assert 'class="dco-cost-dimension-lines dco-cost-dimension-lines-${safeCount}"' in cost
    assert ".dco-cost-dimension-lines-0{visibility:hidden}" in cost
    assert "dco-cost-dimension-rail" not in cost
    assert "is-spacer" not in cost
    assert "safeCount === 2" not in cost
    mark = cost.split("function dimensionMark(value, states)", 1)[1].split("function installStyles", 1)[0]
    assert mark.index("<b>${quantity(value)}</b>") < mark.index("dco-cost-dimension-lines")
    assert "dco-capability-cost-presenter-css-v9" in cost
    assert "dco-capability-cost-presenter-css-v8" in cost


def test_printed_width_and_length_keep_visual_edge_direction_marks():
    presenter = _source(PRINT_PRESENTER)
    theme = _source(PRINT_THEME)

    assert "function dimensionMark(value, states)" in presenter
    assert '["edge_width_top", "edge_width_top_type_override"]' in presenter
    assert '["edge_width_bottom", "edge_width_bottom_type_override"]' in presenter
    assert '["edge_long_right", "edge_long_right_type_override"]' in presenter
    assert '["edge_long_left", "edge_long_left_type_override"]' in presenter
    assert "edge_width_top_type_override" in presenter
    assert "edge_long_left_type_override" in presenter
    assert "dimensionMark(row.width, edgeLineStates(row.source, WIDTH_EDGE_FIELDS))" in presenter
    assert "dimensionMark(row.length, edgeLineStates(row.source, LENGTH_EDGE_FIELDS))" in presenter
    assert 'class="dimension-edge-line"' in presenter
    assert "is-custom-edge" in presenter
    assert ".dimension-edge-line" in theme
    assert ".dimension-edge-line.is-custom-edge{background:#2563eb}" in theme
    assert ".dimension-lines-0{visibility:hidden}" in theme


def test_edge_color_is_order_owned_and_customer_documents_show_it_once():
    order_doc = json.loads(DOCTYPE.read_text(encoding="utf-8"))
    fields = {row["fieldname"]: row for row in order_doc["fields"]}
    assert fields["edge_color"]["fieldtype"] == "Data"
    assert fields["edge_color"]["reqd"] == 1

    presenter = _source(PRINT_PRESENTER)
    cost = _source(COST_PRESENTER)
    assert presenter.count('productionLine(__("Edge color"), frm.doc.edge_color || __("Not specified"))') == 1
    line = presenter.split("function productionLine(label, value)", 1)[1].split("function sharedInfo", 1)[0]
    assert "${esc(label)}" in line
    assert "${esc(value)}" in line
    assert 'frm.doc.edge_color || __("Not specified")' in presenter
    assert "<b>لون القشاط</b>" not in presenter
    assert '<span class="label">إجمالي القشاط</span>' not in cost
    assert '<div><b>إجمالي القشاط</b>' not in cost


def test_customer_invoice_breaks_down_boards_cutting_and_edge_banding():
    src = _source(COST_PRESENTER)
    assert "MDF boards" in src
    assert "Board cutting and preparation" in src
    # Edge quotation rows use the type name directly (no "Edge banding — {0}" prefix).
    assert 'translate("Edge banding — {0}"' not in src
    assert "description: edgeName || translate(\"Edge banding — unspecified\")" in src
    assert "function invoiceLines(frm)" in src
    assert "function invoiceTotal(frm)" in src
    assert "boardCount * boardRate" in src
    assert "boardCount * cuttingRate" in src
    assert 'translate("Board")' in src
    assert "regularAreaRatio" not in src
    assert "حصة خام MDF" not in src
    assert "حصة قص وتجهيز" not in src
    assert "frm.doc.edge_cost_usd" in src


def test_invoice_has_secure_customer_action_and_shared_a4_print_layout():
    toolbar = _source(INVOICE_TOOLBAR)
    presenter = _source(PRINT_PRESENTER)
    theme = _source(PRINT_THEME)

    assert "Print customer invoice" in toolbar
    assert "Send the invoice on WhatsApp" in toolbar
    assert "Send the invoice to the customer?" in toolbar
    assert "dco-whatsapp-send-invoice" in toolbar
    assert 'can(frm, "print_customer_invoice")' in toolbar
    assert "@page{size:A4 portrait" in theme
    assert 'const invoice = mode === "invoice";' in presenter
    assert "measurementDocumentBodyWithPayload(frm, quotePayload, customerPhone)" in presenter
    assert '${invoice ? quoteDetailsHtml(quotePayload || {}) : ""}' in presenter
    assert "renderer.notesCell(row, notes" in presenter
    assert '${esc(__("Notes"))}' in presenter


def test_invoice_printing_uses_isolated_iframe_not_popup_window():
    presenter = _source(PRINT_PRESENTER)
    assert 'document.createElement("iframe")' in presenter
    assert "frame.srcdoc = html" in presenter
    assert "win.print()" in presenter
    assert 'win.addEventListener("afterprint", cleanup' in presenter
    assert "window.open(" not in presenter
    assert "اسمح بالنوافذ المنبثقة" not in presenter


def test_legacy_cost_invoice_is_deleted_and_secure_financial_layers_are_loaded():
    hooks = HOOKS.read_text(encoding="utf-8")
    registry = REGISTRY.read_text(encoding="utf-8")
    cost = registry.split("cost: Object.freeze({", 1)[1].split(
        "});\n\n    function descriptor", 1
    )[0]
    legacy_path = ROOT / "public" / "js" / "door_cutting_order_cost_invoice_ux.js"
    assert not legacy_path.exists()

    legacy = "door_cutting_order_cost_invoice_ux.js"
    presenter = "door_cutting_order_document_print_presenter.js"
    cost_permissions = "door_cutting_order_cost_permissions_ux.js"
    financial = "door_cutting_order_financial_documents_ux.js"
    toolbar = "door_cutting_order_customer_invoice_toolbar_ux.js"
    assert legacy not in hooks
    assert legacy not in registry

    # The unified customer print presenter stays eager because measurements also
    # use it. Cost-only financial surfaces are loaded together on Cost activation.
    assert presenter in hooks
    for script in (cost_permissions, financial, toolbar):
        assert script not in hooks
        assert script in cost
    assert cost.index(cost_permissions) < cost.index(financial) < cost.index(toolbar)

    # The financial layer delegates customer invoices to the canonical unified
    # document presenter instead of maintaining a second print renderer.
    financial_source = _source(FINANCIAL_DOCUMENTS)
    assert "presenter.printAuthorizedInvoice(frm, payload)" in financial_source
