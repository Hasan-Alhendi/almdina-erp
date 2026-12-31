from __future__ import annotations

import pytest

from almdina_erp.almdina_erp.domain.printing.cutting_plan_print_mode import (
    DEFAULT_CUTTING_PLAN_PRINT_MODE,
    normalize_cutting_plan_print_mode,
    require_cutting_plan_print_mode,
    resolve_cutting_plan_print_mode,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.domain.security.factory_settings import (
    FactorySettingsSection,
    SECTION_CAPABILITIES,
    SECTION_FIELDS,
    decide_settings_update,
)


def test_missing_or_invalid_print_mode_reads_as_plain() -> None:
    assert DEFAULT_CUTTING_PLAN_PRINT_MODE == "plain"
    assert normalize_cutting_plan_print_mode(None) == "plain"
    assert normalize_cutting_plan_print_mode("") == "plain"
    assert normalize_cutting_plan_print_mode("COLOR") == "plain"
    assert normalize_cutting_plan_print_mode("colored") == "colored"
    assert normalize_cutting_plan_print_mode("plain") == "plain"


def test_save_rejects_unknown_print_mode() -> None:
    assert require_cutting_plan_print_mode("colored") == "colored"
    assert require_cutting_plan_print_mode("plain") == "plain"
    with pytest.raises(ValueError):
        require_cutting_plan_print_mode("rainbow")
    with pytest.raises(ValueError):
        require_cutting_plan_print_mode("")


def test_explicit_print_mode_wins_over_factory_preference() -> None:
    assert resolve_cutting_plan_print_mode("colored", "plain") == "colored"
    assert resolve_cutting_plan_print_mode("plain", "colored") == "plain"
    assert resolve_cutting_plan_print_mode(None, "colored") == "colored"
    assert resolve_cutting_plan_print_mode("", "nope") == "plain"


def test_print_mode_belongs_to_print_settings_and_print_identity_capability() -> None:
    assert "default_cutting_plan_print_mode" in SECTION_FIELDS[FactorySettingsSection.PRINT_SETTINGS]
    assert SECTION_CAPABILITIES[FactorySettingsSection.PRINT_SETTINGS] == Capability.EDIT_FACTORY_PRINT_IDENTITY
    denied = decide_settings_update(
        {Capability.EDIT_FACTORY_CUTTING_DEFAULTS},
        {"default_cutting_plan_print_mode": "colored"},
    )
    allowed = decide_settings_update(
        {Capability.EDIT_FACTORY_PRINT_IDENTITY},
        {"default_cutting_plan_print_mode": "colored"},
    )
    printer_cannot_edit = decide_settings_update(
        {Capability.PRINT_CUTTING_PLAN},
        {"default_cutting_plan_print_mode": "plain"},
    )
    assert not denied.allowed
    assert allowed.allowed
    assert not printer_cannot_edit.allowed
