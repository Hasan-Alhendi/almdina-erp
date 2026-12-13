from __future__ import annotations

from almdina_erp.almdina_erp.domain.printing.factory_print_terms import (
    sanitize_factory_print_terms,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.domain.security.factory_settings import decide_settings_update
from almdina_erp.almdina_erp.infrastructure.printing.measurements_print_document import (
    customer_invoice_print_html,
    measurements_print_html,
)


def _translator(message: str) -> str:
    return message


def _order(piece_count: int = 1) -> dict:
    return {
        "name": "DCO-TERMS",
        "customer": "Customer",
        "order_date": "2026-12-03",
        "order_notes": "Keep the original order note",
        "pieces": [
            {
                "piece_type": "Regular",
                "width_cm": 40,
                "length_cm": 60,
                "qty": 1,
                "notes": f"piece {index}",
            }
            for index in range(piece_count)
        ],
    }


def _quote() -> dict:
    return {
        "lines": [
            {
                "description": "Board",
                "quantity": 1,
                "unit": "board",
                "rate_usd": 10,
                "amount_usd": 10,
            }
        ],
        "totals": [{"value_usd": 10}],
    }


TERMS = "<p><strong>تأكد من القياسات</strong></p><ol><li>التسليم</li></ol>"


def test_sanitizer_keeps_safe_formatting_and_drops_active_html() -> None:
    cleaned = sanitize_factory_print_terms(
        TERMS + '<script>alert(1)</script><p onclick="alert(1)">ok</p>'
        '<iframe src="https://evil.example"></iframe>'
        '<a href="javascript:alert(1)">link</a>'
    )
    assert "<strong>تأكد من القياسات</strong>" in cleaned
    assert "<ol><li>التسليم</li></ol>" in cleaned
    assert "<p>ok</p>" in cleaned
    assert "link" in cleaned
    assert "<script" not in cleaned
    assert "onclick" not in cleaned
    assert "<iframe" not in cleaned
    assert "javascript:" not in cleaned
    assert sanitize_factory_print_terms(cleaned) == cleaned


def test_empty_editor_html_does_not_count_as_terms() -> None:
    for value in ("", "   ", "<p></p>", "<p><br></p>", "<p>&nbsp;</p>", "<div></div>"):
        assert sanitize_factory_print_terms(value) == ""


def test_alignment_class_becomes_a_local_text_align_style() -> None:
    cleaned = sanitize_factory_print_terms('<p class="ql-align-right ql-syntax">نص</p>')
    assert cleaned == '<p style="text-align: right">نص</p>'
    styled = sanitize_factory_print_terms('<p style="position:fixed;text-align:left">نص</p>')
    assert "position" not in styled
    assert styled == '<p style="text-align: left">نص</p>'


COLORED_TERMS = (
    "<p>على المعمل أن يقدم ضمن هذا "
    '<span style="color: rgb(255, 0, 0);">الملف</span> '
    '<span style="color: rgb(0, 0, 255);">تفاصيل</span> '
    "الطلب بدون زيادة أو نقصان.</p>"
)


def test_editor_colors_and_combined_formatting_round_trip() -> None:
    cleaned = sanitize_factory_print_terms(
        COLORED_TERMS
        + '<span style="background-color: rgb(255, 243, 191); color: #111111">'
        + "<strong><em><u>مهم</u></em></strong></span>"
        + '<p class="ql-align-center ql-indent-1" style="direction: rtl">'
        + '<span style="font-size: 18px; font-weight: 700">عنوان</span></p>'
        + "<ol><li>أولاً</li></ol>"
        + '<h2>بند</h2>'
        + '<a href="javascript:alert(1)" onclick="alert(1)">رابط</a>'
        + '<a href="https://example.com/terms">آمن</a>'
        + "<table><tr><td>خلية</td></tr></table>"
        + '<span style="color: #ffffff">أبيض</span>'
        + '<span style="color: #ffffff; background-color: #111111">عكس</span>'
        + "<script>alert(1)</script>"
    )
    assert sanitize_factory_print_terms(cleaned) == cleaned
    assert 'style="color: #ff0000"' in cleaned
    assert 'style="color: #0000ff"' in cleaned
    assert 'style="color: #111111; background-color: #fff3bf"' in cleaned
    assert "<strong><em><u>مهم</u></em></strong>" in cleaned
    assert 'style="text-align: center; direction: rtl; padding-inline-start: 1.5em"' in cleaned
    assert 'style="font-size: 18px; font-weight: bold"' in cleaned
    assert "<ol><li>أولاً</li></ol>" in cleaned
    assert "<h2>بند</h2>" in cleaned
    assert "javascript:" not in cleaned
    assert "onclick" not in cleaned
    assert "<script" not in cleaned
    assert 'href="https://example.com/terms" rel="noopener noreferrer"' in cleaned
    assert "<table><tr><td>خلية</td></tr></table>" in cleaned
    assert "<span>أبيض</span>" in cleaned
    assert 'style="color: #ffffff; background-color: #111111"' in cleaned
    assert "<p><strong>تأكد من القياسات</strong></p><ol><li>التسليم</li></ol>" == sanitize_factory_print_terms(TERMS)


def test_print_identity_permission_gates_the_terms_field() -> None:
    denied = decide_settings_update(
        {Capability.EDIT_FACTORY_CUTTING_DEFAULTS},
        {"print_factory_terms_html": "<p>شروط</p>"},
    )
    allowed = decide_settings_update(
        {Capability.EDIT_FACTORY_PRINT_IDENTITY},
        {"print_factory_name": "المعمل", "print_factory_terms_html": "<p>شروط</p>"},
    )
    assert not denied.allowed
    assert denied.code == "missing_capability"
    assert allowed.allowed


def test_measurements_print_places_terms_once_after_the_table_and_notes() -> None:
    html = measurements_print_html(
        _order(40),
        identity={"print_factory_terms_html": TERMS + "<script>alert(1)</script>"},
        language="ar",
        translator=_translator,
    )
    assert html.count('class="factory-print-terms"') == 1
    assert html.index("Keep the original order note") < html.index('class="factory-print-terms"')
    assert html.index('class="factory-print-terms"') < html.index('class="footer"')
    footer = html.split('class="footer"', 1)[1]
    assert "صادر عبر نظام مسار — من تطوير Horizon Tech" in footer
    assert "0983876811" in footer
    assert "Factory Print Terms and Instructions" not in html
    assert 'class="factory-print-terms-title"' not in html
    assert "data:image/svg+xml;base64," in footer
    assert 'alt="MASAR"' in footer
    assert "Order number:" not in footer
    assert "Printed on:" not in footer
    assert 'class="dco-unified-print-reference"' in html
    assert "<strong>تأكد من القياسات</strong>" in html
    assert "<script" not in html
    assert html.count("<tr") >= 40
    terms_markup = html.split('class="factory-print-terms"', 1)[1].split("</section>", 1)[0]
    assert "position:fixed" not in terms_markup
    assert "position:static" in html.split(".footer{", 1)[1].split("}", 1)[0]
    assert "@bottom-right" in html
    assert "page-break-before:always" not in html.split("factory-print-terms", 1)[0][-200:]
    table_end = html.index("</table>")
    assert html.index('class="factory-print-terms"') > table_end
    terms_rule = html.split(".factory-print-terms{", 1)[1].split("}", 1)[0]
    assert "border:.7pt" not in terms_rule
    assert "border-radius:1.8mm" not in terms_rule
    assert "padding:2.2mm" not in terms_rule
    assert "background:#fff" not in terms_rule
    assert "margin-top:2.2mm" in terms_rule
    assert "border:0" in terms_rule
    assert "padding:0" in terms_rule
    body_rule = html.split(".factory-print-terms-body{", 1)[1].split("}", 1)[0]
    assert "color:#172033" in body_rule
    assert "print-color-adjust:exact" in body_rule


def test_blank_terms_leave_measurements_print_unchanged_in_structure() -> None:
    html = measurements_print_html(
        _order(),
        identity={"print_factory_terms_html": "<p><br></p>"},
        language="en",
        translator=_translator,
    )
    assert 'class="factory-print-terms"' not in html
    assert "Keep the original order note" in html
    assert 'class="footer"' in html


def test_customer_invoice_places_terms_after_the_total_and_not_inside_the_price_table() -> None:
    html = customer_invoice_print_html(
        _order(),
        _quote(),
        identity={"print_factory_terms_html": "<p>شروط التسليم</p>"},
        language="en",
        translator=_translator,
    )
    total_at = html.index("Final total")
    terms_at = html.index('class="factory-print-terms"')
    footer_at = html.index('class="footer"')
    assert total_at < terms_at < footer_at
    price_table = html.split('<table class="table invoice">', 1)[1].split("</table>", 1)[0]
    assert 'class="factory-print-terms"' not in price_table
    assert "شروط التسليم" not in price_table
    assert "$ 10.00" in html or "$ 10" in html
    colored = customer_invoice_print_html(
        _order(),
        _quote(),
        identity={"print_factory_terms_html": COLORED_TERMS},
        language="en",
        translator=_translator,
    )
    assert 'style="color: #ff0000"' in colored
    assert 'style="color: #0000ff"' in colored
    assert colored.index("Final total") < colored.index('class="factory-print-terms"')
    invoice_rule = colored.split(".factory-print-terms{", 1)[1].split("}", 1)[0]
    assert "border:0" in invoice_rule
    assert "border-radius:1.8mm" not in invoice_rule
    measurements = measurements_print_html(
        _order(),
        identity={"print_factory_terms_html": COLORED_TERMS + "<script>alert(1)</script>"},
        language="ar",
        translator=_translator,
    )
    assert 'style="color: #ff0000"' in measurements
    assert 'style="color: #0000ff"' in measurements
    assert "<script" not in measurements
    assert "data-theme" not in measurements.split("<style>", 1)[1].split("</style>", 1)[0]
