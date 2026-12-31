import pytest

pytest.importorskip("shapely", minversion="2.0")

from scripts.industrial_remnants import evaluate
from almdina_erp.almdina_erp.domain.cutting.industrial_remnants import remnant_value


def piece(x, y, w, h, **extra):
    return dict(x=x, y=y, w=w, h=h, piece_type="Regular", **extra)


def measure(*pieces, kerf=0, machine="CNC Router", trim=0):
    sheet = dict(w=100, h=100, pieces=list(pieces),
                 applied_trim_width_cm=trim, applied_trim_length_cm=trim)
    plan = dict(sheets=[sheet], machine_type=machine, kerf_cm=kerf)
    minimum = (20, 30, .06)
    result = evaluate(plan, minimum=minimum)
    assert remnant_value(plan, minimum) == tuple(
        -round(result[key], 6) for key in ("largest_connected_m2", "reusable_m2")
    )
    return result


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


def test_dense_rectangle_grid_bounds_temporary_geometry(monkeypatch):
    import shapely
    from almdina_erp.almdina_erp.domain.cutting.industrial_remnants import _rectangle

    # Equal-sized grid cells across both axes. The staircase has a known
    # maximum inscribed rectangle of 61 × 61.
    points = [(0, 0), (121, 0)]
    for step in range(121, 0, -1):
        points.extend([(step, 122 - step), (step - 1, 122 - step)])
    polygon = shapely.Polygon(points)
    original_box = shapely.box
    sizes = []

    def measure_batch(*args, **kwargs):
        result = original_box(*args, **kwargs)
        sizes.append(result.size)
        return result

    monkeypatch.setattr(shapely, "box", measure_batch)
    assert _rectangle(polygon, (30, 30, .09)) == pytest.approx((.3721, .3721))
    assert max(sizes) <= 4096


def test_ranking_skips_inscribed_grid_for_provably_ineligible_sliver(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import industrial_remnants

    def reject_grid(*args):
        pytest.fail("No inscribed rectangle can meet the minimum in this sliver")

    monkeypatch.setattr(industrial_remnants, "_rectangle", reject_grid)
    sheet = dict(w=100, h=100, pieces=[piece(0, 0, 95, 100)])
    plan = dict(sheets=[sheet], machine_type="CNC Router", kerf_cm=0)
    assert remnant_value(plan, (30, 30, .09)) == (0, 0)


def test_system_ranking_prefers_connected_usable_area_to_rectangle_proxy():
    from almdina_erp.almdina_erp.domain.cutting.cut_line_quality import final_system_sort_keys

    def candidate(parts, proxy):
        return dict(sheets=[dict(w=100, h=100, pieces=parts)], kerf_cm=0,
                    machine_type="CNC Router", remnant_minimum=[20, 30, .06],
                    industrial_rank=[0, 1, 0, -proxy, 0, 0, 0, 0],
                    validation={"is_valid": True})

    l_shape = candidate([piece(0, 0, 60, 60)], .4)
    rectangle = candidate([piece(0, 0, 45, 100)], .55)
    keys = final_system_sort_keys([l_shape, rectangle])
    assert keys[0] < keys[1]
    assert l_shape["industrial_rank"][3] == -.4
    two_boards = dict(l_shape, industrial_rank=[0, 2, 0, -.4, 0, 0, 0, 0],
                      sheets=l_shape["sheets"] * 2)
    first, second = final_system_sort_keys([rectangle, two_boards])
    assert first < second
    legacy = dict(l_shape)
    del legacy["remnant_minimum"]
    first, second = final_system_sort_keys([legacy, rectangle])
    assert second < first


def test_search_portfolio_keeps_geometric_nominee_and_exploration_incumbent():
    from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import retain_diverse_finals

    def plan(boards, rectangle, connected):
        return dict(sheets=[{"pieces": []}] * boards, industrial_rank=(0, boards, 0, -rectangle),
                    recoverable=connected)

    incumbent = plan(1, .6, .6)
    nominee = plan(1, .4, .8)
    selected = retain_diverse_finals([incumbent, plan(1, .55, .55), nominee, plan(2, 1, 1)],
                                    2, nominate=lambda p: -p["recoverable"])
    assert selected == [incumbent, nominee]
