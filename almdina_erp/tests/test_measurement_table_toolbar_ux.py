from __future__ import annotations

from pathlib import Path


APP_ROOT = Path(__file__).resolve().parents[1]
COMPACT = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "measurements"
    / "door_cutting_order_compact_measurements_ux.js"
)
ACTIONS = (
    APP_ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "measurements"
    / "door_cutting_order_measurement_actions_ux.js"
)


def _compact() -> str:
    return COMPACT.read_text(encoding="utf-8")


def _actions() -> str:
    return ACTIONS.read_text(encoding="utf-8")


def test_measurement_toolbar_icon_actions_are_owned_by_actions_ux():
    actions = _actions()

    assert "function decorateToolbarIconButton" in actions
    assert 'button.setAttribute("aria-label", resolvedLabel)' in actions
    assert "button.innerHTML = toolbarIconSvg(kind)" in actions
    assert 'kind: "print"' in actions
    assert 'kind: "expand"' in actions
    assert 'if (!button.querySelector("svg"))' in actions
    assert "printButton.textContent" not in actions
    assert "MutationObserver" not in actions.split("function ensureActions", 1)[1].split(
        "function schedule", 1
    )[0]


def test_measurement_toolbar_follows_page_direction_in_normal_flow():
    compact = _compact()

    assert ".dco-fast-entry-toolbar{" in compact
    assert "flex-wrap:wrap !important;" in compact
    assert ".dco-fast-entry-toolbar>.dco-measurement-table-actions" in compact
    assert "direction:inherit;" in compact
    assert "margin-inline-start:auto !important;" in compact
    assert "direction:ltr;" not in compact
    assert "width:32px !important;" in compact
    assert "min-height:42px !important;" in compact


def test_measurement_toolbar_shows_only_measurement_table_title():
    compact = _compact()

    assert '__("Door Measurements Table")' in compact
    assert "جدول قياسات الدرف" not in compact
    assert 'class="dco-measurement-title"' in compact
    assert ".dco-fast-entry-toolbar>.dco-fast-readonly-note" in compact
    assert ".dco-fast-entry-toolbar>.dco-order-edge-color-badge" in compact
    assert "display:none !important;" in compact
    assert "إدخال سريع:" not in compact
    assert "القشاط: نقرة" not in compact
    assert "الأسهم للتنقل بين الحقول" not in compact


def test_enlarged_toolbar_reuses_the_normal_print_icon_and_a_collapse_exit():
    actions = _actions()
    print_svg = actions.split("function printIconSvg()", 1)[1].split("function entryWindowIcon", 1)[0]
    assert 'd="M7 8V4h10v4"' in print_svg
    assert actions.count('d="M7 8V4h10v4"') == 1
    assert 'print: printIconSvg()' in actions
    assert 'if (kind === "print") return printIconSvg();' in actions
    assert 'd="M7 9V4h10v5"' not in actions
    assert 'd="M10 7h6v10H10z"' not in actions
    assert 'd="M15 6l-6 6 6 6"' in actions
    assert 'scaleX(-1)' not in actions
    assert 'd="M12 20h9"' in actions
    assert 'd="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"' in actions
    assert 'd="M4 14h6v6"' not in actions
    assert 'd="M4 18.5V20h1.5L17 8.5 15.5 7 4 18.5z"' not in actions
    assert "background:var(--alm-card,#ffffff)!important" in actions
    assert ".dco-measurement-table-actions .dco-toolbar-icon-button svg{width:16px;height:16px;" in actions
    assert ".dco-entry-window-icon-button svg{width:16px;height:16px;" in actions


def test_compact_toolbar_polish_does_not_rewrite_action_icons():
    compact = _compact()

    assert "function polishToolbar(root)" in compact
    assert "compactReadonlyNote(root);" in compact
    assert 'printButton.innerHTML = toolbarIconSvg("print")' not in compact
    assert 'openButton.innerHTML = toolbarIconSvg("expand")' not in compact
    assert "compactIconReady" not in compact
