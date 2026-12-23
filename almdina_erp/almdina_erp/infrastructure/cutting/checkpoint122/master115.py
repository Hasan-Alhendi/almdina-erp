"""Cold compiled pattern harvest + restricted integer covering.
The bank is order-local. Only independently validated geometry can be published.
No claim that restricted master infeasibility proves global infeasibility.
"""
import os,math,subprocess
from pathlib import Path
from time import perf_counter
from collections import defaultdict,Counter
import numpy as np
from scipy.sparse import csc_matrix,vstack
from scipy.optimize import milp,Bounds,LinearConstraint
from engine import parse,validate
from conservative_bound import lower_bound
from cover_search_v1 import materialize
from deep_experiments import serialize
from verify_results import verify_plan
from shape_search import search

def optimize(case,budget=3):
    if not math.isfinite(budget) or budget<=0:raise ValueError('budget')
    start=perf_counter();W,H,K,T,N,parts=parse(case);U,V=W-2*T+K,H-2*T+K
    if max(U,V)>100_000_000 or len(parts)>100_000 or U*V*len(parts)>2**63-1:raise ValueError('range')
    groups=defaultdict(list)
    for p in parts:groups[(*sorted((p.w,p.h)),True) if p.rotate else (p.w,p.h,False)].append(p)
    keys=sorted(groups);gg=[groups[k] for k in keys];demand=np.array([len(g) for g in gg]);lb=lower_bound(parts,W,H,K,T)
    if lb>N:raise ValueError('insufficient stock')
    ms=max(1,int((budget*.48-(perf_counter()-start))*1000))
    lines=[f'{U} {V} {K} {N} {ms} {lb} {len(keys)}']+[f'{w+K} {h+K} {int(rot)} {len(groups[w,h,rot])}' for w,h,rot in keys]
    exe=Path(__file__).parent/'cpp'/('construct115d.exe' if os.name=='nt' else 'construct115d')
    r=subprocess.run([str(exe)],input='\n'.join(lines)+'\n',text=True,capture_output=True,check=True,timeout=ms/1000+.4)
    rows=iter(r.stdout.splitlines());n,attempts,dyn,first=next(rows).split()
    def board():
        s=[]
        for _ in range(int(next(rows))):
            i,x,y,w,h=map(int,next(rows).split())
            if not 0<=i<len(gg) or not (0<=x<=U-w and 0<=y<=V-h):raise ValueError('invalid compiled pattern')
            s.append((i,x,y,w-K,h-K))
        if not s:raise ValueError('empty')
        return s
    initial=[board() for _ in range(int(n))]
    raw,_=materialize(np.ones(len(initial),dtype=int),initial,gg,T)
    validate(raw,parts,W,H,K,T,N);best=serialize(raw,len(parts));verify_plan(case,best)
    bank=[board() for _ in range(int(next(rows)))];assert next(rows,None) is None
    trace=dict(initial_boards=best['boards'],lower_bound=lb,harvested=len(bank),attempts=int(attempts),master_accepted=False)
    patterns={}
    for s in initial+bank:
        sig=tuple(sorted(Counter(q[0] for q in s).items()));patterns.setdefault(sig,s)
    # Guarantee the unrestricted single-type columns exist for feasibility.
    for i,(w,h,rot) in enumerate(keys):
        if w+K>U or h+K>V:w,h=h,w
        patterns.setdefault(((i,1),),[(i,0,0,w,h)])
    pats=list(patterns.values());sig=list(patterns)
    if best['boards']>lb and budget-(perf_counter()-start)>.10:
        rr=[];cc=[];vv=[]
        for j,s in enumerate(sig):
            for i,n in s:rr.append(i);cc.append(j);vv.append(n)
        A=csc_matrix((vv,(rr,cc)),shape=(len(keys),len(pats)),dtype=float)
        M=vstack([A,csc_matrix(np.ones((1,len(pats))))],format='csc')
        target=best['boards']-1
        constraint=LinearConstraint(M,np.r_[demand,0],np.r_[np.full(len(keys),np.inf),target])
        remaining=budget-(perf_counter()-start)
        if remaining>.06:
            result=milp(np.asarray(A.sum(axis=0)).ravel()/(len(parts)+1),
              integrality=np.ones(len(pats)),bounds=Bounds(np.zeros(len(pats)),np.full(len(pats),target)),constraints=constraint,
              options={'time_limit':remaining*.85,'mip_rel_gap':.01})
            trace['master_status']=int(result.status);trace['patterns']=len(pats)
            if result.x is not None and np.all(np.isfinite(result.x)):
                x=np.rint(result.x).astype(int)
                if np.min(x)>=0 and x.sum()<=target and np.all(A@x>=demand):
                    candidate,_=materialize(x,pats,gg,T);validate(candidate,parts,W,H,K,T,N);q=serialize(candidate,len(parts));verify_plan(case,q)
                    if q['boards']<best['boards']:best=q;trace['master_accepted']=True
    verify_plan(case,best);trace['seconds']=perf_counter()-start
    return best,trace
