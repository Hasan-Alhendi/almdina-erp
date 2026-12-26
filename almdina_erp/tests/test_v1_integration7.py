"""Manufacturing and source integrity witnesses for formerly quarantined cohorts."""
from copy import deepcopy
import json
import pytest
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import CandidateStore, Deadline, ProblemContext
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.optimizer import optimize_plan
from almdina_erp.almdina_erp.domain.cutting.machining_overlay import MACHINING_ADDONS
from almdina_erp.tests.test_v1_application import test_application_roundtrip as application_roundtrip


def addon_row(addon):
    return dict(width_cm=30,length_cm=40,qty=2,piece_type='Regular',allow_rotation=1,
                piece_instance_id='addon', **{addon.enabled_field:1,addon.side_field:'edge_long_left',
                addon.offset_field:3,addon.width_field:2,addon.start_field:2,addon.length_field:20})


def source_plan(rows, width=80, height=60):
    pieces=expand_piece_groups(rows)
    ctx=ProblemContext.capture(pieces,dict(width=width,height=height,kerf=.3,trim=0,
        machine_type='CNC Router',mirroring_allowed=False,remnant=[30,30,.09]))
    return ctx,optimize_plan(pieces,width,height,.3,machine_type='CNC Router',time_limit_sec=1)


@pytest.mark.parametrize('addon',MACHINING_ADDONS,ids=lambda a:a.kind)
def test_source_bound_addon(addon):
    ctx,plan=source_plan([addon_row(addon)])
    store=CandidateStore(ctx)
    assert store.offer(plan,'native',(),Deadline(3))
    saved=store.snapshot()
    for key,value in ((addon.enabled_field,0),(addon.width_field,99),(addon.side_field,'edge_width_top')):
        bad=deepcopy(plan); bad['sheets'][0]['pieces'][0][key]=value
        assert not store.offer(bad,'tampered',(),Deadline(3))
        assert store.snapshot()==saved


@pytest.mark.parametrize('addon',MACHINING_ADDONS,ids=lambda a:a.kind)
def test_addon_application_roundtrip(addon,tmp_path):
    application_roundtrip(80,60,.2,[addon_row(addon)],tmp_path)


def test_special_interior_reservation_and_cut_area():
    raw=dict(version=1,kind='polygon',units='cm',exact=True,blank_width_cm=30,blank_length_cm=40,
             reservation='blank',points=[[5,5],[25,5],[25,35],[5,35]])
    row=dict(width_cm=30,length_cm=40,qty=1,piece_type='Special',piece_instance_id='special',
             special_shape_geometry_json=json.dumps(raw),allow_rotation=0)
    ctx,plan=source_plan([row]); store=CandidateStore(ctx)
    assert store.offer(plan,'native',(),Deadline(3))
    result=store.snapshot()[0].plan
    assert result['envelope_area_m2']==pytest.approx(.12)
    assert result['finished_geometry_area_m2']==pytest.approx(.06)
    assert result['reserved_material_area_m2']==pytest.approx(.12)
    bad=deepcopy(plan); bad['sheets'][0]['pieces'][0]['special_shape_geometry_json']=''
    assert not store.offer(bad,'tampered',(),Deadline(3))


def test_double_source_metadata():
    row=dict(width_cm=30,length_cm=40,qty=2,piece_type='Regular',piece_instance_id='double',
             extra_double=1,extra_double_reference_sides='["edge_width_top"]')
    ctx,plan=source_plan([row]); store=CandidateStore(ctx)
    assert store.offer(plan,'native',(),Deadline(3))
    bad=deepcopy(plan); bad['sheets'][0]['pieces'][0]['extra_double_reference_sides']='["edge_long_left"]'
    assert not store.offer(bad,'tampered',(),Deadline(3))


def test_partial_ipc_frame_cannot_extend_operator_deadline(monkeypatch):
    """Poll/readiness does not mean a complete serialized candidate arrived."""
    import time
    from multiprocessing.connection import Connection
    from almdina_erp.almdina_erp.domain.cutting.v1_foundation import run_operators
    ctx,plan=source_plan([dict(width_cm=30,length_cm=40,qty=1,piece_instance_id='ipc')])
    store=CandidateStore(ctx); assert store.offer(plan,'seed',(),Deadline(3))
    old=store.snapshot()
    def interrupted_send(self,buf):
        import struct
        self._send(struct.pack('!i',len(buf)))
        time.sleep(.6)
        self._send(buf)
    def producer(*args):
        # Only the forked child is modified; the parent must not block reading.
        Connection._send_bytes=interrupted_send
        yield plan
    started=time.monotonic()
    trace=run_operators(ctx,Deadline(.12),store,[('partial',producer)])
    assert time.monotonic()-started < .35
    assert store.snapshot()==old
    assert trace[0]['accepted']==0
