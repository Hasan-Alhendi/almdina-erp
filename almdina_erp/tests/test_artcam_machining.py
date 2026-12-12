"""ArtCAM tool, profile, vector association, and frozen toolpath rules."""

from __future__ import annotations

import copy

import pytest

from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
    BALL_NOSE,
    RATE_UNITS_MM_SEC,
    SELECTION_LAYER,
    SELECTION_SELECTED_VECTORS,
    SELECTION_SHEET_PERIMETER,
    SELECTION_VECTORS,
    TOOL_UNITS_MM,
    MachiningSetupError,
    append_snapshot,
    archive_association,
    artcam_tool_storage,
    association_availability,
    active_toolpath_snapshots,
    calculate_toolpath_snapshot,
    catalog_rows_from_program,
    clear_reversed_direction_conflicts,
    drop_resurrected_associations,
    geometry_groups,
    resolve_geometry_group,
    machining_tool_uses,
    nc_toolpath_fingerprint_rows,
    normalize_artcam_tool,
    normalize_associations,
    normalize_profile,
    order_program_by_associations,
    overlay_frozen_toolpaths,
    apply_reversed_directions,
    effective_operational_program,
    local_preset_payload,
    path_geometry_id,
    reversed_direction_block,
    release_stale_toolpath_links,
    shape_id,
    toggle_reversed_path,
    tool_copy_from_stored,
    vectors_from_paths,
)
from almdina_erp.almdina_erp.application.cnc.machining_setup import (
    accept_sheet_machining,
    freeze_calculated_toolpath,
    remember_toolpath_on_association,
    sheet_profiles_with_catalog,
)
from almdina_erp.almdina_erp.application.cnc.nc_export import build_simulation_nc
from almdina_erp.almdina_erp.domain.cnc.nc_interpreter import interpret_nc
from almdina_erp.almdina_erp.domain.cnc.operational_file import (
    settings_fingerprint,
)
from almdina_erp.almdina_erp.domain.cnc.tool_preset import (
    ToolPresetError,
    mm_per_min_from_sec,
    mm_per_sec_from_min,
    normalize_tool_preset,
    tool_delete_blockers,
    unused_tool_preset_can_be_deleted,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import SHEET_PERIMETER_PATH_KEY


def _artcam(**overrides):
    raw = {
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
    }
    raw.update(overrides)
    return raw


def _stored_tool():
    tool = normalize_artcam_tool(_artcam())
    stored = artcam_tool_storage(tool)
    stored["preset_name"] = "T9_CUT"
    stored["enabled"] = True
    return stored


def _profile(tool_name="T9_CUT", **overrides):
    raw = {
        "profile_id": "profile:liner",
        "name": "Liner profile",
        "tool_preset": tool_name,
        "final_depth_mm": 20,
        "safe_z_mm": 20,
        "home_x_mm": 0,
        "home_y_mm": 0,
        "home_z_mm": 20,
    }
    raw.update(overrides)
    return raw


def _vector(vector_id, operation="cut_path", layer="CUT_PATH", piece="piece-a"):
    return {
        "path_key": vector_id,
        "operation_key": operation,
        "dxf_layer": layer,
        "piece_instance_id": piece,
        "piece_label": piece,
    }


def _catalog(*rows):
    return vectors_from_paths(rows)


def _program(*path_keys, operation="cut_path", layer="CUT_PATH"):
    return {
        "operations": [
            {
                "operation_key": operation,
                "dxf_layer": layer,
                "toolpaths": [
                    {
                        "path_key": path_key,
                        "operation_key": operation,
                        "dxf_layer": layer,
                        "ready": True,
                        "closed": True,
                        "points": [[0, 0], [10, 0], [10, 10]],
                        "issues": [],
                    }
                    for path_key in path_keys
                ],
            }
        ]
    }


def test_ball_nose_tool_uses_the_artcam_dialog_fields_and_keeps_the_physical_tool_number():
    tool = normalize_artcam_tool(_artcam())
    assert tool.tool_type == BALL_NOSE
    assert tool.description == "T9_CUT"
    assert tool.tool_number == "T9"
    assert tool.tool_number_display == 9
    assert tool.tool_units == "mm"
    assert tool.rate_units == "mm/sec"
    assert tool.diameter_mm == 5.0
    assert tool.stepdown_mm == 19.0
    assert tool.final_tool_offset_mm == 2.5
    assert tool.stepover_size_mm == 0.2
    assert tool.stepover_percent == 4
    assert tool.spindle_speed_rpm == 15000
    assert tool.feed_rate_mm_sec == 170.0
    assert tool.plunge_rate_mm_sec == 30.0
    stored = artcam_tool_storage(tool)
    assert stored["tool_number"] == "9"
    assert mm_per_min_from_sec(stored["feed_rate_mm_sec"]) == 10200.0
    assert mm_per_min_from_sec(stored["plunge_rate_mm_sec"]) == 1800.0
    assert "feed_rate_mm_min" not in stored
    assert "pass_depth_mm" not in stored
    assert mm_per_sec_from_min(10200) == 170.0
    assert normalize_tool_preset(
        {
            "tool_name": "Finish",
            "tool_number": "T9",
            "tool_diameter_mm": 6,
            "spindle_speed_rpm": 15000,
            "feed_rate_mm_min": 10200,
            "plunge_rate_mm_min": 1800,
            "pass_depth_mm": 7,
        }
    ).feed_rate_mm_min == 10200.0
    with pytest.raises(MachiningSetupError) as caught:
        normalize_artcam_tool(_artcam(tool_type="End Mill"))
    assert caught.value.code == "tool_type_unsupported"
    with pytest.raises(MachiningSetupError) as invalid_stepover:
        normalize_artcam_tool(_artcam(diameter_mm=5, stepover_size_mm=6))
    assert invalid_stepover.value.code == "stepover_invalid"


def test_plain_tool_number_is_stored_as_an_integer_and_notes_may_be_empty():
    blank = normalize_artcam_tool(_artcam(notes=""))
    assert blank.tool_number == "T9"
    assert blank.tool_number_display == 9
    assert blank.notes == ""
    assert artcam_tool_storage(blank)["tool_number"] == "9"
    assert artcam_tool_storage(blank)["notes"] == ""

    kept = normalize_artcam_tool(_artcam(notes="Pocket note"))
    assert kept.notes == "Pocket note"
    edited = normalize_artcam_tool(_artcam(notes="Updated note"))
    assert edited.notes == "Updated note"
    with pytest.raises(MachiningSetupError) as too_long:
        normalize_artcam_tool(_artcam(notes="x" * 4001))
    assert too_long.value.code == "notes_invalid"


def test_tool_number_display_is_used_when_the_ui_sends_an_empty_tool_number():
    tool = normalize_artcam_tool(_artcam(tool_number=None, tool_number_display=9))
    assert tool.tool_number == "T9"
    assert tool.tool_number_display == 9


def test_profile_identity_and_snapshot_are_generated_without_user_input():
    known = {"T9_CUT": _stored_tool()}
    created = normalize_profile(
        {
            "name": "Liner profile",
            "tool_preset": "T9_CUT",
            "final_depth_mm": 20,
            "safe_z_mm": 20,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 20,
        },
        known_tools=known,
    )
    other = normalize_profile(
        {
            "name": "Second profile",
            "tool_preset": "T9_CUT",
            "final_depth_mm": 20,
            "safe_z_mm": 20,
            "home_x_mm": 0,
            "home_y_mm": 0,
            "home_z_mm": 20,
        },
        known_tools=known,
    )
    assert created["profile_id"].startswith("profile:")
    assert other["profile_id"].startswith("profile:")
    assert created["profile_id"] != other["profile_id"]
    assert created["tool_values"]["diameter_mm"] == 5.0
    assert created["tool_values"]["tool_number"] == "T9"
    known["T9_CUT"]["diameter_mm"] = 12
    known["T9_CUT"]["tool_diameter_mm"] = 12
    kept = normalize_profile(
        {
            "profile_id": created["profile_id"],
            "name": created["name"],
            "tool_preset": created["tool_preset"],
            "tool_values": dict(created["tool_values"]),
            "final_depth_mm": created["final_depth_mm"],
            "safe_z_mm": created["safe_z_mm"],
            "home_x_mm": created["home_x_mm"],
            "home_y_mm": created["home_y_mm"],
            "home_z_mm": created["home_z_mm"],
        },
        known_tools=known,
        stored_profile=created,
    )
    assert kept["profile_id"] == created["profile_id"]
    assert kept["tool_values"]["diameter_mm"] == 5.0

    replacement = _stored_tool()
    replacement["description"] = "Other"
    replacement["tool_name"] = "Other"
    replacement["diameter_mm"] = 8
    replacement["tool_diameter_mm"] = 8
    known["Other"] = replacement
    switched = normalize_profile(
        {
            "profile_id": created["profile_id"],
            "name": created["name"],
            "tool_preset": "Other",
            "tool_values": {},
            "final_depth_mm": created["final_depth_mm"],
            "safe_z_mm": created["safe_z_mm"],
            "home_x_mm": created["home_x_mm"],
            "home_y_mm": created["home_y_mm"],
            "home_z_mm": created["home_z_mm"],
        },
        known_tools=known,
    )
    assert switched["tool_values"]["diameter_mm"] == 8.0
    assert created["tool_values"]["diameter_mm"] == 5.0

    with pytest.raises(MachiningSetupError) as missing_name:
        normalize_profile(
            {"tool_preset": "T9_CUT", "final_depth_mm": 20, "safe_z_mm": 20, "home_x_mm": 0, "home_y_mm": 0, "home_z_mm": 20},
            known_tools=known,
        )
    assert missing_name.value.code == "profile_name_required"
    with pytest.raises(MachiningSetupError) as bad_id:
        normalize_profile(
            {**created, "profile_id": "bad id"},
            known_tools=known,
            stored_profile=created,
        )
    assert bad_id.value.code == "profile_id_invalid"


def test_association_profile_copy_accepts_ui_null_tool_number_with_display_value():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    stored = normalize_associations(
        [{
            "association_id": "association:ui-copy",
            "name": "Liner",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "layer", "operation_key": "liner"},
            "local_values": {
                "profile_id": profile["profile_id"],
                "tool_preset": "T9_CUT",
                "tool_values": {
                    **profile["tool_values"],
                    "tool_number": None,
                    "tool_number_display": 9,
                },
                "final_depth_mm": 20,
                "safe_z_mm": 20,
                "home_x_mm": 0,
                "home_y_mm": 0,
                "home_z_mm": 20,
            },
        }],
        profiles=[profile],
        catalog=_catalog(_vector("liner:piece-a", "liner", "Liner")),
    )
    assert stored[0]["local_values"]["tool_values"]["tool_number"] == "T9"


def test_association_overrides_stay_local_and_unresolved_sources_do_not_calculate():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    original_depth = profile["final_depth_mm"]
    original_feed = profile["tool_values"]["feed_rate_mm_sec"]
    catalog = _catalog(
        _vector("cut_path:piece-a:outer", "cut_path", "CUT_PATH"),
        _vector("liner:piece-a", "liner", "Liner"),
        _vector("note:a", "text", "TEXT"),
    )
    availability = association_availability(catalog, [])
    assert [row["dxf_layer"] for row in availability["layers"]] == ["CUT_PATH", "Liner"]
    assert "vectors" in availability
    stored = normalize_associations(
        [
            {
                "association_id": "association:one",
                "name": "Pocket",
                "profile_id": profile["profile_id"],
                "selection": {"kind": "layer", "operation_key": "cut_path"},
                "local_values": {
                    "final_depth_mm": 15,
                    "tool_values": {**profile["tool_values"], "feed_rate_mm_sec": 80, "stepdown_mm": 5},
                },
            },
            {
                "association_id": "association:two",
                "name": "Edge",
                "profile_id": profile["profile_id"],
                "selection": {"kind": "layer", "operation_key": "liner"},
            },
            {
                "association_id": "association:later",
                "name": "Later",
                "profile_id": profile["profile_id"],
                "selection": {"kind": "selected_vectors"},
            },
        ],
        profiles=[profile],
        catalog=catalog,
        keep_unresolved=True,
    )
    assert stored[0]["local_values"]["final_depth_mm"] == 15.0
    assert stored[0]["local_values"]["tool_values"]["feed_rate_mm_sec"] == 80.0
    assert stored[1]["local_values"]["final_depth_mm"] == original_depth
    assert stored[1]["local_values"]["tool_values"]["feed_rate_mm_sec"] == original_feed
    assert profile["final_depth_mm"] == original_depth
    assert stored[0]["association_id"] != stored[1]["association_id"]
    assert stored[2]["conflict"] == "selected_vectors_pending"
    assert stored[2]["geometry_ready"] is False
    with pytest.raises(MachiningSetupError) as pending:
        calculate_toolpath_snapshot(
            association=stored[2],
            toolpath_name="Later",
            program=_program("cut_path:piece-a:outer"),
        )
    assert pending.value.code == "selected_vectors_pending"
    blocked = normalize_associations(
        [{
            "association_id": "association:edge",
            "name": "Perimeter",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "sheet_perimeter"},
        }],
        profiles=[profile],
        catalog=catalog,
        keep_unresolved=True,
    )
    assert blocked[0]["conflict"] == "sheet_perimeter_unavailable"
    assert blocked[0]["vector_ids"] == []
    ordered = order_program_by_associations(
        {
            "operations": [
                {"operation_key": "liner", "toolpaths": [{"path_key": "liner:piece-a"}]},
                {"operation_key": "cut_path", "toolpaths": [{"path_key": "cut_path:piece-a:outer"}]},
            ]
        },
        stored[:2],
    )
    assert [row["operation_key"] for row in ordered["operations"]] == ["cut_path", "liner"]


    selected = normalize_associations(
        [{
            "association_id": "association:picked",
            "name": "Picked",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "selected_vectors", "vector_ids": ["cut_path:piece-a:outer"]},
        }],
        profiles=[profile],
        catalog=catalog,
    )
    assert selected[0]["geometry_ready"] is True
    assert selected[0]["vector_ids"] == ["cut_path:piece-a:outer"]
    assert selected[0]["selection"]["kind"] == "selected_vectors"
    with pytest.raises(MachiningSetupError) as duplicate:
        normalize_associations(
            [
                selected[0],
                {
                    "association_id": "association:again",
                    "name": "Again",
                    "profile_id": profile["profile_id"],
                    "selection": {"kind": "selected_vectors", "vector_ids": ["cut_path:piece-a:outer"]},
                },
            ],
            profiles=[profile],
            catalog=catalog,
        )
    assert duplicate.value.code == "vector_already_assigned"


def _motion_program(points, depths=(5.0, 10.0), closed=False, path_key="cut_path:piece-a:outer"):
    from almdina_erp.almdina_erp.domain.cnc.program import _motions

    motions = _motions(points, closed=closed, depths=depths)
    return {
        "geometry_ready": True,
        "coordinate_space": "sheet_bottom_left_y_up_mm",
        "operations": [{
            "operation_key": "cut_path",
            "toolpaths": [{
                "path_key": path_key,
                "closed": closed,
                "ready": True,
                "points": [[point[0], point[1]] for point in points],
                "motions": [
                    {
                        "kind": motion.kind,
                        "x_mm": motion.x_mm,
                        "y_mm": motion.y_mm,
                        "depth_mm": motion.depth_mm,
                    }
                    for motion in motions
                ],
                "preset": {
                    "tool_number": "T9",
                    "spindle_speed_rpm": 18000,
                    "feed_rate_mm_min": 2400,
                    "plunge_rate_mm_min": 600,
                    "safe_z_mm": 5,
                },
                "safe_z_mm": 5,
            }],
        }],
    }


def test_reverse_changes_nc_direction_without_changing_depth_or_tool():
    from almdina_erp.almdina_erp.domain.cnc.post_processor import emit_nc

    points = ((0.0, 0.0), (10.0, 0.0), (10.0, 5.0))
    program = _motion_program(points)
    identity = path_geometry_id(program["operations"][0]["toolpaths"][0])
    reversed_program = apply_reversed_directions(
        program,
        [{"path_key": "cut_path:piece-a:outer", "geometry_id": identity}],
    )
    path = reversed_program["operations"][0]["toolpaths"][0]
    assert path["points"][0] == [10.0, 5.0]
    assert path["points"][-1] == [0.0, 0.0]
    plunges = [motion for motion in path["motions"] if motion["kind"] == "plunge"]
    assert [motion["depth_mm"] for motion in plunges] == [5.0, 10.0]
    assert path["preset"]["feed_rate_mm_min"] == 2400
    original_nc = emit_nc(program).text
    reversed_nc = emit_nc(reversed_program).text
    assert "G0 X0 Y0" in original_nc
    assert "G0 X10 Y5" in reversed_nc
    assert "G1 Z-5" in reversed_nc
    stale = apply_reversed_directions(
        program,
        [{"path_key": "cut_path:piece-a:outer", "geometry_id": "not-this-path"}],
    )
    assert stale["operations"][0]["toolpaths"][0]["points"][0] == [0.0, 0.0]
    assert stale.get("issues") == []
    assert stale.get("nc_export_ready") is not False
    assert reversed_direction_block(stale) == ""
    assert emit_nc(stale).text == original_nc
    unsupported = apply_reversed_directions(
        {
            "operations": [{
                "toolpaths": [{
                    "path_key": "cut_path:arc",
                    "closed": False,
                    "points": [[0, 0, 1], [2, 0, 1]],
                    "motions": [],
                }],
            }],
        },
        [{"path_key": "cut_path:arc", "geometry_id": ""}],
    )
    assert unsupported["issues"][0]["code"] == "path_reverse_unsupported"
    assert unsupported["operations"][0]["toolpaths"][0]["points"][0] == [0, 0, 1]
    assert unsupported["nc_export_ready"] is False
    assert reversed_direction_block(unsupported) == "path_reverse_unsupported"
    closed = _motion_program(((0, 0), (4, 0), (4, 4), (0, 0)), depths=(3.0,), closed=True, path_key="cut_path:closed")
    closed_id = path_geometry_id(closed["operations"][0]["toolpaths"][0])
    closed_reversed = apply_reversed_directions(
        closed,
        [{"path_key": "cut_path:closed", "geometry_id": closed_id}],
    )
    closed_path = closed_reversed["operations"][0]["toolpaths"][0]
    assert closed_path["points"][0] == [4.0, 4.0]
    assert [motion["depth_mm"] for motion in closed_path["motions"] if motion["kind"] == "plunge"] == [3.0]
    original_edges = _undirected_edges(closed["operations"][0]["toolpaths"][0]["points"], closed=True)
    reversed_edges = _undirected_edges(closed_path["points"], closed=True)
    assert original_edges == reversed_edges
    second = apply_reversed_directions(
        closed_reversed,
        [{"path_key": "cut_path:closed", "geometry_id": closed_id}],
    )
    assert not second.get("direction_blocked")
    assert second["operations"][0]["toolpaths"][0]["points"] == closed_path["points"]
    legacy_remapped = apply_reversed_directions(
        closed,
        [{"path_key": "cut_path:gone", "geometry_id": closed_id}],
    )
    assert reversed_direction_block(legacy_remapped) == ""
    assert legacy_remapped["operations"][0]["toolpaths"][0]["points"][0] == [4.0, 4.0]
    missing = apply_reversed_directions(
        closed,
        [{"path_key": "cut_path:gone", "geometry_id": "unknown-legacy-geometry"}],
    )
    assert missing.get("issues") == []
    assert missing.get("nc_export_ready") is not False
    restored = apply_reversed_directions(closed, [])
    assert restored["operations"][0]["toolpaths"][0]["points"][0] == [0.0, 0.0]


def test_reverse_targets_one_shape_when_several_toolpaths_share_a_path_key():
    from almdina_erp.almdina_erp.domain.cnc.artcam_machining import shape_id, toggle_reversed_path

    first = _motion_program(((0, 0), (10, 0)), depths=(4.0,), path_key="cut_path:shared")
    second = _motion_program(((0, 20), (12, 20)), depths=(4.0, 8.0), path_key="cut_path:shared")
    program = {
        "operations": [{
            "operation_key": "cut_path",
            "toolpaths": [
                first["operations"][0]["toolpaths"][0],
                second["operations"][0]["toolpaths"][0],
                dict(second["operations"][0]["toolpaths"][0]),
            ],
        }],
    }
    target = program["operations"][0]["toolpaths"][1]
    wanted = shape_id(target)
    assert shape_id(program["operations"][0]["toolpaths"][2]) == wanted
    assert shape_id(program["operations"][0]["toolpaths"][0]) != wanted
    saved = toggle_reversed_path([], program, "cut_path:shared", wanted)
    changed = apply_reversed_directions(program, saved)
    paths = changed["operations"][0]["toolpaths"]
    assert paths[0]["points"][0] == [0.0, 0.0]
    assert paths[1]["points"][0] == [12.0, 20.0]
    assert paths[2]["points"][0] == [12.0, 20.0]
    assert [motion["depth_mm"] for motion in paths[1]["motions"] if motion["kind"] == "plunge"] == [4.0, 8.0]
    again = toggle_reversed_path(saved, program, "cut_path:shared", wanted)
    restored = apply_reversed_directions(program, again)
    assert restored["operations"][0]["toolpaths"][1]["points"][0] == [0.0, 20.0]
    ambiguous = apply_reversed_directions(
        program,
        [{"path_key": "cut_path:shared", "geometry_id": path_geometry_id(target)}],
    )
    assert not ambiguous.get("direction_blocked")
    assert ambiguous.get("issues") == []
    assert ambiguous["operations"][0]["toolpaths"][0]["points"][0] == [0.0, 0.0]
    assert ambiguous["operations"][0]["toolpaths"][1]["points"][0] == [0.0, 20.0]
    cleared = toggle_reversed_path(
        [{"path_key": "cut_path:shared", "geometry_id": "legacy"}],
        program,
        "cut_path:shared",
        clear=True,
    )
    assert cleared == []


def test_closed_path_identity_survives_cyclic_start_and_reverse():
    original = {"points": [[0, 0], [8, 0], [8, 5], [0, 5]], "closed": True}
    shifted = {"points": [[8, 5], [0, 5], [0, 0], [8, 0]], "closed": True}
    reversed_ring = {"points": [[0, 0], [0, 5], [8, 5], [8, 0]], "closed": True}

    assert shape_id(original) == shape_id(shifted) == shape_id(reversed_ring)
    assert path_geometry_id(original) == path_geometry_id(shifted)
    assert path_geometry_id(original) != path_geometry_id(reversed_ring)


def test_closed_nc_motion_repeats_the_closing_edge_at_every_depth_pass():
    program = _motion_program(
        ((0, 0), (8, 0), (8, 5), (0, 5)),
        depths=(2.0, 4.0, 6.0),
        closed=True,
        path_key="cut_path:closed-depths",
    )
    motions = program["operations"][0]["toolpaths"][0]["motions"]
    cuts_by_depth = {
        depth: [
            (motion["x_mm"], motion["y_mm"])
            for motion in motions
            if motion["kind"] == "cut" and motion["depth_mm"] == depth
        ]
        for depth in (2.0, 4.0, 6.0)
    }

    assert all(points[-1] == (0, 0) for points in cuts_by_depth.values())
    assert all(len(points) == 4 for points in cuts_by_depth.values())


def test_saved_direction_follows_one_unchanged_shape_when_path_key_changes():
    original = _motion_program(
        ((0, 0), (10, 0), (10, 6)),
        depths=(4.0, 8.0),
        path_key="cut_path:center:old",
    )
    old_path = original["operations"][0]["toolpaths"][0]
    saved = toggle_reversed_path([], original, old_path["path_key"], shape_id(old_path))

    rebuilt = _motion_program(
        ((0, 0), (10, 0), (10, 6)),
        depths=(4.0, 8.0, 12.0),
        path_key="cut_path:center:new",
    )
    changed = apply_reversed_directions(rebuilt, saved)
    current = changed["operations"][0]["toolpaths"][0]

    assert reversed_direction_block(changed) == ""
    assert current["points"] == [[10.0, 6.0], [10.0, 0.0], [0.0, 0.0]]
    assert [motion["depth_mm"] for motion in current["motions"] if motion["kind"] == "plunge"] == [4.0, 8.0, 12.0]
    assert toggle_reversed_path(saved, rebuilt, "cut_path:center:new", shape_id(current)) == []


def test_saved_direction_does_not_guess_after_one_shape_becomes_two_paths():
    original = _motion_program(((0, 0), (10, 0)), depths=(4.0,), path_key="cut_path:center:old")
    old_path = original["operations"][0]["toolpaths"][0]
    saved = toggle_reversed_path([], original, old_path["path_key"], shape_id(old_path))
    first = _motion_program(((0, 0), (10, 0)), depths=(4.0,), path_key="cut_path:center:a")
    second = _motion_program(((0, 0), (10, 0)), depths=(4.0,), path_key="cut_path:center:b")
    rebuilt = {
        "operations": [{
            "operation_key": "cut_path",
            "toolpaths": [
                first["operations"][0]["toolpaths"][0],
                second["operations"][0]["toolpaths"][0],
            ],
        }],
    }

    ambiguous = apply_reversed_directions(rebuilt, saved)

    assert reversed_direction_block(ambiguous) == ""
    assert [path["points"][0] for path in ambiguous["operations"][0]["toolpaths"]] == [[0.0, 0.0], [0.0, 0.0]]


def test_clear_direction_conflicts_preserves_every_valid_saved_direction():
    first = _motion_program(((0, 0), (10, 0)), depths=(4.0,), path_key="cut_path:first")
    second = _motion_program(((0, 20), (12, 20)), depths=(4.0,), path_key="cut_path:second")
    program = {
        "operations": [{
            "operation_key": "cut_path",
            "toolpaths": [
                first["operations"][0]["toolpaths"][0],
                second["operations"][0]["toolpaths"][0],
            ],
        }],
    }
    first_path = program["operations"][0]["toolpaths"][0]
    valid = toggle_reversed_path([], program, "cut_path:first", shape_id(first_path))[0]
    records = [
        valid,
        {"path_key": "cut_path:missing-a", "shape_id": "gone-a", "geometry_id": "old-a"},
        {"path_key": "cut_path:missing-b", "shape_id": "gone-b", "geometry_id": "old-b"},
    ]
    stored_before_preview = copy.deepcopy(records)

    reconciled = apply_reversed_directions(program, records)
    assert records == stored_before_preview
    assert reconciled.get("issues") == []
    assert reconciled.get("nc_export_ready") is not False
    assert clear_reversed_direction_conflicts(program, records) == [valid]
    retained = apply_reversed_directions(
        program,
        clear_reversed_direction_conflicts(program, records),
    )
    assert retained["operations"][0]["toolpaths"][0]["points"][0] == [10.0, 0.0]
    assert retained["operations"][0]["toolpaths"][1]["points"][0] == [0.0, 20.0]

    unsupported_program = {
        "operations": [{
            "operation_key": "cut_path",
            "toolpaths": [{
                "path_key": "cut_path:unsupported",
                "closed": False,
                "points": [[0, 0, 1], [2, 0, 1]],
                "motions": [],
            }],
        }],
    }
    unsupported_record = {"path_key": "cut_path:unsupported", "geometry_id": ""}
    assert clear_reversed_direction_conflicts(
        unsupported_program,
        [unsupported_record],
    ) == [unsupported_record]
    assert reversed_direction_block(
        apply_reversed_directions(unsupported_program, [unsupported_record])
    ) == "path_reverse_unsupported"


def _undirected_edges(points, *, closed):
    sequence = [tuple(point) for point in points]
    if closed and len(sequence) > 2 and sequence[0] == sequence[-1]:
        sequence = sequence[:-1]
    edges = []
    for start, end in zip(sequence, sequence[1:]):
        edges.append(tuple(sorted((start, end))))
    if closed and len(sequence) > 2:
        edges.append(tuple(sorted((sequence[-1], sequence[0]))))
    return sorted(edges)


def test_effective_program_uses_the_frozen_path_before_reverse():
    program = _motion_program(((0, 0), (10, 0)), depths=(4.0,), path_key="cut_path:local")
    program["geometry_ready"] = True
    program["nc_export_ready"] = True
    frozen_points = [[0, 0], [10, 0], [10, 6]]
    snapshot = {
        "toolpath_id": "tp-local",
        "preset": {"tool_diameter_mm": 8, "final_depth_mm": 4, "feed_rate_mm_min": 1000},
        "safe_z_mm": 20,
        "paths": [{
            "path_key": "cut_path:local",
            "operation_key": "cut_path",
            "closed": False,
            "points": frozen_points,
            "motions": program["operations"][0]["toolpaths"][0]["motions"],
        }],
    }
    associations = [
        {"association_id": "b", "toolpath_id": "tp-local", "vector_ids": ["cut_path:local"]},
        {"association_id": "a", "vector_ids": ["cut_path:other"]},
    ]
    identity = path_geometry_id({"points": frozen_points, "closed": False})
    effective = effective_operational_program(
        program,
        snapshots=[snapshot],
        associations=associations,
        reversed_path_keys=[{"path_key": "cut_path:local", "geometry_id": identity}],
    )
    path = effective["operations"][0]["toolpaths"][0]
    assert path["points"][0] == [10.0, 6.0]
    assert path["points"][-1] == [0.0, 0.0]
    assert path["preset"]["tool_diameter_mm"] == 8
    assert reversed_direction_block(effective) == ""
    stale = effective_operational_program(
        program,
        snapshots=[snapshot],
        associations=associations,
        reversed_path_keys=[{"path_key": "cut_path:local", "geometry_id": "old-plan"}],
    )
    assert reversed_direction_block(stale) == ""
    assert stale["nc_export_ready"] is True
    from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
        shape_id,
        toggle_reversed_path,
        unreversed_operational_program,
    )

    live_shape = shape_id(program["operations"][0]["toolpaths"][0])
    base = unreversed_operational_program(
        program,
        snapshots=[snapshot],
        associations=associations,
    )
    frozen = base["operations"][0]["toolpaths"][0]
    assert frozen["shape_id"] == shape_id({"points": frozen_points, "closed": False})
    assert frozen["shape_id"] != live_shape
    saved = toggle_reversed_path([], base, "cut_path:local", frozen["shape_id"])
    changed = apply_reversed_directions(base, saved)
    assert changed["operations"][0]["toolpaths"][0]["points"][0] == [10.0, 6.0]
    assert changed["operations"][0]["toolpaths"][0]["shape_id"] == frozen["shape_id"]


def test_frozen_calculated_paths_refresh_board_readiness_for_nc_export():
    calculated = _motion_program(((0.0, 0.0), (10.0, 0.0)), depths=(4.0,))
    frozen_path = copy.deepcopy(calculated["operations"][0]["toolpaths"][0])
    blocked = copy.deepcopy(calculated)
    blocked.update({
        "geometry_ready": False,
        "ready": False,
        "nc_export_ready": False,
        "issues": [{"code": "preset_missing", "path_key": "cut_path:piece-a:outer"}],
    })
    blocked_path = blocked["operations"][0]["toolpaths"][0]
    blocked_path["ready"] = False
    blocked_path["issues"] = ["preset_missing"]
    blocked_path["motions"] = []
    snapshot = {
        "toolpath_id": "toolpath:frozen",
        "association_id": "association:frozen",
        "preset": copy.deepcopy(frozen_path["preset"]),
        "safe_z_mm": 5,
        "paths": [frozen_path],
    }
    association = {
        "association_id": "association:frozen",
        "toolpath_id": "toolpath:frozen",
        "vector_ids": ["cut_path:piece-a:outer"],
    }
    effective = effective_operational_program(
        blocked,
        snapshots=[snapshot],
        associations=[association],
    )
    assert effective["issues"] == []
    assert effective["geometry_ready"] is True
    assert effective["ready"] is True
    assert effective["nc_export_ready"] is True
    assert effective["operations"][0]["toolpaths"][0]["motions"]

    uncovered = copy.deepcopy(blocked)
    uncovered["operations"][0]["toolpaths"].append({
        **copy.deepcopy(blocked_path),
        "path_key": "cut_path:uncovered",
    })
    unresolved = effective_operational_program(
        uncovered,
        snapshots=[snapshot],
        associations=[association],
    )
    assert unresolved["geometry_ready"] is False
    assert unresolved["nc_export_ready"] is False


def test_association_keeps_local_overrides_without_changing_the_profile_or_tool():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer", "cut_path", "CUT_PATH"))
    stored = normalize_associations(
        [{
            "association_id": "association:tool",
            "name": "Local tool",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "vectors", "vector_ids": ["cut_path:piece-a:outer"]},
            "local_values": {
                "tool_preset": profile["tool_preset"],
                "tool_values": {
                    "tool_number": 9,
                    "feed_rate_mm_sec": 40,
                    "stepdown_mm": 4,
                },
                "final_depth_mm": 12,
            },
        }],
        profiles=[profile],
        catalog=catalog,
    )
    assert stored[0]["local_values"]["tool_preset"] == profile["tool_preset"]
    assert stored[0]["local_values"]["tool_values"]["feed_rate_mm_sec"] == 40.0
    assert stored[0]["local_values"]["tool_values"]["diameter_mm"] == 5.0
    assert stored[0]["local_values"]["final_depth_mm"] == 12
    assert profile["tool_values"]["feed_rate_mm_sec"] == 170.0
    other = _stored_tool()
    other["description"] = "Other"
    other["tool_name"] = "Other"
    other["diameter_mm"] = 8
    other["tool_diameter_mm"] = 8
    other["tool_number"] = 3
    other["feed_rate_mm_sec"] = 90
    switched = normalize_associations(
        [{
            "association_id": "association:tool",
            "name": "Local tool",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "vectors", "vector_ids": ["cut_path:piece-a:outer"]},
            "local_values": {
                "tool_preset": "Other",
                "tool_values": {"feed_rate_mm_sec": 15, "stepdown_mm": 2},
            },
        }],
        profiles=[profile],
        catalog=catalog,
        known_tools={"T9_CUT": known["T9_CUT"], "Other": other},
    )
    assert switched[0]["local_values"]["tool_preset"] == "Other"
    assert switched[0]["local_values"]["tool_values"]["diameter_mm"] == 8
    assert switched[0]["local_values"]["tool_values"]["tool_number"] == "T3"
    assert switched[0]["local_values"]["tool_values"]["feed_rate_mm_sec"] == 15
    assert switched[0]["local_values"]["tool_values"]["stepdown_mm"] == 2
    assert profile["tool_preset"] == "T9_CUT"
    assert profile["tool_values"]["diameter_mm"] == 5
    assert profile["tool_values"]["feed_rate_mm_sec"] == 170
    assert other["diameter_mm"] == 8
    assert other["feed_rate_mm_sec"] == 90
    with pytest.raises(MachiningSetupError) as missing:
        normalize_associations(
            [{
                "association_id": "association:tool",
                "name": "Local tool",
                "profile_id": profile["profile_id"],
                "selection": {"kind": "vectors", "vector_ids": ["cut_path:piece-a:outer"]},
                "local_values": {"tool_preset": "T12_LOCAL"},
            }],
            profiles=[profile],
            catalog=catalog,
            known_tools=known,
        )
    assert missing.value.code == "preset_not_found"
    merged = normalize_associations(
        [{
            "association_id": "association:tool",
            "name": "Local tool",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "vectors", "vector_ids": ["cut_path:piece-a:outer"]},
            "local_values": {
                "tool_preset": "Other",
                "tool_values": {"diameter_mm": 3},
            },
        }],
        profiles=[profile],
        catalog=catalog,
        known_tools={"T9_CUT": known["T9_CUT"], "Other": other},
    )
    assert merged[0]["local_values"]["tool_values"]["diameter_mm"] == 8


def test_repeated_layer_order_follows_association_identity():
    ordered = order_program_by_associations(
        {
            "operations": [
                {
                    "operation_key": "cut_path",
                    "toolpaths": [{"path_key": "layer-1:a"}, {"path_key": "layer-1:c"}],
                },
                {"operation_key": "liner", "toolpaths": [{"path_key": "layer-2:b"}]},
            ]
        },
        [
            {"association_id": "a", "vector_ids": ["layer-1:a"]},
            {"association_id": "b", "vector_ids": ["layer-2:b"]},
            {"association_id": "c", "vector_ids": ["layer-1:c"]},
        ],
    )
    assert [
        path["path_key"]
        for operation in ordered["operations"]
        for path in operation["toolpaths"]
    ] == ["layer-1:a", "layer-2:b", "layer-1:c"]


def test_shared_path_key_order_uses_vector_identity_not_the_ambiguous_path_key():
    ordered = order_program_by_associations(
        {
            "operations": [{
                "operation_key": "cut_path",
                "toolpaths": [
                    {
                        "path_key": "cut_path:shared",
                        "shape_id": "shape-a",
                        "vector_id": "cut_path:shared#shape-a",
                        "points": [[0, 0], [10, 0]],
                    },
                    {
                        "path_key": "cut_path:shared",
                        "shape_id": "shape-b",
                        "vector_id": "cut_path:shared#shape-b",
                        "points": [[0, 10], [10, 10]],
                    },
                ],
            }],
        },
        [
            {"association_id": "b", "vector_ids": ["cut_path:shared#shape-b"]},
            {"association_id": "a", "vector_ids": ["cut_path:shared#shape-a"]},
        ],
    )
    paths = [path for operation in ordered["operations"] for path in operation["toolpaths"]]
    assert [path["vector_id"] for path in paths] == [
        "cut_path:shared#shape-b",
        "cut_path:shared#shape-a",
    ]
    assert [path["points"] for path in paths] == [
        [[0, 10], [10, 10]],
        [[0, 0], [10, 0]],
    ]


def test_reopened_profile_keeps_its_tool_copy_after_the_base_tool_changes():
    stored = _stored_tool()
    known = {"T9_CUT": stored}
    saved = normalize_profile(_profile(), known_tools=known)
    stored["tool_diameter_mm"] = 12
    stored["diameter_mm"] = 12
    reopened = normalize_profile(
        {
            "profile_id": saved["profile_id"],
            "name": saved["name"],
            "tool_preset": saved["tool_preset"],
            "tool_values": dict(saved["tool_values"]),
            "final_depth_mm": saved["final_depth_mm"],
            "safe_z_mm": saved["safe_z_mm"],
            "home_x_mm": saved["home_x_mm"],
            "home_y_mm": saved["home_y_mm"],
            "home_z_mm": saved["home_z_mm"],
        },
        known_tools=known,
        stored_profile=saved,
    )
    assert reopened["tool_values"]["diameter_mm"] == 5.0
    assert known["T9_CUT"]["tool_diameter_mm"] == 12


def test_profile_copy_is_independent_of_the_base_tool_and_of_other_profiles():
    stored = _stored_tool()
    known = {"T9_CUT": stored}
    first = normalize_profile(_profile(), known_tools=known)
    second = normalize_profile(
        _profile(profile_id="profile:groove", name="Groove profile", final_depth_mm=22),
        known_tools=known,
    )
    first["tool_values"]["diameter_mm"] = 8
    first["final_depth_mm"] = 30
    stored["tool_diameter_mm"] = 5
    assert known["T9_CUT"]["tool_diameter_mm"] == 5
    assert second["tool_values"]["diameter_mm"] == 5
    assert second["final_depth_mm"] == 22
    assert first["tool_preset"] == "T9_CUT"
    assert first["safe_z_mm"] == 20
    assert (first["home_x_mm"], first["home_y_mm"], first["home_z_mm"]) == (0, 0, 20)


def test_profile_caps_a_stepdown_deeper_than_final_depth():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(final_depth_mm=10), known_tools=known)
    assert local_preset_payload(profile)["pass_depth_mm"] == 10
    with pytest.raises(MachiningSetupError) as caught:
        normalize_profile(_profile(safe_z_mm=-1), known_tools=known)
    assert caught.value.code == "safe_z_invalid"


def test_layer_assignment_disables_that_layer_and_its_vectors_everywhere_else():
    catalog = _catalog(
        _vector("cut_path:piece-a:outer", piece="piece-a"),
        _vector("cut_path:piece-b:outer", piece="piece-b"),
        _vector("liner:piece-a:primary", operation="liner", layer="LINER", piece="piece-a"),
    )
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    associations = normalize_associations(
        [
            {
                "association_id": "association:cut",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_LAYER, "operation_key": "cut_path"},
            }
        ],
        profiles=[profile],
        catalog=catalog,
    )
    availability = association_availability(catalog, associations)
    cut_layer = next(row for row in availability["layers"] if row["operation_key"] == "cut_path")
    liner_layer = next(row for row in availability["layers"] if row["operation_key"] == "liner")
    assert cut_layer["disabled"] is True
    assert liner_layer["disabled"] is False
    assert all(row["disabled"] for row in availability["vectors"] if row["operation_key"] == "cut_path")
    assert availability["sheet_perimeter"] is None
    with pytest.raises(MachiningSetupError) as caught:
        normalize_associations(
            associations
            + [
                {
                    "association_id": "association:again",
                    "profile_id": profile["profile_id"],
                    "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
                }
            ],
            profiles=[profile],
            catalog=catalog,
        )
    assert caught.value.code == "vector_already_assigned"


def test_different_vectors_from_one_layer_can_belong_to_different_profiles():
    catalog = _catalog(
        _vector("cut_path:piece-a:outer", piece="piece-a"),
        _vector("cut_path:piece-b:outer", piece="piece-b"),
    )
    known = {"T9_CUT": _stored_tool()}
    first = normalize_profile(_profile(), known_tools=known)
    second = normalize_profile(
        _profile(profile_id="profile:second", name="Second profile"),
        known_tools=known,
    )
    associations = normalize_associations(
        [
            {
                "association_id": "association:a",
                "profile_id": first["profile_id"],
                "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
                "local_values": {**first, "final_depth_mm": 21},
            },
            {
                "association_id": "association:b",
                "profile_id": second["profile_id"],
                "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-b:outer"]},
            },
        ],
        profiles=[first, second],
        catalog=catalog,
    )
    assert associations[0]["local_values"]["final_depth_mm"] == 21
    assert associations[1]["local_values"]["final_depth_mm"] == 20
    assert first["final_depth_mm"] == 20
    remaining = [row for row in associations if row["association_id"] != "association:a"]
    availability = association_availability(catalog, remaining)
    released = next(row for row in availability["vectors"] if row["vector_id"] == "cut_path:piece-a:outer")
    assert released["disabled"] is False
    held = next(row for row in availability["vectors"] if row["vector_id"] == "cut_path:piece-b:outer")
    assert held["disabled"] is True


def test_sheet_perimeter_is_absent_until_connected_and_then_uses_the_existing_path_key():
    separate = _catalog(_vector("cut_path:piece-a:outer"))
    assert association_availability(separate, [])["sheet_perimeter"] is None
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    with pytest.raises(MachiningSetupError) as caught:
        normalize_associations(
            [
                {
                    "association_id": "association:edge",
                    "profile_id": profile["profile_id"],
                    "selection": {"kind": SELECTION_SHEET_PERIMETER},
                }
            ],
            profiles=[profile],
            catalog=separate,
        )
    assert caught.value.code == "sheet_perimeter_unavailable"
    connected = _catalog(
        _vector("cut_path:piece-a:outer"),
        _vector(SHEET_PERIMETER_PATH_KEY, operation="sheet_perimeter", layer="CUT_PATH", piece=""),
    )
    selected = normalize_associations(
        [
            {
                "association_id": "association:selected",
                "profile_id": profile["profile_id"],
                "selection": {
                    "kind": SELECTION_SELECTED_VECTORS,
                    "vector_ids": [SHEET_PERIMETER_PATH_KEY, "cut_path:piece-a:outer"],
                },
            }
        ],
        profiles=[profile],
        catalog=connected,
    )
    assert selected[0]["vector_ids"] == [SHEET_PERIMETER_PATH_KEY, "cut_path:piece-a:outer"]
    selected_availability = association_availability(connected, selected)
    perimeter_vector = next(
        row for row in selected_availability["vectors"] if row["vector_id"] == SHEET_PERIMETER_PATH_KEY
    )
    assert perimeter_vector["disabled"] is True
    assert selected_availability["sheet_perimeter"]["disabled"] is True
    associations = normalize_associations(
        [
            {
                "association_id": "association:edge",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_SHEET_PERIMETER},
            }
        ],
        profiles=[profile],
        catalog=connected,
    )
    assert associations[0]["vector_ids"] == [SHEET_PERIMETER_PATH_KEY]
    assert association_availability(connected, associations)["sheet_perimeter"]["disabled"] is True
    separate_ops = normalize_associations(
        [
            {
                "association_id": "association:edge",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_SHEET_PERIMETER},
            },
            {
                "association_id": "association:cut",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_LAYER, "operation_key": "cut_path"},
            },
        ],
        profiles=[profile],
        catalog=connected,
    )
    assert separate_ops[0]["vector_ids"] == [SHEET_PERIMETER_PATH_KEY]
    assert separate_ops[1]["vector_ids"] == ["cut_path:piece-a:outer"]
    legacy = normalize_associations(
        [
            {
                "association_id": "association:old",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_LAYER, "operation_key": "cut_path"},
                "vector_ids": ["cut_path:piece-a:outer", SHEET_PERIMETER_PATH_KEY],
            }
        ],
        profiles=[profile],
        catalog=connected,
    )
    assert legacy[0]["vector_ids"] == ["cut_path:piece-a:outer", SHEET_PERIMETER_PATH_KEY]
    with pytest.raises(MachiningSetupError) as owned:
        normalize_associations(
            [
                {
                    "association_id": "association:old",
                    "name": "Old cut",
                    "profile_id": profile["profile_id"],
                    "selection": {"kind": SELECTION_LAYER, "operation_key": "cut_path"},
                    "vector_ids": ["cut_path:piece-a:outer", SHEET_PERIMETER_PATH_KEY],
                },
                {
                    "association_id": "association:edge",
                    "name": "Perimeter",
                    "profile_id": profile["profile_id"],
                    "selection": {"kind": SELECTION_SHEET_PERIMETER},
                },
            ],
            profiles=[profile],
            catalog=connected,
        )
    assert owned.value.code == "sheet_perimeter_already_assigned"
    assert owned.value.detail == "Old cut"
    released = normalize_associations(
        [
            {
                "association_id": "association:old",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_LAYER, "operation_key": "cut_path"},
                "vector_ids": ["cut_path:piece-a:outer"],
            },
            {
                "association_id": "association:edge",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_SHEET_PERIMETER},
            },
        ],
        profiles=[profile],
        catalog=connected,
    )
    assert released[0]["vector_ids"] == ["cut_path:piece-a:outer"]
    assert released[1]["vector_ids"] == [SHEET_PERIMETER_PATH_KEY]


def test_illustrative_geometry_and_a_direct_reassignment_are_rejected():
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    with pytest.raises(MachiningSetupError) as caught:
        normalize_associations(
            [
                {
                    "association_id": "association:text",
                    "profile_id": profile["profile_id"],
                    "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["text:label"]},
                }
            ],
            profiles=[profile],
            catalog=catalog,
        )
    assert caught.value.code == "vector_not_machinable"


def test_calculated_toolpath_keeps_a_snapshot_after_the_profile_and_tool_change():
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    stored = _stored_tool()
    known = {"T9_CUT": stored}
    profile = normalize_profile(_profile(name="Pocket"), known_tools=known)
    associations = normalize_associations(
        [
            {
                "association_id": "association:cut",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
                "local_values": {**copy.deepcopy(profile), "final_depth_mm": 21, "safe_z_mm": 25},
            }
        ],
        profiles=[profile],
        catalog=catalog,
    )
    snapshot = calculate_toolpath_snapshot(
        association=associations[0],
        toolpath_name="T9_CUT",
        program=_program("cut_path:piece-a:outer"),
    )
    stored["tool_diameter_mm"] = 12
    stored["spindle_speed_rpm"] = 1000
    profile["final_depth_mm"] = 40
    profile["tool_values"]["feed_rate_mm_sec"] = 10
    associations[0]["local_values"]["final_depth_mm"] = 30
    assert snapshot["name"] == "T9_CUT"
    assert snapshot["preset"]["tool_number"] == "T9"
    assert snapshot["preset"]["tool_diameter_mm"] == 5
    assert snapshot["preset"]["final_depth_mm"] == 21
    assert snapshot["preset"]["spindle_speed_rpm"] == 15000
    assert snapshot["safe_z_mm"] == 25
    assert snapshot["home"] == {"x_mm": 0, "y_mm": 0, "z_mm": 20}
    assert snapshot["vector_ids"] == ["cut_path:piece-a:outer"]
    assert snapshot["paths"][0]["points"][0] == [0, 0]
    assert snapshot["paths"][0]["motions"]
    assert snapshot["local_values"]["final_depth_mm"] == 21
    assert "profile_id" in snapshot
    later = append_snapshot([snapshot], {**snapshot, "toolpath_id": "toolpath:second", "name": "T9_NEXT"})
    assert [row["name"] for row in later] == ["T9_CUT", "T9_NEXT"]
    program = overlay_frozen_toolpaths(
        _program("cut_path:piece-a:outer"),
        [snapshot],
    )
    path = program["operations"][0]["toolpaths"][0]
    assert path["preset"]["final_depth_mm"] == 21
    assert path["safe_z_mm"] == 25
    assert path["home"]["z_mm"] == 20


def test_a_second_physical_tool_is_rejected_for_the_same_file():
    catalog = _catalog(
        _vector("cut_path:piece-a:outer", piece="piece-a"),
        _vector("liner:piece-a:primary", operation="liner", layer="LINER", piece="piece-a"),
    )
    other = _stored_tool()
    other["tool_number"] = "T8"
    other["preset_name"] = "T8_CUT"
    known = {"T9_CUT": _stored_tool(), "T8_CUT": other}
    first = normalize_profile(_profile(), known_tools=known)
    second = normalize_profile(
        _profile(profile_id="profile:other", name="Other", tool_preset="T8_CUT"),
        known_tools=known,
    )
    with pytest.raises(MachiningSetupError) as caught:
        normalize_associations(
            [
                {
                    "association_id": "association:a",
                    "profile_id": first["profile_id"],
                    "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
                },
                {
                    "association_id": "association:b",
                    "profile_id": second["profile_id"],
                    "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["liner:piece-a:primary"]},
                },
            ],
            profiles=[first, second],
            catalog=catalog,
        )
    assert caught.value.code == "tool_identity_conflict"


def test_one_tool_number_may_use_different_profile_diameters_in_the_same_file():
    catalog = _catalog(
        _vector("cut_path:piece-a:outer", piece="piece-a"),
        _vector("liner:piece-a:primary", operation="liner", layer="LINER", piece="piece-a"),
    )
    wide = _stored_tool()
    wide["preset_name"] = "T9_WIDE"
    wide["description"] = "T9 Wide"
    wide["tool_name"] = "T9 Wide"
    wide["diameter_mm"] = 8
    wide["tool_diameter_mm"] = 8
    known = {"T9_CUT": _stored_tool(), "T9_WIDE": wide}
    narrow_profile = normalize_profile(_profile(), known_tools=known)
    wide_profile = normalize_profile(
        _profile(profile_id="profile:wide", name="Wide", tool_preset="T9_WIDE"),
        known_tools=known,
    )

    associations = normalize_associations(
        [
            {
                "association_id": "association:narrow",
                "profile_id": narrow_profile["profile_id"],
                "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
            },
            {
                "association_id": "association:wide",
                "profile_id": wide_profile["profile_id"],
                "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["liner:piece-a:primary"]},
            },
        ],
        profiles=[narrow_profile, wide_profile],
        catalog=catalog,
    )

    assert [row["local_values"]["tool_values"]["diameter_mm"] for row in associations] == [5.0, 8.0]


def test_legacy_tool_copy_does_not_invent_artcam_fields():
    legacy = {
        "preset_name": "Finish",
        "tool_name": "Finish",
        "tool_number": "T9",
        "tool_diameter_mm": 6,
        "final_depth_mm": 18,
        "spindle_speed_rpm": 12000,
        "feed_rate_mm_min": 3000,
        "plunge_rate_mm_min": 600,
        "pass_depth_mm": None,
        "enabled": True,
    }
    copied = tool_copy_from_stored(legacy, tool_preset="Finish")
    assert copied["tool_type"] == ""
    assert copied["rate_units"] == "mm/min"
    assert copied["stepover_size_mm"] is None
    assert copied["final_tool_offset_mm"] is None
    legacy["tool_diameter_mm"] = 9
    assert copied["diameter_mm"] == 6


def test_legacy_tool_copy_prefers_canonical_description_and_aliases():
    stored = {
        "description": "Stored description",
        "tool_name": "Stale tool name",
        "preset_name": "Stale preset",
        "tool_number": "T9",
        "diameter_mm": 6,
        "tool_diameter_mm": 9,
        "tool_units": "mm",
        "rate_units": "mm/min",
        "final_tool_offset": 1.25,
        "notes": "kept",
        "enabled": True,
    }
    copied = tool_copy_from_stored(stored, tool_preset="Finish")
    assert copied["description"] == "Stored description"
    assert copied["diameter_mm"] == 6
    assert copied["final_tool_offset_mm"] == 1.25
    assert tool_copy_from_stored(copied, tool_preset="Finish") == copied


def test_locked_tool_aliases_compare_against_the_same_canonical_property():
    stored = _stored_tool()
    profile = normalize_profile(_profile(), known_tools={"T9_CUT": stored})
    aliases = copy.deepcopy(profile["tool_values"])
    aliases.pop("description")
    aliases["tool_name"] = profile["tool_values"]["description"]
    aliases.pop("final_tool_offset_mm")
    aliases["final_tool_offset"] = profile["tool_values"]["final_tool_offset_mm"]
    reopened = normalize_profile(
        {**profile, "tool_values": aliases},
        known_tools={},
        stored_profile=profile,
    )
    assert reopened["tool_values"]["description"] == profile["tool_values"]["description"]
    assert reopened["tool_values"]["final_tool_offset_mm"] == profile["tool_values"]["final_tool_offset_mm"]


def _linked(profile, association_id, vector_ids, **local_overrides):
    local = {**copy.deepcopy(profile), **local_overrides}
    return {
        "association_id": association_id,
        "profile_id": profile["profile_id"],
        "selection": {"kind": SELECTION_VECTORS, "vector_ids": list(vector_ids)},
        "local_values": local,
    }


def test_profile_edits_keep_an_independent_validated_tool_copy():
    stored = _stored_tool()
    known = {"T9_CUT": stored}
    created = normalize_profile(_profile(), known_tools=known)
    edited_tool = copy.deepcopy(created["tool_values"])
    edited_tool["diameter_mm"] = 8
    edited_snapshot = normalize_profile(
        {**created, "tool_values": edited_tool},
        known_tools={"T9_CUT": stored},
        stored_profile=created,
    )
    assert edited_snapshot["tool_values"]["diameter_mm"] == 5
    allowed = copy.deepcopy(created["tool_values"])
    allowed["feed_rate_mm_sec"] = 20
    allowed["stepover_percent"] = 10
    edited = normalize_profile(
        {
            **created,
            "final_depth_mm": 22,
            "safe_z_mm": 30,
            "home_x_mm": 4,
            "tool_values": allowed,
        },
        known_tools={"T9_CUT": stored},
        stored_profile=created,
    )
    assert stored["tool_diameter_mm"] == 5
    assert stored["feed_rate_mm_sec"] == 170
    assert edited["tool_values"]["diameter_mm"] == 5
    assert edited["tool_values"]["feed_rate_mm_sec"] == 20
    assert edited["tool_values"]["stepover_percent"] == 10
    assert edited["final_depth_mm"] == 22
    assert edited["safe_z_mm"] == 30
    assert edited["home_x_mm"] == 4
    reopened = normalize_profile(edited, known_tools={}, stored_profile=edited)
    assert reopened["tool_values"]["diameter_mm"] == 5
    assert reopened["tool_values"]["feed_rate_mm_sec"] == 20
    stored["tool_diameter_mm"] = 11
    stored["feed_rate_mm_sec"] = 1
    again = normalize_profile(edited, known_tools={"T9_CUT": stored}, stored_profile=edited)
    assert again["tool_values"]["diameter_mm"] == 5
    assert again["tool_values"]["feed_rate_mm_sec"] == 20
    with pytest.raises(MachiningSetupError) as invalid:
        normalize_profile(
            {**created, "tool_values": {**created["tool_values"], "stepover_percent": 0}},
            known_tools=known,
            stored_profile=created,
        )
    assert invalid.value.code == "stepover_invalid"


def test_saved_association_merge_ignores_client_tool_snapshot_and_keeps_operation_copy():
    profile_tool = _stored_tool()
    profile = normalize_profile(_profile(), known_tools={"T9_CUT": profile_tool})
    operation_tool = {**_stored_tool(), "description": "Operation T2", "tool_name": "Operation T2", "diameter_mm": 4}
    trusted = normalize_associations(
        [{
            "association_id": "association:independent",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "vectors", "vector_ids": ["cut_path:piece-a:outer"]},
            "local_values": {"tool_preset": "T2", "tool_values": operation_tool},
        }],
        profiles=[profile],
        catalog=_catalog(_vector("cut_path:piece-a:outer")),
        known_tools={"T1": profile_tool, "T2": operation_tool},
    )
    current_t2 = {**operation_tool, "description": "Catalog T2", "tool_name": "Catalog T2", "diameter_mm": 7}
    submitted = normalize_associations(
        [{
            "association_id": "association:independent",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "vectors", "vector_ids": ["cut_path:piece-a:outer"]},
            "local_values": {
                "tool_preset": "T2",
                "final_depth_mm": 12,
                "tool_values": {
                    "description": "forged",
                    "notes": "forged",
                    "diameter_mm": 99,
                    "feed_rate_mm_sec": 25,
                },
            },
        }],
        profiles=[profile],
        catalog=_catalog(_vector("cut_path:piece-a:outer")),
        known_tools={"T1": profile_tool, "T2": current_t2},
        stored_associations=trusted,
    )
    tool = submitted[0]["local_values"]["tool_values"]
    assert tool["description"] == "Operation T2"
    assert tool["diameter_mm"] == 4
    assert tool["notes"] == operation_tool["notes"]
    assert tool["feed_rate_mm_sec"] == 25
    assert submitted[0]["local_values"]["final_depth_mm"] == 12


def test_association_stepover_size_alone_derives_percent_from_the_protected_diameter():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    association = normalize_associations(
        [{
            "association_id": "association:stepover",
            "profile_id": profile["profile_id"],
            "selection": {"kind": "selected_vectors", "vector_ids": ["cut_path:piece-a:outer"]},
            "local_values": {
                "tool_values": {"stepover_size_mm": 1.25},
            },
        }],
        profiles=[profile],
        catalog=catalog,
        known_tools=known,
    )[0]
    assert association["local_values"]["tool_values"]["diameter_mm"] == 5
    assert association["local_values"]["tool_values"]["stepover_size_mm"] == 1.25
    assert association["local_values"]["tool_values"]["stepover_percent"] == 25
    assert profile["tool_values"]["stepover_size_mm"] == 0.2
    assert profile["tool_values"]["stepover_percent"] == 4


def test_feed_rate_is_converted_from_mm_per_second_once():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    associations = normalize_associations(
        [_linked(profile, "association:cut", ["cut_path:piece-a:outer"])],
        profiles=[profile],
        catalog=catalog,
    )
    assert associations[0]["local_values"]["tool_values"]["feed_rate_mm_sec"] == 170
    assert associations[0]["local_values"]["tool_values"]["rate_units"] == RATE_UNITS_MM_SEC
    snapshot = calculate_toolpath_snapshot(
        association=associations[0],
        toolpath_name="T9_CUT",
        program=_program("cut_path:piece-a:outer"),
    )
    assert snapshot["preset"]["feed_rate_mm_min"] == 10200
    assert snapshot["preset"]["plunge_rate_mm_min"] == 1800


def test_selected_curve_snapshot_reverses_native_arc_at_all_depths():
    from almdina_erp.almdina_erp.domain.cnc.post_processors import prepare_ima_wh_program

    key = "cut_path:piece-a:outer"
    profile = normalize_profile(_profile(), known_tools={"T9_CUT": _stored_tool()})
    [association] = normalize_associations(
        [_linked(profile, "association:curve", [key])], profiles=[profile], catalog=_catalog(_vector(key)),
    )
    program = _program(key)
    program.update(geometry_ready=True, coordinate_space="sheet_bottom_left_y_up_mm")
    path = program["operations"][0]["toolpaths"][0]
    path.update(closed=False, points=[[10, 0], [7.071, 7.071], [0, 10]], curves=[
        {"kind": "arc", "start": [10, 0], "end": [0, 10], "center": [0, 0], "radius": 10, "ccw": True},
    ])
    association["local_values"]["final_depth_mm"] = 8
    association["local_values"]["tool_values"]["stepdown_mm"] = 4
    snapshot = calculate_toolpath_snapshot(association=association, toolpath_name="Curve", program=program)
    frozen = overlay_frozen_toolpaths(program, [snapshot])
    historical = copy.deepcopy(snapshot)
    [stored] = historical["paths"]
    stored.pop("curves")
    stored["motions"] = prepare_ima_wh_program(frozen)["operations"][0]["toolpaths"][0]["motions"]
    [rehydrated] = overlay_frozen_toolpaths(program, [historical])["operations"][0]["toolpaths"]
    assert rehydrated["motions"] == frozen["operations"][0]["toolpaths"][0]["motions"]
    assert "curves" not in stored
    reversed_program = apply_reversed_directions(frozen, [{"path_key": key}])
    [trajectory] = reversed_program["operations"][0]["toolpaths"]
    arcs = [motion for motion in trajectory["motions"] if motion["kind"] == "arc"]
    assert [arc["depth_mm"] for arc in arcs] == [4, 8]
    assert all(arc["clockwise"] and (arc["i_mm"], arc["j_mm"]) == (0, -10) for arc in arcs)
    [preview] = prepare_ima_wh_program(reversed_program)["operations"][0]["toolpaths"]
    assert [m["kind"] for m in preview["motions"] if m["kind"] != "cut"] == ["travel", "plunge", "retract"] * 2
    native = build_simulation_nc(reversed_program)
    assert "G2 X10 Y0 I0 J-10" in native["text"]


def test_one_association_can_hold_several_vectors_and_can_be_edited_in_place():
    catalog = _catalog(
        _vector("cut_path:piece-a:outer", piece="piece-a"),
        _vector("cut_path:piece-b:outer", piece="piece-b"),
        _vector("cut_path:piece-c:outer", piece="piece-c"),
    )
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    other = normalize_profile(_profile(profile_id="profile:other", name="Other"), known_tools=known)
    stored = normalize_associations(
        [
            _linked(profile, "association:group", ["cut_path:piece-a:outer", "cut_path:piece-b:outer"]),
            _linked(other, "association:rest", ["cut_path:piece-c:outer"]),
        ],
        profiles=[profile, other],
        catalog=catalog,
    )
    assert stored[0]["vector_ids"] == ["cut_path:piece-a:outer", "cut_path:piece-b:outer"]
    edited = normalize_associations(
        [
            {
                **stored[0],
                "local_values": {**stored[0]["local_values"], "final_depth_mm": 24, "safe_z_mm": 28},
                "toolpath_id": "toolpath:old",
            },
            stored[1],
        ],
        profiles=[profile, other],
        catalog=catalog,
    )
    assert edited[0]["association_id"] == "association:group"
    assert edited[0]["vector_ids"] == stored[0]["vector_ids"]
    assert edited[1]["local_values"]["final_depth_mm"] == 20
    with pytest.raises(MachiningSetupError) as overlap:
        normalize_associations(
            [
                _linked(profile, "association:group", ["cut_path:piece-a:outer", "cut_path:piece-c:outer"]),
                stored[1],
            ],
            profiles=[profile, other],
            catalog=catalog,
        )
    assert overlap.value.code == "vector_already_assigned"


def test_editing_an_association_releases_its_active_snapshot_without_deleting_history():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    association = normalize_associations(
        [_linked(profile, "association:cut", ["cut_path:piece-a:outer"], final_depth_mm=21)],
        profiles=[profile],
        catalog=catalog,
    )[0]
    snapshot = calculate_toolpath_snapshot(
        association=association,
        toolpath_name="T9_CUT",
        program=_program("cut_path:piece-a:outer"),
        toolpath_id="toolpath:first",
    )
    association["toolpath_id"] = snapshot["toolpath_id"]
    unchanged = release_stale_toolpath_links([association], [snapshot])
    assert unchanged[0]["toolpath_id"] == "toolpath:first"
    changed = copy.deepcopy(association)
    changed["local_values"]["final_depth_mm"] = 25
    released = release_stale_toolpath_links([changed], [snapshot])
    assert released[0]["toolpath_id"] == ""
    changed_stepover = copy.deepcopy(association)
    changed_stepover["local_values"]["tool_values"]["stepover_size_mm"] = 0.3
    released_stepover = release_stale_toolpath_links([changed_stepover], [snapshot])
    assert released_stepover[0]["toolpath_id"] == ""
    assert snapshot["local_values"]["final_depth_mm"] == 21
    program = overlay_frozen_toolpaths(
        _program("cut_path:piece-a:outer"),
        [snapshot],
        associations=released,
    )
    assert program["operations"][0]["toolpaths"][0].get("safe_z_mm") is None


def test_reassigning_a_vector_keeps_history_and_executes_only_the_linked_snapshot():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    first_association = normalize_associations(
        [_linked(profile, "association:first", ["cut_path:piece-a:outer"], final_depth_mm=21)],
        profiles=[profile],
        catalog=catalog,
    )[0]
    program = _program("cut_path:piece-a:outer")
    first = freeze_calculated_toolpath(
        association=first_association,
        toolpath_name="First",
        program=program,
        snapshots=[],
    )
    first_association["toolpath_id"] = first[-1]["toolpath_id"]
    second_association = normalize_associations(
        [_linked(profile, "association:second", ["cut_path:piece-a:outer"], final_depth_mm=22)],
        profiles=[profile],
        catalog=catalog,
    )[0]
    both = freeze_calculated_toolpath(
        association=second_association,
        toolpath_name="Second",
        program=program,
        snapshots=first,
    )
    second_association["toolpath_id"] = both[-1]["toolpath_id"]
    assert len(both) == 2
    assert both[0]["superseded_by"] == both[1]["toolpath_id"]
    active = active_toolpath_snapshots(both, [second_association])
    assert [row["name"] for row in active] == ["Second"]
    overlaid = overlay_frozen_toolpaths(program, both, associations=[second_association])
    assert overlaid["operations"][0]["toolpaths"][0]["preset"]["final_depth_mm"] == 22
    assert len(overlaid["operations"][0]["toolpaths"]) == 1


def test_toolpath_snapshot_fingerprint_tracks_nc_changes_and_ignores_json_shape():
    base = settings_fingerprint(
        operation_presets={"cut_path": "T9_CUT"},
        path_overrides={},
        presets={"T9_CUT": _stored_tool()},
        machine_profile={"tool_number": "T9"},
    )
    assert settings_fingerprint(
        operation_presets={"cut_path": "T9_CUT"},
        path_overrides={},
        presets={"T9_CUT": _stored_tool()},
        machine_profile={"tool_number": "T9"},
        toolpath_snapshots=[],
        vector_associations=[],
    ) == base
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    association = normalize_associations(
        [_linked(profile, "association:cut", ["cut_path:piece-a:outer"], final_depth_mm=21, safe_z_mm=25)],
        profiles=[profile],
        catalog=catalog,
    )[0]
    snapshot = calculate_toolpath_snapshot(
        association=association,
        toolpath_name="T9_CUT",
        program=_program("cut_path:piece-a:outer"),
        toolpath_id="toolpath:first",
    )
    association["toolpath_id"] = snapshot["toolpath_id"]
    arguments = {
        "operation_presets": {"cut_path": "T9_CUT"},
        "path_overrides": {},
        "presets": {"T9_CUT": _stored_tool()},
        "machine_profile": {"tool_number": "T9"},
        "toolpath_snapshots": [snapshot],
        "vector_associations": [association],
    }
    current = settings_fingerprint(**arguments)
    assert current != base
    changed_snapshot = copy.deepcopy(snapshot)
    changed_snapshot["preset"]["feed_rate_mm_min"] = 9000
    changed_snapshot["paths"][0]["motions"] = [{"kind": "cut", "x_mm": 1, "y_mm": 2, "depth_mm": 3}]
    changed = settings_fingerprint(**{**arguments, "toolpath_snapshots": [changed_snapshot]})
    assert changed != current
    shuffled = copy.deepcopy(snapshot)
    shuffled["preset"] = {key: shuffled["preset"][key] for key in reversed(list(shuffled["preset"]))}
    shuffled["unused_note"] = "formatting only"
    assert nc_toolpath_fingerprint_rows([shuffled], [association]) == nc_toolpath_fingerprint_rows(
        [snapshot],
        [association],
    )
    assert settings_fingerprint(**{**arguments, "toolpath_snapshots": [shuffled]}) == current


def test_a_tool_can_be_saved_without_final_depth_and_calculation_still_requires_it():
    stored = _stored_tool()
    created = normalize_tool_preset(stored)
    assert created.final_depth_mm is None
    assert created.pass_depth_mm == 19.0
    ignored = normalize_tool_preset({**stored, "final_depth_mm": 20})
    assert ignored.final_depth_mm is None
    kept = normalize_tool_preset(stored, machining_depth_mm=20)
    assert kept.final_depth_mm == 20.0
    with pytest.raises(ToolPresetError) as invalid:
        normalize_tool_preset(stored, machining_depth_mm=-1)
    assert invalid.value.code == "final_depth_invalid"
    capped = normalize_tool_preset({**stored, "pass_depth_mm": 19}, machining_depth_mm=10)
    assert capped.pass_depth_mm == 10

    known = {"T9_CUT": stored}
    with pytest.raises(MachiningSetupError) as profile_depth:
        normalize_profile(_profile(final_depth_mm=None), known_tools=known)
    assert profile_depth.value.code == "final_depth_invalid"
    profile = normalize_profile(_profile(), known_tools=known)
    catalog = _catalog(_vector("cut_path:piece-a:outer"))
    association = normalize_associations(
        [
            {
                "association_id": "association:cut",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
            }
        ],
        profiles=[profile],
        catalog=catalog,
    )[0]
    missing_depth = copy.deepcopy(association)
    missing_depth["local_values"]["final_depth_mm"] = None
    with pytest.raises(MachiningSetupError) as calculation:
        calculate_toolpath_snapshot(
            association=missing_depth,
            toolpath_name="Cut",
            program=_program("cut_path:piece-a:outer"),
        )
    assert calculation.value.code == "final_depth_invalid"
    calculated = calculate_toolpath_snapshot(
        association=association,
        toolpath_name="Cut",
        program=_program("cut_path:piece-a:outer"),
    )
    assert calculated["preset"]["final_depth_mm"] == 20


def test_a_tool_used_by_a_profile_association_or_snapshot_cannot_be_deleted():
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    association = {"local_values": profile}
    snapshot = {"local_values": profile, "preset": {"preset_name": "T9_CUT"}}
    assert machining_tool_uses("T9_CUT", profiles=[profile])["profiles"] == 1
    assert machining_tool_uses("T9_CUT", associations=[association])["associations"] == 1
    assert machining_tool_uses("T9_CUT", snapshots=[snapshot])["snapshots"] == 1
    assert machining_tool_uses("Unused", profiles=[profile])["profiles"] == 0
    assert unused_tool_preset_can_be_deleted(
        operation_uses=0, path_uses=0, factory_uses=0, machining_uses=0
    ) is True
    assert unused_tool_preset_can_be_deleted(
        operation_uses=0, path_uses=0, factory_uses=0, machining_uses=1
    ) is False
    historical = machining_tool_uses("T9_CUT", snapshots=[snapshot])
    assert historical["historical_snapshots"] == 1
    assert historical["active_snapshots"] == 0
    assert tool_delete_blockers() == ()
    assert tool_delete_blockers(active_snapshot_uses=historical["active_snapshots"]) == ()
    active = machining_tool_uses(
        "T9_CUT",
        associations=[{"toolpath_id": "toolpath:current", "local_values": profile}],
        snapshots=[{**snapshot, "toolpath_id": "toolpath:current"}],
    )
    assert active["active_snapshots"] == 1
    assert active["associations"] == 1
    assert tool_delete_blockers(
        profile_uses=1,
        association_uses=1,
        active_snapshot_uses=1,
        operation_uses=1,
        factory_uses=1,
    ) == (
        "operational_file",
        "factory_default",
        "profile",
        "association",
        "active_snapshot",
    )


def _shape(path_key, points, *, operation="cut_path", layer="CUT_PATH", ready=True, issues=()):
    return {
        "path_key": path_key,
        "operation_key": operation,
        "dxf_layer": layer,
        "operational_layer": layer,
        "ready": ready,
        "closed": True,
        "points": points,
        "issues": list(issues),
    }


def test_vector_identity_survives_shared_keys_depth_passes_reverse_and_delete():
    square = [[0, 0], [40, 0], [40, 20], [0, 0]]
    reversed_square = [[40, 20], [40, 0], [0, 0], [40, 20]]
    neighbor = [[80, 0], [110, 0], [110, 16], [80, 0]]
    liner = [[0, 40], [30, 40], [30, 46], [0, 40]]
    handle = [[0, 50], [18, 50], [18, 58], [0, 50]]
    groove = [[0, 70], [22, 70], [22, 76], [0, 70]]
    perimeter = [[0, 0], [200, 0], [200, 90], [0, 90], [0, 0]]
    shared = "cut_path:center:shared"
    program = {
        "operations": [
            {
                "operation_key": "cut_path",
                "dxf_layer": "CUT_PATH",
                "toolpaths": [
                    _shape("cut_path:piece-a:outer", square),
                    _shape(shared, square),
                    _shape(shared, neighbor),
                    _shape(shared, reversed_square),
                    _shape(shared, square),
                ],
            },
            {
                "operation_key": "liner",
                "dxf_layer": "Liner",
                "toolpaths": [_shape("liner:piece-a", liner, operation="liner", layer="Liner")],
            },
            {
                "operation_key": "handle_recess",
                "dxf_layer": "Handle Recess",
                "toolpaths": [_shape("handle:piece-a", handle, operation="handle_recess", layer="Handle Recess")],
            },
            {
                "operation_key": "rear_groove",
                "dxf_layer": "Rear Groove",
                "toolpaths": [_shape("groove:piece-a", groove, operation="rear_groove", layer="Rear Groove")],
            },
            {
                "operation_key": "sheet_perimeter",
                "dxf_layer": "CUT_PATH",
                "toolpaths": [
                    _shape(SHEET_PERIMETER_PATH_KEY, perimeter, operation="sheet_perimeter", layer="SHEET_PERIMETER")
                ],
            },
        ]
    }
    groups = {group["vector_id"]: group for group in geometry_groups(program)}
    shared_ids = [group["vector_id"] for group in geometry_groups(program) if group["path_key"] == shared]
    assert len(shared_ids) == 2
    assert all("#" in vector_id for vector_id in shared_ids)
    assert groups["cut_path:piece-a:outer"]["path_key"] == "cut_path:piece-a:outer"
    assert groups["liner:piece-a"]["paths"][0]["dxf_layer"] == "Liner"
    assert groups["handle:piece-a"]["paths"][0]["dxf_layer"] == "Handle Recess"
    assert groups["groove:piece-a"]["paths"][0]["dxf_layer"] == "Rear Groove"
    assert groups[SHEET_PERIMETER_PATH_KEY]["vector_id"] == SHEET_PERIMETER_PATH_KEY
    square_id = next(vector_id for vector_id in shared_ids if len(groups[vector_id]["paths"]) == 3)
    neighbor_id = next(vector_id for vector_id in shared_ids if vector_id != square_id)
    assert resolve_geometry_group(program, square_id)["vector_id"] == square_id
    with pytest.raises(MachiningSetupError) as ambiguous:
        resolve_geometry_group(program, shared)
    assert ambiguous.value.code == "vector_identity_ambiguous"
    assert resolve_geometry_group(program, "cut_path:piece-a:outer")["path_key"] == "cut_path:piece-a:outer"
    rows = catalog_rows_from_program(program)
    assert {row["vector_id"] for row in rows} == set(groups)
    catalog = vectors_from_paths(rows)
    known = {"T9_CUT": _stored_tool()}
    profile = normalize_profile(_profile(), known_tools=known)
    selected = normalize_associations(
        [_linked(profile, "association:a", [square_id, "liner:piece-a"], toolpath_name="TEST_ASSOC_A")],
        profiles=[profile],
        catalog=catalog,
    )
    unready = {
        "operations": [
            {
                "toolpaths": [
                    _shape("cut_path:plain", square, ready=False, issues=["mill_diameter_required"]),
                ]
            }
        ]
    }
    with pytest.raises(MachiningSetupError) as unreadiness:
        calculate_toolpath_snapshot(
            association={
                "association_id": "association:plain",
                "vector_ids": ["cut_path:plain"],
                "local_values": selected[0]["local_values"],
            },
            toolpath_name="PLAIN",
            program=unready,
        )
    assert unreadiness.value.code == "mill_diameter_required"
    snapshot = calculate_toolpath_snapshot(
        association=selected[0],
        toolpath_name="TEST_ASSOC_A",
        program=program,
    )
    frozen_points = [tuple(path["points"]) for path in snapshot["paths"]]
    assert [list(point) for point in square] in [path["points"] for path in snapshot["paths"]]
    assert neighbor not in [path["points"] for path in snapshot["paths"]]
    assert len(snapshot["paths"]) == 2
    assert {path["vector_id"] for path in snapshot["paths"]} == {square_id, "liner:piece-a"}
    perimeter_row = normalize_associations(
        [
            {
                "association_id": "association:edge",
                "profile_id": profile["profile_id"],
                "selection": {"kind": SELECTION_SHEET_PERIMETER},
                "local_values": copy.deepcopy(selected[0]["local_values"]),
            }
        ],
        profiles=[profile],
        catalog=catalog,
    )
    perimeter_snapshot = calculate_toolpath_snapshot(
        association=perimeter_row[0],
        toolpath_name="PERIMETER",
        program=program,
    )
    assert [path["vector_id"] for path in perimeter_snapshot["paths"]] == [SHEET_PERIMETER_PATH_KEY]
    assert perimeter_snapshot["paths"][0]["points"] == perimeter
    selected_perimeter_row = normalize_associations(
        [
            {
                "association_id": "association:selected-edge",
                "profile_id": profile["profile_id"],
                "selection": {
                    "kind": SELECTION_SELECTED_VECTORS,
                    "vector_ids": [SHEET_PERIMETER_PATH_KEY, "liner:piece-a"],
                },
                "local_values": copy.deepcopy(selected[0]["local_values"]),
            }
        ],
        profiles=[profile],
        catalog=catalog,
    )
    selected_perimeter_snapshot = calculate_toolpath_snapshot(
        association=selected_perimeter_row[0],
        toolpath_name="SELECTED_PERIMETER",
        program=program,
    )
    assert selected_perimeter_snapshot["vector_ids"] == [SHEET_PERIMETER_PATH_KEY, "liner:piece-a"]
    stored = append_snapshot([], snapshot, live_association_ids=["association:a"])
    linked = remember_toolpath_on_association(selected, stored, "association:a")
    reordered_program = {**program, "operations": list(reversed(program["operations"]))}
    reordered_catalog = catalog_rows_from_program(reordered_program)
    assert {row["vector_id"] for row in reordered_catalog} == {row["vector_id"] for row in rows}
    reopened_profiles, reopened_associations = accept_sheet_machining(
        paths=reordered_catalog,
        profiles=[profile],
        stored_profiles=[profile],
        associations=linked,
        known_tools=known,
        snapshots=stored,
    )
    assert reopened_profiles[0]["profile_id"] == profile["profile_id"]
    assert reopened_associations[0]["association_id"] == linked[0]["association_id"]
    assert reopened_associations[0]["vector_ids"] == linked[0]["vector_ids"]
    assert reopened_associations[0]["toolpath_id"] == linked[0]["toolpath_id"]
    overlaid = overlay_frozen_toolpaths(program, stored, linked)
    square_copies = [
        path
        for operation in overlaid["operations"]
        for path in operation["toolpaths"]
        if path.get("path_key") == shared and path.get("points") == square
    ]
    neighbor_paths = [
        path
        for operation in overlaid["operations"]
        for path in operation["toolpaths"]
        if path.get("points") == neighbor
    ]
    assert len(square_copies) == 1
    assert len(neighbor_paths) == 1
    assert neighbor_paths[0].get("motions") in (None, [])
    frozen_square = next(path for path in snapshot["paths"] if path["vector_id"] == square_id)
    assert square_copies[0]["motions"] == frozen_square["motions"]
    assert frozen_points
    posted = {
        "geometry_ready": True,
        "nc_export_ready": True,
        "ready": True,
        "sheet_no": 1,
        "coordinate_space": "sheet_bottom_left_y_up_mm",
        "operations": [
            {
                "operation_key": "cut_path",
                "dxf_layer": "CUT_PATH",
                "toolpaths": [
                    {**path, "preset": snapshot["preset"], "ready": True, "issues": []}
                    for path in snapshot["paths"]
                ],
            }
        ],
    }
    machine = {"retract_z_mm": 20, "production_approved": False, "distance_mode": "G90", "work_offset": "G54"}
    package = build_simulation_nc(posted, machine_profile=machine, sheet_no=1)
    text = package["text"]
    assert package["verification"]["ok"] is True
    assert "X80" not in text and "X110" not in text
    assert "X40" in text and "Y46" in text
    posted_cuts = [motion for motion in interpret_nc(text).motions if motion.kind == "cut"]
    snapshot_cuts = [
        motion
        for path in snapshot["paths"]
        for motion in path["motions"]
        if motion["kind"] == "cut"
    ]
    assert len(posted_cuts) == len(snapshot_cuts)
    assert [(round(motion.x_mm, 3), round(motion.y_mm, 3)) for motion in posted_cuts] == [
        (round(float(motion["x_mm"]), 3), round(float(motion["y_mm"]), 3)) for motion in snapshot_cuts
    ]

    other = normalize_associations(
        [_linked(profile, "association:b", [neighbor_id], final_depth_mm=22)],
        profiles=[profile],
        catalog=catalog,
    )
    both = freeze_calculated_toolpath(
        association=other[0],
        toolpath_name="TEST_ASSOC_B",
        program=program,
        snapshots=stored,
        live_association_ids=["association:a", "association:b"],
    )
    remembered = remember_toolpath_on_association(linked + other, both, "association:b")
    changed = copy.deepcopy(remembered)
    changed[1]["local_values"]["final_depth_mm"] = 24
    changed[1]["toolpath_id"] = ""
    recalculated = freeze_calculated_toolpath(
        association=changed[0],
        toolpath_name="TEST_ASSOC_A",
        program=program,
        snapshots=both,
        live_association_ids=["association:a", "association:b"],
    )
    after = remember_toolpath_on_association(changed, recalculated, "association:a")
    assert after[1]["toolpath_id"] == ""
    assert after[0]["toolpath_id"]
    assert after[0]["local_values"]["final_depth_mm"] == profile["final_depth_mm"]

    kept, archived = archive_association(after, recalculated, "association:a")
    assert [row["association_id"] for row in kept] == ["association:b"]
    assert active_toolpath_snapshots(archived, kept) == []
    assert all(row.get("archived") for row in archived if row.get("association_id") == "association:a")
    reused = calculate_toolpath_snapshot(
        association=selected[0],
        toolpath_name="TEST_ASSOC_A",
        program=program,
        existing_snapshots=archived,
    )
    append_snapshot(archived, reused, live_association_ids=["association:b"])
    with pytest.raises(MachiningSetupError) as duplicate:
        append_snapshot(
            archived,
            {
                **reused,
                "name": "TEST_ASSOC_B",
                "toolpath_id": "toolpath:clash",
                "association_id": "association:live",
            },
            live_association_ids=["association:b", "association:live"],
        )
    assert duplicate.value.code == "toolpath_name_duplicate"
    stale = drop_resurrected_associations(
        kept,
        after,
        archived,
    )
    assert [row["association_id"] for row in stale] == ["association:b"]


def test_a_catalog_profile_used_on_another_order_can_be_copied_onto_this_sheet():
    known = {"T9_CUT": _stored_tool()}
    catalog_profile = normalize_profile(
        _profile(profile_id="profile:shared", name="Shared pocket"),
        known_tools=known,
    )
    catalog_profile["enabled"] = True
    catalog_profile["final_depth_mm"] = 20
    sheet_copy = normalize_profile(
        _profile(profile_id="profile:shared", name="Shared pocket", final_depth_mm=24),
        known_tools=known,
    )
    association = {
        "association_id": "association:new",
        "name": "Pocket",
        "profile_id": "profile:shared",
        "selection": {"kind": SELECTION_VECTORS, "vector_ids": ["cut_path:piece-a:outer"]},
    }
    copied = sheet_profiles_with_catalog([], [association], [catalog_profile])
    assert copied[0]["profile_id"] == "profile:shared"
    assert copied[0]["final_depth_mm"] == 20
    kept = sheet_profiles_with_catalog([sheet_copy], [association], [catalog_profile])
    assert len(kept) == 1
    assert kept[0]["final_depth_mm"] == 24
    _profiles, associations = accept_sheet_machining(
        paths=[_vector("cut_path:piece-a:outer")],
        profiles=copied,
        associations=[association],
        known_tools=known,
    )
    assert associations[0]["profile_id"] == "profile:shared"
    with pytest.raises(MachiningSetupError) as missing:
        accept_sheet_machining(
            paths=[_vector("cut_path:piece-a:outer")],
            profiles=sheet_profiles_with_catalog([], [association], []),
            associations=[association],
            known_tools=known,
        )
    assert missing.value.code == "profile_not_found"
