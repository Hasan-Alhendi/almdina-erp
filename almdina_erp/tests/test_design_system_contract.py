from __future__ import annotations

import ast
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
TOKENS = ROOT / "public" / "css" / "almdina_design_tokens.css"
COMPONENTS = ROOT / "public" / "css" / "almdina_components.css"
PATTERNS = ROOT / "public" / "css" / "almdina_patterns.css"
PAGE_TEMPLATES = ROOT / "public" / "css" / "almdina_page_templates.css"
DESK_THEME = ROOT / "public" / "css" / "almdina_desk_theme.css"
WORKSPACE_HOME_CSS = ROOT / "public" / "css" / "almdina_workspace_home.css"
UI = ROOT / "public" / "js" / "almdina_ui.js"
ASSETS = ROOT / "frontend_assets.py"
TOKEN_OWNERSHIP = ROOT.parent / "docs" / "design_system" / "TOKEN_OWNERSHIP.md"
LIGHT_THEME_PIN = ROOT.parent / "docs" / "design_system" / "LIGHT_THEME_PIN.md"

# Exact Light surface values — never darken these to "fix" Dark Mode.
LIGHT_SURFACE_PIN: dict[str, str] = {
    "--alm-action": "#172033",
    "--alm-action-hover": "#0f172a",
    "--alm-on-action": "#ffffff",
    "--alm-brand-soft": "#eff6ff",
    "--alm-brand-soft-fg": "#172033",
    "--alm-canvas": "#eef1f6",
    "--alm-card": "#ffffff",
    "--alm-card-border": "#e4e8ee",
    "--alm-accent-soft": "#eff6ff",
    "--alm-warning": "#b45309",
    "--alm-warning-bg": "#fff7e8",
    "--alm-danger-soft": "#fff1f2",
    "--alm-danger-soft-border": "#fecdd3",
    "--alm-text-strong": "#101828",
    "--alm-text-secondary": "#344054",
    "--alm-text-subtle": "#667085",
    "--alm-text-faint": "#98a2b3",
    "--alm-border-subtle": "#eaecf0",
    "--alm-border-hover": "#d0d5dd",
    "--alm-surface-muted": "#f4f6f8",
    "--alm-status-success-fg": "#15803d",
    "--alm-status-success-bg": "rgba(21, 128, 61, 0.08)",
    "--alm-status-success-border": "rgba(21, 128, 61, 0.22)",
    "--alm-status-warning-fg": "#b45309",
    "--alm-status-warning-bg": "rgba(180, 83, 9, 0.09)",
    "--alm-status-warning-border": "rgba(180, 83, 9, 0.24)",
    "--alm-status-danger-fg": "#b91c1c",
    "--alm-status-danger-bg": "rgba(185, 28, 28, 0.08)",
    "--alm-status-danger-border": "rgba(185, 28, 28, 0.22)",
    "--alm-status-info-fg": "#2563eb",
    "--alm-status-info-bg": "#eff6ff",
    "--alm-status-info-border": "rgba(37, 99, 235, 0.24)",
    "--alm-status-neutral-fg": "#344054",
    "--alm-status-neutral-bg": "#f4f6f8",
    "--alm-status-neutral-border": "#e4e8ee",
}
EDGE_BANDING_UX = ROOT / "public" / "js" / "edge_banding_type_ux.js"
SHARED_DS_CSS = (
    TOKENS,
    ROOT / "public" / "css" / "almdina_typography.css",
    COMPONENTS,
    PATTERNS,
    PAGE_TEMPLATES,
    DESK_THEME,
    ROOT / "public" / "css" / "almdina_list_table.css",
)
FEATURE_SELECTOR_PREFIXES = (
    "apc-",
    "aps-",
    "aw-",
    "prw-",
    "sf-",
    "dco-",
    "apa-",
    "almdina-sf-",
)
# Shared-layer Feature selector leakage. Emptied in Phase 6; keep it empty.
SHARED_FEATURE_SELECTOR_ALLOWLIST: frozenset[str] = frozenset()
PERMISSIONS_RENDERER = ROOT / "public" / "js" / "factory_permissions" / "renderer.js"
PERMISSIONS_CONTROLLER = ROOT / "public" / "js" / "factory_permissions" / "controller.js"
PERMISSIONS_PAGE = ROOT / "almdina_erp" / "page" / "factory_permissions" / "factory_permissions.js"
WORKFORCE_RENDERER = ROOT / "public" / "js" / "factory_workforce" / "renderer.js"
WORKFORCE_CONTROLLER = ROOT / "public" / "js" / "factory_workforce" / "controller.js"
WORKFORCE_PAGE = ROOT / "almdina_erp" / "page" / "factory_workforce" / "factory_workforce.js"
PRODUCTION_SETTINGS_RENDERER = ROOT / "public" / "js" / "factory_production_settings" / "renderer.js"
PRODUCTION_SETTINGS_PAGE = ROOT / "almdina_erp" / "page" / "factory_production_settings" / "factory_production_settings.js"
SHOP_FLOOR_RENDERER = ROOT / "public" / "js" / "shop_floor_inbox" / "renderer.js"
SHOP_FLOOR_CONTROLLER = ROOT / "public" / "js" / "shop_floor_inbox" / "controller.js"
SHOP_FLOOR_INTERACTIONS = ROOT / "public" / "js" / "shop_floor_inbox" / "interactions.js"
SHOP_FLOOR_PAGE = ROOT / "almdina_erp" / "page" / "shop_floor_inbox" / "shop_floor_inbox.js"
NOTES_PANEL = ROOT / "public" / "js" / "notes" / "notes_panel.js"
DCO_TAB_EDIT = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_page_edit_action_ux.js"
DCO_MEASUREMENT_ACTIONS = ROOT / "public" / "js" / "door_cutting_order" / "order_entry" / "measurements" / "door_cutting_order_measurement_actions_ux.js"
DCO_BULK_ROWS = ROOT / "public" / "js" / "door_cutting_order" / "order_entry" / "measurements" / "door_cutting_order_bulk_rows_ux.js"
DCO_PLAN_UX = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_ux.js"
DCO_PLAN_CONTROLS = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_controls_ux.js"
DCO_DRAWING_PLAN = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_drawing_plan_ux.js"
DCO_PLAN_CONTEXT = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_context_actions_ux.js"
DCO_FINANCIAL_DOCS = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_financial_documents_ux.js"
DCO_INVOICE_TOOLBAR = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_customer_invoice_toolbar_ux.js"
DCO_FINAL_PRICE_APPROVAL = ROOT / "public" / "js" / "door_cutting_order" / "costing" / "door_cutting_order_final_price_approval_ux.js"
DCO_FINAL_PRICE_APPROVAL_CSS = ROOT / "public" / "css" / "door_cutting_order_final_price_approval.css"
DCO_WORKSPACE_ASSET = ROOT / "public" / "js" / "door_cutting_order" / "core" / "door_cutting_order_workspace_asset_status_ux.js"
DCO_RECOVERY = ROOT / "public" / "js" / "door_cutting_order" / "recovery" / "presentation" / "door_cutting_order_local_checkpoint.js"
DCO_COST_RECOVERY = ROOT / "public" / "js" / "door_cutting_order" / "recovery" / "presentation" / "door_cutting_order_cost_checkpoint.js"
SPECIAL_SHAPE_SHELL = ROOT / "public" / "js" / "special_shape_documentation" / "presentation" / "workspace_shell.js"
SPECIAL_SHAPE_PAGE = ROOT / "almdina_erp" / "page" / "door_drawing" / "door_drawing.js"
FACTORY_MASTER_DATA_PAGE = ROOT / "almdina_erp" / "page" / "factory_master_data" / "factory_master_data.js"
FACTORY_PLAN_ARCHIVE_PAGE = ROOT / "almdina_erp" / "page" / "factory_plan_archive" / "factory_plan_archive.js"
DCO_PLAN_TABS = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_tabs_ux.js"
SECURE_DXF_UPLOAD = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "secure_dxf_upload.js"
SHOP_FLOOR_ORDER_UX = ROOT / "public" / "js" / "door_cutting_order" / "production" / "shop_floor_order_ux.js"
FACTORY_PERMISSIONS_CSS = ROOT / "public" / "css" / "factory_permissions.css"
FACTORY_WORKFORCE_CSS = ROOT / "public" / "css" / "factory_workforce.css"
FACTORY_PRODUCTION_SETTINGS_CSS = ROOT / "public" / "css" / "factory_production_settings.css"
FACTORY_ROUTING_WORKFLOW_CSS = ROOT / "public" / "css" / "factory_routing_workflow.css"
FACTORY_STAGE_LIBRARY_CSS = ROOT / "public" / "css" / "factory_stage_library.css"
SHOP_FLOOR_RESPONSIVE_CSS = ROOT / "public" / "css" / "shop_floor_responsive.css"
DCO_RESPONSIVE_CSS = ROOT / "public" / "css" / "door_cutting_order_responsive.css"
DCO_EXTRA_ADDONS_CSS = ROOT / "public" / "css" / "door_cutting_order_extra_addons.css"
SHOP_FLOOR_WORKER_DROPDOWN_CSS = ROOT / "public" / "css" / "shop_floor_worker_dropdown.css"
STATIC_WORKFLOW = ROOT.parent / ".github" / "workflows" / "static-checks.yml"

MIGRATED_SURFACES = (
    PERMISSIONS_RENDERER,
    WORKFORCE_RENDERER,
    PRODUCTION_SETTINGS_RENDERER,
    SHOP_FLOOR_RENDERER,
    NOTES_PANEL,
    DCO_TAB_EDIT,
    DCO_MEASUREMENT_ACTIONS,
    DCO_BULK_ROWS,
    DCO_PLAN_UX,
    DCO_PLAN_CONTROLS,
    DCO_DRAWING_PLAN,
    DCO_PLAN_CONTEXT,
    DCO_FINANCIAL_DOCS,
    DCO_INVOICE_TOOLBAR,
    DCO_FINAL_PRICE_APPROVAL,
    DCO_WORKSPACE_ASSET,
    DCO_RECOVERY,
    DCO_COST_RECOVERY,
    SPECIAL_SHAPE_SHELL,
    FACTORY_MASTER_DATA_PAGE,
    FACTORY_PLAN_ARCHIVE_PAGE,
    DCO_PLAN_TABS,
)
LEGACY_PRESENTATION_ALLOWLIST = frozenset(
    {
        "almdina_ui.js",
        "notes.css",
        "door_cutting_order_mobile_list.css",
    }
)
# FE-ARCH-009 migration debt: DCO modules that still inject <style> from JS.
# Ratchet only — remove entries as styles move to static CSS; never add new ones.
DCO_JS = ROOT / "public" / "js" / "door_cutting_order"
DCO_STYLE_INJECTION_DEBT = frozenset(
    {
        "core/door_cutting_order_plan_cost_workspace_visual_ux.js",
        "core/door_cutting_order_tab_edit_lifecycle_guard.js",
        "core/door_cutting_order_workspace_freshness_ux.js",
        "costing/door_cutting_order_compact_pricing_ux.js",
        "costing/door_cutting_order_cost_page_layout_ux.js",
        "costing/door_cutting_order_cost_presenter.js",
        "costing/door_cutting_order_multi_edge_documents_ux.js",
        "cutting_plan/door_cutting_order_plan_content_styles.js",
        "cutting_plan/door_cutting_order_plan_context_actions_ux.js",
        "cutting_plan/door_cutting_order_plan_edit_session_ux.js",
        "cutting_plan/door_cutting_order_plan_settings_summary_ux.js",
        "drawing/door_cutting_order_clipped_corner_ux.js",
        "order_entry/edge_banding/door_cutting_order_cut_dimensions_ux.js",
        "order_entry/edge_banding/door_cutting_order_edge_profile_controls_ux.js",
        "order_entry/edge_banding/door_cutting_order_edge_render_owner.js",
        "order_entry/edge_banding/door_cutting_order_multi_edge_ux.js",
        "order_entry/measurements/door_cutting_order_compact_measurements_ux.js",
        "order_entry/measurements/door_cutting_order_measurement_actions_ux.js",
        "order_entry/measurements/door_cutting_order_measurement_resilience_ux.js",
        "order_entry/measurements/door_cutting_order_measurement_toolbar_ux.js",
        "printing/door_cutting_order_document_compactness_ux.js",
    }
)
LEGACY_PRIMARY_MARKERS = (
    'class="btn btn-primary',
    "class='btn btn-primary",
    'class="btn btn-danger',
    "class='btn btn-danger",
)
LEGACY_CSS_PRIMARY_MARKERS = (
    "var(--primary, #2490ef)",
    "var(--primary,#2490ef)",
    "#2490ef",
    "rgba(36, 144, 239",
)
MIGRATED_CSS_SURFACES = (
    FACTORY_PERMISSIONS_CSS,
    FACTORY_WORKFORCE_CSS,
    FACTORY_PRODUCTION_SETTINGS_CSS,
    FACTORY_ROUTING_WORKFLOW_CSS,
    FACTORY_STAGE_LIBRARY_CSS,
    SHOP_FLOOR_RESPONSIVE_CSS,
    SHOP_FLOOR_WORKER_DROPDOWN_CSS,
    DCO_RESPONSIVE_CSS,
    DCO_EXTRA_ADDONS_CSS,
)
WIDGET_MIGRATED_SURFACES = (
    FACTORY_PLAN_ARCHIVE_PAGE,
    WORKFORCE_RENDERER,
    SHOP_FLOOR_RENDERER,
    FACTORY_MASTER_DATA_PAGE,
)
RAW_INPUT_MARKERS = (
    '<input class="apa-search"',
    "<input class='apa-search'",
    '<input id="aw-workforce-search"',
    "<input id='aw-workforce-search'",
    '<input id="almdina-sf-board-search"',
    "<input id='almdina-sf-board-search'",
    '<input class="prw-search"',
    "<input class='prw-search'",
    '<select class="form-control prw-status-filter"',
    "<select class='form-control prw-status-filter'",
    '<input type="search"',
    "<input type='search'",
    '<select id="aw-enabled-filter"',
    "<select id='aw-enabled-filter'",
    '<select id="almdina-sf-route-filter"',
    "<select id='almdina-sf-route-filter'",
    'class="aw-enabled-filter"',
)


def _presentation_asset_paths() -> list[Path]:
    paths: list[Path] = []
    for suffix in (".css", ".js"):
        paths.extend(PUBLIC.rglob(f"*{suffix}"))
    return sorted(
        path
        for path in paths
        if path.name not in LEGACY_PRESENTATION_ALLOWLIST
        and "tests/" not in path.as_posix()
        and "/dist/" not in path.as_posix()
    )


def _contains_legacy_primary(source: str) -> str | None:
    for marker in (*LEGACY_PRIMARY_MARKERS, *LEGACY_CSS_PRIMARY_MARKERS):
        if marker in source:
            return marker
    return None


def _asset_identity(path: str) -> str:
    return path.split("?", 1)[0]


def _string_list_assignment(source: str, name: str) -> list[str]:
    module = ast.parse(source)
    for node in module.body:
        if not isinstance(node, ast.Assign):
            continue
        if len(node.targets) != 1 or not isinstance(node.targets[0], ast.Name):
            continue
        if node.targets[0].id != name or not isinstance(node.value, ast.List):
            continue
        values: list[str] = []
        for element in node.value.elts:
            if not isinstance(element, ast.Constant) or not isinstance(element.value, str):
                raise AssertionError(f"{name} must contain only string literals")
            values.append(element.value)
        return values
    raise AssertionError(f"Could not find string list assignment for {name}")


def _feature_selectors(source: str) -> set[str]:
    found: set[str] = set()
    for match in re.finditer(r"\.([A-Za-z][A-Za-z0-9_-]*)", source):
        class_name = match.group(1)
        if any(class_name.startswith(prefix) for prefix in FEATURE_SELECTOR_PREFIXES):
            found.add(f".{class_name}")
    return found


class TestDesignSystemContract(unittest.TestCase):
    def setUp(self) -> None:
        self.tokens = TOKENS.read_text(encoding="utf-8")
        self.components = COMPONENTS.read_text(encoding="utf-8")
        self.ui = UI.read_text(encoding="utf-8")
        self.assets = ASSETS.read_text(encoding="utf-8")
        self.permissions_renderer = PERMISSIONS_RENDERER.read_text(encoding="utf-8")
        self.permissions_controller = PERMISSIONS_CONTROLLER.read_text(encoding="utf-8")
        self.permissions_page = PERMISSIONS_PAGE.read_text(encoding="utf-8")
        self.workforce_renderer = WORKFORCE_RENDERER.read_text(encoding="utf-8")
        self.workforce_controller = WORKFORCE_CONTROLLER.read_text(encoding="utf-8")
        self.workforce_page = WORKFORCE_PAGE.read_text(encoding="utf-8")
        self.production_settings_renderer = PRODUCTION_SETTINGS_RENDERER.read_text(encoding="utf-8")
        self.production_settings_page = PRODUCTION_SETTINGS_PAGE.read_text(encoding="utf-8")
        self.shop_floor_renderer = SHOP_FLOOR_RENDERER.read_text(encoding="utf-8")
        self.shop_floor_controller = SHOP_FLOOR_CONTROLLER.read_text(encoding="utf-8")
        self.shop_floor_interactions = SHOP_FLOOR_INTERACTIONS.read_text(encoding="utf-8")
        self.shop_floor_page = SHOP_FLOOR_PAGE.read_text(encoding="utf-8")
        self.notes_panel = NOTES_PANEL.read_text(encoding="utf-8")
        self.dco_tab_edit = DCO_TAB_EDIT.read_text(encoding="utf-8")
        self.dco_measurement_actions = DCO_MEASUREMENT_ACTIONS.read_text(encoding="utf-8")
        self.dco_bulk_rows = DCO_BULK_ROWS.read_text(encoding="utf-8")
        self.dco_plan_ux = DCO_PLAN_UX.read_text(encoding="utf-8")
        self.dco_recovery = DCO_RECOVERY.read_text(encoding="utf-8")
        self.special_shape_shell = SPECIAL_SHAPE_SHELL.read_text(encoding="utf-8")
        self.special_shape_page = SPECIAL_SHAPE_PAGE.read_text(encoding="utf-8")
        self.factory_master_data_page = FACTORY_MASTER_DATA_PAGE.read_text(encoding="utf-8")
        self.factory_plan_archive_page = FACTORY_PLAN_ARCHIVE_PAGE.read_text(encoding="utf-8")
        self.dco_plan_tabs = DCO_PLAN_TABS.read_text(encoding="utf-8")

    def test_tokens_define_brand_and_button_primitives(self) -> None:
        self.assertIn(":root,", self.tokens)
        self.assertIn(".almdina-ui", self.tokens)
        self.assertIn("--alm-primary: #172033", self.tokens)
        self.assertIn("--alm-height-button:", self.tokens)
        self.assertIn("--alm-radius-button:", self.tokens)

    def test_tokens_define_foundation_scales(self) -> None:
        for token in (
            "--alm-font-size-xs:",
            "--alm-font-size-sm:",
            "--alm-font-size-md:",
            "--alm-font-size-lg:",
            "--alm-font-size-xl:",
            "--alm-font-size-2xl:",
            "--alm-line-height-normal:",
            "--alm-font-weight-bold:",
            "--alm-space-1:",
            "--alm-space-2:",
            "--alm-space-3:",
            "--alm-space-4:",
            "--alm-space-6:",
            "--alm-space-8:",
            "--alm-radius-xs:",
            "--alm-radius-sm:",
            "--alm-radius-md:",
            "--alm-radius-card:",
            "--alm-radius-lg:",
            "--alm-radius-pill:",
            "--alm-shadow-sm:",
            "--alm-shadow-card:",
            "--alm-shadow-md:",
            "--alm-shadow-overlay:",
            "--alm-shadow-focus:",
            "--alm-status-success-fg:",
            "--alm-status-success-bg:",
            "--alm-status-warning-fg:",
            "--alm-status-danger-fg:",
            "--alm-status-info-fg:",
            "--alm-status-neutral-fg:",
        ):
            self.assertIn(token, self.tokens, msg=f"missing foundation token {token}")

    def test_static_scales_are_global_for_native_frappe_surfaces(self) -> None:
        # Native lists are not wrapped in .almdina-ui, so static scales must live
        # in the global/theme boards, before the .almdina-ui-only Frappe-bridge block.
        bridge_block = self.tokens.index("--alm-secondary-bg:")
        for token in (
            "--alm-font-size-sm:",
            "--alm-font-weight-bold:",
            "--alm-space-4:",
            "--alm-radius-xs:",
            "--alm-shadow-card:",
        ):
            self.assertLess(self.tokens.index(token), bridge_block, msg=f"{token} must be global")

    def test_theme_boards_separate_light_and_dark_surfaces(self) -> None:
        # Regression: previously :root + light + dark + .almdina-ui shared one
        # Light paint board, so Dark kept white intro/toolbar/summary/info badges.
        shared_header = self.tokens.split("{", 1)[0]
        self.assertIn('[data-theme="dark"]', shared_header)
        self.assertNotIn("--alm-card:", shared_header)

        light_match = re.search(
            r":root,\s*\[data-theme=\"light\"\]\s*\{([^}]+)\}",
            self.tokens,
            flags=re.S,
        )
        self.assertIsNotNone(light_match, msg="Light surface board must be :root + [data-theme=light] only")
        light_block = light_match.group(1)
        for token, value in LIGHT_SURFACE_PIN.items():
            self.assertIn(
                f"{token}: {value}",
                light_block,
                msg=f"Light pin drift for {token}",
            )

        dark_match = re.search(
            r"\[data-theme=\"dark\"\]\s*\{([^}]+)\}",
            self.tokens,
            flags=re.S,
        )
        self.assertIsNotNone(dark_match, msg="Dark surface board must exist")
        dark_block = dark_match.group(1)
        for token, value in (
            ("--alm-card", "var(--alm-nav-dock)"),
            ("--alm-canvas", "#171717"),
            ("--alm-text-strong", "#e6eaf0"),
            ("--alm-text-subtle", "#98a2b3"),
            ("--alm-surface-muted", "#202020"),
            ("--alm-section-bar", "var(--alm-surface-muted)"),
            ("--alm-surface-elevated", "#22262d"),
            ("--alm-control-surface", "#262626"),
            ("--alm-list-header-border", "#363636"),
            ("--alm-list-header-ink", "#e5e5e5"),
            ("--alm-control-border", "var(--alm-nav-border)"),
            ("--alm-interactive-hover", "var(--alm-nav-hover)"),
            ("--alm-card-border", "var(--alm-nav-border)"),
            ("--alm-status-info-bg", "#0f2748"),
            ("--alm-status-info-fg", "#93c5fd"),
            ("--alm-status-success-fg", "#4ade80"),
            ("--alm-status-danger-fg", "#f87171"),
            ("--alm-status-neutral-bg", "#242830"),
            ("--alm-action", "#dbe4f0"),
            ("--alm-on-action", "#101828"),
            ("--alm-brand-soft", "#0f2748"),
            ("--alm-brand-soft-fg", "#93c5fd"),
        ):
            self.assertIn(f"{token}: {value}", dark_block, msg=f"missing Dark {token}")
            if token in LIGHT_SURFACE_PIN:
                self.assertNotIn(f"{token}: {LIGHT_SURFACE_PIN[token]}", dark_block)

        # Dark CTA fill must stay independent of brand navy (Frappe uses black --neutral text).
        self.assertIn("--alm-primary: #172033", self.tokens)
        self.assertNotEqual(
            re.search(r"--alm-action:\s*([^;]+);", dark_block).group(1).strip(),
            "#172033",
            msg="Dark --alm-action must not equal brand navy",
        )

        # .almdina-ui must not re-pin Light surface paints (would defeat document theme).
        bridge_start = self.tokens.rindex(".almdina-ui {")
        bridge_block = self.tokens[bridge_start:]
        for banned in (
            "--alm-card:",
            "--alm-canvas:",
            "--alm-text-strong:",
            "--alm-surface-muted:",
            "--alm-status-info-bg:",
            "--alm-action:",
        ):
            self.assertNotIn(banned, bridge_block, msg=f".almdina-ui must not redefine {banned}")

        self.assertTrue(LIGHT_THEME_PIN.is_file(), msg="LIGHT_THEME_PIN.md must exist")
        pin_doc = LIGHT_THEME_PIN.read_text(encoding="utf-8")
        self.assertIn("--alm-card: #ffffff", pin_doc)
        self.assertIn("--alm-status-info-bg: #eff6ff", pin_doc)
        self.assertIn("--alm-action: #172033", pin_doc)

        ownership = TOKEN_OWNERSHIP.read_text(encoding="utf-8")
        self.assertIn("Theme boards", ownership)
        self.assertIn("LIGHT_THEME_PIN.md", ownership)
        self.assertIn("data-theme", ownership)
        self.assertIn("Brand vs action", ownership)

    def test_dark_page_floor_uses_one_canvas_token(self) -> None:
        dark = re.search(r'\[data-theme="dark"\]\s*\{([^}]+)\}', self.tokens, re.S).group(1)
        light = re.search(
            r":root,\s*\[data-theme=\"light\"\]\s*\{([^}]+)\}",
            self.tokens,
            re.S,
        ).group(1)
        desk = DESK_THEME.read_text(encoding="utf-8")
        dark_desk = re.search(r'\[data-theme="dark"\]\s*\{([^}]+)\}', desk, re.S).group(1)
        preview = (ROOT / "public" / "css" / "door_cutting_order_operational_files.css").read_text(
            encoding="utf-8"
        )

        self.assertIn("--alm-canvas: #171717", dark)
        self.assertNotIn("--alm-canvas: #171717", light)
        self.assertIn("--alm-canvas: #eef1f6", light)
        self.assertIn("--bg-color: var(--alm-canvas)", dark_desk)
        self.assertIn("--input-disabled-bg: var(--alm-canvas)", dark_desk)
        self.assertIn("--disabled-control-bg: var(--alm-canvas)", dark_desk)
        self.assertIn("--desk-sidebar-bg: var(--alm-nav-sidebar)", dark_desk)
        self.assertNotIn("--desk-sidebar-bg: var(--alm-primary)", dark_desk)
        self.assertIn("--surface-base: var(--alm-card)", dark_desk)
        self.assertIn("--modal-bg: var(--alm-nav-dock)", dark_desk)
        self.assertNotIn("--modal-bg: var(--alm-surface-elevated)", dark_desk)
        self.assertIn("--popover-bg: var(--alm-surface-elevated)", dark_desk)
        self.assertNotIn("--alm-card: var(--alm-canvas)", desk)
        self.assertNotIn("--control-bg: var(--alm-canvas)", desk)

        floor = re.search(
            r'\[data-theme="dark"\] \.layout-main-section\.frappe-card,\s*'
            r'\[data-theme="dark"\] \.layout-main-section \.std-form-layout > \.form-layout > \.form-page \{\s*'
            r"background-color: var\(--alm-canvas\);\s*"
            r"\}",
            desk,
        )
        self.assertIsNotNone(floor, msg="Dark page shells must share --alm-canvas")
        self.assertNotIn("!important", floor.group(0))
        self.assertNotIn('[data-theme="light"] .layout-main-section.frappe-card', desk)

        preview_pin = preview.index(
            '[data-theme="dark"] .dco-cnc-sheet-page .dco-cnc-cut-preview__canvas-fill'
        )
        preview_block = preview[preview_pin:preview.index("}", preview_pin)]
        self.assertIn("fill: var(--alm-canvas);", preview_block)
        self.assertNotIn("#12161e", preview)
        self.assertNotIn("#121821", preview)
        self.assertIn("fill: #F3EDE0;", preview)
        self.assertIn("stroke: #F59E0B;", preview)
        self.assertIn("stroke: #6D597A;", preview)
        self.assertIn("stroke: #EC4899;", preview)
        self.assertIn("background: #1d4f91;", preview)
        self.assertIn(
            ".dco-cnc-cut-preview__canvas-fill {\n    fill: var(--alm-canvas, #eef1f6);",
            preview,
        )
        editor = (ROOT / "public" / "css" / "board_editor.css").read_text(encoding="utf-8")
        editor_pin = editor.index('[data-theme="dark"] .abe-page,')
        editor_block = editor[editor_pin:editor.index("}", editor_pin)]
        self.assertIn("--alm-bg: var(--alm-canvas);", editor_block)
        self.assertIn("--alm-surface: var(--alm-nav-dock);", editor_block)
        self.assertNotIn("#1c1f25", editor)
        self.assertNotIn("#121821", editor)
        self.assertNotIn("#243041", editor)
        host_pin = editor.index('[data-theme="dark"] .abe-canvas-host')
        self.assertIn("background-color: var(--alm-canvas);", editor[host_pin:editor.index("}", host_pin)])
        self.assertIn("[data-theme=\"dark\"] .abe-sidebar,", editor)
        self.assertIn("background: var(--alm-nav-dock);", editor)
        self.assertIn("[data-theme=\"dark\"] .abe-page-actions,", editor)
        self.assertIn("background: var(--alm-control-surface);", editor)
        self.assertIn("background: var(--alm-brand-soft);", editor)
        self.assertIn("background: var(--alm-bg, #f3f5f8);", editor)
        self.assertIn("background: var(--alm-surface, #fff);", editor)
        self.assertNotIn("!important", editor[editor_pin:])

    def test_dark_modals_use_neutral_chrome(self) -> None:
        desk = DESK_THEME.read_text(encoding="utf-8")
        light = re.search(
            r":root,\s*\[data-theme=\"light\"\]\s*\{([^}]+)\}",
            desk,
            re.S,
        )
        self.assertIsNotNone(light)
        self.assertNotIn("--modal-bg", light.group(1))
        chrome = re.search(
            r'\[data-theme="dark"\] \.modal \.modal-header,\s*'
            r'\[data-theme="dark"\] \.modal \.modal-footer \{\s*'
            r"background: var\(--alm-surface-muted\);\s*"
            r"color: var\(--alm-list-header-ink\);\s*"
            r"border-color: var\(--alm-nav-border\);\s*"
            r"\}",
            desk,
        )
        self.assertIsNotNone(chrome, msg="Dark modal header and footer share the muted bar")
        self.assertNotIn("!important", chrome.group(0))
        self.assertNotIn(".dco-", chrome.group(0))
        self.assertIn("--text-color: var(--alm-list-header-ink)", desk)
        self.assertIn("--text-muted: var(--alm-text-subtle)", desk)
        self.assertIn("--fg-hover-color: var(--alm-nav-hover)", desk)
        self.assertIn("[data-theme=\"dark\"] .modal .btn-modal-close", desk)

    def test_native_list_chrome_reads_design_tokens(self) -> None:
        list_table = (ROOT / "public" / "css" / "almdina_list_table.css").read_text(encoding="utf-8")
        templates = PAGE_TEMPLATES.read_text(encoding="utf-8")

        self.assertIn("font-size: var(--alm-font-size-sm);", list_table)
        self.assertIn("font-weight: var(--alm-font-weight-bold);", list_table)
        self.assertIn("border-radius: var(--alm-radius-xs);", list_table)
        self.assertNotRegex(list_table, r"font-size:\s*\d+px")
        self.assertNotRegex(list_table, r"border-radius:\s*\d+px")
        self.assertNotRegex(list_table, r"font-weight:\s*\d+")
        # One canvas owner: the page-template Type A grammar.
        self.assertNotIn("body:has(.frappe-list) .page-body", list_table)
        self.assertIn("body:has(.frappe-list) .page-body", templates)
        self.assertIn("background: var(--alm-canvas, #eef1f6);", templates)
        self.assertIn("margin-inline: var(--margin-md);", templates)
        self.assertNotIn("margin-inline: var(--margin-md);", list_table)
        filter_band = re.search(
            r'\[data-theme="dark"\] \.layout-main-section:has\(\.frappe-list\) > \.page-form,\s*'
            r'\[data-theme="dark"\] \.layout-main-section:has\(\.report-wrapper\) > \.page-form \{\s*'
            r"background-color: var\(--alm-nav-sidebar\);\s*"
            r"--control-bg: var\(--alm-nav-dock\);\s*"
            r"--surface-gray-2: var\(--alm-nav-dock\);\s*"
            r"\}",
            list_table,
        )
        self.assertIsNotNone(filter_band, msg="Dark list filter band uses --alm-nav-sidebar")
        self.assertNotIn("!important", filter_band.group(0))
        self.assertNotIn('[data-theme="light"]', list_table)
        self.assertNotIn("#202020", list_table)
        self.assertNotIn("#1c1c1c", list_table)
        self.assertIn("background-color: var(--alm-nav-dock);", list_table)
        self.assertIsNotNone(re.search(
            r'\[data-theme="dark"\] \.grid-heading-row,\s*'
            r'\[data-theme="dark"\] \.grid-heading-row \.grid-row \{\s*'
            r"background-color: var\(--alm-section-bar\);\s*"
            r"\}",
            list_table,
        ))
        header = re.search(
            r'\[data-theme="dark"\] \.layout-main-section \.frappe-list \.list-row-head,\s*'
            r'\[data-theme="dark"\] \.layout-main-section \.frappe-list \.list-row-head \.level-left,\s*'
            r'\[data-theme="dark"\] \.layout-main-section \.frappe-list \.list-row-head \.level-right \{\s*'
            r"background-color: var\(--alm-control-surface\);\s*"
            r"color: var\(--alm-list-header-ink\);\s*"
            r"\}",
            list_table,
        )
        self.assertIsNotNone(header, msg="Dark list header fill covers the full row")
        self.assertNotIn("!important", header.group(0))
        self.assertIn("border-bottom: 1px solid var(--alm-list-header-border);", list_table)
        self.assertIn("font-weight: var(--alm-font-weight-semibold);", list_table)
        self.assertIn("border-end-start-radius: 0;", list_table)
        self.assertIn("border-end-end-radius: 0;", list_table)
        self.assertIn(".list-col-resize-handle::before", list_table)
        self.assertIn("background-color: transparent;", list_table)
        self.assertIn("--alm-list-header-border: #363636", self.tokens)
        self.assertIn("--alm-list-header-ink: #e5e5e5", self.tokens)
        light = re.search(
            r":root,\s*\[data-theme=\"light\"\]\s*\{([^}]+)\}",
            self.tokens,
            flags=re.S,
        ).group(1)
        self.assertNotIn("--alm-list-header-border", light)
        self.assertNotIn("--alm-list-header-ink", light)
        self.assertIn("background-color: var(--alm-nav-hover);", list_table)
        self.assertIn("border-color: var(--alm-nav-border);", list_table)
        self.assertIn("[data-theme=\"dark\"] .form-grid,", list_table)
        self.assertIn("[data-theme=\"dark\"] .datatable,", list_table)
        self.assertIn("background-color: var(--alm-nav-dock);", DESK_THEME.read_text(encoding="utf-8"))
        mobile = (ROOT / "public" / "css" / "door_cutting_order_mobile_list.css").read_text(encoding="utf-8")
        self.assertIn(
            '[data-theme="dark"] .dco-order-list.dco-order-card-layout .dco-mobile-order-card.is-ready',
            mobile,
        )
        self.assertIn("--dco-card-bg: var(--alm-nav-dock);", mobile)
        self.assertIn("--dco-card-bg: color-mix(in srgb, var(--dco-accent) 6%, var(--alm-card, #ffffff));", mobile)
        head = DESK_THEME.read_text(encoding="utf-8")
        head_buttons = re.search(
            r'\[data-theme="dark"\] \.page-head \.es-button:not\(\[data-variant="solid"\]\):not\(\[data-variant="ghost"\]\):not\(\[data-theme="red"\]\),\s*'
            r'\[data-theme="dark"\] \.page-head \.btn-default:not\(\.btn-primary\) \{\s*'
            r"--bt-fill-bg: var\(--alm-nav-dock\);\s*"
            r"background-color: var\(--alm-nav-dock\);\s*"
            r"\}",
            head,
        )
        self.assertIsNotNone(head_buttons, msg="Dark page-head buttons use --alm-nav-dock")
        self.assertNotIn("!important", head_buttons.group(0))

    def test_list_sections_share_the_table_side_inset(self) -> None:
        templates = PAGE_TEMPLATES.read_text(encoding="utf-8")
        desk = DESK_THEME.read_text(encoding="utf-8")
        list_table = (ROOT / "public" / "css" / "almdina_list_table.css").read_text(encoding="utf-8")
        forms = (ROOT / "public" / "css" / "door_cutting_order_form_presentation.css").read_text(encoding="utf-8")
        responsive = (ROOT / "public" / "css" / "door_cutting_order_responsive.css").read_text(encoding="utf-8")

        inset = re.search(
            r"@media \(min-width: 601px\) \{\s*"
            r"body:has\(\.frappe-list\) \.page-head \{\s*"
            r"border-bottom-color: transparent;\s*"
            r"\}\s*"
            r"body:has\(\.frappe-list\) \.page-head > \.container \{\s*"
            r"padding-inline: 0;\s*"
            r"\}\s*"
            r"body:has\(\.frappe-list\) \.page-head > \.container > \.page-head-content \{\s*"
            r"margin-inline: var\(--margin-md\);\s*"
            r"box-shadow: inset 0 -1px 0 var\(--border-color\);\s*"
            r"\}\s*"
            r"body:has\(\.frappe-list\) \.layout-main-section > \.page-form \{\s*"
            r"margin-inline: var\(--margin-md\);\s*"
            r"\}",
            templates,
        )
        self.assertIsNotNone(inset, msg="List head and filters reuse the table margin token")
        self.assertNotIn("!important", inset.group(0))
        self.assertNotIn("margin-", inset.group(0).replace("margin-inline: var(--margin-md);", ""))
        self.assertNotIn(".frappe-list {", templates)
        self.assertNotIn(".list-paging", templates)
        self.assertNotIn("margin-inline: var(--margin-md);", list_table)

        dark_inset = re.search(
            r"@media \(min-width: 601px\) \{\s*"
            r'\[data-theme="dark"\] body:has\(\.frappe-list\) \.page-head \{\s*'
            r"background-color: transparent;\s*"
            r"\}\s*"
            r'\[data-theme="dark"\] body:has\(\.frappe-list\) \.page-head > \.container > \.page-head-content \{\s*'
            r"background-color: var\(--alm-nav-dock\);\s*"
            r"\}",
            desk,
        )
        self.assertIsNotNone(dark_inset, msg="Dark list path bar fill follows the inset row")
        self.assertNotIn("!important", dark_inset.group(0))
        self.assertNotIn("margin-inline: var(--margin-md);", forms)
        self.assertIn(".dco-order-list.dco-order-card-layout .layout-main-section > .page-form", responsive)
        self.assertIn("margin-inline: 0;", responsive)
        self.assertNotIn(".dco-order-card-layout", templates)
        self.assertNotIn(".dco-order-card-layout", desk)

    def test_final_price_approval_uses_registered_static_styles(self) -> None:
        script = DCO_FINAL_PRICE_APPROVAL.read_text(encoding="utf-8")
        stylesheet = DCO_FINAL_PRICE_APPROVAL_CSS.read_text(encoding="utf-8")
        self.assertNotIn('createElement("style")', script)
        self.assertNotIn("ensureStyles()", script)
        self.assertIn(".dco-price-approval-panel", stylesheet)
        self.assertIn(".dco-final-price-approve-dialog", stylesheet)
        self.assertIn(
            "/assets/almdina_erp/css/door_cutting_order_final_price_approval.css?v=4",
            self.assets,
        )

    def test_dco_js_style_injection_debt_only_shrinks(self) -> None:
        injectors = {
            path.relative_to(DCO_JS).as_posix()
            for path in DCO_JS.rglob("*.js")
            if 'createElement("style")' in path.read_text(encoding="utf-8")
        }
        new = injectors - DCO_STYLE_INJECTION_DEBT
        self.assertFalse(new, msg="new DCO JS style injection (use static CSS): " + ", ".join(sorted(new)))
        stale = DCO_STYLE_INJECTION_DEBT - injectors
        self.assertFalse(stale, msg="remove migrated entries from DCO_STYLE_INJECTION_DEBT: " + ", ".join(sorted(stale)))

    def test_dco_tab_edit_toolbar_uses_generic_compact_actions(self) -> None:
        page_edit = (DCO_JS / "core" / "door_cutting_order_page_edit_action_ux.js").read_text(encoding="utf-8")
        self.assertIn("toolbar.className = `${TOOLBAR_CLASS} almdina-ui alm-actions--compact`;", page_edit)
        self.assertIn(".almdina-ui .alm-actions--compact .btn.alm-btn-primary", self.components)
        self.assertNotIn(".dco-tab-edit-toolbar", self.components)

    def test_shared_shell_does_not_own_shop_floor_presentation(self) -> None:
        shell = (ROOT / "public" / "js" / "shared_shell.js").read_text(encoding="utf-8")
        start = shell.index("function injectStyles()")
        styles = shell[start:shell.index("function applyShell()", start)]
        self.assertNotIn(".almdina-sf-", styles)
        # Shell-level and permission-hiding rules stay with the shell.
        self.assertIn('[data-almdina-permission-hidden="1"]{display:none!important}', styles)
        self.assertIn("body.almdina-shared-shell .navbar", styles)

    def test_token_ownership_contract_is_documented(self) -> None:
        self.assertTrue(TOKEN_OWNERSHIP.is_file(), msg="TOKEN_OWNERSHIP.md must exist")
        ownership = TOKEN_OWNERSHIP.read_text(encoding="utf-8")
        self.assertIn("`alm-*`", ownership)
        self.assertIn("visual identity only", ownership.lower())
        self.assertIn("Feature CSS", ownership)
        self.assertIn("test_design_system_contract", ownership)

    def test_shared_design_system_css_rejects_new_feature_selectors(self) -> None:
        for path in SHARED_DS_CSS:
            with self.subTest(path=path.name):
                source = path.read_text(encoding="utf-8")
                leaked = _feature_selectors(source) - SHARED_FEATURE_SELECTOR_ALLOWLIST
                self.assertFalse(
                    leaked,
                    msg=(
                        f"{path.name} contains Feature selectors outside allowlist: "
                        + ", ".join(sorted(leaked))
                    ),
                )

    def test_frontend_asset_paths_are_unique(self) -> None:
        for list_name in ("app_include_css", "app_include_js"):
            with self.subTest(list_name=list_name):
                values = _string_list_assignment(self.assets, list_name)
                identities = [_asset_identity(value) for value in values]
                duplicates = sorted(
                    {
                        identity
                        for identity in identities
                        if identities.count(identity) > 1
                    }
                )
                self.assertFalse(
                    duplicates,
                    msg=f"{list_name} has duplicate asset paths: " + ", ".join(duplicates),
                )

    def test_components_stay_scoped_and_define_primary_button(self) -> None:
        self.assertIn(".almdina-ui .btn.alm-btn-primary", self.components)
        self.assertIn(".almdina-ui .btn.alm-btn-secondary", self.components)
        self.assertIn("background: var(--alm-action, var(--alm-primary))", self.components)
        self.assertIn("color: var(--alm-on-action, var(--alm-on-primary))", self.components)
        self.assertNotIn("body .btn-primary", self.components)

    def test_ui_builder_is_presentation_only(self) -> None:
        self.assertIn("filterGroup", self.ui)
        self.assertIn("frappe.ui.FieldGroup is required for AlmdinaUi.filterGroup", self.ui)
        self.assertIn("function button(", self.ui)
        self.assertIn("function control(", self.ui)
        self.assertIn("function filterGroup(", self.ui)
        self.assertIn("function fileUploader(", self.ui)
        self.assertIn("fileUploaderPresets", self.ui)
        self.assertIn("securePrivate", self.ui)
        self.assertIn("function empty(", self.ui)
        self.assertIn("function badge(", self.ui)
        self.assertIn("function status(", self.ui)
        self.assertIn("function state(", self.ui)
        self.assertIn("alm-btn-primary", self.ui)
        self.assertIn("alm-btn-secondary", self.ui)
        self.assertIn("alm-badge--", self.ui)
        self.assertIn("alm-status--", self.ui)
        self.assertIn("alm-state--", self.ui)
        self.assertIn("frappe.ui.form.make_control", self.ui)
        self.assertIn("df.change = function nativeChangeBridge", self.ui)
        self.assertNotIn("input.on(\"input change\"", self.ui)
        self.assertNotIn("frappeControl.change =", self.ui)
        self.assertNotRegex(self.ui, r"\.off\(\s*[\"'](?:input|change|input change)")
        self.assertNotIn("field.change = function patchedChange", self.ui)
        self.assertNotIn("frappe.call", self.ui)
        self.assertNotIn("has_permission", self.ui)

    def test_components_define_shared_composition_primitives(self) -> None:
        for marker in (
            ".almdina-ui .alm-card",
            ".almdina-ui .alm-card--muted",
            ".almdina-ui .alm-panel",
            ".almdina-ui .alm-panel__header",
            ".almdina-ui .alm-panel__body",
            ".almdina-ui .alm-badge",
            ".almdina-ui .alm-badge--success",
            ".almdina-ui .alm-status",
            ".almdina-ui .alm-status--danger",
            ".almdina-ui .alm-state",
            ".almdina-ui .alm-state--loading",
            ".almdina-ui .alm-state--empty",
            ".almdina-ui .alm-state--error",
            ".almdina-ui .alm-state__spinner",
        ):
            self.assertIn(marker, self.components, msg=f"missing component selector {marker}")

    def test_admin_pages_use_shared_bootstrap_state(self) -> None:
        for path in (
            PERMISSIONS_PAGE,
            PRODUCTION_SETTINGS_PAGE,
            WORKFORCE_PAGE,
            SHOP_FLOOR_PAGE,
            FACTORY_MASTER_DATA_PAGE,
        ):
            with self.subTest(path=path.name):
                source = path.read_text(encoding="utf-8")
                self.assertTrue(
                    "ui.state({" in source or "ui.state({ kind" in source or "paintState(" in source,
                    msg=f"{path.name} must use AlmdinaUi.state bootstrap shell",
                )
                self.assertTrue(
                    'kind: "error"' in source
                    or 'paintState("error"' in source
                    or "alm-state--error" in source,
                    msg=f"{path.name} must render shared error state",
                )
                self.assertNotIn(
                    'style="padding:24px;text-align:center"',
                    source,
                    msg=f"{path.name} still uses inline bootstrap error card",
                )

    def test_components_define_frappe_control_wrapper(self) -> None:
        self.assertIn(".almdina-ui .alm-control", self.components)
        self.assertIn(".almdina-ui .alm-filter-group", self.components)
        self.assertIn(".almdina-ui .alm-control .form-control:focus", self.components)

    def test_assets_load_design_system_before_feature_css_and_after_foundation(self) -> None:
        # Cache revisions are deliberately mutable; ordering is the contract.
        assets = re.sub(r'\?v=[^"\']+', '', self.assets)
        tokens_asset = '"/assets/almdina_erp/css/almdina_design_tokens.css"'
        components_asset = '"/assets/almdina_erp/css/almdina_components.css"'
        patterns_asset = '"/assets/almdina_erp/css/almdina_patterns.css"'
        templates_asset = '"/assets/almdina_erp/css/almdina_page_templates.css"'
        desk_theme_asset = '"/assets/almdina_erp/css/almdina_desk_theme.css"'
        desk_sidebar_asset = '"/assets/almdina_erp/css/almdina_desk_sidebar.css"'
        workspace_home_asset = '"/assets/almdina_erp/css/almdina_workspace_home.css"'
        ui_asset = '"/assets/almdina_erp/js/almdina_ui.js"'
        foundation_asset = '"/assets/almdina_erp/js/frontend_foundation.js"'
        notes_asset = '"/assets/almdina_erp/css/notes.css"'

        self.assertLess(assets.index(tokens_asset), assets.index(components_asset))
        self.assertLess(assets.index(components_asset), assets.index(patterns_asset))
        self.assertLess(assets.index(patterns_asset), assets.index(templates_asset))
        self.assertLess(assets.index(templates_asset), assets.index(desk_theme_asset))
        self.assertLess(assets.index(desk_theme_asset), assets.index(desk_sidebar_asset))
        self.assertLess(assets.index(desk_sidebar_asset), assets.index(workspace_home_asset))
        self.assertLess(assets.index(workspace_home_asset), assets.index(notes_asset))
        self.assertLess(assets.index(foundation_asset), assets.index(ui_asset))

    def test_patterns_define_shared_admin_composition(self) -> None:
        patterns = PATTERNS.read_text(encoding="utf-8")
        for marker in (
            ".almdina-ui .alm-page-intro",
            ".almdina-ui .alm-page-intro--accented",
            ".almdina-ui .alm-page-intro__eyebrow",
            ".almdina-ui .alm-section-header",
            ".almdina-ui .alm-toolbar",
            ".almdina-ui .alm-summary-grid",
            ".almdina-ui .alm-summary-card",
            '.almdina-ui .alm-summary-card[data-tone="success"]',
        ):
            self.assertIn(marker, patterns, msg=f"missing pattern selector {marker}")
        # Shared patterns must paint via theme tokens — no Feature/Dark-only forks.
        self.assertIn("background: var(--alm-card, var(--alm-surface))", patterns)
        self.assertIn("background: var(--alm-surface-muted)", patterns)
        self.assertIn("background: var(--alm-status-info-bg)", patterns)
        self.assertNotIn('[data-theme="dark"] .aw-', patterns)
        self.assertNotIn('[data-theme="dark"] .alm-page-intro', patterns)

    def test_admin_console_surfaces_adopt_shared_patterns(self) -> None:
        permissions = PERMISSIONS_RENDERER.read_text(encoding="utf-8")
        workforce = WORKFORCE_RENDERER.read_text(encoding="utf-8")
        settings = PRODUCTION_SETTINGS_RENDERER.read_text(encoding="utf-8")

        self.assertIn("apc-hero alm-page-intro", permissions)
        self.assertIn("alm-summary-grid", permissions)
        self.assertIn('data-tone="success"', permissions)

        self.assertIn("aw-hero alm-page-intro alm-page-intro--accented", workforce)
        self.assertIn("aw-toolbar alm-toolbar", workforce)
        self.assertIn("aw-summary alm-summary-grid", workforce)

        self.assertIn("aps-hero alm-page-intro alm-page-intro--accented", settings)
        self.assertIn("aps-section-intro alm-section-header", settings)

    def test_page_templates_define_family_grammar(self) -> None:
        templates = PAGE_TEMPLATES.read_text(encoding="utf-8")
        for marker in (
            ".almdina-ui.alm-page",
            ".almdina-ui.alm-page--admin",
            ".almdina-ui.alm-page--workbench",
            ".almdina-ui.alm-page--list",
            ".almdina-ui.alm-page--transaction",
            "body:has(.frappe-list)",
            "--alm-page-max-width",
            "text-align: start",
        ):
            self.assertIn(marker, templates, msg=f"missing page template marker {marker}")
        self.assertNotIn("direction: rtl", templates)
        self.assertNotIn("direction:rtl", templates)

    def test_surfaces_adopt_page_template_families(self) -> None:
        permissions = PERMISSIONS_RENDERER.read_text(encoding="utf-8")
        workforce = WORKFORCE_RENDERER.read_text(encoding="utf-8")
        settings = PRODUCTION_SETTINGS_RENDERER.read_text(encoding="utf-8")
        master_data = FACTORY_MASTER_DATA_PAGE.read_text(encoding="utf-8")
        shop_floor = SHOP_FLOOR_RENDERER.read_text(encoding="utf-8")
        plan_archive = FACTORY_PLAN_ARCHIVE_PAGE.read_text(encoding="utf-8")
        edge_banding = EDGE_BANDING_UX.read_text(encoding="utf-8")

        self.assertIn("apc-shell alm-page alm-page--admin", permissions)
        self.assertIn("aw-shell alm-page alm-page--admin", workforce)
        self.assertIn("aps-shell alm-page alm-page--admin", settings)
        self.assertIn("apa-shell alm-page alm-page--admin", plan_archive)

        self.assertIn("prw-shell alm-page alm-page--workbench", master_data)
        self.assertIn("almdina-sf-shell alm-page alm-page--workbench", shop_floor)

        self.assertIn("ebt-form-page almdina-ui alm-page alm-page--transaction", edge_banding)

    def test_desk_theme_bridges_frappe_primary_to_alm_tokens(self) -> None:
        source = DESK_THEME.read_text(encoding="utf-8")
        # Light keeps brand identity; CTA fill comes from --alm-action (same navy in Light).
        self.assertIn("--primary: var(--alm-primary)", source)
        self.assertIn("--btn-primary: var(--alm-action)", source)
        self.assertIn("--bg-blue: var(--alm-brand-soft)", source)
        self.assertIn("--surface-menu-bar: var(--alm-primary)", source)
        self.assertIn(".indicator-pill.blue", source)
        self.assertNotIn("body .btn-primary", source)
        self.assertNotIn("#2490ef", source)

        # Regression: never pin --btn-primary to brand navy on a shared light+dark board.
        # Frappe Dark paints .btn-primary text with --neutral (black); navy fill = unreadable.
        shared_both = re.search(
            r":root,\s*\[data-theme=\"light\"\],\s*\[data-theme=\"dark\"\]\s*\{([^}]+)\}",
            source,
            flags=re.S,
        )
        self.assertIsNone(
            shared_both,
            msg="Desk bridge must theme-split Light/Dark; do not share one board for both",
        )
        self.assertNotIn("--btn-primary: var(--alm-primary)", source)

        dark_bridge = re.search(
            r"\[data-theme=\"dark\"\]\s*\{([^}]+)\}",
            source,
            flags=re.S,
        )
        self.assertIsNotNone(dark_bridge, msg="Dark Desk bridge board required")
        dark_vars = dark_bridge.group(1)
        self.assertIn("--btn-primary: var(--alm-action)", dark_vars)
        self.assertIn("--surface-menu-bar: var(--alm-primary)", dark_vars)
        self.assertIn("--primary: var(--alm-interactive-text)", dark_vars)
        self.assertIn("--ink-blue-link: var(--alm-interactive-text)", dark_vars)
        self.assertIn("--sidebar-active-color: var(--alm-accent", dark_vars)
        self.assertIn("--desk-sidebar-bg: var(--alm-nav-sidebar)", dark_vars)
        self.assertIn("--dock-bg: var(--alm-nav-dock)", dark_vars)
        self.assertIn("--sidebar-hover-color: var(--alm-nav-hover)", dark_vars)
        self.assertNotIn("--desk-sidebar-bg: var(--alm-primary)", dark_vars)
        self.assertNotIn("#ffffff", dark_vars)
        self.assertNotIn("color-mix(in srgb, var(--alm-primary) 10%, #ffffff)", source)

    def test_dark_contrast_roles_and_native_local_bridges(self) -> None:
        dark = re.search(r'\[data-theme="dark"\]\s*\{([^}]+)\}', self.tokens, re.S).group(1)
        raw = dict(re.findall(r"(--alm-[\w-]+):\s*([^;]+);", dark))

        def resolve(name, seen=None):
            seen = seen or set()
            value = raw[name].strip()
            if value.startswith("#"):
                return value
            ref = re.fullmatch(r"var\((--alm-[\w-]+)\)", value)
            self.assertIsNotNone(ref, msg=f"{name} must be a hex or a single token alias")
            self.assertNotIn(ref.group(1), seen, msg=f"{name} alias cycle")
            return resolve(ref.group(1), seen | {name})

        colors = {
            name: resolve(name)
            for name, value in raw.items()
            if value.strip().startswith("#") or re.fullmatch(r"var\(--alm-[\w-]+\)", value.strip())
        }
        self.assertEqual(colors["--alm-card"], "#1c1c1c")
        self.assertEqual(colors["--alm-control-surface"], "#262626")
        self.assertEqual(colors["--alm-control-border"], "#303030")
        self.assertEqual(colors["--alm-surface-muted"], "#202020")
        self.assertEqual(colors["--alm-interactive-hover"], "#2a2a2a")

        def luminance(value):
            channels = [int(value[i:i + 2], 16) / 255 for i in (1, 3, 5)]
            linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in channels]
            return sum(v * w for v, w in zip(linear, (.2126, .7152, .0722)))

        for foreground, background, minimum in (
            ("interactive-text", "card", 4.5),
            ("interactive-text", "interactive-hover", 4.5),
            ("placeholder", "control-surface", 4.5),
            ("text-subtle", "control-surface", 4.5),
            ("text-strong", "card", 4.5),
            ("text-strong", "control-surface", 4.5),
            ("text-strong", "surface-elevated", 4.5),
            ("warning", "control-surface", 4.5),
            ("status-neutral-fg", "status-neutral-bg", 4.5),
            ("on-action", "action", 4.5),
        ):
            with self.subTest(foreground=foreground, background=background):
                a, b = sorted(luminance(colors[f"--alm-{role}"]) for role in (foreground, background))
                self.assertGreaterEqual((b + .05) / (a + .05), minimum)

        bridge = DESK_THEME.read_text(encoding="utf-8")
        for selector in ('.modal', '.form-in-grid', '.grid-body .editable-row'):
            self.assertIn(f'[data-theme="dark"] {selector}', bridge)
        self.assertIn("--control-bg: var(--alm-control-surface)", bridge)
        self.assertIn("--focus-default: var(--alm-shadow-focus)", bridge)
        for role in ("surface-elevation-1", "surface-elevation-2", "popover-bg"):
            self.assertIn(f"--{role}: var(--alm-surface-elevated)", bridge)
        self.assertIn("--modal-bg: var(--alm-nav-dock)", bridge)
        self.assertIn("--alm-interactive-text: var(--alm-accent)", self.tokens)

        # Components consume action tokens so Alm buttons match Frappe page CTAs.
        self.assertIn("var(--alm-action, var(--alm-primary))", self.components)
        self.assertIn("var(--alm-on-action, var(--alm-on-primary))", self.components)

    def test_workspace_home_css_uses_design_tokens_without_global_desk_overrides(self) -> None:
        source = WORKSPACE_HOME_CSS.read_text(encoding="utf-8")
        tokens = TOKENS.read_text(encoding="utf-8")
        self.assertIn("--alm-home-surface", source)
        self.assertIn("var(--alm-canvas)", source)
        self.assertIn("body.almdina-workspace-home", source)
        self.assertNotIn("body .btn-primary", source)
        self.assertNotIn("#2490ef", source)
        self.assertIn("--alm-accent-blue", tokens)
        self.assertIn("--alm-accent-purple", tokens)
        self.assertIn("var(--alm-accent-blue)", source)
        self.assertIn("var(--alm-accent-purple)", source)
        self.assertNotIn("#7c3aed", source)

    def test_factory_permissions_pilot_uses_design_system(self) -> None:
        self.assertIn('class="almdina-ui apc-shell alm-page alm-page--admin"', self.permissions_renderer)
        self.assertIn("AlmdinaUi.button", self.permissions_renderer)
        self.assertIn("AlmdinaUi.control is required for Factory Permissions rendering", self.permissions_renderer)
        self.assertIn("mountRoleControl", self.permissions_renderer)
        self.assertIn("apc-role-mount", self.permissions_renderer)
        self.assertIn("roleSearchQuery", self.permissions_controller)
        self.assertNotIn("apc-role-picker", self.permissions_renderer)
        self.assertNotIn('class="btn btn-primary apc-save"', self.permissions_renderer)
        self.assertNotIn('type="file"', self.permissions_renderer)
        self.assertNotIn("apc-import-file", self.permissions_renderer)
        self.assertIn("/assets/almdina_erp/js/almdina_ui.js", self.permissions_page)

    def test_factory_workforce_uses_design_system(self) -> None:
        self.assertIn('class="almdina-ui aw-shell alm-page alm-page--admin"', self.workforce_renderer)
        self.assertIn("AlmdinaUi.button", self.workforce_renderer)
        self.assertNotIn('class="btn btn-primary aw-adopt-user"', self.workforce_renderer)
        self.assertNotIn('class="btn btn-danger aw-toggle"', self.workforce_renderer)
        self.assertIn("/assets/almdina_erp/js/almdina_ui.js", self.workforce_page)

    def test_factory_production_settings_uses_design_system(self) -> None:
        self.assertIn('class="almdina-ui aps-shell alm-page alm-page--admin"', self.production_settings_renderer)
        self.assertIn("AlmdinaUi.button", self.production_settings_renderer)
        self.assertNotIn('class="btn btn-primary aps-edit"', self.production_settings_renderer)
        self.assertIn("/assets/almdina_erp/js/almdina_ui.js", self.production_settings_page)

    def test_shop_floor_inbox_uses_design_system(self) -> None:
        self.assertIn("almdina-ui almdina-sf-shell alm-page alm-page--workbench", self.shop_floor_renderer)
        self.assertIn('class="almdina-ui almdina-sf-nav"', self.shop_floor_renderer)
        self.assertIn("AlmdinaUi.button", self.shop_floor_renderer)
        self.assertNotIn('class="btn btn-primary sf-quick-action"', self.shop_floor_renderer)
        self.assertNotIn('class="btn btn-danger almdina-sf-logout"', self.shop_floor_renderer)
        self.assertIn("/assets/almdina_erp/js/almdina_ui.js", self.shop_floor_page)

    def test_shop_floor_workbench_adopts_shared_patterns(self) -> None:
        renderer = self.shop_floor_renderer
        css = SHOP_FLOOR_RESPONSIVE_CSS.read_text(encoding="utf-8")

        self.assertIn("almdina-sf-hero alm-page-intro alm-page-intro--accented", renderer)
        self.assertIn("almdina-sf-eyebrow alm-page-intro__eyebrow", renderer)
        self.assertIn("almdina-sf-board-toolbar alm-toolbar", renderer)

        self.assertIn("--sf-radius-lg: var(--alm-radius-lg, 18px)", css)
        self.assertIn("--sf-shadow: var(--alm-shadow-card)", css)
        self.assertIn('--sf-metric: var(--alm-status-warning-fg)', css)
        self.assertIn('--sf-metric: var(--alm-status-danger-fg)', css)
        self.assertIn("var(--alm-status-danger-border)", css)
        # Intro/toolbar chrome belongs to the DS; Shop Floor keeps geometry only.
        for marker in (".almdina-sf-hero {", ".almdina-sf-hero h2", ".almdina-sf-hero p", ".almdina-sf-eyebrow {"):
            self.assertNotIn(marker, css, msg=f"shop_floor_responsive.css still owns {marker}")
        self.assertNotIn("box-shadow: 0 3px 16px rgba(15, 23, 42, .045);", css)

    def test_notes_panel_uses_design_system(self) -> None:
        self.assertIn('class="almdina-notes-panel almdina-ui"', self.notes_panel)
        self.assertIn("AlmdinaUi.button", self.notes_panel)
        self.assertNotIn('class="btn btn-primary almdina-notes-submit"', self.notes_panel)
        self.assertNotIn('class="btn btn-primary btn-xs" data-notes-action="save-edit"', self.notes_panel)

    def test_dco_hotspots_use_design_system(self) -> None:
        self.assertIn("AlmdinaUi.button", self.dco_tab_edit)
        self.assertIn("almdina-ui", self.dco_tab_edit)
        self.assertNotIn('class="btn btn-sm btn-primary dco-tab-edit-save"', self.dco_tab_edit)

        self.assertIn("AlmdinaUi.button", self.dco_measurement_actions)
        self.assertIn("dco-entry-window-actions almdina-ui", self.dco_measurement_actions)
        self.assertNotIn('class="btn btn-primary dco-inline-order-edit-save"', self.dco_measurement_actions)

        self.assertIn("AlmdinaUi.button", self.dco_bulk_rows)
        self.assertIn("dco-bulk-footer almdina-ui", self.dco_bulk_rows)
        self.assertNotIn('class="btn btn-primary btn-sm dco-add-row"', self.dco_bulk_rows)

        self.assertIn("AlmdinaUi.button", self.dco_plan_ux)
        self.assertNotIn("Cutting plan commands", self.dco_plan_ux)
        self.assertNotIn('class="btn btn-primary btn-sm dco-recalculate-plan"', self.dco_plan_ux)

        self.assertIn("AlmdinaUi.button", self.dco_recovery)
        self.assertIn("dco-recovery-card__actions almdina-ui", self.dco_recovery)
        self.assertNotIn('class="btn btn-primary btn-sm" data-recovery-action="continue"', self.dco_recovery)

    def test_special_shape_documentation_uses_design_system(self) -> None:
        self.assertIn('class="ald-doc-workspace almdina-ui"', self.special_shape_shell)
        self.assertIn("AlmdinaUi.button", self.special_shape_shell)
        self.assertNotIn('class="ald-doc-primary"', self.special_shape_shell)
        self.assertNotIn('class="ald-doc-danger"', self.special_shape_shell)
        self.assertIn("/assets/almdina_erp/js/almdina_ui.js", self.special_shape_page)

    def test_factory_master_data_uses_design_system(self) -> None:
        self.assertIn("almdina-ui prw-shell alm-page alm-page--workbench", self.factory_master_data_page)
        self.assertIn("uiButton(", self.factory_master_data_page)
        self.assertIn("AlmdinaUi.control is required for factory master data rendering", self.factory_master_data_page)
        self.assertIn("AlmdinaUi.filterGroup is required for factory master data rendering", self.factory_master_data_page)
        self.assertIn("mountToolbarControls", self.factory_master_data_page)
        self.assertIn("prw-filter-group-mount", self.factory_master_data_page)
        self.assertIn("toolbarFilterFields", self.factory_master_data_page)
        self.assertIn("mountStageControls", self.factory_master_data_page)
        self.assertNotIn("prw-search-mount", self.factory_master_data_page)
        self.assertNotIn("prw-status-mount", self.factory_master_data_page)
        self.assertIn("prw-stage-role-mount", self.factory_master_data_page)
        self.assertIn("search_operational_roles", self.factory_master_data_page)
        self.assertNotIn('data-stage-field="operational_role"', self.factory_master_data_page)
        self.assertIn('page.set_primary_action(translate("New production route")', self.factory_master_data_page)
        self.assertIn("syncPrimaryAction()", self.factory_master_data_page)
        self.assertNotIn("prw-new-route", self.factory_master_data_page)
        self.assertNotIn('class="btn btn-primary prw-save-route"', self.factory_master_data_page)
        self.assertNotIn('class="btn btn-danger prw-delete-route"', self.factory_master_data_page)
        self.assertNotIn('class="prw-search"', self.factory_master_data_page)
        self.assertNotIn("prw-status-filter", self.factory_master_data_page)

    def test_factory_master_data_workbench_adopts_shared_patterns(self) -> None:
        page = self.factory_master_data_page
        css = FACTORY_ROUTING_WORKFLOW_CSS.read_text(encoding="utf-8")

        self.assertIn("prw-hero alm-page-intro alm-page-intro--accented", page)
        self.assertIn("prw-summary alm-summary-grid", page)
        self.assertIn("prw-stat alm-summary-card", page)
        self.assertIn("prw-toolbar alm-toolbar", page)
        self.assertIn("prw-empty alm-state alm-state--empty", page)
        self.assertIn("AlmdinaUi.status is required for factory master data rendering", page)
        self.assertIn("AlmdinaUi.badge is required for factory master data rendering", page)
        self.assertIn('className: "prw-status"', page)
        self.assertIn('className: "prw-mini-badge"', page)
        self.assertIn('this.errorStateHtml(translate("Could not open route management"), message, "prw-retry")', page)
        self.assertNotIn('class="prw-error"', page)

        # Feature CSS keeps geometry; intro/summary/status/empty chrome belongs to the DS.
        for marker in (
            ".prw-hero {",
            ".prw-hero::after",
            ".prw-summary {",
            ".prw-stat::before",
            '.prw-stat[data-tone="routes"]',
            ".prw-status.is-active",
            ".prw-status.is-disabled",
            ".prw-error",
            ".prw-empty b",
        ):
            self.assertNotIn(marker, css, msg=f"factory_routing_workflow.css still owns {marker}")
        self.assertIn(".almdina-ui .prw-status.alm-status", css)
        self.assertIn(".almdina-ui .prw-mini-badge.alm-badge", css)
        self.assertIn(".prw-empty.alm-state", css)

    def test_factory_plan_archive_uses_design_system(self) -> None:
        archive_css = (ROOT / "public" / "css" / "factory_plan_archive.css").read_text(encoding="utf-8")
        self.assertIn('class="almdina-ui apa-shell alm-page alm-page--admin"', self.factory_plan_archive_page)
        self.assertIn("AlmdinaUi.button", self.factory_plan_archive_page)
        self.assertIn("AlmdinaUi.control", self.factory_plan_archive_page)
        self.assertIn("disposeControls", self.factory_plan_archive_page)
        self.assertNotIn('class="btn btn-primary apa-archive"', self.factory_plan_archive_page)
        # Dark Mode: archive paints live in static CSS via --alm-* (no JS <style> board).
        self.assertIn('factory_plan_archive.css?v=2', self.factory_plan_archive_page)
        self.assertIn("ensureArchiveStyles", self.factory_plan_archive_page)
        self.assertNotIn('createElement("style")', self.factory_plan_archive_page)
        self.assertIn("background: var(--alm-card, var(--fg-color, #fff));", archive_css)
        self.assertIn("color: var(--alm-text-strong, #101828);", archive_css)
        self.assertIn("background: var(--alm-status-success-bg);", archive_css)
        self.assertNotIn("background:#eaf8ef", archive_css.replace(" ", ""))

    def test_widget_migrated_surfaces_reject_raw_search_inputs(self) -> None:
        for path in WIDGET_MIGRATED_SURFACES:
            with self.subTest(path=path.name):
                source = path.read_text(encoding="utf-8")
                for marker in RAW_INPUT_MARKERS:
                    self.assertNotIn(marker, source, msg=f"{path.name} still contains {marker}")

    def test_migrated_admin_pages_use_frappe_page_toolbar_actions(self) -> None:
        self.assertNotIn("aw-refresh", self.workforce_renderer)
        self.assertIn('add_inner_button(translate("Refresh"), load, null, "refresh")', self.workforce_controller)
        self.assertIn('set_primary_action(translate("Create new user"), openCreateDialog, "add")', self.workforce_controller)

        self.assertNotIn("almdina-sf-refresh", self.shop_floor_renderer)
        self.assertNotIn("almdina-sf-refresh", self.shop_floor_interactions)
        self.assertIn('add_inner_button(translate("Refresh"), refresh, null, "refresh")', self.shop_floor_controller)
        self.assertIn("syncRefreshButtonVisibility", self.shop_floor_controller)

        self.assertIn('page.set_primary_action(translate("New production route")', self.factory_master_data_page)
        self.assertIn("syncPrimaryAction()", self.factory_master_data_page)
        self.assertIn('this.page.add_inner_button(', self.factory_master_data_page)
        self.assertIn('page.set_primary_action(translate("Refresh"), load, "refresh")', self.factory_plan_archive_page)

    def test_migrated_admin_dialogs_reject_structured_prompts(self) -> None:
        shop_floor_dialogs = (ROOT / "public" / "js" / "shop_floor_inbox" / "dialogs.js").read_text(encoding="utf-8")
        permissions_dialogs = (ROOT / "public" / "js" / "factory_permissions" / "dialogs.js").read_text(encoding="utf-8")
        self.assertNotIn("frappe.prompt", shop_floor_dialogs)
        self.assertIn("createWorkerDropdownDialog", shop_floor_dialogs)
        self.assertIn('fieldtype: "Attach"', permissions_dialogs)
        self.assertIn("permissions_file", permissions_dialogs)
        self.assertNotIn("frappe.prompt", permissions_dialogs)

    def test_dco_plan_tabs_use_design_system_tokens(self) -> None:
        self.assertIn("almdina-ui dco-plan-tabs", self.dco_plan_tabs)
        self.assertIn("dco-plan-tabs--underline", self.dco_plan_tabs)
        self.assertIn("aria-selected", self.dco_plan_tabs)
        self.assertIn("is-active", self.dco_plan_tabs)
        self.assertNotIn('"btn-primary"', self.dco_plan_tabs)
        # The plan-content owner styles the underline tabs; shared CSS stays Feature-free.
        plan_content_styles = (
            DCO_JS / "cutting_plan" / "door_cutting_order_plan_content_styles.js"
        ).read_text(encoding="utf-8")
        self.assertIn('.dco-plan-tabs--underline .btn.is-active', plan_content_styles)
        # Interactive tab paint must stay readable in Dark (navy primary fails on dark canvas).
        self.assertIn("color:var(--alm-brand-soft-fg, #172033) !important;", plan_content_styles)
        self.assertRegex(
            plan_content_styles,
            r"background:var\(--alm-brand-soft-fg, #172033\)(?:\s*!important)?;",
        )
        self.assertNotIn("color:var(--alm-primary, #172033) !important;", plan_content_styles)
        self.assertNotIn(".dco-plan-tabs", self.components)

    def test_dco_plan_screen_chrome_contrast_stays_out_of_board_and_print(self) -> None:
        styles = (
            DCO_JS / "cutting_plan" / "door_cutting_order_plan_content_styles.js"
        ).read_text(encoding="utf-8")
        renderer = (
            DCO_JS / "cutting_plan" / "door_cutting_order_cutting_plan_renderer.js"
        ).read_text(encoding="utf-8")

        # Board card titles: screen gallery only.
        self.assertIn(
            "[data-fieldname=\"cutting_plan_html\"] .dco-board-gallery .dco-sheet-title",
            styles,
        )
        self.assertIn(
            "color:var(--alm-text-strong,#101828) !important;",
            styles,
        )
        # Legend label remaps must stay under .dco-extra-addon-legend, not global text marks.
        self.assertIn(
            ".dco-extra-addon-legend .dco-extra-addon-text[data-addon-kind=\"double\"]",
            styles,
        )
        self.assertNotIn(
            "[data-fieldname=\"cutting_plan_html\"] .dco-extra-addon-text[data-addon-kind=\"double\"] {",
            styles,
        )
        self.assertIn(
            "color:var(--alm-status-warning-fg, #b45309) !important;",
            styles,
        )
        # Print / in-board identity paints remain paper-dark for Light boards.
        self.assertIn('color:#111;', renderer)
        self.assertIn("window.AlmdinaEdgeDisplay.DOUBLE_EDGE_MARK_COLOR", renderer)
        self.assertIn(") || \"#FF8000\"", renderer)
        self.assertNotIn("#5a2d82", renderer)
        print_doc = renderer[renderer.index("function buildPrintDocument") :]
        self.assertIn("background: #fff !important;", print_doc)
        self.assertIn("color: #111 !important;", print_doc)
        self.assertIn(".dco-sheet-title {", print_doc)
        self.assertNotIn("var(--alm-text-strong", print_doc)
        self.assertNotIn("var(--alm-brand-soft-fg", print_doc)

    def test_migrated_surfaces_reject_legacy_primary_markup(self) -> None:
        for path in MIGRATED_SURFACES:
            with self.subTest(path=path.name):
                source = path.read_text(encoding="utf-8")
                for marker in LEGACY_PRIMARY_MARKERS:
                    self.assertNotIn(marker, source, msg=f"{path.name} still contains {marker}")

    def test_migrated_css_surfaces_use_alm_primary_tokens(self) -> None:
        for path in MIGRATED_CSS_SURFACES:
            with self.subTest(path=path.name):
                source = path.read_text(encoding="utf-8")
                self.assertIn("--alm-primary", source, msg=f"{path.name} should read design tokens")
                for marker in LEGACY_CSS_PRIMARY_MARKERS:
                    self.assertNotIn(marker, source, msg=f"{path.name} still contains {marker}")

    def test_factory_routing_workflow_aliases_brand_primary(self) -> None:
        source = FACTORY_ROUTING_WORKFLOW_CSS.read_text(encoding="utf-8")
        self.assertIn("--prw-primary: var(--alm-primary, #172033)", source)
        self.assertIn("--prw-card: var(--alm-card, #ffffff)", source)
        self.assertIn("--prw-subtle: var(--alm-surface-muted, #f4f6f8)", source)
        self.assertIn("--prw-text: var(--alm-text-strong, #101828)", source)
        self.assertNotIn("--prw-card: var(--card-bg", source)

    def test_shop_floor_responsive_aliases_brand_primary(self) -> None:
        source = SHOP_FLOOR_RESPONSIVE_CSS.read_text(encoding="utf-8")
        self.assertIn("--sf-primary: var(--alm-primary, #172033)", source)
        self.assertIn("--sf-card: var(--alm-card, #ffffff)", source)
        self.assertIn("--sf-subtle: var(--alm-surface-muted, #f4f6f8)", source)
        self.assertIn("--sf-text: var(--alm-text-strong, #101828)", source)
        self.assertNotIn("--sf-card: var(--card-bg", source)
        # Completed history keeps green identity without Light-only solid washes.
        self.assertIn("background: color-mix(in srgb, #16a34a 14%, var(--alm-card, #ffffff)) !important;", source)
        self.assertNotIn("background: #dcfce7 !important;", source)

    def test_workspace_home_icon_wash_mixes_onto_theme_card(self) -> None:
        source = WORKSPACE_HOME_CSS.read_text(encoding="utf-8")
        self.assertIn(
            "background: color-mix(in srgb, var(--alm-section-accent) 12%, var(--alm-card));",
            source,
        )
        self.assertNotIn("color-mix(in srgb, var(--alm-section-accent) 12%, #fff)", source)

    def test_native_list_chrome_uses_alm_text_tokens(self) -> None:
        list_table = (ROOT / "public" / "css" / "almdina_list_table.css").read_text(encoding="utf-8")
        self.assertIn("color: var(--alm-text-strong, #101828);", list_table)
        self.assertIn("color: var(--alm-text-subtle, #667085);", list_table)
        self.assertNotIn("color: var(--text-color, #1f272e);", list_table)

    def test_dco_mobile_list_soft_washes_mix_onto_theme_card(self) -> None:
        mobile = (ROOT / "public" / "css" / "door_cutting_order_mobile_list.css").read_text(
            encoding="utf-8"
        )
        self.assertIn("#2563eb", mobile)
        self.assertIn(
            "--dco-accent-soft: color-mix(in srgb, var(--dco-accent) 12%, var(--alm-card, #ffffff));",
            mobile,
        )
        self.assertIn("--dco-card-bg: var(--alm-card, #ffffff);", mobile)
        self.assertNotIn("--dco-accent-soft: #eff6ff;", mobile)
        self.assertNotIn("color: #101828;", mobile)

    def test_factory_stage_library_reads_alm_surfaces(self) -> None:
        source = FACTORY_STAGE_LIBRARY_CSS.read_text(encoding="utf-8")
        self.assertIn("background: var(--alm-card, #ffffff);", source)
        self.assertIn("background: var(--alm-surface-muted, #f4f6f8);", source)
        self.assertNotIn("var(--card-bg, #fff)", source)
        self.assertNotIn("var(--subtle-fg, #f7f7f7)", source)

    def test_dco_form_chrome_reads_alm_surfaces_not_frappe_fallbacks(self) -> None:
        tab = (ROOT / "public" / "css" / "door_cutting_order_form_tab_layout.css").read_text(
            encoding="utf-8"
        )
        presentation = (ROOT / "public" / "css" / "door_cutting_order_form_presentation.css").read_text(
            encoding="utf-8"
        )
        notes = (ROOT / "public" / "css" / "notes.css").read_text(encoding="utf-8")
        shell = (ROOT / "public" / "css" / "door_cutting_order_plan_workspace_shell.css").read_text(
            encoding="utf-8"
        )

        self.assertIn(
            "border-color: color-mix(in srgb, var(--alm-accent, #2563eb) 35%, var(--alm-card, #ffffff));",
            tab,
        )
        self.assertNotIn("color-mix(in srgb, var(--alm-accent, #2563eb) 35%, #fff)", tab)
        self.assertIn("background: var(--alm-card, #ffffff) !important;", presentation)
        self.assertNotIn("var(--card-bg, #fff)", presentation)

        self.assertIn("background: var(--alm-card, #ffffff);", notes)
        self.assertNotIn("background: #fff;", notes)
        self.assertNotIn("color: #10203f;", notes)

        self.assertIn(
            "background: color-mix(in srgb, var(--alm-success, #15803d) 10%, var(--alm-card, #ffffff)) !important;",
            shell,
        )
        self.assertNotIn("background: #ecfdf3 !important;", shell)

    def test_dco_print_and_drawing_owners_stay_theme_independent(self) -> None:
        print_theme = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "printing"
            / "door_cutting_order_document_print_theme.js"
        ).read_text(encoding="utf-8")
        financial = (
            ROOT
            / "public"
            / "js"
            / "door_cutting_order"
            / "costing"
            / "door_cutting_order_financial_documents_ux.js"
        ).read_text(encoding="utf-8")
        # Print document CSS keeps paper whites; screen theme must not reclaim them.
        self.assertIn("background:#fff", financial)
        self.assertIn("@page{size:A4", print_theme)
        self.assertNotIn("var(--alm-card", financial[financial.index("function printCss") :])

    def test_admin_console_shells_alias_foundation_tokens(self) -> None:
        permissions = FACTORY_PERMISSIONS_CSS.read_text(encoding="utf-8")
        workforce = FACTORY_WORKFORCE_CSS.read_text(encoding="utf-8")
        settings = FACTORY_PRODUCTION_SETTINGS_CSS.read_text(encoding="utf-8")

        self.assertIn("--apc-primary: var(--alm-primary, #172033)", permissions)
        self.assertIn("--apc-radius-md: var(--alm-radius-md, 14px)", permissions)
        self.assertIn("--apc-success-soft: var(--alm-status-success-bg)", permissions)

        self.assertIn("--aw-radius-lg: var(--alm-radius-lg, 18px)", workforce)
        self.assertIn("--aw-shadow-md: var(--alm-shadow-md)", workforce)
        self.assertIn("--aw-danger-soft: var(--alm-status-danger-bg)", workforce)

        self.assertIn("--aps-radius-sm: var(--alm-radius-sm, 10px)", settings)
        self.assertIn("--aps-shadow-sm: var(--alm-shadow-sm)", settings)
        self.assertIn("--aps-info-soft: var(--alm-status-info-bg)", settings)

    def test_admin_console_badges_use_shared_status_tones(self) -> None:
        permissions_js = self.permissions_renderer
        workforce_js = self.workforce_renderer
        settings_js = self.production_settings_renderer
        permissions_css = FACTORY_PERMISSIONS_CSS.read_text(encoding="utf-8")
        workforce_css = FACTORY_WORKFORCE_CSS.read_text(encoding="utf-8")
        settings_css = FACTORY_PRODUCTION_SETTINGS_CSS.read_text(encoding="utf-8")

        self.assertIn("AlmdinaUi.badge", permissions_js)
        self.assertIn("AlmdinaUi.badge", workforce_js)
        self.assertIn("AlmdinaUi.badge", settings_js)
        self.assertIn('className: `apc-badge ${badge.kind}`', permissions_js)
        self.assertIn('className: "aw-badge aw-role"', workforce_js)
        self.assertIn("aps-status-pill", settings_js)

        # Feature CSS may size badges; it must not own status palettes.
        self.assertNotIn(".apc-badge.critical", permissions_css)
        self.assertNotIn(".apc-badge.sensitive", permissions_css)
        self.assertNotIn(".aw-badge.is-enabled", workforce_css)
        self.assertNotIn(".aw-badge.is-disabled", workforce_css)
        self.assertNotIn(".aps-status-pill.is-allowed", settings_css)
        self.assertNotIn(".aps-status-pill.is-denied", settings_css)
        self.assertIn(".apc-badge.alm-badge", permissions_css)
        self.assertIn(".aw-badge.alm-badge", workforce_css)
        self.assertIn(".aps-status-pill.alm-badge", settings_css)

    def test_public_presentation_assets_reject_legacy_frappe_primary(self) -> None:
        for path in _presentation_asset_paths():
            with self.subTest(path=path.relative_to(ROOT).as_posix()):
                marker = _contains_legacy_primary(path.read_text(encoding="utf-8"))
                self.assertIsNone(marker, msg=f"{path.name} still contains {marker}")

    def test_migrated_js_surfaces_using_builder_are_registered(self) -> None:
        registered = {path.resolve() for path in MIGRATED_SURFACES}
        builder_surfaces = sorted(
            path.resolve()
            for path in PUBLIC.rglob("*.js")
            if "/dist/" not in path.as_posix()
            and "AlmdinaUi.button" in path.read_text(encoding="utf-8")
        )
        missing = [path for path in builder_surfaces if path not in registered]
        self.assertFalse(
            missing,
            msg="Add migrated AlmdinaUi.button surfaces to MIGRATED_SURFACES: "
            + ", ".join(path.name for path in missing),
        )

    def test_legacy_presentation_allowlist_stays_intentional(self) -> None:
        self.assertIn("notes.css", LEGACY_PRESENTATION_ALLOWLIST)
        self.assertIn("door_cutting_order_mobile_list.css", LEGACY_PRESENTATION_ALLOWLIST)

    def test_design_system_tests_are_static_gates(self) -> None:
        workflow = STATIC_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("almdina_erp.tests.test_design_system_contract", workflow)
        self.assertIn("node almdina_erp/tests/js/almdina_ui.test.js", workflow)

    def test_secure_dxf_upload_uses_almdina_file_uploader_preset(self) -> None:
        source = SECURE_DXF_UPLOAD.read_text(encoding="utf-8")
        self.assertIn("AlmdinaUi.fileUploader", source)
        self.assertIn('preset: "securePrivate"', source)
        self.assertNotIn("new frappe.ui.FileUploader", source)
        self.assertIn("__uploadProductionDxfCore", source)

    def test_shop_floor_dxf_entry_delegates_to_secure_core(self) -> None:
        source = SHOP_FLOOR_ORDER_UX.read_text(encoding="utf-8")
        self.assertIn("__uploadProductionDxfCore", source)
        self.assertIn("frappe.almdina.upload_production_dxf = uploadDrawingDxf", source)
        self.assertNotIn("new frappe.ui.FileUploader", source)
        self.assertIn('preset: "securePrivate"', source)


if __name__ == "__main__":
    unittest.main()
