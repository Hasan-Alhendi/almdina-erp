"""Verify page-level print geometry against real Chromium PDF output."""
from collections import Counter
import re

import pymupdf
import pytest

from test_error_diagnostics_chromium import ROOT, browser, origin  # noqa: F401
from almdina_erp.almdina_erp.infrastructure.printing.measurements_print_document import (
    measurements_print_html,
)


PRINT_JS = ROOT / "almdina_erp/public/js/door_cutting_order/printing"
LABELS = {
    "Issued via MASAR — developed by Horizon Tech": "صادر عبر نظام مسار — من تطوير Horizon Tech",
    "Contact": "للتواصل",
}


def translate(message, replacements=None):
    text = LABELS.get(message, message)
    if replacements:
        text = text.replace("{0}", str(replacements[0]))
    return text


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
            # Verify the actual painted logo, not only the presence of its URL.
            crop = pymupdf.Rect(17, band + 4, 88, sheet.rect.height - 7)
            pixels = sheet.get_pixmap(clip=crop, alpha=False).samples
            assert any(value < 100 for value in pixels), "Missing footer logo"
            markers = re.findall(r"ROW-\d{3}", text)
            if markers:
                assert sheet.search_for("Width"), "Missing repeated table header"
            for marker in markers:
                boxes = sheet.search_for(marker)
                assert len(boxes) == 1 and boxes[0].y1 < band
        assert found == expected
        assert sum(len(sheet.search_for("ORDER-NOTE-END")) for sheet in pdf) == 1


@pytest.mark.parametrize("count", [1, 61, 100])
@pytest.mark.parametrize("engine", ["frontend", "backend"])
def test_measurement_footer_has_its_own_page_region(browser, origin, count, engine):
    page = browser.new_page()
    page.goto(origin)
    page.route("**/assets/almdina_erp/**", lambda route: route.fulfill(
        path=str(ROOT / "almdina_erp/public" /
                 route.request.url.split("/assets/almdina_erp/", 1)[1])
    ))
    order = order_fixture(count)
    if engine == "backend":
        markup = measurements_print_html(order, language="ar", translator=translate)
    else:
        page.evaluate("""labels => {
            window.__ = text => labels[text] || text;
            window.AlmdinaLocale = {currentLanguage: () => 'ar', direction: () => 'rtl'};
            window.frappe = {utils: {escape_html: value => {
                const span = document.createElement('span');
                span.textContent = value;
                return span.innerHTML;
            }}, ui: {form: {on() {}}}};
        }""", LABELS)
        for name in ("theme", "presenter"):
            page.add_script_tag(path=str(PRINT_JS / f"door_cutting_order_document_print_{name}.js"))
        markup = page.evaluate(
            "order => window.AlmdinaOrderDocumentPrint.html({doc: order}, 'measurements', {})",
            order,
        )
    page.set_content(markup, wait_until="networkidle")
    page.evaluate("document.fonts.ready")
    assert_pdf_layout(page.pdf(prefer_css_page_size=True, print_background=False), count)
    page.close()
