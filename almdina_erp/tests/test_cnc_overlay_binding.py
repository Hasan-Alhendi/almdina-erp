"""Uploaded CNC overlays bind by covered vector length, never one point."""

from __future__ import annotations

from almdina_erp.almdina_erp.domain.cnc.overlay_binding import OverlayHost, bind_overlay_host


def _rect(left, bottom, right, top):
    return ((left, bottom), (right, bottom), (right, top), (left, top))


def _host(piece_id, left, bottom, right, top, *, holes=()):
    return OverlayHost(piece_id, _rect(left, bottom, right, top), tuple(holes))


def test_open_and_closed_compensated_paths_bind_when_their_length_midpoint_is_outside():
    host = _host("door-a", 0, 0, 100, 50)
    # Total length is 216 mm. Its 108 mm midpoint is (102.5, 45), outside
    # the door, while 200 mm of the milling vector belongs to the door.
    points = ((-2.5, 48), (102.5, 48), (102.5, 42), (-2.5, 42))

    opened = bind_overlay_host(points, closed=False, hosts=(host,), tolerance_mm=0.25)
    closed = bind_overlay_host(points, closed=True, hosts=(host,), tolerance_mm=0.25)

    assert opened.status == "bound" and opened.piece_instance_id == "door-a"
    assert opened.covered_length_mm == 200
    assert opened.total_length_mm == 216
    assert closed.status == "bound" and closed.piece_instance_id == "door-a"


def test_zero_offset_interior_and_endpoint_extensions_use_the_same_rule():
    host = _host("door-a", 0, 0, 100, 50)
    paths = (
        ((0, 0), (100, 0)),
        ((10, 25), (90, 25)),
        ((-2.5, 25), (102.5, 25)),
    )

    for points in paths:
        binding = bind_overlay_host(points, closed=False, hosts=(host,), tolerance_mm=0.25)
        assert binding.status == "bound"
        assert binding.piece_instance_id == "door-a"


def test_adjacent_piece_binding_is_unique_and_equal_coverage_fails_closed():
    left = _host("door-a", 0, 0, 100, 50)
    right = _host("door-b", 110, 0, 210, 50)

    unique = bind_overlay_host(
        ((-2.5, 25), (102.5, 25)),
        closed=False,
        hosts=(left, right),
        tolerance_mm=0.25,
    )
    ambiguous = bind_overlay_host(
        ((50, 25), (160, 25)),
        closed=False,
        hosts=(left, right),
        tolerance_mm=0.25,
    )

    assert unique.status == "bound" and unique.piece_instance_id == "door-a"
    assert ambiguous.status == "ambiguous"
    assert ambiguous.piece_instance_id == ""
    assert ambiguous.candidate_piece_ids == ("door-a", "door-b")


def test_holes_are_voids_and_transformed_host_polygons_need_no_orientation_guess():
    hole = _rect(20, 10, 80, 40)
    host = _host("door-a", 0, 0, 100, 50, holes=(hole,))
    rotated_host = _host("door-rotated", 200, 0, 250, 100)

    in_hole = bind_overlay_host(
        ((30, 25), (70, 25)),
        closed=False,
        hosts=(host,),
        tolerance_mm=0.25,
    )
    transformed = bind_overlay_host(
        ((248, -2.5), (248, 102.5)),
        closed=False,
        hosts=(host, rotated_host),
        tolerance_mm=0.25,
    )

    assert in_hole.status == "unresolved"
    assert transformed.status == "bound"
    assert transformed.piece_instance_id == "door-rotated"


def test_concave_finished_geometry_uses_material_not_its_bounding_box():
    special = OverlayHost(
        "door-special",
        ((0, 0), (100, 0), (100, 30), (30, 30), (30, 100), (0, 100)),
    )

    on_material = bind_overlay_host(
        ((-2.5, 15), (102.5, 15)),
        closed=False,
        hosts=(special,),
        tolerance_mm=0.25,
    )
    in_concave_void = bind_overlay_host(
        ((50, 60), (90, 60)),
        closed=False,
        hosts=(special,),
        tolerance_mm=0.25,
    )

    assert on_material.status == "bound"
    assert in_concave_void.status == "unresolved"
