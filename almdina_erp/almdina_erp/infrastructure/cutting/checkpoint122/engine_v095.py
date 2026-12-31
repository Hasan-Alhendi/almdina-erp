"""v0.9.5 incremental experiment from verified MASAR incumbent (no reference)."""
from time import perf_counter
from engine import parse,validate
from deep_experiments import deserialize,serialize,quality
from scorecard import score
from integrated_engine import solve_integrated, quality_gate
from partition_search import search
from sequence_pair import search as single_search
from polish import polish
from verify_results import verify_plan

def improve(case,incumbent,profile='full'):
    start=perf_counter();verify_plan(case,incumbent);W,H,K,T,N,parts=parse(case)
    cap=(W-2*T+K)*(H-2*T+K);lower=(sum((p.w+K)*(p.h+K) for p in parts)+cap-1)//cap
    raw=deserialize(case,incumbent);result=incumbent;events=[];smoke=profile=='smoke'
    if len(raw[0])>lower:
        budget=.15 if smoke else (14 if len(raw[0])==2 and len(parts)<=18 else 3)
        deadline=perf_counter()+budget
        if len(raw[0])==2 and len(parts)<=18:
            cand,row=single_search(parts,W,H,K,T,N,deadline,max_iterations=700000)
        else:
            cand,row=search(raw,parts,W,H,K,T,N,deadline)
        if cand is not None:
            validate(cand,parts,W,H,K,T,N);r=serialize(cand,len(parts));verify_plan(case,r)
            if r['boards']>=incumbent['boards']:raise ValueError('invalid reduction')
            raw,result=cand,r;row.update(accepted=True,reason='reduced',accepted_sheets=r['sheets'])
        events.append(row)
    else:events.append(dict(engine='area_bound',reason='area_bound_reached',accepted=False,seconds=0))
    reduction_s=perf_counter()-start
    # Same-count candidates must preserve the largest single remnant as well as
    # the previous Pareto guards. If no change, keep the exact incumbent.
    t=perf_counter()
    raw2,changes,decisions=polish(raw,parts,W,H,K,T,N,t+(.06 if smoke else .25),'structured',performance=True)
    candidate=serialize(raw2,len(parts));verify_plan(case,candidate)
    ok,reason,better,worse=quality_gate(case,candidate,result,quality(case,candidate),quality(case,result))
    if ok:
        cq,_=score(case,candidate);iq,_=score(case,result)
        if cq['largest_remnant_m2']+1e-8<iq['largest_remnant_m2']:
            ok=False;reason='largest_single_remnant_regression';worse.append('largest_remnant_m2')
    if ok:result=candidate
    verify_plan(case,result)
    return dict(baseline=incumbent,result=result,area_lower_bound=lower,search_trace=events,final_polish=dict(accepted=ok,reason=reason,improved=better,regressed=worse,changed_boards=changes,decisions=decisions),
                reduction_s=reduction_s,geometry_s=perf_counter()-t,seconds=perf_counter()-start)

def fresh(case,profile='full',backend='scipy'):
    base=solve_integrated(case,profile,backend)
    return improve(case,base['result'],profile)
