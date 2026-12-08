"""IMA-WH post processor: format, placement, home, and verification."""

from __future__ import annotations

from pathlib import Path
import math

import pytest

from almdina_erp.almdina_erp.application.cnc.nc_export import build_post_processed_nc
from almdina_erp.almdina_erp.domain.cnc.nc_interpreter import interpret_nc, verify_nc_against_program
from almdina_erp.almdina_erp.domain.cnc.operational_file import settings_fingerprint
from almdina_erp.almdina_erp.domain.cnc.placement import apply_placement_to_program, build_sheet_placement
from almdina_erp.almdina_erp.domain.cnc.post_processor import PostProcessorError
from almdina_erp.almdina_erp.domain.cnc.post_processors import (
    IMA_WH_ARC_TOLERANCE_MM,
    IMA_WH_ID,
    emit_ima_wh,
    list_post_processors,
    prepare_ima_wh_program,
    resolve_post_processor,
)


FIXTURE = Path(__file__).resolve().parents[0] / "fixtures" / "cnc" / "ima_wh_reference.nc"
ROOT = Path(__file__).resolve().parents[1]


def _machine(**overrides):
    values = {
        "name": "IMA Router",
        "width_cm": 160.0,
        "length_cm": 360.0,
        "enabled": True,
        "width_stop_side": "Left Side",
        "length_stop_side": "Bottom Side",
    }
    values.update(overrides)
    return values


def _placement(**overrides):
    machine = dict(overrides.pop("machine", _machine()))
    sheet_width_cm = overrides.pop("sheet_width_cm", 122)
    sheet_length_cm = overrides.pop("sheet_length_cm", 244)
    if "offset_left_cm" in overrides:
        machine["left_stop_cm"] = overrides.pop("offset_left_cm")
    if "offset_bottom_cm" in overrides:
        machine["bottom_stop_cm"] = overrides.pop("offset_bottom_cm")
    if "work_zero_position" in overrides:
        machine["work_zero_position"] = overrides.pop("work_zero_position")
    machine.setdefault("left_stop_cm", 10)
    machine.setdefault("bottom_stop_cm", 5)
    machine.setdefault("work_zero_position", "Bottom Left")
    if overrides:
        raise AssertionError(sorted(overrides))
    return build_sheet_placement(
        machine=machine,
        sheet_width_cm=sheet_width_cm,
        sheet_length_cm=sheet_length_cm,
    )


def _path(points, motions, *, tool="T9", safe_z=20, home=(0, 2440, 120), feed_sec=170, plunge_sec=30):
    return {
        "ready": True,
        "path_key": "path-1",
        "safe_z_mm": safe_z,
        "home": {"x_mm": home[0], "y_mm": home[1], "z_mm": home[2]},
        "points": [[point[0], point[1]] for point in points],
        "preset": {
            "tool_number": tool,
            "spindle_speed_rpm": 15000,
            "feed_rate_mm_sec": feed_sec,
            "plunge_rate_mm_sec": plunge_sec,
            "feed_rate_mm_min": feed_sec * 60,
            "plunge_rate_mm_min": plunge_sec * 60,
        },
        "motions": motions,
    }


def _program(*paths):
    return {
        "geometry_ready": True,
        "nc_export_ready": True,
        "ready": True,
        "coordinate_space": "sheet_bottom_left_y_up_mm",
        "operations": [{"operation_key": "profile", "toolpaths": list(paths)}],
    }


def _reference_program():
    return _program(
        _path(
            [(300, 500), (320, 800)],
            [
                {"kind": "travel", "x_mm": 300, "y_mm": 500},
                {"kind": "plunge", "x_mm": 300, "y_mm": 500, "depth_mm": 10},
                {"kind": "cut", "x_mm": 300, "y_mm": 800, "depth_mm": 10},
                {"kind": "cut", "x_mm": 320, "y_mm": 800, "depth_mm": 10},
                {"kind": "retract", "x_mm": 320, "y_mm": 800},
            ],
        )
    )


def _export(program, placement=None, processor=IMA_WH_ID):
    return build_post_processed_nc(
        program,
        post_processor_id=processor,
        sheet_placement=placement or _placement(),
        sheet_no=1,
        settings_fingerprint="sheet",
    )


def test_registry_has_one_explicit_processor_and_no_default():
    listed = list_post_processors()
    assert listed == ({"id": "ima_wh_ncstudio", "label": "IMA-WH (*.nc)", "extension": "nc"},)
    assert resolve_post_processor("", required=False) == ""
    with pytest.raises(PostProcessorError) as missing:
        resolve_post_processor("", required=True)
    assert missing.value.code == "post_processor_required"
    with pytest.raises(PostProcessorError) as unknown:
        resolve_post_processor("simulation", required=True)
    assert unknown.value.code == "post_processor_unsupported"


def test_missing_or_unknown_processor_is_refused_before_emission():
    program = _reference_program()
    with pytest.raises(PostProcessorError) as missing:
        _export(program, processor="")
    assert missing.value.code == "post_processor_required"
    with pytest.raises(PostProcessorError) as unknown:
        _export(program, processor="artcam_legacy")
    assert unknown.value.code == "post_processor_unsupported"


def test_choice_changes_the_saved_settings_fingerprint():
    base = settings_fingerprint(
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        presets={},
    )
    chosen = settings_fingerprint(
        operation_presets={"cut_path": "Finish"},
        path_overrides={},
        presets={},
        post_processor=IMA_WH_ID,
    )
    assert chosen != base


def test_ima_wh_golden_file_matches_artcam_format_rules():
    original = _reference_program()
    package = _export(original)
    text = package["text"]
    assert text.encode("ascii") == FIXTURE.read_bytes()
    assert "\n" not in text.replace("\r\n", "")
    assert text.startswith("G90\r\nG40 G80\r\nG54\r\nG53 Z0\r\nT9\r\nM3 S15000\r\n")
    assert text.endswith("G80\r\nM5\r\nG53 X1500.0 Y3500.0 Z0\r\nM30\r\n;\r\n")
    assert "N60 G0 X680.0000 Y1660.0000 Z20.0000" in text
    assert "N70 G1 Z-10.0000 F1800.0" in text
    assert "N80 G1 Y1960.0000 F10200.0" in text
    assert "N90 X700.0000" in text
    assert "G21" not in text
    assert "M6" not in text
    assert "(" not in text
    assert package["production"] is False
    assert package["machine_coordinate_transform_unverified"] is True
    assert package["post_processor"] == IMA_WH_ID
    assert original["operations"][0]["toolpaths"][0]["motions"][0]["x_mm"] == 300


@pytest.mark.parametrize("clockwise,end", [(False, (0, 100)), (True, (0, -100))])
def test_ima_arcs_are_modal_xy_cuts_at_constant_depth(clockwise, end):
    motions = [
        {"kind": "travel", "x_mm": 100, "y_mm": -200},
        {"kind": "plunge", "x_mm": 100, "y_mm": -200, "depth_mm": 5},
        {"kind": "cut", "x_mm": 100, "y_mm": 0, "depth_mm": 5},
        {"kind": "arc", "x_mm": end[0], "y_mm": end[1], "depth_mm": 5,
         "i_mm": -100, "j_mm": 0, "clockwise": clockwise},
        {"kind": "cut", "x_mm": -40, "y_mm": end[1], "depth_mm": 5},
        {"kind": "retract", "x_mm": -40, "y_mm": end[1]},
    ]
    program = _program(_path([(100, -200), (100, 0), end, (-40, end[1])], motions))
    package = _export(program)
    assert package["verification"]["ok"]
    assert " G2 " not in package["text"] and " G3 " not in package["text"]
    assert motions[3]["kind"] == "arc"
    preview = prepare_ima_wh_program(program)["operations"][0]["toolpaths"][0]["motions"]
    assert [m["kind"] for m in preview if m["kind"] != "cut"] == ["travel", "plunge", "retract"]
    state = interpret_nc(package["text"])
    [plunge] = [move for move in state.motions if move.kind == "plunge"]
    assert plunge.z_mm == -5
    cuts = [(move.x_mm, move.y_mm) for move in state.motions if move.kind == "cut"]
    assert all(move.z_mm == -5 and move.feed == 10200 for move in state.motions if move.kind == "cut")
    assert len(cuts) == len(preview) - 3
    cx, cy = cuts[0][0] - 100, cuts[0][1]
    assert cuts[-2] == (cx + end[0], cy + end[1])
    assert cuts[-1] == (cx - 40, cy + end[1])
    for a, b in zip(cuts[:-2], cuts[1:-1]):
        midpoint = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        assert abs(100 - math.dist((cx, cy), midpoint)) <= IMA_WH_ARC_TOLERANCE_MM
    assert len([m for m in state.motions if m.kind == "retract"]) == 1
    assert sum(" G1 " in line for line in package["text"].splitlines()) == 2


def test_ima_full_circle_and_disconnected_curved_hole_have_one_lift_per_pass():
    from almdina_erp.almdina_erp.domain.cnc.artcam_machining import _motions_for_depths
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import circle_segment, sample_loop

    paths = []
    for center, radius, ccw, depths in [((200, 200), 100, True, [4, 8]), ((270, 200), 10, False, [6])]:
        curve = [circle_segment(center, radius, ccw=ccw)]
        points = sample_loop(curve, closed=True)
        paths.append(_path(points, _motions_for_depths(points, True, depths, curves=curve)))
    program = _program(*paths)
    package = _export(program)
    state = interpret_nc(package["text"])
    assert package["pass_count"] == 3
    assert [m.z_mm for m in state.motions if m.kind == "plunge"] == [-4, -8, -6]
    assert len([m for m in state.motions if m.kind == "retract"]) == 3
    assert state.unsafe_rapids == ()
    groups = []
    for motion in state.motions:
        if motion.kind == "plunge":
            groups.append([(motion.x_mm, motion.y_mm)])
        elif motion.kind == "cut":
            assert motion.feed == 10200
            groups[-1].append((motion.x_mm, motion.y_mm))
    assert len(groups) == 3 and groups[0] == groups[1]
    assert len(groups[0]) > len(groups[2]) > 3
    for points, radius, direction in zip(groups, (100, 100, 10), (1, 1, -1)):
        assert points[0] == points[-1]
        cx, cy = points[0][0] - radius, points[0][1]
        for a, b in zip(points, points[1:]):
            midpoint = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            assert abs(radius - math.dist((cx, cy), midpoint)) <= IMA_WH_ARC_TOLERANCE_MM
            assert direction * ((a[0] - cx) * (b[1] - cy) - (a[1] - cy) * (b[0] - cx)) > 0


def test_ima_artcam_style_contour_keeps_two_arcs_and_four_lines_in_one_pass():
    from almdina_erp.almdina_erp.domain.cnc.artcam_machining import _motions_for_depths
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import arc_segment, line_segment, sample_loop

    a, b, c, d, e, f = (400, 100), (400, 1470), (300, 1570), (0, 1570), (0, 0), (300, 0)
    contour = [line_segment(a, b), arc_segment(b, c, (300, 1470), 100, ccw=True),
               line_segment(c, d), line_segment(d, e), line_segment(e, f),
               arc_segment(f, a, (300, 100), 100, ccw=True)]
    points = sample_loop(contour, closed=True)
    program = _program(_path(points, _motions_for_depths(points, True, [5], curves=contour)))
    package = _export(program)
    assert package["verification"]["ok"]
    moves = interpret_nc(package["text"]).motions
    assert [m.kind for m in moves if m.kind not in {"cut", "travel"}] == ["plunge", "retract"]
    cuts = [(m.x_mm, m.y_mm) for m in moves if m.kind == "cut"]
    plunge = next(m for m in moves if m.kind == "plunge")
    assert (plunge.x_mm, plunge.y_mm) == cuts[-1]
    assert len(cuts) == 86  # 4 straight moves plus 41 chords for each 100 mm quarter arc


def test_curve_motion_builder_refuses_to_bridge_a_gap_inside_one_vector():
    from almdina_erp.almdina_erp.domain.cnc.program import CurveMotionError, _motions_from_curves
    from almdina_erp.almdina_erp.domain.cutting.manufacturing_curves import arc_segment, line_segment

    with pytest.raises(CurveMotionError, match="geometry_invalid"):
        _motions_from_curves([
            line_segment((10, -5), (10, -1)),
            arc_segment((10, 0), (0, 10), (0, 0), 10, ccw=True),
        ], closed=False, depths=(5,))


def test_tool_prefix_is_not_doubled_and_feed_is_converted_once():
    for tool in ("9", "T9", "T09"):
        program = _program(
            _path(
                [(300, 500), (320, 800)],
                [
                    {"kind": "travel", "x_mm": 300, "y_mm": 500},
                    {"kind": "plunge", "x_mm": 300, "y_mm": 500, "depth_mm": 10},
                    {"kind": "cut", "x_mm": 320, "y_mm": 800, "depth_mm": 10},
                    {"kind": "retract", "x_mm": 320, "y_mm": 800},
                ],
                tool=tool,
            )
        )
        text = _export(program)["text"]
        assert "\r\nT9\r\n" in text
        assert "TT9" not in text
        assert "T T9" not in text
    minutes_only = _reference_program()
    preset = minutes_only["operations"][0]["toolpaths"][0]["preset"]
    del preset["feed_rate_mm_sec"]
    del preset["plunge_rate_mm_sec"]
    text = _export(minutes_only)["text"]
    assert "F10200.0" in text
    assert "F1800.0" in text
    assert "F612000" not in text


def test_sheet_offset_is_applied_once_and_not_to_home_or_g53():
    program = _reference_program()
    placement = _placement()
    placed = apply_placement_to_program(program, placement)
    home = placed["operations"][0]["toolpaths"][0]["home"]
    assert home["x_mm"] == 0
    assert home["y_mm"] == 2440
    assert placed["operations"][0]["toolpaths"][0]["motions"][0]["x_mm"] == 680
    assert placed["operations"][0]["toolpaths"][0]["motions"][0]["y_mm"] == 1660
    text = _export(program, placement)["text"]
    assert "X680.0000 Y1660.0000" in text
    assert "X500.0000" not in text
    assert "G0 X0.0000 Y2440.0000 Z120.0000" in text
    assert "G53 X1500.0 Y3500.0 Z0" in text
    assert "G53 X1600" not in text
    assert text.count("Y2440.0000") == 1


@pytest.mark.parametrize("diameter_mm", (5.0, 8.0, 12.0))
@pytest.mark.parametrize(
    ("axis", "sign"),
    (
        ("x", -1),
        ("x", 1),
        ("y", -1),
        ("y", 1),
    ),
)
def test_edge_cutter_centres_are_posted_without_clipping(diameter_mm, axis, sign):
    machine_width_mm = 1600.0
    machine_length_mm = 4000.0
    radius = diameter_mm / 2.0
    if axis == "x":
        x_mm = -radius if sign < 0 else machine_width_mm + radius
        y_mm = 100.0
        end_x, end_y = x_mm + 20.0, y_mm
    else:
        x_mm = 100.0
        y_mm = -radius if sign < 0 else machine_length_mm + radius
        end_x, end_y = x_mm, y_mm + 20.0
    path = _path(
        [(x_mm, y_mm), (end_x, end_y)],
        [
            {"kind": "travel", "x_mm": x_mm, "y_mm": y_mm},
            {"kind": "plunge", "x_mm": x_mm, "y_mm": y_mm, "depth_mm": 5},
            {"kind": "cut", "x_mm": end_x, "y_mm": end_y, "depth_mm": 5},
            {"kind": "retract", "x_mm": end_x, "y_mm": end_y},
        ],
        home=(0, 100, 120),
    )
    placement = _placement(
        machine=_machine(width_cm=160, length_cm=400),
        sheet_width_cm=160,
        sheet_length_cm=400,
        offset_left_cm=0,
        offset_bottom_cm=0,
    )
    program = _program(path)
    package = _export(program, placement)
    text = package["text"]
    assert f"G0 X{x_mm:.4f} Y{y_mm:.4f} Z20.0000" in text
    assert (f"X{end_x:.4f}" if axis == "x" else f"Y{end_y:.4f}") in text
    assert "G53 Z0" in text
    assert "G53 X1500.0 Y3500.0 Z0" in text
    assert package["verification"]["ok"] is True
    assert program["operations"][0]["toolpaths"][0]["motions"][0]["x_mm"] == x_mm
    assert program["operations"][0]["toolpaths"][0]["motions"][0]["y_mm"] == y_mm
    assert "cutter_travel" not in package["sheet_placement"]
    if diameter_mm == 5.0 and axis == "y" and sign < 0:
        assert "Y-2.5000" in text
    if diameter_mm == 5.0 and axis == "y" and sign > 0:
        assert "Y4002.5000" in text


def test_parking_stays_inside_the_bed_when_the_cutter_path_leaves_it():
    path = _path(
        [(-2.5, 100), (20, 100)],
        [
            {"kind": "travel", "x_mm": -2.5, "y_mm": 100},
            {"kind": "plunge", "x_mm": -2.5, "y_mm": 100, "depth_mm": 5},
            {"kind": "cut", "x_mm": 20, "y_mm": 100, "depth_mm": 5},
            {"kind": "retract", "x_mm": 20, "y_mm": 100},
        ],
    )
    placement = _placement(
        machine=_machine(width_cm=140, length_cm=340),
        sheet_width_cm=100,
        sheet_length_cm=200,
        offset_left_cm=0,
        offset_bottom_cm=0,
    )
    with pytest.raises(PostProcessorError) as parking:
        _export(_program(path), placement)
    assert parking.value.code == "machine_parking_outside_limits"
    unready = _program(path)
    unready["geometry_ready"] = False
    unready["ready"] = False
    unready["nc_export_ready"] = False
    legal_bed = _placement(
        machine=_machine(width_cm=160, length_cm=400),
        sheet_width_cm=160,
        sheet_length_cm=400,
        offset_left_cm=0,
        offset_bottom_cm=0,
    )
    with pytest.raises(PostProcessorError) as rejected:
        _export(unready, legal_bed)
    assert rejected.value.code == "geometry_not_ready"


def test_home_happens_once_and_not_between_stepdowns():
    program = _program(
        _path(
            [(300, 500), (320, 800)],
            [
                {"kind": "travel", "x_mm": 300, "y_mm": 500},
                {"kind": "plunge", "x_mm": 300, "y_mm": 500, "depth_mm": 5},
                {"kind": "cut", "x_mm": 320, "y_mm": 800, "depth_mm": 5},
                {"kind": "retract", "x_mm": 320, "y_mm": 800},
                {"kind": "plunge", "x_mm": 320, "y_mm": 800, "depth_mm": 10},
                {"kind": "cut", "x_mm": 300, "y_mm": 500, "depth_mm": 10},
                {"kind": "retract", "x_mm": 300, "y_mm": 500},
            ],
        )
    )
    text = _export(program)["text"]
    assert text.count("Y2440.0000") == 1
    between_passes = text.split("Z-5.0000", 1)[1].split("Z-10.0000", 1)[0]
    assert "Y2440.0000" not in between_passes


def test_each_profile_keeps_its_safe_z_and_the_last_home():
    first = _path(
        [(100, 100), (120, 100)],
        [
            {"kind": "travel", "x_mm": 100, "y_mm": 100},
            {"kind": "plunge", "x_mm": 100, "y_mm": 100, "depth_mm": 4},
            {"kind": "cut", "x_mm": 120, "y_mm": 100, "depth_mm": 4},
            {"kind": "retract", "x_mm": 120, "y_mm": 100},
        ],
        safe_z=20,
        home=(10, 10, 40),
    )
    second = _path(
        [(200, 200), (220, 200)],
        [
            {"kind": "travel", "x_mm": 200, "y_mm": 200},
            {"kind": "plunge", "x_mm": 200, "y_mm": 200, "depth_mm": 6},
            {"kind": "cut", "x_mm": 220, "y_mm": 200, "depth_mm": 6},
            {"kind": "retract", "x_mm": 220, "y_mm": 200},
        ],
        safe_z=15,
        home=(0, 2440, 120),
    )
    second["path_key"] = "path-2"
    text = _export(_program(first, second))["text"]
    assert "Z20.0000" in text
    assert "Z15.0000" in text
    assert text.count("Y2440.0000") == 1
    assert "X10.0000 Y10.0000" not in text


def test_modal_program_matches_the_intermediate_cuts_and_ignores_g53():
    program = _reference_program()
    placed = apply_placement_to_program(program, _placement())
    text = _export(program)["text"]
    state = interpret_nc(text, safe_z_mm=20, allowed_safe_z_mm=(20, 120))
    assert state.units == "mm"
    assert state.distance_mode == "G90"
    assert state.work_offset == "G54"
    assert state.tool_number == "T9"
    assert state.spindle_speed_rpm == 15000
    assert state.ended is True
    assert state.unsafe_rapids == ()
    cuts = [motion for motion in state.motions if motion.kind == "cut"]
    assert [(round(motion.x_mm, 4), round(motion.y_mm, 4)) for motion in cuts] == [
        (680.0, 1960.0),
        (700.0, 1960.0),
    ]
    assert all(abs(motion.z_mm + 10) < 0.001 for motion in cuts)
    assert state.machine_moves[-1].x_mm == 1500.0
    assert state.machine_moves[-1].y_mm == 3500.0
    assert state.max_x < 1500
    verification = verify_nc_against_program(text, placed, safe_z_mm=20)
    assert verification.ok is True
    assert verification.matched_cuts == 2
    assert verification.matched_plunges == 1


def test_reversed_and_separate_motion_order_is_preserved():
    forward = _reference_program()
    reversed_path = _path(
        [(320, 800), (300, 500)],
        [
            {"kind": "travel", "x_mm": 320, "y_mm": 800},
            {"kind": "plunge", "x_mm": 320, "y_mm": 800, "depth_mm": 10},
            {"kind": "cut", "x_mm": 300, "y_mm": 500, "depth_mm": 10},
            {"kind": "cut", "x_mm": 300, "y_mm": 800, "depth_mm": 10},
            {"kind": "retract", "x_mm": 300, "y_mm": 800},
        ],
    )
    reversed_text = _export(_program(reversed_path))["text"]
    forward_text = _export(forward)["text"]

    def cut_xy(text):
        state = interpret_nc(text, safe_z_mm=20, allowed_safe_z_mm=(20, 120))
        return [(round(motion.x_mm, 4), round(motion.y_mm, 4)) for motion in state.motions if motion.kind == "cut"]

    assert cut_xy(forward_text) == [(680.0, 1960.0), (700.0, 1960.0)]
    assert cut_xy(reversed_text) == [(680.0, 1660.0), (680.0, 1960.0)]
    separate = _program(
        _path(
            [(100, 100), (140, 100)],
            [
                {"kind": "travel", "x_mm": 100, "y_mm": 100},
                {"kind": "plunge", "x_mm": 100, "y_mm": 100, "depth_mm": 3},
                {"kind": "cut", "x_mm": 140, "y_mm": 100, "depth_mm": 3},
                {"kind": "retract", "x_mm": 140, "y_mm": 100},
            ],
            home=(0, 1000, 80),
        ),
        _path(
            [(200, 200), (260, 200)],
            [
                {"kind": "travel", "x_mm": 200, "y_mm": 200},
                {"kind": "plunge", "x_mm": 200, "y_mm": 200, "depth_mm": 3},
                {"kind": "cut", "x_mm": 260, "y_mm": 200, "depth_mm": 3},
                {"kind": "retract", "x_mm": 260, "y_mm": 200},
            ],
            home=(0, 2440, 120),
        ),
    )
    separate["operations"][0]["toolpaths"][1]["path_key"] = "path-2"
    package = _export(separate)
    assert package["verification"]["ok"] is True
    assert package["verification"]["matched_cuts"] == 2
    assert package["text"].count("G0 Z20.0000") >= 2


def test_parking_and_home_outside_the_machine_are_refused():
    program = _reference_program()
    with pytest.raises(PostProcessorError) as parking:
        _export(program, _placement(machine=_machine(width_cm=140, length_cm=280), sheet_width_cm=100, sheet_length_cm=200, offset_left_cm=0, offset_bottom_cm=0))
    assert parking.value.code == "machine_parking_outside_limits"
    placed = apply_placement_to_program(program, _placement())
    with pytest.raises(PostProcessorError) as missing_home:
        path = dict(placed["operations"][0]["toolpaths"][0])
        path["home"] = {}
        placed["operations"][0]["toolpaths"][0] = path
        emit_ima_wh(placed, machine_width_mm=1600, machine_length_mm=3600)
    assert missing_home.value.code == "profile_home_missing"


def test_post_does_not_touch_dxf_perimeter_or_association_engines():
    for relative in (
        "almdina_erp/infrastructure/cutting/cnc_dxf_source.py",
        "almdina_erp/services/dxf_export_service.py",
        "almdina_erp/domain/cnc/perimeter.py",
        "almdina_erp/domain/cnc/artcam_machining.py",
        "almdina_erp/domain/cutting/dxf_geometry.py",
    ):
        assert "ima_wh" not in (ROOT / relative).read_text(encoding="utf-8")
    export_source = (ROOT / "almdina_erp/application/cnc/nc_export.py").read_text(encoding="utf-8")
    builder = export_source.split("def build_post_processed_nc", 1)[1].split("def ", 1)[0]
    assert "save_file" not in builder
    assert "open(" not in builder


def test_xy_rapid_at_cutting_depth_is_rejected_by_the_interpreter():
    unsafe = "\r\n".join(
        [
            "G90",
            "G54",
            "T9",
            "M3 S15000",
            "N60 G0 X10.0000 Y10.0000 Z20.0000",
            "N70 G1 Z-10.0000 F1800.0",
            "N80 G0 X20.0000 Y10.0000",
            "M30",
        ]
    )
    state = interpret_nc(unsafe, safe_z_mm=20)
    assert "rapid_inside_material" in state.unsafe_rapids
