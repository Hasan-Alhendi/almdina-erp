from copy import deepcopy
import pytest
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext,CandidateStore,Deadline

def test_direct_context():
    with pytest.raises(ValueError): ProblemContext('[[], {}]')

def test_forged_metrics():
    c,p=fixture(); p.update(waste_area_m2=-999,used_area_m2=999,complexity=-999)
    s=CandidateStore(c); assert s.offer(p,'seed',(),Deadline(5))
    q=s.snapshot()[0].plan
    assert q['used_area_m2']==pytest.approx(.24) and q['waste_area_m2']==pytest.approx(.76) and q['complexity']>=0

def test_forged_regular_metadata():
    c,p=fixture(); p['sheets'][0]['pieces'][0]['material_id']='fake'
    assert not CandidateStore(c).offer(p,'seed',(),Deadline(5))

def test_forged_kerf():
    c,p=fixture(); p['kerf_cm']=99
    assert not CandidateStore(c).offer(p,'seed',(),Deadline(5))
