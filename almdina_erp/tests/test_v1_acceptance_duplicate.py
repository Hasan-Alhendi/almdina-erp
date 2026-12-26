"""An exact retransmission must not spend the validation budget again."""
from copy import deepcopy
from almdina_erp.tests.test_v1_integration8 import case, raw, cp
from almdina_erp.almdina_erp.domain.cutting import v1_foundation as f


def test_exact_retransmission_does_not_repeat_validation(monkeypatch):
    ctx,pieces,k=case()
    plan=cp._materialize(raw(),pieces,50,60,.3,k['remnant'])
    original=f.validate_plan
    calls=[]
    def counted(*a,**kw):
        calls.append(1)
        return original(*a,**kw)
    monkeypatch.setattr(f,'validate_plan',counted)
    store=f.CandidateStore(ctx)
    assert store.offer(plan,'native',(),f.Deadline(3))
    before=store.snapshot()
    assert not store.offer(deepcopy(plan),'native',(),f.Deadline(3))
    assert len(calls)==1
    bad=deepcopy(plan)
    first=bad['sheets'][0]['pieces'][0]
    bad['sheets'][0]['pieces'][1].update(x=first['x'],y=first['y'])
    assert not store.offer(bad,'bad',(),f.Deadline(3))
    assert len(calls)==2
    assert store.snapshot()==before


def test_custom_gate_still_runs_on_retransmission():
    ctx,pieces,k=case()
    plan=cp._materialize(raw(),pieces,50,60,.3,k['remnant'])
    calls=[]
    def validate(p):
        calls.append(1)
        return True
    store=f.CandidateStore(ctx,validate=validate)
    assert store.offer(plan,'native',(),f.Deadline(3))
    assert not store.offer(plan,'native',(),f.Deadline(3))
    assert len(calls)==2

