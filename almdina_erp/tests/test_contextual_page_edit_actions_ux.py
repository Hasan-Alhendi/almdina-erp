from __future__ import annotations

from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public" / "js" / "door_cutting_order"
COORDINATOR = PUBLIC / "core" / "door_cutting_order_page_edit_action_ux.js"
TAB_GUARD = PUBLIC / "core" / "door_cutting_order_tab_edit_lifecycle_guard.js"
COST_SESSION = PUBLIC / "costing" / "door_cutting_order_cost_edit_session_ux.js"
PLAN_SESSION = PUBLIC / "cutting_plan" / "door_cutting_order_plan_edit_session_ux.js"
PLAN_FIELD_ACCESS = PUBLIC / "cutting_plan" / "door_cutting_order_plan_field_access_adapter.js"
MANIFEST = ROOT / "frontend_assets.py"
REGISTRY = PUBLIC / "core" / "door_cutting_order_workspace_asset_registry.js"


def source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def _dco_assets() -> str:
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


def _feature_assets(name: str) -> str:
    registry = source(REGISTRY)
    marker = f"{name}: Object.freeze({{"
    section = registry.split(marker, 1)[1]
    if name == "plan":
        return section.split("cost: Object.freeze({", 1)[0]
    return section.split("});\n\n    function descriptor", 1)[0]


def test_contextual_edit_action_preserves_final_plan_field_owner() -> None:
    eager = _dco_assets()
    plan = _feature_assets("plan")
    cost = _feature_assets("cost")
    coordinator = "door_cutting_order_page_edit_action_ux.js"
    tab_guard = "door_cutting_order_tab_edit_lifecycle_guard.js"
    plan_session = "door_cutting_order_plan_edit_session_ux.js"
    plan_access = "door_cutting_order_plan_field_access_adapter.js"
    cost_session = "door_cutting_order_cost_edit_session_ux.js"

    # The page-level affordance and semantic tab guard remain eager; workspace
    # mutation owners remain tab-local and must not return to the first-open path.
    assert eager.count(coordinator) == 1
    assert eager.count(tab_guard) == 1
    assert eager.index(coordinator) < eager.index(tab_guard)
    assert plan_session not in eager
    assert plan_access not in eager
    assert cost_session not in eager

    assert plan.count(plan_session) == 1
    assert plan.count(plan_access) == 1
    assert plan.index(plan_session) < plan.index(plan_access)
    assert cost.count(cost_session) == 1

    # Preserve the established final PlanFieldAccessAdapter contract so no later
    # Plan layer can reopen retired/native Plan inputs.
    assert plan.rfind(plan_access) > plan.rfind("door_cutting_order_plan_settings_summary_ux.js")


def test_financial_presenter_keeps_its_existing_owner_chain() -> None:
    cost = _feature_assets("cost")
    permissions = "door_cutting_order_cost_permissions_ux.js"
    financial = "door_cutting_order_financial_documents_ux.js"
    cost_session = "door_cutting_order_cost_edit_session_ux.js"

    # Cost presentation remains one ordered lazy feature bundle. The edit session
    # still follows the protected permission + financial-document chain.
    assert cost.index(permissions) < cost.index(financial) < cost.index(cost_session)


def test_cost_page_uses_the_single_workspace_save_command() -> None:
    api = source(PUBLIC / "costing" / "door_cutting_order_cost_workspace_api.js")
    permissions = source(PUBLIC / "costing" / "door_cutting_order_cost_permissions_ux.js")

    assert "costApi.saveWorkspace(" in permissions
    assert "saveWorkspace(orderName, {" in api
    assert "save_cost_workspace" in api
    assert "api.saveSettings(orderName, payload)" not in permissions


def test_each_top_level_tab_has_its_own_local_edit_command_family() -> None:
    coordinator = source(COORDINATOR)

    assert 'order_tab: "order"' in coordinator
    assert 'results_tab: "plan"' in coordinator
    assert 'cost_tab: "cost"' in coordinator
    assert "function toolbarSlotHost(frm)" in coordinator
    assert "function ensureToolbarSlot(frm)" in coordinator
    assert "slot.replaceChildren(toolbar)" in coordinator
    assert 'const EDIT_LABEL = "Edit order"' in coordinator
    assert 'const SAVE_LABEL = "Save"' in coordinator
    assert 'const CANCEL_LABEL = "Cancel"' in coordinator
    assert 'data-almdina-tab-edit-kind' in coordinator
    assert 'dco-tab-edit-start' in coordinator
    assert 'dco-tab-edit-save' in coordinator
    assert 'dco-tab-edit-cancel' in coordinator
    assert "renderToolbar(frm, activeKind(frm));" in coordinator

    # Existing domain adapters retain their capability/persistence rules, while the
    # aggregate coordinator owns the single active session and command dispatch.
    assert "api.canOfferEditSession(frm)" in coordinator
    assert "api.canEditPlanSettings(frm)" in coordinator
    assert "api.canEditCostSettings(frm)" in coordinator
    assert "window.AlmdinaDcoEditSessionCoordinator" in coordinator
    assert "coordinator.start(frm, kind)" in coordinator
    assert "coordinator.save(frm, kind)" in coordinator
    assert "coordinator.cancel(frm, kind)" in coordinator

    # Plan edit eligibility is fail-closed until PlanWorkspaceState is ready, so
    # the local action must be reevaluated as soon as that authoritative snapshot
    # arrives instead of waiting for a full form refresh or unrelated event.
    assert '"almdina:plan-workspace-updated"' in coordinator
    assert '"almdina:cost-workspace-updated"' in coordinator


def test_persisted_order_does_not_expose_competing_global_edit_action() -> None:
    coordinator = source(COORDINATOR)

    assert ".page-actions .primary-action" in coordinator
    assert "display:none !important" in coordinator
    assert "sync(frm);" in coordinator
    assert "on_tab_change(frm)" in coordinator
    assert "set_primary_action" not in coordinator
    assert "clear_primary_action" not in coordinator
    assert "data-almdina-context-edit-mode" not in coordinator


def test_switching_tabs_is_blocked_at_frappe_native_activation_boundary() -> None:
    coordinator = source(COORDINATOR)
    guard = source(TAB_GUARD)

    # Session ownership stays centralized in the aggregate coordinator. Navigation
    # derives its allowed tab from that owner; host/DOM current-tab state is never
    # an authorization input because it may already have drifted during a race.
    assert "function activeEditingKind(frm)" in coordinator
    assert "owner.activeKind(frm)" in guard
    assert 'order: "order_tab"' in guard
    assert 'plan: "results_tab"' in guard
    assert 'cost: "cost_tab"' in guard
    assert "function sessionTabFieldname(frm)" in guard
    assert "targetFieldname !== ownerTabFieldname" in guard

    # Frappe v16 changes a top-level tab through each Tab object's set_active().
    # Guard that semantic boundary before native activation can mutate visual/host
    # state, and keep locked tabs clickable so the guarded set_active() can refuse
    # activation and explain that Save or Cancel is required first.
    assert "Array.isArray(frm.layout.tabs)" in guard
    assert 'typeof tab.set_active === "function"' in guard
    assert "tab.set_active = guardedSetActive;" in guard
    assert "if (shouldBlock(frm, targetFieldname))" in guard
    assert "return false;" in guard
    assert "originalSetActive.apply(this, args)" in guard
    assert 'control.attr("aria-disabled", "true")' in guard
    assert 'control.attr("tabindex", "-1")' in guard
    assert 'control.addClass(LOCK_CLASS)' in guard
    assert 'control.prop("disabled", true)' not in guard
    assert 'control.addClass("disabled")' not in guard
    assert "function reconcileOwnerTab(frm, state, ownerTabFieldname)" in guard
    assert "ownerBinding.guardedSetActive.call(ownerBinding.tab)" in guard
    assert "almdina_edit_session_changed(frm) { syncNavigationLock(frm); }" in guard
    assert "on_tab_change(frm)" in guard
    assert "registerCleanup(frm, CLEANUP_KEY" in guard
    assert "tab.set_active = originalSetActive;" in guard
    assert 'LOCK_TITLE = "Save or cancel the current edit before moving to another section."' in guard
    assert "showOpenEditMessage()" in guard
    assert 'title: translate("The edit is still open")' in guard

    # The semantic guard itself must not depend on click propagation, timers, or
    # a global Frappe prototype patch.
    assert 'addEventListener("click"' not in guard
    assert "stopImmediatePropagation" not in guard
    assert "setTimeout" not in guard
    assert "requestAnimationFrame" not in guard
    assert "frappe.ui.form.Tab.prototype" not in guard


def test_plan_tab_keeps_local_edit_affordance_and_plan_session_ownership() -> None:
    coordinator = source(COORDINATOR)
    plan_session = source(PLAN_SESSION)

    # The regression requested by the product owner is explicit: Plan editing
    # must be visible inside the Plan tab, not hidden in favor of a global toolbar.
    assert ".dco-plan-settings-edit-toolbar { display:none !important; }" not in coordinator
    assert "renderToolbar(frm, activeKind(frm));" in coordinator
    assert "frm.fields_dict && frm.fields_dict.plan_control_actions" in coordinator
    assert 'data-almdina-tab-edit-kind' in coordinator
    assert "window.AlmdinaPlanEditSessionUX" in plan_session
    assert "startEditing," in plan_session
    assert "saveEditing," in plan_session
    assert "cancelEditing," in plan_session


def test_cost_page_is_read_only_until_explicit_workspace_edit_session() -> None:
    cost = source(COST_SESSION)

    assert '"board_rate_usd"' in cost
    assert '"cutting_cost_per_board_usd"' in cost
    assert 'can(frm, "view_costs")' in cost
    assert 'can(frm, "edit_cost_settings")' in cost
    assert "function costSettingsMayWrite()" in cost
    assert "return false;" in cost
    assert 'df.get_status = function almdinaFocusedCostFieldStatus' in cost
    assert 'field.df[STATUS_KEY] = "Read"' in cost

    # A5.2 keeps the editable baseline/draft inside CostWorkspaceState. Save
    # captures both the visible draft and document identity once, persists that
    # exact payload, and rejects stale async completion before projecting it.
    assert "AlmdinaCostWorkspaceState" in cost
    assert "AlmdinaCostWorkspaceAPI" in cost
    assert "store.beginEdit(seed)" in cost
    assert "store.patchDraft(patch)" in cost
    assert "state.draft" in cost
    assert "const captured = captureCostSettings(frm, state.draft || {});" in cost
    assert "store.replaceDraft(payload);" in cost
    assert 'const orderName = String(frm.doc.name || "");' in cost
    assert "api.saveWorkspace(" in cost
    assert "cost_settings: pending.dirty ? payload : null" in cost
    assert "documentStillCurrent(frm, token)" in cost
    assert "owner.commit(frm, saved);" in cost
    assert "frm.reload_doc()" not in cost
    assert "frappe.call" not in cost
    assert "ignore_permissions" not in cost
    assert "frm.save(" not in cost
    assert "order.save(" not in cost


def test_focused_field_owners_are_separate_between_plan_and_cost() -> None:
    plan_access = source(PLAN_FIELD_ACCESS)
    cost = source(COST_SESSION)

    for fieldname in (
        "packing_mode",
        "cutting_machine_type",
        "kerf_mm",
        "trim_margin_mm",
        "optimization_time_limit_sec",
    ):
        assert f'"{fieldname}"' in plan_access
        assert f'"{fieldname}"' not in cost

    for fieldname in ("board_rate_usd", "cutting_cost_per_board_usd"):
        assert f'"{fieldname}"' in cost
        assert f'"{fieldname}"' not in plan_access
