import pytest
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline

@pytest.mark.parametrize('key,value',[('placement_rotation_deg',37),('edge_long_left',1),('extra_liner',1),('original_w',999),('area_m2',999)])
def test_regular_source_integrity(key,value):
    c,p=fixture(); p['sheets'][0]['pieces'][0][key]=value
    assert not CandidateStore(c).offer(p,'bad',(),Deadline(5))

def test_regular_positive():
    c,p=fixture(); assert CandidateStore(c).offer(p,'seed',(),Deadline(5))

def test_zero_allocation_not_started():
    from almdina_erp.almdina_erp.domain.cutting.v1_foundation import run_operators
    c,p=fixture(); st=CandidateStore(c)
    def forbidden(*args): raise AssertionError('zero allocation entered')
    trace=run_operators(c,Deadline(5),st,[('zero',forbidden)],allocate=lambda *args:0)
    assert trace[0]['skipped']=='no_operator_budget' and trace[0]['error'] is None
