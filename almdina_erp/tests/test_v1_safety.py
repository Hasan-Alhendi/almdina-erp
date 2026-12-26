from copy import deepcopy
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import *
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.optimizer import optimize_plan


def fixture():
    p = expand_piece_groups([dict(width_cm=20,length_cm=30,qty=4,piece_type='Regular',piece_instance_id='a')])
    c = ProblemContext.capture(p, dict(width=100,height=100,kerf=.3,machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09],trim=0))
    return c, optimize_plan(p,100,100,.3,machine_type='CNC Router')


def test_safety():
    c,p=fixture(); b=Deadline(10); s=CandidateStore(c, max_candidates=1)
    for bad in ('missing','duplicate','partial'):
        q=deepcopy(p)
        if bad=='missing': q['sheets'][0]['pieces'].pop()
        if bad=='duplicate': q['sheets'][0]['pieces'].append(q['sheets'][0]['pieces'][0])
        if bad=='partial': q['unplaced']=[{}]
        assert not s.offer(q,'x',(),b)
    assert not s.offer(p,'x',(99,),b)
    assert s.offer(p,'x',(),b)
    assert not s.offer(p,'x',(),b)
    assert len(s.snapshot())==1
    def broken(*args): raise RuntimeError('test')
    def next_op(*args): yield p
    t=run_operators(c,b,s,[('broken',broken),('next',next_op)])
    assert t[0]['error']=='RuntimeError' and len(t)==2
    assert len(s.snapshot())==1


def test_expiry_during_validation():
    c,p=fixture(); flag=[False]; b=Deadline(10,cancelled=lambda:flag[0])
    def validate(plan): flag[0]=True; return True
    s=CandidateStore(c,validate)
    assert not s.offer(p,'x',(),b)
    assert not s.snapshot()
