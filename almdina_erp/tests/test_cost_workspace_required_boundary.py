from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DOCTYPE = (
    ROOT
    / "almdina_erp"
    / "doctype"
    / "door_cutting_order"
    / "door_cutting_order.json"
)
CUSTOMIZATION = ROOT / "almdina_erp" / "custom" / "door_cutting_order.json"
METADATA = (
    ROOT
    / "almdina_erp"
    / "infrastructure"
    / "frappe"
    / "order_cost_surface_metadata.py"
)
LIFECYCLE = ROOT / "lifecycle.py"
COST_SERVICE = ROOT / "almdina_erp" / "services" / "cost_permission_service.py"
COST_EDIT_UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_cost_edit_session_ux.js"
)
COST_STATE = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "costing"
    / "door_cutting_order_cost_workspace_state.js"
)


COST_FIELDS = ("board_rate_usd", "cutting_cost_per_board_usd")


def _source(path: Path) -> str:
    return path.read_text(encoding="utf-8")


def test_cost_inputs_are_not_native_mandatory_on_initial_order_save() -> None:
    doc = json.loads(DOCTYPE.read_text(encoding="utf-8"))
    fields = {row["fieldname"]: row for row in doc["fields"]}

    for fieldname in COST_FIELDS:
        assert not fields[fieldname].get("reqd")
        assert fields[fieldname].get("permlevel") == 1


def test_migration_repairs_stale_required_cost_metadata_only() -> None:
    source = _source(METADATA)
    lifecycle = _source(LIFECYCLE)

    assert 'COST_INPUT_FIELDS = (' in source
    assert '"board_rate_usd"' in source
    assert '"cutting_cost_per_board_usd"' in source
    assert '"property": "reqd"' in source
    assert "set reqd = 0" in source
    assert "frappe.clear_cache(doctype=DOCTYPE)" in source
    assert "frappe.get_meta(DOCTYPE, cached=False)" in source
    assert "permlevel" not in source
    assert "sync_order_cost_surface_metadata()" in lifecycle


def test_exported_customizations_do_not_restore_native_cost_requirements() -> None:
    customization = json.loads(CUSTOMIZATION.read_text(encoding="utf-8"))
    stale_required_setters = [
        row
        for row in customization.get("property_setters", [])
        if row.get("field_name") in COST_FIELDS and row.get("property") == "reqd"
    ]

    assert stale_required_setters == []


def test_cost_workspace_save_keeps_both_values_mandatory() -> None:
    service = _source(COST_SERVICE)
    ux = _source(COST_EDIT_UX)

    assert "def _required_cost_input" in service
    assert '_("سعر اللوح")' in service
    assert '_("أجور القص / لوح")' in service
    assert "board_rate_usd: float | None = None" in service
    assert "cutting_cost_per_board_usd: float | None = None" in service

    assert "validateRequiredCostSettings" in ux
    assert 'board_rate_usd: "Board price"' in ux
    assert 'cutting_cost_per_board_usd: "Cutting charge / board"' in ux
    assert 'control.attr("required", "required")' in ux
    assert "const captured = captureCostSettings(frm, state.draft || {});" in ux
    assert "if (pending.dirty && !validateRequiredCostSettings(frm, captured))" in ux
    assert "api.saveWorkspace(" in ux


def test_cost_workspace_validation_does_not_make_whole_order_required() -> None:
    ux = _source(COST_EDIT_UX)
    service = _source(COST_SERVICE)

    assert 'frm.set_df_property("board_rate_usd", "reqd"' not in ux
    assert 'frm.set_df_property("cutting_cost_per_board_usd", "reqd"' not in ux
    assert "order.save(" not in service.split("def update_order_cost_settings", 1)[1].split(
        "def approve_special_piece_price", 1
    )[0]


def test_cost_save_uses_one_visible_payload_for_validation_dirty_check_and_transport() -> None:
    ux = _source(COST_EDIT_UX)

    assert "function captureCostSettings" in ux
    assert "function normalizeCostSettings" in ux
    assert "const captured = captureCostSettings(frm, state.draft || {});" in ux
    assert "const payload = normalizeCostSettings(captured);" in ux
    assert "store.replaceDraft(payload);" in ux
    assert "const pending = store.snapshot();" in ux
    assert "if (pending.dirty || specialPrices.length)" in ux
    assert "api.saveWorkspace(" in ux
    assert "api.saveSettings(frm.doc.name, state.draft || {})" not in ux


def test_cost_save_commits_server_snapshot_without_post_save_reload_race() -> None:
    ux = _source(COST_EDIT_UX)
    state = _source(COST_STATE)

    assert "function commit(frm, payload)" in state
    assert "const snapshot = store.commit(payload);" in state
    assert "dispatch(frm, snapshot);" in state
    assert "commit," in state

    assert "saved = await api.saveWorkspace(" in ux
    assert "validSavedSnapshot(saved)" in ux
    assert 'typeof owner.commit === "function"' in ux
    assert "owner.commit(frm, saved);" in ux
    save_body = ux.split("async function saveEditing", 1)[1].split("function coordinatorSnapshot", 1)[0]
    settings_body, pending_body = save_body.split("pendingManualPrices(frm)", 1)
    assert "owner.commit(frm, saved);" in settings_body
    assert "owner.load(" not in settings_body
    assert "force: true" not in settings_body
    assert "pendingManualPrices(frm)" in save_body
    assert "flushPendingPriceEdits(frm, { refresh: false })" in pending_body
    assert "owner.load(frm, { force: true })" in pending_body


def test_cost_save_keeps_editor_open_when_server_does_not_return_authoritative_snapshot() -> None:
    ux = _source(COST_EDIT_UX)
    save_body = ux.split("async function saveEditing", 1)[1].split("function sync", 1)[0]

    invalid_guard = save_body.index("if (!validSavedSnapshot(saved))")
    unmount = save_body.index("unmountDraftControls(frm);")
    assert invalid_guard < unmount
    assert "Editing was not closed." in save_body


def test_cost_settings_edit_is_not_gated_by_order_status() -> None:
    ux = _source(COST_EDIT_UX)
    service = _source(COST_SERVICE)

    assert "COST_SETTINGS_EDITABLE_ORDER_STATUSES" not in ux
    cost_settings_gate = ux.split("function canEditCostSettings", 1)[1].split(
        "function canEditPiecePrices", 1
    )[0]
    assert "baseDocumentEditable(frm)" in cost_settings_gate
    assert 'can(frm, "view_costs") && can(frm, "edit_cost_settings")' in cost_settings_gate
    assert "frm.doc.status" not in cost_settings_gate

    piece_gate = ux.split("function canEditPiecePrices", 1)[1].split(
        "function canEditCostWorkspace", 1
    )[0]
    assert "return canEditCostSettings(frm);" in piece_gate

    assert "serverAllowsCostSettingsEdit(frm) === true" in cost_settings_gate

    focused = service.split("def update_order_cost_settings", 1)[1].split(
        "def approve_special_piece_price", 1
    )[0]
    assert "EDITABLE_ORDER_STATUSES" not in focused
    assert "Cost settings can only be changed while the order is editable." not in focused
    assert "assert_order_editable" not in focused
