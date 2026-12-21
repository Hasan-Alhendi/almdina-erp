"""Cold rectangle engine. No reference layouts, order history, or native search."""
from time import perf_counter
from engine import solve
from shape_search import search
from verify_results import verify_plan
from scorecard import score

def optimize(case,budget=1.0):
    if budget<=0:raise ValueError('budget must be positive')
    start=perf_counter()
    plan=solve(case,seconds=budget*.75)
    if plan['unplaced']:raise ValueError('incomplete fresh search')
    verify_plan(case,plan)
    initial=perf_counter()-start
    trace={'packing_seconds':initial,'packing':plan['trace']}
    remain=budget-initial
    if remain>.04:
        plan,_,_,_,shape=search(case,plan,budget=remain)
        trace['shape']=shape
    verify_plan(case,plan)
    trace['search_seconds']=perf_counter()-start
    return plan,trace
