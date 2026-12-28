"""Explicit experimental geometry handoff; existing search and consolidation."""
from .v1_foundation import CandidateStore, Deadline, run_operators, Produced
from .unified_nesting import Constraints, search
from .nesting_consolidation import consolidate_nested_boards
from ..v1_ports import load_ports


def search_geometry(context, seconds, *, cancelled=lambda: False):
    pieces,c=context.read()
    limits=Constraints(c['width'],c['height'],c['kerf'],c['machine_type'],c['mirroring_allowed'],tuple(c['remnant']))
    budget=Deadline(seconds,cancelled=cancelled)
    store=CandidateStore(context)
    details={}
    def produce(ctx,b,inputs):
        plans,details['geometry']=search(pieces,limits,b.end,rectangle_packer=load_ports().pack_envelopes)
        yield from plans
    def refine(ctx,b,inputs):
        if not inputs: return
        parent=inputs[0]
        result=consolidate_nested_boards(parent.plan,pieces,limits.width,limits.height,limits.kerf,machine_type=limits.machine,mirroring_allowed=limits.mirror,deadline=b.end)
        details['consumed']=parent.serial
        details['changed']=result != parent.plan
        details['refinement_output']=result
        yield Produced(result,(parent.serial,))
    trace=run_operators(context,budget,store,[('geometry',produce,False),('consolidation',refine,True)],isolated=False)
    return store.snapshot(),trace,details
