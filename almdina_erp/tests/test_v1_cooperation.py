from collections import Counter
from almdina_erp.almdina_erp.domain.cutting.v1_foundation import ProblemContext, Deadline, CandidateStore, run_operators, Produced
from almdina_erp.almdina_erp.domain.cutting.optimizer import optimize_plan
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.same_count_layout_search import improve_fixed_board_layout
from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan, placement_permission_errors
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import manufacturing_export_rejection


def test_native_seed_reaches_real_alns():
    pieces = expand_piece_groups([dict(width_cm=20, length_cm=30, qty=20, piece_type='Regular', piece_instance_id='a')])
    context = ProblemContext.capture(pieces, dict(width=100, height=100, kerf=.3,machine_type="CNC Router",mirroring_allowed=False,remnant=[30,30,.09],trim=0))
    def valid(plan):
        return (not validate_plan(plan, pieces, 100, 100, kerf_cm=.3)
                and not placement_permission_errors(plan, pieces, mirroring_allowed=False)
                and not manufacturing_export_rejection(plan)
                and Counter(p['piece_instance_id'] for s in plan['sheets'] for p in s['pieces'])
                == Counter(p['piece_instance_id'] for p in pieces))
    store = CandidateStore(context, valid)
    diagnostics = {}
    def native(ctx, budget, candidates):
        p, c = ctx.read()
        yield optimize_plan(p, c['width'], c['height'], c['kerf'], machine_type='CNC Router')
    def alns(ctx, budget, candidates):
        p, c = ctx.read()
        assert candidates
        plans, trace = improve_fixed_board_layout(candidates[0].plan, p, c['width'], c['height'], c['kerf'], deadline=budget.end, cancelled=budget.cancelled)
        diagnostics["alns"] = trace
        yield from (Produced(plan,(candidates[0].serial,)) for plan in plans)
    trace = run_operators(context, Deadline(5), store, [('native', native), ('alns', alns)], diagnostics=diagnostics)
    assert store.snapshot() and all(valid(c.plan) for c in store.snapshot())
    assert trace[1]['inputs'] == (1,) and diagnostics['alns']['stop'] != 'invalid_incumbent'
    assert diagnostics['alns']['attempts'] > 0
