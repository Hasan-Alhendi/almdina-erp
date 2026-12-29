"""Checkpoint portfolio admission, default compatibility and actual worker replay."""
from copy import deepcopy
import os
import pytest
from almdina_erp.almdina_erp.domain.cutting import v1_search as searcher
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline, ProblemContext
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.infrastructure.cutting import checkpoint_engine as cp


def case():
    pieces=expand_piece_groups([dict(width_cm=10,length_cm=20,qty=2,allow_rotation=False,piece_instance_id='cp')])
    k=dict(width=50,height=60,kerf=.3,trim=0,machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09],mode='Smart Search')
    return ProblemContext.capture(pieces,k),pieces,k


def raw():
    return dict(requested=2,unplaced=0,boards=1,sheets=[[dict(id='0:0:1',x=0,y=0,w=20,h=10),dict(id='1:1:1',x=20.3,y=0,w=20,h=10)]])


def test_worker_stage_candidates_individually_materialized(monkeypatch):
    ctx,pieces,k=case(); result=raw(); good=deepcopy(result); good['sheets'][0][1].update(x=0,y=10.3)  # worker axes reversed below; use a separate parallel placement
    bad=deepcopy(result); bad['sheets'][0][1]['id']='0:0:1'
    result['portfolio_candidates']=[dict(stage='guarded115',plan=good),dict(stage='bad',plan=bad)]
    monkeypatch.setattr(cp,'_invoke',lambda *a,**kw:result)
    p=cp.try_optimize(pieces,50,60,.3,5,k['remnant'],k['machine_type'],5,True)
    assert p is not None
    assert len(p['smart_candidates'])==1
    assert p['smart_candidates'][0]['checkpoint_stage']=='guarded115'
    assert CandidateStore(ctx).offer(p['smart_candidates'][0],'checkpoint122',(),Deadline(2))
    assert 'smart_candidates' not in cp.try_optimize(pieces,50,60,.3,5,k['remnant'],k['machine_type'],5)


def test_v1_offers_checkpoint_alternatives_individually(monkeypatch):
    ctx,pieces,k=case(); p=cp._materialize(raw(),pieces,50,60,.3,k['remnant']); q=deepcopy(p)
    q['sheets'][0]['pieces'][1].update(x=10.3,y=0)
    assert CandidateStore(ctx).offer(q,'test',(),Deadline(2))
    p['smart_candidates']=[q]
    monkeypatch.setattr(cp,'try_optimize',lambda *a:p)
    monkeypatch.setattr(searcher,'geometry_eligible',lambda *a:False)
    monkeypatch.setattr(searcher,'optimize_plan',lambda *a,**kw:p)
    monkeypatch.setattr(searcher,'improve_fixed_board_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(searcher,'refine_system_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(searcher,'refine_pattern_layout',lambda *a,**kw:([],{}))
    out,trace,_=searcher.search(ctx,5,isolated=False)
    assert next(t for t in trace if t['operator']=='checkpoint122')['accepted']==2
    assert len(out)>=2


def test_large_checkpoint_leaves_its_phase_time_for_materialization(monkeypatch):
    _, _, settings = case()
    pieces = expand_piece_groups([dict(width_cm=10, length_cm=20, qty=300,
                                      allow_rotation=False, piece_instance_id="volume")])
    budgets = []
    monkeypatch.setattr(cp, "eligible", lambda *args: True)
    monkeypatch.setattr(cp, "try_optimize", lambda *args: budgets.append(args[4]))
    monkeypatch.setattr(searcher, "geometry_eligible", lambda *args: False)
    monkeypatch.setattr(searcher, "auto_fast", lambda *args, **kwargs: None)
    monkeypatch.setattr(searcher, "optimize_plan", lambda *args, **kwargs: None)
    _, trace, _ = searcher.search(ProblemContext.capture(pieces, settings), 10, isolated=False)
    phase = next(t for t in trace if t["operator"] == "checkpoint122")
    # The port uses 70% of its argument for the child process. The rest of
    # this phase must fit verification, materialization and publication.
    assert phase["allocation"] - .7 * budgets[0] > 1


@pytest.mark.skipif(os.name != "posix", reason="Checkpoint is Linux-only")
def test_v1_offers_unmirrored_checkpoint_subset_without_disabling_order_mirroring(monkeypatch):
    context, pieces, settings = case()
    settings.update(mirroring_allowed=True)
    context = ProblemContext.capture(pieces, settings)
    legacy_eligible = cp.eligible(pieces, "CNC Router", "Smart Search", 5, True, (), 0, None)
    assert not legacy_eligible
    calls = []
    native = []
    monkeypatch.setattr(cp, "_invoke", lambda *args, **kwargs: calls.append(args[0]) or raw())
    monkeypatch.setattr(searcher, "optimize_plan", lambda *args, **kwargs: native.append(kwargs))
    monkeypatch.setattr(searcher, "improve_fixed_board_layout", lambda *args, **kwargs: ([], {}))
    monkeypatch.setattr(searcher, "refine_system_layout", lambda *args, **kwargs: ([], {}))
    monkeypatch.setattr(searcher, "refine_pattern_layout", lambda *args, **kwargs: ([], {}))
    finals, trace, _ = searcher.search(context, 5, isolated=False)
    assert len(calls) == 1
    assert next(t for t in trace if t["operator"] == "checkpoint122")["accepted"] == 1
    assert finals[0].operator == "checkpoint122"
    assert not any(row.get("mirrored") for sheet in finals[0].plan["sheets"] for row in sheet["pieces"])
    assert native[0]["mirroring_allowed"] is True


@pytest.mark.skipif(os.name != "posix", reason="Checkpoint is Linux-only")
@pytest.mark.parametrize("purpose", ["envelopes", "residual"])
def test_geometry_checkpoint_can_offer_valid_stage_proposals(monkeypatch, purpose):
    from time import monotonic
    from almdina_erp.almdina_erp.domain.cutting.unified_geometry import Constraints
    from almdina_erp.almdina_erp.infrastructure.cutting.unified_engine import pack_checkpoint_portfolio

    result = raw()
    stage = deepcopy(result)
    stage["sheets"][0][1].update(x=0, y=10.3)
    invalid = deepcopy(result)
    invalid["sheets"][0][1]["id"] = invalid["sheets"][0][0]["id"]
    result["portfolio_candidates"] = [
        {"stage": "duplicate", "plan": deepcopy(raw())},
        {"stage": "bad_identity", "plan": invalid},
        {"stage": "alternate", "plan": stage},
    ]
    def invoke(case, *args, **kwargs):
        assert case["board"]["stock_quantity"] == 2
        assert kwargs["target_boards"] == 1
        return result
    monkeypatch.setattr(cp, "_invoke", invoke)
    limits = Constraints(50, 60, .3, "Auto", True)
    sizes = ((10, 20, False),) * 2
    options = dict(exact_piece_limit=5, purpose=purpose)
    legacy = list(pack_checkpoint_portfolio(sizes, limits, 1, monotonic()+4, **options))
    offers = list(pack_checkpoint_portfolio(
        sizes, limits, 1, monotonic()+4, include_stage_candidates=True, **options))
    assert len(legacy) == 1
    assert len(offers) == 2 and offers[0] == legacy[0]
    assert offers[1][0][1] == (1, 10.3, 0., False)


@pytest.mark.skipif(not cp.worker_available(),reason='original C++ helpers unavailable')
@pytest.mark.parametrize('machine',['CNC Router','Panel Saw'])
def test_actual_checkpoint_portfolio(machine):
    ctx,pieces,k=case(); k['machine_type']=machine; ctx=ProblemContext.capture(pieces,k)
    p=cp.try_optimize(pieces,50,60,.3,5,k['remnant'],machine,5,True)
    assert p is not None and p['smart_candidates']
    assert all(CandidateStore(ctx).offer(q,'checkpoint122',(),Deadline(2)) for q in p['smart_candidates'])
    assert CandidateStore(ctx).offer(p,'checkpoint122',(),Deadline(2))


def test_worker_timeout_keeps_last_complete_incumbent_frame():
    import json

    complete = json.dumps({"stage": "guarded115", "incumbent": raw()})
    result = cp._last_complete_incumbent(complete + '\n{"stage":"partial"')
    assert result["sheets"] == raw()["sheets"]
    assert result["settings_trace"]["worker_stop"] == "timeout_incumbent"
    assert cp._last_complete_incumbent('{"stage":"partial"') is None


def test_qa_activation_is_explicit_and_site_bound(monkeypatch):
    import sys, types
    from almdina_erp.almdina_erp.infrastructure.frappe.v1_qa_engine import engine_for_current_site
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import domain_cutting_engine
    from almdina_erp.almdina_erp.infrastructure.cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
    monkeypatch.delenv('MASAR_NESTING_ENGINE',raising=False)
    assert engine_for_current_site() is domain_cutting_engine
    for flag in ('checkpoint122','unified'):
        monkeypatch.setenv('MASAR_NESTING_ENGINE',flag)
        assert engine_for_current_site() is domain_cutting_engine
    monkeypatch.setenv('MASAR_NESTING_ENGINE','unified_v1')
    fake=types.SimpleNamespace(local=types.SimpleNamespace(site='masar-production'))
    monkeypatch.setitem(sys.modules,'frappe',fake)
    monkeypatch.setenv('MASAR_ACCEPTANCE_SITE','masar-production')
    with pytest.raises(RuntimeError): engine_for_current_site()
    fake.local.site='masar-qa.local'
    with pytest.raises(RuntimeError): engine_for_current_site()
    monkeypatch.setenv('MASAR_ACCEPTANCE_SITE','masar-qa.local')
    assert isinstance(engine_for_current_site(),V1DomainCuttingEngineAdapter)


@pytest.mark.parametrize("site,expected", [
    ("almadina-2.horizontechco.com", True),
    ("almadina.horizontechco.com", False),
    ("almadina-20.horizontechco.com", False),
    ("almadina-2.horizontechco.com.example", False),
    ("almadina-2.local", False),
])
def test_city2_activation_requires_exact_site_and_pin(monkeypatch, site, expected):
    import sys
    from types import SimpleNamespace
    from almdina_erp.almdina_erp.infrastructure.frappe.v1_qa_engine import engine_for_current_site
    from almdina_erp.almdina_erp.infrastructure.cutting.v1_domain_engine import V1DomainCuttingEngineAdapter

    monkeypatch.setitem(sys.modules, "frappe", SimpleNamespace(local=SimpleNamespace(site=site)))
    monkeypatch.setenv("MASAR_NESTING_ENGINE", "unified_v1")
    monkeypatch.setenv("MASAR_ACCEPTANCE_SITE", site)
    if expected:
        assert isinstance(engine_for_current_site(), V1DomainCuttingEngineAdapter)
        monkeypatch.setenv("MASAR_ACCEPTANCE_SITE", "masar-qa.local")
        with pytest.raises(RuntimeError):
            engine_for_current_site()
    else:
        with pytest.raises(RuntimeError):
            engine_for_current_site()


@pytest.mark.skipif(not cp.worker_available(),reason='original C++ helpers unavailable')
@pytest.mark.parametrize('machine',['CNC Router','Panel Saw'])
def test_application_actual_checkpoint_gallery_roundtrip(machine,tmp_path,monkeypatch):
    from dataclasses import replace
    from almdina_erp.tests.test_smart_cutting_manufacturing import import_saved_plan,export_real_js
    from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import BoardGeometry,OptimizeOrderPlanCommand,OptimizerOptions,optimize_order_plan
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
    from almdina_erp.almdina_erp.infrastructure.cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
    rows=[dict(piece_instance_id='smart:1',piece_type='Regular',width_cm=10,length_cm=20,qty=2,allow_rotation=0)]
    command=OptimizeOrderPlanCommand(engine_version='v1-qa',input_fingerprint='cp-qa',board=BoardGeometry(50,60,.3,.3),
        optimizer=OptimizerOptions('smart',machine,5,5,30,30,.09,alignment_search_budget_sec=.1),piece_rows=tuple(rows))
    monkeypatch.setenv('MASAR_NESTING_ENGINE','checkpoint122')
    original=optimize_order_plan(command,engine=DomainCuttingEngineAdapter())
    assert original.snapshot['validation']['is_valid']
    assert original.snapshot['smart_search']['experiment_engine_status']=='accepted'
    outcome=optimize_order_plan(command,engine=V1DomainCuttingEngineAdapter())
    assert outcome.snapshot['validation']['is_valid']
    assert outcome.snapshot['smart_search']['experiment_engine']=='unified_v1'
    assert outcome.required_boards==original.required_boards==1
    assert outcome.search_seeds
    for plan in outcome.candidate_snapshots or (outcome.snapshot,):
        imported=import_saved_plan(plan,rows,export_real_js(plan,tmp_path))
        ids=lambda p:{x['piece_instance_id'] for s in p['sheets'] for x in s['pieces']}
        assert ids(imported)==ids(plan)=={'smart:1:1','smart:1:2'}
    continued=optimize_order_plan(replace(command,seed_plans=outcome.search_seeds,search_round=1),engine=V1DomainCuttingEngineAdapter())
    assert continued.snapshot['validation']['is_valid'] and continued.required_boards==1


def test_derived_values_follow_existing_evaluator_and_remnant_contract():
    from almdina_erp.tests.test_v1_geometry import context
    from almdina_erp.almdina_erp.domain.cutting.v1_search import search
    from almdina_erp.almdina_erp.domain.cutting.optimizer import _free_rectangles_for_sheet
    from almdina_erp.almdina_erp.domain.cutting.registry import METHOD_CONFIGS
    ctx=context('P5-L-different'); out,_,_=search(ctx,2)
    assert out
    plan=out[0].plan
    # The envelope sum can exceed stock area on a legal interlock. Legacy
    # evaluate_plan clamps waste; free rectangles are regenerated, not trusted.
    expected=max(0.,plan['total_board_area_m2']-plan['used_area_m2'])
    for fields in ('waste','free','both','complexity'):
        q=deepcopy(plan)
        if fields in ('waste','both'):q['waste_area_m2']=-999
        if fields in ('free','both'):q['sheets'][0]['free_rects']=[dict(x=0,y=0,w=999,h=999)]
        if fields=='complexity':q['complexity']=7
        st=CandidateStore(ctx); assert st.offer(q,'test',(),Deadline(2))
        actual=st.snapshot()[0].plan
        assert actual['waste_area_m2']==expected
        assert all(sh['free_rects']==_free_rectangles_for_sheet(sh) for sh in actual['sheets'])
        assert actual['complexity']==METHOD_CONFIGS[actual['method_key']][3]


def test_isolated_consolidation_has_actual_consumed_parent():
    from almdina_erp.tests.test_v1_geometry import context
    ctx=context('P5-L-different'); out,trace,_=searcher.search(ctx,3)
    assert out
    event=next(t for t in trace if t['operator']=='consolidation')
    assert event['offered_ids'] and event['inputs'] and set(event['inputs'])<=set(event['offered_ids'])
    assert event['error'] is None


def test_source_variants_reused_without_reducing_validation(monkeypatch):
    from almdina_erp.almdina_erp.domain.cutting import v1_foundation as f
    ctx,pieces,k=case(); plan=cp._materialize(raw(),pieces,50,60,.3,k['remnant'])
    orig=f.make_part; calls=[]
    def counted(*a,**kw):calls.append(1);return orig(*a,**kw)
    monkeypatch.setattr(f,'make_part',counted)
    st=CandidateStore(ctx); assert st.offer(plan,'native',(),Deadline(2))
    alternate=deepcopy(plan);alternate['sheets'][0]['pieces'][1].update(x=10.3,y=0)
    assert st.offer(alternate,'native',(),Deadline(2))
    bad=deepcopy(alternate); first=bad['sheets'][0]['pieces'][0]; bad['sheets'][0]['pieces'][1].update(x=first['x'],y=first['y'])
    assert not st.offer(bad,'bad',(),Deadline(2))
    assert len(calls)==len(pieces)


@pytest.mark.parametrize('field,value',[('unplaced',[{'id':99}]),('method_key','MaxRects Best Area'),('smart_candidates',[{'unplaced':[]}])])
def test_metric_enrichment_cannot_change_certified_payload(monkeypatch,field,value):
    from almdina_erp.almdina_erp.domain.cutting import v1_foundation as f
    ctx,pieces,k=case(); plan=cp._materialize(raw(),pieces,50,60,.3,k['remnant'])
    orig=f.enrich_plan_metrics
    def corrupt(*a):
        q=orig(*a);q[field]=value;return q
    monkeypatch.setattr(f,'enrich_plan_metrics',corrupt)
    assert not CandidateStore(ctx).offer(plan,'test',(),Deadline(2))
