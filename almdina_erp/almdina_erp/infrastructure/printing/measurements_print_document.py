from __future__ import annotations

import json
from base64 import b64encode
from functools import lru_cache
from pathlib import Path
from collections.abc import Mapping, Sequence
from html import escape
from typing import Any

from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
    printable_corner_edge_paths_cm,
    printable_corner_outline_cm,
    printable_remaining_dimension_anchors_cm,
)
from almdina_erp.almdina_erp.domain.printing.factory_print_terms import (
    sanitize_factory_print_terms,
)


DOCUMENTATION_SCHEMA = "almdina.special-shape-documentation"
DRAWING_VERSION = 1
# Same base languages as frappe.utils.jinja_globals.is_rtl. Kept local so this
# builder can be tested without importing Frappe.
RTL_DOCUMENT_LANGUAGES = frozenset({"ar", "he", "fa", "ps"})
PIECE_TYPE_LABELS = {
    "Special": "Special door",
    "Clipped Corner": "Clipped corner",
    "L-Shaped Corner": "L-shaped corner",
    "Glass": "Glass door",
}
EXTRA_ADDONS = (
    ("extra_double", "Double Edge"),
    ("extra_full_door_double", "Full door double"),
    ("extra_liner", "Liner"),
    ("extra_back_groove", "Back groove"),
    ("extra_recessed_handle_cutout", "Recessed handle cutout"),
)
EDGE_SIDES = (
    ("edge_width_top", "edge_width_top_type_override", "Top width edge"),
    ("edge_width_bottom", "edge_width_bottom_type_override", "Bottom width edge"),
    ("edge_long_right", "edge_long_right_type_override", "Right length edge"),
    ("edge_long_left", "edge_long_left_type_override", "Left length edge"),
)
# Same red as AlmdinaEdgeDisplay.EDGE_BAND_DEFAULT_COLOR. This builder
# cannot import the browser display module, so the hex is locked by test.
DEFAULT_EDGE_MARK_COLOR = "#d00000"
PRINT_IDENTITY_DEFAULTS = {
    "print_factory_name": "مجمع المدينة المنورة التجاري",
    "print_factory_description": "الواح هايغلوس - فورميكا - cnc - ليزر - قشر",
    "print_factory_address": "دمشق - ببيلا - طريق السيدة زينب",
    "print_factory_contacts": "",
}

PRINT_ASSET_ROOT = Path(__file__).resolve().parents[3] / "public"
_PRINT_FONT_MANIFEST = json.loads(
    (PRINT_ASSET_ROOT / "fonts" / "masar-print" / "manifest.json").read_text(encoding="utf-8")
)
PRINT_FONT_SPECS = tuple(
    (item["family"], item["file"], item["weight"])
    for item in _PRINT_FONT_MANIFEST["faces"]
)
PRINT_FONT_STACK = str(_PRINT_FONT_MANIFEST["familyStack"])
PRINT_SVG_FONT_FAMILY = str(_PRINT_FONT_MANIFEST["svgFamily"])


@lru_cache(maxsize=1)
def _print_font_css() -> str:
    rules = []
    for family, filename, weight in PRINT_FONT_SPECS:
        path = PRINT_ASSET_ROOT / "fonts" / "masar-print" / filename
        if not path.is_file():
            continue
        data = b64encode(path.read_bytes()).decode("ascii")
        rules.append(
            f'@font-face{{font-family:"{family}";src:url("data:font/ttf;base64,{data}") '
            f'format("truetype");font-style:normal;font-weight:{weight}}}'
        )
    return "\n".join(rules)


@lru_cache(maxsize=1)
def _print_logo_source() -> str:
    path = PRINT_ASSET_ROOT / "images" / "masar" / "MASAR-print-horizontal.svg"
    if not path.is_file():
        return ""
    return "data:image/svg+xml;base64," + b64encode(path.read_bytes()).decode("ascii")


MEASUREMENTS_PRINT_CSS = """
/* Reserve a footer band on every page, including intermediate pages. */
@page{size:A4 portrait;margin:6mm 6mm 15mm}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff;color:#0d223b;direction:rtl;font-family:__PRINT_FONT_STACK__}
.ltr{direction:ltr;unicode-bidi:isolate;display:inline-block}
body{padding:0;font-size:8.1pt;line-height:1.28;-webkit-print-color-adjust:exact;print-color-adjust:exact;font-variant-numeric:tabular-nums}
.dco-unified-print-header{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(42mm,.62fr);align-items:start;gap:5mm;padding-bottom:1.5mm;margin-bottom:1.6mm;border-bottom:.9pt solid #0062fc}
.dco-unified-print-brand{min-width:0;text-align:right;line-height:1.25;overflow-wrap:anywhere}
.dco-unified-print-factory-name{font-size:14pt;font-weight:700;line-height:1.15;color:#0d223b}
.dco-unified-print-factory-description{margin-top:.55mm;font-size:6.8pt;font-weight:800;line-height:1.35;color:#394550}
.dco-unified-print-factory-address{margin-top:.42mm;font-size:6.35pt;font-weight:650;line-height:1.35;color:#5d6874}
.dco-unified-print-factory-contacts{display:flex;flex-wrap:wrap;gap:.4mm 2.3mm;margin-top:.45mm;font-size:6.1pt;font-weight:700;line-height:1.3;color:#4f5a65}
.dco-unified-print-factory-contacts span{white-space:nowrap}
.dco-unified-print-document{min-width:0;text-align:left}
.dco-unified-print-document h1{margin:0;font-size:11pt;font-weight:700;line-height:1.15;letter-spacing:-.05pt;color:#0d223b}
.dco-unified-print-reference{margin-top:.7mm;font-size:19pt;font-weight:700;line-height:1.05;letter-spacing:.1pt;color:#0062fc;direction:ltr;unicode-bidi:plaintext;overflow-wrap:anywhere}
.dco-unified-print-date{margin-top:.75mm;font-size:6.7pt;font-weight:750;line-height:1.35;color:#5d6874;direction:ltr;unicode-bidi:plaintext}
.dco-unified-print-meta{margin-top:.8mm;font-size:6.5pt;font-weight:700;line-height:1.4;color:#5d6874;overflow-wrap:anywhere}
.dco-unified-print-badge{display:inline-block;margin-top:1.2mm;padding:.8mm 1.6mm;border:.75pt solid #8c1d1d;border-radius:1.6mm;background:#fff0f0;color:#8c1d1d;font-size:6.3pt;font-weight:900;line-height:1.2}
.info{display:grid;gap:1.2mm;margin:0 0 2.2mm}
.shared-info{grid-template-columns:repeat(4,minmax(0,1fr));gap:0;border:.55pt solid #d3dce8;border-radius:1.3mm;background:#f2f5f9;overflow:hidden}
.financial-info{grid-template-columns:repeat(4,minmax(0,1fr));margin-top:1.2mm}
.info>div{min-width:0;padding:1.05mm 1.5mm;border:.55pt solid #e4e8ee;border-radius:1.5mm;background:#f4f6f8;line-height:1.25;overflow-wrap:anywhere}
.shared-info>div{display:grid;align-content:center;gap:.45mm;min-width:0;padding:1.1mm 1.5mm;border:0;border-radius:0;background:transparent;text-align:start}
.shared-info>div+div{border-inline-start:.55pt solid #d3dce8}
.info b{display:block;margin-bottom:.55mm;color:#64748b;font-size:6.5pt;font-weight:600}
.shared-info-line,.shared-info-phone,.shared-info-detail{display:block;min-width:0;color:#3d434b;font-size:7pt;font-weight:400;line-height:1.3;overflow-wrap:anywhere}
.shared-info-detail-label,.shared-info-phone-label{color:#64748b;font-size:6.5pt;font-weight:400}
.shared-info-detail-value,.shared-info-phone-value{font-weight:600;color:#0d223b}
.shared-info>div>:first-child .shared-info-detail-value{font-size:8pt;font-weight:700}
.shared-info-phone-value,.shared-info-metric,.shared-info-size-values{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
.shared-info-size-values{white-space:nowrap;font-weight:600;color:#0d223b}
.shared-info-detail-sep,.shared-info-detail-unit{white-space:nowrap}
.title{margin:1.4mm 0 1mm;padding-inline-start:1.6mm;border-inline-start:1.6pt solid #0062fc;font-size:10pt;font-weight:700;color:#0d223b}
.table{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed;border:0;border-radius:0;overflow:visible}
.table thead{display:table-header-group}
.table th,.table td{padding:1.05mm 1.1mm;text-align:center;vertical-align:middle;border-inline-start:.55pt solid #d3dce8;border-bottom:.55pt solid #d3dce8;line-height:1.2}
.table th:last-child,.table td:last-child{border-inline-end:.55pt solid #d3dce8}
.table thead th{border-top:.55pt solid #d3dce8}
.table th{background:#0d223b;color:#fff;font-size:7.15pt;font-weight:900;white-space:nowrap}
.table tr{break-inside:avoid;page-break-inside:avoid}
.right{text-align:right!important;white-space:normal}
.measurements{font-size:7.65pt}
.table tbody tr:nth-child(even){background:#f2f5f9}
.measurements th:nth-child(1),.measurements td:nth-child(1){width:4%}
.measurements th:nth-child(2),.measurements td:nth-child(2){width:8%}
.measurements th:nth-child(3),.measurements td:nth-child(3),.measurements th:nth-child(4),.measurements td:nth-child(4){width:9%}
.measurements th:nth-child(5),.measurements td:nth-child(5){width:6%}
.measurements th:nth-child(6),.measurements td:nth-child(6){width:36%}
.measurements th:nth-child(7),.measurements td:nth-child(7){width:28%}
.dimension{display:inline-flex;min-width:12mm;flex-direction:column;align-items:center;gap:.35mm;line-height:1}
.dimension b{font-size:9pt;font-weight:900}
.dimension-lines{display:flex;min-height:1.7mm;flex-direction:column;align-items:center;gap:.35mm}
.dimension-edge-line{display:block;width:9mm;height:.55pt;border-radius:999px;background:#d00000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.dimension-edge-line.is-custom-edge{background:#2563eb}
.dimension-lines-0{visibility:hidden}
.custom-edge-empty{display:block;min-height:2mm}
.custom-edge-summary{display:grid;gap:.8mm}
.custom-edge-line{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.25fr) auto;align-items:center;gap:1mm;padding:.8mm 1.1mm;border:.7pt solid #d7b54b;border-radius:1.6mm;background:#fff8df;text-align:right}
.custom-edge-line span{font-size:6.65pt;font-weight:800;color:#4c5258}
.custom-edge-line b{font-size:7.15pt;font-weight:900;overflow-wrap:anywhere}
.custom-edge-line em{padding:.25mm 1mm;border:.65pt solid currentColor;border-radius:999px;color:#805b00;font-size:5.9pt;font-style:normal;font-weight:900;white-space:nowrap}
.notes-cell{font-size:7.35pt;line-height:1.35}
.row-with-drawing td{padding-top:1.6mm;padding-bottom:1.6mm}
.order-note{margin-top:2.2mm;padding:1.7mm 2mm;border:.7pt solid #b9c0c7;border-radius:1.8mm;font-size:7.5pt;line-height:1.4}
.footer{position:static;display:flex;direction:ltr;justify-content:space-between;align-items:center;gap:3mm;margin:3mm 0 0;padding:1.2mm 0 2.4mm;border-top:.45pt solid #d3dce8;background:#fff;color:#64748b;font-size:7pt;font-weight:400;line-height:1.35;break-inside:avoid;page-break-inside:avoid}
.footer-copy{text-align:right;min-width:0;overflow-wrap:anywhere}
.footer-contact{display:block;color:inherit;font-size:7pt;font-weight:400}
.footer-contact-value{direction:ltr;unicode-bidi:isolate;font-variant-numeric:tabular-nums}
.developer-signature__logo{height:6mm;width:24mm;object-fit:contain;background:transparent;box-shadow:none}
.developer-signature__fallback{color:#0d223b;font-size:8pt;font-weight:700}
.invoice{font-size:8.05pt;break-inside:avoid;page-break-inside:avoid}
.invoice th,.invoice td{padding:1.4mm 1.5mm}
.invoice th:nth-child(1),.invoice td:nth-child(1){width:5%}
.invoice th:nth-child(2),.invoice td:nth-child(2){width:47%}
.invoice th:nth-child(3),.invoice td:nth-child(3){width:11%}
.invoice th:nth-child(4),.invoice td:nth-child(4){width:10%}
.invoice th:nth-child(5),.invoice td:nth-child(5),.invoice th:nth-child(6),.invoice td:nth-child(6){width:13.5%}
.invoice-description{line-height:1.32}
.line-note{display:block;margin-top:.65mm;color:#66717c;font-size:6.8pt;font-weight:500;line-height:1.3}
.total{display:flex;direction:rtl;justify-content:space-between;align-items:center;width:52%;margin:2.4mm auto 0 0;padding:2mm 2.5mm;border:0;border-radius:1.2mm;background:#0d223b;color:#fff;font-size:10pt;font-weight:700}
.total span:last-child{font-size:18pt;direction:ltr;unicode-bidi:isolate}
.dco-piece-notes{display:flex;flex-direction:column;gap:1.1mm;align-items:stretch;text-align:right}
.dco-piece-notes-text{white-space:pre-wrap;overflow-wrap:anywhere;font-size:7.6pt;font-weight:650;line-height:1.4}
.dco-piece-sketch{display:block;margin:0;padding:1mm 1.2mm .7mm;border:.7pt solid #aeb7bf;border-radius:1.8mm;background:#fff;break-inside:avoid}
.dco-piece-sketch>svg{display:block;width:100%;height:27mm;max-width:54mm;margin:0 auto;overflow:visible}
.dco-piece-sketch>svg.dco-corner-print-svg{height:34mm;max-width:62mm}
.dco-piece-sketch figcaption{margin-top:.5mm;color:#5e6974;font-size:6.7pt;font-weight:800;line-height:1.2;text-align:center}
.dco-piece-type-metrics{display:grid;gap:.2mm;margin:.7mm 0 0;padding:0;font-size:6.7pt;line-height:1.35;font-weight:650;color:#344054;break-inside:avoid;text-align:start}
.dco-piece-type-metrics b{font-weight:800;font-variant-numeric:tabular-nums}
.dco-piece-sketch em{display:block;margin-top:3px;color:#92400e;font-size:6px;font-style:normal;text-align:center}
.factory-print-terms{margin-top:2.2mm;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none;break-inside:auto;page-break-inside:auto}
.factory-print-terms-body{color:#172033;font-size:8pt;line-height:1.45;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.factory-print-terms-body p{margin:0 0 1mm}
.factory-print-terms-body p:last-child{margin-bottom:0}
.factory-print-terms-body h1,.factory-print-terms-body h2,.factory-print-terms-body h3,.factory-print-terms-body h4,.factory-print-terms-body h5,.factory-print-terms-body h6{margin:1mm 0 .4mm;color:inherit;font-weight:800;line-height:1.3}
.factory-print-terms-body h1{font-size:14pt}
.factory-print-terms-body h2{font-size:12pt}
.factory-print-terms-body h3{font-size:11pt}
.factory-print-terms-body h4,.factory-print-terms-body h5,.factory-print-terms-body h6{font-size:10pt}
.factory-print-terms-body ol,.factory-print-terms-body ul{margin:.4mm 0 1mm;padding-inline-start:5mm}
.factory-print-terms-body li{margin:0 0 .4mm}
.factory-print-terms-body strong,.factory-print-terms-body b{font-weight:800}
.factory-print-terms-body em,.factory-print-terms-body i{font-style:italic}
.factory-print-terms-body u{text-decoration:underline}
.factory-print-terms-body s,.factory-print-terms-body strike,.factory-print-terms-body del{text-decoration:line-through}
.factory-print-terms-body a{color:inherit;text-decoration:underline}
.factory-print-terms-body table{width:100%;border-collapse:collapse;margin:1mm 0}
.factory-print-terms-body th,.factory-print-terms-body td{border:.4pt solid #d5dbe1;padding:.6mm 1mm;vertical-align:top}
@media print{a{color:inherit;text-decoration:none}}
"""
MEASUREMENTS_PRINT_CSS = MEASUREMENTS_PRINT_CSS.replace(
    "__PRINT_FONT_STACK__", PRINT_FONT_STACK
).replace(
    "background:#d00000;-webkit-print-color-adjust:exact;print-color-adjust:exact",
    f"background:{DEFAULT_EDGE_MARK_COLOR};-webkit-print-color-adjust:exact;print-color-adjust:exact",
    1,
)


def _esc(value: object) -> str:
    return escape(str(value or ""), quote=True)


def _number(value: object) -> float:
    try:
        parsed = float(str(value or 0).replace(",", "."))
    except (TypeError, ValueError):
        return 0.0
    return parsed if parsed == parsed else 0.0


def _quantity(value: object) -> str:
    number = _number(value)
    text = f"{number:.3f}".rstrip("0").rstrip(".")
    return text or "0"


def _optional_quantity(value: object) -> str:
    """Print a stored measure. A missing measure stays an em dash, not zero."""
    if isinstance(value, bool) or value is None:
        return "—"
    if isinstance(value, str):
        raw = value.strip().replace(",", ".")
        if not raw:
            return "—"
    elif isinstance(value, (int, float)):
        raw = str(value)
    else:
        return "—"
    try:
        parsed = float(raw)
    except ValueError:
        return "—"
    if parsed != parsed or parsed in (float("inf"), float("-inf")):
        return "—"
    text = f"{parsed:.3f}".rstrip("0").rstrip(".")
    return text or "0"


def _truthy(value: object) -> bool:
    if value in (None, "", False):
        return False
    try:
        return float(value) != 0
    except (TypeError, ValueError):
        return bool(value)


def document_locale(language: str | None = None) -> tuple[str, str]:
    """Return ``(code, direction)`` for a supplied print language.

    The code keeps the caller's official spelling (``pt-BR``). Direction uses
    the base language, case-insensitively, and is RTL for ``ar``, ``he``,
    ``fa``, and ``ps``. A missing code maps to ``ar`` only inside this helper.
    HTML builders do not use that default.
    """
    code = str(language or "ar").strip().replace("_", "-") or "ar"
    base = code.lower().split("-", 1)[0]
    direction = "rtl" if base in RTL_DOCUMENT_LANGUAGES else "ltr"
    return code, direction


def _require_print_locale(language: str | None, translator: Any) -> tuple[str, str]:
    """Require the language that the labels will actually be written in.

    Message IDs are English. Frappe remains the only translation catalog, so
    this module does not embed an Arabic catalog and does not declare an
    Arabic document when the caller omitted a translator. Production passes the
    active language and ``frappe._``. Tests pass ``language="en"`` with an
    identity translator, or ``language="ar"`` with a translator that returns
    Arabic.
    """
    if not str(language or "").strip():
        raise ValueError("print_language_required")
    if not callable(translator):
        raise ValueError("print_translator_required")
    return document_locale(language)


def _label_separator(direction: str) -> str:
    return "، " if direction == "rtl" else ", "


def _label(message: str, translator: Any = None) -> str:
    if translator is None:
        return message
    return str(translator(message))


def _piece_type_label(value: object, translator: Any = None) -> str:
    key = str(value or "Regular").strip() or "Regular"
    return _label(PIECE_TYPE_LABELS.get(key, "Regular door"), translator)


def _qty(row: Mapping[str, Any]) -> int:
    return max(1, int(_number(row.get("qty")) or 1))


def _contact_lines(value: object) -> list[str]:
    return [line.strip() for line in str(value or "").splitlines() if line.strip()]


def _identity_value(identity: Mapping[str, Any], fieldname: str) -> str:
    stored = str(identity.get(fieldname) or "").strip()
    return stored or PRINT_IDENTITY_DEFAULTS[fieldname]


def _factory_terms_html(identity: Mapping[str, Any] | None, _translator: Any = None) -> str:
    cleaned = sanitize_factory_print_terms(
        (identity or {}).get("print_factory_terms_html")
    )
    if not cleaned:
        return ""
    return (
        '<section class="factory-print-terms">'
        f'<div class="factory-print-terms-body">{cleaned}</div>'
        "</section>"
    )


def _header_html(
    identity: Mapping[str, Any],
    *,
    reference: str,
    date: str,
    document_title: str,
    translator: Any = None,
) -> str:
    contacts = _contact_lines(_identity_value(identity, "print_factory_contacts"))
    contact_html = ""
    if contacts:
        contact_html = (
            '<div class="dco-unified-print-factory-contacts">'
            + "".join(f"<span>{_esc(line)}</span>" for line in contacts)
            + "</div>"
        )
    date_html = f'<div class="dco-unified-print-date">{_esc(date)}</div>' if date else ""
    return f"""<header class="dco-unified-print-header">
            <div class="dco-unified-print-brand">
                <div class="dco-unified-print-factory-name">{_esc(_identity_value(identity, "print_factory_name"))}</div>
                <div class="dco-unified-print-factory-description">{_esc(_identity_value(identity, "print_factory_description"))}</div>
                <div class="dco-unified-print-factory-address">{_esc(_identity_value(identity, "print_factory_address"))}</div>
                {contact_html}
            </div>
            <div class="dco-unified-print-document">
                <h1>{_esc(_label(document_title, translator))}</h1>
                <div class="dco-unified-print-reference">{_esc(reference)}</div>
                {date_html}
            </div>
        </header>"""


def _board_size_detail(order: Mapping[str, Any], translator: Any = None) -> str:
    length = _optional_quantity(order.get("board_length_cm"))
    width = _optional_quantity(order.get("board_width_cm"))
    return (
        '<span class="shared-info-detail">'
        f'<span class="shared-info-detail-label">{_esc(_label("Board size", translator))}</span>: '
        '<span class="shared-info-size-values" dir="ltr">'
        f'<span class="shared-info-metric" dir="ltr">{_esc(length)}</span> '
        '<span class="shared-info-detail-sep">×</span> '
        f'<span class="shared-info-metric" dir="ltr">{_esc(width)}</span> '
        f'<span class="shared-info-detail-unit">{_esc(_label("cm", translator))}</span>'
        "</span></span>"
    )


def _production_line(label: str, value: str) -> str:
    return (
        '<span class="shared-info-line">'
        f'<span class="shared-info-detail-label">{label}</span>: '
        f'<span class="shared-info-detail-value">{value}</span>'
        "</span>"
    )


def _shared_info(order: Mapping[str, Any], phone: str, translator: Any = None) -> str:
    pieces = order.get("pieces") or []
    door_count = sum(_qty(row) for row in pieces if isinstance(row, Mapping))
    edge_type = str(order.get("default_edge_type") or "").strip()
    machine = _esc(order.get("order_cutting_machine") or "—")
    edge_color = _esc(order.get("edge_color") or _label("Not specified", translator))
    return f"""<div class="info shared-info">
            <div class="shared-info-customer">
                {_production_line(_esc(_label("Customer name", translator)), _esc(order.get("customer") or "—"))}
                <span class="shared-info-phone"><span class="shared-info-phone-label">{_esc(_label("Phone", translator))}</span>: <span class="shared-info-phone-value" dir="ltr">{_esc(phone or "—")}</span></span>
            </div>
            <div class="shared-info-board">
                {_production_line(_esc(_label("Board specifications", translator)), _esc(order.get("board_description") or "—"))}
                {_board_size_detail(order, translator)}
            </div>
            <div class="shared-info-production">
                {_production_line(_esc(_label("Edge type", translator)), _esc(edge_type or "—"))}
                {_production_line(_esc(_label("Edge color", translator)), edge_color)}
            </div>
            <div class="shared-info-production">
                {_production_line(_esc(_label("Cutting machine", translator)), machine)}
                {_production_line(_esc(_label("Door count", translator)), _quantity(door_count))}
            </div>
        </div>"""


def _extra_addon_labels(row: Mapping[str, Any], translator: Any = None) -> list[str]:
    return [_label(label, translator) for fieldname, label in EXTRA_ADDONS if _truthy(row.get(fieldname))]


def _notes_text(row: Mapping[str, Any], translator: Any = None, *, direction: str = "rtl") -> str:
    addons = _extra_addon_labels(row, translator)
    summary = (
        f"{_label('Add-ons', translator)}: {_label_separator(direction).join(addons)}"
        if addons
        else ""
    )
    notes = str(row.get("notes") or "").strip()
    if summary and notes:
        return f"{summary} — {notes}"
    return summary or notes


def _custom_edge_groups(row: Mapping[str, Any], translator: Any = None) -> list[dict[str, Any]]:
    groups: dict[str, dict[str, Any]] = {}
    for selected_field, override_field, side_label in EDGE_SIDES:
        if not _truthy(row.get(selected_field)):
            continue
        override = str(row.get(override_field) or "").strip()
        if not override:
            continue
        group = groups.setdefault(override, {"type": override, "sides": []})
        group["sides"].append(_label(side_label, translator))
    return list(groups.values())


def _side_summary(
    group: Mapping[str, Any],
    custom_side_count: int,
    translator: Any = None,
    *,
    direction: str = "rtl",
) -> str:
    sides = list(group.get("sides") or [])
    if custom_side_count == 4 and len(sides) == 4:
        return _label("All around", translator)
    return _label_separator(direction).join(str(side) for side in sides)


def _custom_edge_html(row: Mapping[str, Any], translator: Any = None, *, direction: str = "rtl") -> str:
    groups = _custom_edge_groups(row, translator)
    if not groups:
        return f'<span class="custom-edge-empty" aria-label="{_esc(_label("No customization", translator))}"></span>'
    custom_side_count = sum(len(group["sides"]) for group in groups)
    lines = "".join(
        f"""<div class="custom-edge-line">
                <span>{_esc(_side_summary(group, custom_side_count, translator, direction=direction))}</span>
                <b>{_esc(group["type"])}</b>
                <em>{_esc(_label("Custom", translator))}</em>
            </div>"""
        for group in groups
    )
    return f'<div class="custom-edge-summary">{lines}</div>'


def _explicit_edge_override(value: object) -> bool:
    return bool(str(value or "").strip())


def _edge_line_states(row: Mapping[str, Any], fields: Sequence[tuple[str, str]]) -> list[str]:
    states: list[str] = []
    for selected_field, override_field in fields:
        if not _truthy(row.get(selected_field)):
            continue
        states.append("custom" if _explicit_edge_override(row.get(override_field)) else "default")
    return states[:2]


def _dimension_mark(value: object, states: Sequence[str]) -> str:
    marks = [state for state in list(states or []) if state in {"default", "custom"}][:2]
    lines = "".join(
        '<span class="dimension-edge-line is-custom-edge"></span>'
        if state == "custom"
        else '<span class="dimension-edge-line"></span>'
        for state in marks
    )
    return (
        f'<span class="dimension"><b>{_quantity(value)}</b>'
        f'<span class="dimension-lines dimension-lines-{len(marks)}">{lines}</span></span>'
    )


def _parse_json(raw: object) -> dict[str, Any] | None:
    if isinstance(raw, dict):
        return raw
    text = str(raw or "").strip()
    if not text:
        return None
    try:
        payload = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _legacy_pen_svg(payload: Mapping[str, Any]) -> str:
    canvas = payload.get("canvas") if isinstance(payload.get("canvas"), Mapping) else {}
    width = max(1.0, _number(canvas.get("width")) or 800)
    height = max(1.0, _number(canvas.get("height")) or 600)
    paths: list[str] = []
    for element in payload.get("elements") or []:
        if not isinstance(element, Mapping) or element.get("type") != "pen":
            continue
        points = element.get("points") or []
        pairs = [
            f"{_number(point[0])},{_number(point[1])}"
            for point in points
            if isinstance(point, Sequence) and len(point) >= 2
        ]
        if len(pairs) < 2:
            continue
        color = str(element.get("color") or "#172033")
        paths.append(
            f'<polyline points="{" ".join(pairs)}" fill="none" stroke="{_esc(color)}" '
            'stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill-opacity="0"/>'
        )
    if not paths:
        return ""
    return (
        f'<svg viewBox="0 0 {width} {height}" preserveAspectRatio="xMidYMid meet" role="img">'
        f'<rect width="{width}" height="{height}" fill="#fff"/>'
        f"{''.join(paths)}</svg>"
    )


def _documentation_svg(payload: Mapping[str, Any], label: str) -> str:
    canvas = payload.get("canvas") if isinstance(payload.get("canvas"), Mapping) else {}
    width = max(1.0, _number(canvas.get("widthMm") or canvas.get("width")) or 800)
    height = max(1.0, _number(canvas.get("heightMm") or canvas.get("height")) or 2100)
    marks: list[str] = []
    for element in payload.get("elements") or []:
        if not isinstance(element, Mapping):
            continue
        kind = str(element.get("type") or "")
        style = element.get("style") if isinstance(element.get("style"), Mapping) else {}
        stroke = str(style.get("color") or element.get("color") or "#1463e6")
        if kind in {"stroke", "pen"}:
            points = element.get("points") or []
            pairs = []
            for point in points:
                if isinstance(point, Mapping):
                    pairs.append(f"{_number(point.get('xMm'))} {_number(point.get('yMm'))}")
                elif isinstance(point, Sequence) and len(point) >= 2:
                    pairs.append(f"{_number(point[0])} {_number(point[1])}")
            if len(pairs) < 2:
                continue
            commands = " ".join(
                f"{'M' if index == 0 else 'L'}{pair}" for index, pair in enumerate(pairs)
            )
            closed = " Z" if element.get("closed") else ""
            marks.append(
                f'<path d="{commands}{closed}" fill="none" stroke="{_esc(stroke)}" '
                'stroke-width="3" stroke-linecap="round"/>'
            )
        elif kind in {"line", "arrow", "dimension"}:
            start = element.get("start") if isinstance(element.get("start"), Mapping) else {}
            end = element.get("end") if isinstance(element.get("end"), Mapping) else {}
            marks.append(
                f'<line x1="{_number(start.get("xMm"))}" y1="{_number(start.get("yMm"))}" '
                f'x2="{_number(end.get("xMm"))}" y2="{_number(end.get("yMm"))}" '
                f'stroke="{_esc(stroke)}" stroke-width="3"/>'
            )
        elif kind == "rect":
            marks.append(
                f'<rect x="{_number(element.get("xMm"))}" y="{_number(element.get("yMm"))}" '
                f'width="{max(0.0, _number(element.get("widthMm")))}" '
                f'height="{max(0.0, _number(element.get("heightMm")))}" '
                f'fill="none" stroke="{_esc(stroke)}" stroke-width="3"/>'
            )
        elif kind == "ellipse":
            ellipse_width = max(0.0, _number(element.get("widthMm")))
            ellipse_height = max(0.0, _number(element.get("heightMm")))
            marks.append(
                f'<ellipse cx="{_number(element.get("xMm")) + ellipse_width / 2}" '
                f'cy="{_number(element.get("yMm")) + ellipse_height / 2}" '
                f'rx="{ellipse_width / 2}" ry="{ellipse_height / 2}" '
                f'fill="none" stroke="{_esc(stroke)}" stroke-width="3"/>'
            )
        elif kind == "text":
            position = element.get("position") if isinstance(element.get("position"), Mapping) else {}
            marks.append(
                f'<text x="{_number(position.get("xMm"))}" y="{_number(position.get("yMm"))}" '
                f'direction="rtl" text-anchor="end" font-family="{PRINT_SVG_FONT_FAMILY}" '
                f'font-size="24" fill="{_esc(stroke)}">'
                f'{_esc(element.get("text"))}</text>'
            )
    if not marks:
        return _legacy_pen_svg(payload)
    return (
        f'<svg viewBox="0 0 {width} {height}" preserveAspectRatio="xMidYMid meet" '
        f'role="img" aria-label="{_esc(label)}"><rect width="{width}" height="{height}" fill="#fff"/>'
        f"{''.join(marks)}</svg>"
    )


def _geometry_svg(payload: Mapping[str, Any], label: str) -> str:
    width = max(0.0, _number(payload.get("blank_width_cm")))
    height = max(0.0, _number(payload.get("blank_length_cm")))
    points = payload.get("points") or []
    pairs = [
        f"{_number(point[0])},{_number(point[1])}"
        for point in points
        if isinstance(point, Sequence) and len(point) >= 2
    ]
    if not width or not height or len(pairs) < 3:
        return ""
    padding = max(width, height) * 0.06
    return (
        f'<svg viewBox="{-padding} {-padding} {width + padding * 2} {height + padding * 2}" '
        f'preserveAspectRatio="xMidYMid meet" role="img" aria-label="{_esc(label)}">'
        f'<polygon points="{" ".join(pairs)}" fill="#f5f7f9" stroke="#172033" stroke-width="1.8"/>'
        "</svg>"
    )


def _drawing_caption(index: int, translator: Any = None) -> str:
    return _label("Door piece drawing {0}", translator).replace("{0}", str(index))


def _corner_edge_band_svg(row: Mapping[str, Any]) -> str:
    width = max(0.0, _number(row.get("width_cm")))
    height = max(0.0, _number(row.get("length_cm")))
    if not width or not height:
        return ""
    paths = printable_corner_edge_paths_cm(
        row,
        inset=min(width, height) * 0.035,
    )
    parts: list[str] = []
    for key in ("top", "bottom", "left", "right", "break", "breakOnly"):
        path = paths.get(key)
        if not path or len(path) < 2:
            continue
        pairs = " ".join(f"{_number(point[0])},{_number(point[1])}" for point in path)
        parts.append(
            f'<polyline data-dco-edge="{_esc(key)}" fill="none" stroke="#d00000" '
            f'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" '
            f'vector-effect="non-scaling-stroke" points="{pairs}"/>'
        )
    return "".join(parts)


def _corner_dimension_labels_svg(
    row: Mapping[str, Any],
    width: float,
    height: float,
    translator: Any = None,
) -> str:
    anchors = printable_remaining_dimension_anchors_cm(row)
    if not anchors:
        return ""
    unit = _label("cm", translator)
    font_size = max(min(width, height) * 0.085, max(width, height) * 0.045)
    parts: list[str] = []
    for anchor in anchors:
        text = f"{_format_print_number(float(anchor['value']))} {unit}"
        if anchor.get("short"):
            parts.append(
                f'<line x1="{_number(anchor["midX"])}" y1="{_number(anchor["midY"])}" '
                f'x2="{_number(anchor["x"])}" y2="{_number(anchor["y"])}" '
                'stroke="#344054" stroke-width="0.9" vector-effect="non-scaling-stroke"/>'
            )
        parts.append(
            f'<text data-dco-remaining-axis="{_esc(anchor["axis"])}" '
            f'x="{_number(anchor["x"])}" y="{_number(anchor["y"])}" text-anchor="middle" '
            f'dominant-baseline="middle" direction="ltr" font-family="{PRINT_SVG_FONT_FAMILY}" '
            f'font-size="{font_size}" font-weight="800" fill="#172033">{_esc(text)}</text>'
        )
    return "".join(parts)


def _corner_outline_svg(
    row: Mapping[str, Any],
    label: str,
    translator: Any = None,
) -> str:
    outline = printable_corner_outline_cm(row)
    if not outline:
        return ""
    width = max(0.0, _number(row.get("width_cm")))
    height = max(0.0, _number(row.get("length_cm")))
    if not width or not height:
        return ""
    padding = max(width, height) * 0.32
    pairs = " ".join(f"{_number(point[0])},{_number(point[1])}" for point in outline)
    edges = _corner_edge_band_svg(row)
    dimensions = _corner_dimension_labels_svg(row, width, height, translator)
    return (
        f'<svg class="dco-corner-print-svg" direction="ltr" style="direction:ltr" '
        f'viewBox="{-padding} {-padding} {width + padding * 2} {height + padding * 2}" '
        f'preserveAspectRatio="xMidYMid meet" role="img" aria-label="{_esc(label)}">'
        f'<polygon points="{pairs}" fill="#f5f7f9" stroke="#172033" stroke-width="1.8"/>'
        f"{edges}{dimensions}</svg>"
    )


def _drawing_svg(row: Mapping[str, Any], index: int, translator: Any = None) -> str:
    label = _drawing_caption(index, translator)
    drawing = _parse_json(row.get("special_shape_drawing_json") or row.get("drawing_json"))
    if drawing:
        schema = str(drawing.get("schema") or "")
        if schema == DOCUMENTATION_SCHEMA and int(_number(drawing.get("version"))) == DRAWING_VERSION:
            return _documentation_svg(drawing, label)
        if drawing.get("elements"):
            return _documentation_svg(drawing, label)
    geometry = _parse_json(row.get("special_shape_geometry_json") or row.get("geometry_json"))
    if geometry:
        return _geometry_svg(geometry, label)
    return _corner_outline_svg(row, label, translator)


_CORNER_POSITION_LABELS = {
    "Top Right": "Top right",
    "Top Left": "Top left",
    "Bottom Right": "Bottom right",
    "Bottom Left": "Bottom left",
}


def _print_remaining_cm(total: object, cut: object) -> float | None:
    """Outer side minus stored cut. Missing or impossible cuts stay blank."""
    width = _number(total)
    cut_value = _number(cut)
    if width <= 0 or cut_value <= 0 or cut_value >= width:
        return None
    return round(width - cut_value, 3)


def _format_print_number(value: float) -> str:
    text = f"{value:.3f}".rstrip("0").rstrip(".")
    return text or "0"


def _glass_margin_cm_text(value: object) -> str | None:
    """Match the Glass editor: stored millimetres shown as centimetres."""
    millimeters = _number(value)
    if millimeters <= 0:
        return None
    centimeters = round(millimeters * 1000) / 10000
    if centimeters <= 0:
        return None
    text = f"{centimeters:.10f}".rstrip("0").rstrip(".")
    return text or None


def _corner_position_label(value: object, translator: Any = None) -> str:
    message = _CORNER_POSITION_LABELS.get(str(value or "").strip())
    if not message:
        return ""
    return _label(message, translator)


def _type_metric_lines(
    row: Mapping[str, Any],
    translator: Any = None,
) -> list[tuple[str, str]]:
    piece_type = str(row.get("piece_type") or "").strip()
    lines: list[tuple[str, str]] = []
    if piece_type in {"L-Shaped Corner", "Clipped Corner"}:
        position = _corner_position_label(row.get("clipped_corner_position"), translator)
        if position:
            lines.append((_label("Corner", translator), position))
        # Remaining lengths are drawn on the SVG when an outline exists.
        if printable_corner_outline_cm(row) is None:
            remaining_width = _print_remaining_cm(
                row.get("width_cm"),
                row.get("clipped_corner_width_cm"),
            )
            if remaining_width is not None:
                amount = (
                    f"{_format_print_number(remaining_width)} {_label('cm', translator)}"
                )
                lines.append((_label("Remaining on width side", translator), amount))
            remaining_length = _print_remaining_cm(
                row.get("length_cm"),
                row.get("clipped_corner_length_cm"),
            )
            if remaining_length is not None:
                amount = (
                    f"{_format_print_number(remaining_length)} {_label('cm', translator)}"
                )
                lines.append((_label("Remaining on length side", translator), amount))
        return lines
    if piece_type == "Glass":
        if str(row.get("glass_margin_mode") or "") == "Individual Sides":
            for label, fieldname in (
                ("Top Margin", "glass_margin_top_mm"),
                ("Bottom Margin", "glass_margin_bottom_mm"),
                ("Right Margin", "glass_margin_right_mm"),
                ("Left Margin", "glass_margin_left_mm"),
            ):
                margin = _glass_margin_cm_text(row.get(fieldname))
                if margin:
                    amount = f"{margin} {_label('cm', translator)}"
                    lines.append((_label(label, translator), amount))
            return lines
        margin = _glass_margin_cm_text(row.get("glass_margin_mm"))
        if margin:
            amount = f"{margin} {_label('cm', translator)}"
            lines.append((_label("Glass Margin", translator), amount))
    return lines


def _type_metrics_html(row: Mapping[str, Any], translator: Any = None) -> str:
    lines = _type_metric_lines(row, translator)
    if not lines:
        return ""
    body = "".join(
        f"<div>{_esc(label)}: <b dir=\"ltr\">{_esc(value)}</b></div>"
        for label, value in lines
    )
    return f'<div class="dco-piece-type-metrics">{body}</div>'


def _notes_cell(
    row: Mapping[str, Any],
    index: int,
    translator: Any = None,
    *,
    direction: str = "rtl",
) -> str:
    notes = _notes_text(row, translator, direction=direction)
    visual = _drawing_svg(row, index, translator)
    metrics = _type_metrics_html(row, translator)
    if not visual and not metrics:
        return _esc(notes or "—")
    text = f'<div class="dco-piece-notes-text">{_esc(notes)}</div>' if notes else ""
    if not visual:
        return f'<div class="dco-piece-notes">{text}{metrics}</div>'
    return (
        f'<div class="dco-piece-notes">{text}'
        f'<figure class="dco-piece-sketch">{visual}'
        f'<figcaption>{_esc(_drawing_caption(index, translator))}</figcaption>'
        f"{metrics}"
        f"<em>{_esc(_label('This documents the customer request and is not a manufacturing file.', translator))}</em></figure></div>"
    )


def _row_html(
    row: Mapping[str, Any],
    index: int,
    translator: Any = None,
    *,
    direction: str = "rtl",
) -> str:
    long_states = _edge_line_states(
        row,
        (
            ("edge_long_right", "edge_long_right_type_override"),
            ("edge_long_left", "edge_long_left_type_override"),
        ),
    )
    width_states = _edge_line_states(
        row,
        (
            ("edge_width_top", "edge_width_top_type_override"),
            ("edge_width_bottom", "edge_width_bottom_type_override"),
        ),
    )
    drawing = bool(_drawing_svg(row, index, translator))
    row_class = ' class="row-with-drawing"' if drawing else ""
    notes_class = " notes-with-drawing" if drawing else ""
    return f"""<tr{row_class}>
                <td><b>{index}</b></td>
                <td>{_esc(_piece_type_label(row.get("piece_type"), translator))}</td>
                <td class="ltr">{_dimension_mark(row.get("width_cm"), width_states)}</td>
                <td class="ltr">{_dimension_mark(row.get("length_cm"), long_states)}</td>
                <td>{_qty(row)}</td>
                <td class="right notes-cell{notes_class}">{_notes_cell(row, index, translator, direction=direction)}</td>
                <td class="right custom-edge-cell">{_custom_edge_html(row, translator, direction=direction)}</td>
            </tr>"""


def _table_html(pieces: Sequence[Any], translator: Any = None, *, direction: str = "rtl") -> str:
    rows = [
        _row_html(row, index, translator, direction=direction)
        for index, row in enumerate(pieces, start=1)
        if isinstance(row, Mapping)
    ]
    body = "".join(rows)
    return f"""<table class="table measurements">
            <thead><tr><th>#</th><th>{_esc(_label("Type", translator))}</th><th>{_esc(_label("Width", translator))}</th><th>{_esc(_label("Length", translator))}</th><th>{_esc(_label("Qty", translator))}</th><th>{_esc(_label("Notes", translator))}</th><th>{_esc(_label("Custom edge banding", translator))}</th></tr></thead>
            <tbody>{body}</tbody>
        </table>"""


PRINT_ORDER_FIELDS = (
    "name",
    "customer",
    "order_date",
    "board_description",
    "board_length_cm",
    "board_width_cm",
    "edge_color",
    "default_edge_type",
    "order_cutting_machine",
    "order_notes",
)
PRINT_PIECE_FIELDS = (
    "name",
    "piece_type",
    "width_cm",
    "length_cm",
    "qty",
    "notes",
    "edge_long_right",
    "edge_long_left",
    "edge_width_top",
    "edge_width_bottom",
    "edge_long_right_type_override",
    "edge_long_left_type_override",
    "edge_width_top_type_override",
    "edge_width_bottom_type_override",
    "extra_double",
    "extra_full_door_double",
    "extra_liner",
    "extra_back_groove",
    "extra_recessed_handle_cutout",
    "special_shape_drawing_json",
    "drawing_json",
    "special_shape_geometry_json",
    "geometry_json",
    "clipped_corner_position",
    "clipped_corner_width_cm",
    "clipped_corner_length_cm",
    "edge_break",
    "edge_break_only",
    "glass_margin_mm",
)


def as_mapping(value: Any) -> Mapping[str, Any]:
    converter = getattr(value, "as_dict", None)
    if callable(converter):
        converted = converter()
        if isinstance(converted, Mapping):
            return converted
    if isinstance(value, Mapping):
        return value
    return {}


def order_print_payload(order: Any) -> dict[str, Any]:
    values = as_mapping(order)
    pieces = []
    for row in values.get("pieces") or []:
        row_values = as_mapping(row)
        pieces.append({fieldname: row_values.get(fieldname) for fieldname in PRINT_PIECE_FIELDS})
    payload = {fieldname: values.get(fieldname) for fieldname in PRINT_ORDER_FIELDS}
    payload["pieces"] = pieces
    return payload


PRINT_FOOTER_CONTACT_PHONE = "0983876811"


def _css_string(value: str) -> str:
    return '"' + "".join(
        "\\" + format(ord(char), "x") + " " if char in "\\'\"<>\r\n\f" else char
        for char in value
    ) + '"'


def _footer_copy(language: str, translator: Any = None) -> tuple[str, str]:
    label_key = "Issued via MASAR — developed by Horizon Tech"
    contact_key = "Contact"
    label = _label(label_key, translator)
    contact = _label(contact_key, translator)
    if language.lower().replace("_", "-").split("-")[0] == "ar":
        if label == label_key:
            label = "صادر عبر نظام مسار — من تطوير Horizon Tech"
        if contact == contact_key:
            contact = "للتواصل"
    return label, contact


def _page_footer_css(direction: str, translator: Any = None, language: str = "") -> str:
    label, contact = _footer_copy(language, translator)

    def line(value: str) -> str:
        return "\u202b" + value + "\u202c" if direction == "rtl" else value

    copy = _css_string(
        line(label.replace("Horizon Tech", "\u2066Horizon Tech\u2069"))
        + "\n" + line(contact + ": \u2066" + PRINT_FOOTER_CONTACT_PHONE + "\u2069")
    )
    source = _print_logo_source()
    logo = (
        f'content:url("{source}");text-align:left;vertical-align:middle;'
        if source else 'content:"MASAR";text-align:left;vertical-align:middle;'
    )
    return f"""
@page{{
    @bottom-left{{{logo}width:30%;border-top:.45pt solid #d3dce8;margin-bottom:3mm;padding-top:1mm;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
    @bottom-right{{content:{copy};width:70%;border-top:.45pt solid #d3dce8;margin-bottom:3mm;padding-top:1mm;vertical-align:middle;white-space:pre-line;direction:{direction};text-align:right;font:400 7pt/1.35 {PRINT_FONT_STACK};color:#64748b}}
}}
@media print{{.footer{{display:none}}}}
"""


def _developer_signature_html(translator: Any = None, language: str = "") -> str:
    label, contact = map(_esc, _footer_copy(language, translator))
    phone = _esc(PRINT_FOOTER_CONTACT_PHONE)
    source = _print_logo_source()
    logo = (
        f'<img class="developer-signature__logo" src="{source}" alt="MASAR">'
        if source
        else '<span class="developer-signature__fallback">MASAR | مسار</span>'
    )
    return (
        '<div class="footer">'
        f'{logo}<div class="footer-copy" dir="auto">'
        f'<span class="developer-signature__label">{label}</span>'
        '<span class="footer-contact">'
        f'<span class="footer-contact-label">{contact}:</span> '
        f'<span class="footer-contact-value" dir="ltr">{phone}</span>'
        "</span></div></div>"
    )


def _print_body_html(
    order: Mapping[str, Any],
    *,
    identity: Mapping[str, Any] | None,
    customer_phone: str,
    printed_on: str,
    title_prefix: str,
    heading: str,
    extra_html: str = "",
    language: str | None = None,
    translator: Any = None,
) -> str:
    language_code, direction = _require_print_locale(language, translator)
    # Existing callers still pass the print timestamp. It stays out of the footer.
    del printed_on
    reference = str(order.get("name") or "").strip() or _label("Draft", translator)
    date = str(order.get("order_date") or "").strip()
    notes = str(order.get("order_notes") or "").strip()
    notes_html = (
        f'<div class="order-note"><b>{_esc(_label("Order notes:", translator))}</b> {_esc(notes)}</div>'
        if notes
        else ""
    )
    pieces = order.get("pieces") or []
    title = f"{_esc(_label(title_prefix, translator))} {_esc(reference)}"
    css = MEASUREMENTS_PRINT_CSS.replace("direction:rtl", f"direction:{direction}", 1)
    return f"""<!doctype html><html dir="{direction}" lang="{_esc(language_code)}"><head><meta charset="utf-8"><title>{title}</title><style>{_print_font_css()}\n{css}</style><style id="masar-page-footer">{_page_footer_css(direction, translator, language_code)}</style></head><body>
            {_header_html(identity or {}, reference=reference, date=date, document_title=heading, translator=translator)}
            {_shared_info(order, customer_phone, translator)}
            <div class="title">{_esc(_label("Measurement details", translator))}</div>
            {_table_html(pieces if isinstance(pieces, Sequence) else [], translator, direction=direction)}
            {notes_html}
            {extra_html}
            {_factory_terms_html(identity, translator)}
            {_developer_signature_html(translator, language_code)}
        </body></html>"""


def measurements_print_html(
    order: Mapping[str, Any],
    *,
    identity: Mapping[str, Any] | None = None,
    customer_phone: str = "",
    printed_on: str = "",
    language: str | None = None,
    translator: Any = None,
) -> str:
    """Render the measurements document.

    ``language`` and ``translator`` are required. ``translator`` is ``frappe._``
    in production. Omitting either raises ``ValueError`` instead of emitting an
    Arabic document whose labels are still English message IDs.
    """
    return _print_body_html(
        order,
        identity=identity,
        customer_phone=customer_phone,
        printed_on=printed_on,
        title_prefix="Order measurements",
        heading="Order measurements table",
        language=language,
        translator=translator,
    )


def _quote_quantity(value: object) -> str:
    number = _number(value)
    text = f"{number:,.3f}".rstrip("0").rstrip(".")
    return text or "0"


def _quote_money(value: object) -> str:
    return f"{_number(value):,.2f}"


# Historical stored quote phrases. They match old edge notes and are not UI labels.
_LEGACY_DEFAULT_EDGE_NOTE = "من القشاط الافتراضي"
_LEGACY_CUSTOM_EDGE_PHRASE = "يتضمن أطرافًا مخصصة"


def _quote_line_note(line: Mapping[str, Any], translator: Any = None) -> str:
    note = str(line.get("note") or "").strip()
    if not note:
        return ""
    if str(line.get("type") or "") != "edge":
        return note
    if _LEGACY_DEFAULT_EDGE_NOTE in note:
        return ""
    return note.replace(
        _LEGACY_CUSTOM_EDGE_PHRASE,
        _label("Exceptional customization", translator),
    )


def _quote_total(payload: Mapping[str, Any]) -> float:
    totals = payload.get("totals") or []
    if isinstance(totals, Sequence):
        for item in totals:
            if isinstance(item, Mapping) and item.get("value_usd") is not None:
                return _number(item.get("value_usd"))
    lines = payload.get("lines") or []
    if not isinstance(lines, Sequence):
        return 0.0
    return sum(
        _number(line.get("amount_usd"))
        for line in lines
        if isinstance(line, Mapping)
    )


def _quote_rows_html(payload: Mapping[str, Any], translator: Any = None) -> str:
    lines = payload.get("lines") or []
    if not isinstance(lines, Sequence) or not lines:
        empty = _esc(_label("No price lines are available for this order.", translator))
        return f'<tr><td colspan="6">{empty}</td></tr>'
    rows: list[str] = []
    for index, line in enumerate(lines, start=1):
        if not isinstance(line, Mapping):
            continue
        note = _quote_line_note(line, translator)
        rate = line.get("rate_usd")
        rate_html = _quote_money(rate) if rate or rate == 0 else "—"
        note_html = (
            f'<span class="line-note">{_esc(note)}</span>' if note else ""
        )
        rows.append(
            f"""<tr>
                <td>{index}</td>
                <td class="right invoice-description"><b>{_esc(line.get("description"))}</b>{note_html}</td>
                <td>{_quote_quantity(line.get("quantity"))}</td>
                <td>{_esc(line.get("unit"))}</td>
                <td>{rate_html}</td>
                <td><b>{_quote_money(line.get("amount_usd"))}</b></td>
            </tr>"""
        )
    return "".join(rows) or f'<tr><td colspan="6">{_esc(_label("No price lines are available for this order.", translator))}</td></tr>'


def _quote_details_html(payload: Mapping[str, Any], translator: Any = None) -> str:
    return f"""<section class="quote-details">
            <div class="title quote-title">{_esc(_label("Cost details", translator))}</div>
            <table class="table invoice"><thead><tr><th>#</th><th class="right">{_esc(_label("Description", translator))}</th><th>{_esc(_label("Quantity", translator))}</th><th>{_esc(_label("Unit", translator))}</th><th>{_esc(_label("Unit price $", translator))}</th><th>{_esc(_label("Total $", translator))}</th></tr></thead><tbody>{_quote_rows_html(payload, translator)}</tbody></table>
            <div class="total"><span>{_esc(_label("Final total", translator))}</span><span>$ {_quote_money(_quote_total(payload))}</span></div>
        </section>"""


def _overlay_invoice_drawings(
    order: Mapping[str, Any],
    quote_payload: Mapping[str, Any],
) -> dict[str, Any]:
    payload = dict(order)
    drawings: dict[str, object] = {}
    for row in quote_payload.get("measurements") or []:
        if not isinstance(row, Mapping):
            continue
        piece_name = str(row.get("piece_name") or "").strip()
        drawing = row.get("special_shape_drawing_json")
        if piece_name and drawing:
            drawings[piece_name] = drawing
    pieces: list[dict[str, Any]] = []
    for row in payload.get("pieces") or []:
        if not isinstance(row, Mapping):
            continue
        values = dict(row)
        name = str(values.get("name") or "").strip()
        if name and name in drawings:
            values["special_shape_drawing_json"] = drawings[name]
            values["drawing_json"] = drawings[name]
        pieces.append(values)
    payload["pieces"] = pieces
    return payload


def customer_invoice_print_html(
    order: Mapping[str, Any],
    quote_payload: Mapping[str, Any] | None = None,
    *,
    identity: Mapping[str, Any] | None = None,
    customer_phone: str = "",
    printed_on: str = "",
    language: str | None = None,
    translator: Any = None,
) -> str:
    """Render the customer invoice on the measurements document.

    ``language`` and ``translator`` follow the same contract as
    ``measurements_print_html``: both are required, and translation stays in
    the supplied translator rather than a catalog inside this module.
    """
    payload = quote_payload if isinstance(quote_payload, Mapping) else {}
    printable = _overlay_invoice_drawings(order, payload)
    return _print_body_html(
        printable,
        identity=identity,
        customer_phone=customer_phone,
        printed_on=printed_on,
        title_prefix="Customer invoice for order",
        heading="Customer invoice document",
        extra_html=_quote_details_html(payload, translator),
        language=language,
        translator=translator,
    )


__all__ = [
    "PRINT_IDENTITY_DEFAULTS",
    "as_mapping",
    "customer_invoice_print_html",
    "measurements_print_html",
    "order_print_payload",
]
