import json
from dataclasses import replace
import pytest
from almdina_erp.tests.test_smart_cutting_manufacturing import (
    CASES, rows_with_identity, import_saved_plan, export_real_js,
    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
)
from almdina_erp.almdina_erp.infrastructure.cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import geometry_signature

@pytest.mark.parametrize('width,height,trim,rows', CASES[:5])
def test_application_roundtrip(width,height,trim,rows,tmp_path):
    rows = [dict(r,piece_instance_id=f'smart:{i}') for i,r in enumerate(rows_with_identity(rows),1)]
    command = OptimizeOrderPlanCommand(engine_version='v1-opt-in',input_fingerprint='v1-test',
        board=BoardGeometry(width,height,trim,.3),
        optimizer=OptimizerOptions('smart','CNC Router',2,20,30,30,.09,alignment_search_budget_sec=.1),
        piece_rows=tuple(rows),allow_piece_mirroring=True)
    engine = V1DomainCuttingEngineAdapter()
    outcome = optimize_order_plan(command,engine=engine)
    assert outcome.snapshot['validation']['is_valid']
    assert outcome.snapshot['smart_search']['experiment_engine'] == 'unified_v1'
    assert outcome.search_seeds
    for plan in outcome.candidate_snapshots or (outcome.snapshot,):
        saved = tmp_path/'selected.json'
        saved.write_text(json.dumps(plan))
        reloaded=json.loads(saved.read_text())
        assert geometry_signature(plan)==geometry_signature(reloaded)
        imported=import_saved_plan(reloaded,rows,export_real_js(reloaded,tmp_path))
        ids=lambda p:{r['piece_instance_id'] for s in p['sheets'] for r in s['pieces']}
        assert ids(imported)==ids(reloaded)
    continued=optimize_order_plan(replace(command,seed_plans=outcome.search_seeds,search_round=1),engine=engine)
    assert continued.snapshot['validation']['is_valid']
    assert continued.required_boards<=outcome.required_boards
