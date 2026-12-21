from __future__ import annotations

import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SETTINGS_JSON = ROOT / "almdina_erp" / "doctype" / "almdina_erp_settings" / "almdina_erp_settings.json"
SETTINGS_PAGE = ROOT / "almdina_erp" / "page" / "factory_production_settings" / "factory_production_settings.js"
SETTINGS_VIEW_MODEL = ROOT / "public" / "js" / "factory_production_settings" / "view_model.js"
SETTINGS_RENDERER = ROOT / "public" / "js" / "factory_production_settings" / "renderer.js"
SETTINGS_DIALOGS = ROOT / "public" / "js" / "factory_production_settings" / "dialogs.js"
SETTINGS_SERVICE = ROOT / "almdina_erp" / "services" / "production_settings_service.py"
SHARED_SHELL = ROOT / "public" / "js" / "shared_shell.js"
MAIN_WORKSPACE = ROOT / "almdina_erp" / "workspace" / "almdina_erp" / "almdina_erp.json"

OPERATIONAL_HIDDEN_FIELDS = {
    "default_packing_mode",
    "whatsapp_session_id",
    "whatsapp_session_name",
    "whatsapp_stage_messages",
    "cnc_default_operational_machine",
    "cnc_operation_defaults_json",
    "cnc_operation_defaults_backfill_done",
}
CNC_COMPATIBILITY_FIELDS = {
    "cnc_default_preset_cut_path",
    "cnc_default_preset_liner",
    "cnc_default_preset_rear_groove",
    "cnc_default_preset_handle_recess",
    "cnc_machine_tool_number",
    "cnc_machine_spindle_speed_rpm",
    "cnc_machine_cutting_feed_mm_min",
    "cnc_machine_plunge_feed_mm_min",
    "cnc_machine_retract_z_mm",
    "cnc_machine_distance_mode",
    "cnc_machine_work_offset",
    "cnc_machine_example_depth_a_mm",
    "cnc_machine_example_depth_b_mm",
    "cnc_machine_profile_production_approved",
    "cnc_machine_profile_source",
}
LEGACY_PRESERVED_FIELDS = {
    "enforce_stock_control",
    "default_warehouse",
    "reserve_stock_on_approval",
    "stock_consumption_point",
    "prefer_remnants_before_full_boards",
    "min_remnant_width_mm",
    "min_remnant_length_mm",
    "min_remnant_area_m2",
    "remnant_cost_policy",
    "remnant_rate_usd_per_m2",
}


def _settings_fields() -> list[dict[str, object]]:
    payload = json.loads(SETTINGS_JSON.read_text(encoding="utf-8"))
    return list(payload["fields"])


def _active_console_surface() -> str:
    return "\n".join(
        path.read_text(encoding="utf-8")
        for path in (
            SETTINGS_PAGE,
            SETTINGS_VIEW_MODEL,
            SETTINGS_RENDERER,
            SETTINGS_DIALOGS,
        )
    )


def test_every_active_factory_setting_is_present_in_the_unified_console() -> None:
    page_source = SETTINGS_PAGE.read_text(encoding="utf-8")
    console_source = _active_console_surface()
    active_fields = {
        str(field["fieldname"])
        for field in _settings_fields()
        if field.get("fieldname")
        and field.get("fieldtype") not in {"Section Break", "Column Break", "Tab Break"}
        and not int(field.get("hidden") or 0)
    }

    for module in ("view_model.js", "renderer.js", "dialogs.js"):
        assert f"factory_production_settings/{module}" in page_source

    missing = sorted(fieldname for fieldname in active_fields if fieldname not in console_source)
    assert not missing, f"Active factory settings missing from unified console: {missing}"


def test_centering_limit_is_a_server_backed_nonnegative_factory_setting() -> None:
    field = next(
        row for row in _settings_fields()
        if row.get("fieldname") == "max_centerable_edge_gap_cm"
    )
    service_source = SETTINGS_SERVICE.read_text(encoding="utf-8")
    view_model_source = SETTINGS_VIEW_MODEL.read_text(encoding="utf-8")
    dialogs_source = SETTINGS_DIALOGS.read_text(encoding="utf-8")
    settings_domain = (ROOT / "almdina_erp" / "domain" / "security" / "factory_settings.py").read_text(encoding="utf-8")

    assert field["fieldtype"] == "Float"
    assert float(field["default"]) == 5
    assert int(field["non_negative"]) == 1
    assert '"max_centerable_edge_gap_cm"' in service_source
    assert '"max_centerable_edge_gap_cm": _(' in service_source
    assert '"max_centerable_edge_gap_cm"' in settings_domain
    assert 'values.max_centerable_edge_gap_cm' in dialogs_source
    assert 'source.max_centerable_edge_gap_cm' in view_model_source


def test_hidden_legacy_values_are_preserved_and_visible_read_only() -> None:
    view_model_source = SETTINGS_VIEW_MODEL.read_text(encoding="utf-8")
    renderer_source = SETTINGS_RENDERER.read_text(encoding="utf-8")
    service_source = SETTINGS_SERVICE.read_text(encoding="utf-8")
    hidden_fields = {
        str(field["fieldname"])
        for field in _settings_fields()
        if field.get("fieldname")
        and field.get("fieldtype") not in {"Section Break", "Column Break", "Tab Break"}
        and int(field.get("hidden") or 0)
    }

    assert hidden_fields == OPERATIONAL_HIDDEN_FIELDS | CNC_COMPATIBILITY_FIELDS | LEGACY_PRESERVED_FIELDS
    fields_by_name = {field.get("fieldname"): field for field in _settings_fields()}
    for fieldname in CNC_COMPATIBILITY_FIELDS:
        assert int(fields_by_name[fieldname].get("read_only") or 0) == 1
    assert "cnc_default_operational_machine" in view_model_source
    assert "cnc_operation_defaults" in view_model_source
    assert "_WHATSAPP_STAGE_MESSAGES_FIELD" in service_source
    assert "whatsapp_session_id" not in view_model_source
    assert "whatsapp_session_id" not in renderer_source
    assert "whatsapp_session_name" not in view_model_source
    assert "whatsapp_session_name" not in renderer_source
    assert "legacy_values" in service_source
    assert "LEGACY_PRESERVED_FIELDS" in service_source
    assert 't("Legacy settings data kept")' in renderer_source
    assert 't("Read-only")' in renderer_source
    assert "aps-legacy" in renderer_source
    assert 'data-section="legacy"' not in renderer_source
    for fieldname in LEGACY_PRESERVED_FIELDS:
        assert fieldname in service_source
    for fieldname in LEGACY_PRESERVED_FIELDS:
        assert fieldname in view_model_source


def test_old_native_settings_route_redirects_to_the_unified_console() -> None:
    shell_source = SHARED_SHELL.read_text(encoding="utf-8")

    assert 'FACTORY_SETTINGS_CONSOLE_ROUTE = "factory-production-settings"' in shell_source
    assert 'LEGACY_FACTORY_SETTINGS_ROUTE = "almdina-erp-settings"' in shell_source
    assert "redirectLegacyFactorySettingsRoute" in shell_source
    assert "installFactorySettingsCanonicalRedirect" in shell_source
    assert "frappe.set_route(FACTORY_SETTINGS_CONSOLE_ROUTE)" in shell_source


def test_main_workspace_factory_settings_shortcut_opens_unified_console() -> None:
    workspace = json.loads(MAIN_WORKSPACE.read_text(encoding="utf-8"))
    links = [row for row in workspace.get("links", []) if row.get("label") == "إعدادات المعمل"]
    shortcuts = [row for row in workspace.get("shortcuts", []) if row.get("label") == "إعدادات المعمل"]

    assert len(links) == 1
    assert links[0]["link_type"] == "Page"
    assert links[0]["link_to"] == "factory-production-settings"
    assert len(shortcuts) == 1
    assert shortcuts[0]["type"] == "Page"
    assert shortcuts[0]["link_to"] == "factory-production-settings"


def test_unified_console_does_not_delete_or_mutate_legacy_values() -> None:
    service_source = SETTINGS_SERVICE.read_text(encoding="utf-8")

    assert '"legacy_values": _legacy_settings_values(settings)' in service_source
    assert "def _legacy_settings_values" in service_source
    assert "LEGACY_PRESERVED_FIELDS" not in service_source.split("def _apply_values", 1)[1].split("def _print_identity_values", 1)[0]
