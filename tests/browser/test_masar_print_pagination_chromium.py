"""Verify page-level print geometry against real Chromium PDF output."""
from collections import Counter
import re

import pymupdf
import pytest

from test_error_diagnostics_chromium import ROOT, browser, origin  # noqa: F401
from almdina_erp.almdina_erp.infrastructure.printing.measurements_print_document import (
    measurements_print_html,
    customer_invoice_print_html,
)


PRINT_JS = ROOT / "almdina_erp/public/js/door_cutting_order/printing"
def order_fixture(count):
    return {
        "name": "PRINT-REGRESSION",
        "customer": "Test",
        "order_date": "2026-10-28",
        "pieces": [
            {
                "piece_type": "Regular",
                "width_cm": 35.4,
                "length_cm": 71,
                "qty": 2,
                "notes": f"ROW-{index:03d}" + (
                    "\n" + "\n".join(["Extra drawing detail"] * 8)
                    if index in (29, 31, 58, 59, 60, 61) else ""
                ),
            }
            for index in range(1, count + 1)
        ],
        "order_notes": "ORDER-NOTE-END",
    }


def assert_pdf_layout(data, count):
    expected = Counter(f"ROW-{index:03d}" for index in range(1, count + 1))
    found = Counter()
    with pymupdf.open(stream=data, filetype="pdf") as pdf:
        assert len(pdf) >= (2 if count > 40 else 1)
        for sheet in pdf:
            text = sheet.get_text()
            found.update(re.findall(r"ROW-\d{3}", text))
            band = sheet.rect.height - 15 * 72 / 25.4
            phone = sheet.search_for("0983876811")
            assert len(phone) == 1
            assert phone[0].y0 > band
            assert phone[0].y1 < sheet.rect.height
            assert len(sheet.search_for("Horizon Tech")) == 1
            footer_text = sheet.get_text(clip=pymupdf.Rect(0, band, sheet.rect.width, sheet.rect.height))
            assert "Issued via MASAR" not in footer_text and "Contact" not in footer_text
            assert any("\u0600" <= char <= "\u06ff" for char in footer_text)
            # Verify the actual painted logo, not only the presence of its URL.
            crop = pymupdf.Rect(17, band + 4, 88, sheet.rect.height - 7)
            pixels = sheet.get_pixmap(clip=crop, alpha=False).samples
            assert any(pixels[i] < 100 and pixels[i + 2] > 150
                       for i in range(0, len(pixels), 3)), "Missing blue MASAR logo"
            markers = re.findall(r"ROW-\d{3}", text)
            if markers:
                assert sheet.search_for("Width"), "Missing repeated table header"
            for marker in markers:
                boxes = sheet.search_for(marker)
                assert len(boxes) == 1 and boxes[0].y1 < band
        assert found == expected
        assert sum(len(sheet.search_for("ORDER-NOTE-END")) for sheet in pdf) == 1


@pytest.mark.parametrize("count,mode", [(1, "measurements"), (61, "measurements"), (100, "measurements"), (61, "invoice")])
@pytest.mark.parametrize("engine", ["frontend", "backend"])
def test_measurement_footer_has_its_own_page_region(browser, origin, count, mode, engine):
    page = browser.new_page()
    page.goto(origin)
    page.route("**/assets/almdina_erp/**", lambda route: route.fulfill(
        path=str(ROOT / "almdina_erp/public" /
                 route.request.url.split("/assets/almdina_erp/", 1)[1])
    ))
    order = order_fixture(count)
    if engine == "backend":
        builder = customer_invoice_print_html if mode == "invoice" else measurements_print_html
        markup = builder(order, language="ar", translator=lambda message, *_: message)
    else:
        page.evaluate("""labels => {
            window.__ = text => labels[text] || text;
            window.AlmdinaLocale = {currentLanguage: () => 'ar', direction: () => 'rtl'};
            window.frappe = {utils: {escape_html: value => {
                const span = document.createElement('span');
                span.textContent = value;
                return span.innerHTML;
            }}, ui: {form: {on() {}}}};
        }""", {})
        for name in ("theme", "presenter"):
            page.add_script_tag(path=str(PRINT_JS / f"door_cutting_order_document_print_{name}.js"))
        markup = page.evaluate(
            "({order, mode}) => window.AlmdinaOrderDocumentPrint.html({doc: order}, mode, {})",
            {"order": order, "mode": mode},
        )
    page.set_content(markup, wait_until="networkidle")
    if engine == "frontend":
        page.add_script_tag(path=str(PRINT_JS / "door_cutting_order_document_print_theme.js"))
        page.evaluate("window.AlmdinaOrderDocumentPrintTheme.preparePageFooter(document)")
    page.evaluate("document.fonts.ready")
    assert_pdf_layout(page.pdf(prefer_css_page_size=True, print_background=False), count)
    page.close()
