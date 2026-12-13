from pathlib import Path
import re
import runpy


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public" / "js" / "door_cutting_order"
OWNER = PUBLIC / "core" / "door_cutting_order_form_presentation_owner.js"
CONTEXT = PUBLIC / "core" / "door_cutting_order_document_context.js"
SIDEBAR = PUBLIC / "core" / "door_cutting_order_form_sidebar_controller.js"
HEADER = PUBLIC / "responsive" / "door_cutting_order_header_ux.js"
TOOLBAR = PUBLIC / "core" / "door_cutting_order_toolbar_stability_ux.js"
OPERATOR = PUBLIC / "order_entry" / "door_cutting_order_operator_ux.js"
ASSETS = ROOT / "frontend_assets.py"
PRESENTATION_CSS = ROOT / "public" / "css" / "door_cutting_order_form_presentation.css"
PAGE_EDIT_ACTION = PUBLIC / "core" / "door_cutting_order_page_edit_action_ux.js"
STATIC_WORKFLOW = ROOT.parent / ".github" / "workflows" / "static-checks.yml"
DCO_WORKFLOW = ROOT.parent / ".github" / "workflows" / "f6-dco-frontend.yml"


def text(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def split_selectors(value: str) -> list[str]:
    result = []
    start = 0
    depth = 0
    for index, character in enumerate(value):
        if character in "([":
            depth += 1
        elif character in ")]":
            depth -= 1
        elif character == "," and depth == 0:
            result.append(value[start:index].strip())
            start = index + 1
    result.append(value[start:].strip())
    return result


def test_form_presentation_has_one_lifecycle_owner_and_current_dom_probe():
    owner = text(OWNER)
    context = text(CONTEXT)
    manifest = runpy.run_path(str(ASSETS))
    pre_form_assets = manifest["doctype_js"]["Door Cutting Order"]
    bundle_assets = manifest["door_cutting_order_form_bundle_sources"]

    assert 'const SURFACE_NAME = "dco-form-presentation"' in owner
    assert 'context.registerSurface(SURFACE_NAME' in owner
    assert "isReady," in owner and "recover," in owner
    assert '&& element.isConnected' in owner
    assert 'frm._dco_fixed_tabs === current.tabs' in owner
    assert 'frm._dco_tabs_placeholder === current.placeholder' in owner
    assert 'frm._dco_presentation_head === current.head' in owner
    assert 'frm._dco_presentation_root === current.root' in owner
    assert 'frm._dco_presentation_head = null' in context
    assert 'frm._dco_presentation_root = null' in context
    assert 'frm._dco_presentation_page_container = null' in context
    assert 'unified.restore(frm)' in owner
    assert 'const isCurrentForm = !window.cur_frm || window.cur_frm === frm' in owner
    assert "recover(frm)" in owner
    assert "frm.reload_doc(" not in owner
    assert "frm.refresh(" not in owner
    assert '"dco-form-presentation"' in owner
    assert "registerSurface," in context
    assert pre_form_assets.index(
        "public/js/door_cutting_order/core/door_cutting_order_document_context.js"
    ) < pre_form_assets.index(
        "public/js/door_cutting_order/core/door_cutting_order_form_presentation_owner.js"
    )
    assert bundle_assets[0] == (
        "public/js/door_cutting_order/core/door_cutting_order_form_sidebar_controller.js"
    )


def test_shell_ownership_is_separate_from_operator_and_action_permissions():
    owner = text(OWNER)
    operator = text(OPERATOR)
    header = text(HEADER)
    toolbar = text(TOOLBAR)

    assert 'current.root.classList.add(ROOT_CLASS)' in owner
    assert 'current.head.classList.add("dco-responsive-head", "dco-stable-actions-head")' in owner
    assert 'current.tabs.classList.add("dco-sticky-tabs")' in owner
    assert 'before_load(frm) { primeShell(frm); }' in owner
    assert '$(frm.wrapper).addClass("dco-operator-form")' not in operator
    assert 'head.classList.add("dco-responsive-head")' not in header
    assert 'tabs.classList.add("dco-sticky-tabs")' not in header
    assert 'head.classList.add("dco-stable-actions-head")' not in toolbar
    assert "frm.doc.status" not in owner
    assert "Administrator" not in owner and "Designer" not in owner
    assert "frappe.user_roles" not in owner


def test_frappe_dom_replacement_and_sidebar_preference_are_reconciled_idempotently():
    owner = text(OWNER)
    sidebar = text(SIDEBAR)
    header = text(HEADER)
    toolbar = text(TOOLBAR)

    assert 'frm.page && frm.page.wrapper' in owner
    assert 'tabs.previousElementSibling' in owner
    assert 'placeholders.forEach' in owner
    assert 'sidebar.mount(frm)' in owner
    assert 'isPreferenceApplied' in sidebar
    assert 'this.preferredExpanded = preferenceStore.read()' in sidebar
    assert 'setup_sidebar_toggle(wrapper)' in sidebar
    assert 'if (isMobile()) return;' in sidebar
    assert 'this.boundRoot === root && root.isConnected' in sidebar
    assert 'previous.off(`hide${EVENT_NAMESPACE}`, this.handleFormHide)' in sidebar
    assert 'updateFixedTabs(frm)' in header
    assert 'const tabs = frm && frm._dco_fixed_tabs' in header
    assert 'document.removeEventListener("scroll", onScroll || schedule, true)' in header
    assert 'window.removeEventListener("resize", schedule)' in header
    assert 'suspendPresentation(frm)' in header and 'clearFixedTabListeners' in header
    assert 'frm._dco_presentation_head' in toolbar
    assert 'function pageHead(frm)' not in toolbar
    assert 'frm._dcoToolbarObservedHead === head && frm._dcoToolbarObserver' in toolbar
    assert 'frm._dcoToolbarObserver.disconnect()' in toolbar
    assert 'frm._dcoMeasurementToolbarObserver.disconnect()' in toolbar
    assert 'suspendPresentation(frm)' in toolbar
    assert 'dedupeButtons(head)' in toolbar
    assert '[0, 180]' not in toolbar
    assert 'root.querySelector(TOGGLE_SELECTOR)' in sidebar


def test_static_styles_load_with_manifest_and_are_not_injected_at_refresh():
    assets = text(ASSETS)
    css = text(PRESENTATION_CSS)
    header = text(HEADER)
    toolbar = text(TOOLBAR)

    assert assets.count('"/assets/almdina_erp/css/door_cutting_order_form_sidebar.css"') == 1
    assert assets.count('"/assets/almdina_erp/css/door_cutting_order_form_presentation.css?v=11"') == 1
    assert '"/assets/almdina_erp/css/door_cutting_order_form_presentation.css?v=11"' in assets
    assert "door_cutting_order_page_action_icons.js" in assets
    assert ".dco-sticky-tabs .nav-link.active" in css
    assert ".page-head.dco-stable-actions-head .page-actions" in css
    assert ".page-head.dco-responsive-head .page-actions" in css
    assert re.search(r"position:\s*static\s*!important", css)
    assert "position: fixed !important" in css
    assert re.search(r"margin-inline-start:\s*auto\s*!important", css)
    assert "border-radius" in css
    assert "--dco-nav-cluster-gap" in css
    assert "--dco-nav-end-inset" in css
    assert "style.textContent" not in header and "style.textContent" not in toolbar
    assert "node almdina_erp/tests/js/dco_form_presentation_owner.test.js" in text(STATIC_WORKFLOW)
    assert "node almdina_erp/tests/js/dco_form_presentation_owner.test.js" in text(DCO_WORKFLOW)
    assert "node almdina_erp/tests/js/dco_version_timeline_adapter.test.js" in text(STATIC_WORKFLOW)
    assert "node almdina_erp/tests/js/dco_version_timeline_adapter.test.js" in text(DCO_WORKFLOW)


def test_every_presentation_css_selector_is_scoped_to_a_live_dco_shell():
    css = text(PRESENTATION_CSS)
    selectors = []
    for match in re.finditer(r"([^{}]+)\{", css):
        prelude = match.group(1).strip()
        if prelude.startswith("@"):
            continue
        selectors.extend(split_selectors(prelude))

    assert selectors
    measurement_surfaces = (".dco-fast-entry-shell", ".dco-mobile-piece-read-table")
    for selector in selectors:
        on_form = ".dco-operator-form" in selector or ".dco-form-presentation-shell" in selector
        on_measurements = any(surface in selector for surface in measurement_surfaces)
        assert on_form or on_measurements, selector
        if any(token in selector for token in (".page-head", ".form-tabs", ".page-actions", ".layout-side-section", ".btn")):
            assert on_form, selector


def test_native_tab_row_keeps_inner_flex_contract_and_outer_sticky_geometry():
    css = text(PRESENTATION_CSS)
    page_edit = text(PAGE_EDIT_ACTION)
    rules = []
    for match in re.finditer(r"([^{}]+)\{([^{}]*)\}", css):
        prelude, declarations = match.groups()
        prelude = prelude.strip()
        if prelude.startswith("@"):
            continue
        rules.append((set(split_selectors(prelude)), re.sub(r"\s+", "", declarations)))

    inner_row_selectors = {
        ".dco-operator-form .dco-sticky-tabs .form-tabs-list",
        ".dco-operator-form .dco-sticky-tabs .nav-tabs",
        # CSS source keeps the child combinator compact (no spaces around '>').
        ".dco-operator-form .dco-sticky-tabs>.form-tabs",
        ".dco-operator-form .form-tabs-list.dco-sticky-tabs>.form-tabs",
    }
    flex_rules = [
        selectors
        for selectors, declarations in rules
        if "display:flex!important" in declarations
        and "width:100%!important" in declarations
        and "max-width:100%!important" in declarations
    ]
    assert len(flex_rules) == 1, "the native inner flex row must have one rule, without a late override"
    assert flex_rules[0] == inner_row_selectors
    assert ".dco-operator-form .form-tabs-list" not in flex_rules[0]

    # The outer shell is measured and assigned inline geometry by updateFixedTabs;
    # no important 100% width rule may target that shell itself.
    for selectors, declarations in rules:
        if "width:100%!important" not in declarations and "max-width:100%!important" not in declarations:
            continue
        for selector in selectors:
            if ".form-tabs-list" in selector:
                assert selector in inner_row_selectors, selector

    assert 'const tabs = frm && frm._dco_fixed_tabs' in text(HEADER)
    assert 'writePx(tabs.style, "width", quantizePx(anchorRect.width))' in text(HEADER)
    assert "return Math.round(number);" in text(HEADER)

    # Keep the existing native list host and action spacing contract unchanged.
    assert 'node.closest("li,.nav-item") || node' in page_edit
    assert 'const parent = tabNode.parentElement' in page_edit
    assert 'host.tagName === "UL" || host.tagName === "OL"' in page_edit
    assert 'document.createElement(isList ? "li" : "div")' in page_edit
    assert "margin-inline-start:auto" in page_edit
    assert ".dco-operator-form .dco-tab-edit-toolbar-slot" in css
    assert "margin-inline-start: auto !important" in css


def test_sticky_anchor_uses_native_shell_width_without_forcing_frappes_main_column():
    css = text(PRESENTATION_CSS)
    header = text(HEADER)
    placeholder = css.split(".dco-operator-form .dco-tabs-fixed-placeholder {", 1)[1].split("}", 1)[0]
    shell = css.split(".dco-operator-form .form-tabs-list,", 1)[1].split("}", 1)[0]
    fixed = css.split(".dco-operator-form .dco-sticky-tabs.dco-tabs-is-fixed {", 1)[1].split("}", 1)[0]

    # form-page already applies the shared gutter; tab shell fills that content box.
    assert "width: 100%;" in placeholder
    assert "max-width: var(--dco-tab-shell-max, 1440px);" in placeholder
    assert "width: 100%;" in shell
    assert "max-width: var(--dco-tab-shell-max, 1440px);" in shell
    assert "width: calc(100% - (2 * var(--dco-tab-content-gutter" not in shell
    assert "max-width: none !important" not in fixed
    assert "border-radius: var(--alm-radius-card, 16px) !important" in fixed
    assert "border-radius: 0" not in fixed
    assert "box-shadow: none" not in fixed
    assert "var(--alm-canvas, #eef1f6)" in fixed
    assert "calc(-1 * var(--alm-radius-card, 16px)) 0 0 0" in fixed
    assert "var(--alm-radius-card, 16px) 0 0 0" in fixed
    assert not re.search(r"\.dco-operator-form \.layout-main-section(?:-wrapper)?\s*\{[^}]*width:\s*100%\s*!important", css)
    assert "const anchorRect = placeholder.getBoundingClientRect()" in header
    assert "new window.ResizeObserver(schedule)" in header
    assert "observer.observe(nodes.head)" in header
    assert "observer.disconnect()" in header


def test_dark_dco_selection_uses_accent_and_l_edge_box_is_not_cream():
    css = text(PRESENTATION_CSS)
    owner = text(PUBLIC / "order_entry" / "edge_banding" / "door_cutting_order_edge_render_owner.js")
    operator = text(OPERATOR)

    dark = css.split('[data-theme="dark"] .dco-operator-form .dco-sticky-tabs .nav-link.active,', 1)[1]
    dispatch_fill = "color-mix(in srgb, var(--alm-accent, #2563eb) 18%, var(--alm-nav-dock, #1c1c1c))"
    assert f"--dco-dispatch-fill: {dispatch_fill};" in css
    assert "background: var(--dco-dispatch-fill) !important;" in dark
    assert "color: var(--alm-on-primary, #fff) !important;" in dark
    assert ".dco-fast-entry-shell .dco-col-edges .dco-check-toggle.is-checked:not(.dco-edge-break-toggle)" in dark
    assert "background: var(--dco-dispatch-fill);" in dark
    assert ".dco-fast-entry-shell .dco-rotate-toggle.is-checked" in dark
    rotate = dark.split(".dco-fast-entry-shell .dco-rotate-toggle.is-checked {", 1)[1].split("}", 1)[0]
    assert "background: var(--dco-dispatch-fill);" in rotate
    assert "background: var(--alm-accent, #2563eb);" not in rotate
    assert ".dco-fast-entry-shell .dco-corner-edges-summary" in dark
    assert ".dco-fast-entry-shell .dco-special-edges-disabled" in dark
    assert "background: var(--alm-control-surface, #262626);" in dark
    assert "color: var(--alm-list-header-ink, #e5e5e5);" in dark
    assert "color: var(--alm-text-subtle, #98a2b3);" in dark
    assert "border-color: var(--alm-control-border, #303030);" in dark
    assert ".dco-fast-entry-shell .dco-clipped-corner-row .dco-col-edges" in dark
    assert ".dco-fast-entry-shell .dco-special-row .dco-col-edges" in dark
    assert "background: var(--alm-card, #1c1c1c);" in dark
    assert ".dco-operator-form .dco-col-edges" not in dark
    assert ".dco-operator-form .dco-corner-edges-summary" not in dark
    assert "#fffaf0" not in dark
    assert "#ffffff" not in dark.split('[data-theme="dark"] .dco-fast-entry-shell .dco-corner-edges-summary {', 1)[0]

    light_tabs = css.split('[data-theme="dark"] .dco-operator-form .dco-sticky-tabs .nav-link.active,', 1)[0]
    assert "background: var(--alm-primary, #172033) !important;" in light_tabs
    assert "background:#fffaf0" in operator or "background:#fffaf0;" in operator.replace(" ", "")
    assert "background:#fffaf0;" in operator.replace(" ", "")
    assert "[data-theme=\"dark\"]" not in operator

    assert "background:var(--alm-primary,#172033)!important;" in owner
    assert '[data-theme="dark"] .dco-fast-entry-shell .dco-fast-table' in owner
    assert ".dco-operator-form .dco-fast-table" not in owner
    assert "background:var(--dco-dispatch-fill, color-mix(in srgb, var(--alm-accent, #2563eb) 18%, var(--alm-nav-dock, #1c1c1c)))!important;" in owner
    assert "background:#b5701c!important;" in owner
    header = text(ROOT / "public" / "css" / "door_cutting_order_unified_desktop_header.css")
    assert "background: color-mix(in srgb, var(--alm-accent, #60a5fa) 18%, transparent) !important;" in header
    assert "--alm-accent: #2563eb;" in text(ROOT / "public" / "css" / "almdina_design_tokens.css")


def test_checked_rotation_uses_the_default_edge_fill_in_both_themes():
    css = text(PRESENTATION_CSS)
    operator = text(OPERATOR)
    keyboard = text(PUBLIC / "order_entry" / "measurements" / "door_cutting_order_keyboard_columns_ux.js")
    structure = text(ROOT / "public" / "css" / "door_cutting_order_measurement_structure.css")
    dispatch_fill = "color-mix(in srgb, var(--alm-accent, #2563eb) 18%, var(--alm-nav-dock, #1c1c1c))"

    assert "background:var(--alm-primary,#172033)" in operator.replace(" ", "")
    assert f"--dco-dispatch-fill: {dispatch_fill};" in css

    light = css.split(".dco-fast-entry-shell .dco-rotate-toggle.is-checked,", 1)[1].split("}", 1)[0]
    assert "background: var(--alm-primary, #172033);" in light
    assert "border-color: var(--alm-primary, #172033);" in light
    assert "color: var(--alm-on-primary, #fff);" in light
    assert "--alm-accent" not in light

    read_only = css.split(".dco-fast-entry-shell .dco-rotate-toggle.is-checked:disabled,", 1)[1].split("}", 1)[0]
    assert "opacity: 1;" in read_only
    assert "cursor: not-allowed;" in read_only

    dark_desktop = css.split('[data-theme="dark"] .dco-fast-entry-shell .dco-rotate-toggle.is-checked {', 1)[1].split("}", 1)[0]
    dark_edges = css.split(
        '[data-theme="dark"] .dco-fast-entry-shell .dco-col-edges .dco-check-toggle.is-checked:not(.dco-edge-break-toggle) {',
        1,
    )[1].split("}", 1)[0]
    assert "background: var(--dco-dispatch-fill);" in dark_desktop
    assert dark_desktop == dark_edges
    assert "--alm-accent" not in dark_desktop

    dark_mobile = css.split('[data-theme="dark"] .dco-mobile-piece-read-table .dco-rotate-toggle.is-checked {', 1)[1].split("}", 1)[0]
    dark_mobile_edges = css.split(
        '[data-theme="dark"] .dco-mobile-piece-read-table .dco-col-edges .dco-check-toggle.is-checked:not(.dco-edge-break-toggle) {',
        1,
    )[1].split("}", 1)[0]
    assert "background: var(--dco-dispatch-fill) !important;" in dark_mobile
    assert dark_mobile == dark_mobile_edges

    assert ".dco-edge-break-toggle.is-checked" in structure
    assert "background: #b42318;" in structure
    assert "accent-color:var(--alm-primary,#172033);" in keyboard.replace(" ", "")
    assert "indeterminate" in keyboard
