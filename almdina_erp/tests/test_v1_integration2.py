from almdina_erp.almdina_erp.domain.cutting.v1_foundation import *
from almdina_erp.tests.test_v1_safety import fixture

def test_isolated_diagnostics():
    c,p=fixture(); details={}
    def op(ctx,b,inputs):
        details['stage']='executed'
        yield p
    trace=run_operators(c,Deadline(2),CandidateStore(c),[('producer',op,False)],isolated=True,diagnostics=details)
    assert details['stage']=='executed' and trace[0]['accepted']==1
