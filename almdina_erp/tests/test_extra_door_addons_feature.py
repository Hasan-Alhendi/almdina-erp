from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DETAIL = ROOT / "almdina_erp" / "doctype" / "door_cutting_order_detail" / "door_cutting_order_detail.json"
ORDER = ROOT / "almdina_erp" / "doctype" / "door_cutting_order" / "door_cutting_order.json"
SETTINGS = ROOT / "almdina_erp" / "doctype" / "almdina_erp_settings" / "almdina_erp_settings.json"
PLAN_PIECE = ROOT / "almdina_erp" / "doctype" / "cutting_plan_piece" / "cutting_plan_piece.json"
DOMAIN = ROOT / "almdina_erp" / "domain" / "orders" / "extra_addons.py"
ADAPTER = ROOT / "almdina_erp" / "infrastructure" / "frappe" / "orders" / "costing_adapter.py"
PLAN_ADAPTER = ROOT / "almdina_erp" / "infrastructure" / "frappe" / "orders" / "plan_adapter.py"
PRODUCTION_PRINT = ROOT / "almdina_erp" / "print_format" / "door_cutting_plan_production_a4" / "door_cutting_plan_production_a4.json"
OFFICIAL_PRINT = ROOT / "almdina_erp" / "print_format" / "door_cutting_plan_official" / "door_cutting_plan_official.json"
DOCUMENTS = ROOT / "almdina_erp" / "application" / "costing" / "financial_documents.py"
MUTATION = ROOT / "public" / "js" / "door_cutting_order" / "order_entry" / "door_cutting_order_mutation_impact_policy.js"
OPERATOR = ROOT / "public" / "js" / "door_cutting_order" / "order_entry" / "door_cutting_order_operator_ux.js"
UX = ROOT / "public" / "js" / "door_cutting_order" / "order_entry" / "extra_addons" / "door_cutting_order_extra_addons_ux.js"
CSS = ROOT / "public" / "css" / "door_cutting_order_extra_addons.css"
ASSETS = ROOT / "frontend_assets.py"


def _fields(path: Path) -> dict[str, dict]:
    payload = json.loads(path.read_text(encoding="utf-8"))
    return {field["fieldname"]: field for field in payload["fields"]}


def test_piece_type_contract_includes_glass_without_restoring_extra() -> None:
    expected = "Regular\nClipped Corner\nL-Shaped Corner\nSpecial\nGlass"
    assert _fields(DETAIL)["piece_type"]["options"] == expected
    assert _fields(PLAN_PIECE)["piece_type"]["options"] == expected
    margin = _fields(DETAIL)["glass_margin_mm"]
    assert margin["fieldtype"] == "Float"
    assert margin["label"] == "Glass Margin (MM)"
    assert "default" not in margin
    domain = DOMAIN.read_text(encoding="utf-8")
    policy = (ROOT / "almdina_erp" / "domain" / "orders" / "piece_policy.py").read_text(
        encoding="utf-8"
    )
    assert "EXTRA_PIECE_TYPE" not in domain
    assert 'from almdina_erp.almdina_erp.domain.orders.piece_types import GLASS_TYPE' in policy


def test_selections_are_requirements_while_price_snapshots_are_protected() -> None:
    detail = _fields(DETAIL)
    assert detail["extra_double_reference_sides"]["fieldtype"] == "Data"
    assert detail["extra_double_reference_sides"]["hidden"] == 1
    assert _fields(PLAN_PIECE)["extra_double_reference_sides"]["read_only"] == 1
    flags = (
        "extra_double",
        "extra_full_door_double",
        "extra_liner",
        "extra_back_groove",
        "extra_recessed_handle_cutout",
    )
    for fieldname in flags:
        assert detail[fieldname]["fieldtype"] == "Check"
        assert detail[fieldname].get("permlevel", 0) == 0

    for fieldname in (
        "extra_double_unit_price_usd",
        "extra_double_total_usd",
        "extra_full_door_double_unit_price_usd",
        "extra_full_door_double_total_usd",
        "extra_liner_unit_price_usd",
        "extra_liner_total_usd",
        "extra_back_groove_unit_price_usd",
        "extra_back_groove_total_usd",
        "extra_recessed_handle_cutout_unit_price_usd",
        "extra_recessed_handle_cutout_total_usd",
        "extra_addons_total_usd",
    ):
        assert detail[fieldname]["fieldtype"] == "Currency"
        assert detail[fieldname]["permlevel"] == 1
        assert detail[fieldname]["read_only"] == 1
    assert _fields(ORDER)["extra_addons_total_usd"]["permlevel"] == 1


def test_factory_settings_keep_five_per_door_prices() -> None:
    settings = _fields(SETTINGS)
    for fieldname in (
        "default_extra_double_unit_price_usd",
        "default_extra_full_door_double_unit_price_usd",
        "default_extra_liner_unit_price_usd",
        "default_extra_back_groove_unit_price_usd",
        "default_extra_recessed_handle_cutout_unit_price_usd",
    ):
        assert settings[fieldname]["fieldtype"] == "Currency"
        assert settings[fieldname]["non_negative"] == 1


def test_pricing_plan_quantity_and_mutation_impacts_stay_in_their_owners() -> None:
    ux = UX.read_text(encoding="utf-8")
    adapter = ADAPTER.read_text(encoding="utf-8")
    plan_adapter = PLAN_ADAPTER.read_text(encoding="utf-8")
    documents = DOCUMENTS.read_text(encoding="utf-8")
    mutation = MUTATION.read_text(encoding="utf-8")

    assert "unit_price_usd *" not in ux
    assert "calculate_extra_addon_pricing" in adapter
    assert "mutually_exclusive_double_addons" in adapter
    assert "physical_cut_quantity" in plan_adapter
    assert '"type": "extra_addon"' in documents
    assert 'elif piece_type == "Extra"' not in documents

    plan_fields = mutation.split("const PIECE_PLAN_COST_FIELDS", 1)[1].split("];", 1)[0]
    cost_fields = mutation.split("const PIECE_COST_ONLY_FIELDS", 1)[1].split("];", 1)[0]
    assert "extra_full_door_double" in plan_fields
    assert '"extra_double",' not in plan_fields
    assert "extra_liner" in cost_fields
    assert "extra_liner" not in plan_fields
    assert "liner_reference_side" in plan_fields
    assert "glass_margin_mm" in plan_fields
    assert "liner_offset_cm" in plan_fields
    assert "liner_width_cm" in plan_fields
    assert "extra_back_groove" in cost_fields


def test_double_side_selection_is_a_plan_metadata_change_not_a_price_input() -> None:
    mutation = MUTATION.read_text(encoding="utf-8")
    plan_fields = mutation.split("const PIECE_PLAN_COST_FIELDS", 1)[1].split("];", 1)[0]
    cost_fields = mutation.split("const PIECE_COST_ONLY_FIELDS", 1)[1].split("];", 1)[0]
    assert "extra_double_reference_sides" in plan_fields
    assert "extra_double_reference_sides" not in cost_fields
    assert '"extra_double_reference_sides"' in PLAN_ADAPTER.read_text(encoding="utf-8")


def test_cutting_plan_prints_explain_and_render_orange_double_side_markers() -> None:
    for path in (PRODUCTION_PRINT, OFFICIAL_PRINT):
        html = json.loads(path.read_text(encoding="utf-8"))["html"]
        assert "#FF8000" in html
        assert "#5a2d82" not in html
        assert "extra_double_reference_sides" in html
        assert '_("Double Edge")' in html
        assert "box-shadow" in html
        assert "dco-extra-addon-mark" not in html
        assert ".edge { position: absolute; z-index: 3; border-color: #d00000 !important; }" in html or ".edge-line { position: absolute; z-index: 3; border-color: #d00000 !important; }" in html


def test_double_edge_mark_uses_one_orange_across_display_surfaces() -> None:
    public = ROOT / "public" / "js"
    sources = {
        "edge_display": public / "door_cutting_order" / "cutting_plan" / "door_cutting_order_edge_display.js",
        "renderer": public / "door_cutting_order" / "cutting_plan" / "door_cutting_order_cutting_plan_renderer.js",
        "styles": public / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_content_styles.js",
        "board": public / "board_editor" / "plan_display_style.js",
        "canvas": public / "board_editor" / "canvas_renderer.js",
        "addons": public / "door_cutting_order" / "drawing" / "door_cutting_order_liner_ux.js",
    }
    texts = {name: path.read_text(encoding="utf-8") for name, path in sources.items()}
    assert 'const DOUBLE_EDGE_MARK_COLOR = "#FF8000"' in texts["edge_display"]
    assert "DOUBLE_EDGE_MARK_COLOR" in texts["edge_display"].split("window.AlmdinaEdgeDisplay = Object.freeze({", 1)[1]
    for name in ("renderer", "styles", "board"):
        assert "AlmdinaEdgeDisplay.DOUBLE_EDGE_MARK_COLOR" in texts[name]
        assert '"#FF8000"' in texts[name]
        assert "#5a2d82" not in texts[name]
    assert "display.DOUBLE_EDGE_MARK_COLOR" in texts["addons"]
    assert '"#FF8000"' in texts["addons"]
    assert "#5a2d82" not in texts["addons"]
    assert '"#FF8000"' in texts["canvas"]
    assert "#5a2d82" not in texts["canvas"]
    assert 'const FULL_DOUBLE = "#1a5f4a"' in texts["board"]
    assert 'const HANDLE = "#c45c12"' in texts["board"]
    assert 'const EDGE_DEFAULT = "#d00000"' in texts["board"]
    assert 'const EDGE_BAND_DEFAULT_COLOR = "#d00000"' in texts["renderer"]


def test_measurement_table_uses_one_addons_column_and_shared_dialog() -> None:
    ux = UX.read_text(encoding="utf-8")
    operator = OPERATOR.read_text(encoding="utf-8")
    css = CSS.read_text(encoding="utf-8")
    assets = ASSETS.read_text(encoding="utf-8")
    dialog = (UX.parent / "door_cutting_order_addons_dialog.js").read_text(encoding="utf-8")

    assert '<select class="dco-fast-select dco-piece-type-select"' in ux
    assert 'data-field="piece_type"' in ux
    assert 'value="Extra"' not in ux
    assert "renderAddonSummary" in ux
    assert "addonSummary" in ux
    assert "enforceMutualExclusivity" in ux
    assert "dco-extra-submenu-flyout" not in ux
    assert "renderSubmenu" not in ux

    for fieldname in (
        "extra_double",
        "extra_full_door_double",
        "extra_liner",
        "extra_back_groove",
        "extra_recessed_handle_cutout",
    ):
        assert fieldname in operator
        assert fieldname in ux
    header = operator.split("<thead>", 1)[1].split("</thead>", 1)[0]
    assert header.count("dco-col-addons") == 1
    assert header.index("dco-col-addons") < header.index("dco-col-notes")
    assert "dco-col-addon\"" not in header
    assert "data-open-addons" in operator
    assert "AlmdinaDoorAddonsDialog" in operator
    assert ".dco-col-addons" in css
    assert ".dco-addons-shell" in css
    assert "--alm-primary" in css
    assert "grid-template-columns: minmax(0, 1fr) minmax(0, 1fr)" in css
    assert "direction: ltr" in css
    assert "dco-addons-meta-item" in dialog
    assert "dco-addons-preview-card" in dialog
    assert "controlsHtml" in dialog
    assert "previewSvg" in dialog
    assert "commitChildValues" in dialog
    assert "enforceMutualExclusivity" in dialog
    assert "selectTab" in dialog
    assert "door_cutting_order_extra_addons_ux.js" in assets
    assert "door_cutting_order_addons_dialog.js" in assets
    assert "door_cutting_order_extra_addons.css" in assets


def test_side_buttons_keep_their_values_and_pin_left_and_right_physically() -> None:
    css = CSS.read_text(encoding="utf-8")
    grid = css.split(".dco-addons-modal .dco-corner-position-grid,", 1)[1].split(
        ".dco-addons-modal .dco-corner-position {", 1
    )[0]
    assert "row-reverse" not in grid
    assert "direction:" not in grid
    assert 'grid-column: 1' in grid
    assert 'grid-column: 2' in grid
    assert 'grid-row: 2' in grid
    assert '[data-liner-side="edge_long_left"]:dir(rtl)' in grid
    assert '[data-double-side="edge_long_left"]:dir(rtl)' in grid
    assert '[data-liner-side="edge_long_right"]:dir(rtl)' in grid
    assert '[data-double-side="edge_long_right"]:dir(rtl)' in grid
    assert "edge_width_top" not in grid
    assert "edge_width_bottom" not in grid
    liner = (
        ROOT / "public" / "js" / "door_cutting_order" / "drawing" / "door_cutting_order_liner_ux.js"
    ).read_text(encoding="utf-8")
    controls = liner.split("function controlsHtml", 1)[1].split("function linerSetHtml", 1)[0]
    assert "api.availableSides" in controls
    assert 'data-liner-side="${side}"' in controls
