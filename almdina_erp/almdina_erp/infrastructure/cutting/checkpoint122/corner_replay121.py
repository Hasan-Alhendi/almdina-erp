"""Restricted-master / pricing loop with bounded pattern memory.
No competitor plans or counts enter any functions."""
from collections import Counter
from math import exp
from random import Random
from time import perf_counter
import warnings
import numpy as np
from scipy.optimize import linprog, milp, Bounds, LinearConstraint, OptimizeWarning
from scipy.sparse import csc_matrix, vstack
from engine import validate
from cover_search_v1 import type_key,generate as basic_generate,materialize
from corner_patterns import generate as corner_generate
from cover_search import dynamic,pair_cover

def search(raw,parts,W,H,K,T,N,lower,budget=24,seed=9607,phase_attempts=None,mip_seconds=None):
    start=perf_counter();deadline=start+budget;rng=Random(seed)
    keys=sorted(set(map(type_key,parts)));idx={k:i for i,k in enumerate(keys)}
    groups=[[] for k in keys]
    for p in parts:groups[idx[type_key(p)]].append(p)
    demand=np.array([len(g) for g in groups],dtype=int)
    dims=[tuple(sorted({(w+K,h+K),(h+K,w+K)})) if rot else ((w+K,h+K),) for w,h,rot in keys]
    U,V=W-2*T+K,H-2*T+K;areas=np.array([d[0][0]*d[0][1]/(U*V) for d in dims])
    total=len(raw[0]);target=total-1;bank={};events=[];attempts=0;best=raw
    area_needed=float(areas@demand)
    def signature(pattern):return tuple(sorted(Counter(r[0] for r in pattern).items()))
    def add(pattern):
        sig=signature(pattern)
        if sig and sig not in bank:bank[sig]=pattern
    for s in raw[0]:add([(idx[type_key(p)],r.x-T,r.y-T,r.w,r.h) for p,r in s])
    for i in range(len(keys)):
        for pattern in basic_generate([i]*int(demand[i]),dims,demand,U,V,K,rng,0,1):add(pattern)
    fixed=set(bank);expanded=[i for i,x in enumerate(demand) for _ in range(int(x))]
    weights=areas.copy();dual=areas.copy();phase=0;elites=[];maxdim=np.array([max(d[0]) for d in dims]);mindim=np.array([min(d[0]) for d in dims])
    while perf_counter()<deadline and target>=lower:
        phase+=1;t=perf_counter();before=len(bank)
        # Generate a bounded batch, starting from weighted geometry and mutating high-value parents.
        gen_end=deadline-.3 if phase_attempts is not None else min(deadline-.05,t+min(1.,max(.08,(deadline-t)*.35)))
        limit=phase_attempts[phase-1] if phase_attempts is not None and phase<=len(phase_attempts) else 3500
        proposals={};local=0
        def propose(pattern):
            s=signature(pattern)
            if s and s not in bank and s not in proposals:
                price=sum(dual[i]*n for i,n in s)
                proposals[s]=(price,pattern)
        while perf_counter()<gen_end and local<limit:
            local+=1;attempts+=1;style=attempts%12
            spread=(.10,.22,.45,.8,1.5)[(attempts//12)%5]
            vals=weights if style<10 else areas
            coeff=[max(1e-9,float(v))*exp(rng.uniform(-spread,spread)) for v in vals]
            if style in (3,7,11):
                propose(dynamic(dims,demand,U,V,K,coeff,rng,attempts//12));continue
            if elites and style in (2,4,5,6,8,9):
                # Mutation uses a partial pattern as a seed, allowing arbitrary
                # removal, insertion, rotation choice, and order of unselected types.
                parent=rng.choice(elites);seq=[r[0] for r in parent]
                left=Counter(expanded);left.subtract(seq)
                tail=[i for i,n in left.items() for _ in range(n)]
                tail.sort(key=lambda i:coeff[i]*rng.uniform(.5,1.5),reverse=True)
                if seq and tail and style in (4,8):
                    # Deliberately interrupt the initial pattern with underused pieces.
                    for _ in range(1+rng.randrange(max(1,len(seq)//4))):
                        if not tail:break
                        a=rng.randrange(len(seq));b=rng.randrange(len(tail));seq[a],tail[b]=tail[b],seq[a]
                order=seq+tail
                for _ in range(1+rng.randrange(max(1,len(order)//4))):
                    a,b=rng.randrange(len(order)),rng.randrange(len(order))
                    if style%2:order[a],order[b]=order[b],order[a]
                    else:order.insert(b,order.pop(a))
            else:
                if style==0:coeff=[float(v)*exp(rng.uniform(-spread,spread)) for v in areas]
                if style==1:coeff=[float(v)*exp(rng.uniform(-spread,spread)) for v in maxdim]
                if style==10:coeff=[float(v)*exp(rng.uniform(-spread,spread)) for v in mindim]
                order=sorted(expanded,key=lambda i:coeff[i]*exp(rng.uniform(-spread*.5,spread*.5)),reverse=True)
            cap=total if style in (0,1,10) else 1
            generator=corner_generate if style in (0,1,2,4,5,8,10) else basic_generate
            for p in generator(order,dims,demand,U,V,K,rng,(attempts//3)%4,cap):propose(p)
        # Keep high dual-value candidates plus random exploration. This is heuristic,
        # not a claim that any omitted column is impossible or irrelevant.
        ranked=sorted(proposals,key=lambda s:(-proposals[s][0],s))
        selection=ranked[:1900];tail=ranked[1900:]
        if tail:selection+=rng.sample(tail,min(350,len(tail)))
        for s in selection:bank[s]=proposals[s][1]
        if len(bank)>8500:
            ranked=sorted((s for s in bank if s not in fixed),key=lambda s:(-sum(dual[i]*n for i,n in s),s))
            keep=fixed|set(ranked[:6200]);rest=ranked[6200:]
            if rest:keep|=set(rng.sample(rest,min(900,len(rest))))
            bank={s:p for s,p in bank.items() if s in keep}
        sigs=list(bank);patterns=list(bank.values());rr=[];cc=[];vv=[]
        for j,s in enumerate(sigs):
            for i,n in s:rr.append(i);cc.append(j);vv.append(n)
        A=csc_matrix((vv,(rr,cc)),shape=(len(keys),len(sigs)),dtype=float)
        event=dict(engine='corner_board_cover',phase=phase,patterns=len(bank),new_patterns=len(bank)-before,proposals=len(proposals),generated_orders=attempts,phase_generated=local,target=target,restricted_lp=None,accepted=False,reason='no_integer_cover_found')
        eligible=np.array([j for j,s in enumerate(sigs) if sum(areas[i]*n for i,n in s)+1e-10>=area_needed-(target-1)],dtype=int)
        event['eligible']=len(eligible);x=None
        remain=deadline-perf_counter()
        # Solve the full restricted master (incumbent makes it feasible); the
        # area filter is used on integer selection, never to starve the LP dual.
        if remain>.025:
            with warnings.catch_warnings():
                warnings.simplefilter('ignore',OptimizeWarning)
                lp=linprog(np.ones(len(sigs)),A_ub=-A,b_ub=-demand,bounds=(0,None),method='highs',options={'time_limit':min(.6,remain*.3),'threads':1})
            if lp.success:
                event['restricted_lp']=float(lp.fun);dual=np.maximum(0,-lp.ineqlin.marginals)
                weights=np.maximum(areas*.08,dual*.92+areas*.08)
                price=np.asarray(A.T@dual).ravel()
                # An active LP column is a valuable parent; also keep high-area parents.
                active=np.flatnonzero(lp.x>1e-7);ranked=np.argsort(price)
                el=list(dict.fromkeys([*active.tolist(),*ranked[-45:].tolist(),*np.argsort(np.asarray(A.T@areas).ravel())[-15:].tolist()]))
                elites=[patterns[j] for j in el]
                if target>=3 and lp.fun<=target+1e-7 and len(eligible):
                    dual/=max(1.,float(np.max(price)));price=np.asarray(A.T@dual).ravel()
                    slack=max(0,target-float(dual@demand))+1e-7
                    keep=eligible[(1-price[eligible])<=slack]
                    event['mip_patterns']=len(keep);remain=deadline-perf_counter()
                    if len(keep) and remain>.04:
                        B=A[:,keep];M=vstack([B,csc_matrix(np.ones((1,len(keep))))],format='csc')
                        constraint=LinearConstraint(M,np.r_[demand,0],np.r_[np.full(len(keys),np.inf),target])
                        with warnings.catch_warnings():
                            warnings.filterwarnings('ignore',message='Unrecognized options detected.*',category=RuntimeWarning)
                            res=milp(np.zeros(len(keep)),integrality=np.ones(len(keep)),bounds=Bounds(np.zeros(len(keep)),np.full(len(keep),target)),constraints=constraint,options={'time_limit':min(mip_seconds[phase-1] if mip_seconds is not None and phase<=len(mip_seconds) else 2.,max(.02,remain*.80)),'threads':1})
                        event['solver_status']=int(res.status)
                        if res.x is not None:x=np.zeros(len(sigs),dtype=int);x[keep]=np.rint(res.x).astype(int)
                elif target>=3:event['reason']='restricted_lp_above_target'
            else:event['reason']='restricted_lp_unavailable'
        if target==1:
            for j in eligible:
                s=dict(sigs[j])
                if all(s.get(i,0)>=n for i,n in enumerate(demand)):
                    x=np.zeros(len(sigs),dtype=int);x[j]=1;break
        elif target==2 and len(eligible):
            xx=pair_cover([sigs[j] for j in eligible],demand)
            if xx is not None:x=np.zeros(len(sigs),dtype=int);x[eligible]=xx
        if x is not None and np.min(x)>=0 and x.sum()<=target and np.all(A@x>=demand):
            candidate,removed=materialize(x,patterns,groups,T);validate(candidate,parts,W,H,K,T,N)
            if len(candidate[0])<len(best[0]):
                best=candidate;target=len(best[0])-1
                event.update(accepted=True,reason='reduced',boards=len(best[0]),removed_excess=removed,selected_patterns=int(np.count_nonzero(x)))
                for j,n in enumerate(x):
                    if n:fixed.add(sigs[j])
        event['seconds']=round(perf_counter()-t,5);events.append(event)
        if phase>=4 and not proposals:break
    return (best if len(best[0])<total else None),dict(engine='corner_board_cover',reason='reduced' if len(best[0])<total else 'sample_exhausted_or_budget',accepted=len(best[0])<total,patterns=len(bank),generated_orders=attempts,phases=events,seconds=perf_counter()-start,boards=len(best[0]),lower=lower)
