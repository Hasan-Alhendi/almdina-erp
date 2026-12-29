from copy import deepcopy
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline, run_operators


def test_independent_operator_has_no_parent():
    c,p=fixture(); s=CandidateStore(c)
    def seed(*args): yield p
    def independent(ctx,b,inputs):
        assert not inputs
        yield p
    trace=run_operators(c,Deadline(10),s,[('seed',seed),('independent',independent,False)])
    assert trace[1]['inputs']==() and trace[1]['error'] is None


def test_oversize_candidate_does_not_evict_incumbent():
    c,p=fixture(); s=CandidateStore(c,max_bytes=100000); b=Deadline(10)
    assert s.offer(p,'seed',(),b)
    q=deepcopy(p); q['padding']='x'*200000
    assert not s.offer(q,'other',(),b)
    assert s.snapshot()[0].operator=='seed'


def test_checkpoint_label_bypass_characterization():
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
    from almdina_erp.almdina_erp.infrastructure.cutting import checkpoint_engine
    from unittest.mock import patch
    c,p=fixture(); pieces,settings=c.read(); p['method_label']='MASAR Checkpoint 122'
    with patch.object(checkpoint_engine,'corner_errors',return_value=['sentinel industrial rejection']):
        adapter=DomainCuttingEngineAdapter()
        assert 'sentinel industrial rejection' in adapter.validate(p,pieces,100,100)
        p['method_label']='renamed'
        assert 'sentinel industrial rejection' not in adapter.validate(p,pieces,100,100)
