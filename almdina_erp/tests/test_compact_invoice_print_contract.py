from __future__ import annotations

import runpy
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
HOOKS_PATH = ROOT / "frontend_assets.py"
REGISTRY_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)
PRESENTER_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "printing"
    / "door_cutting_order_document_print_presenter.js"
)
THEME_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "printing"
    / "door_cutting_order_document_print_theme.js"
)
PLAN_RENDERER_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "cutting_plan"
    / "door_cutting_order_cutting_plan_renderer.js"
)
FINANCIAL_DOCUMENTS_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_financial_documents_ux.js"
)
SHAPE_PRINT_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "printing"
    / "door_cutting_order_shape_print.js"
)
COST_DOCUMENTS_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_multi_edge_documents_ux.js"
)


class TestCompactInvoicePrintContract(unittest.TestCase):
    def test_one_presenter_owns_both_customer_prints_with_shared_theme(self) -> None:
        hooks = runpy.run_path(str(HOOKS_PATH))
        scripts = hooks["door_cutting_order_form_bundle_sources"]
        registry = REGISTRY_PATH.read_text(encoding="utf-8")

        shape = scripts.index(
            "public/js/door_cutting_order/printing/door_cutting_order_shape_print.js"
        )
        theme = scripts.index(
            "public/js/door_cutting_order/printing/door_cutting_order_document_print_theme.js"
        )
        presenter = scripts.index(
            "public/js/door_cutting_order/printing/door_cutting_order_document_print_presenter.js"
        )

        self.assertLess(shape, theme)
        self.assertLess(theme, presenter)
        self.assertNotIn(
            "public/js/door_cutting_order/costing/door_cutting_order_multi_edge_documents_ux.js",
            scripts,
        )
        self.assertIn("door_cutting_order_multi_edge_documents_ux.js", registry)
        self.assertNotIn(
            "public/js/door_cutting_order_cost_invoice_ux.js",
            scripts,
        )
        self.assertNotIn(
            "public/js/door_cutting_order_measurement_print_presenter.js",
            scripts,
        )
        self.assertNotIn(
            "public/js/door_cutting_order_compact_invoice_print_presenter.js",
            scripts,
        )

    def test_rows_show_only_custom_edge_exceptions(self) -> None:
        source = PRESENTER_PATH.read_text(encoding="utf-8")

        self.assertIn("function customEdgeGroups", source)
        self.assertIn(".filter(detail => Boolean(detail.custom))", source)
        self.assertIn("function customEdgeDetailsHtml", source)
        self.assertIn('__("All around")', source)
        self.assertNotIn('return "على الداير"', source)
        self.assertIn('class="custom-edge-empty"', source)
        self.assertIn('__("No customization")', source)
        self.assertIn('__("Custom edge banding")', source)
        self.assertIn(
            'if (note.includes("من القشاط الافتراضي")) return ""',
            source,
        )
        self.assertNotIn("rate_usd_per_meter *", source)
        self.assertNotIn("width_cm *", source)

    def test_invoice_is_exact_measurement_document_plus_quote_at_the_end(self) -> None:
        presenter = PRESENTER_PATH.read_text(encoding="utf-8")
        financial = FINANCIAL_DOCUMENTS_PATH.read_text(encoding="utf-8")
        invoice_measurements = (
            "measurementDocumentBodyWithPayload(frm, quotePayload, customerPhone)"
        )
        regular_measurements = "measurementDocumentBody(frm, customerPhone)"
        quote = '${invoice ? quoteDetailsHtml(quotePayload || {}) : ""}'

        self.assertIn("function sharedHeader", presenter)
        self.assertIn("function sharedInfo", presenter)
        self.assertIn("function measurementTable", presenter)
        self.assertIn("function orderNotesHtml", presenter)
        self.assertIn("function measurementDocumentBody", presenter)
        self.assertIn("function quoteDetailsHtml", presenter)
        self.assertIn("function printAuthorizedInvoice", presenter)
        self.assertIn('theme.css("measurements", shapePrintCss(), __)', presenter)
        self.assertIn(invoice_measurements, presenter)
        self.assertIn(regular_measurements, presenter)
        self.assertIn(quote, presenter)
        self.assertLess(presenter.index(invoice_measurements), presenter.index(quote))
        self.assertNotIn("function invoiceSummary", presenter)
        self.assertNotIn("function invoiceLines(frm)", presenter)
        self.assertNotIn("function invoiceTotal(frm", presenter)

        self.assertIn("presenter.printAuthorizedInvoice(frm, payload)", financial)
        self.assertNotIn("function measurementsHtml", financial)
        self.assertNotIn("function invoiceLinesHtml", financial)
        self.assertIn(
            'throw new Error("Customer invoice layout belongs to AlmdinaOrderDocumentPrint")',
            financial,
        )

    def test_customer_phone_and_order_identity_are_owned_by_the_unified_print_presenter(self) -> None:
        presenter = PRESENTER_PATH.read_text(encoding="utf-8")
        theme = THEME_PATH.read_text(encoding="utf-8")
        phone_resolver = presenter.split(
            "async function resolveCustomerPhone", 1
        )[1].split("async function ensureProfiles", 1)[0]
        shared_info = presenter.split("function sharedInfo", 1)[1].split(
            "function measurementTableWithPayload", 1
        )[0]

        self.assertIn(
            'frappe.db.get_value("Customer", customer, "mobile_no")', phone_resolver
        )
        self.assertIn("catch (error)", phone_resolver)
        self.assertNotIn("order_notes", phone_resolver)
        self.assertIn("function customerPhoneIsCurrent", phone_resolver)
        self.assertEqual(presenter.count("resolveCustomerPhone(frm)"), 3)
        self.assertEqual(
            presenter.count("customerPhoneIsCurrent(frm, resolvedCustomer)"), 2
        )
        self.assertEqual(
            presenter.count("const customerPhone = resolvedCustomer.phone;"), 2
        )
        self.assertIn('__("Order measurements table")', presenter)
        self.assertIn('__("Customer invoice document")', presenter)
        self.assertIn("sharedHeader(frm, identity, mode)", presenter)
        self.assertIn("reference,", presenter)
        self.assertIn("date,", presenter)
        self.assertIn('class="shared-info-phone"', shared_info)
        self.assertIn('${esc(phone || "—")}', shared_info)
        self.assertIn('__("Cutting machine")', shared_info)
        self.assertIn("order_cutting_machine", shared_info)
        self.assertNotIn("<b>رقم الطلب</b>", shared_info)
        self.assertNotIn("<b>نوع القشاط</b>", shared_info)
        self.assertIn("frm.doc.board_length_cm", shared_info)
        self.assertIn("frm.doc.board_width_cm", shared_info)
        self.assertIn("frm.doc.default_edge_type", shared_info)
        self.assertIn(
            'productionLine(__("Edge type"), defaultEdgeType || "—")',
            shared_info,
        )
        self.assertLess(
            shared_info.index('__("Edge type")'),
            shared_info.index('__("Edge color")'),
        )
        self.assertLess(
            shared_info.index('__("Edge color")'),
            shared_info.index('__("Cutting machine")'),
        )
        self.assertLess(
            shared_info.index('__("Cutting machine")'),
            shared_info.index('__("Door count")'),
        )
        self.assertNotIn("shared-info-line-span", presenter)
        self.assertNotIn('__("Default type")', shared_info)
        self.assertIn('__("Board specifications")', shared_info)
        self.assertIn('__("Board size")', shared_info)
        self.assertNotIn('__("Manufacturing information")', shared_info)
        self.assertIn('__("cm")', shared_info)
        self.assertIn("×", shared_info)
        self.assertNotIn("full_board_length_mm", shared_info)
        self.assertNotIn("usable_board", shared_info)
        self.assertIn('class="dco-unified-print-reference"', theme)
        self.assertIn('class="dco-unified-print-date"', theme)

    def test_factory_header_has_one_markup_and_style_owner(self) -> None:
        theme = THEME_PATH.read_text(encoding="utf-8")
        presenter = PRESENTER_PATH.read_text(encoding="utf-8")
        financial = FINANCIAL_DOCUMENTS_PATH.read_text(encoding="utf-8")
        renderer = PLAN_RENDERER_PATH.read_text(encoding="utf-8")

        self.assertIn("function headerHtml", theme)
        self.assertIn("function headerCss", theme)
        self.assertIn('class="dco-unified-print-header"', theme)
        self.assertIn("dco-unified-print-factory-name", theme)
        self.assertIn("dco-unified-print-factory-description", theme)
        self.assertIn("dco-unified-print-factory-address", theme)
        self.assertIn("dco-unified-print-factory-contacts", theme)
        self.assertIn("headerHtml,", theme)
        self.assertIn("headerCss,", theme)

        self.assertIn("theme.headerHtml(printIdentity", presenter)
        self.assertIn("theme.headerHtml(printIdentity", financial)
        self.assertIn("return theme.headerHtml(identity, { title, meta, reference })", renderer)
        self.assertIn("return theme.fontCss() + theme.headerCss() + theme.footerCss()", renderer)
        self.assertIn("AlmdinaFactoryPrintIdentity", financial)
        self.assertIn("AlmdinaFactoryPrintIdentity", renderer)

        for consumer in (presenter, financial, renderer):
            self.assertNotIn("function factoryIdentityHtml", consumer)
            self.assertNotIn("function printFactoryIdentityHtml", consumer)
            self.assertNotIn("dco-print-factory-name", consumer)
            self.assertNotIn("print_factory_description ||", consumer)
            self.assertNotIn("print_factory_address ||", consumer)

    def test_print_theme_uses_readable_pt_scale_without_wasting_a4_space(self) -> None:
        source = THEME_PATH.read_text(encoding="utf-8")

        self.assertIn('@page{size:A4 portrait;margin:${pageMargin}}', source)
        self.assertIn('"6mm 6mm 15mm" : "7mm 7mm 15mm"', source)
        self.assertIn('@bottom-left', source)
        self.assertIn('@bottom-right', source)
        self.assertIn('.footer{position:static;', source)
        self.assertIn('.footer{margin-top:3mm}', source)
        self.assertNotIn('bottom:-12mm', source)
        self.assertIn(
            'const bodySize = measurements ? "8.1pt" : "8.5pt"', source
        )
        self.assertIn(
            'const tableSize = measurements ? "7.65pt" : "8.05pt"', source
        )
        self.assertIn(
            'const rowPadding = measurements ? "1.05mm 1.1mm"', source
        )
        self.assertIn(
            "grid-template-columns:repeat(4,minmax(0,1fr))",
            source,
        )
        self.assertIn("table-layout:fixed", source)
        self.assertIn("display:table-header-group", source)
        self.assertIn("break-inside:avoid", source)
        self.assertIn(
            'const sketchHeight = measurements ? "27mm" : "31mm"', source
        )
        self.assertIn(".dco-piece-sketch>svg", source)
        self.assertNotIn(".dco-piece-sketch svg", source)
        self.assertIn("${headerCss()}", source)
        self.assertNotIn("body{font-size:7.4px", source)

    def test_printed_drawing_notes_respect_font_size_and_have_no_box(self) -> None:
        source = SHAPE_PRINT_PATH.read_text(encoding="utf-8")

        self.assertIn("Math.max(24, Math.min(38, parsed))", source)
        self.assertIn("element.font_size || element.fontSize || 24", source)
        self.assertIn('data-dco-readable-note="1"', source)
        self.assertIn('paint-order="stroke"', source)
        self.assertIn('stroke="#fff"', source)
        self.assertNotIn('fill="#fff8c9"', source)
        self.assertIn("window.AlmdinaShapePrint = Object.freeze", source)

    def test_cost_screen_table_is_compact_responsive_and_custom_only(self) -> None:
        source = COST_DOCUMENTS_PATH.read_text(encoding="utf-8")

        self.assertIn("function customEdgeGroups", source)
        self.assertIn(".filter(detail => Boolean(detail.custom))", source)
        self.assertIn('translate("Custom edge banding")', source)
        self.assertIn("dco-custom-edge-chip", source)
        self.assertIn("dco-cost-table--enhanced", source)
        self.assertIn("@media(max-width:760px)", source)
        self.assertIn("data-label", source)
        self.assertIn('translate("A separate line for each edge type and its price — from the saved order cost")', source)
        self.assertNotIn("bindPrintInterception", source)
        self.assertNotIn("printMeasurementsHtml", source)
        self.assertNotIn("printInvoiceHtml", source)


if __name__ == "__main__":
    unittest.main()
