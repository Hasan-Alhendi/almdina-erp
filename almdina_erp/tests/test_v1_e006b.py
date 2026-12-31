import time
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline, run_operators

def test_bounded_operator():
    c,p=fixture(); s=CandidateStore(c); assert s.offer(p,'seed',(),Deadline(5)); old=s.snapshot()
    def slow(*args):
        time.sleep(.5); yield p
    t=time.monotonic(); trace=run_operators(c,Deadline(.1),s,[('slow',slow)],isolated=True)
    assert time.monotonic()-t < .35
    assert s.snapshot()==old and trace[0]['error']=='Timeout'
