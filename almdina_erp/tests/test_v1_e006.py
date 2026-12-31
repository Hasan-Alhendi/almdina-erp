import pytest
from almdina_erp.tests.test_v1_safety import fixture
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore,Deadline
from almdina_erp.almdina_erp.domain.cutting.optimizer import _free_rectangles_for_sheet

def test_metrics_semantics():
 c,p=fixture(); p['complexity']=-999; p['sheets'][0]['free_rects']=[dict(x=0,y=0,w=999,h=999)]
 s=CandidateStore(c); assert s.offer(p,'seed',(),Deadline(5)); q=s.snapshot()[0].plan
 assert q['complexity']>0
 assert q['finished_geometry_area_m2'] == pytest.approx(q['used_area_m2'])
 assert q['sheets'][0]['free_rects']==_free_rectangles_for_sheet(q['sheets'][0])

def test_lineage_copy():
 c,p=fixture(); s=CandidateStore(c); assert s.offer(p,'seed',(),Deadline(5)); s.lineage[1]=('fake',()); assert s.lineage[1]==('seed',())
