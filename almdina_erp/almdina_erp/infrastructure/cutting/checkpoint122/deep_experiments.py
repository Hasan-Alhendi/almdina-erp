"""Isolated v0.9.1 research trials. Reference outputs never enter this module."""
from copy import deepcopy
from random import Random
from time import perf_counter
from engine import parse, cm, Rect, pack, validate, solve
from block import blocks
from ruin import ruin
from polish import polish
from verify_results import verify_plan
from geometry import metrics as geometry
from advanced import metrics as advanced
from manufacturing import metrics as manufacturing
from evaluation import DIRECTIONS, compare

def configurations(profile='full'):
    if profile=='smoke':
        return [dict(id='time_1',kind='time',seconds=1),dict(id='beam_16',kind='beam',seconds=1,width=16),
                dict(id='restart_mixed',kind='restart',seconds=1,strategy='mixed',trials=48),
                dict(id='ruin_48',kind='ruin',seconds=1,trials=48),
                dict(id='rotation_locked',kind='rotation',seconds=1)]
    return ([dict(id=f'time_{t}',kind='time',seconds=t) for t in (3,10,30,60)] +
            [dict(id=f'beam_{w}',kind='beam',seconds=10,width=w) for w in (16,32,64,128)] +
            [dict(id=f'restart_{s}',kind='restart',seconds=10,strategy=s,trials=512)
             for s in ('sorted_ties','random','mixed')] +
            [dict(id='ruin_512',kind='ruin',seconds=10,trials=512),
             dict(id='rotation_locked',kind='rotation',seconds=10)])

def quality(case, result):
    b=case['board']; args=(float(b['length_cm']),float(b['width_cm']),float(b['kerf_mm'])/10,float(b['trim_mm_each_side'])/10)
    q=geometry(result['sheets'],*args); q.update(advanced(result['sheets'],*args))
    return {**{k:q[k] for k in DIRECTIONS}, **manufacturing(result['sheets'],args[2])}
def deserialize(case,result):
    verify_plan(case,result)
    W,H,K,T,N,parts=parse(case); ids={p.id:p for p in parts}
    return ([[ (ids[q['id']],Rect(*(cm(q[k]) for k in ('x','y','w','h')))) for q in sheet] for sheet in result['sheets']],[])
def serialize(plan,requested):
    sheets,missing=plan
    return dict(boards=len(sheets),unplaced=len(missing),requested=requested,
        sheets=[[dict(id=p.id,x=r.x/10000,y=r.y/10000,w=r.w/10000,h=r.h/10000) for p,r in s] for s in sheets])

def restart(plan,parts,W,H,K,T,N,lower,deadline,strategy,trials):
    best=plan; rng=Random(73091); seen=set(); trace=[]
    keys=(('area',lambda p:p.w*p.h),('longest',lambda p:max(p.w,p.h)),('perimeter',lambda p:p.w+p.h),
          ('width',lambda p:p.w),('height',lambda p:p.h),('shortest',lambda p:min(p.w,p.h)))
    for trial in range(trials):
        if perf_counter()>=deadline or len(best[0])<=lower:break
        ordered=list(parts);rng.shuffle(ordered)
        sort_name='random'
        if strategy=='sorted_ties' or (strategy=='mixed' and trial%4!=3):
            sort_name,key=keys[trial%len(keys)];ordered.sort(key=key,reverse=True)
        mode=('maxrects','guillotine_h','guillotine_v')[trial%3];score=('area','short')[(trial//3)%2]
        stock=len(best[0])-1; sig=(mode,score,stock,tuple(p.id for p in ordered))
        start=perf_counter()
        if sig in seen:
            trace.append(dict(trial=trial,mode=mode,score=score,sort=sort_name,target=stock,accepted=False,reason='duplicate',seconds=0));continue
        seen.add(sig);candidate=pack(ordered,W,H,K,T,stock,mode,score,deadline)
        accepted=False;reason='timeout'
        if candidate is not None:
            validate(candidate,parts,W,H,K,T,N)
            accepted=not candidate[1] and len(candidate[0])<len(best[0]);reason='reduced' if accepted else 'unplaced_or_no_reduction'
            if accepted:best=candidate
        trace.append(dict(trial=trial,mode=mode,score=score,sort=sort_name,target=stock,
           accepted=accepted,reason=reason,boards=None if candidate is None else len(candidate[0]),
           unplaced=None if candidate is None else len(candidate[1]),seconds=round(perf_counter()-start,6)))
    return best,trace

def verdict(before,after,before_quality,after_quality):
    if after is None:return 'timeout'
    if after['unplaced']:return 'incomplete'
    if after['boards']<before['boards']:return 'fewer_boards'
    if after['boards']>before['boards']:return 'more_boards'
    ok,improved,regressed=compare(after_quality,before_quality)
    return 'geometry_dominates' if ok else 'geometry_tradeoff' if regressed else 'no_gain'

def execute(case, baseline, config, baseline_quality=None):
    # Baseline is captured v0.9 hard plan and is independently checked.
    W,H,K,T,N,parts=parse(case); incumbent=deserialize(case,baseline)
    capacity=(W-2*T+K)*(H-2*T+K)
    lower=(sum((p.w+K)*(p.h+K) for p in parts)+capacity-1)//capacity
    baseline_quality=baseline_quality if baseline_quality is not None else quality(case,baseline)
    t=perf_counter();deadline=t+config['seconds'];kind=config['kind'];trace=[];diagnostics={}
    candidate=None
    if kind in ('time','rotation'):
        test_case=case
        if kind=='rotation':
            test_case=deepcopy(case)
            for p in test_case['pieces']:p['allow_rotation']=False
        r=solve(test_case,config['seconds'],performance=True,hard_seconds=0)
        trace=r.pop('trace');candidate=r
        if not candidate['unplaced']:verify_plan(test_case,candidate)
    elif kind=='beam':
        candidate_raw=blocks(parts,W,H,K,T,baseline['boards']-1,deadline,width=config['width'],performance=True,diagnostics=diagnostics)
        if candidate_raw is not None:
            validate(candidate_raw,parts,W,H,K,T,N);candidate=serialize(candidate_raw,len(parts))
        trace=[dict(engine='block_beam',width=config['width'],target=baseline['boards']-1,
                    accepted=bool(candidate and not candidate['unplaced']),reason=diagnostics.get('status'),**{k:v for k,v in diagnostics.items() if k!='status'})]
    elif kind=='restart':
        raw,trace=restart(incumbent,parts,W,H,K,T,N,lower,deadline,config['strategy'],config['trials'])
        candidate=serialize(raw,len(parts))
    elif kind=='ruin':
        raw,attempts,wins=ruin(incumbent,parts,W,H,K,T,N,lower,deadline,max_trials=config['trials'],diagnostics=trace)
        diagnostics.update(attempts=attempts,wins=wins)
        candidate=serialize(raw,len(parts))
    else:raise ValueError('unknown experiment')
    search_seconds=perf_counter()-t; polish_seconds=0; polish_trace=[];raw_candidate=None
    if candidate is not None and not candidate['unplaced']:
        verify_plan(case,candidate)
        if candidate['boards']<baseline['boards']:
            raw_candidate=candidate
            # Independent 1s refinement budget; same boards and Pareto policy.
            pt=perf_counter(); raw=deserialize(case,candidate)
            refined,changed,polish_trace=polish(raw,parts,W,H,K,T,N,pt+1,'structured',performance=True)
            candidate=serialize(refined,len(parts));verify_plan(case,candidate);polish_seconds=perf_counter()-pt
        candidate_quality=quality(case,candidate)
    else:candidate_quality=None
    status=verdict(baseline,candidate,baseline_quality,candidate_quality)
    return dict(config=config,search_seconds=round(search_seconds,6),polish_seconds=round(polish_seconds,6),
       status=status,candidate=candidate,raw_before_polish=raw_candidate,quality=candidate_quality,
       diagnostics=diagnostics,trace=trace,post_polish=polish_trace,validated=bool(candidate is not None and not candidate['unplaced']))
