from collections import Counter
from copy import deepcopy
from dataclasses import replace
import json
import time
from types import SimpleNamespace

import pytest

from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import geometry_signature
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.unified_nesting import METHOD, Constraints, search
from almdina_erp.tests.geometry_nesting_cases import CASES, source_rows


@pytest.mark.parametrize("cohort,machine,mode,eligible", [
    ("regular", "CNC Router", "Smart Search", False),
    ("glass", "CNC Router", "Smart Search", False),
    ("joint", "Panel Saw", "Smart Search", False),
    ("joint", "CNC Router", "Auto", False),
    ("joint", "CNC Router", "Smart Search", True),
])
def test_v1_joint_schedule_preserves_ineligible_allocations(monkeypatch, cohort, machine, mode, eligible):
    from almdina_erp.almdina_erp.domain.cutting import v1_search
    from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext
    from almdina_erp.tests.joint_nesting_cases import source_rows as joint_rows

    pieces = expand_piece_groups(joint_rows("P4-regular" if cohort == "regular" else "P4-independent"))
    if cohort == "glass":
        pieces = [piece for piece in pieces if piece["piece_type"] == "Glass"]
    context = ProblemContext.capture(pieces, dict(
        width=122, height=244, kerf=.3, trim=0, machine_type=machine,
        mirroring_allowed=True, mode=mode, remnant=(30, 30, .09),
    ))
    geometry_eligible = machine == "CNC Router"
    monkeypatch.setattr(v1_search, "geometry_eligible", lambda *_: geometry_eligible)

    def check_schedule(context, budget, store, operators, *, allocate, **kwargs):
        names = [op[0] for op in operators]
        fixed_budget = SimpleNamespace(remaining=lambda: 4.)
        allocations = [allocate(i, fixed_budget) for i in range(len(names))]
        assert all(0 <= value <= 3.95 for value in allocations)
        if eligible:
            assert names == ["native", "geometry", "checkpoint122", "consolidation",
                             "joint_nesting", "alns", "system_refinement"]
            assert allocations[4] == pytest.approx(.8)
            assert allocations[0] < 3.95
        else:
            native = ["checkpoint122", "native"]
            shape = ["geometry"] if geometry_eligible else []
            expected = native + shape if cohort == "regular" else shape + native
            expected += (["consolidation"] if shape else []) + ["alns"]
            if machine == "CNC Router":
                expected += ["system_refinement"]
                if cohort == "regular":
                    expected += ["pattern_search"]
            assert names == expected
            for index, name in enumerate(names):
                expected_allocation = {"geometry": 1.5, "checkpoint122": 3.015, "native": 3.95}
                assert allocations[index] == pytest.approx(
                    expected_allocation.get(name, 3.95 / (len(names) - index))
                )
        return []

    monkeypatch.setattr(v1_search, "run_operators", check_schedule)
    v1_search.search(context, 4)


@pytest.mark.parametrize('name', ['P5-L-different', 'P5-clip-different', 'P5-many-guests'])
def test_direct_search_discovers_material_fit_without_a_seed(name):
    width, height, _, _ = CASES[name]
    pieces = expand_piece_groups(source_rows(name))
    original = deepcopy(pieces)
    finals, trace = search(pieces, Constraints(width, height, .3), time.monotonic() + 3)
    assert len(finals[0]['sheets']) == 1
    assert trace['contact']['tested'] > 0
    assert 1 <= len({geometry_signature(p) for p in finals}) == len(finals) <= 5
    for plan in finals:
        assert not validate_plan(plan, pieces, width, height, kerf_cm=.3)
        assert Counter(p['piece_instance_id'] for s in plan['sheets'] for p in s['pieces']) == Counter(
            p['piece_instance_id'] for p in pieces
        )
    assert pieces == original


def test_nested_hosts_and_two_material_guests_can_share_one_sheet():
    from almdina_erp.tests.joint_nesting_cases import glass, regular

    rows = [glass(80, 80, margin=50), glass(65, 65, margin=50), regular(22, 22, 2)]
    pieces = expand_piece_groups([dict(row, piece_instance_id=f'row-{i}') for i, row in enumerate(rows)])
    finals, _ = search(pieces, Constraints(80, 80, .5), time.monotonic() + 3)
    assert len(finals[0]['sheets']) == 1
    assert Counter(p['glass_host_piece_id'] for p in finals[0]['sheets'][0]['pieces']
                   if p.get('glass_host_piece_id')) == Counter({1: 1, 2: 2})


def test_two_shape_guests_share_a_glass_opening_with_overlapping_envelopes():
    from almdina_erp.tests.joint_nesting_cases import glass

    rows = [dict(glass(48, 48, margin=10), piece_instance_id='frame'), *source_rows('P5-L-different')]
    pieces = expand_piece_groups(rows)
    finals, _ = search(pieces, Constraints(48, 48, .3), time.monotonic() + 3)
    assert len(finals[0]['sheets']) == 1
    guests = [p for p in finals[0]['sheets'][0]['pieces'] if p.get('glass_host_piece_id') == 1]
    assert len(guests) == 2
    a, b = guests
    assert min(a['x'] + a['w'], b['x'] + b['w']) > max(a['x'], b['x'])
    assert min(a['y'] + a['h'], b['y'] + b['h']) > max(a['y'], b['y'])


def test_expired_search_keeps_proven_incumbent_without_mutation():
    pieces = expand_piece_groups(source_rows('P5-many-guests'))
    limits = Constraints(40, 40, .3)
    finals, _ = search(pieces, limits, time.monotonic() + 1)
    before = deepcopy(finals)
    unchanged, trace = search(pieces, limits, time.monotonic() - 1, seeds=finals)
    assert unchanged == before == finals
    assert trace['contact']['tested'] == 0


def test_kerf_and_forbidden_transforms_keep_noninterlocking_shapes_apart():
    pieces = expand_piece_groups([dict(row, allow_rotation=False) for row in source_rows('P5-L-different')])
    finals, _ = search(pieces, Constraints(45.3, 45.3, .8), time.monotonic() + 2)
    assert len(finals[0]['sheets']) == 2
    assert not any(p.get('mirrored') or p.get('corner_rotation_quarter_turns')
                   for plan in finals for sheet in plan['sheets'] for p in sheet['pieces'])


def test_envelope_primitive_reserves_fractional_dimensions_outwards():
    from almdina_erp.almdina_erp.infrastructure.cutting.unified_engine import pack_envelopes

    results = list(pack_envelopes(((2.1, 8, False), (4.00101, 8, False)),
                                  Constraints(7, 8, .2), 1, time.monotonic() + 1))
    assert results
    for result in results:
        assert {i for sheet in result for i, _, _, _ in sheet} == {0, 1}
        index, left, _, _ = min(result[0], key=lambda p: p[1])
        _, right, _, _ = max(result[0], key=lambda p: p[1])
        assert right - left >= (2.1, 4.00101)[index] + .2 - 1e-9


def test_global_cavity_assignment_and_rigid_rotation_preserve_guest_geometry():
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_groups import cavity_partition
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import _certify, _pack_groups
    from almdina_erp.almdina_erp.infrastructure.cutting.unified_engine import pack_envelopes

    pieces=expand_piece_groups(source_rows('P5-many-guests'))
    limits=Constraints(41,40,.3)
    parts=[make_part(piece,limits) for piece in pieces]
    groups=cavity_partition(parts,limits,time.monotonic()+1,order_by=lambda p:-p.material_area)
    assert len(groups)==1
    assert len(groups[0].rows)==5
    layouts=list(_pack_groups(groups,limits,1,time.monotonic()+1,pack_envelopes))
    assert layouts
    assert all(_certify(sheets,pieces,limits,Counter()) for sheets in layouts)


def test_clipped_corner_cavity_accepts_only_guests_clear_of_the_diagonal():
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_groups import cavity_partition
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import _certify, _pack_groups
    from almdina_erp.almdina_erp.infrastructure.cutting.unified_engine import pack_envelopes

    corner = source_rows('P5-clip-different')[0]
    limits = Constraints(corner['width_cm'], corner['length_cm'], .3)
    small = dict(piece_type='Regular', width_cm=8, length_cm=8, qty=1)
    large = dict(small, width_cm=24, length_cm=24)
    for row, expected_groups in ((small, 1), (large, 2)):
        pieces = expand_piece_groups([corner, row])
        parts = [make_part(piece, limits) for piece in pieces]
        groups = cavity_partition(parts, limits, time.monotonic()+1, order_by=lambda p: -p.material_area)
        assert len(groups) == expected_groups
        layouts = list(_pack_groups(groups, limits, 1, time.monotonic()+1, pack_envelopes))
        assert bool(layouts) == (expected_groups == 1)
        assert all(_certify(sheets, pieces, limits, Counter()) for sheets in layouts)


def test_adaptive_schedule_promotes_measured_gain_and_respects_readiness(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import unified_nesting as nesting

    clock = [0.]
    order = []
    finals = [{'industrial_rank': (0, 3)}]
    trace = {'construct': Counter(), 'other': Counter()}

    def construct(end, attempt):
        order.append('construct')
        clock[0] += .02
        assert clock[0] <= end
        finals[0] = {'industrial_rank': (0, 2)}

    def other(end, attempt):
        order.append('other')
        clock[0] += .02
        assert clock[0] <= end

    monkeypatch.setattr(nesting.time, 'monotonic', lambda: clock[0])
    arms = [nesting.Strategy('construct', construct, .1, 2),
            nesting.Strategy('other', other, .05, 1, ready=lambda: bool(order))]
    nesting._schedule(arms, finals, .5, trace)
    assert order == ['construct', 'construct', 'other']
    assert trace['construct']['gain'] > 0


def test_scarce_glass_opening_is_reserved_for_the_guest_that_needs_it():
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import Placement, make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_material_packing import (
        FreeBoard, _allocate_restricted_guests, _finish,
    )
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import _certify, _sheets

    rows = [dict(piece_type='Glass', width_cm=w, length_cm=h, qty=1, glass_margin_mm=5)
            for w,h in ((12.2,11.7), (10.1,13.6))]
    rows.extend(dict(piece_type='Regular', width_cm=w, length_cm=h, qty=1)
                for w,h in ((8,10), (9,8)))
    limits = Constraints(12.2,13.6,.3)
    pieces = expand_piece_groups(rows)
    a,b,flexible,scarce = [make_part(piece, limits) for piece in pieces]
    boards = tuple(FreeBoard.empty(limits).with_piece(Placement(p.variants[0],0.,0.),limits.kerf)
                   for p in (a,b))
    greedy = next(_finish(boards,[flexible,scarce],3,limits,time.monotonic()+1,'short',Counter(),best_fit=True))
    assert len(greedy) == 3
    assigned,remaining = _allocate_restricted_guests(boards,[flexible,scarce],limits,time.monotonic()+1,Counter())
    assert len(assigned) == 2 and not remaining
    assert _certify(_sheets(assigned,limits),pieces,limits,Counter())


def test_rectangle_residual_passes_only_loose_parts_and_remaining_stock():
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import Placement, make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_material_packing import FreeBoard, RectangleResidual
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import _certify, _sheets

    limits = Constraints(12,12,.3)
    rows = [dict(piece_type='Glass', width_cm=12, length_cm=12, qty=1, glass_margin_mm=5),
            dict(piece_type='Regular', width_cm=8, length_cm=4, qty=2)]
    pieces = expand_piece_groups(rows)
    host, *loose = [make_part(piece, limits) for piece in pieces]
    fixed = FreeBoard.empty(limits).with_piece(Placement(host.variants[0],0.,0.),limits.kerf)
    residual = RectangleResidual((fixed,),tuple(loose))
    assert residual.board_floor(limits) == 2

    def rectangle_worker(sizes, constraints, cap, deadline):
        assert sizes == ((8.,4.,False),(8.,4.,False))
        assert constraints == limits and cap == 1
        yield [[(0,0.,0.,False),(1,0.,4.3,False)]]

    boards, = residual.pack(limits,2,time.monotonic()+1,rectangle_worker)
    assert boards[0] is fixed
    assert _certify(_sheets(boards,limits),pieces,limits,Counter())


def test_geometry_checkpoint_worker_preserves_group_and_fixed_tail():
    from functools import partial
    from almdina_erp.tests.joint_nesting_cases import glass, regular
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_groups import cavity_partition
    from almdina_erp.almdina_erp.domain.cutting.unified_material_packing import FreeBoard, RectangleResidual
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import _certify, _pack_groups, _sheets
    from almdina_erp.almdina_erp.infrastructure.cutting.checkpoint_engine import worker_available
    from almdina_erp.almdina_erp.infrastructure.cutting.unified_engine import pack_checkpoint_portfolio

    if not worker_available():
        pytest.skip("requires actual Checkpoint122 worker")
    rows = [glass(40, 40, margin=20), regular(15, 15, 2)]
    pieces = expand_piece_groups([dict(row, piece_instance_id=f"group:{i}") for i, row in enumerate(rows)])
    limits = Constraints(42, 42, .3, "CNC Router", True)
    parts = [make_part(piece, limits) for piece in pieces]
    groups = cavity_partition(parts, limits, time.monotonic()+1, order_by=lambda p: -p.material_area)
    assert len(groups) == 1
    reports = []
    worker = partial(pack_checkpoint_portfolio, exact_piece_limit=5, observe=reports.append,
                     include_stage_candidates=True)
    layout = list(_pack_groups(groups, limits, 1, time.monotonic()+4, worker))[0]
    assert _certify(layout, pieces, limits, Counter())
    hosted = [p for p in layout[0]["pieces"] if p.get("glass_host_piece_id")]
    assert len(hosted) == 2

    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import Placement
    fixed = FreeBoard.empty(limits).with_piece(Placement(parts[0].variants[0], 0, 0), limits.kerf)
    residual = RectangleResidual((fixed,), tuple(parts[1:]))
    tail_worker = partial(worker, purpose="residual")
    layouts = list(residual.pack(limits, 2, time.monotonic()+4, tail_worker))
    assert layouts and layouts[0][0] is fixed
    assert _certify(_sheets(layouts[0], limits), pieces, limits, Counter())
    assert [(r["purpose"], r["rectangles"], r["status"]) for r in reports] == [
        ("envelopes", 1, "complete"), ("residual", 2, "complete")]


def test_rebuild_uses_existing_glass_void_before_rectangular_tail():
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import Placement, make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_material_packing import FreeBoard
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import _certify, _regular_tail, _sheets

    limits = Constraints(12,12,.3)
    rows = [dict(piece_type='Glass', width_cm=12, length_cm=12, qty=1, glass_margin_mm=5),
            dict(piece_type='Regular', width_cm=8, length_cm=4, qty=2)]
    pieces = expand_piece_groups(rows)
    parts = [make_part(piece, limits) for piece in pieces]
    split = [FreeBoard.empty(limits).with_piece(Placement(p.variants[0],0.,0.),limits.kerf) for p in parts]
    plan = _certify(_sheets(split,limits),pieces,limits,Counter())
    assert plan and len(plan['sheets']) == 3
    tail = _regular_tail(plan,parts,limits,time.monotonic()+1,Counter())
    assert not tail.rectangles and len(tail.fixed_boards) == 1
    rebuilt = _certify(_sheets(tail.fixed_boards,limits),pieces,limits,Counter())
    assert rebuilt and [p.get('glass_host_piece_id') for p in rebuilt['sheets'][0]['pieces']] == [None,1,1]


def test_pair_generation_can_shift_both_shapes_and_respects_rotation():
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import make_part
    from almdina_erp.almdina_erp.domain.cutting.unified_groups import pair_partitions

    limits=Constraints(45.3,45.3,.3)
    pieces=expand_piece_groups(source_rows('P5-L-different'))
    groups=list(pair_partitions([make_part(p,limits) for p in pieces],limits,time.monotonic()+2,Counter()))
    assert groups and all(len(group)==1 for group in groups)
    forbidden=expand_piece_groups([dict(row,allow_rotation=0) for row in source_rows('P5-L-different')])
    fixed=list(pair_partitions([make_part(p,limits) for p in forbidden],limits,time.monotonic()+1,Counter()))
    assert all(group.turned is None and not any(p['corner_rotation_quarter_turns'] for p in group.rows)
               for partition in fixed for group in partition)




@pytest.mark.parametrize('name', ['P5-L-different', 'P5-clip-different', 'P5-many-guests', 'P5-L-addon'])
def test_flagged_app_gallery_survives_save_reload_export_and_strict_import(name, tmp_path, monkeypatch):
    from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
        BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
    )
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import domain_cutting_engine
    from almdina_erp.almdina_erp.application.cutting.plan_preview_session import CuttingPlanPreviewSession
    from almdina_erp.tests.test_cutting_industrial_gaps import export_real_js
    from almdina_erp.tests.test_plan_fingerprint_compatibility import golden_case
    from almdina_erp.tests.test_smart_cutting_manufacturing import import_saved_plan
    from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_preview_commit import apply_exact_system_preview
    from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
        apply_calculation_outcome, plan_input_fingerprint,
    )
    from almdina_erp.almdina_erp.services.export_validation_service import _plan_to_export_snapshot
    from almdina_erp.almdina_erp.services.cutting_plan_preview_service import _candidate
    import frappe

    monkeypatch.setenv('MASAR_NESTING_ENGINE', 'unified')
    monkeypatch.setattr(frappe, 'as_json', json.dumps, raising=False)
    rows = [dict(row, piece_instance_id=f'smart:{i}') for i, row in enumerate(source_rows(name), 1)]
    width, height, trim, _ = CASES[name]
    _, order, native = golden_case()
    template = vars(order.pieces[0])
    order.pieces = [SimpleNamespace(**(template | row | {'name': f'smart-row-{index}',
                    'cut_width_cm': row['width_cm'], 'cut_length_cm': row['length_cm']}))
                    for index, row in enumerate(rows, 1)]
    order.full_board_width_mm, order.full_board_length_mm = width * 10, height * 10
    native.source_type, native.optimization_mode, native.machine_type = 'System', 'smart', 'CNC Router'
    native.kerf_mm, native.trim_margin_mm, native.optimization_time_limit_sec = 3, trim * 10, 3
    def draft():
        doc = deepcopy(native)
        doc.set = lambda key, value: setattr(doc, key, value)

        def append(key, value):
            # Frappe initializes these nullable source fields on each child.
            defaults = dict(remnant=None, board_item=None, material='', color='', thickness_mm=0)
            getattr(doc, key).append(SimpleNamespace(**(defaults | value if key == 'sources' else value)))

        doc.append = append
        return doc

    generation = plan_input_fingerprint(order, native)
    baseline = plan_input_fingerprint(order, native, version=4)
    outcome = optimize_order_plan(OptimizeOrderPlanCommand(
        'unified-test', generation, BoardGeometry(width, height, trim, .3),
        OptimizerOptions('smart', 'CNC Router', 3, 20, 30, 30, .09), tuple(rows),
    ), engine=domain_cutting_engine)
    assert outcome.snapshot['validation']['is_valid']
    assert len(outcome.snapshot['sheets']) == 1
    assert 'unified' in outcome.snapshot['smart_search']
    assert any(p['method_label'] == METHOD for p in outcome.candidate_snapshots)
    gallery = {}
    for index, plan in enumerate(outcome.candidate_snapshots):
        preview = draft()
        apply_calculation_outcome(order, preview, replace(outcome, snapshot=plan), fingerprint=generation)
        snapshot = json.loads(preview.snapshot_json)
        key = str(index)
        gallery[key] = dict(candidate_id=key, manufacturing_status='Validated',
                            geometry_fingerprint=geometry_signature(snapshot), snapshot=snapshot)
    session = CuttingPlanPreviewSession('unified', 'test', 'user', '', '', 'input', 'settings',
                                        {}, outcome.snapshot, 'now', candidates=gallery)
    reloaded = CuttingPlanPreviewSession.from_cache_value(json.loads(json.dumps(session.as_cache_value())))
    for candidate_id, candidate in gallery.items():
        saved = _candidate(reloaded, candidate_id)['snapshot']
        assert candidate['geometry_fingerprint'] == geometry_signature(saved)
        committed = draft()
        apply_exact_system_preview(order, committed, settings={}, snapshot=saved, expected_input_fingerprint=baseline)
        assert geometry_signature(json.loads(committed.snapshot_json)) == geometry_signature(saved)
        rebuilt = _plan_to_export_snapshot(committed)
        imported = import_saved_plan(saved, rows, export_real_js(rebuilt, tmp_path))
        assert {p['piece_instance_id'] for s in imported['sheets'] for p in s['pieces']} == {
            p['piece_instance_id'] for s in saved['sheets'] for p in s['pieces']
        }


@pytest.mark.parametrize('flag,machine,irregular', [('', 'CNC Router', True),
    ('unified', 'Panel Saw', True), ('unified', 'CNC Router', False)])
def test_flag_is_opt_in_and_outside_scope_uses_native(monkeypatch, flag, machine, irregular):
    from almdina_erp.almdina_erp.infrastructure.cutting import domain_engine, unified_engine

    monkeypatch.setenv('MASAR_NESTING_ENGINE', flag)
    budgets = []

    def native(*args, **kwargs):
        budgets.append(kwargs['time_limit_sec'])
        return {}

    monkeypatch.setattr(domain_engine, 'optimize_plan', native)
    monkeypatch.setattr(unified_engine, 'optimize', lambda *a: pytest.fail('unexpected experimental run'))
    rows = source_rows('P5-many-guests') if irregular else source_rows('P5-many-guests')[1:]
    domain_engine.DomainCuttingEngineAdapter().optimize(
        expand_piece_groups(rows), 40, 40, .3, selected_mode='smart', machine_type=machine,
        time_limit_sec=5, exact_piece_limit=20, min_remnant_width_cm=30,
        min_remnant_length_cm=30, min_remnant_area_m2=.09,
    )
    assert budgets == [5]
