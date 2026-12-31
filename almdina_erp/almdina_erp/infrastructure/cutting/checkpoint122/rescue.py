"""Bounded board elimination; never changes the incumbent in place."""
from time import perf_counter
from itertools import combinations
from engine import Rect, split, pack, validate

def absorb(sheets, victim, W,H,K,T,deadline):
    kept=[list(s) for i,s in enumerate(sheets) if i!=victim]
    free=[]
    for s in kept:
        fs=[Rect(T,T,W-2*T+K,H-2*T+K)]
        for p,r in s:
            fs=[q for f in fs for q in split(f,Rect(r.x,r.y,r.w+K,r.h+K),'maxrects') if q.w>0 and q.h>0]
            fs=list(dict.fromkeys(fs)); fs=[f for f in fs if not any(g!=f and g.contains(f) for g in fs)]
        free.append(fs)
    for p,_ in sorted(sheets[victim],key=lambda z:z[0].w*z[0].h,reverse=True):
        if perf_counter()>=deadline:return None
        options=[]
        for i,fs in enumerate(free):
            for f in fs:
                for w,h in sorted({(p.w,p.h),(p.h,p.w)} if p.rotate else {(p.w,p.h)}):
                    if w+K<=f.w and h+K<=f.h:options.append((f.w*f.h-(w+K)*(h+K),i,f.x,f.y,w,h))
        if not options:return None
        _,i,x,y,w,h=min(options); r=Rect(x,y,w,h);kept[i].append((p,r))
        fs=[q for f in free[i] for q in split(f,Rect(x,y,w+K,h+K),'maxrects') if q.w>0 and q.h>0]
        fs=list(dict.fromkeys(fs));free[i]=[f for f in fs if not any(g!=f and g.contains(f) for g in fs)]
    return kept,[]

def rescue(plan,parts,W,H,K,T,N,lower,deadline):
    sheets,missing=plan
    if missing or len(sheets)<=lower:return plan,[]
    trace=[]; capacity=(W-2*T+K)*(H-2*T+K)
    def area(s):return sum((p.w+K)*(p.h+K) for p,r in s)
    while len(sheets)>lower and perf_counter()<deadline:
        victims=sorted(range(len(sheets)),key=lambda i:area(sheets[i])); found=None
        for i in victims[:4]:
            if perf_counter()>=deadline:break
            r=absorb(sheets,i,W,H,K,T,deadline)
            if r is not None:found=r;trace.append('absorption');break
        if found is None:
            for size in (2,3,4):
                if found or perf_counter()>=deadline:break
                for ids in combinations(victims[:min(7,len(victims))],size):
                    if perf_counter()>=deadline:break
                    if sum(area(sheets[i]) for i in ids)>(size-1)*capacity:continue
                    ps=[p for i in ids for p,r in sheets[i]]
                    for key in (lambda p:p.w*p.h,lambda p:max(p.w,p.h),lambda p:p.w,lambda p:p.h):
                        for score in ('area','short'):
                            r=pack(sorted(ps,key=key,reverse=True),W,H,K,T,size-1,'maxrects',score,deadline)
                            if r is None:break
                            if not r[1]:
                                found=([s for i,s in enumerate(sheets) if i not in ids]+r[0],[]);trace.append('local_repack');break
                        if found or perf_counter()>=deadline:break
                    if found:break
        if found is None:break
        validate(found,parts,W,H,K,T,N);sheets=found[0]
    return (sheets,[]),trace
