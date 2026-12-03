from __future__ import annotations

import json

from almdina_erp.tests.frontend_boot_payload_measurement import (
    REDACTED_KEY,
    gzip_size,
    safe_key,
    split_html,
    summarize_docs,
    summarize_value,
    top_components,
    translation_stats,
    utf8_size,
)


def dumps(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), default=str)


def test_summary_reports_sizes_without_values_or_user_identifiers() -> None:
    payload = {
        "user_info": {"person@example.com": {"email": "person@example.com", "name": "Person"}},
        "__messages": {"Save": "حفظ", "Save Again": "Save Again"},
        "notes": [{"content": "private note"}],
        "module_sidebars": {"Almdina ERP": {"items": [{"label": "Orders"}], "padding": "x" * 5000}},
    }

    summary = summarize_value(payload, dumps)
    encoded = json.dumps(summary, ensure_ascii=False)

    assert "person@example.com" not in encoded
    assert "private note" not in encoded
    assert "حفظ" not in encoded
    assert summary["bytes"] == utf8_size(dumps(payload))
    containers = {child["key"]: child for child in summary["children"]}
    assert "children" not in containers["user_info"]
    assert "children" not in containers["__messages"]
    assert containers["module_sidebars"]["children"][0]["key"] == "Almdina ERP"


def test_translation_stats_count_identity_rows_without_copying_text() -> None:
    stats = translation_stats({"Save": "حفظ", "Desk": "Desk", "Empty": ""}, dumps)

    assert stats["keys"] == 3
    assert stats["identity_keys"] == 1
    assert stats["empty_values"] == 1
    assert stats["without_identity_bytes"] < stats["bytes"]
    assert "حفظ" not in json.dumps(stats)


def test_experimental_gzip_size_is_stable() -> None:
    import gzip

    payload = "حفظ".encode()

    assert gzip_size(payload) == len(gzip.compress(payload, mtime=0))


def test_safe_key_redacts_email_addresses() -> None:
    assert safe_key("module_sidebars") == "module_sidebars"
    assert safe_key("person@example.com") == REDACTED_KEY


def test_docs_are_grouped_by_doctype_without_document_names() -> None:
    docs = summarize_docs(
        [
            {"doctype": ":Company", "name": "Confidential Factory"},
            {"doctype": "DocType", "name": "Page"},
        ],
        dumps,
    )

    encoded = json.dumps(docs)
    assert "Confidential Factory" not in encoded
    assert {row["doctype"] for row in docs} == {":Company", "DocType"}


def test_html_split_separates_boot_from_markup_and_linked_assets() -> None:
    html = """
    <html><head>
      <style>.desk { color: red; }</style>
      <link rel="stylesheet" href="/assets/almdina_erp/css/app.css">
    </head><body>
      <script type="text/javascript">
        frappe.boot = {"label":"a;b","__messages":{"Save":"حفظ"}};
        frappe._messages = frappe.boot["__messages"];
      </script>
      <script type="text/javascript" src="/assets/frappe/dist/js/desk.bundle.js"></script>
    </body></html>
    """

    parts = split_html(html)
    assert parts["external_script_tags"] == 1
    assert parts["stylesheet_links"] == 1
    assert parts["inline_style_bytes"] > 0
    assert parts["boot_literal_bytes"] == utf8_size('{"label":"a;b","__messages":{"Save":"حفظ"}}')
    assert parts["inline_script_without_boot_bytes"] > 0
    assert parts["html_bytes"] == utf8_size(html)
    assert top_components(
        [{"key": "small", "bytes": 1}, {"key": "large", "bytes": 9}],
        limit=1,
    ) == [{"key": "large", "bytes": 9}]
