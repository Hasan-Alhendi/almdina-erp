from copy import deepcopy
import json
import pytest
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting import v1_foundation as f, v1_search as s
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.optimizer import optimize_plan
from almdina_erp.almdina_erp.infrastructure.cutting import checkpoint_engine as cp


def test_gallery_is_not_an_unvalidated_nested_payload():
    c,p=fixture(); bad=deepcopy(p); bad['sheets'][0]['pieces'].clear()
    p['smart_candidates']=[bad]; p['smart_research_candidates']=[bad]
    st=f.CandidateStore(c); assert st.offer(p,'native',(),f.Deadline(2))
    q=st.snapshot()[0].plan
    assert 'smart_candidates' not in q and 'smart_research_candidates' not in q


def test_native_gallery_is_offered_individually(monkeypatch):
    c,p=fixture(); q=deepcopy(p)
    for row in q['sheets'][0]['pieces']: row['y']-=10 if row['y']>=10 else 0
    bad=deepcopy(p); bad['sheets'][0]['pieces'].clear()
    p['smart_candidates']=[q,bad]
    monkeypatch.setattr(s,'optimize_plan',lambda *a,**kw:p)
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:False)
    monkeypatch.setattr(s,'geometry_eligible',lambda *a:False)
    monkeypatch.setattr(s,'improve_fixed_board_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(s,'refine_system_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(s,'refine_pattern_layout',lambda *a,**kw:([],{}))
    out,trace,_=s.search(c,3,isolated=False)
    native=next(t for t in trace if t['operator']=='native')
    assert native['accepted']==2 and native['rejected']==1
    assert len(out)==2 and all('smart_candidates' not in x.plan for x in out)


def test_same_geometry_better_rank_replaces_not_loses_incumbent():
    c,p=fixture(); q=deepcopy(p); q['method_key']='MaxRects Best Short Side'
    p['method_key']='MaxRects Bottom Left'
    st=f.CandidateStore(c); b=f.Deadline(3)
    assert st.offer(p,'native',(),b); assert st.offer(q,'checkpoint',(),b)
    assert len(st.snapshot())==1 and st.snapshot()[0].operator=='checkpoint'
    assert st.snapshot()[0].plan['industrial_rank'][-1]==3
    assert st.lineage[1]==('native',())
    assert not st.offer(p,'native',(),b)

@pytest.mark.parametrize('kind',['L-Shaped Corner','Clipped Corner','Special'])
def test_native_checkpoint_canonical_projection(kind):
    row=dict(width_cm=60,length_cm=80,qty=1,piece_instance_id='shape',piece_type=kind,allow_rotation=True)
    if kind=='Special': row['special_shape_geometry_json']=json.dumps(dict(version=1,kind='polygon',units='cm',exact=True,blank_width_cm=60,blank_length_cm=80,points=[[0,0],[60,0],[45,80],[0,80]]))
    else: row.update(clipped_corner_position='Top Left',clipped_corner_width_cm=20,clipped_corner_length_cm=30)
    pieces=expand_piece_groups([row]); c=f.ProblemContext.capture(pieces,dict(width=121.4,height=243.4,kerf=.5,trim=.3,machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09]))
    # Actual Checkpoint materialization contract; worker execution tested separately.
    raw=dict(requested=1,unplaced=0,boards=1,sheets=[[dict(id='0:0:1',x=0,y=0,w=80,h=60)]])
    p=cp._materialize(raw,pieces,121.4,243.4,.5,[30,30,.09])
    assert f.CandidateStore(c).offer(p,'checkpoint122',(),f.Deadline(3))
    bad=deepcopy(p); bad['sheets'][0]['pieces'][0]['original_w']=999
    assert not f.CandidateStore(c).offer(bad,'checkpoint122',(),f.Deadline(3))


def test_panel_saw_rejects_non_guillotine(monkeypatch):
    c,p=fixture(); pieces,k=c.read(); k['machine_type']='Panel Saw'; c=f.ProblemContext.capture(pieces,k)
    # Independence from producer label/method is essential; prove gate invoked.
    monkeypatch.setattr(f,'is_guillotine',lambda *a:False,raising=False)
    assert not f.CandidateStore(c).offer(p,'native',(),f.Deadline(3))


def test_streaming_native_preserves_valid_candidate_before_timeout(monkeypatch):
    import time
    c,p=fixture(); pieces,k=c.read(); k['mode']=s.SMART_SEARCH; c=f.ProblemContext.capture(pieces,k)
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:False)
    monkeypatch.setattr(s,'geometry_eligible',lambda *a:False)
    monkeypatch.setattr(s,'auto_fast',lambda *a,**kw:p)
    q=deepcopy(p)
    for row in q['sheets'][0]['pieces']: row['y']-=10
    def native(*args,**kwargs):
        kwargs['final_candidate_callback'](q)
        time.sleep(1)
        return p
    monkeypatch.setattr(s,'optimize_plan',native)
    monkeypatch.setattr(s,'improve_fixed_board_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(s,'refine_system_layout',lambda *a,**kw:([],{}))
    monkeypatch.setattr(s,'refine_pattern_layout',lambda *a,**kw:([],{}))
    out,trace,_=s.search(c,.5)
    assert any(x.plan['sheets'][0]['pieces'][0]['y']==q['sheets'][0]['pieces'][0]['y'] for x in out)
    assert next(t for t in trace if t['operator']=='native')['error']=='Timeout'


def test_native_stream_callback_real():
    c,p=fixture(); pieces,k=c.read(); observed=[]
    result=optimize_plan(pieces,k['width'],k['height'],k['kerf'],selected_mode='Smart Search',machine_type=k['machine_type'],time_limit_sec=.4,final_candidate_callback=observed.append)
    assert observed and result['smart_candidates']
    assert all(f.CandidateStore(c).offer(q,'native',(),f.Deadline(2)) for q in observed)


def test_geometry_stream_callback_real():
    import time
    from almdina_erp.tests.test_v1_geometry import context
    c=context('P5-L-different'); pieces,k=c.read(); observed=[]
    from almdina_erp.almdina_erp.domain.cutting.unified_nesting import search,Constraints
    plans,_=search(pieces,Constraints(k['width'],k['height'],k['kerf']),time.monotonic()+.5,final_candidate_callback=observed.append)
    assert observed and plans
    assert all(f.CandidateStore(c).offer(q,'geometry',(),f.Deadline(2)) for q in observed)


def test_checkpoint_timeout_preserves_native_opportunity(monkeypatch):
    import time
    c,p=fixture()
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:True)
    def blocked(*a): time.sleep(1)
    monkeypatch.setattr(s.checkpoint_engine,'try_optimize',blocked)
    monkeypatch.setattr(s,'optimize_plan',lambda *a,**k:p)
    monkeypatch.setattr(s,'geometry_eligible',lambda *a:False)
    monkeypatch.setattr(s,'improve_fixed_board_layout',lambda *a,**k:([],{}))
    out,trace,_=s.search(c,1)
    assert trace[0]['operator']=='checkpoint122' and trace[0]['error']=='Timeout'
    assert any(t['operator']=='native' and t['accepted'] for t in trace) and out


def test_continue_validates_context_seeds_and_preserves_incumbent():
    c,p=fixture(); pieces,k=c.read(); k.update(mode=s.SMART_SEARCH,seed_plans=[p],search_round=1)
    ctx=f.ProblemContext.capture(pieces,k)
    out,trace,_=s.search(ctx,.2,initial_plans=(p,))
    st=f.CandidateStore(ctx); assert st.offer(p,'seed',(),f.Deadline(2))
    assert out and tuple(out[0].plan['industrial_rank'])<=tuple(st.snapshot()[0].plan['industrial_rank'])
    bad=deepcopy(p); bad['sheets'][0]['pieces'][0]['x']=-999
    k['seed_plans']=[bad]
    with pytest.raises(ValueError): s.search(f.ProblemContext.capture(pieces,k),1)
