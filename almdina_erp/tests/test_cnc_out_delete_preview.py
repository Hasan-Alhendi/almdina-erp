"""Deleting OUT saves separate geometry. A later connected preview does not.

The delete request recalculates CUT. The failure appears only when the next
preview still asks for the connected perimeter, because that program no longer
contains the saved CUT path.
"""

from __future__ import annotations

import pytest

from almdina_erp.almdina_erp.application.cnc.program import compile_sheet_program
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
    MachiningSetupError,
    overlay_frozen_toolpaths,
)
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import plan_delete_out


def _piece():
    return {
        "piece_instance_id": "A",
        "label": "A",
        "sheet_no": 1,
        "piece_type": "Regular",
        "extra_liner": 0,
        "extra_back_groove": 0,
        "extra_recessed_handle_cutout": 0,
        "geometry": {
            "schema_version": 1,
            "unit": "mm",
            "coordinate_space": "usable_sheet",
            "outer": [[40, 40], [340, 40], [340, 440], [40, 440]],
            "holes": [],
        },
    }


def _preset():
    return {
        "preset_name": "Finish",
        "tool_name": "Finish",
        "tool_number": "T9",
        "tool_diameter_mm": 5,
        "final_depth_mm": 18,
        "spindle_speed_rpm": 15000,
        "feed_rate_mm_min": 8000,
        "plunge_rate_mm_min": 1500,
        "pass_depth_mm": 6,
        "enabled": True,
    }


def _snapshot():
    return {
        "kerf_mm": 5,
        "full_board_width_cm": 122,
        "full_board_length_cm": 244,
        "sheets": [{
            "sheet_no": 1,
            "full_width_cm": 122,
            "full_length_cm": 244,
            "applied_trim_width_cm": 0,
            "applied_trim_length_cm": 0,
        }],
    }


def _compile(mode):
    order = ["sheet_perimeter", "cut_path"] if mode == "connected" else ["cut_path"]
    presets = {"cut_path": "Finish"}
    if mode == "connected":
        presets["sheet_perimeter"] = "Finish"
    return compile_sheet_program(
        sheet_no=1,
        pieces=[_piece()],
        snapshot=_snapshot(),
        operation_presets=presets,
        path_overrides={},
        operation_order=order,
        known_presets={"Finish": _preset()},
        perimeter_join_mode=mode,
    )


def _keys(program):
    return [path["path_key"] for operation in program["operations"] for path in operation["toolpaths"]]


def _frozen(program, toolpath_id):
    paths = []
    for operation in program["operations"]:
        for path in operation["toolpaths"]:
            paths.append({
                "path_key": path["path_key"],
                "vector_id": path.get("vector_id") or path["path_key"],
                "operation_key": operation["operation_key"],
                "dxf_layer": "CUT_PATH",
                "points": path.get("points") or [[0, 0], [1, 0]],
                "closed": True,
            })
    return {
        "toolpath_id": toolpath_id,
        "archived": False,
        "paths": paths,
        "vector_ids": [path["path_key"] for path in paths],
    }


def test_stale_connected_preview_rejects_the_recalculated_cut_and_separate_preview_accepts_it():
    separate = _compile("separate")
    connected = _compile("connected")
    assert _keys(separate) == ["cut_path:A:outer"]
    assert "cut_path:A:outer" not in _keys(connected)
    snapshot = _frozen(separate, "toolpath:cut")
    association = [{
        "association_id": "association:cut",
        "name": "My cut",
        "toolpath_id": "toolpath:cut",
        "vector_ids": ["cut_path:A:outer"],
        "selection": {"kind": "layer", "operation_key": "cut_path"},
    }]
    with pytest.raises(MachiningSetupError) as mismatch:
        overlay_frozen_toolpaths(connected, [snapshot], association)
    assert mismatch.value.code == "stored_toolpath_geometry_mismatch"
    overlaid = overlay_frozen_toolpaths(separate, [snapshot], association)
    assert _keys(overlaid) == ["cut_path:A:outer"]


def test_deleting_connected_out_plans_the_same_disconnect_without_reordering_cut():
    cut = {
        "association_id": "association:cut",
        "name": "My cut",
        "profile_id": "profile:cut",
        "selection": {"kind": "layer", "operation_key": "cut_path"},
        "local_values": {"final_depth_mm": 12, "tool_preset": "MyCut"},
        "toolpath_id": "toolpath:cut",
    }
    out = {
        "association_id": "association:out",
        "name": "out",
        "profile_id": "profile:out",
        "selection": {"kind": "sheet_perimeter"},
        "toolpath_id": "toolpath:out",
    }
    liner = {
        "association_id": "association:liner",
        "name": "My liner",
        "selection": {"kind": "layer", "operation_key": "liner"},
    }
    folded = plan_delete_out([liner, out, cut], "association:out", "connected")
    assert folded is not None
    assert folded.join_mode == "separate"
    assert folded.removed_ids == ["association:out"]
    assert folded.recalculate_ids == ["association:cut"]
    assert [row["association_id"] for row in folded.associations] == [
        "association:liner",
        "association:cut",
    ]
    kept = folded.associations[1]
    assert kept["name"] == "My cut"
    assert kept["profile_id"] == "profile:cut"
    assert kept["local_values"]["tool_preset"] == "MyCut"
    assert plan_delete_out([out], "association:out", "connected") is None
    assert plan_delete_out([liner, out, cut], "association:liner", "connected") is None
