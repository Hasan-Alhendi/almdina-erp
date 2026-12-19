"""Finish the in-flight proof; never start another search after expiry."""
from copy import deepcopy

import pytest

from almdina_erp.almdina_erp.domain.cutting import optimizer as opt
from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups


def ranked(plan):
    return opt.enrich_plan_metrics(plan, 'MaxRects Best Short Side', 'CNC Router')


def test_completed_raw_batch_survives_expiry_without_starting_finishing(monkeypatch):
    pieces = expand_piece_groups([dict(width_cm=w, length_cm=w, qty=1) for w in (4, 3, 2)])
    packed = ranked(opt.auto_fast(pieces, 10, 10, .5))
    split = deepcopy(packed)
    split['sheets'] = [dict(sheet_no=i, w=10, h=10, pieces=[deepcopy(p)])
                       for i, p in enumerate(packed['sheets'][0]['pieces'], 1)]
    split = ranked(split)
    clock, started, finished = [0.0], [], []

    def pack(*args, **kwargs):
        assert clock[0] < 1
        started.append(True)
        clock[0] = 2  # One real-size complete valid result, not an interrupted packing.
        return deepcopy(packed)

    def finish(plan, *args, **kwargs):
        assert clock[0] < 1, 'No optional finishing after the deadline'
        finished.append(True)
        return plan

    monkeypatch.setattr(opt.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(opt, 'auto_fast', lambda *a, **kw: deepcopy(split))
    monkeypatch.setattr(opt, '_candidate_methods', lambda machine: ('MaxRects Best Short Side',))
    monkeypatch.setattr(opt, 'ORDERING_STRATEGIES', ())
    monkeypatch.setattr(opt, '_local_sequences', lambda *a: [('last', list(reversed(pieces)))])
    monkeypatch.setattr(opt, '_run_preordered_method', pack)
    monkeypatch.setattr(opt, '_finish_plan_search', finish)
    result = opt.smart_search(pieces, 10, 10, .5, time_limit_sec=1)
    assert len(started) == len(finished) == 1
    assert len(result['sheets']) == 1
    assert not validate_plan(result, pieces, 10, 10, kerf_cm=.5)


@pytest.mark.parametrize('invalid', [False, True])
def test_completed_final_repair_is_compared_even_when_it_consumes_the_deadline(monkeypatch, invalid):
    from almdina_erp.almdina_erp.domain.cutting import plan_search
    pieces = expand_piece_groups([dict(width_cm=2, length_cm=2, qty=2)])
    packed = ranked(opt.auto_fast(pieces, 10, 10, .5))
    seed = deepcopy(packed)
    for piece, pos in zip(seed['sheets'][0]['pieces'], (2, 6)):
        piece.update(x=pos, y=pos)
    seed = ranked(seed)
    assert packed['industrial_rank'] < seed['industrial_rank']
    clock, repairs = [0.0], []

    def repair(*args, **kwargs):
        assert clock[0] < 1
        repairs.append(True)
        clock[0] = 2
        plan = deepcopy(packed)
        if invalid:
            plan['sheets'][0]['pieces'].pop()
        return plan

    monkeypatch.setattr(opt.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(opt, 'auto_fast', lambda *a, **kw: deepcopy(seed))
    monkeypatch.setattr(opt, '_run_preordered_method', lambda *a, **kw: deepcopy(seed))
    monkeypatch.setattr(opt, '_finish_plan_search', lambda plan, *a, **kw: plan)
    monkeypatch.setattr(opt, 'deep_search', lambda *a, **kw: deepcopy(seed))
    monkeypatch.setattr(opt, '_cp_sat_available', lambda: False)
    monkeypatch.setattr(plan_search, 'regular_board_floor_proven', lambda *a: False)
    monkeypatch.setattr(plan_search, 'improve_same_count_layout', repair)
    result = opt.smart_search(pieces, 10, 10, .5, time_limit_sec=1)
    assert repairs == [True]
    assert result['sheets'] == (seed if invalid else packed)['sheets']
    assert not validate_plan(result, pieces, 10, 10, kerf_cm=.5)


def test_completed_joint_nest_finishes_full_validation_at_expiry(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import joint_nesting as joint
    from almdina_erp.tests.joint_nesting_cases import CASES, source_rows
    w, h, _, _ = CASES['P4-independent']
    pieces = expand_piece_groups(source_rows('P4-independent'))
    baseline = opt.auto_fast(pieces, w, h, .3)
    clock, completed = [0.0], []

    def complete(plan, *args, **kwargs):
        assert clock[0] < 1
        assert not validate_plan(plan, pieces, w, h, kerf_cm=.3)
        completed.append(True)
        clock[0] = 2
        return plan

    monkeypatch.setattr(joint.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(joint, 'complete_shape_candidate', complete)
    candidates, diagnostic = joint.joint_nesting_candidates(baseline, baseline, pieces, w, h, .3,
        machine_type='CNC Router', mirroring_allowed=False, deadline=1,
        metric_kwargs=dict(min_remnant_width_cm=30, min_remnant_length_cm=30, min_remnant_area_m2=.09))
    assert completed == [True]
    assert diagnostic['joint_candidates_valid'] == len(candidates) == 1
    assert not validate_plan(candidates[0], pieces, w, h, kerf_cm=.3)


def test_completed_geometry_packing_finishes_full_validation_at_expiry(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import geometry_nesting as geometry
    from almdina_erp.tests.joint_nesting_cases import CASES, source_rows
    w, h, _, _ = CASES['P4-independent']
    pieces = expand_piece_groups(source_rows('P4-independent'))
    baseline = opt.auto_fast(pieces, w, h, .3)
    clock, completed = [0.0], []
    original = geometry._pack

    def pack(*args, **kwargs):
        assert clock[0] < 1
        plan = original(*args, **kwargs)
        if plan is not None:
            completed.append(True)
            clock[0] = 2
        return plan

    monkeypatch.setattr(geometry.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(geometry, '_pack', pack)
    candidates, diagnostic = geometry.geometry_first_candidates(baseline, pieces, w, h, .3,
        machine_type='CNC Router', mirroring_allowed=False, deadline=1, metric_kwargs={})
    assert completed == [True]
    assert diagnostic['completed_plans'] == len(candidates) == 1
    assert not validate_plan(candidates[0], pieces, w, h, kerf_cm=.3)


def test_same_count_keeps_the_winner_whose_validation_finishes_at_expiry(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import plan_search
    from almdina_erp.tests.test_same_count_layout_quality import golden, repair
    plan, pieces, _ = golden()
    clock, accepted = [0.0], []
    original = plan_search._accept_candidate

    def accept(*args, **kwargs):
        result = original(*args, **kwargs)
        if result is not None:
            accepted.append(result)
            clock[0] = 2
        return result

    monkeypatch.setattr(plan_search.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(plan_search, '_accept_candidate', accept)
    result = repair(plan, pieces, deadline=1)
    assert len(accepted) == 1
    assert result is accepted[0]
    assert result['industrial_rank'] < plan['industrial_rank']
    assert not validate_plan(result, pieces, 121.4, 243.4, kerf_cm=.5)


def test_regrouping_publishes_a_proven_winner_after_validation_expires(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import plan_search
    from almdina_erp.tests.test_board_regrouping import golden, regroup
    plan, pieces, _, case = golden()
    winner = regroup(plan, pieces)
    assert winner['industrial_rank'] < plan['industrial_rank']
    clock, accepted, offered = [0.0], [], []
    original = plan_search._accept_candidate

    def accept(*args, **kwargs):
        result = original(*args, **kwargs)
        assert result is not None
        accepted.append(result)
        clock[0] = 2
        return result

    def proposals(*args, **kwargs):
        yield deepcopy(winner)
        assert clock[0] == 2

    monkeypatch.setattr(plan_search.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(plan_search, '_accept_candidate', accept)
    monkeypatch.setattr(plan_search, '_regrouped_board_candidates', proposals)
    result = regroup(plan, pieces, deadline=1, candidate_callback=offered.append)
    assert len(accepted) == len(offered) == 1
    assert result is offered[0] is accepted[0]
    assert not validate_plan(result, pieces, case['width'], case['height'], kerf_cm=.5)


def test_inflight_repair_finishes_validation_after_metric_evaluation_expires(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import plan_search
    from almdina_erp.almdina_erp.domain.cutting.evaluation import placement_permission_errors
    pieces = expand_piece_groups([dict(width_cm=2, length_cm=2, qty=2)])
    candidate = ranked(opt.auto_fast(pieces, 10, 10, .5))
    best = deepcopy(candidate)
    for p, pos in zip(best['sheets'][0]['pieces'], (2, 6)):
        p.update(x=pos, y=pos)
    best = ranked(best)
    clock = [0.0]
    def enrich(*args, **kwargs):
        result = opt.enrich_plan_metrics(*args, **kwargs)
        clock[0] = 2
        return result
    monkeypatch.setattr(plan_search.time, 'monotonic', lambda: clock[0])
    result = plan_search._accept_candidate(candidate, best, pieces, 10, 10, .5,
        machine_type='CNC Router', mirroring_allowed=False, metric_kwargs={},
        enrich_plan_metrics=enrich, validate_plan=validate_plan,
        permission_errors=placement_permission_errors, is_better=opt._candidate_is_better, deadline=1)
    assert result is not None
    assert result['industrial_rank'] < best['industrial_rank']
    assert not validate_plan(result, pieces, 10, 10, kerf_cm=.5)


def test_shape_candidate_finishes_validation_after_complete_composition(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import shape_aware_nesting as shape, plan_search
    from almdina_erp.almdina_erp.domain.cutting.evaluation import placement_permission_errors
    from almdina_erp.tests.joint_nesting_cases import CASES, source_rows
    w, h, _, _ = CASES['P4-independent']
    pieces = expand_piece_groups(source_rows('P4-independent'))
    baseline = opt.auto_fast(pieces, w, h, .3)
    clock, completed = [0.0], []
    original = shape._compose_plan
    def compose(*args, **kwargs):
        result = original(*args, **kwargs)
        assert result is not None
        completed.append(True)
        clock[0] = 2
        return result
    monkeypatch.setattr(shape.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(shape, '_compose_plan', compose)
    blocks = shape._cluster_sheet(pieces, w, h, .3, mirroring_allowed=False, deadline=1)[0]
    result, _, reason = shape._candidate_rejection(baseline, pieces, blocks, w, h, .3,
        mirroring_allowed=False, hosted=set(), spot_on_sheet=plan_search._spot_on_sheet,
        validate_plan=validate_plan, placement_permission_errors=placement_permission_errors, deadline=1)
    assert completed == [True]
    assert reason == '' and result is not None
    assert not validate_plan(result, pieces, w, h, kerf_cm=.3)


def test_rigid_translation_keeps_evaluated_anchor_at_expiry(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import nesting_consolidation as nesting
    pieces = expand_piece_groups([dict(width_cm=3, length_cm=3, qty=1)])
    plan = opt.auto_fast(pieces, 10, 10, .5)
    body = plan['sheets'][0]['pieces']
    clock, evaluated = [0.0], []
    original = nesting._pack_rank
    def rank(*args, **kwargs):
        result = original(*args, **kwargs)
        evaluated.append(True)
        clock[0] = 2
        return result
    monkeypatch.setattr(nesting.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(nesting, '_pack_rank', rank)
    shift = nesting.best_rigid_translation(dict(w=10, h=10, pieces=[]), body, .5, 10, 10, deadline=1)
    assert evaluated == [True]
    assert shift is not None
    moved = deepcopy(plan)
    for p in moved['sheets'][0]['pieces']:
        p['x'] += shift[0]
        p['y'] += shift[1]
    assert not validate_plan(moved, pieces, 10, 10, kerf_cm=.5)


def test_glass_nest_finishes_validation_of_the_inflight_placement(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import glass_opening_nesting as glass
    pieces = expand_piece_groups([
        dict(piece_type='Glass', width_cm=22, length_cm=12, qty=1, glass_margin_mm=10),
        dict(width_cm=4, length_cm=4, qty=1),
    ])
    baseline = opt.auto_fast(pieces, 22, 12, .3)
    assert len(baseline['sheets']) == 2
    clock, completed = [0.0], []
    original = glass._place_guests
    def place(*args, **kwargs):
        result = original(*args, **kwargs)
        assert result is not None
        completed.append(True)
        clock[0] = 2
        return result
    monkeypatch.setattr(glass.time, 'monotonic', lambda: clock[0])
    monkeypatch.setattr(glass, '_place_guests', place)
    result = glass.nest_glass_openings(baseline, pieces, 22, 12, .3,
        machine_type='CNC Router', time_limit_sec=1,
        min_remnant_width_cm=30, min_remnant_length_cm=30, min_remnant_area_m2=.09)
    assert completed == [True]
    assert len(result['sheets']) == 1
    assert not validate_plan(result, pieces, 22, 12, kerf_cm=.3)
