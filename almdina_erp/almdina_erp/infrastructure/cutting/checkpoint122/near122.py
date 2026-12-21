"""Fresh partial LNS + directed multi-board exact reconstruction.
Partial states are separately verified and never accepted as complete plans."""
from time import perf_counter
from pathlib import Path
from itertools import combinations
import json,subprocess,shutil
from engine import Rect,validate,pack
from conservative_bound import lower_bound
from exact_multibin import search as exact
from random import Random

def search(raw,parts,W,H,K,T,N,lower,budget=12,seed=9813):
    t=perf_counter();end=t+budget;target=len(raw[0])-1
    tr=dict(engine='near_multi_board',target=target)
    if target<lower or target<1:return None,tr
    ids={p.id:i for i,p in enumerate(parts)}
    data=dict(U=W-2*T+K,V=H-2*T+K,K=K,target=target,parts=[dict(w=p.w+K,h=p.h+K,rotate=p.rotate) for p in parts],initial=[[[ids[p.id],r.x-T,r.y-T,r.w+K,r.h+K] for p,r in s] for s in raw[0]],ms=int(budget*.63*1000),seed=seed)
    try:
        proc=subprocess.run([shutil.which('node'),str(Path(__file__).parent/'js/ejection_repack.js')],input=json.dumps(data),text=True,capture_output=True,timeout=budget*.63+.5,check=True)
        o=json.loads(proc.stdout)
    except subprocess.TimeoutExpired:return None,dict(tr,reason='timeout')
    boards=[[(parts[i],Rect(x+T,y+T,w-K,h-K)) for i,x,y,w,h in s] for s in o['boards']]
    miss=[parts[i] for i in o['missing']]
    if len(boards)!=target:raise ValueError('partial target mismatch')
    validate(([s for s in boards if s],miss),parts,W,H,K,T,N)
    tr.update(missing=len(miss),iterations=o['iterations'],partial=dict(boards=o['boards'],missing=o['missing']),attempts=[])
    if not miss:return (boards,[]),dict(tr,reason='lns')
    if len(miss)>3:return None,dict(tr,reason='missing_limit')
    A=lambda p:(p.w+K)*(p.h+K);cap=data['U']*data['V'];rng=Random(seed)
    candidates=[]
    for k in (2,3):
        for combo in combinations(range(target),k):
            pool=[p for j in combo for p,r in boards[j]]+miss
            slack=k*cap-sum(map(A,pool))
            if slack<0 or len(pool)>34 or lower_bound(pool,W,H,K,T)>k:continue
            candidates.append((k,len(pool),-slack,combo,pool))
    candidates.sort(key=lambda x:x[:4]);tr['eligible']=len(candidates)
    def merge(combo,q):
        result=([s for i,s in enumerate(boards) if i not in combo and s]+q[0],[])
        validate(result,parts,W,H,K,T,N)
        if len(result[0])>target:raise ValueError('target exceeded')
        return result
    # Short geometric reconstruction then exact multi-bin solve on a restricted subset.
    for k,n,_,combo,pool in candidates[:8]:
        if end-perf_counter()<.4:break
        until=min(end-.2,perf_counter()+.16)
        for _ in range(20):
            if perf_counter()>until:break
            p=pack(sorted(pool,key=lambda p:A(p)*rng.uniform(.65,1.35),reverse=True),W,H,K,T,k,'maxrects',rng.choice(('short','area')),until)
            if p and not p[1]:return merge(combo,p),dict(tr,reason='joint_constructive')
        extra=pack(miss,W,H,K,T,1,'maxrects','area',min(end-.1,perf_counter()+.1))
        if extra and not extra[1] and end-perf_counter()>.5:
            q,evt=exact(([boards[i] for i in combo]+extra[0],[]),pool,W,H,K,T,k+1,k,min(1.4,end-perf_counter()-.2))
            tr['attempts'].append(dict(combo=combo,trace=evt))
            if q:return merge(combo,q),dict(tr,reason='joint_exact')
    return None,dict(tr,reason='not_repaired')
