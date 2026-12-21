"""One-order, time-limited portfolio with shared LNS/master patterns.
No historical or competitor input. Candidate acceptance verifies original IDs,
geometry, stock and rotation. Only fewer-board candidates replace the guard.
"""
from time import perf_counter
from math import isfinite
from collections import Counter
import json,shutil,subprocess
from pathlib import Path
import numpy as np
from scipy.sparse import csc_matrix
from guarded115 import optimize as guarded
from master115 import optimize as cold_master
from engine import parse,Rect,validate
from verify_results import verify_plan
from deep_experiments import deserialize,serialize
from cover_search_v1 import type_key
from partial_master import materialize_partial
from partial_master120 import partial_master
from solver_runtime120 import ensure_single_thread

def optimize(case,budget=10):
    if not isfinite(budget) or budget<=0:raise ValueError('budget')
    start=perf_counter();deadline=start+budget
    ensure_single_thread()
    best,tr=guarded(case,min(1.0,budget*.36));verify_plan(case,best)
    W,H,K,T,N,parts=parse(case);lower=tr['lower_bound'];U,V=W-2*T+K,H-2*T+K
    keys=sorted(set(map(type_key,parts)));ki={k:i for i,k in enumerate(keys)};ids={p.id:i for i,p in enumerate(parts)}
    types=[ki[type_key(p)] for p in parts];groups=[[] for _ in keys]
    for p,i in zip(parts,types):groups[i].append(p)
    demand=np.array([len(g) for g in groups]);areas=np.array([(g[0].w+K)*(g[0].h+K)/(U*V) for g in groups])
    trace=dict(guarded=tr,initial_boards=best['boards'],lower_bound=lower,stages=[],type_ratio=len(keys)/len(parts))
    def remaining():return deadline-perf_counter()
    def accept(p,stage):
        nonlocal best
        verify_plan(case,p)
        if p['boards']<lower:raise ValueError('bound contradicts plan')
        if p['boards']<best['boards']:
            best=p;stage['accepted']=True
        else:stage['accepted']=False
        trace['stages'].append(stage)
    # Highly repetitive type sets suit the restricted master especially well.
    if best['boards']>lower and len(keys)/len(parts)<=.22 and remaining()>2:
        t=perf_counter()
        try:
            p,mt=cold_master(case,min(4.3,remaining()*.48));accept(p,dict(stage='typed_master',trace=mt,seconds=perf_counter()-t))
        except (TimeoutError,subprocess.TimeoutExpired) as e:trace['stages'].append(dict(stage='typed_master',timeout=True))
        except subprocess.CalledProcessError as e:
            if e.returncode!=3:raise
            trace['stages'].append(dict(stage='typed_master',no_solution=True))
    node=shutil.which('node')
    if not node:raise RuntimeError('node backend required for portfolio')
    script=Path(__file__).parent/'js'/'adaptive_harvest118.js'
    def encode(sheets):return [[[ids[p.id],r.x-T,r.y-T,r.w+K,r.h+K] for p,r in s] for s in sheets]
    def decode(out):
        boards=[[(parts[i],Rect(x+T,y+T,w-K,h-K)) for i,x,y,w,h in s] for s in out['boards']]
        missing=[parts[i] for i in out['missing']]
        validate(([s for s in boards if s],missing),parts,W,H,K,T,N)
        return boards,missing
    def run_js(initial,target,duration,seed,mode,warm=None):
        data=dict(U=U,V=V,K=K,target=target,parts=[dict(w=p.w+K,h=p.h+K,rotate=p.rotate) for p in parts],initial=initial,types=types,ms=max(1,int(duration*1000)),seed=seed,mode=mode,warm=warm)
        try:
            proc=subprocess.run([node,str(script)],input=json.dumps(data),text=True,capture_output=True,timeout=min(remaining()-.04,duration+.2),check=True)
            o=json.loads(proc.stdout);decode(o)
            return o
        except subprocess.TimeoutExpired:return None
    while best['boards']>lower and remaining()>.45:
        initial=encode(deserialize(case,best)[0]);target=best['boards']-1
        t=perf_counter()
        o=run_js(initial,target,max(.1,min(6.2,remaining()*.73)),9801,'adaptive')
        if o is None:break
        b,m=decode(o)
        d=dict(stage='lns',iterations=o['iterations'],missing=len(m),harvested=o['harvested'],seconds=perf_counter()-t)
        if not m:
            accept(serialize(([s for s in b if s],[]),len(parts)),d);continue
        trace['stages'].append(d)
        warm=dict(boards=o['boards'],missing=o['missing'])
        warm_cost=sum(areas[types[i]] for i in o['missing'])
        if remaining()>.85 and o['patterns']:
            t=perf_counter();bank={}
            for sh in initial+o['patterns']:
                pattern=[(types[i],x,y,w-K,h-K) for i,x,y,w,h in sh]
                sig=tuple(sorted(Counter(p[0] for p in pattern).items()))
                if sig:bank.setdefault(sig,pattern)
            pats=list(bank.values());rr=[];cc=[];vv=[]
            for j,sig in enumerate(bank):
                for i,n in sig:rr.append(i);cc.append(j);vv.append(n)
            A=csc_matrix((vv,(rr,cc)),shape=(len(keys),len(bank)),dtype=float)
            # Single partial master: prioritizes real missing area; any complete
            # solution remains subject to independent geometry validation.
            ms=min(1.25,max(.08,remaining()*.44))
            diag={}
            psol=partial_master(A,demand,target,areas,np.arange(len(bank)),ms,diag)
            st=dict(stage='shared_master',patterns=len(bank),seconds=perf_counter()-t,**diag)
            if psol is not None:
                xx,cost,n,status=psol;sheets,missing=materialize_partial(xx,pats,groups,T,target)
                validate(([s for s in sheets if s],missing),parts,W,H,K,T,N)
                st.update(missing=len(missing),status=status)
                if not missing:
                    accept(serialize(([s for s in sheets if s],[]),len(parts)),st);continue
                if cost<warm_cost:
                    bb=encode(sheets)
                    while len(bb)<target:bb.append([])
                    warm=dict(boards=bb,missing=[ids[p.id] for p in missing])
            trace['stages'].append(st)
        if remaining()>.35:
            t=perf_counter();o=run_js(initial,target,max(.08,remaining()-.25),9813,'ejection',warm)
            if o is None:break
            b,m=decode(o);d=dict(stage='warm_ejection',iterations=o['iterations'],missing=len(m),seconds=perf_counter()-t)
            if not m:
                accept(serialize(([s for s in b if s],[]),len(parts)),d);continue
            trace['stages'].append(d)
        break
    verify_plan(case,best);trace['seconds']=perf_counter()-start
    return best,trace
