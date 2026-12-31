"""Bounded multiobjective reserved-strip search, rectangle-only.
Board membership is fixed. Candidate generation never reads reference results.
"""
from dataclasses import dataclass
from time import perf_counter
from random import Random
from engine import parse,pack,validate
from remnant_search import trial_orders
from remnant_shape import rectangles,order_shape,shape_gate
from symmetry_polish import board_quality,order_gate
from deep_experiments import deserialize,serialize
from verify_results import verify_plan
from scorecard import score

CAP=12
EPS=1e-9

@dataclass
class Alternative:
    sheet:list
    quality:tuple
    rect:tuple

def dominates(a,b):
    return all(x>=y-EPS for x,y in zip(a,b)) and any(x>y+EPS for x,y in zip(a,b))

def add(pool,candidate,base,cap=CAP):
    """Keep baseline, reject dominated vectors, retain diverse objective extremes."""
    q=candidate.quality
    if any(p.quality==q or dominates(p.quality,q) for p in pool):return False
    pool[:]=[p for p in pool if p is base or not dominates(q,p.quality)]
    pool.append(candidate)
    if len(pool)>cap:
        # Preserve incumbent plus strict, remnant and per-objective champions;
        # order of remaining slots favors broad improvements, deterministic ties.
        alternatives=[p for p in pool if p is not base]
        strict=[p for p in alternatives if dominates(p.quality,base.quality)]
        chosen=[base]
        def keep(p):
            if all(p is not r for r in chosen) and len(chosen)<cap:chosen.append(p)
        if strict:keep(max(strict,key=lambda p:p.quality))
        keep(max(alternatives,key=lambda p:p.quality))
        keep(max(alternatives,key=lambda p:(p.quality[1],p.quality[0])))
        for j in list(range(max(2,len(q)-2),len(q)))+list(range(2,max(2,len(q)-2))):keep(max(alternatives,key=lambda p:(p.quality[j],p.quality[0])))
        for p in sorted(alternatives,key=lambda p:p.quality,reverse=True):keep(p)
        pool[:]=chosen
    return any(p is candidate for p in pool)

def signature(sheet):
    return tuple(sorted((p.id,r.x,r.y,r.w,r.h) for p,r in sheet))

def search(case,incumbent,budget=.1,seed=10501,min_side_cm=50,on_candidate=None):
    t=perf_counter();end=t+budget*.85;deadline=t+budget
    verify_plan(case,incumbent)
    W,H,K,T,N,parts=parse(case)
    boards=deserialize(case,incumbent)[0]
    args=tuple(x/10000 for x in (W,H,K,T))
    min_side=round(min_side_cm*10000)
    if min_side<=0:raise ValueError('minimum side must be positive')
    shapes=[rectangles(s,W,H,K,T,min_side) for s in boards]
    rects=[r[0] for r in shapes]
    base_shape=order_shape(shapes)
    shape_cache={};board_cache={}
    def quality(s,r):
        return board_quality(serialize(([s],[]),len(s))['sheets'][0],args)+(r[1][0]/1e8,min(r[0][3:])/10000)

    best_global=max(r[0] for r in rects)
    bounds=[(W-2*T)*(H-2*T)-sum(p.w*p.h for p,r in s) for s in boards]
    # Focus global-remnant candidates first, but permit secondary-board gains.
    slots=sorted(range(len(boards)),key=lambda i:(-bounds[i],i))
    rng=Random(seed);pools={};bases={};seen=set();layouts=set()
    streams={(i,axis):trial_orders([p for p,r in boards[i]],rng) for i in slots for axis in (0,1)}
    tr=dict(engine='shape_pareto_107',trials=0,feasible=0,retained=0,duplicate_trials=0)
    def baseline(i):
        if i not in bases:
            bases[i]=Alternative(boards[i],quality(boards[i],shapes[i]),rects[i])
            pools[i]=[bases[i]]
        return bases[i]
    def consider(i,sh):
        key=(i,signature(sh))
        if key in layouts:return
        if len(layouts)>=8192:layouts.clear()
        layouts.add(key)
        both=rectangles(sh,W,H,K,T,min_side);r=both[0]
        # Allow equal largest rectangle for recovering other quality measures.
        if r[0]<rects[i][0]:return
        base=baseline(i)
        q=quality(sh,both)
        if q[1]<base.quality[1]-EPS:return
        validate(([sh],[]),[p for p,r in boards[i]],W,H,K,T,1)
        if add(pools[i],Alternative(sh,q,r),base):tr['retained']+=1
    rounds=0;stalled=0;idle=0
    while streams and perf_counter()<end:
        before=tr['trials']
        for (i,axis),orders in streams.items():
            if perf_counter()>=end:break
            # Initial global target matches 105; alternate looser local target,
            # fixed global threshold and increasingly ambitious champion.
            local=rects[i][0]
            champion=max((p.rect[0] for p in pools.get(i,[])),default=local)
            target=(max(best_global,local),local,champion,max(local,(best_global+champion)//2))[rounds%4]
            if target>=bounds[i]:continue
            full_other=(H-2*T,W-2*T)[axis]
            dims=[W,H];dims[axis]-=K+target//full_other+1
            if dims[axis]<=2*T or sum((p.w+K)*(p.h+K) for p,r in boards[i])>(dims[0]-2*T+K)*(dims[1]-2*T+K):continue
            pp,sc,mode=next(orders)
            key=(i,axis,tuple(dims),mode,sc,tuple((p.w,p.h,p.rotate) for p in pp))
            if key in seen:
                tr['duplicate_trials']+=1;stalled+=1;continue
            if len(seen)>=8192:seen.clear()
            seen.add(key);stalled=0;tr['trials']+=1
            q=pack(pp,*dims,K,T,1,mode,sc,end)
            if q is not None and not q[1] and len(q[0])==1:
                tr['feasible']+=1;consider(i,q[0][0])
        rounds+=1;idle=idle+1 if tr['trials']==before else 0
        if stalled>=256 or idle>=4:break
    tr['search_seconds']=perf_counter()-t
    # Compose independently improving board choices. Other candidates are
    # evaluated as bounded single-board alternatives at full-order scope.
    base_score=score(case,incumbent,board_cache=board_cache)[0]
    strict=incumbent;remnant=incumbent;sm=rm=base_score
    shape_plan=incumbent;shape_metrics=base_score;selected_shape=base_shape
    candidates=[]
    strict_boards=list(boards);remnant_boards=list(boards)
    for i,pool in pools.items():
        base=bases[i]
        chosen=[p for p in pool if p is not base]
        if not chosen:continue
        safe=[p for p in chosen if dominates(p.quality,base.quality)]
        if safe:strict_boards[i]=max(safe,key=lambda p:p.quality).sheet
        remnant_boards[i]=max(pool,key=lambda p:p.quality).sheet
    candidates.extend((strict_boards,remnant_boards))
    # Evaluate at most 12 extra complete plans, emphasizing promising global
    # gains and alternatives with few board-level regressions.
    singles=[]
    for i,pool in pools.items():
        for p in pool:
            if p is bases[i]:continue
            reg=sum(x<y-EPS for x,y in zip(p.quality,bases[i].quality))
            singles.append((reg,-p.rect[0],i,p))
    for _,__,i,p in sorted(singles,key=lambda x:x[:3])[:CAP]:
        s=list(boards);s[i]=p.sheet;candidates.append(s)
    evaluated=set();tr['evaluated']=0
    def rank(m):return (round(m['largest_remnant_m2'],8),round(m['reusable_m2'],8),round(m['sum_largest_remnants_m2'],8))
    for b in candidates:
        if b==boards:continue
        if tr['evaluated']>=2 and perf_counter()>=deadline:break
        k=tuple(signature(s) for s in b)
        if k in evaluated:continue
        evaluated.add(k)
        q=serialize((b,[]),len(parts));verify_plan(case,q)
        m=score(case,q,board_cache=board_cache)[0];imp,reg=order_gate(m,base_score);tr['evaluated']+=1
        def cached_shape(i,s):
            if s==boards[i]:return shapes[i]
            key=signature(s)
            if key not in shape_cache:shape_cache[key]=rectangles(s,W,H,K,T,min_side)
            return shape_cache[key]
        sh=order_shape([cached_shape(i,s) for i,s in enumerate(b)])
        if not reg and imp and shape_gate(sh,base_shape) and (shape_plan is incumbent or rank(m)>rank(shape_metrics)):
            shape_plan,shape_metrics,selected_shape=q,m,sh
            if on_candidate is not None:on_candidate(q)
        if not reg and imp and (strict is incumbent or rank(m)>rank(sm)):
            strict,sm=q,m
        if m['largest_remnant_m2']>=base_score['largest_remnant_m2']-1e-8 and m['reusable_m2']>=base_score['reusable_m2']-1e-8 and rank(m)>rank(rm):
            remnant,rm=q,m
    tr.update(seconds=perf_counter()-t,pool_sizes={str(i+1):len(p) for i,p in pools.items()},strict_accepted=strict is not incumbent,remnant_accepted=remnant is not incumbent)
    tr.update(min_side_cm=min_side_cm,baseline_shape=base_shape,selected_shape=selected_shape,shape_accepted=shape_plan is not incumbent)
    return shape_plan,remnant,shape_metrics,rm,tr
