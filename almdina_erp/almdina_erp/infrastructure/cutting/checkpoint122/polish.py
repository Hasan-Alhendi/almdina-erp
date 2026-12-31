"""Conservative same-board-count geometry refinement."""
from time import perf_counter
from engine import Rect, validate
from geometry import metrics
from evaluation import evaluate, compare

def quality(sheet,W,H,K,T):
    m=metrics([[dict(x=r.x/10000,y=r.y/10000,w=r.w/10000,h=r.h/10000) for _,r in sheet]],W/10000,H/10000,K/10000,T/10000)
    return (m['largest_reusable_cm2'],m['alignment'],m['compactness'])

def compact(sheet,W,H,K,T,axes,reverse):
    s=list(sheet)
    for axis in axes:
        def pos(r): return r.x if axis==0 else r.y
        def size(r): return r.w if axis==0 else r.h
        def cross(r): return (r.y,r.h) if axis==0 else (r.x,r.w)
        for i in sorted(range(len(s)),key=lambda i:pos(s[i][1]),reverse=reverse):
            p,r=s[i]; a,b=cross(r); v=(W if axis==0 else H)-T-size(r) if reverse else T
            for j,(_,q) in enumerate(s):
                if i==j: continue
                c,d=cross(q)
                if a+b+K<=c or c+d+K<=a: continue
                if reverse and pos(q)>=pos(r)+size(r)+K: v=min(v,pos(q)-K-size(r))
                if not reverse and pos(q)+size(q)+K<=pos(r): v=max(v,pos(q)+size(q)+K)
            s[i]=(p,Rect(v,r.y,r.w,r.h) if axis==0 else Rect(r.x,v,r.w,r.h))
    return s

def group_compact(sheet,W,H,K,T,axes,reverse):
    """Rigid groups sharing the cross-axis origin; preserve internal offsets."""
    s=list(sheet)
    for axis in axes:
        def pos(r): return r.x if axis==0 else r.y
        def size(r): return r.w if axis==0 else r.h
        def cross(r): return (r.y,r.h) if axis==0 else (r.x,r.w)
        groups={}
        for i,(_,r) in enumerate(s): groups.setdefault(cross(r)[0],[]).append(i)
        for ids in sorted(groups.values(),key=lambda g: (max(pos(s[i][1])+size(s[i][1]) for i in g) if reverse else min(pos(s[i][1]) for i in g)),reverse=reverse):
            delta=min((W if axis==0 else H)-T-pos(s[i][1])-size(s[i][1]) if reverse else pos(s[i][1])-T for i in ids)
            for i in ids:
                r=s[i][1];a,b=cross(r)
                for j,(_,q) in enumerate(s):
                    if j in ids: continue
                    c,d=cross(q)
                    if a+b+K<=c or c+d+K<=a: continue
                    gap=pos(q)-pos(r)-size(r)-K if reverse else pos(r)-pos(q)-size(q)-K
                    if gap>=0: delta=min(delta,gap)
            if not reverse: delta=-delta
            for i in ids:
                p,r=s[i];s[i]=(p,Rect(r.x+delta,r.y,r.w,r.h) if axis==0 else Rect(r.x,r.y+delta,r.w,r.h))
    return s

def polish(plan,parts,W,H,K,T,N,deadline,policy="pareto",performance=True):
    sheets,missing=plan; out=list(sheets); changes=0; decisions=[]
    for i,s in enumerate(sheets):
        if perf_counter()>=deadline: break
        metric=evaluate if policy!="legacy" else quality
        best=metric(s,W,H,K,T)
        cache={tuple(s):best} if performance else {}
        strategies=[(compact,axes,rev) for axes in ((0,1),(1,0)) for rev in (False,True)]
        if policy=="structured": strategies += [(group_compact,axes,rev) for axes in ((0,),(1,),(0,1),(1,0)) for rev in (False,True)]
        for fn,axes,rev in strategies:
                if perf_counter()>=deadline: break
                c=fn(s,W,H,K,T,axes,rev)
                if c==out[i]: continue
                signature=tuple(c)
                cache_hit=performance and signature in cache
                if cache_hit:
                    q=cache[signature]
                else:
                    validate(([c],[]),[p for p,_ in s],W,H,K,T,1)
                    q=metric(c,W,H,K,T)
                    if performance: cache[signature]=q
                if policy!="legacy":
                    accepted,better,worse=compare(q,best)
                else:
                    accepted=all(a>=b-1e-9 for a,b in zip(q,best)) and q>best
                    better=[]; worse=[]
                if perf_counter()>=deadline: break
                decisions.append(dict(board=i+1,cache_hit=cache_hit,strategy=fn.__name__,axes=axes,reverse=rev,accepted=accepted,improved=better,regressed=worse,reason="dominates" if accepted else "regression" if worse else "no_gain",candidate=q,incumbent=best))
                if accepted: out[i]=c;best=q
        changes+=out[i]!=s
    validate((out,missing),parts,W,H,K,T,N)
    return (out,missing),changes,decisions
