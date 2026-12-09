"""Factory CNC operation defaults, one-time provision, and perimeter placement."""

from __future__ import annotations

import copy

import pytest

from almdina_erp.almdina_erp.application.cnc.operation_defaults import (
    calculate_association_batch,
)
from almdina_erp.almdina_erp.application.security.permission_matrix import (
    normalize_capability_state,
)
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
    BALL_NOSE,
    RATE_UNITS_MM_SEC,
    TOOL_UNITS_MM,
    MachiningSetupError,
    artcam_tool_storage,
    normalize_artcam_tool,
    normalize_associations,
    normalize_profile,
    order_program_by_associations,
    vectors_from_paths,
)
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    CANONICAL_SOURCES,
    SOURCE_CUT,
    SOURCE_GROOVE,
    SOURCE_HANDLE,
    SOURCE_LINER,
    SOURCE_OUT,
    SOURCE_SELECTED,
    OperationDefaultsError,
    association_perimeter_precedes_milling,
    build_initial_associations,
    display_operation_defaults,
    ids_needing_calculation,
    insert_out_index,
    nc_export_blockers,
    normalize_operation_defaults,
    plan_connect,
    plan_delete_out,
    plan_disconnect,
    provision_rows,
    selected_vector_conflicts,
    should_provision,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import SHEET_PERIMETER_PATH_KEY
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.domain.security.factory_settings import decide_settings_update


PROFILES = {"profile:liner", "profile:cut", "profile:out", "profile:handle", "profile:groove"}


def _row(source, name="", profile="", sequence=0):
    return {
        "source_key": source,
        "default_name": name,
        "profile_id": profile,
        "sequence": sequence,
    }


def _complete(**overrides):
    rows = [
        _row(SOURCE_LINER, "Liner", "profile:liner"),
        _row(SOURCE_HANDLE, "Handle Recess", "profile:handle"),
        _row(SOURCE_GROOVE, "Rear Groove", "profile:groove"),
        _row(SOURCE_CUT, "cut path", "profile:cut"),
        _row(SOURCE_OUT, "out", "profile:out"),
        _row(SOURCE_SELECTED, "Selected Vectors", "profile:cut"),
    ]
    by_source = {row["source_key"]: row for row in rows}
    for source, values in overrides.items():
        by_source[source].update(values)
    return list(by_source[source] for source in CANONICAL_SOURCES)


def _layer(association_id, source, name, profile):
    return {
        "association_id": association_id,
        "name": name,
        "profile_id": profile,
        "selection": {"kind": "layer", "operation_key": source},
        "local_values": {"final_depth_mm": 12},
        "toolpath_id": f"toolpath:{association_id}",
    }


def test_defaults_save_order_blank_profile_and_reject_bad_rows():
    stored = normalize_operation_defaults(
        [
            _row(SOURCE_CUT, "قص الدرف", "profile:cut"),
            _row(SOURCE_OUT, "قص المحيط", ""),
            _row(SOURCE_SELECTED, "قص المتجهات المحددة", "profile:cut"),
            _row(SOURCE_LINER, "فرزة البرواز", "profile:liner"),
            _row(SOURCE_HANDLE, "فرزة المسكة", "profile:handle"),
            _row(SOURCE_GROOVE, "فرزة الظهر", "profile:groove"),
        ],
        PROFILES,
    )
    assert [row["source_key"] for row in stored] == [
        SOURCE_CUT,
        SOURCE_OUT,
        SOURCE_SELECTED,
        SOURCE_LINER,
        SOURCE_HANDLE,
        SOURCE_GROOVE,
    ]
    assert stored[1]["profile_id"] == ""
    assert [row["sequence"] for row in stored] == [1, 2, 3, 4, 5, 6]
    shown = display_operation_defaults(stored)
    assert [row["source_key"] for row in shown][:3] == [SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
    duplicated = _complete()
    duplicated.append(_row(SOURCE_CUT, "again", "profile:cut"))
    with pytest.raises(OperationDefaultsError) as duplicate:
        normalize_operation_defaults(duplicated, PROFILES)
    assert duplicate.value.code == "operation_default_source_duplicate"
    with pytest.raises(OperationDefaultsError) as unknown:
        normalize_operation_defaults(_complete()[:-1], PROFILES)
    assert unknown.value.code == "operation_default_source_invalid"
    bad = _complete()
    bad[0]["profile_id"] = "profile:missing"
    with pytest.raises(OperationDefaultsError) as profile:
        normalize_operation_defaults(bad, PROFILES)
    assert profile.value.code == "operation_default_profile_invalid"


def test_operation_defaults_permission_is_separate_from_cnc_tool_defaults():
    rows = _complete()
    denied = decide_settings_update(
        [Capability.EDIT_FACTORY_CNC_DEFAULTS],
        {"cnc_operation_defaults_json": rows},
    )
    assert denied.allowed is False
    assert denied.code == "missing_capability"
    allowed = decide_settings_update(
        [Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS],
        {"cnc_operation_defaults_json": rows},
    )
    assert allowed.allowed is True
    other_section = decide_settings_update(
        [Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS],
        {"cnc_default_preset_cut_path": "T1"},
    )
    assert other_section.allowed is False
    assert other_section.code == "missing_capability"
    implied = normalize_capability_state({Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS: True})
    assert implied[Capability.VIEW_FACTORY_SETTINGS] is True
    assert implied[Capability.EDIT_FACTORY_CNC_DEFAULTS] is False
    assert implied[Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS] is True
    machine_allowed = decide_settings_update(
        [Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS],
        {"cnc_default_operational_machine": "CNC-01"},
    )
    assert machine_allowed.allowed is True
    machine_denied = decide_settings_update(
        [Capability.EDIT_FACTORY_CNC_DEFAULTS],
        {"cnc_default_operational_machine": "CNC-01"},
    )
    assert machine_denied.allowed is False
    order_edit = normalize_capability_state({Capability.EDIT_ORDER_CNC_OPERATION_DEFAULTS: True})
    assert order_edit[Capability.EDIT_ORDER_CNC_OPERATION_DEFAULTS] is True
    assert order_edit[Capability.EDIT_FACTORY_CNC_OPERATION_DEFAULTS] is False
    assert order_edit[Capability.VIEW_CNC_OPERATIONAL_FILES] is True


def test_initial_provision_skips_missing_profiles_out_and_selected_vectors():
    defaults = display_operation_defaults(_complete(back_groove={"profile_id": ""}))
    available = {SOURCE_LINER, SOURCE_HANDLE, SOURCE_GROOVE, SOURCE_CUT, SOURCE_OUT}
    drafted = build_initial_associations(defaults, available, new_id=lambda prefix: f"{prefix}:fixed")
    assert [row["selection"]["operation_key"] for row in drafted] == [
        SOURCE_LINER,
        SOURCE_HANDLE,
        SOURCE_CUT,
    ]
    assert all(row["selection"]["kind"] == "layer" for row in drafted)
    assert drafted[0]["name"] == "Liner"
    blank_name = display_operation_defaults(_complete(liner={"default_name": ""}))
    named = build_initial_associations(blank_name, {SOURCE_LINER}, new_id=lambda prefix: f"{prefix}:one")
    assert named[0]["name"] == "Liner"
    assert should_provision(False) is True
    assert should_provision(True) is False
    kept = provision_rows([_layer("association:kept", SOURCE_LINER, "Mine", "profile:liner")], drafted)
    assert [row["association_id"] for row in kept] == ["association:kept"]
    assert provision_rows([], drafted) == drafted


def test_out_insert_follows_factory_order_without_moving_current_rows():
    factory_before = [SOURCE_LINER, SOURCE_HANDLE, SOURCE_GROOVE, SOURCE_OUT, SOURCE_CUT, SOURCE_SELECTED]
    current = [SOURCE_LINER, SOURCE_HANDLE, SOURCE_GROOVE, SOURCE_CUT]
    assert insert_out_index(current, factory_before) == 3
    factory_after = [SOURCE_LINER, SOURCE_HANDLE, SOURCE_GROOVE, SOURCE_CUT, SOURCE_OUT, SOURCE_SELECTED]
    assert insert_out_index(current, factory_after) == 4
    between = [SOURCE_LINER, SOURCE_OUT, SOURCE_HANDLE, SOURCE_CUT]
    assert insert_out_index([SOURCE_LINER, SOURCE_HANDLE, SOURCE_CUT], between) == 1
    conflict = insert_out_index([SOURCE_CUT, SOURCE_LINER, SOURCE_HANDLE], between)
    assert conflict == 2
    manual = [SOURCE_CUT, SOURCE_LINER, SOURCE_HANDLE]
    assert manual[:conflict] + [SOURCE_OUT] + manual[conflict:] == [
        SOURCE_CUT,
        SOURCE_LINER,
        SOURCE_OUT,
        SOURCE_HANDLE,
    ]


def _defaults_for_plan():
    return display_operation_defaults(_complete())


def test_connect_and_disconnect_keep_cut_and_use_the_out_profile():
    cut = _layer("association:cut", SOURCE_CUT, "My cut", "profile:cut")
    liner = _layer("association:liner", SOURCE_LINER, "My liner", "profile:liner")
    before_cut = display_operation_defaults([
        _row(SOURCE_LINER, "Liner", "profile:liner"),
        _row(SOURCE_HANDLE, "Handle Recess", "profile:handle"),
        _row(SOURCE_GROOVE, "Rear Groove", "profile:groove"),
        _row(SOURCE_OUT, "out", "profile:out"),
        _row(SOURCE_CUT, "cut path", "profile:cut"),
        _row(SOURCE_SELECTED, "Selected Vectors", "profile:cut"),
    ])
    connected = plan_connect([liner, cut], before_cut, PROFILES, new_id=lambda prefix: f"{prefix}:out")
    assert connected.join_mode == "connected"
    assert [row["association_id"] for row in connected.associations] == [
        "association:liner",
        "association:out",
        "association:cut",
    ]
    created = connected.associations[1]
    assert created["profile_id"] == "profile:out"
    assert created["profile_id"] != cut["profile_id"]
    assert created["name"] == "out"
    assert connected.recalculate_ids == ["association:cut", "association:out"]
    assert cut["name"] == "My cut"
    again = plan_connect(connected.associations, _defaults_for_plan(), PROFILES)
    assert [row["association_id"] for row in again.associations].count("association:out") == 1
    without_cut = plan_connect([liner], _defaults_for_plan(), PROFILES)
    assert without_cut.join_mode == "connected"
    assert [row["association_id"] for row in without_cut.associations] == ["association:liner"]
    assert without_cut.recalculate_ids == []
    missing = _complete(sheet_perimeter={"profile_id": ""})
    with pytest.raises(OperationDefaultsError) as required:
        plan_connect([cut], display_operation_defaults(missing), PROFILES)
    assert required.value.code == "out_default_profile_required"
    released = plan_disconnect(connected.associations)
    assert released.join_mode == "separate"
    assert [row["association_id"] for row in released.associations] == [
        "association:liner",
        "association:cut",
    ]
    assert released.recalculate_ids == ["association:cut"]
    assert released.removed_ids == ["association:out"]
    assert plan_delete_out(connected.associations, "association:out", "connected").join_mode == "separate"
    assert plan_delete_out([created], "association:out", "connected") is None
    assert plan_delete_out(connected.associations, "association:liner", "connected") is None
    repeated = plan_connect(released.associations, _defaults_for_plan(), PROFILES, new_id=lambda prefix: f"{prefix}:out2")
    folded = plan_disconnect(repeated.associations)
    assert [row["name"] for row in folded.associations] == ["My liner", "My cut"]


def test_perimeter_order_warning_and_selected_vector_conflicts_stay_explicit():
    early = [
        _layer("association:out", SOURCE_OUT, "out", "profile:out"),
        _layer("association:liner", SOURCE_LINER, "liner", "profile:liner"),
    ]
    early[0]["selection"] = {"kind": "sheet_perimeter"}
    assert association_perimeter_precedes_milling(early) is True
    late = [
        _layer("association:liner", SOURCE_LINER, "liner", "profile:liner"),
        early[0],
    ]
    assert association_perimeter_precedes_milling(late) is False
    selected = {
        "association_id": "association:selected",
        "name": "Chosen",
        "selection": {"kind": "selected_vectors", "vector_ids": ["cut_path:old-perimeter"]},
    }
    assert selected_vector_conflicts([selected], {"cut_path:piece"}) == ["Chosen"]
    pending = {
        "association_id": "association:pending",
        "name": "Pending",
        "selection": {"kind": "selected_vectors", "vector_ids": []},
    }
    assert selected_vector_conflicts([pending], {"cut_path:piece"}) == []


def test_connect_and_disconnect_do_not_drop_or_duplicate_vectors():
    tool = artcam_tool_storage(normalize_artcam_tool({
        "description": "T9_CUT",
        "tool_type": BALL_NOSE,
        "tool_number": 9,
        "tool_units": TOOL_UNITS_MM,
        "rate_units": RATE_UNITS_MM_SEC,
        "notes": "",
        "diameter_mm": 5.0,
        "stepdown_mm": 19.0,
        "final_tool_offset_mm": 2.5,
        "stepover_size_mm": 0.2,
        "stepover_percent": 4,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_sec": 170.0,
        "plunge_rate_mm_sec": 30.0,
    }))
    tool["preset_name"] = "T9_CUT"
    tool["enabled"] = True
    known = {"T9_CUT": tool}
    cut_profile = normalize_profile(
        {
            "profile_id": "profile:cut",
            "name": "Cut",
            "tool_preset": "T9_CUT",
            "final_depth_mm": 8,
            "safe_z_mm": 20,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 20,
        },
        known_tools=known,
    )
    out_profile = normalize_profile(
        {
            "profile_id": "profile:out",
            "name": "Out",
            "tool_preset": "T9_CUT",
            "final_depth_mm": 5,
            "safe_z_mm": 20,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 20,
        },
        known_tools=known,
    )
    separate_catalog = vectors_from_paths([
        {
            "path_key": "cut_path:piece-a:outer",
            "operation_key": "cut_path",
            "dxf_layer": "CUT_PATH",
            "piece_instance_id": "piece-a",
            "piece_label": "A",
        }
    ])
    separate_rows = normalize_associations(
        [_layer("association:cut", SOURCE_CUT, "My cut", "profile:cut")],
        profiles=[cut_profile],
        catalog=separate_catalog,
        known_tools=known,
    )
    assert separate_rows[0]["vector_ids"] == ["cut_path:piece-a:outer"]
    connected_catalog = vectors_from_paths([
        {
            "path_key": "cut_path:piece-a:outer",
            "operation_key": "cut_path",
            "dxf_layer": "CUT_PATH",
            "piece_instance_id": "piece-a",
            "piece_label": "A",
        },
        {
            "path_key": SHEET_PERIMETER_PATH_KEY,
            "operation_key": "sheet_perimeter",
            "dxf_layer": "CUT_PATH",
            "piece_instance_id": "",
            "piece_label": "OUT",
        },
    ])
    before_cut = display_operation_defaults([
        _row(SOURCE_OUT, "out", "profile:out"),
        _row(SOURCE_CUT, "cut path", "profile:cut"),
        _row(SOURCE_LINER, "Liner", "profile:liner"),
        _row(SOURCE_HANDLE, "Handle Recess", "profile:handle"),
        _row(SOURCE_GROOVE, "Rear Groove", "profile:groove"),
        _row(SOURCE_SELECTED, "Selected Vectors", "profile:cut"),
    ])
    planned = plan_connect(
        separate_rows,
        before_cut,
        {"profile:out", "profile:cut"},
        new_id=lambda prefix: f"{prefix}:out",
    )
    assigned = normalize_associations(
        planned.associations,
        profiles=[cut_profile, out_profile],
        catalog=connected_catalog,
        known_tools=known,
    )
    owned = [vector_id for row in assigned for vector_id in row["vector_ids"]]
    assert owned == [SHEET_PERIMETER_PATH_KEY, "cut_path:piece-a:outer"]
    assert len(owned) == len(set(owned))
    folded = plan_disconnect(assigned)
    returned = normalize_associations(
        folded.associations,
        profiles=[cut_profile, out_profile],
        catalog=separate_catalog,
        known_tools=known,
    )
    assert [row["association_id"] for row in returned] == ["association:cut"]
    assert returned[0]["vector_ids"] == ["cut_path:piece-a:outer"]
    assert returned[0]["name"] == "My cut"
    assert returned[0]["local_values"]["final_depth_mm"] == separate_rows[0]["local_values"]["final_depth_mm"]


def test_nc_order_follows_associations_and_blocks_incomplete_results():
    program = {
        "operations": [
            {
                "operation_key": "cut_path",
                "toolpaths": [
                    {"path_key": "cut_path:piece", "vector_id": "cut_path:piece", "points": [[0, 0], [1, 0]]},
                    {"path_key": SHEET_PERIMETER_PATH_KEY, "vector_id": SHEET_PERIMETER_PATH_KEY, "points": [[0, 0], [2, 0]]},
                ],
            }
        ]
    }
    associations = [
        {"association_id": "association:liner", "vector_ids": []},
        {"association_id": "association:out", "vector_ids": [SHEET_PERIMETER_PATH_KEY]},
        {"association_id": "association:cut", "vector_ids": ["cut_path:piece"]},
    ]
    ordered = order_program_by_associations(program, associations)
    keys = [
        path.get("vector_id") or path.get("path_key")
        for operation in ordered["operations"]
        for path in operation["toolpaths"]
    ]
    assert keys == [SHEET_PERIMETER_PATH_KEY, "cut_path:piece"]
    ready = {
        "association_id": "association:cut",
        "name": "Cut",
        "toolpath_id": "toolpath:cut",
        "vector_ids": ["cut_path:piece"],
        "geometry_ready": True,
        "selection": {"kind": "layer", "operation_key": "cut_path"},
    }
    assert nc_export_blockers([ready], [{"toolpath_id": "toolpath:cut", "vector_ids": ["cut_path:piece"]}]) == []
    assert nc_export_blockers([], []) == []
    failed = dict(ready, toolpath_id="", calculation_error="geometry_not_ready", geometry_ready=False)
    blocked = nc_export_blockers([failed], [])
    assert blocked[0]["name"] == "Cut"
    assert blocked[0]["code"] == "geometry_not_ready"
    stale = nc_export_blockers(
        [ready],
        [{"toolpath_id": "toolpath:cut", "vector_ids": ["cut_path:other"]}],
    )
    assert stale[0]["code"] == "stored_toolpath_geometry_mismatch"
    assert ids_needing_calculation([ready, failed]) == ["association:cut"] or failed["association_id"] in ids_needing_calculation([failed])


def _stored_tool():
    tool = artcam_tool_storage(normalize_artcam_tool({
        "description": "T9_CUT",
        "tool_type": BALL_NOSE,
        "tool_number": 9,
        "tool_units": TOOL_UNITS_MM,
        "rate_units": RATE_UNITS_MM_SEC,
        "notes": "",
        "diameter_mm": 5.0,
        "stepdown_mm": 19.0,
        "final_tool_offset_mm": 2.5,
        "stepover_size_mm": 0.2,
        "stepover_percent": 4,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_sec": 170.0,
        "plunge_rate_mm_sec": 30.0,
    }))
    tool["preset_name"] = "T9_CUT"
    tool["enabled"] = True
    return tool


def _calculated_association(association_id, vector_id):
    tool = _stored_tool()
    profile = normalize_profile(
        {
            "profile_id": "profile:cut",
            "name": "Cut",
            "tool_preset": "T9_CUT",
            "final_depth_mm": 8,
            "safe_z_mm": 20,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 20,
        },
        known_tools={"T9_CUT": tool},
    )
    rows = normalize_associations(
        [{
            "association_id": association_id,
            "name": association_id,
            "profile_id": profile["profile_id"],
            "selection": {"kind": "vectors", "vector_ids": [vector_id]},
            "local_values": copy.deepcopy(profile),
        }],
        profiles=[profile],
        catalog=vectors_from_paths([{
            "path_key": vector_id,
            "operation_key": "cut_path",
            "dxf_layer": "CUT_PATH",
            "piece_instance_id": "piece",
            "piece_label": "A",
        }]),
        known_tools={"T9_CUT": tool},
    )
    return rows[0]


def _program(vector_id):
    return {
        "operations": [{
            "operation_key": "cut_path",
            "toolpaths": [{
                "path_key": vector_id,
                "operation_key": "cut_path",
                "dxf_layer": "CUT_PATH",
                "ready": True,
                "closed": True,
                "points": [[0, 0], [10, 0], [10, 10]],
                "issues": [],
            }],
        }]
    }


def test_calculation_batch_keeps_successes_and_atomic_failure_is_not_returned():
    first = _calculated_association("association:ok", "cut_path:ok")
    second = _calculated_association("association:bad", "cut_path:bad")
    original = copy.deepcopy([first, second])
    snapshots = []
    catalog = [
        {"vector_id": "cut_path:ok", "path_key": "cut_path:ok"},
        {"vector_id": "cut_path:bad", "path_key": "cut_path:bad"},
    ]

    def compile_program(_known, overrides):
        if "cut_path:bad" in overrides:
            raise MachiningSetupError("geometry_not_ready")
        return _program("cut_path:ok")

    with pytest.raises(MachiningSetupError):
        calculate_association_batch(
            associations=original,
            snapshots=snapshots,
            catalog=catalog,
            known_presets={},
            association_ids=["association:ok", "association:bad"],
            compile_program=compile_program,
            atomic=True,
        )
    assert original[0].get("toolpath_id", "") == ""
    assert snapshots == []
    calculated, stored, failures = calculate_association_batch(
        associations=original,
        snapshots=[],
        catalog=catalog,
        known_presets={},
        association_ids=["association:ok", "association:bad"],
        compile_program=compile_program,
        atomic=False,
    )
    assert calculated[0]["toolpath_id"]
    assert calculated[1]["toolpath_id"] == ""
    assert calculated[1]["calculation_error"] == "geometry_not_ready"
    assert calculated[1]["geometry_ready"] is False
    assert [row["association_id"] for row in failures] == ["association:bad"]
    assert stored[0]["association_id"] == "association:ok"
    assert ids_needing_calculation(calculated) == ["association:bad"]
