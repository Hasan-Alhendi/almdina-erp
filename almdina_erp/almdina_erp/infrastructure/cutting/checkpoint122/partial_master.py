"""Novel two-level matheuristic: select the almost-complete integer master,
then explicitly repair remaining piece identities in the chosen target boards."""
from collections import deque,Counter
from pathlib import Path
from time import perf_counter
import json,shutil,subprocess,warnings
import numpy as np
from scipy.optimize import milp,Bounds,LinearConstraint
from scipy.sparse import csc_matrix,hstack,vstack,eye
from engine import Rect,validate
from exact_repair import collides,repair_board

def partial_master(A,demand,target,areas,keep,budget):
    if not len(keep):return None
    B=A[:,keep];m=len(keep);n=len(demand)
    C=vstack([hstack([B,eye(n)],format='csc'),csc_matrix(np.r_[np.ones(m),np.zeros(n)].reshape(1,-1))],format='csc')
    constraint=LinearConstraint(C,np.r_[demand,0],np.r_[np.full(n,np.inf),target])
    objective=np.r_[np.zeros(m),areas+1e-5]
    with warnings.catch_warnings():
        warnings.filterwarnings('ignore',message='Unrecognized options detected.*',category=RuntimeWarning)
        sol=milp(objective,integrality=np.r_[np.ones(m),np.zeros(n)],bounds=Bounds(np.zeros(m+n),np.r_[np.full(m,target),demand]),constraints=constraint,options={'time_limit':budget,'threads':1})
    if sol.x is None:return None
    x=np.zeros(A.shape[1],dtype=int);x[keep]=np.maximum(0,np.rint(sol.x[:m]).astype(int))
    if x.sum()>target:return None
    miss=np.maximum(0,demand-A@x);cost=float(miss@areas)
    return x,cost,int(miss.sum()),int(sol.status)

def materialize_partial(selected,patterns,groups,T,target):
    remaining=[deque(g) for g in groups];sheets=[]
    for j,num in enumerate(selected):
        for _ in range(int(num)):
            s=[]
            for i,x,y,w,h in patterns[j]:
                if remaining[i]:s.append((remaining[i].popleft(),Rect(x+T,y+T,w,h)))
            sheets.append(s)
    missing=[p for g in remaining for p in g]
    return sheets,missing

def repair(sheets,missing,parts,W,H,K,T,N,target,budget,seed):
    start=perf_counter();deadline=start+budget
    if not missing:
        raw=([s for s in sheets if s],[]);validate(raw,parts,W,H,K,T,N);return raw,dict(missing=0,seconds=0)
    node=shutil.which('node')
    if not node or budget<.1:return None,dict(reason='backend_unavailable')
    idx={p.id:i for i,p in enumerate(parts)};initial=[None]*len(parts);U,V=W-2*T+K,H-2*T+K
    for b,s in enumerate(sheets):
        for p,r in s:initial[idx[p.id]]=dict(b=b,x=r.x-T,y=r.y-T,w=r.w+K,h=r.h+K)
    for p in missing:
        w,h=p.w+K,p.h+K
        if w>U or h>V:w,h=h,w
        initial[idx[p.id]]=dict(b=target,x=0,y=0,w=w,h=h)
    assert all(p is not None for p in initial)
    data=dict(U=U,V=V,target=target,parts=[dict(w=p.w+K,h=p.h+K,rotate=p.rotate) for p in parts],initial=initial,ms=int(budget*.7*1000),seed=seed,removeIndex=target)
    try:
        p=subprocess.run([node,str(Path(__file__).parent/'js'/'partial_repair.js')],input=json.dumps(data),capture_output=True,text=True,timeout=budget+3,check=True);out=json.loads(p.stdout)
    except (subprocess.SubprocessError,ValueError) as e:return None,dict(reason='backend_error',error=str(e))
    trace={k:v for k,v in out.items() if k not in ('positions','near_positions')};trace['missing']=len(missing)
    for pos in [out['positions']] if out['ok'] else out.get('near_positions',[]):
        if perf_counter()>=deadline:break
        bins=[[i for i,q in enumerate(pos) if q['b']==j] for j in range(target)];new=pos[:];failed=False
        for ids in bins:
            if not any(collides(pos[i],pos[j]) for a,i in enumerate(ids) for j in ids[:a]):continue
            rr=repair_board(ids,pos,parts,U,V,K,min(deadline,perf_counter()+2.0))
            if rr is None:failed=True;break
            for i,q in rr.items():new[i]=q
        if failed:continue
        sheets=[[] for _ in range(target)]
        for p,q in zip(parts,new):sheets[q['b']].append((p,Rect(q['x']+T,q['y']+T,q['w']-K,q['h']-K)))
        raw=([s for s in sheets if s],[]);validate(raw,parts,W,H,K,T,N)
        return raw,dict(trace,seconds=perf_counter()-start)
    return None,dict(trace,seconds=perf_counter()-start)
