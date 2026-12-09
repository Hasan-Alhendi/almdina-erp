from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from types import MappingProxyType

from .authorization import Capability, normalize_capabilities


class FactorySettingsSection:
    CUTTING = "cutting"
    COSTING = "costing"
    EXTRA_ADDONS = "extra_addons"
    PRODUCTION = "production"
    PRINT_IDENTITY = "print_identity"
    WHATSAPP_MESSAGES = "whatsapp_messages"
    CNC = "cnc"
    CNC_OPERATION_DEFAULTS = "cnc_operation_defaults"
    BACKUP_RESTORE = "backup_restore"


SECTION_FIELDS = MappingProxyType(
    {
        FactorySettingsSection.CUTTING: frozenset(
            {
                "default_kerf_mm",
                "default_deduct_edge_thickness",
                "default_liner_tool_diameter_mm",
                "default_handle_recess_tool_diameter_mm",
                "default_rear_groove_tool_diameter_mm",
                "default_trim_margin_mm",
                "default_packing_mode",
                "default_cutting_machine_type",
                "default_optimization_time_limit_sec",
                "optimal_search_piece_limit",
                "max_centerable_edge_gap_cm",
                "edge_protection_horizontal_mm",
                "edge_protection_vertical_mm",
                "alignment_search_budget_sec",
            }
        ),
        FactorySettingsSection.COSTING: frozenset(
            {
                "default_cutting_cost_per_board_usd",
                "default_special_design_fee_usd",
                "default_special_cnc_fee_usd",
                "default_special_manual_edge_fee_usd",
                "default_special_margin_percent",
            }
        ),
        FactorySettingsSection.EXTRA_ADDONS: frozenset(
            {
                "default_extra_double_unit_price_usd",
                "default_extra_full_door_double_unit_price_usd",
                "default_extra_liner_unit_price_usd",
                "default_extra_back_groove_unit_price_usd",
                "default_extra_recessed_handle_cutout_unit_price_usd",
            }
        ),
        FactorySettingsSection.PRODUCTION: frozenset(
            {
                "default_production_routing",
                "allow_stage_override",
                "allow_unplaced_approval",
            }
        ),
        FactorySettingsSection.PRINT_IDENTITY: frozenset(
            {
                "print_factory_name",
                "print_factory_description",
                "print_factory_address",
                "print_factory_contacts",
                "print_factory_terms_html",
            }
        ),
        FactorySettingsSection.WHATSAPP_MESSAGES: frozenset(
            {
                "whatsapp_measurements_text",
                "whatsapp_measurement_amendments_text",
                "whatsapp_invoice_text",
                "whatsapp_stage_messages",
            }
        ),
        FactorySettingsSection.CNC_OPERATION_DEFAULTS: frozenset(
            {"cnc_operation_defaults_json", "cnc_default_operational_machine"}
        ),
        FactorySettingsSection.CNC: frozenset(
            {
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
        ),
        FactorySettingsSection.BACKUP_RESTORE: frozenset(
            {
                "local_backup_enabled",
                "local_backup_frequency",
                "local_backup_time",
                "local_backup_weekday",
                "local_backup_day_of_month",
                "local_backup_retention",
                "external_backup_enabled",
                "external_backup_frequency",
                "external_backup_time",
                "external_backup_weekday",
                "external_backup_day_of_month",
                "external_backup_retention",
                "ssh_host",
                "ssh_port",
                "ssh_username",
                "ssh_auth_method",
                "ssh_password",
                "ssh_private_key",
                "ssh_private_key_passphrase",
                "remote_backup_path",
            }
        ),
    }
)
SECTION_CAPABILITIES = MappingProxyType(
    {
        FactorySettingsSection.CUTTING: Capability.EDIT_FACTORY_CUTTING_DEFAULTS,
        FactorySettingsSection.COSTING: Capability.EDIT_FACTORY_COST_DEFAULTS,
        FactorySettingsSection.EXTRA_ADDONS: Capability.EDIT_FACTORY_COST_DEFAULTS,
        FactorySettingsSection.PRODUCTION: Capability.EDIT_FACTORY_PRODUCTION_CONTROLS,
        FactorySettingsSection.PRINT_IDENTITY: Capability.EDIT_FACTORY_PRINT_IDENTITY,
        FactorySettingsSection.WHATSAPP_MESSAGES: Capability.EDIT_WHATSAPP_MESSAGES,
        FactorySettingsSection.CNC: Capability.EDIT_FACTORY_CNC_DEFAULTS,
        FactorySettingsSection.CNC_OPERATION_DEFAULTS: Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS,
        FactorySettingsSection.BACKUP_RESTORE: Capability.MANAGE_BACKUPS,
    }
)
ALL_SETTINGS_FIELDS = frozenset().union(*SECTION_FIELDS.values())
_VIEW_IMPLIED_BY = frozenset(SECTION_CAPABILITIES.values()) | frozenset(
    {Capability.MANAGE_WHATSAPP_SESSION, Capability.RESTORE_BACKUPS}
)


@dataclass(frozen=True, slots=True)
class FactorySettingsDecision:
    allowed: bool
    code: str
    reason: str


def expand_factory_settings_capabilities(
    capabilities: Iterable[str] | None,
) -> frozenset[str]:
    """Apply only safe dependencies between granular factory-setting grants."""

    granted = set(normalize_capabilities(capabilities))
    if any(capability in granted for capability in _VIEW_IMPLIED_BY):
        granted.add(Capability.VIEW_FACTORY_SETTINGS)
    return frozenset(granted)


def settings_context(capabilities: Iterable[str] | None) -> dict[str, object]:
    granted = expand_factory_settings_capabilities(capabilities)
    return {
        "can_view": Capability.VIEW_FACTORY_SETTINGS in granted,
        "can_manage_whatsapp_session": Capability.MANAGE_WHATSAPP_SESSION in granted,
        "can_manage_backups": Capability.MANAGE_BACKUPS in granted,
        "can_restore_backups": Capability.RESTORE_BACKUPS in granted,
        "sections": {
            section: {
                "editable": required in granted,
                "capability": required,
                "fields": sorted(SECTION_FIELDS[section]),
            }
            for section, required in SECTION_CAPABILITIES.items()
        },
    }


def decide_settings_update(
    capabilities: Iterable[str] | None,
    payload: Mapping[str, object] | None,
) -> FactorySettingsDecision:
    granted = expand_factory_settings_capabilities(capabilities)
    supplied = frozenset(str(key) for key in dict(payload or {}))
    unknown = supplied.difference(ALL_SETTINGS_FIELDS)
    if unknown:
        return FactorySettingsDecision(
            False,
            "unknown_fields",
            f"Unsupported factory setting fields: {', '.join(sorted(unknown))}",
        )
    if not supplied:
        return FactorySettingsDecision(
            False,
            "empty_update",
            "No factory setting changes were supplied.",
        )
    for section, fields in SECTION_FIELDS.items():
        if supplied.intersection(fields) and SECTION_CAPABILITIES[section] not in granted:
            return FactorySettingsDecision(
                False,
                "missing_capability",
                "You do not have permission to update this factory settings section.",
            )
    return FactorySettingsDecision(True, "allowed", "Allowed.")


def section_for_field(fieldname: str) -> str:
    for section, fields in SECTION_FIELDS.items():
        if fieldname in fields:
            return section
    raise ValueError(f"Unknown factory setting field: {fieldname}")


__all__ = [
    "ALL_SETTINGS_FIELDS",
    "SECTION_CAPABILITIES",
    "SECTION_FIELDS",
    "FactorySettingsDecision",
    "FactorySettingsSection",
    "decide_settings_update",
    "expand_factory_settings_capabilities",
    "section_for_field",
    "settings_context",
]
