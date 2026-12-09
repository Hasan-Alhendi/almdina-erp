"""Order operational settings: visibility, inheritance, and independence from saved sheets."""

from __future__ import annotations

from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    SOURCE_CUT,
    SOURCE_GROOVE,
    SOURCE_HANDLE,
    SOURCE_LINER,
    SOURCE_OUT,
    SOURCE_SELECTED,
    build_initial_associations,
    display_operation_defaults,
    should_provision,
)
from almdina_erp.almdina_erp.domain.cnc.order_operational_settings import (
    OrderSettingsError,
    accepted_sheet_machine,
    apply_order_settings_save,
    effective_order_settings,
    factory_restore_settings,
    reconcile_order_sources,
    seed_order_settings,
    visible_order_sources,
    visible_source_keys,
)


PROFILE = {
    "profile_id": "profile:cut",
    "tool_preset": "T9-CUT",
    "tool_values": {"tool_number": "T9", "feed_rate": 1000, "tool_diameter_mm": 6},
    "final_depth_mm": 18,
    "safe_z_mm": 5,
    "home_x_mm": 0,
    "home_y_mm": 0,
    "home_z_mm": 20,
}
PROFILES = {"profile:cut": PROFILE, "profile:out": {**PROFILE, "profile_id": "profile:out"}}


def _factory():
    rows = display_operation_defaults([])
    for row in rows:
        if row["source_key"] in {SOURCE_CUT, SOURCE_OUT, SOURCE_LINER}:
            row["profile_id"] = "profile:cut" if row["source_key"] != SOURCE_OUT else "profile:out"
            row["default_name"] = row["source_key"]
    return rows


def test_visible_sources_follow_geometry_and_keep_out_and_selected():
    assert visible_source_keys({SOURCE_CUT}) == [SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
    assert SOURCE_LINER not in visible_source_keys({SOURCE_HANDLE, SOURCE_GROOVE, SOURCE_CUT})
    assert visible_source_keys({SOURCE_HANDLE, SOURCE_GROOVE, SOURCE_CUT}) == [
        SOURCE_HANDLE,
        SOURCE_GROOVE,
        SOURCE_CUT,
        SOURCE_OUT,
        SOURCE_SELECTED,
    ]
    assert visible_source_keys(set()) == [SOURCE_SELECTED]


def test_seed_copies_profile_values_without_sharing_the_profile_object():
    seeded = seed_order_settings(_factory(), PROFILES, machine="CNC-01")
    cut = next(row for row in seeded["sources"] if row["source_key"] == SOURCE_CUT)
    assert cut["local_values"]["final_depth_mm"] == 18
    assert cut["local_values"]["tool_values"]["feed_rate"] == 1000
    cut["local_values"]["final_depth_mm"] = 5
    cut["local_values"]["tool_values"]["feed_rate"] = 50
    assert PROFILE["final_depth_mm"] == 18
    assert PROFILE["tool_values"]["feed_rate"] == 1000
    assert seeded["perimeter_join_mode"] == "separate"
    assert seeded["cnc_machine"] == "CNC-01"


def test_reconcile_adds_new_sources_and_keeps_hidden_customizations():
    seeded = seed_order_settings(_factory(), PROFILES, machine="CNC-01")
    cut = next(row for row in seeded["sources"] if row["source_key"] == SOURCE_CUT)
    cut["default_name"] = "my cut"
    cut["local_values"]["final_depth_mm"] = 7
    present = {SOURCE_CUT}
    reconciled = reconcile_order_sources(seeded["sources"], present, _factory(), PROFILES)
    visible = [row["source_key"] for row in reconciled if not row["hidden"]]
    assert visible == [SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
    stored_cut = next(row for row in reconciled if row["source_key"] == SOURCE_CUT)
    assert stored_cut["default_name"] == "my cut"
    assert stored_cut["local_values"]["final_depth_mm"] == 7
    liner = next(row for row in reconciled if row["source_key"] == SOURCE_LINER)
    assert liner["hidden"] is True
    assert liner["profile_id"] == "profile:out" or liner["profile_id"] == "profile:cut"
    factory = _factory()
    for row in factory:
        if row["source_key"] == SOURCE_CUT:
            row["default_name"] = "factory changed"
            row["profile_id"] = "profile:out"
    again = reconcile_order_sources(reconciled, {SOURCE_CUT, SOURCE_GROOVE}, factory, PROFILES)
    kept = next(row for row in again if row["source_key"] == SOURCE_CUT)
    assert kept["default_name"] == "my cut"
    assert kept["local_values"]["final_depth_mm"] == 7
    groove = next(row for row in again if row["source_key"] == SOURCE_GROOVE)
    assert groove["hidden"] is False


def test_sheet_provision_uses_order_values_for_sources_on_that_sheet_only():
    seeded = seed_order_settings(_factory(), PROFILES, machine="CNC-01")
    effective = effective_order_settings(
        seeded,
        {SOURCE_LINER, SOURCE_GROOVE, SOURCE_CUT},
        _factory(),
        PROFILES,
        factory_machine="CNC-02",
    )
    drafted = build_initial_associations(
        effective["sources"],
        {SOURCE_LINER, SOURCE_CUT},
    )
    assert [row["selection"]["operation_key"] for row in drafted] == [SOURCE_LINER, SOURCE_CUT]
    assert all(row["local_values"]["final_depth_mm"] == 18 for row in drafted)
    assert SOURCE_SELECTED not in [row["selection"].get("kind") for row in drafted]
    assert should_provision(True) is False
    assert should_provision(False) is True


def test_save_is_independent_and_restore_uses_current_factory_until_saved():
    seeded = seed_order_settings(_factory(), PROFILES, machine="CNC-01")
    seeded["settings_revision"] = 1
    seeded["initialized"] = True
    submitted = {
        "cnc_machine": "CNC-02",
        "perimeter_join_mode": "connected",
        "sources": [
            {
                "source_key": source,
                "default_name": "order " + source,
                "profile_id": "profile:cut",
                "local_values": {"final_depth_mm": 3, "tool_values": {"feed_rate": 20}},
            }
            for source in visible_source_keys({SOURCE_CUT})
        ],
    }
    saved = apply_order_settings_save(
        seeded,
        submitted,
        {SOURCE_CUT},
        {"profile:cut", "profile:out"},
        expected_revision=1,
    )
    assert saved["cnc_machine"] == "CNC-02"
    assert saved["perimeter_join_mode"] == "connected"
    assert saved["settings_revision"] == 2
    cut = next(row for row in saved["sources"] if row["source_key"] == SOURCE_CUT)
    assert cut["local_values"]["final_depth_mm"] == 3
    try:
        apply_order_settings_save(
            saved,
            submitted,
            {SOURCE_CUT},
            {"profile:cut", "profile:out"},
            expected_revision=1,
        )
    except OrderSettingsError as exc:
        assert exc.code == "order_settings_revision_conflict"
    else:
        raise AssertionError("stale revision was accepted")
    restored = factory_restore_settings(_factory(), PROFILES, {SOURCE_CUT}, machine="CNC-01")
    restored_cut = next(row for row in visible_order_sources(
        effective_order_settings(restored, {SOURCE_CUT}, _factory(), PROFILES)
    ) if row["source_key"] == SOURCE_CUT)
    assert restored["cnc_machine"] == "CNC-01"
    assert restored["perimeter_join_mode"] == "separate"
    assert restored_cut["local_values"]["final_depth_mm"] == 18
    assert cut["local_values"]["final_depth_mm"] == 3


def test_machine_choice_never_substitutes_another_machine():
    assert accepted_sheet_machine("", enabled=None, fits=False) == ("", "")
    assert accepted_sheet_machine("CNC-01", enabled=False, fits=True) == ("", "cnc_machine_unavailable")
    assert accepted_sheet_machine("CNC-01", enabled=None, fits=True) == ("", "cnc_machine_unavailable")
    assert accepted_sheet_machine("CNC-01", enabled=True, fits=False) == ("", "cnc_machine_does_not_fit_sheet")
    assert accepted_sheet_machine("CNC-01", enabled=True, fits=True) == ("CNC-01", "")


def test_initialized_sheet_is_not_reseeded_when_its_operation_list_is_empty():
    assert should_provision(True) is False
    drafted = build_initial_associations(seed_order_settings(_factory(), PROFILES)["sources"], {SOURCE_CUT})
    assert drafted
    assert display_operation_defaults(_factory())
