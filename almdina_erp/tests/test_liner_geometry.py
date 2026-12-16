from __future__ import annotations

import json
import math
from pathlib import Path

import pytest

from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import (
    has_self_intersection,
    point_in_polygon,
    point_to_polygon_distance,
    polygon_segments,
    segment_distance,
)
from almdina_erp.almdina_erp.domain.cutting.dxf_geometry_snapshot import (
    GEOMETRY_TOLERANCE_MM,
)
from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
    LINER_OFFSET_MISMATCH,
    LINER_SHAPE_MISMATCH,
    LINER_SIDE_MISMATCH,
    LINER_WIDTH_MISMATCH,
    LINER_WIDTH_NOT_MEASURABLE,
    LinerGeometryError,
    LinerPiece,
    available_liner_sides,
    canonical_path,
    compare_liner_path,
    contour_notch_cm,
    liner_activation_error,
    cutter_center_offsets_mm,
    extension_conflict,
    extension_conflict_details,
    center_recessed_handle,
    liner_centerline_mm,
    liner_toolpath_mm,
    manufacturing_host_piece,
    manufacturing_span_issues,
    resolved_liner_span_mm,
    obstacle_geometry_mm,
    sawn_liner_ends,
    liner_strip_polygon_mm,
    merged_liner_toolpaths_mm,
    mill_regions_connected,
    liner_region_polygon_mm,
    merged_liner_region_polygons_mm,
    compare_liner_set_paths,
    piece_polygon_mm,
    resolved_liner_span_mm,
    transform_point,
    validation_code,
)


def _regular() -> LinerPiece:
    return LinerPiece("Regular", 40, 60)


def _clipped(position: str = "Top Right") -> LinerPiece:
    return LinerPiece("Clipped Corner", 100, 80, position, 20, 30)


def _l_piece(position: str = "Top Right") -> LinerPiece:
    return LinerPiece("L-Shaped Corner", 100, 80, position, 20, 30)


def _bbox(points):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    return min(xs), min(ys), max(xs), max(ys)


def test_regular_outer_sides_and_invalid_values():
    assert available_liner_sides("Regular") == (
        "edge_width_top",
        "edge_width_bottom",
        "edge_long_left",
        "edge_long_right",
    )
    assert "edge_break" not in available_liner_sides("Regular")
    assert available_liner_sides("Glass") == available_liner_sides("Regular")
    assert available_liner_sides("Special") == ()
    piece = _regular()
    assert validation_code(piece, "edge_width_top", 2, 1.5) == ""
    assert validation_code(piece, "edge_width_top", -1, 1.5) == "offset_invalid"
    assert validation_code(piece, "edge_width_top", 2, 0) == "width_invalid"
    assert validation_code(piece, "edge_break", 2, 1.5) == "side_unavailable"
    assert validation_code(piece, "edge_width_top", 50, 20) == "strip_outside"


@pytest.mark.parametrize(
    ("side", "expected"),
    [
        ("edge_width_top", (0, 20, 400, 35)),
        ("edge_width_bottom", (0, 560, 400, 570)),
        ("edge_long_left", (10, 0, 30, 600)),
        ("edge_long_right", (340, 0, 360, 600)),
    ],
)
def test_regular_strip_on_each_side(side, expected):
    offset, width = (2, 1.5) if side == "edge_width_top" else (
        (3, 1) if side == "edge_width_bottom" else (
            (1, 2) if side == "edge_long_left" else (4, 2)
        )
    )
    box = _bbox(liner_strip_polygon_mm(_regular(), side, offset, width))
    assert box == pytest.approx(expected)


def test_regular_path_matches_and_rejects_offset_width_side_and_line():
    piece = _regular()
    strip = liner_strip_polygon_mm(piece, "edge_width_top", 2, 1.5)
    assert compare_liner_path(strip, piece, "edge_width_top", 2, 1.5).ok

    shifted = [(x, y + 10) for x, y in strip]
    offset = compare_liner_path(shifted, piece, "edge_width_top", 2, 1.5)
    assert offset.code == LINER_OFFSET_MISMATCH
    assert offset.expected == "2.000"
    assert offset.measured == "3.000"

    wider = liner_strip_polygon_mm(piece, "edge_width_top", 2, 3)
    width = compare_liner_path(wider, piece, "edge_width_top", 2, 1.5)
    assert width.code == LINER_WIDTH_MISMATCH
    assert width.expected == "1.500"
    assert width.measured == "3.000"

    bottom = liner_strip_polygon_mm(piece, "edge_width_bottom", 2, 1.5)
    side = compare_liner_path(bottom, piece, "edge_width_top", 2, 1.5)
    assert side.code == LINER_SIDE_MISMATCH
    assert side.expected == "edge_width_top"
    assert side.measured == "edge_width_bottom"

    line = [(0, 27.5), (400, 27.5)]
    missing_width = compare_liner_path(line, piece, "edge_width_top", 2, 1.5)
    assert missing_width.code == LINER_WIDTH_NOT_MEASURABLE

    short = [(point[0], point[1]) for point in strip if point[0] <= 100]
    shape = compare_liner_path(short, piece, "edge_width_top", 2, 1.5)
    assert shape.code == LINER_SHAPE_MISMATCH


@pytest.mark.parametrize("position", ["Top Right", "Top Left", "Bottom Right", "Bottom Left"])
def test_clipped_break_and_outer_sides(position):
    piece = _clipped(position)
    assert set(available_liner_sides(piece.piece_type)) == {
        "edge_width_top",
        "edge_width_bottom",
        "edge_long_left",
        "edge_long_right",
        "edge_break",
        "edge_break_only",
    }
    for side in available_liner_sides(piece.piece_type):
        assert validation_code(piece, side, 1, 0.8) == ""
        strip = liner_strip_polygon_mm(piece, side, 1, 0.8)
        assert compare_liner_path(strip, piece, side, 1, 0.8).ok


@pytest.mark.parametrize("position", ["Top Right", "Top Left", "Bottom Right", "Bottom Left"])
def test_l_notch_sides(position):
    piece = _l_piece(position)
    assert "edge_break_only" not in available_liner_sides(piece.piece_type)
    assert "edge_break" in available_liner_sides(piece.piece_type)
    for side in available_liner_sides(piece.piece_type):
        strip = liner_strip_polygon_mm(piece, side, 1, 0.8)
        assert compare_liner_path(strip, piece, side, 1, 0.8).ok
    assert validation_code(piece, "edge_break_only", 1, 0.8) == "side_unavailable"


def test_rotation_and_mirror_round_trip():
    piece = _regular()
    strip = liner_strip_polygon_mm(piece, "edge_width_top", 2, 1.5)
    width, height = 400.0, 600.0
    placed = [
        transform_point(point, mirrored=True, quarter_turns=1, width=width, height=height)
        for point in strip
    ]
    restored = canonical_path(
        placed,
        mirrored=True,
        quarter_turns=1,
        width_mm=width,
        height_mm=height,
    )
    for original, recovered in zip(strip, restored):
        assert recovered == pytest.approx(original)
    measurement = compare_liner_path(restored, piece, "edge_width_top", 2, 1.5)
    assert measurement.ok


def test_plan_pieces_keep_one_liner_spec_without_touching_edges():
    from almdina_erp.almdina_erp.domain.cutting.primitives import (
        expand_piece_groups,
        make_placed_piece,
    )

    rows = expand_piece_groups([
        {
            "width_cm": 40,
            "length_cm": 60,
            "qty": 1,
            "piece_type": "Regular",
            "extra_liner": 1,
            "liner_reference_side": "edge_width_top",
            "liner_offset_cm": 2,
            "liner_width_cm": 1.5,
            "edge_width_top": 1,
            "edge_break": 0,
        }
    ])
    assert rows[0]["liner_reference_side"] == "edge_width_top"
    assert rows[0]["edge_width_top"] == 1
    assert rows[0]["edge_break"] == 0
    placed = make_placed_piece(rows[0], 0, 0, 40, 60, False)
    assert placed["liner_offset_cm"] == 2
    assert placed["liner_width_cm"] == 1.5
    assert placed["edge_width_top"] == 1


def _round_points(points):
    return [(round(x, 3), round(y, 3)) for x, y in points]


def test_skewed_band_is_rejected_when_min_and_max_still_match():
    piece = _regular()
    skewed = [(20, 20), (380, 20), (400, 35), (0, 35)]
    measurement = compare_liner_path(skewed, piece, "edge_width_top", 2, 1.5)
    assert measurement.code == LINER_SHAPE_MISMATCH
    assert not measurement.ok


def test_start_shift_reversal_and_collinear_points_still_match():
    piece = _regular()
    strip = liner_strip_polygon_mm(piece, "edge_width_top", 2, 1.5)
    shifted = strip[1:] + strip[:1]
    assert compare_liner_path(shifted, piece, "edge_width_top", 2, 1.5).ok
    assert compare_liner_path(list(reversed(strip)), piece, "edge_width_top", 2, 1.5).ok
    midpoint = ((strip[0][0] + strip[1][0]) / 2, (strip[0][1] + strip[1][1]) / 2)
    with_extra = [strip[0], midpoint, *strip[1:]]
    assert compare_liner_path(with_extra, piece, "edge_width_top", 2, 1.5).ok


def test_l_break_miter_stays_inside_and_keeps_constant_width():
    piece = _l_piece("Top Right")
    assert validation_code(piece, "edge_break", 0, 0.8) == ""
    strip = liner_strip_polygon_mm(piece, "edge_break", 1, 0.8)
    assert _round_points(strip) == [
        (790, 0),
        (790, 310),
        (1000, 310),
        (1000, 318),
        (782, 318),
        (782, 0),
    ]
    assert not has_self_intersection(strip, GEOMETRY_TOLERANCE_MM)
    assert compare_liner_path(strip, piece, "edge_break", 1, 0.8).ok
    clipped = _clipped("Top Right")
    diagonal = liner_strip_polygon_mm(clipped, "edge_break", 1, 0.8)
    assert validation_code(clipped, "edge_break", 1, 0.8) == ""
    assert not has_self_intersection(diagonal, GEOMETRY_TOLERANCE_MM)
    assert compare_liner_path(diagonal, clipped, "edge_break", 1, 0.8).ok


def test_new_blank_liner_is_rejected_and_legacy_special_are_kept():
    assert liner_activation_error(
        enabled=True,
        piece_type="Regular",
        side="",
        offset_cm=0,
        width_cm=0,
        legacy_checkbox_only=False,
    ) == "liner_parameters_required"
    assert liner_activation_error(
        enabled=True,
        piece_type="Regular",
        side="",
        offset_cm=0,
        width_cm=0,
        legacy_checkbox_only=True,
    ) == ""
    assert liner_activation_error(
        enabled=True,
        piece_type="Special",
        side="edge_width_top",
        offset_cm=2,
        width_cm=1.5,
        legacy_checkbox_only=False,
    ) == ""
    assert liner_activation_error(
        enabled=True,
        piece_type="Regular",
        side="edge_width_top",
        offset_cm=0,
        width_cm=1.5,
        legacy_checkbox_only=False,
    ) == ""
    assert validation_code(_regular(), "edge_width_top", 0, 1.5) == ""


def test_l_inner_strap_uses_the_raw_notch_for_the_liner():
    raw_width, raw_length = contour_notch_cm(
        piece_type="L-Shaped Corner",
        finished_width_cm=40,
        finished_length_cm=60,
        notch_width_cm=8,
        notch_length_cm=16,
        position="Top Right",
        side_thickness_mm={"long_right": 3, "width_top": 2, "width_bottom": 1},
        edge_break=True,
        edge_break_thickness_mm=1,
    )
    assert (raw_width, raw_length) == pytest.approx((7.8, 15.9))
    unproven_width, unproven_length = contour_notch_cm(
        piece_type="L-Shaped Corner",
        finished_width_cm=40,
        finished_length_cm=60,
        notch_width_cm=8,
        notch_length_cm=16,
        position="Top Right",
        side_thickness_mm={"long_right": 3, "width_top": 2},
        edge_break=True,
        edge_break_thickness_mm=None,
    )
    assert (unproven_width, unproven_length) == pytest.approx((8, 16))
    raw_piece = LinerPiece("L-Shaped Corner", 40, 60, "Top Right", raw_width, raw_length)
    finished_piece = LinerPiece("L-Shaped Corner", 40, 60, "Top Right", 8, 16)
    strip = liner_strip_polygon_mm(raw_piece, "edge_break", 1, 0.8)
    assert compare_liner_path(strip, raw_piece, "edge_break", 1, 0.8).ok
    assert not compare_liner_path(strip, finished_piece, "edge_break", 1, 0.8).ok


def test_l_edge_break_uses_effective_path_for_input_length():
    # Current LinerPiece carries the raw notch only (no separate nominal pair).
    piece = LinerPiece(
        "L-Shaped Corner", 60, 60, "Top Right", 30.1, 30.1
    )
    _start, effective_length, error = resolved_liner_span_mm(piece, "edge_break", 0, 60.2)
    assert effective_length == pytest.approx(602)
    assert error == ""
    start, length, error = resolved_liner_span_mm(piece, "edge_break", 0, 0)
    assert (start, length) == pytest.approx((0, 602))
    assert error == ""


@pytest.mark.parametrize("position", ["Top Right", "Top Left", "Bottom Right", "Bottom Left"])
def test_l_inner_reference_length_is_orientation_independent(position):
    piece = LinerPiece("L-Shaped Corner", 60, 60, position, 30.1, 30.1)
    _start, effective_length, error = resolved_liner_span_mm(piece, "edge_break", 0, 60.2)
    assert effective_length == pytest.approx(602)
    assert error == ""


def test_cutter_centers_cover_width_without_crossing_it():
    centers = cutter_center_offsets_mm(18, 5)
    assert centers == pytest.approx([2.5, 7.5, 10.5, 15.5])
    assert [right - left for left, right in zip(centers, centers[1:])] == pytest.approx([5, 3, 5])
    radius = 2.5
    for left, right in zip(centers, centers[1:]):
        assert right - left <= 5 + 1e-9
    assert centers[0] - radius == pytest.approx(0)
    assert centers[-1] + radius == pytest.approx(18)
    assert cutter_center_offsets_mm(15, 5) == pytest.approx([2.5, 7.5, 12.5])
    assert cutter_center_offsets_mm(5, 5) == pytest.approx([2.5])
    with pytest.raises(Exception):
        cutter_center_offsets_mm(4, 5)
    with pytest.raises(Exception):
        cutter_center_offsets_mm(18, 0)


def test_cutter_centers_honor_a_smaller_stepover_and_keep_both_width_edges_covered():
    centers = cutter_center_offsets_mm(18, 5, stepover_mm=2)
    assert len(centers) == 8
    assert centers[0] == pytest.approx(2.5)
    assert centers[-1] == pytest.approx(15.5)
    assert max(right - left for left, right in zip(centers, centers[1:])) <= 2 + 1e-9


def test_centerline_follows_the_middle_of_the_strip():
    piece = _regular()
    line = liner_centerline_mm(piece, "edge_width_top", 2, 1.5)
    assert len(line) == 2
    for actual, expected in zip(line, [(0, 27.5), (400, 27.5)], strict=True):
        assert actual == pytest.approx(expected)
    shaped = _l_piece("Top Right")
    bent = liner_centerline_mm(shaped, "edge_break", 0, 1.8)
    assert len(bent) == 3
    assert _has_corner(bent)
    clipped = _clipped("Top Right")
    diagonal = liner_centerline_mm(clipped, "edge_break", 0, 1.8)
    assert any(point[0] != diagonal[0][0] and point[1] != diagonal[0][1] for point in diagonal)


def test_regular_toolpath_extends_by_the_tool_radius():
    piece = _regular()
    path = liner_toolpath_mm(piece, "edge_width_top", 0, 1.8, 5)
    ys = sorted({round(point[1], 3) for point in path})
    assert ys == pytest.approx([2.5, 7.5, 10.5, 15.5])
    xs = [point[0] for point in path]
    assert min(xs) == pytest.approx(-2.5)
    assert max(xs) == pytest.approx(402.5)
    assert compare_liner_path(path, piece, "edge_width_top", 0, 1.8, 5).ok
    short = [(max(point[0], 0), point[1]) for point in path]
    assert compare_liner_path(short, piece, "edge_width_top", 0, 1.8, 5).code == LINER_SHAPE_MISMATCH
    assert not compare_liner_path(path, piece, "edge_width_top", 0, 1.8, None).ok


def test_toolpath_follows_diameter_change_and_corner_breaks():
    piece = _regular()
    narrow = liner_toolpath_mm(piece, "edge_long_left", 0, 1.8, 6)
    assert sorted({round(point[0], 3) for point in narrow}) == pytest.approx([3, 9, 15])
    for side in ("edge_width_top", "edge_width_bottom", "edge_long_left", "edge_long_right"):
        generated = liner_toolpath_mm(piece, side, 1, 1.5, 5)
        assert compare_liner_path(generated, piece, side, 1, 1.5, 5).ok
    shaped = _l_piece("Top Right")
    bent = liner_toolpath_mm(shaped, "edge_break", 1, 0.8, 4)
    assert any(abs(point[0] - 790) < 1 and abs(point[1] - 310) < 20 for point in bent) or any(
        point[0] < 800 and point[1] > 300 for point in bent
    )
    assert compare_liner_path(bent, shaped, "edge_break", 1, 0.8, 4).ok
    clipped = _clipped("Top Right")
    diagonal = liner_toolpath_mm(clipped, "edge_break", 1, 0.8, 4)
    assert compare_liner_path(diagonal, clipped, "edge_break", 1, 0.8, 4).ok
    turned = [
        transform_point(point, mirrored=True, quarter_turns=1, width=400, height=600)
        for point in liner_toolpath_mm(piece, "edge_width_top", 2, 1.5, 5)
    ]
    restored = canonical_path(
        turned,
        mirrored=True,
        quarter_turns=1,
        width_mm=400,
        height_mm=600,
    )
    assert compare_liner_path(restored, piece, "edge_width_top", 2, 1.5, 5).ok


def _has_corner(path):
    for first, middle, last in zip(path, path[1:], path[2:]):
        area = (middle[0] - first[0]) * (last[1] - first[1]) - (middle[1] - first[1]) * (last[0] - first[0])
        if abs(area) > 1:
            return True
    return False


def _edge_distance(point, polygon):
    import math

    best = math.inf
    ring = list(polygon) + [polygon[0]]
    for start, finish in zip(ring, ring[1:]):
        length = math.dist(start, finish) or 1.0
        area = abs(
            (point[0] - start[0]) * (finish[1] - start[1])
            - (point[1] - start[1]) * (finish[0] - start[0])
        )
        best = min(best, area / length)
    return best


def test_l_toolpath_follows_the_bend_and_extends_once():
    assert cutter_center_offsets_mm(12, 5) == pytest.approx([2.5, 7.5, 9.5])
    assert cutter_center_offsets_mm(23, 5) == pytest.approx([2.5, 7.5, 12.5, 15.5, 20.5])
    assert cutter_center_offsets_mm(18, 3)[0] == pytest.approx(1.5)
    assert cutter_center_offsets_mm(18, 6) == pytest.approx([3, 9, 15])
    raw_width, raw_length = contour_notch_cm(
        piece_type="L-Shaped Corner",
        finished_width_cm=40,
        finished_length_cm=60,
        notch_width_cm=8,
        notch_length_cm=16,
        position="Top Right",
        side_thickness_mm={"long_right": 3, "width_top": 2},
        edge_break=True,
        edge_break_thickness_mm=1,
    )
    raw_piece = LinerPiece("L-Shaped Corner", 40, 60, "Top Right", raw_width, raw_length)
    strapped = liner_toolpath_mm(raw_piece, "edge_break", 1, 0.8, 4)
    assert compare_liner_path(strapped, raw_piece, "edge_break", 1, 0.8, 4).ok
    for position in ("Top Right", "Top Left", "Bottom Right", "Bottom Left"):
        piece = _l_piece(position)
        path = liner_toolpath_mm(piece, "edge_break", 0, 1.8, 5)
        polygon = piece_polygon_mm(piece)
        assert len(path) == 12
        assert _has_corner(path)
        assert compare_liner_path(path, piece, "edge_break", 0, 1.8, 5).ok
        for end in (path[0], path[-1]):
            assert not point_in_polygon(end, polygon, tolerance=GEOMETRY_TOLERANCE_MM)
            assert _edge_distance(end, polygon) == pytest.approx(2.5, abs=0.05)


def test_partial_liner_uses_a_flat_end_and_keeps_the_full_edge():
    piece = LinerPiece("Regular", 50, 50)
    center = liner_centerline_mm(piece, "edge_long_right", 10, 1.8, 10, 30)
    assert len(center) == 2
    for actual, expected in zip(center, [(391.0, 100.0), (391.0, 400.0)], strict=True):
        assert actual == pytest.approx(expected)
    path = liner_toolpath_mm(piece, "edge_long_right", 10, 1.8, 5, 10, 30)
    assert min(point[1] for point in path) == pytest.approx(102.5)
    assert max(point[1] for point in path) == pytest.approx(397.5)
    assert compare_liner_path(path, piece, "edge_long_right", 10, 1.8, 5, 10, 30).ok
    assert not compare_liner_path(path, piece, "edge_long_right", 10, 1.8, 5, 10, 20).ok
    assert not compare_liner_path(path, piece, "edge_long_right", 10, 1.8, 5, 12, 30).ok
    full = liner_toolpath_mm(piece, "edge_long_right", 10, 1.8, 5, 0, 0)
    assert min(point[1] for point in full) == pytest.approx(-2.5)
    assert max(point[1] for point in full) == pytest.approx(502.5)
    with pytest.raises(LinerGeometryError) as too_short:
        liner_toolpath_mm(piece, "edge_long_right", 10, 1.8, 5, 10, 0.3)
    assert too_short.value.code == "liner_flat_end_unmachinable"
    with pytest.raises(LinerGeometryError) as one_pass:
        liner_toolpath_mm(piece, "edge_long_right", 0, 0.5, 5, 10, 20)
    assert one_pass.value.code == "liner_flat_end_unmachinable"
    horizontal = liner_toolpath_mm(piece, "edge_width_top", 2, 1.8, 5, 5, 20)
    assert min(point[0] for point in horizontal) == pytest.approx(52.5)
    assert max(point[0] for point in horizontal) == pytest.approx(247.5)
    stops_inside = liner_toolpath_mm(piece, "edge_long_left", 0, 1.8, 5, 0, 20)
    assert min(point[1] for point in stops_inside) == pytest.approx(-2.5)
    assert max(point[1] for point in stops_inside) == pytest.approx(197.5)
    starts_inside = liner_toolpath_mm(piece, "edge_long_left", 0, 1.8, 5, 15, 35)
    assert min(point[1] for point in starts_inside) == pytest.approx(152.5)
    assert max(point[1] for point in starts_inside) == pytest.approx(502.5)


def test_partial_liner_follows_a_diagonal_and_an_l_before_the_bend():
    clipped = _clipped()
    diagonal = liner_toolpath_mm(clipped, "edge_break", 0, 1.8, 5, 2, 8)
    assert compare_liner_path(diagonal, clipped, "edge_break", 0, 1.8, 5, 2, 8).ok
    shaped = _l_piece()
    bent = liner_toolpath_mm(shaped, "edge_break", 0, 1.8, 5, 2, 8)
    assert compare_liner_path(bent, shaped, "edge_break", 0, 1.8, 5, 2, 8).ok
    with pytest.raises(LinerGeometryError) as on_corner:
        liner_toolpath_mm(shaped, "edge_break", 0, 1.8, 5, 0, 30)
    assert on_corner.value.code == "liner_span_on_corner"


def test_full_break_toolpath_covers_the_miter_and_a_gap_does_not():
    piece = LinerPiece("Clipped Corner", 84, 63, "Top Right", 54, 23)
    path = liner_toolpath_mm(piece, "edge_break", 10, 1.5, 3)
    assert compare_liner_path(path, piece, "edge_break", 10, 1.5, 3).ok
    assert compare_liner_path(path, piece, "edge_break", 10, 1.5, None).reason_code == (
        "path_does_not_follow_edge"
    )
    gapped = path[:7] + path[-7:]
    assert compare_liner_path(gapped, piece, "edge_break", 10, 1.5, 3).reason_code == (
        "coverage_gap"
    )


def test_changing_offset_and_width_moves_the_band():
    piece = _regular()
    first = _bbox(liner_strip_polygon_mm(piece, "edge_long_left", 2, 1))
    second = _bbox(liner_strip_polygon_mm(piece, "edge_long_left", 5, 3))
    assert first[0] == pytest.approx(20)
    assert second[0] == pytest.approx(50)
    assert second[2] - second[0] == pytest.approx(30)


def _straight_span(path, axis):
    best = 0.0
    run = [path[0]]
    for previous, point in zip(path, path[1:]):
        same = abs(point[axis] - previous[axis]) <= 0.05
        if same:
            run.append(point)
            continue
        if len(run) >= 2:
            best = max(best, abs(run[-1][1 - axis] - run[0][1 - axis]))
        run = [point]
    if len(run) >= 2:
        best = max(best, abs(run[-1][1 - axis] - run[0][1 - axis]))
    return best


def test_cut_path_closes_a_full_edge_and_an_internal_end_closes_itself():
    piece = _regular()
    full = liner_toolpath_mm(piece, "edge_width_top", 0, 1.8, 5)
    assert min(point[0] for point in full) == pytest.approx(-2.5)
    assert max(point[0] for point in full) == pytest.approx(402.5)
    assert compare_liner_path(full, piece, "edge_width_top", 0, 1.8, 5).ok
    stopped_on_the_edge = [(min(400, max(0, point[0])), point[1]) for point in full]
    assert not compare_liner_path(stopped_on_the_edge, piece, "edge_width_top", 0, 1.8, 5).ok

    wide = LinerPiece("Regular", 122, 50)
    board_edge = liner_toolpath_mm(wide, "edge_width_top", 0, 1.8, 5)
    assert min(point[0] for point in board_edge) == pytest.approx(-2.5)
    assert max(point[0] for point in board_edge) == pytest.approx(1222.5)
    assert compare_liner_path(board_edge, wide, "edge_width_top", 0, 1.8, 5).ok

    partial = liner_toolpath_mm(piece, "edge_width_top", 0, 1.8, 5, 5, 20)
    assert _straight_span(partial, 0) == pytest.approx(13)
    assert compare_liner_path(partial, piece, "edge_width_top", 0, 1.8, 5, 5, 20).ok
    without_close = partial[3:]
    assert compare_liner_path(
        without_close, piece, "edge_width_top", 0, 1.8, 5, 5, 20
    ).reason_code == "end_not_closed"

    starts_inside = liner_toolpath_mm(piece, "edge_width_top", 0, 1.8, 5, 5, None)
    assert min(point[0] for point in starts_inside) == pytest.approx(52.5)
    assert max(point[0] for point in starts_inside) == pytest.approx(402.5)
    assert _straight_span(starts_inside, 0) == pytest.approx(13)
    assert compare_liner_path(starts_inside, piece, "edge_width_top", 0, 1.8, 5, 5, None).ok
    ends_inside = liner_toolpath_mm(piece, "edge_width_top", 0, 1.8, 5, 0, 20)
    assert min(point[0] for point in ends_inside) == pytest.approx(-2.5)
    assert max(point[0] for point in ends_inside) == pytest.approx(197.5)
    assert compare_liner_path(ends_inside, piece, "edge_width_top", 0, 1.8, 5, 0, 20).ok

    for shaped in (_clipped("Top Right"), _l_piece("Top Right")):
        generated = liner_toolpath_mm(shaped, "edge_break", 1, 0.8, 4)
        assert compare_liner_path(generated, shaped, "edge_break", 1, 0.8, 4).ok
        internal = liner_toolpath_mm(shaped, "edge_width_bottom", 0, 1.8, 5, 4, 12)
        assert compare_liner_path(internal, shaped, "edge_width_bottom", 0, 1.8, 5, 4, 12).ok
        assert _straight_span(internal, 0) > 10


def test_an_uncut_board_edge_closes_the_liner_and_a_real_cut_does_not():
    board = (0.0, 0.0, 1220.0, 2440.0)
    full = LinerPiece("Regular", 122, 244)
    assert sawn_liner_ends(
        full, "edge_width_top", origin_mm=(0.0, 0.0), mirrored=False, quarter_turns=0, board=board
    ) == (False, False)
    closed = liner_toolpath_mm(
        full, "edge_width_top", 0, 1.8, 5, start_sawn=False, end_sawn=False
    )
    assert min(point[0] for point in closed) == pytest.approx(-2.5)
    assert max(point[0] for point in closed) == pytest.approx(1222.5)
    assert _straight_span(closed, 0) == pytest.approx(13)
    assert compare_liner_path(
        closed, full, "edge_width_top", 0, 1.8, 5, start_sawn=False, end_sawn=False
    ).ok
    extended = liner_toolpath_mm(full, "edge_width_top", 0, 1.8, 5)
    assert compare_liner_path(
        extended, full, "edge_width_top", 0, 1.8, 5, start_sawn=False, end_sawn=False
    ).reason_code == "end_not_closed"

    inside = LinerPiece("Regular", 40, 50)
    assert sawn_liner_ends(
        inside, "edge_width_top", origin_mm=(50.0, 50.0), mirrored=False, quarter_turns=0, board=board
    ) == (True, True)
    assert sawn_liner_ends(
        inside, "edge_width_top", origin_mm=(0.0, 0.0), mirrored=False, quarter_turns=0, board=board
    ) == (False, True)
    mixed = liner_toolpath_mm(
        inside, "edge_width_top", 0, 1.8, 5, start_sawn=False, end_sawn=True
    )
    assert min(point[0] for point in mixed) == pytest.approx(-2.5)
    assert max(point[0] for point in mixed) == pytest.approx(402.5)
    assert _straight_span(mixed, 0) == pytest.approx(13)
    assert compare_liner_path(
        mixed, inside, "edge_width_top", 0, 1.8, 5, start_sawn=False, end_sawn=True
    ).ok

    partial = liner_toolpath_mm(full, "edge_width_top", 0, 1.8, 5, 10, 20, start_sawn=False, end_sawn=False)
    assert min(point[0] for point in partial) == pytest.approx(102.5)
    assert max(point[0] for point in partial) == pytest.approx(297.5)
    assert compare_liner_path(
        partial, full, "edge_width_top", 0, 1.8, 5, 10, 20, start_sawn=False, end_sawn=False
    ).ok

    trim_board = (-10.0, -10.0, 1210.0, 2430.0)
    assert sawn_liner_ends(
        full, "edge_width_top", origin_mm=(0.0, 0.0), mirrored=False, quarter_turns=0, board=trim_board
    ) == (True, True)
    assert sawn_liner_ends(
        inside, "edge_width_top", origin_mm=(0.0, 0.0), mirrored=False, quarter_turns=0, board=board
    )[1] is True
    assert sawn_liner_ends(
        inside, "edge_width_top", origin_mm=(405.0, 0.0), mirrored=False, quarter_turns=0, board=board
    ) == (True, True)

    clipped_start, clipped_end = sawn_liner_ends(
        _clipped("Top Right"),
        "edge_width_top",
        origin_mm=(0.0, 0.0),
        mirrored=False,
        quarter_turns=0,
        board=board,
    )
    assert clipped_start is False
    assert clipped_end is True
    break_start, break_end = sawn_liner_ends(
        _l_piece("Top Right"),
        "edge_break",
        origin_mm=(0.0, 0.0),
        mirrored=False,
        quarter_turns=0,
        board=board,
    )
    assert break_start is False
    assert break_end is True


def test_obstacle_polygon_uses_placement_box_for_regular_doors():
    from almdina_erp.almdina_erp.domain.cutting.liner_geometry import (
        extension_conflict,
        obstacle_polygon_mm,
        placed_polygon_mm,
    )

    mismatched = {
        "piece_type": "Regular",
        "x": 0,
        "y": 0,
        "w": 40,
        "h": 50,
        "width_cm": 50,
        "length_cm": 40,
        "rotated": 0,
    }
    assert obstacle_polygon_mm(mismatched) == [
        (0.0, 0.0),
        (400.0, 0.0),
        (400.0, 500.0),
        (0.0, 500.0),
    ]
    assert placed_polygon_mm(mismatched)[1][0] == pytest.approx(500.0)
    path = [(407.5, 0.0), (407.5, 500.0)]
    assert extension_conflict(path, 5.0, None, [{"polygon": obstacle_polygon_mm(mismatched)}]) == ""
    assert (
        extension_conflict(path, 5.0, None, [{"polygon": placed_polygon_mm(mismatched)}])
        == "liner_extension_hits_piece"
    )


def test_real_snapshot_nested_glass_hole_is_not_solid_liner_obstacle():
    fixture_path = Path(__file__).parent / "fixtures" / "liner_extension_nested_glass_snapshot.json"
    snapshot = json.loads(fixture_path.read_text(encoding="utf-8"))
    pieces = snapshot["sheets"][0]["pieces"]
    glass = next(piece for piece in pieces if piece["label"] == "1.1")
    door_five = next(piece for piece in pieces if piece["label"] == "5.1")
    liner = LinerPiece(
        door_five["piece_type"],
        door_five["original_w"],
        door_five["original_h"],
        door_five["clipped_corner_position"],
        door_five["clipped_corner_width_cm"],
        door_five["clipped_corner_length_cm"],
    )
    origin = (door_five["x"] * 10.0, door_five["y"] * 10.0)
    trim_x = snapshot["applied_trim_width_cm"] * 10.0
    trim_y = snapshot["applied_trim_length_cm"] * 10.0
    board = (
        -trim_x,
        -trim_y,
        snapshot["full_board_width_cm"] * 10.0 - trim_x,
        snapshot["full_board_length_cm"] * 10.0 - trim_y,
    )
    start_sawn, end_sawn = sawn_liner_ends(
        liner,
        door_five["liner_reference_side"],
        origin_mm=origin,
        mirrored=False,
        quarter_turns=0,
        board=board,
    )
    local_path = liner_toolpath_mm(
        liner,
        door_five["liner_reference_side"],
        door_five["liner_offset_cm"],
        door_five["liner_width_cm"],
        snapshot["kerf_cm"] * 10.0,
        door_five["liner_start_cm"],
        door_five["liner_length_cm"],
        start_sawn=start_sawn,
        end_sawn=end_sawn,
    )
    path = [(x + origin[0], y + origin[1]) for x, y in local_path]
    expected_path = [
        (80.5, 492.5), (80.5, 1075.5), (663.5, 1075.5), (663.5, 1078.5),
        (77.5, 1078.5), (77.5, 492.5), (74.5, 492.5), (74.5, 1081.5),
        (663.5, 1081.5), (663.5, 1084.5), (71.5, 1084.5), (71.5, 492.5),
        (68.5, 492.5), (68.5, 1087.5), (663.5, 1087.5), (663.5, 1090.5),
        (65.5, 1090.5), (65.5, 492.5),
    ]
    assert len(path) == len(expected_path)
    for actual, expected in zip(path, expected_path):
        assert actual == pytest.approx(expected)

    obstacle = obstacle_geometry_mm(glass)
    assert obstacle["source"] == "placement_with_glass_hole"
    expected_hole = [(59.0, 491.0), (939.0, 491.0), (939.0, 2371.0), (59.0, 2371.0)]
    for actual, expected in zip(obstacle["holes"][0], expected_hole):
        assert actual == pytest.approx(expected)
    legacy = extension_conflict_details(
        path,
        3.0,
        board,
        [{"polygon": obstacle["outer"], "diagnostic": {"label": "1.1"}}],
    )
    assert legacy is not None
    assert legacy["obstacle"] == {"label": "1.1"}
    assert legacy["reject_condition"] == "endpoint_in_material"
    assert legacy["segment_index"] == 0
    assert legacy["minimum_distance_mm"] == pytest.approx(60.5)
    assert legacy["cutter_radius_mm"] == pytest.approx(1.5)

    hole_clearance = min(
        segment_distance(segment, edge)
        for segment in zip(path, path[1:])
        for edge in polygon_segments(obstacle["holes"][0])
    )
    assert hole_clearance == pytest.approx(1.5)
    obstacles = []
    for piece in pieces:
        if piece["label"] == "5.1":
            continue
        material = obstacle_geometry_mm(piece)
        obstacles.append({"outer": material["outer"], "holes": material["holes"]})
    assert extension_conflict(path, 3.0, board, obstacles) == ""


def test_previously_exported_board_edge_liner_still_matches():
    full = LinerPiece("Regular", 122, 244)
    legacy = liner_toolpath_mm(
        full,
        "edge_width_top",
        0,
        1.8,
        5,
        start_sawn=False,
        end_sawn=False,
        flat_contour=True,
    )
    assert min(point[0] for point in legacy) == pytest.approx(2.5)
    assert max(point[0] for point in legacy) == pytest.approx(1217.5)
    assert compare_liner_path(
        legacy, full, "edge_width_top", 0, 1.8, 5, start_sawn=False, end_sawn=False
    ).ok


def test_center_recessed_handle_uses_existing_fields_and_door_center():
    door = LinerPiece("Regular", 60, 80)
    placed = center_recessed_handle(door, "", 3.8, 32.9)
    assert placed.ok
    assert placed.side == "edge_width_top"
    assert placed.start_cm == pytest.approx(13.55)
    assert placed.offset_cm == pytest.approx(38.1)
    line = liner_centerline_mm(door, placed.side, placed.offset_cm, 3.8, placed.start_cm, 32.9)
    midpoint = ((line[0][0] + line[-1][0]) / 2, (line[0][1] + line[-1][1]) / 2)
    assert midpoint[0] == pytest.approx(300)
    assert midpoint[1] == pytest.approx(400)

    vertical = center_recessed_handle(door, "edge_long_right", 3.8, 32.9)
    assert vertical.ok
    assert vertical.side == "edge_long_right"
    assert vertical.start_cm == pytest.approx(23.55)
    assert vertical.offset_cm == pytest.approx(28.1)
    vertical_line = liner_centerline_mm(
        door, vertical.side, vertical.offset_cm, 3.8, vertical.start_cm, 32.9
    )
    vertical_mid = (
        (vertical_line[0][0] + vertical_line[-1][0]) / 2,
        (vertical_line[0][1] + vertical_line[-1][1]) / 2,
    )
    assert vertical_mid == pytest.approx((300, 400))

    fractional = center_recessed_handle(door, "edge_width_bottom", 3.7, 10.3)
    assert fractional.ok
    assert fractional.start_cm == pytest.approx(24.85)
    assert fractional.offset_cm == pytest.approx(38.15)

    too_long = center_recessed_handle(LinerPiece("Regular", 30, 80), "edge_width_top", 3.8, 32.9)
    assert not too_long.ok
    assert too_long.code == "length_exceeds_door_width"
    assert too_long.start_cm == 0
    assert too_long.offset_cm == 0
    for piece_type in ("L-Shaped Corner", "Clipped Corner", "Glass", "Special"):
        rejected = center_recessed_handle(LinerPiece(piece_type, 60, 80), "edge_long_left", 3.8, 32.9)
        assert rejected.ok is False
        assert rejected.code == "unsupported_piece_type"


def _spec(side: str, offset_cm: float = 2, start_cm: float = 0, length_cm: float = 0):
    return {
        "side": side,
        "offset_cm": offset_cm,
        "start_cm": start_cm,
        "length_cm": length_cm,
    }


def test_single_liner_merged_path_matches_historical_toolpath():
    piece = _regular()
    spec = _spec("edge_width_top")
    merged = merged_liner_toolpaths_mm(piece, [spec], 1.5, 5)
    historical = liner_toolpath_mm(piece, "edge_width_top", 2, 1.5, 5, 0, 0)
    assert merged == [historical]
    assert compare_liner_set_paths(merged, piece, [spec], 1.5, 5).ok


def test_parallel_liners_stay_separate_and_identical_liners_do_not_repeat():
    piece = _regular()
    parallel = [_spec("edge_width_top", 2), _spec("edge_width_top", 8)]
    paths = merged_liner_toolpaths_mm(piece, parallel, 1.5, 5)
    assert len(paths) == 2
    assert compare_liner_set_paths(paths, piece, parallel, 1.5, 5).ok

    identical = [_spec("edge_width_top", 2), _spec("edge_width_top", 2)]
    same = merged_liner_toolpaths_mm(piece, identical, 1.5, 5)
    assert len(same) == 1
    assert same[0] == liner_toolpath_mm(piece, "edge_width_top", 2, 1.5, 5, 0, 0)
    assert compare_liner_set_paths(same, piece, identical, 1.5, 5).ok


def test_l_t_plus_and_three_liner_unions_cover_connected_mill_regions():
    piece = _regular()
    width = 1.5
    diameter = 5
    ell = [_spec("edge_width_top", 2), _spec("edge_long_left", 2)]
    tee = [_spec("edge_width_top", 2), _spec("edge_long_left", 18, 0, 25)]
    plus = [_spec("edge_width_top", 20), _spec("edge_long_left", 18)]
    three = [_spec("edge_width_top", 2), _spec("edge_long_left", 2), _spec("edge_width_bottom", 2)]
    for specs in (ell, tee, plus, three):
        regions = [
            liner_region_polygon_mm(piece, spec["side"], spec["offset_cm"], width, spec["start_cm"], spec["length_cm"])
            for spec in specs
        ]
        assert mill_regions_connected(regions[0], regions[1])
        paths = merged_liner_toolpaths_mm(piece, specs, width, diameter)
        solo = [
            liner_toolpath_mm(
                piece, spec["side"], spec["offset_cm"], width, diameter, spec["start_cm"], spec["length_cm"]
            )
            for spec in specs
        ]
        assert 1 <= len(paths) <= len(specs)
        assert mill_regions_connected(regions[0], regions[1])
        assert compare_liner_set_paths(paths, piece, specs, width, diameter).ok
        assert compare_liner_set_paths([], piece, specs, width, diameter).ok is False


def test_partial_overlap_and_internal_span_do_not_repeat_mill_area():
    piece = _regular()
    width = 1.5
    diameter = 5
    overlapping = [
        _spec("edge_width_top", 2, 0, 25),
        _spec("edge_width_top", 2, 15, 25),
    ]
    internal = [_spec("edge_long_left", 4, 8, 20)]
    overlap_paths = merged_liner_toolpaths_mm(piece, overlapping, width, diameter)
    assert 1 <= len(overlap_paths) <= 2
    assert compare_liner_set_paths(overlap_paths, piece, overlapping, width, diameter).ok
    internal_paths = merged_liner_toolpaths_mm(piece, internal, width, diameter)
    historical = liner_toolpath_mm(piece, "edge_long_left", 4, width, diameter, 8, 20)
    assert internal_paths == [historical]
    extra = overlap_paths + [liner_toolpath_mm(piece, "edge_width_bottom", 2, width, diameter, 0, 0)]
    assert compare_liner_set_paths(extra, piece, overlapping, width, diameter).ok is False


def _proper_crossings(path):
    def side(start, end, point):
        return (end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0])

    segments = list(zip(path, path[1:]))
    hits = 0
    for index, (first_start, first_end) in enumerate(segments):
        for second_start, second_end in segments[index + 2 :]:
            if (
                side(first_start, first_end, second_start) * side(first_start, first_end, second_end) < -1e-6
                and side(second_start, second_end, first_start) * side(second_start, second_end, first_end) < -1e-6
            ):
                hits += 1
    return hits


def _overlapping_runs(path):
    def collinear(start, end, point):
        area = abs((end[0] - start[0]) * (point[1] - start[1]) - (end[1] - start[1]) * (point[0] - start[0]))
        return area <= GEOMETRY_TOLERANCE_MM * max(math.dist(start, point), 1.0)

    segments = [(start, end) for start, end in zip(path, path[1:]) if math.dist(start, end) > 1e-6]
    hits = 0
    for index, (first_start, first_end) in enumerate(segments):
        length = math.dist(first_start, first_end)
        axis = ((first_end[0] - first_start[0]) / length, (first_end[1] - first_start[1]) / length)
        for second_start, second_end in segments[index + 1 :]:
            if not (collinear(first_start, first_end, second_start) and collinear(first_start, first_end, second_end)):
                continue
            def projected(point, origin=first_start, direction=axis):
                return (point[0] - origin[0]) * direction[0] + (point[1] - origin[1]) * direction[1]
            low, high = sorted((projected(second_start), projected(second_end)))
            if min(high, length) - max(low, 0.0) > GEOMETRY_TOLERANCE_MM:
                hits += 1
    return hits


def _corner_pair(first, second, offset=2):
    return [_spec(first, offset), _spec(second, offset)]


@pytest.mark.parametrize(
    ("sides", "corner"),
    [
        (("edge_width_top", "edge_long_left"), (22.5, 22.5)),
        (("edge_width_top", "edge_long_right"), (377.5, 22.5)),
        (("edge_width_bottom", "edge_long_left"), (22.5, 577.5)),
        (("edge_width_bottom", "edge_long_right"), (377.5, 577.5)),
    ],
)
def test_connected_liners_follow_one_mitered_l_at_every_corner(sides, corner):
    piece = _regular()
    specs = _corner_pair(*sides)
    paths = merged_liner_toolpaths_mm(piece, specs, 1.5, 5)
    reversed_paths = merged_liner_toolpaths_mm(piece, list(reversed(specs)), 1.5, 5)
    assert len(paths) == 1
    assert paths[0] == reversed_paths[0]
    assert _proper_crossings(paths[0]) == 0
    assert _overlapping_runs(paths[0]) == 0
    assert any(math.dist(point, corner) <= 1e-6 for point in paths[0])
    rings = merged_liner_region_polygons_mm(piece, specs, 1.5)
    assert len(rings) == 1
    assert len(rings[0]) == 6
    assert not has_self_intersection(rings[0], GEOMETRY_TOLERANCE_MM)
    assert point_in_polygon(corner, rings[0])
    assert point_to_polygon_distance(corner, rings[0]) > 1.0
    if sides == ("edge_width_top", "edge_long_left"):
        def _inside_overlap(point):
            return point[0] <= 35.0 + 1e-6 and point[1] <= 35.0 + 1e-6

        def _on_outer(point):
            return abs(point[0] - 20.0) <= 1e-6 or abs(point[1] - 20.0) <= 1e-6

        edges = list(zip(rings[0], rings[0][1:] + rings[0][:1]))
        assert not any(
            _inside_overlap(start) and _inside_overlap(end) and not (_on_outer(start) and _on_outer(end))
            for start, end in edges
        )
    assert compare_liner_set_paths(paths, piece, specs, 1.5, 5).ok


def test_rotated_connected_liner_keeps_the_same_corner_geometry():
    piece = _regular()
    specs = _corner_pair("edge_width_top", "edge_long_left")
    path = merged_liner_toolpaths_mm(piece, specs, 1.5, 5)[0]
    turned = [
        transform_point(point, mirrored=False, quarter_turns=1, width=400, height=600)
        for point in path
    ]
    restored = canonical_path(turned, mirrored=False, quarter_turns=1, width_mm=400, height_mm=600)
    assert len(restored) == len(path)
    for actual, expected in zip(restored, path, strict=True):
        assert actual == pytest.approx(expected)
    assert _proper_crossings(turned) == 0
    assert _overlapping_runs(turned) == 0


@pytest.mark.parametrize("diameter", [4, 6, 8, 10])
def test_connected_liner_corner_follows_the_actual_cutter_diameter(diameter):
    piece = _regular()
    specs = _corner_pair("edge_width_top", "edge_long_left")
    path = merged_liner_toolpaths_mm(piece, specs, 1.8, diameter)[0]
    assert _proper_crossings(path) == 0
    assert _overlapping_runs(path) == 0
    bends = [
        point for point in path
        if abs(point[0] - point[1]) <= 1e-6 and 20 < point[0] < 38
    ]
    assert bends
    assert {round(point[0], 3) for point in bends} == {
        round(20 + center, 3) for center in cutter_center_offsets_mm(18, diameter)
    }


PARTIAL_L_PATH = [
    (22.5, 602.5),
    (22.5, 22.5),
    (402.5, 22.5),
    (402.5, 27.5),
    (27.5, 27.5),
    (27.5, 602.5),
    (32.5, 602.5),
    (32.5, 32.5),
    (402.5, 32.5),
]
PARTIAL_L_RING = [
    (20.0, 600.0),
    (20.0, 20.0),
    (400.0, 20.0),
    (400.0, 35.0),
    (35.0, 35.0),
    (35.0, 600.0),
]


def test_partial_start_liners_machine_parallel_connected_l_passes():
    """Regression: offset 20 mm and start 20 mm still form one L band."""

    piece = _regular()
    specs = [_spec("edge_width_top", 2, 2, 0), _spec("edge_long_left", 2, 2, 0)]
    paths = merged_liner_toolpaths_mm(piece, specs, 1.5, 5)
    assert paths == [PARTIAL_L_PATH]
    assert merged_liner_toolpaths_mm(piece, list(reversed(specs)), 1.5, 5) == paths
    assert _proper_crossings(paths[0]) == 0
    assert _overlapping_runs(paths[0]) == 0
    miters = {(22.5, 22.5), (27.5, 27.5), (32.5, 32.5)}
    assert miters <= set(paths[0])
    rings = merged_liner_region_polygons_mm(piece, specs, 1.5)
    assert rings == [PARTIAL_L_RING]
    assert not has_self_intersection(rings[0], GEOMETRY_TOLERANCE_MM)
    assert point_in_polygon((27.5, 27.5), rings[0])
    assert point_to_polygon_distance((27.5, 27.5), rings[0]) > 1.0


@pytest.mark.parametrize(
    ("specs", "miter"),
    [
        ([_spec("edge_width_top", 2, 2, 0), _spec("edge_long_left", 2, 2, 0)], (22.5, 22.5)),
        ([_spec("edge_width_top", 2, 0, 38), _spec("edge_long_right", 2, 2, 0)], (377.5, 22.5)),
        ([_spec("edge_width_bottom", 2, 2, 0), _spec("edge_long_left", 2, 0, 58)], (22.5, 577.5)),
        ([_spec("edge_width_bottom", 2, 0, 38), _spec("edge_long_right", 2, 0, 58)], (377.5, 577.5)),
    ],
)
def test_partial_spans_form_an_l_at_every_corner(specs, miter):
    piece = _regular()
    paths = merged_liner_toolpaths_mm(piece, specs, 1.5, 5)
    assert len(paths) == 1
    assert paths[0] == merged_liner_toolpaths_mm(piece, list(reversed(specs)), 1.5, 5)[0]
    assert _proper_crossings(paths[0]) == 0
    assert _overlapping_runs(paths[0]) == 0
    assert any(math.dist(point, miter) <= 1e-6 for point in paths[0])
    rings = merged_liner_region_polygons_mm(piece, specs, 1.5)
    assert len(rings) == 1
    assert len(rings[0]) == 6
    assert not has_self_intersection(rings[0], GEOMETRY_TOLERANCE_MM)


def test_unequal_offsets_join_only_when_the_bands_form_an_l():
    piece = _regular()
    joined = [
        _spec("edge_width_top", 2, 4, 0),
        _spec("edge_long_left", 4, 2, 0),
    ]
    path = merged_liner_toolpaths_mm(piece, joined, 1.5, 5)[0]
    assert {(42.5, 22.5), (47.5, 27.5), (52.5, 32.5)} <= set(path)
    assert _proper_crossings(path) == 0
    assert len(merged_liner_region_polygons_mm(piece, joined, 1.5)) == 1
    tee = [_spec("edge_width_top", 2), _spec("edge_long_left", 18, 0, 25)]
    plus = [_spec("edge_width_top", 20), _spec("edge_long_left", 18)]
    assert len(merged_liner_toolpaths_mm(piece, tee, 1.5, 5)) == 2
    assert len(merged_liner_toolpaths_mm(piece, plus, 1.5, 5)) == 2


def test_liner_as_wide_as_the_cutter_is_one_connected_l():
    piece = _regular()
    specs = [_spec("edge_width_top", 2, 2, 0), _spec("edge_long_left", 2, 2, 0)]
    assert merged_liner_toolpaths_mm(piece, specs, 1.5, 15) == [[
        (27.5, 607.5),
        (27.5, 27.5),
        (407.5, 27.5),
    ]]


def test_adjacent_liners_that_do_not_meet_stay_separate():
    piece = _regular()
    specs = [_spec("edge_width_top", 2, 8, 0), _spec("edge_long_left", 2, 8, 0)]
    paths = merged_liner_toolpaths_mm(piece, specs, 1.5, 5)
    assert len(paths) == 2
    assert paths[0] == liner_toolpath_mm(piece, "edge_width_top", 2, 1.5, 5, 8, 0)
    assert paths[1] == liner_toolpath_mm(piece, "edge_long_left", 2, 1.5, 5, 8, 0)
    rings = merged_liner_region_polygons_mm(piece, specs, 1.5)
    assert len(rings) == 2


def test_existing_l_door_break_liner_is_unchanged_by_corner_joining():
    piece = _l_piece("Top Right")
    alone = [_spec("edge_break", 1)]
    assert merged_liner_toolpaths_mm(piece, alone, 0.8, 4) == [
        liner_toolpath_mm(piece, "edge_break", 1, 0.8, 4)
    ]
    separated = [_spec("edge_width_top", 1), _spec("edge_long_right", 1)]
    paths = merged_liner_toolpaths_mm(piece, separated, 0.8, 4)
    assert len(paths) == 2
    assert _proper_crossings(paths[0]) == 0
    assert _proper_crossings(paths[1]) == 0


def _path_length(path):
    return sum(math.dist(start, end) for start, end in zip(path, path[1:]))


def _policy_piece(*, width, length=80.0, liner_length=0.0, start=0.0, kind="liner"):
    prefix = {
        "liner": "liner",
        "back_groove": "back_groove",
        "recessed_handle_cutout": "recessed_handle",
    }[kind]
    enabled = {
        "liner": "extra_liner",
        "back_groove": "extra_back_groove",
        "recessed_handle_cutout": "extra_recessed_handle_cutout",
    }[kind]
    return {
        "piece_type": "Regular",
        "source_piece_no": 3,
        "width_cm": width,
        "length_cm": length,
        "final_width_cm": 50.0,
        "final_length_cm": length,
        "cut_width_cm": 48.8,
        "cut_length_cm": length,
        enabled: 1,
        f"{prefix}_reference_side": "edge_width_top",
        f"{prefix}_offset_cm": 2,
        f"{prefix}_width_cm": 4 if kind == "liner" else 2,
        f"{prefix}_start_cm": start,
        f"{prefix}_length_cm": liner_length,
    }


def test_automatic_liner_follows_policy_cut_and_ignores_a_stale_cut():
    deducted = _policy_piece(width=48.8, liner_length=0)
    full = _policy_piece(width=50, liner_length=0)
    assert manufacturing_span_issues(deducted, deduct_edge_thickness=True) == []
    assert manufacturing_span_issues(full, deduct_edge_thickness=False) == []
    deducted_host = manufacturing_host_piece(deducted, deduct_edge_thickness=True)
    full_host = manufacturing_host_piece(full, deduct_edge_thickness=False)
    assert deducted_host.width_cm == pytest.approx(48.8)
    assert full_host.width_cm == pytest.approx(50)
    assert resolved_liner_span_mm(deducted_host, "edge_width_top", 5, 0)[1] == pytest.approx(438)
    assert resolved_liner_span_mm(full_host, "edge_width_top", 5, 0)[1] == pytest.approx(450)
    assert _path_length(liner_centerline_mm(deducted_host, "edge_width_top", 2, 4, 0, 0)) == pytest.approx(488)
    assert _path_length(liner_centerline_mm(full_host, "edge_width_top", 2, 4, 0, 0)) == pytest.approx(500)
    again = manufacturing_host_piece(full, deduct_edge_thickness=False)
    assert again.width_cm == pytest.approx(full_host.width_cm)


def test_manual_liner_is_kept_until_it_no_longer_fits_the_policy_cut():
    manual = _policy_piece(width=48.8, liner_length=30)
    assert manufacturing_span_issues(manual, deduct_edge_thickness=True) == []
    too_long = _policy_piece(width=48.8, liner_length=50)
    issues = manufacturing_span_issues(too_long, deduct_edge_thickness=True)
    assert issues[0]["code"] == "liner_span_exceeds_edge"
    assert issues[0]["source_piece_no"] == 3
    assert issues[0]["entered_cm"] == pytest.approx(50)
    assert issues[0]["available_cm"] == pytest.approx(48.8)
    fitting = _policy_piece(width=50, liner_length=50)
    assert manufacturing_span_issues(fitting, deduct_edge_thickness=False) == []


def test_several_liners_and_other_addons_use_the_same_policy_host():
    piece = _policy_piece(width=48.8, liner_length=0)
    piece["liner_specs_json"] = json.dumps({
        "width_cm": 4,
        "liners": [
            {"id": "liner_1", "side": "edge_width_top", "offset_cm": 2, "start_cm": 5, "length_cm": 0},
            {"id": "liner_2", "side": "edge_width_bottom", "offset_cm": 1, "start_cm": 0, "length_cm": 30},
            {"id": "liner_3", "side": "edge_long_left", "offset_cm": 1, "start_cm": 0, "length_cm": 90},
        ],
    })
    issues = manufacturing_span_issues(piece, deduct_edge_thickness=True)
    assert [item["entered_cm"] for item in issues] == [90]
    groove = _policy_piece(width=48.8, liner_length=0, kind="back_groove")
    partial = _policy_piece(width=48.8, liner_length=20, kind="back_groove")
    handle = _policy_piece(width=48.8, liner_length=16, start=16, kind="recessed_handle_cutout")
    assert manufacturing_span_issues(groove, deduct_edge_thickness=True) == []
    assert manufacturing_span_issues(partial, deduct_edge_thickness=True) == []
    assert manufacturing_span_issues(handle, deduct_edge_thickness=True) == []
    special = dict(piece, piece_type="Special", special_shape_geometry_json="{\"kept\":true}")
    assert manufacturing_span_issues(special, deduct_edge_thickness=True) == []
    assert special["special_shape_geometry_json"] == "{\"kept\":true}"


def test_l_notch_follows_the_deduction_policy_without_changing_the_finished_notch():
    piece = {
        "piece_type": "L-Shaped Corner",
        "width_cm": 48.8,
        "length_cm": 79.6,
        "final_width_cm": 50,
        "final_length_cm": 80,
        "clipped_corner_position": "Top Right",
        "clipped_corner_width_cm": 10,
        "clipped_corner_length_cm": 12,
        "edge_long_right": 1,
        "edge_long_left": 1,
        "edge_width_top": 1,
        "edge_width_bottom": 0,
        "edge_long_thickness_mm": 6,
        "edge_width_thickness_mm": 4,
        "edge_break": 1,
        "edge_break_thickness_mm": 1,
    }
    deducted = manufacturing_host_piece(piece, deduct_edge_thickness=True)
    finished = manufacturing_host_piece(
        dict(piece, width_cm=50, length_cm=80),
        deduct_edge_thickness=False,
    )
    assert (finished.clipped_corner_width_cm, finished.clipped_corner_length_cm) == pytest.approx((10, 12))
    assert deducted.clipped_corner_width_cm < 10
    assert deducted.clipped_corner_length_cm < 12
    assert piece["clipped_corner_width_cm"] == 10
