"""Single cold engine, two internal construction strategies.
A complete fresh seed is preserved; a same-count replacement requires strict
geometry dominance. No original production optimizer or archive input.
"""
from time import perf_counter
from math import isfinite
from unified114 import optimize as structured
from constructive115c import construct
from engine import parse
from conservative_bound import lower_bound
from verify_results import verify_plan
from supervised_search import quality
import subprocess
from symmetry_polish import order_gate
from remnant_shape import shape_gate

def optimize(case,budget=1.0):
    if not isfinite(budget) or budget<=0:raise ValueError('budget')
    t=perf_counter()
    initial,seed_trace=structured(case,min(.2,budget*.60))
    verify_plan(case,initial)
    first=perf_counter()-t
    W,H,K,T,N,parts=parse(case)
    bound=lower_bound(parts,W,H,K,T)
    if bound>initial['boards']:raise ValueError('bound contradicts feasible result')
    trace=dict(initial_boards=initial['boards'],lower_bound=bound,structured=seed_trace,first_feasible_seconds=first,decision='bound_reached')
    best=initial
    remain=budget-(perf_counter()-t)
    if initial['boards']>bound and remain>.10:
        # Reserve time for independent validation and full-order geometry gate.
        reserve=min(.15,remain*.25)
        try:
            p,ct=construct(case,remain-reserve)
        except (TimeoutError,subprocess.TimeoutExpired) as e:
            trace.update(decision='compiled_timeout_preserved',error=str(e),seconds=perf_counter()-t)
            return initial,trace
        except subprocess.CalledProcessError as e:
            if e.returncode!=3:raise
            trace.update(decision='compiled_no_solution_preserved',seconds=perf_counter()-t)
            return initial,trace
        verify_plan(case,p);trace['compiled']=ct;trace['compiled_boards']=p['boards']
        if p['boards']<initial['boards']:
            best=p;trace['decision']='fewer_boards'
        elif p['boards']==initial['boards']:
            om,os=quality(case,initial);nm,ns=quality(case,p)
            imp,reg=order_gate(nm,om);shape_ok=shape_gate(ns,os)
            trace.update(improved=imp,regressed=reg,shape_ok=shape_ok)
            if imp and not reg and shape_ok:
                best=p;trace['decision']='strict_geometry_gain'
            else:trace['decision']='same_count_preserved'
        else:trace['decision']='more_boards_rejected'
    elif initial['boards']>bound:trace['decision']='budget_preserved'
    verify_plan(case,best);trace['seconds']=perf_counter()-t
    return best,trace
