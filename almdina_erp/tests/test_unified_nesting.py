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
