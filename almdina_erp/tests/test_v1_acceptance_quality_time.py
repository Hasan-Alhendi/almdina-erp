"""Acceptance regression tests, no changes to independent review contracts."""
from copy import deepcopy
from almdina_erp.almdina_erp.domain.cutting import v1_foundation as f, v1_search as s, optimizer as opt
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.tests.test_v1_integration8 import case, raw, cp


def test_fresh_quality_pass_on_certified_floor(monkeypatch):
    pieces=expand_piece_groups([dict(piece_instance_id='floor',width_cm=40,length_cm=40,qty=2,piece_type='Regular',allow_rotation=0)])
    c=dict(width=50,height=60,kerf=.3,trim=0,machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09],mode=s.SMART_SEARCH)
    ctx=f.ProblemContext.capture(pieces,c)
    p=opt.auto_fast(pieces,50,60,.3,'CNC Router')
    assert len(p['sheets'])==2
    seen=[]
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:True)
    monkeypatch.setattr(s.checkpoint_engine,'try_optimize',lambda *a:p)
    monkeypatch.setattr(s,'geometry_eligible',lambda *a:False)
    def native(*args,**kwargs):
        seen.append(kwargs['seed_plans'])
        return p
    monkeypatch.setattr(s,'optimize_plan',native)
    monkeypatch.setattr(s,'improve_fixed_board_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(s,'refine_system_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(s,'refine_pattern_layout',lambda *a,**kw:([],{}))
    out,trace,details=s.search(ctx,5,isolated=False)
    assert out and len(out[0].plan['sheets'])==2
    assert seen==[()]
    assert details['native_independent_quality']
    assert next(t for t in trace if t['operator']=='checkpoint122')['accepted']==1
    # An explicit continuation must still reuse the validated supplied seed.
    c.update(seed_plans=[p],search_round=1)
    seen.clear()
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:False)
    s.search(f.ProblemContext.capture(pieces,c),5,isolated=False)
    assert len(seen)==1 and seen[0]


def test_same_manufacturing_payload_different_diagnostics_avoids_revalidation(monkeypatch):
    ctx,pieces,k=case(); plan=cp._materialize(raw(),pieces,50,60,.3,k['remnant'])
    original=f.validate_plan; calls=[]
    def counted(*a,**kw):
        calls.append(1)
        return original(*a,**kw)
    monkeypatch.setattr(f,'validate_plan',counted)
    st=f.CandidateStore(ctx)
    assert st.offer(plan,'native',(),f.Deadline(3))
    before=st.snapshot()
    duplicate=deepcopy(plan); duplicate['search_elapsed_sec']=99; duplicate['smart_search']={'note':'completed'}
    duplicate['sheets'][0]['free_rects']=[dict(x=0,y=0,w=999,h=999)]
    assert not st.offer(duplicate,'native',(),f.Deadline(3))
    assert len(calls)==1 and st.snapshot()==before
    bad=deepcopy(duplicate); first=bad['sheets'][0]['pieces'][0]; bad['sheets'][0]['pieces'][1].update(x=first['x'],y=first['y'])
    assert not st.offer(bad,'bad',(),f.Deadline(3))
    assert len(calls)==2 and st.snapshot()==before


def test_recomputed_free_rects_used_once_and_identical_rank(monkeypatch):
    ctx,pieces,k=case(); plan=cp._materialize(raw(),pieces,50,60,.3,k['remnant'])
    original=opt._free_rectangles_for_sheet; calls=[]
    def counted(sh):
        calls.append(1)
        return original(sh)
    monkeypatch.setattr(opt,'_free_rectangles_for_sheet',counted)
    monkeypatch.setattr(f,'_free_rectangles_for_sheet',counted)
    st=f.CandidateStore(ctx)
    assert st.offer(plan,'native',(),f.Deadline(3))
    q=st.snapshot()[0].plan
    assert len(calls)==len(q['sheets'])
    assert q['industrial_rank']==opt.enrich_plan_metrics(q,q['method_key'],k['machine_type'],*k['remnant'])['industrial_rank']


def test_original_smart_packing_observer_is_optional_and_source_bound():
    """The native raw portfolio is an existing operator, not a new algorithm."""
    ctx,pieces,k=case(); seen=[]; finals=[]
    result=opt.optimize_plan(pieces,50,60,.3,selected_mode=s.SMART_SEARCH,
        machine_type=k['machine_type'],time_limit_sec=.5,
        final_candidate_callback=finals.append,raw_candidate_callback=seen.append)
    assert result and seen and finals
    # The observer publishes proposals; admission is still independent.
    assert any(f.CandidateStore(ctx).offer(p,'native_raw',(),f.Deadline(2)) for p in seen)
    assert all(f.CandidateStore(ctx).offer(p,'native_final',(),f.Deadline(2)) for p in finals)
