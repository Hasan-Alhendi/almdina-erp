from __future__ import annotations

import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DOCTYPE_PATH = (
    ROOT
    / "almdina_erp"
    / "doctype"
    / "door_cutting_order"
    / "door_cutting_order.json"
)
REGISTRY_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)
LAYOUT_UX_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_cost_page_layout_ux.js"
)
COMPACT_PRICING_UX_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_compact_pricing_ux.js"
)
COST_PRESENTER_PATH = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_cost_presenter.js"
)


class CostTabPresentationContractTest(unittest.TestCase):
    def test_board_and_cutting_rates_use_two_native_columns(self) -> None:
        meta = json.loads(DOCTYPE_PATH.read_text(encoding="utf-8"))
        field_order = meta["field_order"]
        self.assertLess(field_order.index("board_rate_usd"), field_order.index("cost_settings_column"))
        self.assertLess(field_order.index("cost_settings_column"), field_order.index("cutting_cost_per_board_usd"))

        fields = {field["fieldname"]: field for field in meta["fields"]}
        self.assertEqual(fields["cost_settings_column"]["fieldtype"], "Column Break")

    def test_cost_content_starts_new_full_width_section_after_rate_columns(self) -> None:
        meta = json.loads(DOCTYPE_PATH.read_text(encoding="utf-8"))
        field_order = meta["field_order"]
        fields = {field["fieldname"]: field for field in meta["fields"]}

        cutting_index = field_order.index("cutting_cost_per_board_usd")
        section_index = field_order.index("cost_content_section")
        invoice_index = field_order.index("order_cost_invoice_html")

        self.assertLess(cutting_index, section_index)
        self.assertLess(section_index, invoice_index)
        self.assertEqual(fields["cost_content_section"]["fieldtype"], "Section Break")

    def test_cost_layout_layers_load_before_workspace_rendering(self) -> None:
        source = REGISTRY_PATH.read_text(encoding="utf-8")
        presenter = source.index("door_cutting_order_cost_presenter.js")
        addon_summary = source.index("door_cutting_order_customer_invoice_addon_summary.js")
        layout = source.index("door_cutting_order_cost_page_layout_ux.js")
        compact_pricing = source.index("door_cutting_order_compact_pricing_ux.js")
        adapter = source.index("door_cutting_order_cost_workspace_presenter_adapter.js")

        self.assertLess(presenter, addon_summary)
        self.assertLess(addon_summary, layout)
        self.assertLess(layout, compact_pricing)
        self.assertLess(compact_pricing, adapter)
        self.assertIn('"AlmdinaCompactPricingUX"', source)

    def test_layout_contract_keeps_invoice_action_compact_and_measurements_collapsible(self) -> None:
        source = LAYOUT_UX_PATH.read_text(encoding="utf-8")

        self.assertIn("dco-cost-invoice-actions", source)
        self.assertIn("dco-secure-print-internal-cost-report", source)
        self.assertIn("display:none!important", source)
        self.assertIn("dco-cost-measurements-toggle", source)
        self.assertIn("measurementsExpanded: false", source)
        self.assertIn("settingsExpanded: false", source)
        self.assertIn("documentIdentity(frm)", source)
        self.assertIn("aria-expanded", source)
        self.assertIn("actions = $('<div class=\"dco-cost-actions\"></div>')", source)

    def test_measurement_header_keeps_rtl_title_and_toggle_from_collapsing(self) -> None:
        source = LAYOUT_UX_PATH.read_text(encoding="utf-8")

        self.assertIn('STYLE_ID = "dco-cost-page-layout-ux-v5"', source)
        self.assertIn("min-width:max-content;flex:0 0 auto;white-space:nowrap", source)
        self.assertIn("h4{margin:0;white-space:nowrap;flex:0 0 auto", source)
        self.assertIn("text-overflow:ellipsis;white-space:nowrap", source)
        self.assertIn("flex:0 0 26px!important", source)
        self.assertIn('content:"⌄"!important', source)
        self.assertIn("content:none!important", source)

    def test_measurement_toggle_contains_no_accessibility_text_node(self) -> None:
        source = LAYOUT_UX_PATH.read_text(encoding="utf-8")

        self.assertIn('<button type="button" class="dco-cost-measurements-toggle"></button>', source)
        self.assertIn('.attr("aria-labelledby", headingId)', source)
        self.assertIn('.empty()', source)
        self.assertIn('.removeAttr("aria-label title role tabindex")', source)
        self.assertNotIn("dco-cost-measurements-toggle-label", source)
        self.assertNotIn("dco-cost-measurements-toggle-icon", source)
        self.assertNotIn('.on("keydown.almdinaCostMeasurements"', source)

    def test_layout_module_can_upgrade_a_stale_spa_instance(self) -> None:
        source = LAYOUT_UX_PATH.read_text(encoding="utf-8")

        self.assertIn("const MODULE_VERSION = 6", source)
        self.assertIn("Number(existingApi.version || 0) >= MODULE_VERSION", source)
        self.assertIn('"dco-cost-page-layout-ux-v1"', source)
        self.assertIn('"dco-cost-page-layout-ux-v2"', source)
        self.assertIn('"dco-cost-page-layout-ux-v3"', source)
        self.assertIn('"dco-cost-page-layout-ux-v4"', source)
        self.assertIn("version: MODULE_VERSION", source)

    def test_cost_settings_owns_one_collapsible_special_pricing_location(self) -> None:
        source = LAYOUT_UX_PATH.read_text(encoding="utf-8")
        self.assertIn("function ensureCostSettingsAccordion(frm)", source)
        self.assertIn("dco-cost-settings-section", source)
        self.assertIn("dco-cost-settings-special", source)
        self.assertIn("dco-cost-settings-offcut", source)
        self.assertIn('shell.children(".dco-offcut-price-section")', source)
        self.assertIn('translate("Special door pricing")', source)
        self.assertIn('translate("Clipped-corner and L-shaped edge pricing")', source)
        self.assertIn("settingsExpanded: false", source)
        self.assertIn("function revealSettings(frm)", source)
        self.assertIn("revealSettings,", source)
        self.assertNotIn("localStorage", source)

    def test_cost_edit_start_does_not_hide_hosted_settings(self) -> None:
        edit = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "costing"
            / "door_cutting_order_cost_edit_session_ux.js"
        ).read_text(encoding="utf-8")
        permissions = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "costing"
            / "door_cutting_order_cost_permissions_ux.js"
        ).read_text(encoding="utf-8")
        adapter = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "costing"
            / "door_cutting_order_cost_workspace_presenter_adapter.js"
        ).read_text(encoding="utf-8")

        self.assertIn("function isCoordinatorStartingCost(frm)", edit)
        self.assertIn('if (!isEditing(frm) && isCoordinatorStartingCost(frm)) return;', edit)
        self.assertIn("revealCostSettings(frm);", edit)
        self.assertIn('snap.phase === "starting"', permissions)
        self.assertIn("function parkHostedCostSettings(frm)", adapter)
        self.assertIn("paintCostHtml(frm, () => renderPending(frm))", adapter)


    def test_measurement_edge_marks_stay_under_the_number(self) -> None:
        source = COST_PRESENTER_PATH.read_text(encoding="utf-8")
        mark = source.split("function dimensionMark(value, states)", 1)[1].split(
            "function installStyles", 1
        )[0]

        self.assertIn('.slice(0, 2)', mark)
        self.assertIn('data-edge-marks="${safeCount}"', mark)
        self.assertIn("is-custom-edge", mark)
        self.assertLess(
            mark.index("<b>${quantity(value)}</b>"),
            mark.index("dco-cost-dimension-lines"),
        )
        self.assertNotIn("dco-cost-dimension-rail", source)
        self.assertNotIn("is-spacer", source)
        self.assertNotIn("safeCount === 2", source)
        self.assertIn(".dco-cost-dimension-lines{display:flex;", source)
        self.assertIn("width:1.65rem;height:1.5px", source)
        self.assertIn("gap:2px", source)
        self.assertIn(".dco-cost-dimension-lines-0{visibility:hidden}", source)
        self.assertIn('|| "#d00000"', source)
        self.assertIn('|| "#2563eb"', source)
        self.assertIn("background:${colors.defaultColor}", source)
        self.assertIn("background:${colors.customColor}", source)
        self.assertNotIn('[data-theme="dark"] .dco-cost-dimension-edge-line', source)

    def test_custom_door_pricing_is_compact_and_attention_first(self) -> None:
        source = COMPACT_PRICING_UX_PATH.read_text(encoding="utf-8")

        self.assertIn("dco-compact-pricing-section", source)
        self.assertIn(".dco-special-price-id + .dco-special-price-cell{display:none!important}", source)
        self.assertIn("dco-inline-price-input", source)
        self.assertIn("cards.sort((left, right)", source)
        self.assertIn("{0} of {1} are unpriced", source)
        self.assertIn("Priced", source)
        self.assertNotIn("replaceWith", source)
        self.assertNotIn(".html(", source)

    def test_special_price_inputs_follow_dark_control_tokens(self) -> None:
        source = COST_PRESENTER_PATH.read_text(encoding="utf-8")
        dark = source.split('[data-theme="dark"] .dco-inline-price-input{', 1)[1].split(
            ".dco-special-price-actions", 1
        )[0]

        self.assertIn("background:#fff", source.split('[data-theme="dark"] .dco-inline-price-input{', 1)[0])
        self.assertIn("background:var(--alm-control-surface,#262626)", dark)
        self.assertIn("border-color:var(--alm-control-border,#303030)", dark)
        self.assertIn("color:var(--alm-list-header-ink,#e5e5e5)", dark)
        self.assertIn("color:var(--alm-placeholder,#a1aec2)", dark)
        self.assertIn("background:var(--alm-nav-hover,#2a2a2a)", dark)
        self.assertIn("outline:2px solid var(--alm-focus-color,#60a5fa)", dark)
        self.assertIn(":disabled", dark)
        self.assertIn("[readonly]", dark)
        self.assertNotIn("background:#fff", dark)


if __name__ == "__main__":
    unittest.main()
