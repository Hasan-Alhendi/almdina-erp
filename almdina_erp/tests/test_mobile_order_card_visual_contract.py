from __future__ import annotations

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
MOBILE_LIST_CSS = ROOT / "public" / "css" / "door_cutting_order_mobile_list.css"
LIST_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "list_view"
    / "door_cutting_order_list.js"
)


def source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_mobile_card_matches_approved_reference_hierarchy() -> None:
    css = source(MOBILE_LIST_CSS)
    js = source(LIST_UX)

    # Card-only scope: desktop/table presentation must remain outside this layer.
    assert ".dco-order-list.dco-order-card-layout" in css
    assert ".dco-order-list:not(.dco-order-card-layout)" not in css

    # Reference hierarchy: customer + stage/status, clickable order ID, three equal
    # information tiles, full-width date, then one state-aware CTA.
    for marker in (
        'class="dco-card-customer-block"',
        'class="dco-card-header-meta"',
        'class="dco-card-stage"',
        'class="dco-card-state-pill"',
        'class="dco-card-order-link"',
        'class="dco-card-info-grid"',
        'class="dco-card-date-row"',
    ):
        assert marker in js

    assert 'renderInfoTile("Board color", model.boardColor' in js
    assert 'renderInfoTile("Edge color", model.edgeColor' in js
    assert 'renderInfoTile("Edge type", model.edgeType' in js
    assert '"default_edge_type"' in js
    assert 'class="dco-card-workflow"' not in js
    assert 'class="dco-card-assignee"' not in js

    assert "grid-template-columns: repeat(3, minmax(0, 1fr))" in css
    assert ".dco-card-header-meta" in css
    assert ".dco-card-stage" in css
    assert ".dco-card-date-row" in css
    assert ".dco-card-production-action.is-start" in css
    assert ".dco-card-production-action.is-finish" in css
    assert ".dco-card-complete-state" in css

    # The three approved visual states have separate themes.
    assert ".dco-mobile-order-card.is-ready" in css
    assert ".dco-mobile-order-card.is-in-progress" in css
    assert ".dco-mobile-order-card.is-completed" in css
    assert 'label: "Ready to start"' in js
    assert 'label: "In progress"' in js
    assert 'label: "Order completed"' in js
    assert 'dir="${escapeHtml(uiDirection())}"' in js
    assert 'dir="rtl"' not in js
    order_row = css.split(".dco-card-order-row {", 1)[1].split("}", 1)[0]
    order_label = css.split(".dco-card-order-label {", 1)[1].split("}", 1)[0]
    order_link = css.split(".dco-card-order-link {", 1)[1].split("}", 1)[0]
    assert "direction: ltr" not in order_row
    assert "direction: rtl" not in order_row
    assert "direction: inherit" in order_label
    assert "direction: rtl" not in order_label
    assert "direction: ltr" in order_link
    assert "text-align: start" in order_link
    assert "text-align: left" not in order_link


def test_mobile_list_shell_does_not_paint_a_panel_behind_cards() -> None:
    css = source(MOBILE_LIST_CSS)
    shell_selector = ".dco-order-list.dco-order-card-layout .layout-main-section .frappe-list,"
    shell = css.split(shell_selector, 1)[1].split("}", 1)[0]
    assert ".result-container" in shell
    assert "background: transparent;" in shell
    assert "background-color: transparent;" in shell
    assert "border: 0;" in shell
    assert "border-radius: 0;" in shell
    assert "box-shadow: none;" in shell
    assert "padding" not in shell
    assert "data-theme" not in shell
    assert ".dco-mobile-order-card" not in shell
    assert ".list-paging" not in shell
    assert '[data-theme="dark"] .dco-order-list.dco-order-card-layout .frappe-list' not in css
    assert '[data-theme="light"] .dco-order-list.dco-order-card-layout .frappe-list' not in css
    assert "--dco-card-bg: var(--alm-card, #ffffff);" in css
    assert "--dco-card-bg: var(--alm-nav-dock);" in css
    assert "border-radius: 22px;" in css
    assert "padding: 6px 8px 24px;" in css
    assert "margin-block: 14px;" in css


def test_mobile_card_keeps_server_authorized_actions_as_the_only_action_source() -> None:
    js = source(LIST_UX)

    assert "const quickActions = window.AlmdinaShopFloorQuickActions" in js
    assert "quickActions.actionFor(context)" in js
    assert "authorized.canStart === true" in js
    assert "authorized.canHandoff === true" in js
    assert "quickActions.perform(context" in js
    assert "frappe.confirm(" in js
