"""Original whole-board pattern covering experiment. No reference input.

A covering solution may overproduce *types*, never physical parts: remove the
excess rectangles before assigning original IDs, then verify exact geometry.
The LP is restricted to sampled patterns and is NOT a global packing bound.
"""
from collections import Counter, defaultdict, deque
from math import exp, log
from random import Random
from time import perf_counter
import numpy as np
from scipy.optimize import linprog, milp, Bounds, LinearConstraint
from scipy.sparse import csc_matrix, vstack
from engine import Rect, validate

def type_key(p):
    return (*sorted((p.w,p.h)), True) if p.rotate else (p.w,p.h,False)

def cut_free(free,r):
    x,y,w,h=r; X=x+w;Y=y+h
    new=[]
    for a,b,c,d in free:
        A=a+c;B=b+d
        if x>=A or X<=a or y>=B or Y<=b:
            new.append((a,b,c,d));continue
        if x>a:new.append((a,b,x-a,d))
        if X<A:new.append((X,b,A-X,d))
        if y>b:new.append((a,b,c,y-b))
        if Y<B:new.append((a,Y,c,B-Y))
    # Decreasing area means a containing rectangle is already in 'keep'.
    keep=[]
    for a,b,c,d in sorted(set(new),key=lambda q:(-q[2]*q[3],q)):
        if not any(u<=a and v<=b and u+s>=a+c and v+t>=b+d for u,v,s,t in keep):
            keep.append((a,b,c,d))
    return keep

def generate(order, dims, demand, U,V,K,rng,mode=0,cap=1):
    """Construct one or more boards from an independently sampled order.
    Coordinates are inflated and local to the mandatory trim boundary.
    """
    boards=[]
    for i in order:
        best=None
        for j,(free,placed) in enumerate(boards):
            for a,b,c,d in free:
                for w,h in dims[i]:
                    if w>c or h>d:continue
                    s,l=sorted((c-w,d-h));area=c*d-w*h
                    key=((s,l,area) if mode%4==0 else (area,s,l) if mode%4==1 else
                         (b+h,a+w,area) if mode%4==2 else (a+w,b+h,area))
                    rank=(j,*key,b,a,w,h)
                    if best is None or rank<best[0]:best=(rank,j,(a,b,w,h))
            if best is not None:break
        if best is None and len(boards)<cap:
            choices=[(w,h) for w,h in dims[i] if w<=U and h<=V]
            if not choices:continue
            w,h=min(choices,key=lambda q:((min(U-q[0],V-q[1]),max(U-q[0],V-q[1])) if mode%4<2 else (q[1],q[0]) if mode%4==2 else q))
            best=(None,len(boards),(0,0,w,h));boards.append(([(0,0,U,V)],[]))
        if best is None:continue
        _,j,r=best;free,placed=boards[j];free[:]=cut_free(free,r)
        x,y,w,h=r;placed.append((i,x,y,w-K,h-K))
    return [p for _,p in boards if p]

def materialize(selected, patterns, groups,T):
    remaining=[deque(g) for g in groups];sheets=[];removed=0
    for j,n in enumerate(selected):
        for _ in range(int(n)):
            s=[]
            for i,x,y,w,h in patterns[j]:
                if remaining[i]:s.append((remaining[i].popleft(),Rect(x+T,y+T,w,h)))
                else:removed+=1
            if s:sheets.append(s)
    if any(remaining):raise ValueError('cover failed exact demand')
    return (sheets,[]),removed

def search(raw,parts,W,H,K,T,N,lower,budget=8,seed=9601):
    start=perf_counter();deadline=start+budget;rng=Random(seed)
    keys=sorted(set(map(type_key,parts)));idx={k:i for i,k in enumerate(keys)}
    groups=[[] for k in keys]
    for p in parts:groups[idx[type_key(p)]].append(p)
    demand=np.array([len(g) for g in groups],dtype=int)
    dims=[tuple(sorted({(w+K,h+K),(h+K,w+K)})) if rot else ((w+K,h+K),) for w,h,rot in keys]
    U,V=W-2*T+K,H-2*T+K;areas=np.array([d[0][0]*d[0][1]/(U*V) for d in dims])
    total=len(raw[0]);target=total-1;bank={};events=[];attempts=0
    def add(pattern):
        counts=Counter(r[0] for r in pattern); sig=tuple(sorted(counts.items()))
        if sig and sig not in bank:bank[sig]=pattern
    for s in raw[0]:add([(idx[type_key(p)],r.x-T,r.y-T,r.w,r.h) for p,r in s])
    for i in range(len(keys)):
        add(generate([i]*int(demand[i]),dims,demand,U,V,K,rng,0,1)[0])
    expanded=[i for i,x in enumerate(demand) for _ in range(int(x))]
    weights=areas.copy();best=raw;last_status='not_run';phase=0
    maxdim=[max(d[0]) for d in dims];mindim=[min(d[0]) for d in dims]
    while perf_counter()<deadline and target>=lower:
        phase+=1;before=len(bank);t=perf_counter();gen_end=min(deadline-.05,t+max(.12,min(1.4,(deadline-t)*.42)))
        while perf_counter()<gen_end:
            attempts+=1
            # Correlated priorities create distinct board compositions; individual jitter breaks ties.
            style=attempts%10
            if style==0:values=areas
            elif style==1:values=maxdim
            elif style==2:values=mindim
            elif style==3:values=weights
            else:values=(weights if style<8 else areas)
            spread=(.12,.3,.6,1.1,2.0)[(attempts//10)%5]
            coeff=[max(1e-8,float(v))*exp(rng.uniform(-spread,spread)) for v in values]
            order=sorted(expanded,key=lambda i:coeff[i]*exp(rng.uniform(-spread*.45,spread*.45)),reverse=True)
            # Full-order variants contribute diverse tail patterns as well.
            cap=total if attempts%3==0 else 1
            for pattern in generate(order,dims,demand,U,V,K,rng,(attempts//3)%4,cap):
                add(pattern)
        if perf_counter()>=deadline-.02:break
        sigs=list(bank);patterns=list(bank.values());rr=[];cc=[];vv=[]
        for j,sig in enumerate(sigs):
            for i,num in sig:rr.append(i);cc.append(j);vv.append(num)
        A=csc_matrix((vv,(rr,cc)),shape=(len(keys),len(sigs)),dtype=float)
        time_left=deadline-perf_counter()
        if time_left<=.025:break
        lp=linprog(np.ones(len(sigs)),A_ub=-A,b_ub=-demand,bounds=(0,None),method='highs',options={'time_limit':min(.35,time_left*.25)})
        lp_value=float(lp.fun) if lp.success else None
        if lp.success:
            dual=np.maximum(0,-lp.ineqlin.marginals)
            weights=np.maximum(areas*.15,dual*.85+areas*.15)
        event=dict(engine='whole_board_cover',phase=phase,patterns=len(bank),new_patterns=len(bank)-before,
                   generated_orders=attempts,target=target,restricted_lp=lp_value,accepted=False,reason='restricted_lp_above_target')
        if lp_value is None or lp_value<=target+1e-7:
            time_left=deadline-perf_counter()
            if time_left>.025:
                M=vstack([A,csc_matrix(np.ones((1,len(sigs))))],format='csc')
                constraint=LinearConstraint(M,np.r_[demand,0],np.r_[np.full(len(keys),np.inf),target])
                # Feasibility objective; prefer fewer excess pieces at a fixed board count.
                objective=np.asarray(A.sum(axis=0)).ravel()/(len(parts)+1)
                res=milp(objective,integrality=np.ones(len(sigs)),bounds=Bounds(np.zeros(len(sigs)),np.full(len(sigs),target)),constraints=constraint,
                         options={'time_limit':max(.02,min(2.5,time_left*.85)),'mip_rel_gap':.01})
                last_status=str(res.status);event['solver_status']=last_status;event['reason']='no_integer_cover_found'
                if res.x is not None:
                    x=np.rint(res.x).astype(int)
                    if np.min(x)>=0 and x.sum()<=target and np.all(A@x>=demand):
                        candidate,removed=materialize(x,patterns,groups,T)
                        validate(candidate,parts,W,H,K,T,N)
                        if len(candidate[0])<len(best[0]):
                            best=candidate;target=len(best[0])-1
                            event.update(accepted=True,reason='reduced',boards=len(best[0]),removed_excess=removed,selected_patterns=int(np.count_nonzero(x)))
        event['seconds']=round(perf_counter()-t,5);events.append(event)
    return (best if len(best[0])<total else None),dict(engine='whole_board_cover',reason='reduced' if len(best[0])<total else 'budget_exhausted',accepted=len(best[0])<total,patterns=len(bank),generated_orders=attempts,phases=events,seconds=perf_counter()-start,boards=len(best[0]),lower=lower)
