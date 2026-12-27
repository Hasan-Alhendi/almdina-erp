"""Explicit experimental rectangular handoff; no application dispatch."""
from .v1_foundation import CandidateStore, Deadline, run_operators, Produced
from .optimizer import optimize_plan
from .same_count_layout_search import improve_fixed_board_layout
from ..v1_ports import load_ports
from .checkpoint_geometry import corner_errors, special_errors, glass_errors
from .plan_portfolio import manufacturing_export_rejection

checkpoint_engine = load_ports().checkpoint


def search(context, seconds, *, cancelled=lambda: False):
    pieces,c = context.read()
    if any(p.get('piece_type') != 'Regular' for p in pieces) or c['machine_type'] != 'CNC Router' or c['mirroring_allowed']:
        raise ValueError('unsupported experimental cohort')
    budget = Deadline(seconds, cancelled=cancelled)
    store = CandidateStore(context)
    details = {}
    def native(ctx,b,inputs):
        yield optimize_plan(pieces,c['width'],c['height'],c['kerf'],machine_type=c['machine_type'],time_limit_sec=b.remaining(),selected_mode=c.get('mode','Auto'),exact_piece_limit=c.get('exact_piece_limit',5),seed_plans=tuple(c.get('seed_plans',())),search_round=c.get('search_round',0),min_remnant_width_cm=c['remnant'][0],min_remnant_length_cm=c['remnant'][1],min_remnant_area_m2=c['remnant'][2])
    def checkpoint(ctx,b,inputs):
        allocation = b.remaining()
        if not checkpoint_engine.eligible(pieces,c['machine_type'],'Smart Search',allocation,False,(),0,None):
            details['checkpoint']='ineligible'; return
        plan = checkpoint_engine.try_optimize(pieces,c['width'],c['height'],c['kerf'],allocation,c['remnant'],c['machine_type'],c.get('exact_piece_limit',5))
        details['checkpoint']='accepted_by_worker_gate' if plan else 'no_candidate'
        if plan:
            errors = corner_errors(plan,pieces) + special_errors(plan,pieces,c["kerf"]) + glass_errors(plan,pieces,c["kerf"])
            if not errors and not manufacturing_export_rejection(plan):
                yield plan
    def alns(ctx,b,inputs):
        if not inputs: return
        details['alns_parent']=inputs[0].serial
        plans, trace = improve_fixed_board_layout(inputs[0].plan,pieces,c['width'],c['height'],c['kerf'],deadline=b.end,cancelled=b.cancelled,machine_type=c['machine_type'],metric_kwargs=dict(zip(('min_remnant_width_cm','min_remnant_length_cm','min_remnant_area_m2'),c['remnant'])))
        details['alns']=trace
        yield from (Produced(p,(inputs[0].serial,)) for p in plans)
    trace=run_operators(context,budget,store,[('native',native,False),('checkpoint122',checkpoint,False),('alns',alns)],isolated=False)
    return store.snapshot(),trace,details
