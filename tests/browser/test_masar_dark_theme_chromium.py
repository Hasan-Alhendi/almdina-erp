"""Computed-style regression for shared theme CSS, not a live Frappe site."""
import os
from pathlib import Path

import pytest

from test_error_diagnostics_chromium import ROOT, browser, origin  # noqa: F401


@pytest.mark.parametrize(("width", "direction"), [(1200, "ltr"), (390, "rtl")])
def test_shared_theme_switch_and_local_controls(browser, origin, width, direction):
    page = browser.new_page(viewport={"width": width, "height": 700})
    page.goto(origin)
    page.evaluate("""dir => {
        document.documentElement.dir = dir;
        document.body.innerHTML = `
            <header class="navbar"></header>
            <aside class="body-sidebar"><div class="body-sidebar-top"></div></aside>
            <div class="dock"></div>
            <div class="page-container">
                <div class="page-head"><div class="container"><div class="page-head-content"><button class="es-button icon-btn"></button><button class="es-button" data-variant="solid"></button><button class="es-button" data-variant="ghost"></button></div></div></div>
                <div class="page-body">
                    <div class="layout-main">
                        <div class="layout-main-section-wrapper">
                            <div class="layout-main-section frappe-card">
                                <div class="page-form list-filter"><input class="form-control" placeholder="Find"><button class="es-button filter-button"></button></div>
                                <div class="std-form-layout"><div class="form-layout"><div class="form-page"><div class="like-disabled-input">Locked</div></div></div></div>
                                <div class="number-widget-box"></div>
                                <div class="frappe-list"><div class="list-row-head"></div><div class="list-row-container"><div class="list-subject"><a href="#">Order</a></div></div></div>
                                <div class="form-grid"><div class="grid-heading-row"></div><div class="grid-body"></div></div>
                                <div class="datatable"><div class="dt-cell"></div><div class="dt-cell dt-cell--header"></div></div>
                            </div>
                            <div class="layout-main-section frappe-card form-only"><div class="page-form"></div></div>
                        </div>
                    </div>
                </div>
            </div>
            <main class="almdina-ui">
                <div class="alm-toolbar"><span class="alm-toolbar__kicker">Filters</span></div>
                <button class="btn alm-btn-primary">Create</button>
                <button class="btn alm-btn-secondary">Options</button>
                <div class="modal"><div class="frappe-control"><input class="form-control" placeholder="Search"></div></div>
                <div class="grid-body"><div class="editable-row"><div class="frappe-control"><input class="form-control" placeholder="Width"></div></div></div>
                <div class="popover"></div>
                <div class="dco-invoice-total-card"><b class="dco-invoice-total-amount">$ 100.00</b></div>
                <div class="dco-invoice-total-card is-pending"><b class="dco-invoice-total-amount">$ 80.00</b></div>
            </main>`;
    }""", direction)
    # Minimal native markup/paint contract from Frappe 16.60.2 Espresso
    # legacy.css + desk/dark.scss. The application CSS below is unmodified.
    page.add_style_tag(content="""
        :root {--surface-base:#fff;--surface-gray-2:#eee;--ink-gray-8:#222;
        --outline-gray-1:#ddd;--control-bg:var(--surface-gray-2);
        --card-bg:var(--surface-base);--text-color:var(--ink-gray-8);
        --border-color:var(--outline-gray-1);}
        [data-theme="dark"] {color-scheme:dark;--gray-800:#282828;--gray-900:#171717;}
        [data-theme="dark"] .modal,[data-theme="dark"] .form-in-grid
        {--control-bg:var(--gray-800);--border-color:var(--gray-800);}
        [data-theme="dark"] .grid-body .editable-row
        {--control-bg:var(--gray-900);--input-disabled-bg:var(--gray-800);}
        body {background:var(--bg-color,var(--alm-card));color:var(--text-color);padding:16px;}
        .page-container,.page-head {background:var(--bg-color,transparent);}
        .page-body,.layout-main,.layout-main-section-wrapper {background:transparent;}
        .navbar {background:var(--navbar-bg,transparent);}
        .body-sidebar {background:var(--desk-sidebar-bg,transparent);}
        .dock {background:var(--dock-bg,var(--desk-sidebar-bg,transparent));}
        .layout-main-section.frappe-card,.std-form-layout>.form-layout>.form-page {background-color:var(--card-bg);}
        .page-form {background-color:var(--card-bg);}
        .es-button {--bt-fill-bg:var(--surface-gray-2);background:var(--bt-fill-bg);}
        .es-button[data-variant="solid"] {background:var(--btn-primary,#172033);}
        .es-button[data-variant="ghost"] {background:transparent;}
        .number-widget-box {background-color:var(--surface-base);}
        .modal {background:var(--modal-bg,var(--surface-base));}
        .popover {background:var(--popover-bg,var(--surface-base));}
        .form-control {background:var(--control-bg);color:var(--text-color);border:0;padding:8px;}
        .form-control:disabled,.form-control[readonly] {background-color:var(--input-disabled-bg,var(--control-bg));}
        .like-disabled-input {background-color:var(--disabled-control-bg,var(--control-bg));}
    """)
    for name in ("almdina_design_tokens", "almdina_components", "almdina_patterns",
                 "almdina_desk_theme", "almdina_list_table"):
        page.add_style_tag(path=str(ROOT / "almdina_erp/public/css" / f"{name}.css"))

    # Install the real presenter stylesheet via its existing print-only render
    # path. The amounts above are fixtures for the normal and pending states.
    page.add_script_tag(path=str(ROOT / "almdina_erp/public/js/door_cutting_order/costing/door_cutting_order_cost_presenter.js"))
    page.evaluate("""() => {
        window.AlmdinaPermissions = {can: capability => capability === 'print_customer_invoice'};
        window.frappe = {utils: {escape_html: value => value}};
        window.AlmdinaOrderCostUX.render({fields_dict: {order_cost_invoice_html: {$wrapper: {html() {}}}}});
    }""")

    def paint(selector, property_name, pseudo=None):
        return page.locator(selector).evaluate(
            "(el,args)=>getComputedStyle(el,args[1]).getPropertyValue(args[0])",
            [property_name, pseudo],
        )

    def theme(value):
        page.evaluate("""async value => {
            document.documentElement.dataset.theme = value;
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            await Promise.all(document.getAnimations()
                .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
                .map(animation => animation.finished.catch(() => {})));
        }""", value)

    def light_paints():
        return [paint(".list-subject a", "color"), paint(".alm-toolbar__kicker", "color"),
                paint(".alm-btn-primary", "background-color"), paint(".modal input", "background-color"),
                paint(".dco-invoice-total-card:not(.is-pending) .dco-invoice-total-amount", "color"),
                paint(".dco-invoice-total-card.is-pending .dco-invoice-total-amount", "color"),
                paint(".dco-invoice-total-card:not(.is-pending) .dco-invoice-total-amount", "background-color"),
                paint(".dco-invoice-total-card.is-pending .dco-invoice-total-amount", "background-color")]

    theme("light")
    light = light_paints()
    assert light == ["rgb(37, 99, 235)", "rgb(23, 32, 51)", "rgb(23, 32, 51)", "rgb(238, 238, 238)",
                     "rgb(180, 83, 9)", "rgb(180, 83, 9)", "rgb(255, 255, 255)", "rgb(255, 255, 255)"]
    theme("light")
    assert paint(".form-page", "background-color") == "rgb(255, 255, 255)"
    assert paint(".layout-main-section.form-only", "background-color") == "rgb(255, 255, 255)"
    assert paint(".layout-main-section:has(.frappe-list)", "background-color") == "rgb(255, 255, 255)"
    assert paint(".body-sidebar", "background-color") == "rgb(23, 32, 51)"
    assert paint(".dock", "background-color") == "rgb(23, 32, 51)"
    assert paint(".body-sidebar-top", "background-color") == "rgba(0, 0, 0, 0)"
    assert paint(".layout-main-section:has(.frappe-list) > .page-form", "background-color") == "rgb(255, 255, 255)"
    assert paint(".page-form .form-control", "background-color") == "rgb(238, 238, 238)"
    assert paint(".page-head .es-button:not([data-variant])", "background-color") == "rgb(238, 238, 238)"
    theme("dark")
    page_floor = "rgb(23, 23, 23)"
    for selector in ("body", ".page-container", ".layout-main-section:has(.frappe-list)", ".layout-main-section.form-only", ".form-page"):
        assert paint(selector, "background-color") == page_floor, selector
    if width > 600:
        assert paint(".page-head", "background-color") == "rgba(0, 0, 0, 0)"
        assert paint(".page-head-content", "background-color") == "rgb(28, 28, 28)"
    else:
        assert paint(".page-head", "background-color") == "rgb(28, 28, 28)"
    assert paint(".navbar", "background-color") == "rgb(28, 28, 28)"
    for selector in (".page-body", ".layout-main", ".layout-main-section-wrapper"):
        assert paint(selector, "background-color") == "rgba(0, 0, 0, 0)", selector
    assert paint(".frappe-list", "background-color") == "rgb(28, 28, 28)"
    assert paint(".list-row-container", "border-bottom-color") == "rgb(48, 48, 48)"
    assert paint(".form-grid", "background-color") == "rgb(28, 28, 28)"
    assert paint(".grid-heading-row", "background-color") == "rgb(32, 32, 32)"
    assert paint(".form-grid .grid-body", "background-color") == "rgb(28, 28, 28)"
    assert paint(".datatable .dt-cell:not(.dt-cell--header)", "background-color") == "rgb(28, 28, 28)"
    assert paint(".dt-cell--header", "background-color") == page_floor
    assert paint(".layout-main-section:has(.frappe-list) > .page-form", "background-color") == "rgb(28, 28, 28)"
    assert paint(".page-form .form-control", "background-color") == "rgb(28, 28, 28)"
    assert paint(".page-form .es-button", "background-color") == "rgb(28, 28, 28)"
    assert paint(".page-head .es-button:not([data-variant])", "background-color") == "rgb(28, 28, 28)"
    assert paint(".page-head .es-button[data-variant='solid']", "background-color") == "rgb(219, 228, 240)"
    assert paint(".page-head .es-button[data-variant='ghost']", "background-color") == "rgba(0, 0, 0, 0)"
    assert paint(".form-only > .page-form", "background-color") == "rgb(28, 28, 28)"
    assert paint(".like-disabled-input", "background-color") == page_floor
    assert paint(".list-row-head", "background-color") == "rgb(38, 38, 38)"
    assert paint(".list-row-head", "color") == "rgb(229, 229, 229)"
    assert paint(".list-row-head", "border-bottom-color") == "rgb(54, 54, 54)"
    assert paint(".list-row-head", "border-bottom-width") == "1px"
    assert paint(".list-row-head", "border-end-start-radius") == "0px"
    assert paint(".list-row-head", "font-weight") == "600"
    assert paint(".number-widget-box", "background-color") == "rgb(28, 28, 28)"
    assert paint(".body-sidebar", "background-color") == "rgb(28, 28, 28)"
    assert paint(".body-sidebar-top", "background-color") == "rgba(0, 0, 0, 0)"
    assert paint(".dock", "background-color") == "rgb(28, 28, 28)"
    assert paint(".body-sidebar", "border-right-color") == "rgb(48, 48, 48)"
    assert paint(".navbar", "background-color") == "rgb(28, 28, 28)"
    assert paint(".list-subject a", "color") == "rgb(96, 165, 250)"
    assert paint(".alm-toolbar__kicker", "color") == "rgb(96, 165, 250)"
    assert paint(".alm-btn-primary", "background-color") == "rgb(219, 228, 240)"
    assert paint(".frappe-list", "background-color") == "rgb(28, 28, 28)"
    assert paint(".modal", "background-color") == "rgb(28, 28, 28)"
    assert paint(".popover", "background-color") == "rgb(34, 38, 45)"
    for state, ink in ((":not(.is-pending)", "rgb(230, 234, 240)"), (".is-pending", "rgb(251, 191, 36)")):
        selector = f".dco-invoice-total-card{state} .dco-invoice-total-amount"
        assert paint(selector, "background-color") == "rgb(38, 38, 38)"
        assert paint(selector, "color") == ink
    for selector in (".modal input", ".editable-row input"):
        assert paint(selector, "background-color") == "rgb(38, 38, 38)"
        assert paint(selector, "color", "::placeholder") == "rgb(161, 174, 194)"
        assert "rgb(48, 48, 48)" in paint(selector, "box-shadow")
        page.locator(selector).focus()
        assert "rgb(96, 165, 250)" in paint(selector, "box-shadow")
        page.locator(selector).blur()
    page.locator(".list-row-container").hover()
    assert paint(".list-row-container", "background-color") == "rgb(42, 42, 42)"
    page.locator(".modal .frappe-control").evaluate("el=>el.classList.add('has-error')")
    assert "rgb(248, 113, 113)" in paint(".modal input", "box-shadow")
    page.locator(".modal input").focus()
    assert "rgb(96, 165, 250)" in paint(".modal input", "box-shadow")
    page.locator(".modal input").blur()
    page.locator(".modal .frappe-control").evaluate("el=>el.classList.remove('has-error')")
    for attr in ("readonly", "disabled"):
        page.locator(".modal input").evaluate("(el,attr)=>el.setAttribute(attr,'')", attr)
        assert paint(".modal input", "box-shadow") == "none"
        assert paint(".modal input", "background-color") == page_floor
        page.locator(".modal input").evaluate("(el,attr)=>el.removeAttribute(attr)", attr)
    page.screenshot(path=str(Path(os.environ.get("RUNNER_TEMP", "/tmp")) / f"masar-theme-dark-{direction}.png"))
    theme("light")
    assert light_paints() == light
    assert paint(".form-page", "background-color") == "rgb(255, 255, 255)"
    assert paint(".layout-main-section.form-only", "background-color") == "rgb(255, 255, 255)"
    assert paint(".layout-main-section:has(.frappe-list)", "background-color") == "rgb(255, 255, 255)"
    assert paint(".body-sidebar", "background-color") == "rgb(23, 32, 51)"
    assert paint(".dock", "background-color") == "rgb(23, 32, 51)"
    assert paint(".layout-main-section:has(.frappe-list) > .page-form", "background-color") == "rgb(255, 255, 255)"
    assert paint(".page-form .form-control", "background-color") == "rgb(238, 238, 238)"
    assert paint(".page-head .es-button:not([data-variant])", "background-color") == "rgb(238, 238, 238)"
    assert paint(".page-head", "background-color") == "rgba(0, 0, 0, 0)"
    assert paint(".frappe-list", "background-color") == "rgb(255, 255, 255)"
    assert paint(".form-grid", "background-color") == "rgba(0, 0, 0, 0)"
    assert paint("body", "background-color") != "rgb(23, 23, 23)"
    page.screenshot(path=str(Path(os.environ.get("RUNNER_TEMP", "/tmp")) / f"masar-theme-light-{direction}.png"))
    page.close()
