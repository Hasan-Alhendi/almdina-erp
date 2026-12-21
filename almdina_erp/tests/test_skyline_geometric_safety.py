"""Manufacturing regressions: generation, selection and fractional clearance."""
from copy import deepcopy

import pytest

from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan
from almdina_erp.almdina_erp.domain.cutting.kerf_layout import pack_with_stable_kerf
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.strategies.skyline import pack_skyline


def pieces(dimensions):
    return expand_piece_groups([
        dict(width_cm=w, length_cm=h, qty=1, allow_rotation=False,
             piece_instance_id=f"source-{i}")
        for i, (w, h) in enumerate(dimensions)
    ])


@pytest.mark.parametrize("mode", ["best_fit", "bottom_left"])
@pytest.mark.parametrize("kerf", [.5, .3333, .0002])
def test_skyline_looks_ahead_into_right_hand_kerf(mode, kerf):
    # The third rectangle fits under the left skyline, but its right kerf
    # crosses the higher neighbor. Checking just its material width is unsafe.
    ps = pieces([(4, 2), (5, 7), (4 + kerf / 2, 3)])
    plan = pack_skyline(ps, 10, 12, kerf, mode)
    assert not validate_plan(plan, ps, 10, 12, kerf_cm=kerf)


@pytest.mark.parametrize("mode", ["best_fit", "bottom_left"])
def test_near_equal_skyline_heights_must_not_be_rounded_down(mode):
    ps = pieces([(4, 2), (5, 2.0004), (9, 2)])
    plan = pack_skyline(ps, 10, 10, .5, mode)
    assert not validate_plan(plan, ps, 10, 10, kerf_cm=.5)


def test_stable_kerf_never_prefers_invalid_direct_with_fewer_boards():
    ps = pieces([(4, 4), (4, 4)])
    valid = pack_skyline(ps, 8, 4, .5, "best_fit")
    invalid = pack_skyline(ps, 8, 4, 0, "best_fit")
    # Expanded is valid but has one more board than the invalid Direct plan.
    from unittest.mock import patch
    with patch("almdina_erp.almdina_erp.domain.cutting.kerf_layout.expand_plan_kerf",
               return_value=deepcopy(valid)):
        selected = pack_with_stable_kerf(lambda *args: deepcopy(invalid), ps, 8, 4, .5, ())
    assert not validate_plan(selected, ps, 8, 4, kerf_cm=.5)


@pytest.mark.parametrize("trim_mm", [0, 3, 5, 3.125])
@pytest.mark.parametrize("mode", ["best_fit", "bottom_left"])
def test_four_300mm_doors_respect_mandatory_width_and_kerf(trim_mm, mode):
    ps = pieces([(30, 200)] * 4)
    w, h = 122 - 2 * trim_mm / 10, 244 - 2 * trim_mm / 10
    plan = pack_with_stable_kerf(pack_skyline, ps, w, h, .5, (mode,))
    assert len(plan["sheets"]) == (1 if trim_mm == 0 else 2)
    assert not validate_plan(plan, ps, w, h, kerf_cm=.5)


@pytest.mark.parametrize("mode", ["best_fit", "bottom_left"])
@pytest.mark.parametrize("rotation", [False, True])
def test_fractional_skyline_generated_corpus(mode, rotation):
    import random
    rng = random.Random(533)
    for _ in range(30):
        ps = pieces([(rng.randrange(1000, 60000)/1000, rng.randrange(1000, 90000)/1000)
                     for _ in range(20)])
        for p in ps:
            p["allow_rotation"] = rotation
        plan = pack_skyline(ps, 121.375, 243.375, .5125, mode)
        assert not validate_plan(plan, ps, 121.375, 243.375, kerf_cm=.5125)


@pytest.mark.parametrize("mutation", ["kerf", "bounds", "identity", "dimensions", "rotation", "duplicate", "missing"])
def test_both_invalid_kerf_paths_preserve_all_unplaced_instances(mutation):
    ps = pieces([(3, 4), (3, 4)])
    raw = pack_skyline(ps, 10, 10, .5, "best_fit")
    a, b = raw["sheets"][0]["pieces"]
    if mutation == "kerf":
        b.update(x=a["x"]+a["w"]+.1, y=a["y"])
    elif mutation == "bounds":
        a["x"] = -1
    elif mutation == "identity":
        a["piece_instance_id"] = "wrong-source:1"
    elif mutation == "dimensions":
        a["w"] += .1
    elif mutation == "rotation":
        a.update(w=4, h=3, rotated=True)
    elif mutation == "duplicate":
        raw["sheets"][0]["pieces"].append(deepcopy(a))
    else:
        raw["sheets"][0]["pieces"].pop()
    from unittest.mock import patch
    with patch("almdina_erp.almdina_erp.domain.cutting.kerf_layout.expand_plan_kerf", return_value=None):
        selected = pack_with_stable_kerf(lambda *args: deepcopy(raw), ps, 10, 10, .5, ())
    assert selected == dict(sheets=[], unplaced=ps)


@pytest.mark.parametrize("route", ["auto_fast", "auto_pro", "deep_search"])
def test_invalid_fewer_board_candidate_never_displaces_valid_incumbent(monkeypatch, route):
    from almdina_erp.almdina_erp.domain.cutting import optimizer as opt
    from almdina_erp.almdina_erp.application.cutting.search_report import SearchReport
    from almdina_erp.almdina_erp.domain.cutting.search_trace import observe_search
    ps = pieces([(4, 4), (4, 4)])
    valid = opt.auto_fast(ps, 8, 4, .5)
    invalid = deepcopy(valid)
    invalid["sheets"] = [deepcopy(valid["sheets"][0])]
    invalid["sheets"][0]["pieces"] = [deepcopy(s["pieces"][0]) for s in valid["sheets"]]
    invalid["sheets"][0]["pieces"][1].update(x=4, y=0)
    invalid = opt.enrich_plan_metrics(invalid, valid["method_key"], "Auto")
    assert invalid["industrial_rank"] < valid["industrial_rank"]
    calls = []
    def run(*args, **kwargs):
        calls.append(True)
        return deepcopy(valid if len(calls) == 1 and route != "deep_search" else invalid)
    monkeypatch.setattr(opt, "run_single_method", run)
    monkeypatch.setattr(opt, "_run_preordered_method", run)
    # Bounded deterministic clock; invalid trials cannot consume the incumbent.
    monkeypatch.setattr(opt.time, "monotonic", lambda: 1)
    report = SearchReport()
    with observe_search(report):
        result = (opt.deep_search(ps, 8, 4, .5, initial_plan=valid, max_attempts=25)
                  if route == "deep_search" else getattr(opt, route)(ps, 8, 4, .5))
    assert calls
    assert len(result["sheets"]) == 2
    assert not validate_plan(result, ps, 8, 4, kerf_cm=.5)
    assert any(e.get("reason") == "invalid_packing_geometry_or_inventory" for e in report.export()["events"])


def test_auto_fast_keeps_completed_valid_candidate_at_deadline(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import optimizer as opt
    ps = pieces([(4, 4), (4, 4)])
    valid = opt.auto_fast(ps, 8, 4, .5)
    clock = [0]
    calls = []
    def run(*args, **kwargs):
        calls.append(True)
        clock[0] = 2  # The current packing completes after the deadline.
        return deepcopy(valid)
    monkeypatch.setattr(opt, "run_single_method", run)
    monkeypatch.setattr(opt.time, "monotonic", lambda: clock[0])
    result = opt.auto_fast(ps, 8, 4, .5, deadline_monotonic=1)
    assert len(calls) == 1
    assert not validate_plan(result, ps, 8, 4, kerf_cm=.5)


@pytest.mark.parametrize("trim_mm", [0, 3, 5, 3.125])
@pytest.mark.parametrize("protection_mm", [0, 15])
@pytest.mark.parametrize("machine", ["CNC Router", "Panel Saw"])
def test_native_mandatory_insets_with_whole_sheet_centering_and_protection(trim_mm, protection_mm, machine):
    from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
        BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
    )
    from almdina_erp.almdina_erp.domain.cutting.plan_settings import EdgeProtectionPolicy
    from almdina_erp.almdina_erp.domain.cutting.sheet_edge_trim import physical_edge_margins_mm
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
    command = OptimizeOrderPlanCommand(
        "mandatory-test", "mandatory-test", BoardGeometry(122, 244, trim_mm/10, .5),
        OptimizerOptions("Auto", machine, 1, 40, 30, 30, .09,
                         edge_protection=EdgeProtectionPolicy(protection_mm, protection_mm)),
        (dict(width_cm=30, length_cm=200, qty=4, allow_rotation=True, piece_instance_id="doors"),),
    )
    result = optimize_order_plan(command, engine=DomainCuttingEngineAdapter())
    assert result.snapshot["validation"]["is_valid"]
    assert result.required_boards == (1 if trim_mm == 0 else 2)
    assert result.snapshot["trim_policy"]["mode"] == "mandatory"
    assert not result.snapshot["execution_trace"]["adaptive_trim"]["applied"]
    assert not validate_plan(result.snapshot, list(result.expanded_pieces),
                             122-trim_mm/5, 244-trim_mm/5, kerf_cm=.5)
    for sheet in result.snapshot["sheets"]:
        assert min(physical_edge_margins_mm(sheet, result.snapshot).values()) >= trim_mm-1e-7


@pytest.mark.parametrize("allowed", [False, True])
def test_native_rotation_permission_remains_mandatory(allowed):
    from almdina_erp.almdina_erp.domain.cutting.optimizer import auto_fast
    ps = pieces([(123, 30)])
    ps[0]["allow_rotation"] = allowed
    plan = auto_fast(ps, 121.4, 243.4, .5)
    if allowed:
        assert plan["sheets"][0]["pieces"][0]["rotated"]
        assert not validate_plan(plan, ps, 121.4, 243.4, kerf_cm=.5)
    else:
        assert plan["unplaced"] == ps
        assert validate_plan(plan, ps, 121.4, 243.4, kerf_cm=.5)


@pytest.mark.parametrize("value", [float("nan"), float("inf"), -float("inf")])
def test_nonfinite_coordinates_are_rejected(value):
    ps = pieces([(3, 4)])
    plan = pack_skyline(ps, 10, 10, .5, "best_fit")
    plan["sheets"][0]["pieces"][0]["x"] = value
    assert validate_plan(plan, ps, 10, 10, kerf_cm=.5)


@pytest.mark.parametrize("route", ["auto_fast", "auto_pro", "deep_search"])
def test_no_safe_search_candidate_returns_complete_failure_inventory(monkeypatch, route):
    from almdina_erp.almdina_erp.domain.cutting import optimizer as opt
    ps = pieces([(3, 4)])
    invalid = opt.auto_fast(ps, 10, 10, .5)
    invalid["sheets"][0]["pieces"].clear()
    monkeypatch.setattr(opt, "run_single_method", lambda *args, **kwargs: deepcopy(invalid))
    monkeypatch.setattr(opt, "_run_preordered_method", lambda *args, **kwargs: deepcopy(invalid))
    monkeypatch.setattr(opt.time, "monotonic", lambda: 1)
    result = (opt.deep_search(ps, 10, 10, .5, initial_plan=invalid, max_attempts=5)
              if route == "deep_search" else getattr(opt, route)(ps, 10, 10, .5))
    assert result["sheets"] == []
    assert result["unplaced"] == ps
    assert validate_plan(result, ps, 10, 10, kerf_cm=.5)


@pytest.mark.parametrize('kerf', [0, .3, .5125])
@pytest.mark.parametrize('case', ['P4-independent', 'P4-clipped', 'P4-mixed', 'P4-dependent'])
def test_occupied_bounds_preserve_full_material_validation(monkeypatch, case, kerf):
    from almdina_erp.almdina_erp.domain.cutting import evaluation
    from almdina_erp.tests.joint_nesting_cases import CASES, source_rows
    w, h, _, _ = CASES[case]
    ps = expand_piece_groups(source_rows(case))
    plan = pack_skyline(ps, w, h, kerf, 'best_fit')
    original = deepcopy(plan)
    fast = validate_plan(plan, ps, w, h, kerf_cm=kerf)
    with monkeypatch.context() as m:
        # Disable only the separation shortcut: all original material checks run.
        m.setattr(evaluation, 'rects_have_clearance', lambda *a, **kw: False)
        full = validate_plan(plan, ps, w, h, kerf_cm=kerf)
    assert fast == full
    assert plan == original


def test_disjoint_corner_bounds_are_computed_once_per_validation(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import evaluation
    ps = expand_piece_groups([dict(width_cm=10, length_cm=10, qty=20,
        piece_type='L-Shaped Corner', clipped_corner_position='Top Right',
        clipped_corner_width_cm=3, clipped_corner_length_cm=3)])
    plan = pack_skyline(ps, 100, 100, .5, 'best_fit')
    calls = []
    original = evaluation.occupancy_outline_cm
    def outline(p):
        calls.append(p['id'])
        return original(p)
    monkeypatch.setattr(evaluation, 'occupancy_outline_cm', outline)
    monkeypatch.setattr(evaluation, 'layout_pair_fault', lambda *a, **kw: pytest.fail('Disjoint occupied bounds'))
    assert not validate_plan(plan, ps, 100, 100, kerf_cm=.5)
    assert sorted(calls) == sorted(p['id'] for p in ps)
