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
            <main class="almdina-ui">
                <div class="alm-toolbar"><span class="alm-toolbar__kicker">Filters</span></div>
                <button class="btn alm-btn-primary">Create</button>
                <button class="btn alm-btn-secondary">Options</button>
                <div class="modal"><div class="frappe-control"><input class="form-control" placeholder="Search"></div></div>
                <div class="grid-body"><div class="editable-row"><div class="frappe-control"><input class="form-control" placeholder="Width"></div></div></div>
            </main>
            <div class="layout-main-section"><div class="frappe-list"><div class="list-row-container"><div class="list-subject"><a href="#">Order</a></div></div></div></div>`;
    }""", direction)
    # Minimal native markup/paint contract from Frappe 16.60.2 Espresso
    # legacy.css + desk/dark.scss. The application CSS below is unmodified.
    page.add_style_tag(content="""
        :root {--surface-base:#fff;--surface-gray-2:#eee;--ink-gray-8:#222;
        --outline-gray-1:#ddd;--control-bg:var(--surface-gray-2);
        --text-color:var(--ink-gray-8);--border-color:var(--outline-gray-1);}
        [data-theme="dark"] {color-scheme:dark;--gray-800:#282828;--gray-900:#171717;}
        [data-theme="dark"] .modal,[data-theme="dark"] .form-in-grid
        {--control-bg:var(--gray-800);--border-color:var(--gray-800);}
        [data-theme="dark"] .grid-body .editable-row
        {--control-bg:var(--gray-900);--input-disabled-bg:var(--gray-800);}
        body {background:var(--bg-color,var(--alm-card));color:var(--text-color);padding:16px;}
        .form-control {background:var(--control-bg);color:var(--text-color);border:0;padding:8px;}
    """)
    for name in ("almdina_design_tokens", "almdina_components", "almdina_patterns",
                 "almdina_desk_theme", "almdina_list_table"):
        page.add_style_tag(path=str(ROOT / "almdina_erp/public/css" / f"{name}.css"))

    def paint(selector, property_name, pseudo=None):
        return page.locator(selector).evaluate(
            "(el,args)=>getComputedStyle(el,args[1]).getPropertyValue(args[0])",
            [property_name, pseudo],
        )

    def theme(value):
        page.evaluate("value=>document.documentElement.dataset.theme=value", value)

    def light_paints():
        return [paint(".list-subject a", "color"), paint(".alm-toolbar__kicker", "color"),
                paint(".alm-btn-primary", "background-color"), paint(".modal input", "background-color")]

    theme("light")
    light = light_paints()
    assert light == ["rgb(37, 99, 235)", "rgb(23, 32, 51)", "rgb(23, 32, 51)", "rgb(238, 238, 238)"]
    theme("dark")
    assert paint("body", "background-color") == "rgb(18, 22, 30)"
    assert paint(".list-subject a", "color") == "rgb(96, 165, 250)"
    assert paint(".alm-toolbar__kicker", "color") == "rgb(96, 165, 250)"
    assert paint(".alm-btn-primary", "background-color") == "rgb(219, 228, 240)"
    for selector in (".modal input", ".editable-row input"):
        assert paint(selector, "background-color") == "rgb(32, 41, 58)"
        assert paint(selector, "color", "::placeholder") == "rgb(161, 174, 194)"
        assert "rgb(102, 117, 140)" in paint(selector, "box-shadow")
        page.locator(selector).focus()
        assert "rgb(96, 165, 250)" in paint(selector, "box-shadow")
        page.locator(selector).blur()
    page.screenshot(path=str(Path(os.environ.get("RUNNER_TEMP", "/tmp")) / f"masar-theme-dark-{direction}.png"))
    theme("light")
    assert light_paints() == light
    page.screenshot(path=str(Path(os.environ.get("RUNNER_TEMP", "/tmp")) / f"masar-theme-light-{direction}.png"))
    page.close()
