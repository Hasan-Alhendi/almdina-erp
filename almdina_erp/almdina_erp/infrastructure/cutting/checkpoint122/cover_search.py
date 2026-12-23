"""Original board-pattern cover: sampled geometry, dual-guided pricing and
integer covering. The restricted LP is not a proof of global infeasibility."""
from collections import Counter
from math import exp
from random import Random
from time import perf_counter
import numpy as np
from scipy.optimize import linprog, milp, Bounds, LinearConstraint
from scipy.sparse import csc_matrix, vstack
from engine import validate
from cover_search_v1 import type_key,cut_free,generate,materialize

def dynamic(dims,demand,U,V,K,weights,rng,style):
    """Choose the next shape *and* position jointly, biasing by price and fit."""
    rem=list(demand);free=[(0,0,U,V)];placed=[];base=U*V
    jitter=[exp(rng.uniform(-.35,.35)) for _ in dims]
    fit_weight=(.15,.4,.8,1.5)[style%4]
    while free:
        best=None
        for i,orient in enumerate(dims):
            if not rem[i]:continue
            q=float(weights[i])*jitter[i]
            for a,b,c,d in free:
                for w,h in orient:
                    if w>c or h>d:continue
                    short=min(c-w,d-h);long=max(c-w,d-h)
                    # Fit is normalized; reward close-fit to either free dimension to
                    # discover interlocking compositions rather than only area order.
                    close=1-min(short/min(U,V),1)
                    snug=w*h/(c*d)
                    priority=q*(1+fit_weight*(close+snug))
                    if style%5==4:priority=q*(1+fit_weight*snug)/(1+short/min(U,V))
                    rank=(-priority,short,long,a+b,i,w,h)
                    if best is None or rank<best[0]:best=(rank,i,(a,b,w,h))
        if best is None:break
        _,i,r=best;rem[i]-=1;free=cut_free(free,r)
        x,y,w,h=r;placed.append((i,x,y,w-K,h-K))
    return placed

def pair_cover(sigs,demand):
    """Exact pair feasibility in the sampled pool, using Python big-int bitsets."""
    n=len(sigs);types=len(demand);all_mask=(1<<n)-1
    # Byte buffers avoid repeated huge-integer copies while constructing bitsets.
    masks=[[bytearray((n+7)//8) for _ in range(int(d)+1)] for d in demand]
    for j,sig in enumerate(sigs):
        for i,c in sig:
            masks[i][min(int(demand[i]),c)][j//8]|=1<<(j%8)
    thresholds=[]
    for i,d in enumerate(demand):
        acc=0;b=[all_mask]*(int(d)+1)
        for k in range(int(d),0,-1):
            acc|=int.from_bytes(masks[i][k],'little');b[k]=acc
        thresholds.append(b)
    demand=list(map(int,demand))
    for j,sig in enumerate(sigs):
        c=dict(sig);need=[max(0,d-c.get(i,0)) for i,d in enumerate(demand)]
        mask=all_mask
        for i in sorted(range(types),key=lambda i:need[i],reverse=True):
            mask&=thresholds[i][need[i]]
            if not mask:break
        if mask:
            k=(mask&-mask).bit_length()-1
            result=np.zeros(n,dtype=int);result[j]+=1;result[k]+=1
            return result
    return None

def search(raw,parts,W,H,K,T,N,lower,budget=8,seed=9602):
    start=perf_counter();deadline=start+budget;rng=Random(seed)
    keys=sorted(set(map(type_key,parts)));idx={k:i for i,k in enumerate(keys)}
    groups=[[] for k in keys]
    for p in parts:groups[idx[type_key(p)]].append(p)
    demand=np.array([len(g) for g in groups],dtype=int)
    dims=[tuple(sorted({(w+K,h+K),(h+K,w+K)})) if rot else ((w+K,h+K),) for w,h,rot in keys]
    U,V=W-2*T+K,H-2*T+K;areas=np.array([d[0][0]*d[0][1]/(U*V) for d in dims])
    total=len(raw[0]);target=total-1;bank={};events=[];attempts=0
    area_needed=float(areas@demand)
    def add(pattern):
        counts=Counter(r[0] for r in pattern);sig=tuple(sorted(counts.items()))
        if sig and sig not in bank:bank[sig]=pattern
    for s in raw[0]:add([(idx[type_key(p)],r.x-T,r.y-T,r.w,r.h) for p,r in s])
    for i in range(len(keys)):
        pp=generate([i]*int(demand[i]),dims,demand,U,V,K,rng,0,1)
        if pp:add(pp[0])
    expanded=[i for i,x in enumerate(demand) for _ in range(int(x))]
    weights=areas.copy();best=raw;phase=0;stalls=0
    maxdim=[max(d[0]) for d in dims];mindim=[min(d[0]) for d in dims]
    elites=[];seen_orders=set()
    while perf_counter()<deadline and target>=lower:
        phase+=1;before=len(bank);t=perf_counter()
        gen_end=min(deadline-.04,t+max(.06,min(.85,(deadline-t)*.32)))
        while perf_counter()<gen_end:
            attempts+=1;style=attempts%12
            if style==0:values=areas
            elif style==1:values=maxdim
            elif style==2:values=mindim
            else:values=weights if style<10 else areas
            spread=(.12,.3,.6,1.1,2.0)[(attempts//12)%5]
            coeff=[max(1e-8,float(v))*exp(rng.uniform(-spread,spread)) for v in values]
            if style in (4,7,10):add(dynamic(dims,demand,U,V,K,coeff,rng,attempts//12));continue
            if elites and style in (5,8,11):
                # Mutate a known high-priced board: keep its promising sequence
                # and vary the order plus the unused shapes that can fill pockets.
                parent=rng.choice(elites);order=[r[0] for r in parent]
                left=Counter(expanded);left.subtract(order)
                tail=[i for i,n in left.items() for _ in range(n)];rng.shuffle(tail)
                order+=tail
                for _ in range(1+rng.randrange(max(1,len(order)//5))):
                    a,b=rng.randrange(len(order)),rng.randrange(len(order));order[a],order[b]=order[b],order[a]
            else:order=sorted(expanded,key=lambda i:coeff[i]*exp(rng.uniform(-spread*.45,spread*.45)),reverse=True)
            mode=(attempts//3)%4;cap=total if style in (0,1,2,6,9) else 1
            sig=(mode,cap,tuple(order))
            if sig in seen_orders:continue
            if len(seen_orders)<100000:seen_orders.add(sig)
            for pattern in generate(order,dims,demand,U,V,K,rng,mode,cap):add(pattern)
        if perf_counter()>=deadline-.015:break
        # Any k-board solution needs this much area on EVERY chosen board.
        # The filter is safe (other boards cannot contain > capacity each).
        sigs=[sig for sig in bank if sum(areas[i]*num for i,num in sig)+1e-10>=area_needed-(target-1)]
        if not sigs:
            events.append(dict(engine='whole_board_cover',phase=phase,patterns=len(bank),eligible=0,new_patterns=len(bank)-before,target=target,accepted=False,reason='no_large_enough_pattern',seconds=perf_counter()-t));continue
        patterns=[bank[s] for s in sigs];rr=[];cc=[];vv=[]
        for j,sig in enumerate(sigs):
            for i,num in sig:rr.append(i);cc.append(j);vv.append(num)
        A=csc_matrix((vv,(rr,cc)),shape=(len(keys),len(sigs)),dtype=float)
        event=dict(engine='whole_board_cover',phase=phase,patterns=len(bank),eligible=len(sigs),new_patterns=len(bank)-before,generated_orders=attempts,target=target,restricted_lp=None,accepted=False,reason='no_integer_cover_found')
        x=None;time_left=deadline-perf_counter()
        if target==1:
            for j,sig in enumerate(sigs):
                if all(dict(sig).get(i,0)>=n for i,n in enumerate(demand)):
                    x=np.zeros(len(sigs),dtype=int);x[j]=1;break
        elif target==2:
            x=pair_cover(sigs,demand)
        elif time_left>.02:
            lp=linprog(np.ones(len(sigs)),A_ub=-A,b_ub=-demand,bounds=(0,None),method='highs',options={'time_limit':min(.5,time_left*.25)})
            if lp.success:
                event['restricted_lp']=float(lp.fun)
                dual=np.maximum(0,-lp.ineqlin.marginals)
                weights=np.maximum(areas*.12,dual*.88+areas*.12)
                price=np.asarray(A.T@dual).ravel()
                el=np.argsort(price)[-min(32,len(sigs)):]
                elites=[patterns[j] for j in el]
                if lp.fun>target+1e-7:event['reason']='restricted_lp_above_target'
                else:
                    # Normalize dual conservatively; reduced-cost pruning is valid
                    # only for the finite sampled bank, not the universe of patterns.
                    dual/=max(1.,float(np.max(price)));price=np.asarray(A.T@dual).ravel()
                    drop_tol=max(0,target-float(dual@demand))+1e-7
                    keep=np.where(1-price<=drop_tol)[0]
                    event['mip_patterns']=len(keep)
                    time_left=deadline-perf_counter()
                    if len(keep)>0 and time_left>.035:
                        B=A[:,keep];M=vstack([B,csc_matrix(np.ones((1,len(keep))))],format='csc')
                        constraint=LinearConstraint(M,np.r_[demand,0],np.r_[np.full(len(keys),np.inf),target])
                        # Zero objective: feasibility; avoid using time to optimize overproduction.
                        res=milp(np.zeros(len(keep)),integrality=np.ones(len(keep)),bounds=Bounds(np.zeros(len(keep)),np.full(len(keep),target)),constraints=constraint,options={'time_limit':min(2.0,max(.02,time_left*.83)),'mip_rel_gap':.01})
                        event['solver_status']=int(res.status)
                        if res.x is not None:
                            x=np.zeros(len(sigs),dtype=int);x[keep]=np.rint(res.x).astype(int)
            else:event['reason']='restricted_lp_unavailable'
        if x is not None and np.min(x)>=0 and x.sum()<=target and np.all(A@x>=demand):
            candidate,removed=materialize(x,patterns,groups,T);validate(candidate,parts,W,H,K,T,N)
            if len(candidate[0])<len(best[0]):
                best=candidate;target=len(best[0])-1
                event.update(accepted=True,reason='reduced',boards=len(best[0]),removed_excess=removed,selected_patterns=int(np.count_nonzero(x)))
        event['seconds']=round(perf_counter()-t,5);events.append(event)
        stalls=stalls+1 if before==len(bank) else 0
        if stalls>=3:break
    return (best if len(best[0])<total else None),dict(engine='whole_board_cover',reason='reduced' if len(best[0])<total else 'sample_exhausted_or_budget',accepted=len(best[0])<total,patterns=len(bank),generated_orders=attempts,phases=events,seconds=perf_counter()-start,boards=len(best[0]),lower=lower)
