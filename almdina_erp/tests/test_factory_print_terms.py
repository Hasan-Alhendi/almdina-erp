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
    assert styled == "<p>نص</p>"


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
    assert "Issued via MASAR — developed by Horizon Tech" in footer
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
