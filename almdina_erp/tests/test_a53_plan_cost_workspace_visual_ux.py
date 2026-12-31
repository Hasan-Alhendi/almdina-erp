from __future__ import annotations

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
VISUAL = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_plan_cost_workspace_visual_ux.js"
)
MANIFEST = ROOT / "frontend_assets.py"
REGISTRY = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_workspace_asset_registry.js"
)


def source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def dco_assets() -> str:
    manifest = source(MANIFEST)
    # The synchronous DocType entry now awaits the content-hashed form bundle.
    entry = manifest.split('"Door Cutting Order": [', 1)[1].split(
        '],\n    "Edge Banding Type"', 1
    )[0]
    assert "door_cutting_order_form_asset_bootstrap.js" in entry
    bundle = manifest.split("door_cutting_order_form_bundle_sources = [", 1)[1].split(
        "\n]", 1
    )[0]
    return entry + "\n" + bundle


def test_a53_visual_layer_loads_after_edit_coordinator_before_lazy_plan_field_owner() -> None:
    assets = dco_assets()
    registry = source(REGISTRY)
    visual = (
        '"public/js/door_cutting_order/core/'
        'door_cutting_order_plan_cost_workspace_visual_ux.js"'
    )
    coordinator = (
        '"public/js/door_cutting_order/core/door_cutting_order_page_edit_action_ux.js"'
    )
    field_owner = "door_cutting_order_plan_field_access_adapter.js"

    # A5.3 remains an eager, transport-free document visual decorator and still
    # follows the page edit coordinator on the first-open path.
    assert assets.count(visual) == 1
    assert assets.index(coordinator) < assets.index(visual)

    # The final Plan field-access owner is deliberately lazy in P2. It must not
    # return to the critical path, and it remains the final Plan feature asset.
    assert field_owner not in assets
    assert registry.count(field_owner) == 1
    plan_bundle = registry.split("plan: Object.freeze({", 1)[1].split(
        "cost: Object.freeze({", 1
    )[0]
    assert plan_bundle.rfind(field_owner) > plan_bundle.rfind(
        "door_cutting_order_plan_settings_summary_ux.js"
    )


def test_a53_visual_layer_is_snapshot_only_and_transport_free() -> None:
    visual = source(VISUAL)

    assert "AlmdinaPlanWorkspaceState" in visual
    assert "AlmdinaCostWorkspaceState" in visual
    assert 'typeof owner.snapshot === "function"' in visual
    assert '"almdina:plan-workspace-updated"' in visual
    assert '"almdina:cost-workspace-updated"' in visual
    assert 'context.scheduleFrame(frm, "a53-plan-cost-workspace-visuals"' in visual

    for forbidden in (
        "frappe.call",
        "frm.call",
        "frm.save(",
        "frm.reload_doc",
        "frm.set_value",
        "ignore_permissions",
        "beginEdit(",
        "patchDraft(",
        "cancelEdit(",
        "saveSettings(",
        ".load(frm",
    ):
        assert forbidden not in visual

    # A5.3 must not make DCO business fields or role names into visual authority.
    assert "frm.doc." not in visual
    assert "System Manager" not in visual
    assert "Administrator" not in visual


def test_a53_visual_states_are_explicit_accessible_and_arabic_first() -> None:
    visual = source(VISUAL)

    assert 'data-almdina-workspace-kind' in visual
    assert 'data-almdina-workspace-status' in visual
    assert 'data-almdina-workspace-editing' in visual
    assert 'data-almdina-workspace-stale' in visual
    assert 'node.setAttribute("aria-busy", "true")' in visual
    assert 'node.setAttribute("aria-live", "polite")' in visual
    assert '"idle", "loading", "ready", "error"' in visual
    assert "data-dco-edit-banner" in visual
    assert "content:attr(data-dco-edit-banner)" in visual
    assert '[data-fieldname="plan_control_actions"][data-almdina-workspace-editing="1"]::before' in visual
    assert "content:none !important" in visual
    assert "dco-plan-stale-copy" in source(FAST_SAVE := ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_fast_save_ux.js")
    assert 'translateCopy("⚡ Recalculation needed")' in FAST_SAVE.read_text(encoding="utf-8")
    assert "dco-plan-settings-editor__action-bar" in source(VISUAL)
    manifest = (ROOT / "frontend_assets.py").read_text(encoding="utf-8")
    assert "door_cutting_order_plan_workspace_layout.css" in manifest
    assert "door_cutting_order_plan_workspace_shell.css" in manifest
    edit_session = ROOT / "public" / "js" / "door_cutting_order" / "cutting_plan" / "door_cutting_order_plan_edit_session_ux.js"
    assert "dco-plan-settings-edit-active" in edit_session.read_text(encoding="utf-8")


def test_a53_polishes_plan_and_cost_without_replacing_existing_presenters() -> None:
    visual = source(VISUAL)

    for plan_selector in (
        '[data-fieldname="plan_controls_intro"] .dco-plan-intro',
        'dco-plan-settings-readonly[data-almdina-plan-settings-summary-owner="stable"]',
        '[data-fieldname="plan_control_actions"] .dco-plan-settings-editor',
        '[data-fieldname="cutting_plan_html"] .dco-plan-tabs',
        '[data-fieldname="cutting_plan_html"] .dco-plan-workspace-control-row > .dco-plan-context-actions-host',
        '[data-fieldname="cutting_plan_html"] .dco-plan-tab-content',
        '[data-fieldname="cutting_plan_html"] .dco-board-gallery',
    ):
        assert plan_selector in visual

    for cost_selector in (
        ".dco-cost-shell",
        ".dco-cost-section",
        ".dco-cost-table th",
        ".dco-special-price-card",
        ".dco-invoice-total-card",
    ):
        assert cost_selector in visual

    # It decorates the established DOM rather than becoming a second renderer.
    assert "AlmdinaOrderCostUX" not in visual
    assert "AlmdinaPlanTabsUX" not in visual
    assert ".html(" not in visual
    assert "innerHTML" not in visual


def test_plan_edit_surface_styles_stay_scoped_to_the_edit_session() -> None:
    shell = (
        ROOT / "public" / "css" / "door_cutting_order_plan_workspace_shell.css"
    ).read_text(encoding="utf-8")
    layout = (
        ROOT / "public" / "css" / "door_cutting_order_plan_workspace_layout.css"
    ).read_text(encoding="utf-8")
    header = (
        ROOT
        / "public"
        / "js"
        / "door_cutting_order"
        / "responsive"
        / "door_cutting_order_header_ux.js"
    ).read_text(encoding="utf-8") + (
        ROOT / "public" / "css" / "door_cutting_order_form_presentation.css"
    ).read_text(encoding="utf-8")
    presentation_owner = (
        ROOT
        / "public"
        / "js"
        / "door_cutting_order"
        / "core"
        / "door_cutting_order_form_presentation_owner.js"
    ).read_text(encoding="utf-8")
    preview = (
        ROOT
        / "public"
        / "js"
        / "door_cutting_order"
        / "cutting_plan"
        / "door_cutting_order_plan_preview_presenter.js"
    ).read_text(encoding="utf-8")
    renderer = (
        ROOT
        / "public"
        / "js"
        / "door_cutting_order"
        / "cutting_plan"
        / "door_cutting_order_cutting_plan_renderer.js"
    ).read_text(encoding="utf-8")
    edit_session = (
        ROOT
        / "public"
        / "js"
        / "door_cutting_order"
        / "cutting_plan"
        / "door_cutting_order_plan_edit_session_ux.js"
    ).read_text(encoding="utf-8")

    assert "body.dco-plan-settings-edit-active" in shell
    assert ".dco-plan-tabs .btn.is-active" in shell
    assert "dco-plan-settings-editor" in shell
    assert "width: 100%" in shell
    assert "form-tabs-list" not in shell
    assert "border-radius: var(--alm-radius-card, 16px)" in header
    assert "form-tabs-list.dco-sticky-tabs" in header
    assert 'root.querySelector(".form-tabs-list")' in presentation_owner
    assert "dco-sticky-tabs" not in shell
    assert "dco-sticky-tabs" not in layout
    assert ".dco-board-gallery" not in shell
    assert ".dco-piece-size-mm" not in shell
    assert "flex-direction: column" not in shell
    assert "dco-plan-settings-editor__lead" in shell
    assert "display: none !important" in shell
    # Parent .section-body must escape Frappe's 900px page-max-width + margin:auto
    assert "--page-max-width: none" in layout
    assert "std-form-layout" in layout
    assert "dco-plan-results-tab-active" in layout
    assert ".section-body" in layout
    assert "max-width: none !important" in layout
    assert "margin: 0 !important" in layout
    assert "dco-piece-size-mm" in renderer
    assert "dco-sheet-stats-read" in renderer
    assert "dco-piece-size { display: none !important; }" in renderer
    assert 'translate("Cutting settings")' in edit_session
    assert "dco-plan-settings-editor__settings-row" in edit_session
    assert "dco-plan-settings-editor__recalc-btn" in edit_session
    assert "dco-plan-preview-badge" in preview
    assert "color:#fff !important" in preview


def test_a53_is_responsive_keyboard_visible_and_reduced_motion_safe() -> None:
    visual = source(VISUAL)

    assert "@media (max-width:900px)" in visual
    assert "@media (max-width:560px)" in visual
    assert "grid-template-columns:repeat(2,minmax(0,1fr))" in visual
    assert "grid-template-columns:1fr" in visual
    assert ":focus-visible" in visual
    assert "@media (prefers-reduced-motion:reduce)" in visual
    assert "animation-duration:.001ms" in visual
