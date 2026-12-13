from __future__ import annotations

from pathlib import Path
import unittest

from almdina_erp.almdina_erp.infrastructure.printing.measurements_print_document import (
    customer_invoice_print_html,
    document_locale,
    measurements_print_html,
    order_print_payload,
)


ROOT = Path(__file__).resolve().parents[1]
PRINT_DOCUMENT = (
    ROOT
    / "almdina_erp"
    / "infrastructure"
    / "printing"
    / "measurements_print_document.py"
)
ADAPTER = (
    ROOT
    / "almdina_erp"
    / "infrastructure"
    / "whatsapp"
    / "frappe_adapters.py"
)
PRESENTER = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "printing"
    / "door_cutting_order_document_print_presenter.js"
)


def _identity_translator(message: str, replacements=None) -> str:
    text = message
    if replacements:
        text = text.replace("{0}", str(replacements[0]))
    return text


_ARABIC_LABELS = {
    "Custom": "مخصص",
    "Add-ons": "إضافات",
    "Liner": "لاينر",
    "Back groove": "فرزة ظهر",
    "Order measurements table": "جدول قياسات الطلب",
    "Measurements table": "جدول القياسات",
    "Measurement details": "تفاصيل القياسات",
    "Board specifications": "مواصفات اللوح",
    "Board size": "قياس اللوح",
    "Customer name": "اسم الزبون",
    "Issued via MASAR — developed by Horizon Tech": "صادر عبر نظام مسار — من تطوير Horizon Tech",
    "Edge banding": "القشاط",
    "Contact": "للتواصل",
    "Exceptional customization": "تخصيص استثنائي",
    "Length": "الطول",
    "Width": "العرض",
    "cm": "سم",
    "Edge type": "نوع القشاط",
    "Corner": "الزاوية",
    "Remaining on width side": "المتبقي على ضلع العرض",
    "Remaining on length side": "المتبقي على ضلع الطول",
    "Top right": "أعلى اليمين",
    "Top left": "أعلى اليسار",
    "Bottom right": "أسفل اليمين",
    "Bottom left": "أسفل اليسار",
    "Glass Margin": "هامش البلور",
}


def _arabic_translator(message: str, replacements=None) -> str:
    text = _ARABIC_LABELS.get(message, message)
    if replacements:
        text = text.replace("{0}", str(replacements[0]))
    return text


def _sample_order() -> dict[str, object]:
    return {
        "name": "26-00089",
        "customer": "زبون <تجريبي>",
        "order_date": "2026-09-23",
        "board_description": "لوح أبيض",
        "board_length_cm": 244,
        "board_width_cm": 122.5,
        "edge_color": "أسود",
        "default_edge_type": "PVC 0.8",
        "order_cutting_machine": "CNC",
        "order_notes": "تسليم بعد الظهر",
        "pieces": [
            {
                "piece_type": "Special",
                "width_cm": 80,
                "length_cm": 210,
                "qty": 2,
                "notes": "مقبض",
                "edge_width_top": 1,
                "edge_width_top_type_override": "PVC 1mm",
                "extra_liner": 1,
                "special_shape_drawing_json": {
                    "schema": "almdina.special-shape-documentation",
                    "version": 1,
                    "canvas": {"widthMm": 800, "heightMm": 2100},
                    "elements": [
                        {
                            "type": "stroke",
                            "points": [{"xMm": 10, "yMm": 10}, {"xMm": 40, "yMm": 80}],
                            "style": {"color": "#1463e6"},
                        }
                    ],
                },
            }
        ],
    }


def _print_piece(piece: dict[str, object]) -> str:
    return measurements_print_html(
        {
            "name": "26-00090",
            "customer": "Tone",
            "default_edge_type": "PVC White",
            "pieces": [piece],
        },
        language="en",
        translator=_identity_translator,
    )


class MeasurementsPrintDocumentTests(unittest.TestCase):
    def test_dimension_lines_follow_explicit_edge_overrides(self) -> None:
        mixed = _print_piece({
            "width_cm": 88.5,
            "length_cm": 200,
            "qty": 1,
            "edge_width_top": 1,
            "edge_width_bottom": 1,
            "edge_width_bottom_type_override": "ABS Wood",
            "edge_long_right": 1,
            "edge_long_right_type_override": "PVC White",
            "edge_long_left": 1,
            "edge_long_left_type_override": "PVC White",
            "edge_width_top_type_override": "",
        })
        width = mixed.split('class="ltr">', 1)[1].split("</td>", 1)[0]
        length = mixed.split('class="ltr">', 2)[2].split("</td>", 1)[0]
        self.assertIn(">88.5<", width)
        self.assertIn(">200<", length)
        self.assertEqual(width.count("dimension-edge-line"), 2)
        self.assertEqual(length.count("dimension-edge-line"), 2)
        self.assertLess(
            width.index('class="dimension-edge-line"'),
            width.index("is-custom-edge"),
        )
        self.assertEqual(length.count("is-custom-edge"), 2)
        self.assertIn(".dimension-edge-line.is-custom-edge{background:#2563eb}", mixed)
        self.assertIn(
            ".dimension-edge-line{display:block;width:9mm;height:.55pt;border-radius:999px;background:#d00000;",
            mixed,
        )
        self.assertIn(".dimension b{font-size:9pt;font-weight:900}", mixed)
        default_rule = mixed.split(".dimension-edge-line{", 1)[1].split("}", 1)[0]
        self.assertNotIn("#172033", default_rule)
        self.assertIn("print-color-adjust:exact", mixed)
        self.assertIn("-webkit-print-color-adjust:exact", mixed)

        same_name = _print_piece({
            "width_cm": 40,
            "length_cm": 50,
            "edge_width_top": 1,
            "edge_width_top_type_override": "PVC White",
        })
        self.assertIn("is-custom-edge", same_name.split('class="ltr">', 1)[1].split("</td>", 1)[0])

        inactive = _print_piece({
            "width_cm": 40,
            "length_cm": 50,
            "edge_width_top": 0,
            "edge_width_top_type_override": "ABS Wood",
            "edge_width_bottom": 1,
        })
        inactive_width = inactive.split('class="ltr">', 1)[1].split("</td>", 1)[0]
        self.assertEqual(inactive_width.count("dimension-edge-line"), 1)
        self.assertNotIn("is-custom-edge", inactive_width)
        self.assertIn('class="dimension-edge-line"', inactive_width)

        none = _print_piece({"width_cm": 40, "length_cm": 50})
        none_width = none.split('class="ltr">', 1)[1].split("</td>", 1)[0]
        self.assertEqual(none_width.count("dimension-edge-line"), 0)
        self.assertIn("dimension-lines-0", none_width)

    def test_default_dimension_mark_reuses_plan_edge_red(self) -> None:
        edge_display = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "cutting_plan"
            / "door_cutting_order_edge_display.js"
        ).read_text(encoding="utf-8")
        theme = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "printing"
            / "door_cutting_order_document_print_theme.js"
        ).read_text(encoding="utf-8")
        source = PRINT_DOCUMENT.read_text(encoding="utf-8")

        self.assertIn('const EDGE_BAND_DEFAULT_COLOR = "#d00000"', edge_display)
        self.assertIn('DEFAULT_EDGE_MARK_COLOR = "#d00000"', source)
        self.assertIn("background:#d00000", source.split(".dimension-edge-line{", 1)[1].split("}", 1)[0])
        self.assertIn(".dimension-edge-line.is-custom-edge{background:#2563eb}", source)
        self.assertIn("window.AlmdinaEdgeDisplay.EDGE_BAND_DEFAULT_COLOR", theme)
        self.assertIn('|| "#d00000"', theme)
        self.assertIn(".dimension-edge-line.is-custom-edge{background:#2563eb}", theme)

    def test_html_matches_unified_measurements_print_markers(self) -> None:
        html = measurements_print_html(
            _sample_order(),
            identity={"print_factory_name": "مجمع المدينة المنورة التجاري"},
            customer_phone="0944123456",
            printed_on="2026-09-23 10:00:00",
            language="en",
            translator=_identity_translator,
        )

        self.assertIn("Order measurements table", html)
        self.assertIn("Measurement details", html)
        self.assertIn("shared-info-customer", html)
        self.assertIn("shared-info-board", html)
        self.assertIn("shared-info-production", html)
        self.assertIn(".dco-unified-print-reference{margin-top:.7mm;font-size:19pt;font-weight:700;line-height:1.05;letter-spacing:.1pt;color:#0062fc;", html)
        self.assertIn(".dco-unified-print-factory-name{font-size:14pt;font-weight:700;line-height:1.15;color:#0d223b}", html)
        self.assertIn(".dco-unified-print-document h1{margin:0;font-size:11pt;font-weight:700;line-height:1.15;letter-spacing:-.05pt;color:#0d223b}", html)
        self.assertIn(".dco-unified-print-brand{min-width:0;text-align:right;", html)
        self.assertIn(".dco-unified-print-document{min-width:0;text-align:left}", html)
        self.assertIn('lang="en"', html)
        self.assertIn('dir="ltr"', html)
        self.assertIn("direction:ltr", html)
        self.assertIn("26-00089", html)
        self.assertIn("shared-info-phone", html)
        self.assertIn("0944123456", html)
        self.assertIn("Cutting machine", html)
        self.assertIn("CNC", html)
        production = html.split('<div class="shared-info-production">', 1)[1].split('<div class="title">', 1)[0]
        self.assertLess(production.index("Edge type"), production.index("Edge color"))
        self.assertLess(production.index("Edge color"), production.index("Cutting machine"))
        self.assertLess(production.index("Cutting machine"), production.index("Door count"))
        self.assertIn("Board size", html)
        self.assertIn(".shared-info{grid-template-columns:repeat(4,minmax(0,1fr))", html)
        self.assertEqual(html.count('<div class="shared-info-production">'), 2)
        self.assertIn(".table th{background:#0d223b;color:#fff;", html)
        self.assertNotIn("shared-info-line-span", production)
        self.assertNotIn("Default type", production)
        self.assertIn("Custom edge banding", html)
        header = html.split("<thead>", 1)[1].split("</thead>", 1)[0]
        self.assertLess(header.index("Notes"), header.index("Custom edge banding"))
        self.assertIn(".measurements th:nth-child(6),.measurements td:nth-child(6){width:36%}", html)
        self.assertIn(".measurements th:nth-child(7),.measurements td:nth-child(7){width:28%}", html)
        first_row = html.split("<tbody>", 1)[1].split("</tr>", 1)[0]
        self.assertLess(first_row.index("notes-cell"), first_row.index("custom-edge-cell"))
        self.assertLess(first_row.index("مقبض"), first_row.index("PVC 1mm"))
        self.assertIn("PVC 1mm", html)
        self.assertIn("Add-ons: Liner", html)
        self.assertIn("مقبض", html)
        self.assertIn("تسليم بعد الظهر", html)
        self.assertIn("dco-piece-sketch", html)
        self.assertIn('class="ltr"', html)
        self.assertIn("زبون &lt;تجريبي&gt;", html)
        self.assertNotIn("زبون <تجريبي>", html)
        self.assertNotIn("quote-details", html)
        self.assertNotIn("Customer invoice document", html)
        self.assertNotIn("سعر الوحدة", html)
        self.assertNotIn("default_edge_type", html)
        self.assertNotIn("نوع القشاط", html)
        self.assertIn('class="shared-info-metric" dir="ltr">244</span>', html)
        self.assertIn('class="shared-info-metric" dir="ltr">122.5</span>', html)
        self.assertIn('class="shared-info-detail-value">PVC 0.8</span>', html)
        self.assertNotIn("244.000", html)
        self.assertNotIn("122.500", html)

    def test_long_measurements_document_keeps_a_single_flowing_header(self) -> None:
        order = _sample_order()
        order["pieces"] = [
            {
                "piece_type": "Regular",
                "width_cm": 40,
                "length_cm": 80,
                "qty": 1,
            }
            for _ in range(40)
        ]
        html = measurements_print_html(
            order,
            language="en",
            translator=_identity_translator,
        )
        self.assertEqual(html.count('class="dco-unified-print-header"'), 1)
        self.assertEqual(html.count('<table class="table measurements">'), 1)
        self.assertEqual(html.count("<tr"), 41)
        self.assertNotIn("page-break-before:always", html)
        self.assertIn("display:table-header-group", html)
        self.assertEqual(html.count('class="footer"'), 1)
        self.assertIn("0983876811", html)
        self.assertIn("Contact", html)
        self.assertNotIn("Order number:", html)
        self.assertNotIn("Printed on:", html)
        self.assertIn("@page{size:A4 portrait;margin:6mm 6mm 15mm}", html)
        footer_css = html.split(".footer{", 1)[1].split("}", 1)[0]
        self.assertIn("position:static", footer_css)
        self.assertNotIn("position:fixed", footer_css)
        self.assertIn("body{padding:0;", html)
        self.assertIn("@bottom-left", html)
        self.assertIn("@bottom-right", html)
        self.assertIn("@media print{.footer{display:none}}", html)
        self.assertIn("justify-content:space-between", footer_css)
        self.assertIn("Issued via MASAR — developed by Horizon Tech", html)
        self.assertIn('alt="MASAR"', html)
        self.assertIn("data:image/svg+xml;base64,", html)

    def test_selected_edge_without_override_is_not_custom(self) -> None:
        html = measurements_print_html(
            {
                "name": "26-00090",
                "default_edge_type": "Factory Band",
                "pieces": [
                    {
                        "piece_type": "Regular",
                        "width_cm": 40,
                        "length_cm": 80,
                        "qty": 1,
                        "edge_long_right": 1,
                        "edge_long_right_type_override": "",
                    }
                ],
            },
            language="en",
            translator=_identity_translator,
        )
        self.assertIn('class="custom-edge-empty"', html)
        self.assertNotIn('class="custom-edge-summary"', html)
        self.assertIn('class="shared-info-detail-value">Factory Band</span>', html)
        self.assertEqual(html.count("Factory Band"), 1)

    def test_board_metrics_and_default_edge_follow_stored_order_values(self) -> None:
        order = {
            "name": "26-00091",
            "board_description": "MDF أبيض عالي اللمعان سماكة 18 مم وجهين ميلامين مقاوم للرطوبة",
            "board_length_cm": 244.0,
            "board_width_cm": "122.500",
            "edge_color": "بيج",
            "default_edge_type": 'PVC <أبيض> & "مطبخ"',
            "full_board_length_mm": 3000,
            "full_board_width_mm": 1500,
            "usable_board_length_cm": 243,
            "usable_board_width_cm": 121,
            "pieces": [
                {
                    "piece_type": "Regular",
                    "width_cm": 33,
                    "length_cm": 44,
                    "qty": 1,
                    "edge_width_top": 1,
                    "edge_width_top_type_override": "ABS exception",
                }
            ],
        }

        def translating(message: str) -> str:
            if message == 'PVC <أبيض> & "مطبخ"':
                return "TRANSLATED EDGE"
            return message

        html = measurements_print_html(
            order,
            language="en",
            translator=translating,
        )
        self.assertIn('class="shared-info-metric" dir="ltr">244</span>', html)
        self.assertIn('class="shared-info-metric" dir="ltr">122.5</span>', html)
        self.assertNotIn("244.000", html)
        self.assertNotIn("122.500", html)
        self.assertNotIn("3000", html)
        self.assertNotIn("1500", html)
        self.assertNotIn(">243<", html)
        self.assertNotIn(">121<", html)
        self.assertIn("MDF أبيض عالي اللمعان سماكة 18 مم وجهين ميلامين مقاوم للرطوبة", html)
        self.assertIn('PVC &lt;أبيض&gt; &amp; &quot;مطبخ&quot;', html)
        self.assertNotIn("TRANSLATED EDGE", html)
        self.assertNotIn("<script>", html)
        self.assertIn("<b>ABS exception</b>", html)
        self.assertNotIn('class="shared-info-detail-value">ABS exception</span>', html)

    def test_absent_board_metrics_print_dashes_instead_of_zero(self) -> None:
        html = measurements_print_html(
            {
                "name": "OLD-1",
                "board_description": "لوح قديم",
                "edge_color": "بيج",
                "board_length_cm": None,
                "board_width_cm": " ",
                "default_edge_type": None,
                "full_board_length_mm": 2440,
                "pieces": [],
            },
            language="en",
            translator=_identity_translator,
        )
        self.assertEqual(html.count('class="shared-info-metric" dir="ltr">—</span>'), 2)
        self.assertIn('class="shared-info-detail-value">—</span>', html)
        self.assertNotIn('dir="ltr">0</span>', html)
        self.assertNotIn("2440", html)
        self.assertNotIn(">244<", html)
        self.assertNotIn(">122<", html)

        zero = measurements_print_html(
            {
                "name": "OLD-2",
                "board_length_cm": 0,
                "board_width_cm": 122,
                "pieces": [],
            },
            language="en",
            translator=_identity_translator,
        )
        self.assertIn('class="shared-info-metric" dir="ltr">0</span>', zero)
        self.assertIn('class="shared-info-metric" dir="ltr">122</span>', zero)

    def test_order_print_payload_carries_board_size_and_default_edge(self) -> None:
        payload = order_print_payload(
            {
                "name": "26-00092",
                "board_description": "لوح أبيض",
                "board_length_cm": 244,
                "board_width_cm": 122.5,
                "default_edge_type": "PVC 0.8",
                "full_board_length_mm": 2440,
                "full_board_width_mm": 1220,
                "usable_board_length_cm": 243,
                "pieces": [],
            }
        )
        self.assertEqual(payload["board_length_cm"], 244)
        self.assertEqual(payload["board_width_cm"], 122.5)
        self.assertEqual(payload["default_edge_type"], "PVC 0.8")
        self.assertNotIn("full_board_length_mm", payload)
        self.assertNotIn("full_board_width_mm", payload)
        self.assertNotIn("usable_board_length_cm", payload)

        printed = measurements_print_html(
            payload,
            language="en",
            translator=_identity_translator,
        )
        self.assertIn('dir="ltr">244</span>', printed)
        self.assertIn('dir="ltr">122.5</span>', printed)
        self.assertIn('class="shared-info-detail-value">PVC 0.8</span>', printed)

        missing = order_print_payload({"name": "26-00093", "pieces": []})
        self.assertIsNone(missing["board_length_cm"])
        self.assertIsNone(missing["board_width_cm"])
        self.assertIsNone(missing["default_edge_type"])
        blank = measurements_print_html(
            missing,
            language="en",
            translator=_identity_translator,
        )
        self.assertEqual(blank.count('class="shared-info-metric" dir="ltr">—</span>'), 2)
        self.assertIn('class="shared-info-detail-value">—</span>', blank)
        self.assertNotIn('dir="ltr">0</span>', blank)

    def test_payload_accepts_frappe_dict_attribute_access(self) -> None:
        class SoftDict(dict):
            def __getattr__(self, key):
                try:
                    return self[key]
                except KeyError:
                    return None

        payload = order_print_payload(
            SoftDict(
                name="26-00089",
                customer="زبون",
                pieces=[
                    SoftDict(
                        piece_type="Clipped Corner",
                        width_cm=80,
                        length_cm=210,
                        qty=1,
                        extra_liner=1,
                    )
                ],
            )
        )
        html = measurements_print_html(
            payload,
            language="en",
            translator=_identity_translator,
        )
        self.assertEqual(payload["name"], "26-00089")
        self.assertEqual(payload["pieces"][0]["extra_liner"], 1)
        self.assertIn("Add-ons: Liner", html)

    def test_builder_stays_frappe_free(self) -> None:
        source = PRINT_DOCUMENT.read_text(encoding="utf-8")
        self.assertNotIn("import frappe", source)
        self.assertNotIn("from frappe", source)

    def test_corner_outlines_print_from_stored_cuts_and_travel_in_the_payload(self) -> None:
        order = _sample_order()
        pieces = order["pieces"]
        assert isinstance(pieces, list)
        pieces.extend([
            {
                "name": "ROW-L",
                "piece_type": "L-Shaped Corner",
                "width_cm": 100,
                "length_cm": 200,
                "qty": 1,
                "notes": "ملاحظة L",
                "extra_liner": 1,
                "rotated": 1,
                "clipped_corner_position": "Top Right",
                "clipped_corner_width_cm": 30,
                "clipped_corner_length_cm": 40,
            },
            {
                "name": "ROW-CLIP",
                "piece_type": "Clipped Corner",
                "width_cm": 50,
                "length_cm": 80,
                "qty": 1,
                "notes": "",
                "clipped_corner_position": "Bottom Left",
                "clipped_corner_width_cm": 10,
                "clipped_corner_length_cm": 15,
            },
            {
                "name": "ROW-MISSING",
                "piece_type": "L-Shaped Corner",
                "width_cm": 90,
                "length_cm": 140,
                "qty": 1,
                "notes": "بدون قص",
                "clipped_corner_position": "Top Left",
            },
        ])
        payload = order_print_payload(order)
        corner = payload["pieces"][1]
        self.assertEqual(corner["clipped_corner_position"], "Top Right")
        self.assertEqual(corner["clipped_corner_width_cm"], 30)
        self.assertEqual(corner["clipped_corner_length_cm"], 40)
        html = measurements_print_html(
            payload,
            language="ar",
            translator=_arabic_translator,
        )
        self.assertIn("70.0,40.0", html)
        self.assertIn("100.0,40.0", html)
        self.assertIn("10.0,80.0", html)
        self.assertIn("0.0,65.0", html)
        self.assertIn('direction="ltr"', html)
        self.assertIn('dir="rtl"', html)
        self.assertIn("notes-with-drawing", html)
        self.assertIn("row-with-drawing", html)
        self.assertIn("ملاحظة L", html)
        self.assertIn("بدون قص", html)
        self.assertIn("Door piece drawing 2", html)
        self.assertIn("Door piece drawing 3", html)
        self.assertEqual(html.count("<polygon "), 2)
        self.assertNotIn("90.0,140.0", html)
        self.assertIn("<path ", html)
        self.assertLess(html.index("<path "), html.index("70.0,40.0"))
        self.assertIn("الزاوية:", html)
        self.assertNotIn("المتبقي على ضلع العرض:", html)
        self.assertIn('data-dco-remaining-axis="width"', html)
        self.assertIn(">70 سم<", html)
        self.assertIn(">160 سم<", html)
        self.assertIn("أعلى اليمين", html)
        self.assertIn("أسفل اليسار", html)
        self.assertIn(">40 سم<", html)
        self.assertIn(">65 سم<", html)
        self.assertIn("بدون قص", html)
        self.assertIn("أعلى اليسار", html)
        missing_block = html.split("بدون قص", 1)[1]
        self.assertNotIn("المتبقي على ضلع العرض", missing_block.split("</tr>", 1)[0])

    def test_type_setup_measurements_print_remaining_glass_and_payload_fields(self) -> None:
        order = _sample_order()
        pieces = order["pieces"]
        assert isinstance(pieces, list)
        pieces.extend(
            [
                {
                    "name": "ROW-55",
                    "piece_type": "Clipped Corner",
                    "width_cm": 55,
                    "length_cm": 55,
                    "qty": 1,
                    "notes": "مثال 55",
                    "clipped_corner_position": "Top Right",
                    "clipped_corner_width_cm": 11,
                    "clipped_corner_length_cm": 11,
                    "edge_width_top": 1,
                    "edge_long_right": 1,
                    "edge_break_only": 1,
                },
                {
                    "name": "ROW-AXES",
                    "piece_type": "L-Shaped Corner",
                    "width_cm": 80,
                    "length_cm": 120,
                    "qty": 1,
                    "notes": "",
                    "clipped_corner_position": "Bottom Left",
                    "clipped_corner_width_cm": 15.5,
                    "clipped_corner_length_cm": 40,
                    "edge_break": 1,
                },
                {
                    "name": "ROW-GLASS",
                    "piece_type": "Glass",
                    "width_cm": 60,
                    "length_cm": 90,
                    "qty": 1,
                    "notes": "بلور",
                    "glass_margin_mm": 20,
                },
                {
                    "name": "ROW-GLASS-EMPTY",
                    "piece_type": "Glass",
                    "width_cm": 50,
                    "length_cm": 70,
                    "qty": 1,
                    "notes": "بلا هامش",
                },
            ]
        )
        payload = order_print_payload(order)
        glass = payload["pieces"][3]
        self.assertEqual(glass["glass_margin_mm"], 20)
        self.assertEqual(payload["pieces"][1]["clipped_corner_width_cm"], 11)
        self.assertEqual(payload["pieces"][1]["edge_break_only"], 1)
        self.assertEqual(payload["pieces"][2]["edge_break"], 1)
        html = measurements_print_html(
            payload,
            language="ar",
            translator=_arabic_translator,
        )
        self.assertEqual(html.count('data-dco-remaining-axis="width"'), 2)
        self.assertIn(">44 سم<", html)
        self.assertEqual(html.count(">44 سم<"), 2)
        self.assertNotIn(">11 سم<", html)
        self.assertNotIn("المتبقي على ضلع العرض:", html)
        self.assertIn(">64.5 سم<", html)
        self.assertIn(">80 سم<", html)
        self.assertIn('stroke="#d00000"', html)
        self.assertIn('data-dco-edge="breakOnly"', html)
        self.assertIn('data-dco-edge="break"', html)
        width_label = html.split('data-dco-remaining-axis="width"', 1)[1].split(">", 1)[0]
        self.assertIn('y="', width_label)
        first_width_y = float(width_label.split('y="', 1)[1].split('"', 1)[0])
        self.assertLess(first_width_y, 5.0, "Top Right remaining width sits near the top edge")
        self.assertIn("هامش البلور:", html)
        self.assertIn('dir="ltr">2 سم</b>', html)
        self.assertIn("بلور", html)
        self.assertIn("بلا هامش", html)
        empty_glass = html.split("بلا هامش", 1)[1].split("</tr>", 1)[0]
        self.assertNotIn("هامش البلور", empty_glass)
        english = measurements_print_html(
            payload,
            language="en",
            translator=_identity_translator,
        )
        self.assertIn('data-dco-remaining-axis="width"', english)
        self.assertIn(">44 cm<", english)
        self.assertNotIn("Remaining on width side:", english)
        self.assertIn("Glass Margin:", english)
        self.assertIn('dir="ltr">2 cm</b>', english)
        self.assertIn("Bottom left", english)

    def test_whatsapp_adapter_uses_unified_html_not_print_format(self) -> None:
        adapter = ADAPTER.read_text(encoding="utf-8")
        presenter = PRESENTER.read_text(encoding="utf-8")
        self.assertIn("measurements_print_html", adapter)
        self.assertIn("order_print_payload", adapter)
        self.assertIn("html_to_pdf_bytes", adapter)
        self.assertIn("customer_invoice_print_html", adapter)
        self.assertIn("FrappeInvoicePdfAdapter", adapter)
        self.assertNotIn("get_print", adapter)
        self.assertNotIn("Door Cutting Measurements", adapter)
        self.assertIn('__("Order measurements table")', presenter)
        self.assertIn('__("Customer invoice document")', presenter)
        self.assertIn('__("Cutting machine")', presenter)
        self.assertIn("shared-info-phone", presenter)
        self.assertIn("translator=frappe._", adapter)
        self.assertIn('language=getattr(frappe.local, "lang", None) or "ar"', adapter)

    def test_missing_language_or_translator_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "print_language_required"):
            measurements_print_html(_sample_order(), translator=_identity_translator)
        with self.assertRaisesRegex(ValueError, "print_translator_required"):
            measurements_print_html(_sample_order(), language="ar")
        with self.assertRaisesRegex(ValueError, "print_translator_required"):
            customer_invoice_print_html(_sample_order(), language="en")

    def test_print_direction_follows_language_and_measurements_stay_ltr(self) -> None:
        arabic = measurements_print_html(
            _sample_order(),
            language="ar",
            translator=_arabic_translator,
        )
        self.assertIn('lang="ar"', arabic)
        self.assertIn('dir="rtl"', arabic)
        self.assertIn("جدول قياسات الطلب", arabic)
        self.assertIn("إضافات: لاينر", arabic)
        self.assertIn("مقبض", arabic)
        self.assertNotIn("<em>Custom</em>", arabic)
        self.assertIn('class="ltr"', arabic)
        self.assertIn("تفاصيل القياسات", arabic)
        self.assertIn("مواصفات اللوح", arabic)
        self.assertIn('class="shared-info-detail-label">نوع القشاط</span>', arabic)
        self.assertIn("قياس اللوح", arabic)
        self.assertIn("اسم الزبون", arabic)
        self.assertNotIn("معلومات التصنيع", arabic)
        self.assertIn(">سم</span>", arabic)
        self.assertIn(">×</span>", arabic)
        self.assertIn("نوع القشاط", arabic)
        self.assertNotIn("النوع الافتراضي", arabic)
        self.assertIn("للتواصل", arabic)
        self.assertIn("0983876811", arabic)
        self.assertIn('dir="ltr">244</span>', arabic)
        self.assertIn('dir="ltr">122.5</span>', arabic)
        self.assertIn("PVC 0.8", arabic)
        self.assertIn("لوح أبيض", arabic)

        def french(message: str) -> str:
            if message == "Order measurements table":
                return "Table des mesures"
            return message

        translated = measurements_print_html(
            _sample_order(),
            language="fr",
            translator=french,
        )
        self.assertIn('lang="fr"', translated)
        self.assertIn('dir="ltr"', translated)
        self.assertIn("direction:ltr", translated)
        self.assertIn("Table des mesures", translated)
        self.assertIn("80", translated)
        self.assertIn("210", translated)
        self.assertIn('class="ltr"', translated)

    def test_locale_keeps_official_codes_and_rtl_bases(self) -> None:
        self.assertEqual(document_locale("ar"), ("ar", "rtl"))
        self.assertEqual(document_locale("fa"), ("fa", "rtl"))
        self.assertEqual(document_locale("he"), ("he", "rtl"))
        self.assertEqual(document_locale("ps"), ("ps", "rtl"))
        self.assertEqual(document_locale("FA"), ("FA", "rtl"))
        self.assertEqual(document_locale("fr"), ("fr", "ltr"))
        self.assertEqual(document_locale("pt-BR"), ("pt-BR", "ltr"))
        self.assertEqual(document_locale("pt_BR"), ("pt-BR", "ltr"))
        self.assertEqual(document_locale("zh-TW"), ("zh-TW", "ltr"))
        portuguese = measurements_print_html(
            _sample_order(),
            language="pt-BR",
            translator=_identity_translator,
        )
        self.assertIn('lang="pt-BR"', portuguese)
        self.assertIn('dir="ltr"', portuguese)
        self.assertIn("مقبض", portuguese)
        self.assertIn("زبون &lt;تجريبي&gt;", portuguese)

    def test_third_language_translates_custom_and_keeps_user_text(self) -> None:
        order = _sample_order()
        order["pieces"][0]["extra_back_groove"] = 1
        order["pieces"][0]["edge_width_bottom"] = 1
        order["pieces"][0]["edge_width_bottom_type_override"] = "PVC 1mm"

        def third(message: str) -> str:
            return {
                "Custom": "Sur mesure",
                "Door piece drawing {0}": "Dessin {0}",
                "Add-ons": "Options",
                "Liner": "Doublure",
                "Back groove": "Rainure",
                "Top width edge": "Bord haut",
                "Bottom width edge": "Bord bas",
            }.get(message, message)

        html = measurements_print_html(order, language="fr", translator=third)
        self.assertIn('lang="fr"', html)
        self.assertIn('dir="ltr"', html)
        self.assertIn("direction:ltr", html)
        self.assertIn("<em>Sur mesure</em>", html)
        self.assertIn("Dessin 1", html)
        self.assertIn("Options: Doublure, Rainure", html)
        self.assertIn("Bord haut, Bord bas", html)
        self.assertIn("مقبض", html)
        self.assertIn("تسليم بعد الظهر", html)
        self.assertIn("PVC 1mm", html)
        self.assertIn('class="ltr"', html)
        self.assertNotIn("مخصص", html)
        self.assertNotIn("رسمة الدرفة", html)
        self.assertNotIn("،", html)

        arabic = measurements_print_html(
            order,
            language="ar",
            translator=_arabic_translator,
        )
        self.assertIn('lang="ar"', arabic)
        self.assertIn('dir="rtl"', arabic)
        self.assertIn("<em>مخصص</em>", arabic)
        self.assertIn("إضافات: لاينر، فرزة ظهر", arabic)
        self.assertIn("مقبض", arabic)
        self.assertIn("PVC 1mm", arabic)
        self.assertNotIn("<em>Custom</em>", arabic)


class CustomerInvoicePrintDocumentTests(unittest.TestCase):
    def test_html_appends_authorized_quote_to_measurements_document(self) -> None:
        html = customer_invoice_print_html(
            _sample_order(),
            {
                "kind": "customer_invoice",
                "lines": [
                    {
                        "type": "material",
                        "description": "ألواح MDF — لوح أبيض",
                        "quantity": 2,
                        "unit": "لوح",
                        "rate_usd": 12.5,
                        "amount_usd": 25,
                        "note": "ملاحظة السعر",
                    },
                    {
                        "type": "edge",
                        "description": "PVC 1mm",
                        "quantity": 1,
                        "unit": "m",
                        "rate_usd": 1,
                        "amount_usd": 1,
                        "note": "يتضمن أطرافًا مخصصة",
                    },
                    {
                        "type": "edge",
                        "description": "Default edge",
                        "quantity": 1,
                        "unit": "m",
                        "rate_usd": 1,
                        "amount_usd": 1,
                        "note": "من القشاط الافتراضي",
                    },
                ],
                "totals": [{"label": "الإجمالي النهائي", "value_usd": 25}],
            },
            identity={"print_factory_name": "مجمع المدينة المنورة التجاري"},
            customer_phone="0944123456",
            printed_on="2026-09-23 10:00:00",
            language="en",
            translator=_identity_translator,
        )
        self.assertIn("Customer invoice for order", html)
        self.assertIn("Customer invoice document", html)
        self.assertNotIn("Order measurements table", html)
        self.assertIn("Measurement details", html)
        self.assertIn("quote-details", html)
        self.assertIn("Cost details", html)
        self.assertIn("ألواح MDF — لوح أبيض", html)
        self.assertIn("ملاحظة السعر", html)
        self.assertIn("Exceptional customization", html)
        self.assertNotIn("يتضمن أطرافًا مخصصة", html)
        self.assertNotIn("من القشاط الافتراضي", html)
        self.assertIn("Unit price $", html)
        self.assertIn("25.00", html)
        self.assertIn("0944123456", html)
        self.assertIn('dir="ltr">244</span>', html)
        self.assertIn('dir="ltr">122.5</span>', html)
        self.assertIn('class="shared-info-detail-value">PVC 0.8</span>', html)
        self.assertIn("quote-details", html)
        self.assertNotIn("cost_breakdown", html)
        self.assertNotIn("special_prices", html)
        self.assertNotIn("زبون <تجريبي>", html)

    def test_invoice_builder_stays_frappe_free(self) -> None:
        source = PRINT_DOCUMENT.read_text(encoding="utf-8")
        self.assertIn("def customer_invoice_print_html", source)
        self.assertNotIn("import frappe", source)


if __name__ == "__main__":
    unittest.main()
