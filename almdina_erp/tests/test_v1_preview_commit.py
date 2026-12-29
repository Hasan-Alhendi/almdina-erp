"""Exercise the existing exact preview commit projection with the explicit V1 port.
Adapted from test_unified_nesting; Frappe persistence is not exercised.
"""
from copy import deepcopy
from dataclasses import replace
import json
from types import SimpleNamespace
import pytest
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import geometry_signature
from almdina_erp.tests.geometry_nesting_cases import CASES, source_rows

@pytest.mark.parametrize('name', ['P5-L-different', 'P5-clip-different', 'P5-many-guests', 'P5-L-addon'])
def test_v1_exact_preview_commit(name, tmp_path, monkeypatch):
    from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
        BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
    )
    from almdina_erp.almdina_erp.infrastructure.cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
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
    ), engine=V1DomainCuttingEngineAdapter())
    assert outcome.snapshot['validation']['is_valid']
    assert len(outcome.snapshot['sheets']) == 1
    assert outcome.snapshot['smart_search']['experiment_engine'] == 'unified_v1'
    assert outcome.candidate_snapshots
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

