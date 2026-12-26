from copy import deepcopy
import pytest
from almdina_erp.tests.geometry_nesting_cases import CASES, source_rows
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext, CandidateStore, Deadline
from almdina_erp.almdina_erp.domain.cutting.unified_nesting import search, Constraints
import time

def context(name):
    w,h,_,_=CASES[name]
    return ProblemContext.capture(expand_piece_groups(source_rows(name)),dict(width=w,height=h,kerf=.3,trim=0,machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09]))

def test_l_handoff():
    from almdina_erp.almdina_erp.domain.cutting.v1_geometry import search_geometry
    c=context('P5-L-different'); candidates,trace,details=search_geometry(c,5)
    assert candidates and trace[1]['inputs']==(1,)
    assert trace[1]['error'] is None
    assert details["consumed"] == 1
    assert len(candidates[0].plan['sheets'])==1

@pytest.mark.parametrize('label',['MASAR Checkpoint 122','MASAR Unified','renamed'])
def test_source_notch_tamper(label):
    c=context('P5-L-different'); p,k=c.read(); plans,_=search(p,Constraints(k['width'],k['height'],k['kerf']),time.monotonic()+2)
    assert plans
    good=plans[0]; assert CandidateStore(c).offer(good,'geometry',(),Deadline(3))
    bad=deepcopy(good); bad['method_label']=label
    bad['sheets'][0]['pieces'][0]['clipped_corner_width_cm']+=1
    assert not CandidateStore(c).offer(bad,'geometry',(),Deadline(3))

@pytest.mark.parametrize('name',['P5-clip-different','P5-many-guests','P5-realistic-mixed'])
def test_other_geometry(name):
    from almdina_erp.almdina_erp.domain.cutting.v1_geometry import search_geometry
    candidates,trace,details=search_geometry(context(name),8)
    assert candidates
    assert details['consumed'] == trace[1]['inputs'][0]

def glass_context():
    from almdina_erp.tests.joint_nesting_cases import glass
    rows=[dict(glass(48,48,margin=10),piece_instance_id='frame'),*source_rows('P5-L-different')]
    return ProblemContext.capture(expand_piece_groups(rows),dict(width=48,height=48,kerf=.3,trim=0,machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09]))

def test_glass_hosts():
    from almdina_erp.almdina_erp.domain.cutting.v1_geometry import search_geometry
    c=glass_context(); candidates,trace,details=search_geometry(c,8)
    assert candidates
    plan=candidates[0].plan
    assert len(plan['sheets'])==1
    assert sum(p.get('glass_host_piece_id')==1 for p in plan['sheets'][0]['pieces'])==2
    bad=deepcopy(plan); bad['sheets'][0]['pieces'][1]['glass_host_piece_id']=999
    assert not CandidateStore(c).offer(bad,'geometry',(),Deadline(3))
