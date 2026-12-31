"""Reserved-strip repacking, rectangle research only.

The incumbent's board membership stays fixed. Search never sees competitor
geometry or scores. Every accepted alternative preserves board count and all
identities and increases the largest clearance-safe rectangular remnant while
not decreasing the aggregate qualified reusable area. Other quality tradeoffs
are reported, not silently declared Pareto improvements.
"""
from time import perf_counter
from random import Random
from engine import parse,pack,validate
from deep_experiments import deserialize,serialize
from verify_results import verify_plan
from advanced import board_metrics

def largest_rect(sheet,W,H,K,T):
    """Exact integer maximum empty axis-aligned rectangle with trim and kerf."""
    obs=[(max(T,r.x-K),max(T,r.y-K),min(W-T,r.x+r.w+K),min(H-T,r.y+r.h+K)) for p,r in sheet]
    xs=sorted({T,W-T,*[v for a in obs for v in (a[0],a[2])]})
    best=(0,0,0,0,0)
    for i,a in enumerate(xs):
        for b in xs[i+1:]:
            intervals=sorted((y,z) for x,y,t,z in obs if x<b and t>a)
            end=T
            for y,z in intervals+[(H-T,H-T)]:
                if y>end:
                    cand=((b-a)*(y-end),a,end,b-a,y-end)
                    if cand[0]>best[0]:best=cand
                end=max(end,z)
    return best

def qualified_area(sheet,W,H,K,T):
    rows=serialize(([sheet],[]),len(sheet))['sheets'][0]
    # Existing conservative disjoint rectangle proxy, >= 10 cm on each side.
    return round(board_metrics(rows,W/10000,H/10000,K/10000,T/10000)['reusable_area_cm2']*1e8)

def trial_orders(parts,rng):
    keys=(lambda p:p.w*p.h,lambda p:max(p.w,p.h),lambda p:min(p.w,p.h),lambda p:p.w+p.h,lambda p:p.w,lambda p:p.h)
    i=0
    while True:
        fn=keys[(i//2)%len(keys)]
        yield sorted(parts,key=lambda p:(-fn(p)*(1 if i<12 else rng.uniform(.75,1.25)),p.id)),('area','short')[i%2],('maxrects','guillotine_h','guillotine_v')[(i//12)%3 if i<36 else i%3]
        i+=1

def search(case,incumbent,budget=1,seed=10501):
    t=perf_counter();end=t+budget
    verify_plan(case,incumbent)
    W,H,K,T,N,parts=parse(case)
    raw=deserialize(case,incumbent);boards=list(raw[0])
    base_rects=[largest_rect(s,W,H,K,T) for s in boards]
    base_max=max(q[0] for q in base_rects)
    tr=dict(engine='remnant_reserved_strip_105',accepted=False,trials=0,feasible=0,reuse_rejections=0,events=[],base_largest_um2=base_max)
    # Physical free area (not inflated) is a safe upper bound on any rectangle.
    slots=sorted(range(len(boards)),key=lambda i:(-((W-2*T)*(H-2*T)-sum(p.w*p.h for p,r in boards[i])),i))
    viable=[i for i in slots if (W-2*T)*(H-2*T)-sum(p.w*p.h for p,r in boards[i])>base_max]
    rng=Random(seed); best=base_max
    # Cache incumbent board reuse only when an improved rectangle is found.
    base_reuse={}; changed=set()
    def consider(i,sh):
        nonlocal best
        r=largest_rect(sh,W,H,K,T)
        if r[0]<=best:return
        if i not in base_reuse:base_reuse[i]=qualified_area(boards[i],W,H,K,T)
        old=base_reuse[i];new=qualified_area(sh,W,H,K,T)
        if new<old:tr['reuse_rejections']+=1;return
        # Exact validation of every candidate retained, against original board.
        validate(([sh],[]),[p for p,r in boards[i]],W,H,K,T,1)
        boards[i]=sh;best=r[0];changed.add(i)
        tr['events'].append(dict(board=i+1,trial=tr['trials'],seconds=perf_counter()-t,rectangle_um=list(r),reusable_delta_um2=new-old))
    streams={(i,axis):trial_orders([p for p,r in boards[i]],rng) for i in viable for axis in (0,1)}
    # Round-robin board/axis; no reordering or membership exchange across boards.
    exhausted=set();seen=set();stalled=0;tr['duplicate_trials']=0
    while streams and perf_counter()<end:
        active=False
        for (i,axis),orders in streams.items():
            if perf_counter()>=end:break
            if (i,axis) in exhausted:continue
            full_other=(H-2*T,W-2*T)[axis]
            need=best//full_other+1
            dims=[W,H];dims[axis]-=K+need
            if dims[axis]<=2*T or sum((p.w+K)*(p.h+K) for p,r in boards[i])>(dims[0]-2*T+K)*(dims[1]-2*T+K):
                exhausted.add((i,axis));continue
            active=True; pp,score,mode=next(orders)
            key=(i,axis,tuple(dims),mode,score,tuple((p.w,p.h,p.rotate) for p in pp))
            if key in seen:
                tr['duplicate_trials']+=1;stalled+=1
                if stalled>=256:break
                continue
            if len(seen)>=8192:seen.clear()
            seen.add(key);stalled=0;tr['trials']+=1
            q=pack(pp,*dims,K,T,1,mode,score,end)
            if q is not None and not q[1] and len(q[0])==1:
                tr['feasible']+=1;consider(i,q[0][0])
        if not active or stalled>=256:break
    result=serialize((boards,[]),len(parts));verify_plan(case,result)
    if result['boards']!=incumbent['boards']:raise ValueError('board count changed')
    tr.update(accepted=bool(changed),reason='improved_remnant' if changed else 'no_accepted_improvement',seconds=perf_counter()-t,
              best_largest_um2=best,changed_boards=[i+1 for i in sorted(changed)])
    return (result if changed else incumbent),tr
