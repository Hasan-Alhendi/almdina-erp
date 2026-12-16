"""Certify the actual PDF, including the painted logo and row geometry."""
from collections import Counter

import pymupdf
import pytest

from test_error_diagnostics_chromium import ROOT, browser, origin  # noqa: F401
from almdina_erp.almdina_erp.infrastructure.printing.measurements_print_document import (
    customer_invoice_print_html,
    measurements_print_html,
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
                "notes": ("Extra drawing detail " * 25)
                if index in (29, 31, 58, 59, 60, 61) else "",
            }
            for index in range(1, count + 1)
        ],
        "order_notes": "ORDER-NOTE-END",
    }


def measurement_indices(sheet, band):
    # Extract the numbered column by position, not mixed-direction text
    # order. A PDF engine may split a single RTL/LTR string into many spans.
    width_headers = sheet.search_for("Width")
    if not width_headers:
        return []
    width_header = width_headers[0]
    hashes = [
        word for word in sheet.get_text("words")
        if word[4] == "#" and abs(word[1] - width_header.y0) < 6
    ]
    assert len(hashes) == 1, "Missing or ambiguous repeated measurement header"
    column_x = (hashes[0][0] + hashes[0][2]) / 2
    next_headers = [
        word[1] for word in sheet.get_text("words")
        if word[4] == "#" and word[1] > width_header.y1 + 3
        and abs((word[0] + word[2]) / 2 - column_x) < 15
    ]
    bottom = min([band, *next_headers])
    result = []
    for word in sheet.get_text("words"):
        x0, y0, x1, y1, value = word[:5]
        if (value.isascii() and value.isdigit()
                and abs((x0 + x1) / 2 - column_x) < 8
                and y0 > width_header.y1 and y1 < bottom):
            result.append(int(value))
    return result


def assert_pdf_layout(data, count):
    found = []
    with pymupdf.open(stream=data, filetype="pdf") as pdf:
        assert len(pdf) >= (2 if count > 40 else 1)
        for sheet in pdf:
            band = sheet.rect.height - 15 * 72 / 25.4
            phone = sheet.search_for("0983876811")
            assert len(phone) == 1
            assert phone[0].y0 > band and phone[0].y1 < sheet.rect.height
            assert len(sheet.search_for("Horizon Tech")) == 1
            footer_text = sheet.get_text(
                clip=pymupdf.Rect(0, band, sheet.rect.width, sheet.rect.height)
            )
            assert "Issued via MASAR" not in footer_text and "Contact" not in footer_text
            assert any("\u0600" <= char <= "\u06ff" for char in footer_text)
            # Actual colored pixels in the left footer, not a URL or DOM presence.
            crop = pymupdf.Rect(17, band + 4, 88, sheet.rect.height - 7)
            pixels = sheet.get_pixmap(clip=crop, matrix=pymupdf.Matrix(2, 2), alpha=False).samples
            blue = sum(pixels[i] < 100 and pixels[i + 2] > 150
                       for i in range(0, len(pixels), 3))
            assert blue >= 20, "Missing approved blue MASAR logo"
            found.extend(measurement_indices(sheet, band))
        assert Counter(found) == Counter(range(1, count + 1))
        assert found == list(range(1, count + 1))


@pytest.mark.parametrize("count,mode", [
    (1, "measurements"), (61, "measurements"), (100, "measurements"), (61, "invoice")
])
@pytest.mark.parametrize("engine", ["frontend", "backend"])
def test_measurement_footer_has_its_own_page_region(browser, origin, count, mode, engine):
    page = browser.new_page()
    try:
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
            page.evaluate("""() => {
                window.__ = text => text;
                window.AlmdinaLocale = {currentLanguage: () => 'ar', direction: () => 'rtl'};
                window.frappe = {utils: {escape_html: value => {
                    const span = document.createElement('span');
                    span.textContent = value;
                    return span.innerHTML;
                }}, ui: {form: {on() {}}}};
            }""")
            for name in ("theme", "presenter"):
                page.add_script_tag(path=str(PRINT_JS / f"door_cutting_order_document_print_{name}.js"))
            markup = page.evaluate(
                "({order, mode}) => window.AlmdinaOrderDocumentPrint.html({doc: order}, mode, {})",
                {"order": order, "mode": mode},
            )
        # Abort all logo URL requests: the PDF must not depend on network or
        # on an asynchronous mutation of the document's styles.
        page.route("**/MASAR-print-horizontal.svg", lambda route: route.abort())
        page.set_content(markup, wait_until="networkidle")
        page.evaluate("document.fonts.ready")
        assert page.locator(".footer img").evaluate(
            "(image) => image.complete && image.naturalWidth > 0 && image.src.startsWith('data:')"
        )
        assert_pdf_layout(page.pdf(prefer_css_page_size=True, print_background=False), count)
    finally:
        page.close()
