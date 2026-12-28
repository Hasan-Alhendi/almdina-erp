import pytest

pytest.importorskip("shapely", minversion="2.0")

from scripts.industrial_remnants import evaluate


def piece(x, y, w, h, **extra):
    return dict(x=x, y=y, w=w, h=h, piece_type="Regular", **extra)


def measure(*pieces, kerf=0, machine="CNC Router", trim=0):
    sheet = dict(w=100, h=100, pieces=list(pieces),
                 applied_trim_width_cm=trim, applied_trim_length_cm=trim)
    return evaluate(dict(sheets=[sheet], machine_type=machine, kerf_cm=kerf),
                    minimum=(20, 30, .06))


def test_trim_and_tool_sweep_are_excluded_once():
    result = measure(piece(0, 0, 40, 100), kerf=1, trim=2)
    assert result["trim_m2"] == pytest.approx(.0816)
    assert result["remaining_m2"] == pytest.approx(.59)
    assert result["reusable_m2"] == pytest.approx(.59)
    assert result["largest_rectangle_m2"] == pytest.approx(.59)


def test_l_and_u_are_connected_and_not_double_counted():
    for parts, expected in [([piece(0, 0, 60, 60)], .64),
                            ([piece(30, 0, 40, 70)], .72)]:
        result = measure(*parts)
        assert result["largest_connected_m2"] == pytest.approx(expected)
        assert result["reusable_m2"] == pytest.approx(expected)
        assert result["largest_rectangle_m2"] < expected
        assert result["components"] == 1


def test_split_and_pinched_material():
    split = measure(piece(40, 0, 20, 100))
    assert split["components"] == 2
    assert split["largest_connected_m2"] == pytest.approx(.4)
    narrow = measure(piece(40, 0, 20, 45), piece(40, 55, 20, 45))
    assert narrow["components"] == 1
    assert narrow["narrow_connections"] == 1
    assert narrow["reusable_m2"] == 0


def test_hole_and_nested_guest_are_physical_but_enclosed():
    host = piece(0, 0, 100, 100, glass_hole_local_mm=[
        [100, 100], [900, 100], [900, 900], [100, 900]])
    host["piece_type"] = "Glass"
    result = measure(host, piece(20, 20, 30, 40))
    assert result["remaining_m2"] == pytest.approx(.52)
    assert result["reusable_m2"] == 0
    assert result["scrap_m2"] == pytest.approx(.52)


def test_actual_clipped_outline_and_panel_saw():
    corner = piece(0, 0, 100, 100, placement_outline_cm=[
        [0, 0], [100, 0], [100, 40], [40, 100], [0, 100]])
    corner["piece_type"] = "Clipped Corner"
    result = measure(corner)
    assert result["remaining_m2"] == pytest.approx(.18)
    assert result["largest_rectangle_m2"] <= .09
    assert measure(piece(0, 0, 60, 60), machine="Panel Saw")["reusable_m2"] == 0
    assert measure(piece(0, 0, 40, 100), machine="Panel Saw")["reusable_m2"] == pytest.approx(.6)


def test_actual_l_cut_and_shared_kerf():
    corner = piece(0, 0, 100, 100, clipped_corner_position="Bottom Right",
                   clipped_corner_width_cm=60, clipped_corner_length_cm=50)
    corner["piece_type"] = "L-Shaped Corner"
    assert measure(corner)["reusable_m2"] == pytest.approx(.3)
    result = measure(piece(0, 0, 40, 100), piece(41, 0, 59, 100), kerf=1)
    assert result["kerf_m2"] == pytest.approx(.01)
    assert result["remaining_m2"] == pytest.approx(0)


def test_minimum_and_rotation_of_remnant_footprint():
    assert measure(piece(0, 0, 81, 100))["reusable_m2"] == 0
    assert measure(piece(0, 0, 80, 100))["reusable_m2"] == pytest.approx(.2)
    assert measure(piece(0, 0, 100, 80))["reusable_m2"] == pytest.approx(.2)


def test_unknown_contour_rejected():
    with pytest.raises(ValueError, match="geometry"):
        measure(dict(piece(0, 0, 40, 40), piece_type="Special"))
