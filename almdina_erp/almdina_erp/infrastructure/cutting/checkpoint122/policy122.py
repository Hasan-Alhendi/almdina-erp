"""Generic cold lab policy. No historical plans, counts, or order-ID routing."""
from time import perf_counter
from engine import parse,validate
from deep_experiments import deserialize,serialize
from verify_results import verify_plan
from guarded115 import optimize as guarded
from portfolio120_base import optimize as base120
from solver_runtime120 import ensure_single_thread
from cover_search_v1 import type_key
from cover_search import search as cover
from priced_search import search as priced
from corner_replay121 import search as corner
from engine_v095 import fresh
from shape_search import search as shape
from supervised_search import admissible
from near122 import search as repair

def optimize(case,budget=30,*,observe=None):
    t=perf_counter();end=t+budget;ensure_single_thread()
    W,H,K,T,N,parts=parse(case)
    best,gt=guarded(case,min(1.,budget*.14));verify_plan(case,best)
    lb=gt['lower_bound'];ratio=len(set(map(type_key,parts)))/len(parts)
    events=[];first=perf_counter()-t
    if observe is not None: observe('guarded115',best)
    def rem():return end-perf_counter()
    def accept(p,label,started,detail):
        nonlocal best
        verify_plan(case,p)
        if p['boards']<lb:raise ValueError('bound contradiction')
        ok=p['boards']<best['boards'] or (p['boards']==best['boards'] and admissible(case,best,p))
        if ok:best=p
        if observe is not None: observe(label,p)
        events.append(dict(stage=label,accepted=ok,boards=best['boards'],seconds=perf_counter()-started,detail=detail))
    def run(label,fn,seconds,*args,seed_plan=None):
        if best['boards']<=lb or rem()<1.5:return
        b=min(seconds,rem()-1.35)
        if b<.4:return
        st=perf_counter();p=seed_plan or best
        q,tr=fn(deserialize(case,p),parts,W,H,K,T,N,lb,b,*args)
        if q is not None:
            validate(q,parts,W,H,K,T,N);accept(serialize(q,len(parts)),label,st,tr)
        else:events.append(dict(stage=label,accepted=False,boards=best['boards'],seconds=perf_counter()-st,detail=tr))
    # Start with established 120 cold portfolio then preserve its verified plan.
    if best['boards']>lb and rem()>2:
        st=perf_counter();p,tr=base120(case,min(8.5,rem()*.60));accept(p,'base120',st,tr)
    if best['boards']>lb and ratio<=.25:
        run('cover',cover,min(3.5,rem()*.30))
    if best['boards']>lb and 4<=best['boards']-1<=8 and ratio>.25 and rem()>18:
        st=perf_counter();seed=fresh(case,'full')['result'];accept(seed,'original_v095_seed',st,{})
        run('corner_fixed',corner,min(11.5,rem()-1.4),9607,[631,404,715],[2.,2.,8.],seed_plan=seed if seed['boards']==best['boards'] else None)
    if best['boards']>lb and rem()>2:
        run('priced',priced,min(9.5,rem()*.65))
    if best['boards']>lb and rem()>3:
        run('multi_board_near',repair,rem()-1.4)
    if rem()>.35:
        st=perf_counter();p,_,_,_,tr=shape(case,best,budget=min(.5,rem()-.2))
        accept(p,'shape',st,tr)
    verify_plan(case,best)
    return best,dict(initial=gt,lower_bound=lb,first_feasible_seconds=first,type_ratio=ratio,stages=events,seconds=perf_counter()-t)
