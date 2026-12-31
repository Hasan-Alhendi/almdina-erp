from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting import v1_search as s
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext

def test_native_reuses_auto_seed(monkeypatch):
    c,p=fixture(); pieces,k=c.read(); k['mode']=s.SMART_SEARCH; c=ProblemContext.capture(pieces,k)
    seen=[]
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:False)
    monkeypatch.setattr(s,'auto_fast',lambda *a,**kw:p)
    def native(*a,**kw):
        seen.extend(kw['seed_plans']); return p
    monkeypatch.setattr(s,'optimize_plan',native)
    s.search(c,2,isolated=False)
    assert seen

def test_checkpoint_shape_dispatch(monkeypatch):
    c,p=fixture(); pieces,k=c.read(); pieces[0]['piece_type']='L-Shaped Corner'; c=ProblemContext.capture(pieces,k)
    seen=[]
    monkeypatch.setattr(s.checkpoint_engine,'eligible',lambda *a:True)
    monkeypatch.setattr(s.checkpoint_engine,'try_optimize',lambda *a:seen.append(True))
    monkeypatch.setattr(s,'geometry_eligible',lambda *a:False)
    monkeypatch.setattr(s,'optimize_plan',lambda *a,**kw:None)
    s.search(c,2,isolated=False)
    assert seen
