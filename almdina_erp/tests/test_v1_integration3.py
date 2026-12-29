from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting import v1_foundation as f
from copy import deepcopy

def test_malformed_identity_rejected():
    c,p=fixture(); del p['sheets'][0]['pieces'][0]['piece_instance_id']
    assert not f.CandidateStore(c).offer(p,'bad',(),f.Deadline(5))

def test_display_label_preserved():
    c,p=fixture(); p['sheets'][0]['pieces'][0]['display_label']='A'
    s=f.CandidateStore(c); assert s.offer(p,'seed',(),f.Deadline(5))
    assert s.snapshot()[0].plan['sheets'][0]['pieces'][0]['display_label']=='A'

def test_enrichment_envelope_integrity(monkeypatch):
    c,p=fixture(); orig=f.enrich_plan_metrics
    def bad(*a):
        q=orig(*a); q['envelope_area_m2']=-1; return q
    monkeypatch.setattr(f,'enrich_plan_metrics',bad)
    assert not f.CandidateStore(c).offer(p,'bad',(),f.Deadline(5))
