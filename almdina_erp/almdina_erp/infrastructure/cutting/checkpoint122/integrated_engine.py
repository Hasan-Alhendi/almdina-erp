"""One fresh engine policy. Strict feasibility, board count first, then Pareto quality."""
from time import perf_counter
from random import Random
from engine import parse,pack,solve,validate
from deep_experiments import deserialize,serialize,quality
from portfolio_experiments import execute
from evaluation import compare
from polish import polish
from intelligent_search import SORTS
from verify_results import verify_plan

def quality_gate(case, candidate, incumbent, cq, iq):
    if candidate['boards']<incumbent['boards']:return True,'fewer_boards',[],[]
    if candidate['boards']>incumbent['boards']:return False,'more_boards',[],[]
    ok,better,worse=compare(cq,iq)
    # Do not accept an apparent similarity gain caused by splitting equal-sized pieces.
    from collections import Counter
    def samples(r):
        return sum(n for s in r['sheets'] for n in Counter(tuple(sorted((p['w'],p['h']))) for p in s).values() if n>1)
    if samples(candidate)<samples(incumbent):worse.append('similarity_coverage')
    if cq['rapid_xy_cm']>iq['rapid_xy_cm']+1e-7:worse.append('rapid_xy_proxy')
    # Additional guard is conservative; engine does not optimize proxy alone.
    return ok and not worse,'geometry_dominates' if ok and not worse else 'tradeoff' if worse else 'no_gain',better,worse

def solve_integrated(case,profile='full',backend='scipy'):
    start=perf_counter();smoke=profile=='smoke'
    base=solve(case,.4 if smoke else 3,performance=True,hard_seconds=.25 if smoke else 2)
    verify_plan(case,base)
    config=dict(id='adaptive_portfolio',kind='portfolio',seconds=.75 if smoke else 8,trials=12 if smoke else 240,backend=backend)
    extension=execute(case,base,config)
    incumbent=extension['candidate'];iq=quality(case,incumbent)
    W,H,K,T,N,parts=parse(case);lower=base['lower_bound'];rng=Random(94017);events=[]
    # Whole-order diversified bounded restarts. Target one fewer board if feasible.
    # When at bound, compare equal-count alternatives, never reference layouts.
    search_start=perf_counter();deadline=search_start+(.15 if smoke else 1.25)
    seen=set()
    for i in range(4 if smoke else 24):
        if perf_counter()>=deadline:break
        target=max(lower,incumbent['boards']-1) if i%3!=2 else incumbent['boards']
        name,key=SORTS[i%len(SORTS)]
        ordered=list(parts);rng.shuffle(ordered)
        if i%4!=3:ordered.sort(key=key,reverse=True)
        else:name='random'
        mode=('maxrects','guillotine_h','guillotine_v')[(i//2)%3];score=('area','short')[i%2]
        signature=(target,mode,score,tuple(p.id for p in ordered))
        t=perf_counter();row=dict(engine='global_restart_v094',trial=i+1,target=target,mode=mode,sort=name,score=score,accepted=False)
        if signature in seen:row['reason']='duplicate'
        else:
            seen.add(signature);raw=pack(ordered,W,H,K,T,target,mode,score,deadline)
            if raw is None:row['reason']='timeout'
            elif raw[1]:row.update(reason='incomplete',unplaced=len(raw[1]))
            else:
                validate(raw,parts,W,H,K,T,N);candidate=serialize(raw,len(parts));verify_plan(case,candidate)
                cq=quality(case,candidate);ok,reason,better,worse=quality_gate(case,candidate,incumbent,cq,iq)
                row.update(accepted=ok,reason=reason,boards=candidate['boards'],unplaced=0,improved=better,regressed=worse)
                if ok:incumbent,iq=candidate,cq;row['accepted_sheets']=candidate['sheets']
        row['seconds']=perf_counter()-t;events.append(row)
    global_s=perf_counter()-search_start
    t=perf_counter()
    raw,changes,decisions=polish(deserialize(case,incumbent),parts,W,H,K,T,N,t+(.15 if smoke else .85),'structured',performance=True)
    candidate=serialize(raw,len(parts));verify_plan(case,candidate);cq=quality(case,candidate)
    ok,reason,better,worse=quality_gate(case,candidate,incumbent,cq,iq)
    if ok:incumbent,iq=candidate,cq
    geometry_s=perf_counter()-t
    verify_plan(case,incumbent)
    return dict(result=incumbent,baseline=base,extension_plan=extension['candidate'],extension=extension,
        global_trace=events,final_polish=dict(accepted=ok,reason=reason,improved=better,regressed=worse,changed_boards=changes,decisions=decisions),
        seconds=perf_counter()-start,baseline_s=base['seconds'],extension_s=extension['search_seconds'],post_reduction_s=extension['polish_seconds'],
        global_s=global_s,geometry_s=geometry_s)
