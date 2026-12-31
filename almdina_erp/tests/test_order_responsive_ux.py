from __future__ import annotations

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
HOOKS = ROOT / "frontend_assets.py"
RESPONSIVE_CSS = ROOT / "public" / "css" / "door_cutting_order_responsive.css"
MOBILE_LIST_CSS = ROOT / "public" / "css" / "door_cutting_order_mobile_list.css"
RESPONSIVE_DEVICE = ROOT / "public" / "js" / "responsive_device.js"
MOBILE_CARDS_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "responsive"
    / "door_cutting_order_mobile_cards_ux.js"
)
MOBILE_SMART_TABLE = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "responsive"
    / "door_cutting_order_mobile_smart_table.js"
)
OPERATOR_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "door_cutting_order_operator_ux.js"
)
BULK_ROWS_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "measurements"
    / "door_cutting_order_bulk_rows_ux.js"
)
LIST_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "list_view"
    / "door_cutting_order_list.js"
)
QUICK_ACTIONS_UX = ROOT / "public" / "js" / "shop_floor_quick_actions.js"
SHOP_FLOOR_INBOX = (
    ROOT / "almdina_erp" / "page" / "shop_floor_inbox" / "shop_floor_inbox.js"
)
SHOP_FLOOR_RENDERER = ROOT / "public" / "js" / "shop_floor_inbox" / "renderer.js"


def source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_responsive_presentation_uses_scoped_css_and_a_focused_card_adapter():
    hooks = source(HOOKS)
    css = source(RESPONSIVE_CSS)
    cards = source(MOBILE_CARDS_UX)

    assert 'app_include_css = [' in hooks
    assert '"/assets/almdina_erp/css/door_cutting_order_responsive.css"' in hooks
    assert ".dco-operator-form" in css
    assert ".dco-order-list" in css
    assert ".page-head.dco-responsive-head" in css
    assert "frappe.ui.form.on" not in css
    assert "MutationObserver" not in css
    assert '"public/js/door_cutting_order/responsive/door_cutting_order_mobile_cards_ux.js"' in hooks
    assert '"/assets/almdina_erp/js/responsive_device.js"' in hooks
    assert hooks.index('"public/js/input_stability.js"') < hooks.index(
        '"public/js/door_cutting_order/responsive/door_cutting_order_mobile_cards_ux.js"'
    )
    assert "ResizeObserver" in cards
    assert "MutationObserver" not in cards
    assert "const CARD_CSS" not in cards
    assert ".dco-mobile-piece-cards" in css
    assert ".dco-mobile-piece-read-table" in css
    assert "shouldUseReadTableLayout" in cards
    assert "usesResponsiveScrollTable" in cards
    assert "mobile-piece-layout" in cards


def test_layout_has_explicit_desktop_tablet_phone_and_small_phone_breakpoints():
    css = source(RESPONSIVE_CSS)

    for breakpoint in (
        "@media (max-width: 1200px)",
        "@media (max-width: 900px)",
        "@media (max-width: 720px)",
        "@media (max-width: 480px)",
    ):
        assert breakpoint in css
    assert "orientation: landscape" in css


def test_phone_read_only_measurements_use_smart_table_and_edit_keeps_scroll_table():
    css = source(RESPONSIVE_CSS)
    cards = source(MOBILE_CARDS_UX)
    smart = source(MOBILE_SMART_TABLE)
    hooks = source(HOOKS)

    assert ".dco-mobile-piece-read-table .dco-fast-entry-scroll" in css
    assert ".dco-mobile-piece-read-table .dco-fast-table thead" in css
    assert "width: max(100%, 1180px) !important" in css
    assert "position: sticky !important" in css
    assert ".dco-mobile-piece-read-table .dco-fast-table .dco-col-no" in css
    assert "dco-measurement-readonly-surface" in css
    assert "dco-measurements-mobile-scroll" in cards
    assert ".dco-measurements-card.form-section.dco-measurements-mobile-scroll" in css
    assert "--dco-mobile-measurements-inset: 20px" in css
    assert "padding-inline: var(--dco-mobile-measurements-inset, 20px)" in css
    assert 'classList.toggle("dco-mobile-piece-read-table", useScrollTable)' in cards
    assert "mobile-piece-layout" in cards
    assert "almdina_edit_session_changed" in cards
    assert "function shouldUseSmartReadTable" in cards
    assert "isReadOnly(frm) || !isPhoneSurface(root)" not in cards
    operator = source(OPERATOR_UX)
    assert "function beginMeasurementEdit" in operator
    assert "function previewMeasurementEdit" in operator
    assert "function commitMeasurementEdit" in operator
    assert "function cancelMeasurementEdit" in operator
    assert "function changePieceType" in operator
    assert "function togglePieceCheck" in operator
    assert "function deletePiece" in operator
    assert "function prepareNewPiece" in operator
    assert "changePieceType" in smart
    assert "togglePieceCheck" in smart
    assert "prepareNewPiece" in smart
    assert "AlmdinaBulkPieceRows" in smart
    assert "frm.save" not in smart
    assert "commitCornerResizeIfNeeded" in operator
    assert "beginMeasurementEdit" in smart
    assert "previewMeasurementEdit" in smart
    assert "commitMeasurementEdit" in smart
    assert "frm.dirty" not in smart
    assert "set_value" not in smart
    assert "isPhoneDevice" in cards
    assert 'classList.toggle("dco-mobile-piece-smart-table", useSmartTable)' in cards
    assert ".dco-mobile-piece-smart-table" in css
    assert ".dco-measurements-card.form-section.dco-measurements-mobile-smart" in css
    assert "--dco-mobile-smart-card-inset: 8px" in css
    assert "--dco-mobile-smart-outer-inset: 8px" in css
    assert "width: 100vw" not in css[css.index("--dco-mobile-smart-card-inset") :]
    assert ".dco-mobile-smart-grid" in css
    assert "font-variant-numeric: tabular-nums" in css
    assert "overflow-wrap: anywhere" in css
    assert "mobile-piece-smart-table" in smart
    assert "edge_width_top" in smart and "edge_width_bottom" in smart
    assert "edge_long_left" in smart and "edge_long_right" in smart
    assert "cut_width_cm" not in smart
    assert "frm.dirty" not in smart
    assert "set_value" not in smart
    assert "scrollIntoView" not in smart
    assert "ResizeObserver" not in smart
    assert "MutationObserver" not in smart
    smart_asset = '"public/js/door_cutting_order/responsive/door_cutting_order_mobile_smart_table.js"'
    cards_asset = '"public/js/door_cutting_order/responsive/door_cutting_order_mobile_cards_ux.js"'
    assert smart_asset in hooks
    assert hooks.index(cards_asset) < hooks.index(smart_asset)


def test_phone_inline_measurements_prefer_scroll_table_over_cards():
    cards = source(MOBILE_CARDS_UX)

    assert "usesResponsiveScrollTable" in cards
    assert "dco-measurement-entry-window" in cards
    assert "shouldUseCardLayout" in cards
    assert "return false;" in cards


def test_phone_measurements_use_labelled_cards_without_fixed_table_width():
    css = source(RESPONSIVE_CSS)
    operator = source(OPERATOR_UX)
    bulk = source(BULK_ROWS_UX)

    assert ".dco-mobile-piece-cards .dco-fast-table tbody tr" in css
    assert "grid-template-columns: repeat(6, minmax(0, 1fr))" in css
    assert ".dco-col-width" in css
    assert ".dco-col-length" in css
    assert ".dco-col-qty" in css
    assert "grid-row: 2" in css
    assert "content: attr(data-label)" in css
    assert 'class="dco-help-secondary"' in operator
    assert "width:940px" not in css
    assert "min-width:940px" not in css

    for label_key in (
        "labels.row",
        "labels.type",
        "labels.width",
        "labels.length",
        "labels.quantity",
        "labels.rotation",
        "labels.edges",
        "labels.edgeType",
        "labels.shape",
        "labels.notes",
        "labels.remove",
    ):
        assert f'data-label="${{{label_key}}}"' in operator
    assert 'cell.dataset.label = __("Select row")' in bulk


def test_phone_controls_are_touch_sized_and_primary_surfaces_stack():
    css = source(RESPONSIVE_CSS)

    assert "--dco-touch-target: 44px" in css
    assert "min-height: var(--dco-touch-target)" in css
    assert "--dco-piece-control-height: 42px" in css
    assert ".dco-edge-buttons" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr)) !important" in css
    assert "min-height:48px!important" not in css
    assert ".dco-status-strip" in css
    assert ".dco-cost-kpis" in css
    assert "grid-template-columns: 1fr !important" in css


def test_order_header_tabs_dialogs_and_list_are_viewport_safe():
    css = source(RESPONSIVE_CSS) + source(
        ROOT / "public" / "css" / "door_cutting_order_form_presentation.css"
    )
    list_source = source(LIST_UX)
    toolbar = source(
        ROOT
        / "public"
        / "js"
        / "door_cutting_order"
        / "core"
        / "door_cutting_order_toolbar_stability_ux.js"
    )

    assert ".page-head.dco-responsive-head .page-actions" in css
    assert ".page-head.dco-responsive-head .standard-items-section" in css
    assert 'data-dco-mobile-slot="primary"' in css
    assert 'data-dco-mobile-slot="utility-menu"' in css
    assert "data-dco-mobile-header" in toolbar
    assert "function applyMobileActionSlots" in toolbar
    assert "function reconcileSearchPlacement" in toolbar
    assert "utility-notes" in toolbar
    assert "navbar-modal-search-mobile" in toolbar
    assert ".dco-sticky-tabs" in css
    assert "overflow-x: auto !important" in css
    assert ".dco-special-shape-modal .modal-dialog" in css
    assert ".dco-clipped-corner-modal .modal-dialog" in css
    assert ".dco-large-notes-dialog .modal-dialog" in css
    assert "100dvh" in css
    assert 'root.classList.add("dco-order-list")' in list_source


def test_accessibility_preferences_remain_first_class():
    css = source(RESPONSIVE_CSS)

    assert ":focus-visible" in css
    assert "@media (prefers-reduced-motion: reduce)" in css
    assert "overscroll-behavior-inline: contain" in css
    assert "-webkit-overflow-scrolling: touch" in css


def test_measurement_cards_activate_only_for_a_phone_not_a_narrow_laptop_panel():
    cards = source(MOBILE_CARDS_UX)
    responsive = source(RESPONSIVE_DEVICE)

    assert "const PHONE_SHORT_SIDE_MAX_WIDTH = 600" in responsive
    assert "const PHONE_VIEWPORT_MAX_WIDTH = 900" in responsive
    assert "document.documentElement && document.documentElement.clientWidth" in responsive
    assert "window.innerWidth" in responsive
    assert "window.screen && window.screen.width" in responsive
    assert "window.screen && window.screen.height" in responsive
    assert "function deviceShortSide()" in responsive
    assert "root && root.getBoundingClientRect" in responsive
    assert "Math.min(...widths)" in responsive
    assert "viewport <= PHONE_SHORT_SIDE_MAX_WIDTH" in responsive
    assert "deviceShortSide() <= PHONE_SHORT_SIDE_MAX_WIDTH" in responsive
    assert "window.AlmdinaResponsiveDevice" in cards
    assert 'classList.toggle("dco-mobile-piece-read-table", useScrollTable)' in cards
    assert "return false;" in cards


def test_mobile_order_list_uses_reference_card_and_server_authorized_actions():
    css = source(RESPONSIVE_CSS)
    mobile_css = source(MOBILE_LIST_CSS)
    list_source = source(LIST_UX)
    quick_actions = source(QUICK_ACTIONS_UX)
    inbox_page = source(SHOP_FLOOR_INBOX)
    inbox_renderer = source(SHOP_FLOOR_RENDERER)
    hooks = source(HOOKS)

    assert "window.AlmdinaResponsiveDevice" in list_source
    assert "usesCardLayout" in list_source
    assert 'root.classList.toggle("dco-order-card-layout"' in list_source
    assert 'node.matches(".list-row-container")' in list_source
    assert 'class="dco-mobile-order-card' in list_source
    assert 'class="dco-card-customer-block"' in list_source
    assert 'class="dco-card-header-meta"' in list_source
    assert 'class="dco-card-stage"' in list_source
    assert 'class="dco-card-state-pill"' in list_source
    assert 'class="dco-card-state-icon"' in list_source
    assert 'class="dco-card-order-link"' in list_source
    assert 'class="dco-card-info-grid"' in list_source
    assert 'renderInfoTile("Board color", model.boardColor' in list_source
    assert 'renderInfoTile("Edge color", model.edgeColor' in list_source
    assert 'renderInfoTile("Edge type", model.edgeType' in list_source
    assert '"default_edge_type"' in list_source
    assert 'class="dco-card-workflow"' not in list_source
    assert 'class="dco-card-assignee"' not in list_source
    assert "const quickActions = window.AlmdinaShopFloorQuickActions" in list_source
    assert "quickActions.perform" in list_source
    assert 'matchMedia("(max-width: 600px)")' in list_source
    assert 'if (!applyCardLayoutClass(listview)) {' in list_source
    assert "containers.forEach(removeMobileCard);" in list_source
    assert "ensureMobileCardStylesheet();" in list_source
    assert 'MOBILE_CARD_STYLESHEET_HREF = "/assets/almdina_erp/css/door_cutting_order_mobile_list.css?v=13"' in list_source
    assert ".dco-order-list.dco-order-card-layout" in mobile_css
    scoped_result_rule = mobile_css.split(
        ".dco-order-list.dco-order-card-layout .result {",
        1,
    )[1].split("}", 1)[0]
    assert "height: auto !important;" in scoped_result_rule
    assert "min-height: 100%;" in scoped_result_rule
    assert "max-height:" not in scoped_result_rule
    assert "overflow: hidden" not in scoped_result_rule
    assert "grid-template-columns: repeat(3, minmax(0, 1fr))" in mobile_css
    assert ".dco-card-header-meta" in mobile_css
    assert ".dco-card-stage" in mobile_css
    assert ".dco-card-production-action.is-start" in mobile_css
    assert ".dco-card-production-action.is-finish" in mobile_css
    assert ".dco-card-production-action.is-deliver" in mobile_css
    assert ".dco-card-complete-state" in mobile_css
    assert "function overviewStageLabel(doc)" in list_source
    assert "overview: !personalView" in list_source
    assert ".dco-mobile-order-card.is-ready" in mobile_css
    assert ".dco-mobile-order-card.is-in-progress" in mobile_css
    assert ".dco-mobile-order-card.is-ready-for-delivery" in mobile_css
    assert ".dco-mobile-order-card.is-completed" in mobile_css
    assert ".dco-mobile-order-card.is-delivered" in mobile_css
    assert ".dco-mobile-order-card.is-cancelled" in mobile_css
    assert ".dco-order-card-container > .list-row" in css
    assert ".dco-order-list.dco-order-card-layout .dco-mobile-order-card" in css
    assert "grid-template-columns: repeat(2, minmax(0, 1fr))" in css
    assert ".dco-order-list:not(.dco-order-card-layout)" in css
    assert ".dco-order-list:not(.dco-order-card-layout)" not in mobile_css
    assert "min-width: 980px" in css

    assert '"/assets/almdina_erp/js/shop_floor_quick_actions.js"' in hooks
    assert "services.shop_floor_commands.start_my_stage" in quick_actions
    assert "services.shop_floor_commands.handoff_to_next" in quick_actions
    assert "frappe.db.set_value" not in quick_actions
    assert "/assets/almdina_erp/js/shop_floor_inbox/renderer.js" in inbox_page
    assert "sf-quick-action" in inbox_renderer
    assert 'row.edge_color || "—"' in inbox_renderer
    assert 'row.board_description || "—"' in inbox_renderer


def test_order_list_status_filter_uses_frappe_standard_filter_contract():
    css = source(RESPONSIVE_CSS)
    list_source = source(LIST_UX)

    assert "custom_filter_configs:" in list_source
    assert "if (window.AlmdinaDoorCuttingOrderListUX) return;" in list_source
    assert "function dcoCustomFilterConfigs(existingConfigs)" in list_source
    assert "function removeOrphanCustomFilterControls(root, liveByFieldname)" in list_source
    assert "function statusFilterConfig(options = {})" in list_source
    assert "statusFilterConfig({ localize: false })" in list_source
    assert "assigneeFilterConfig({ localize: false })" in list_source
    assert "priceApprovalFilterConfig({ localize: false })" in list_source
    assert 'PRICE_APPROVAL_FILTER_FIELDNAME = "price_approval_status"' in list_source
    assert "function reconcileStatusFilterLayout(listview)" in list_source
    assert "function reconcileMobileListToolbarLayout(listview)" in list_source
    assert "data-dco-list-toolbar-slot" in list_source
    assert "function hydrateStatusFilterOptions(listview)" in list_source
    assert 'STATUS_FILTER_FIELDNAME = "status"' in list_source
    assert 'STATUS_FILTER_ALL_LABEL = "All statuses"' in list_source
    assert "get_status_filter_options" in list_source
    assert 'label: labelFor("Status")' in list_source
    assert 'field.df.label = translate("Status")' in list_source
    assert ".dco-status-filter-slot" in css
    assert ".dco-order-list .dco-status-filter-slot" in css
    assert ".dco-order-list.dco-order-card-layout .page-form" in css
    assert "data-dco-list-toolbar-slot" in css
    assert "grid-template-columns: repeat(6, minmax(0, 1fr))" in css
    page_form_rule = css.split(".dco-order-list.dco-order-card-layout .page-form {", 1)[1]
    page_form_rule = page_form_rule.split("}", 1)[0]
    assert "repeat(6, minmax(0, 1fr))" not in page_form_rule
    assert "overflow-x: clip" not in page_form_rule
    assert "minmax(0, 1fr) minmax(0, 1fr) var(--dco-list-icon)" in page_form_rule
    assert ':has(.input-group-btn)' in css
    assert "grid-column: 1 / 3" in css
    assert ".match-type-dropdown-btn" in css
    assert ".match-type-dropdown-menu" in css
    assert 'data-dco-list-toolbar-slot="secondary"' in css
    assert "tagToolbarSlot(node, \"secondary\")" in list_source
    assert ".dco-order-list .dco-status-filter-slot > .frappe-control" in css
    assert ".dco-order-list .filter-section" in css
    assert 'root.querySelector(".filter-section")' in list_source
    assert 'filterSection.querySelector(".filter-selector")' in list_source
    assert ".dco-order-list:not(.dco-order-card-layout) .dco-status-filter-slot" not in css
    assert "frappe.get_roles" not in list_source
    assert "in_standard_filter" not in list_source
    assert "STAGE_BY_DEPARTMENT" not in list_source
    assert "current_production_stage.stage_type" not in list_source


def test_desktop_keeps_legacy_ordering_while_mobile_uses_five_states():
    css = source(RESPONSIVE_CSS)
    list_source = source(LIST_UX)

    assert "function applyOperationalRoleRows(listview)" in list_source
    assert "get_order_operational_role_flags" in list_source
    assert "function personalQueueState(doc, flag = {})" in list_source
    assert 'if (status === "Delivered") return "delivered";' in list_source
    assert 'flag.ready_for_delivery === true || status === "Ready for Delivery"' in list_source
    assert 'if (flag.assignment_state === "completed" || status === "Completed") return "completed";' in list_source
    assert "const PERSONAL_QUEUE_SORT_RULES = Object.freeze({" in list_source
    assert 'in_progress: Object.freeze({ rank: 0, field: "start_time", direction: -1 })' in list_source
    assert 'ready: Object.freeze({ rank: 1, field: "assignment_time", direction: 1 })' in list_source
    assert 'ready_for_delivery: Object.freeze({ rank: 2, field: "ready_for_delivery_time", direction: -1 })' in list_source
    assert 'completed: Object.freeze({ rank: 3, field: "completion_time", direction: -1 })' in list_source
    assert 'delivered: Object.freeze({ rank: 4, field: "modified", direction: -1 })' in list_source
    assert "function desktopQueueState(doc, flag = {})" in list_source
    assert 'if (flag.assignment_state === "completed") return "completed";' in list_source
    assert "const DESKTOP_QUEUE_SORT_RULES = Object.freeze({" in list_source
    assert 'in_progress: Object.freeze({ rank: 0, field: "assignment_time", direction: 1 })' in list_source
    assert 'ready: Object.freeze({ rank: 1, field: "assignment_time", direction: 1 })' in list_source
    assert 'completed: Object.freeze({ rank: 2, field: "completion_time", direction: -1 })' in list_source
    assert "function sortPersonalQueueItems(items)" in list_source
    assert "function sortDesktopQueueItems(items)" in list_source
    assert "function sortQueueItemsByRules(items, stateResolver, rules, fallbackState)" in list_source
    assert 'const mobileLayout = root.classList.contains("dco-order-card-layout");' in list_source
    assert "? sortPersonalQueueItems(queueItems)" in list_source
    assert ": sortDesktopQueueItems(queueItems);" in list_source
    assert "function applyOrderedListRows(listview, result, ordered)" in list_source
    assert "orderedItems.map(item => item.container)" in list_source
    assert "const isHistory = mobileLayout" in list_source
    assert ': desktopQueueState(doc, flag) === "completed";' in list_source
    assert 'classList.toggle("dco-list-row-completed"' in list_source
    assert 'classList.toggle("dco-list-row-history-hidden"' in list_source
    assert "function shouldHidePersonalHistoryRow" in list_source
    assert "function isPersonalQueueFinishedState" in list_source
    assert 'state === "ready_for_delivery"' in list_source
    assert "can_view_history" in list_source
    assert "const needsReorder = ordered.some" in list_source
    assert "ordered.forEach(container => result.appendChild(container));" in list_source
    assert ".list-row-container.dco-list-row-completed > .list-row" in css
    assert ".list-row-container.dco-list-row-completed > .list-row .list-row-col" in css
    assert "background: color-mix(in srgb, #16a34a 14%, var(--alm-card, #ffffff)) !important;" in css
    assert "background: #dcfce7 !important;" not in css
    assert ".list-row-container.dco-list-row-history-hidden" in css
    assert "display: none !important;" in css


def test_desktop_list_colors_ready_for_delivery_and_delivered_rows_only():
    css = source(RESPONSIVE_CSS)
    mobile_css = source(MOBILE_LIST_CSS)
    list_source = source(LIST_UX)

    assert "function desktopDeliveryRowState(doc)" in list_source
    assert "function applyDesktopDeliveryRowColors(listview)" in list_source
    assert "applyDesktopDeliveryRowColors(listview)" in list_source
    assert 'dco-list-row-ready-for-delivery' in list_source
    assert 'dco-list-row-delivered' in list_source
    assert 'dco-list-row-cancelled' in list_source
    assert "root.classList.contains(\"dco-order-card-layout\")" in list_source

    desktop_ready = ".dco-order-list:not(.dco-order-card-layout) .list-row-container.dco-list-row-ready-for-delivery"
    desktop_delivered = ".dco-order-list:not(.dco-order-card-layout) .list-row-container.dco-list-row-delivered"
    desktop_cancelled = ".dco-order-list:not(.dco-order-card-layout) .list-row-container.dco-list-row-cancelled"
    assert desktop_ready in css
    assert desktop_delivered in css
    assert desktop_cancelled in css
    assert ".list-row-container.dco-list-row-ready-for-delivery .level-right" in css
    assert ".list-row-container.dco-list-row-delivered .level-right" in css
    assert ".list-row-container.dco-list-row-cancelled .level-right" in css
    assert "background: color-mix(in srgb, #16a34a 8%, var(--alm-card, #ffffff)) !important;" in css
    assert "background: color-mix(in srgb, #047857 22%, var(--alm-card, #ffffff)) !important;" in css
    assert "background: color-mix(in srgb, #b91c1c 18%, var(--alm-card, #ffffff)) !important;" in css
    assert "border-color: #16a34a !important;" in css
    assert "border-color: #047857 !important;" in css
    assert "border-color: #b91c1c !important;" in css
    assert "background: #ecfdf3 !important;" not in css
    assert "background: #a7f3d0 !important;" not in css
    assert "background: #fecaca !important;" not in css
    assert "applyDesktopDeliveryRowColors(listview)" in list_source
    assert 'department === "جاهز للتسليم"' in list_source
    assert 'department === "تم التسليم"' in list_source
    assert 'status === "Cancelled"' in list_source

    assert ".dco-mobile-order-card.is-ready-for-delivery" in mobile_css
    assert "#7c3aed" in mobile_css
    assert ".dco-mobile-order-card.is-delivered" in mobile_css
    assert ".dco-mobile-order-card.is-cancelled" in mobile_css
    assert desktop_ready not in mobile_css
    assert desktop_delivered not in mobile_css
    assert desktop_cancelled not in mobile_css


def test_overview_list_puts_delivered_orders_last_for_view_all_orders():
    list_source = source(LIST_UX)

    assert "function usesOverviewDeliveredLastSort()" in list_source
    assert 'permissions.can("view_all_orders")' in list_source
    assert 'user === "Administrator"' in list_source
    assert 'function sortOverviewListItems(items, sortOrder = "desc")' in list_source
    assert "const OVERVIEW_LIST_SORT_RULES = Object.freeze({" in list_source
    assert 'delivered: Object.freeze({ rank: 1, field: "modified", direction: -1 })' in list_source
    assert 'const OVERVIEW_DEFAULT_SORT_FIELD = "__dco_default_sort"' in list_source
    assert 'const OVERVIEW_DEFAULT_SORT_LABEL = "Default sort"' in list_source
    assert "function isOverviewDefaultSortActive(listview)" in list_source
    assert "function shouldSelectOverviewDefaultSort(sortBy, storage)" in list_source
    assert "function installOverviewDefaultSort(listview)" in list_source
    assert "function patchOverviewSortSelectorSql(selector)" in list_source
    assert "function syncSortSelectorOrderButton(selector, sortOrder)" not in list_source
    assert "function patchOverviewSortSelectorSetValue(selector)" not in list_source
    assert "function patchOverviewSortSelectorChange(listview, selector)" not in list_source
    assert "installOverviewDefaultSort(listview)" in list_source
    assert "function overviewListOrderBy(" not in list_source
    assert "IN ('Delivered')" not in list_source
    assert "installOverviewListSort" not in list_source
    assert "args.order_by = overviewListOrderBy" not in list_source
    assert "if (isOverviewDefaultSortActive(listview)) {" in list_source
    assert "reorderOverviewListRows(listview, result);" in list_source
    assert '"modified"' in list_source
    assert "if (!personalView)" in list_source
    personal_block = list_source.split("if (!personalView) {", 1)[1]
    assert "sortPersonalQueueItems(queueItems)" not in personal_block.split("return;", 1)[0]
