from copy import deepcopy
import pytest
from almdina_erp.tests.test_v1_geometry import context
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline, run_operators
from almdina_erp.almdina_erp.domain.cutting.v1_search import search

@pytest.mark.parametrize('field,value,level',[('resource_kind','OFFCUT','piece'),('applied_trim_width_cm',999,'sheet'),('placement_rotation_deg',17,'piece'),('material_id','wrong','piece')])
def test_extra_metadata(field,value,level):
    c=context('P5-L-different'); plans,_,_=search(c,3)
    assert plans
    p=deepcopy(plans[0].plan); sh=p['sheets'][0]; target=sh if level=='sheet' else sh['pieces'][0]; target[field]=value
    assert not CandidateStore(c).offer(p,'tampered',(),Deadline(3))

def test_explicit_provenance():
    c,p=fixture(); s=CandidateStore(c); b=Deadline(5); assert s.offer(p,'seed',(),b)
    trace=run_operators(c,b,s,[('independent',lambda *a:[p])]); assert trace[0]['offered_ids']==(1,) and trace[0]['inputs']==()

def test_shared_entry():
    for c in (fixture()[0],context('P5-realistic-mixed')):
        plans,trace,details=search(c,5); assert plans
        assert any(t['operator']=='alns' and t['inputs'] for t in trace)
