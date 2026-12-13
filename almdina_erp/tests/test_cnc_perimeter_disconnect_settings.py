"""Disconnecting a connected perimeter must save the target geometry.

Calculation already drops an operation that is no longer on the sheet.
Saving the previous ``sheet_perimeter`` preset is rejected before that.
These tests keep the rejection and show the settings used for the new
geometry.
"""

from __future__ import annotations

import copy

import pytest

from almdina_erp.almdina_erp.application.cnc.program import compile_sheet_program
from almdina_erp.almdina_erp.application.cnc.workspace import prepare_sheet_settings
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import archive_association
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    display_operation_defaults,
    plan_connect,
    plan_delete_out,
    plan_disconnect,
    selected_vector_conflicts,
    source_of,
)
from almdina_erp.almdina_erp.domain.cnc.operational_file import (
    ApprovedPlanRef,
    OperationalFileError,
    align_saved_settings_to_catalog,
    catalog_sheet,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import SHEET_PERIMETER_PATH_KEY


def _raw(name: str) -> dict:
    return {
        "preset_name": name,
        "tool_name": name,
        "tool_number": "T9",
        "tool_diameter_mm": 5,
        "final_depth_mm": 18,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_min": 8000,
        "plunge_rate_mm_min": 1500,
        "pass_depth_mm": 6,
        "enabled": True,
    }


PRESETS = {
    "MyCut": _raw("MyCut"),
    "Groove": _raw("Groove"),
    "PieceBit": _raw("PieceBit"),
    "PerimeterBit": _raw("PerimeterBit"),
    "Finish": _raw("Finish"),
}


def _rect(x, y, width, height):
    return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]]


def _piece(instance_id, *, liner=False, hole=False):
    piece = {
        "piece_instance_id": instance_id,
        "label": instance_id,
        "sheet_no": 1,
        "piece_type": "Regular",
        "extra_liner": 1 if liner else 0,
        "extra_back_groove": 0,
        "extra_recessed_handle_cutout": 0,
        "geometry": {
            "schema_version": 1,
            "unit": "mm",
            "coordinate_space": "usable_sheet",
            "outer": _rect(40, 40, 300, 400),
            "holes": [_rect(80, 80, 40, 40)] if hole else [],
        },
    }
    if liner:
        piece.update(
            {
                "liner_reference_side": "Left",
                "liner_offset_cm": 2,
                "liner_width_cm": 1.5,
                "liner_start_cm": 0,
                "liner_length_cm": 10,
            }
        )
    return piece


def _snapshot():
    return {
        "kerf_mm": 5,
        "full_board_width_cm": 122,
        "full_board_length_cm": 244,
        "sheets": [
            {
                "sheet_no": 1,
                "full_width_cm": 122,
                "full_length_cm": 244,
                "applied_trim_width_cm": 0,
                "applied_trim_length_cm": 0,
            }
        ],
    }


def _plan(source_type="System"):
    return ApprovedPlanRef(name="PLAN-1", revision=3, source_type=source_type, status="Approved")


def _connected_saved(*, liner=True):
    operations = [
        {"operation_key": "liner", "tool_preset": "Groove", "preset_source": "Sheet", "sequence": 1},
        {"operation_key": "sheet_perimeter", "tool_preset": "PerimeterBit", "preset_source": "Sheet", "sequence": 2},
        {"operation_key": "cut_path", "tool_preset": "MyCut", "preset_source": "Sheet", "sequence": 3},
    ]
    if not liner:
        operations = [row for row in operations if row["operation_key"] != "liner"]
    return {
        "operations": operations,
        "paths": [
            {"path_key": "cut_path:A:outer", "tool_preset": "PieceBit"},
            {"path_key": SHEET_PERIMETER_PATH_KEY, "tool_preset": "PerimeterBit"},
        ],
        "perimeter_join_mode": "connected",
        "cut_path_early_confirmed": 0,
        "cnc_machine": "MACHINE-1",
        "offset_left_cm": 1.5,
        "offset_bottom_cm": 2.5,
        "width_stop_side": "Left Side",
        "width_stop_cm": 4,
        "length_stop_side": "Bottom Side",
        "length_stop_cm": 6,
        "settings_revision": 4,
    }


def _preset_maps(saved):
    operations = {}
    sources = {}
    order = []
    for row in sorted(saved["operations"], key=lambda item: int(item["sequence"])):
        operations[row["operation_key"]] = row["tool_preset"]
        sources[row["operation_key"]] = row["preset_source"]
        order.append(row["operation_key"])
    paths = {row["path_key"]: row["tool_preset"] for row in saved["paths"]}
    return operations, paths, order, sources


def _prepare(pieces, saved, *, mode, source_type="System", presets=None):
    operations, paths, order, sources = _preset_maps(saved)
    if presets is not None:
        operations = dict(presets)
    catalog = catalog_sheet(1, pieces, include_sheet_perimeter=mode == "connected")
    operations, paths, order, sources = align_saved_settings_to_catalog(
        catalog,
        operation_presets=operations,
        path_overrides=paths,
        operation_order=order,
        operation_sources=sources,
    )
    prepared = prepare_sheet_settings(
        order_name="DCO-1",
        approved_plan=_plan(source_type),
        plan_is_current=True,
        pieces=pieces,
        sheet_no=1,
        existing=saved,
        operation_presets=operations,
        path_overrides=paths,
        known_presets=PRESETS,
        machine_profile={"fingerprint_payload": {}},
        operation_order=None,
        perimeter_join_mode=mode,
        factory_defaults={"cut_path": "Finish", "liner": "Finish"},
        cnc_machine="",
    )
    return prepared, operations, paths, order, sources


def _operation_keys(prepared):
    return [row["operation_key"] for row in prepared["operations"]]


def _program_keys(program):
    return [
        path["path_key"]
        for operation in program["operations"]
        for path in operation["toolpaths"]
    ]


def _cut():
    return {
        "association_id": "association:cut",
        "name": "My cut",
        "profile_id": "profile:cut",
        "selection": {"kind": "layer", "operation_key": "cut_path"},
        "local_values": {"final_depth_mm": 12, "tool_preset": "MyCut", "tool_values": {"tool_number": 3}},
        "toolpath_id": "toolpath:cut",
    }


def _out():
    return {
        "association_id": "association:out",
        "name": "out",
        "profile_id": "profile:out",
        "selection": {"kind": "sheet_perimeter"},
        "local_values": {"final_depth_mm": 18},
        "toolpath_id": "toolpath:out",
    }


def _liner():
    return {
        "association_id": "association:liner",
        "name": "My liner",
        "profile_id": "profile:liner",
        "selection": {"kind": "layer", "operation_key": "liner"},
        "local_values": {"final_depth_mm": 4},
        "toolpath_id": "toolpath:liner",
    }


def test_unaligned_separate_save_is_rejected_at_unknown_operation_then_unknown_path():
    pieces = [_piece("A", liner=True)]
    saved = _connected_saved()
    operations, paths, _order, _sources = _preset_maps(saved)
    with pytest.raises(OperationalFileError) as first:
        prepare_sheet_settings(
            order_name="DCO-1",
            approved_plan=_plan(),
            plan_is_current=True,
            pieces=pieces,
            sheet_no=1,
            existing=saved,
            operation_presets=operations,
            path_overrides=paths,
            known_presets=PRESETS,
            machine_profile={"fingerprint_payload": {}},
            operation_order=None,
            perimeter_join_mode="separate",
            factory_defaults={"cut_path": "Finish"},
            cnc_machine="",
        )
    assert first.value.code == "unknown_operation"
    operations.pop("sheet_perimeter")
    with pytest.raises(OperationalFileError) as second:
        prepare_sheet_settings(
            order_name="DCO-1",
            approved_plan=_plan(),
            plan_is_current=True,
            pieces=pieces,
            sheet_no=1,
            existing=saved,
            operation_presets=operations,
            path_overrides=paths,
            known_presets=PRESETS,
            machine_profile={"fingerprint_payload": {}},
            operation_order=None,
            perimeter_join_mode="separate",
            factory_defaults={"cut_path": "Finish"},
            cnc_machine="",
        )
    assert second.value.code == "unknown_path"


def test_separate_keeps_cut_and_other_operations_and_drops_perimeter_setup():
    pieces = [_piece("A", liner=True)]
    saved = _connected_saved()
    before = copy.deepcopy(saved)
    prepared, operations, paths, order, sources = _prepare(pieces, saved, mode="separate")
    assert saved == before
    assert "sheet_perimeter" not in operations
    assert "sheet_perimeter" not in sources
    assert "sheet_perimeter" not in order
    assert SHEET_PERIMETER_PATH_KEY not in paths
    assert operations["cut_path"] == "MyCut"
    assert operations["liner"] == "Groove"
    assert paths["cut_path:A:outer"] == "PieceBit"
    assert order == ["liner", "cut_path"]
    assert _operation_keys(prepared) == ["liner", "cut_path"]
    stored = {row["operation_key"]: row for row in prepared["operations"]}
    assert stored["cut_path"]["tool_preset"] == "MyCut"
    assert stored["cut_path"]["preset_source"] == "Sheet"
    assert stored["liner"]["tool_preset"] == "Groove"
    assert stored["liner"]["preset_source"] == "Sheet"
    assert all(row["path_key"] != SHEET_PERIMETER_PATH_KEY for row in prepared["paths"])
    assert saved["cnc_machine"] == "MACHINE-1"
    assert saved["width_stop_cm"] == 4
    assert saved["length_stop_cm"] == 6
    assert saved["offset_left_cm"] == 1.5
    assert saved["offset_bottom_cm"] == 2.5
    assert prepared["settings_revision"] == 4


@pytest.mark.parametrize("source_type", ["System", "Uploaded DXF"])
def test_connect_and_disconnect_repeat_for_system_and_uploaded_plans(source_type):
    pieces = [_piece("A", liner=True, hole=True)]
    saved = _connected_saved()
    for _turn in range(3):
        connected, _operations, _paths, _order, _sources = _prepare(
            pieces, saved, mode="connected", source_type=source_type
        )
        assert _operation_keys(connected) == ["liner", "sheet_perimeter", "cut_path"]
        assert SHEET_PERIMETER_PATH_KEY in {row["path_key"] for row in connected["paths"]}
        saved = {
            **saved,
            "operations": connected["operations"],
            "paths": connected["paths"],
            "perimeter_join_mode": "connected",
        }
        separate, operations, paths, order, sources = _prepare(
            pieces, saved, mode="separate", source_type=source_type
        )
        assert "sheet_perimeter" not in operations
        assert "sheet_perimeter" not in sources
        assert SHEET_PERIMETER_PATH_KEY not in paths
        assert operations["cut_path"] == "MyCut"
        assert operations["liner"] == "Groove"
        assert _operation_keys(separate) == ["liner", "cut_path"]
        saved = {
            **saved,
            "operations": separate["operations"],
            "paths": separate["paths"],
            "perimeter_join_mode": "separate",
        }


def test_missing_liner_source_is_not_kept_and_cut_vectors_are_not_lost_or_duplicated():
    pieces = [_piece("A", liner=False, hole=True)]
    saved = _connected_saved(liner=False)
    prepared, operations, paths, _order, _sources = _prepare(pieces, saved, mode="separate")
    assert "liner" not in operations
    assert operations["cut_path"] == "MyCut"
    assert "sheet_perimeter" not in _operation_keys(prepared)
    catalog = catalog_sheet(1, pieces, include_sheet_perimeter=False)
    program = compile_sheet_program(
        sheet_no=1,
        pieces=pieces,
        snapshot=_snapshot(),
        operation_presets=operations,
        path_overrides=paths,
        operation_order=["cut_path"],
        known_presets=PRESETS,
        perimeter_join_mode="separate",
    )
    keys = _program_keys(program)
    expected = [path.path_key for path in catalog.paths]
    assert SHEET_PERIMETER_PATH_KEY not in keys
    assert keys.count("cut_path:A:outer") == 1
    assert all(keys.count(key) == 1 for key in expected)
    assert set(expected).issubset(set(keys))
    connected_catalog = catalog_sheet(1, pieces, include_sheet_perimeter=True)
    connected = compile_sheet_program(
        sheet_no=1,
        pieces=pieces,
        snapshot=_snapshot(),
        operation_presets={**operations, "sheet_perimeter": "MyCut"},
        path_overrides=paths,
        operation_order=["sheet_perimeter", "cut_path"],
        known_presets=PRESETS,
        perimeter_join_mode="connected",
    )
    connected_keys = _program_keys(connected)
    hole_keys = [path.path_key for path in connected_catalog.paths if ":hole:" in path.path_key]
    assert hole_keys
    assert connected_keys.count(SHEET_PERIMETER_PATH_KEY) == 1
    assert all(connected_keys.count(key) == 1 for key in hole_keys)
    assert len(connected_keys) == len(set(connected_keys))


def test_failed_prepare_does_not_replace_the_saved_sheet():
    pieces = [_piece("A", liner=True)]
    saved = _connected_saved()
    original = copy.deepcopy(saved)
    stored = {}
    operations, paths, order, sources = _preset_maps(saved)
    operations["cut_path"] = "MissingBit"
    catalog = catalog_sheet(1, pieces, include_sheet_perimeter=False)
    operations, paths, order, sources = align_saved_settings_to_catalog(
        catalog,
        operation_presets=operations,
        path_overrides=paths,
        operation_order=order,
        operation_sources=sources,
    )
    paths = {}
    with pytest.raises(OperationalFileError) as failure:
        stored["prepared"] = prepare_sheet_settings(
            order_name="DCO-1",
            approved_plan=_plan(),
            plan_is_current=True,
            pieces=pieces,
            sheet_no=1,
            existing=saved,
            operation_presets=operations,
            path_overrides=paths,
            known_presets=PRESETS,
            machine_profile={"fingerprint_payload": {}},
            operation_order=None,
            perimeter_join_mode="separate",
            factory_defaults={"cut_path": "Finish"},
            cnc_machine="",
        )
    assert failure.value.code == "preset_not_found"
    assert stored == {}
    assert saved == original


def test_disconnect_archives_out_and_keeps_cut_without_silent_vector_loss():
    cut = _cut()
    out = _out()
    liner = _liner()
    released = plan_disconnect([liner, out, cut])
    assert [row["association_id"] for row in released.associations] == [
        "association:liner",
        "association:cut",
    ]
    assert released.removed_ids == ["association:out"]
    assert released.recalculate_ids == ["association:cut"]
    kept = next(row for row in released.associations if row["association_id"] == "association:cut")
    assert kept["name"] == "My cut"
    assert kept["profile_id"] == "profile:cut"
    assert kept["local_values"]["final_depth_mm"] == 12
    assert kept["local_values"]["tool_preset"] == "MyCut"
    associations, snapshots = archive_association(
        released.associations,
        [{"association_id": "association:out", "toolpath_id": "toolpath:out", "archived": False}],
        "association:out",
    )
    assert [row["association_id"] for row in associations] == ["association:liner", "association:cut"]
    assert snapshots[0]["archived"] is True
    assert snapshots[0]["superseded_by"] == "archived"
    manual = {
        "association_id": "association:pick",
        "name": "Manual pocket",
        "selection": {"kind": "selected_vectors", "vector_ids": [SHEET_PERIMETER_PATH_KEY]},
    }
    catalog = catalog_sheet(1, [_piece("A")], include_sheet_perimeter=False)
    names = selected_vector_conflicts(
        [manual, cut],
        {path.path_key for path in catalog.paths},
    )
    assert names == ["Manual pocket"]
    assert manual["selection"]["vector_ids"] == [SHEET_PERIMETER_PATH_KEY]
    only_out = plan_disconnect([out])
    assert only_out.associations == []
    assert only_out.removed_ids == ["association:out"]
    assert only_out.recalculate_ids == []
    folded = plan_delete_out([liner, out, cut], "association:out", "connected")
    assert folded is not None
    assert folded.join_mode == "separate"
    assert [row["association_id"] for row in folded.associations] == [
        "association:liner",
        "association:cut",
    ]


def test_out_insert_position_still_follows_factory_default_order():
    cut = _cut()
    profiles = {"profile:cut", "profile:out"}
    out_first = display_operation_defaults(
        [
            {"source_key": "sheet_perimeter", "profile_id": "profile:out", "default_name": "out"},
            {"source_key": "cut_path", "profile_id": "profile:cut", "default_name": "cut"},
        ]
    )
    before = plan_connect([cut], out_first, profiles, new_id=lambda _prefix: "association:out")
    assert [source_of(row) for row in before.associations] == ["sheet_perimeter", "cut_path"]
    cut_first = display_operation_defaults(
        [
            {"source_key": "cut_path", "profile_id": "profile:cut", "default_name": "cut"},
            {"source_key": "sheet_perimeter", "profile_id": "profile:out", "default_name": "out"},
        ]
    )
    after = plan_connect([cut], cut_first, profiles, new_id=lambda _prefix: "association:out")
    assert [source_of(row) for row in after.associations] == ["cut_path", "sheet_perimeter"]
    assert next(row for row in after.associations if row["association_id"] == "association:cut")["name"] == "My cut"
