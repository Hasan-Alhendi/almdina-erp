"""One-order C++ constructive strategy. Exact identity rematerialization, no prior layouts."""
import os,subprocess,math
from collections import defaultdict,deque
from pathlib import Path
from time import perf_counter
from engine import parse,Rect,validate
from deep_experiments import serialize
from verify_results import verify_plan
from shape_search import search
from conservative_bound import lower_bound

def construct(case,budget=.2):
    if not math.isfinite(budget) or budget<=0:raise ValueError('budget')
    start=perf_counter()
    W,H,K,T,N,parts=parse(case);U,V=W-2*T+K,H-2*T+K
    # Bound all C++/NumPy integer operations before crossing the process boundary.
    if max(U,V)>100_000_000 or len(parts)>100_000 or U*V*len(parts)>2**63-1:
        raise ValueError('unsupported compiled-engine numeric range')
    groups=defaultdict(deque)
    for p in parts:
        key=(*sorted((p.w,p.h)),True) if p.rotate else (p.w,p.h,False)
        groups[key].append(p)
    keys=sorted(groups)
    lb=lower_bound(parts,W,H,K,T)
    if lb>N:raise ValueError("insufficient stock by safe bound")
    remain=budget-(perf_counter()-start)
    if remain<=.006:raise TimeoutError('input preparation consumed budget')
    exe=Path(__file__).parent/'cpp'/('construct115c.exe' if os.name=='nt' else 'construct115c')
    if not exe.is_file():raise FileNotFoundError('build cpp/construct115.cpp first')
    ms=max(1,int(remain*1000))
    lines=[f'{U} {V} {K} {N} {ms} {lb} {len(keys)}']
    lines += [f'{w+K} {h+K} {int(rot)} {len(groups[w,h,rot])}' for w,h,rot in keys]
    q=subprocess.run([str(exe)],input='\n'.join(lines)+'\n',text=True,capture_output=True,timeout=remain+.2,check=True)
    rows=q.stdout.splitlines();n,attempts,dyn,first=rows[0].split();pos=1;sheets=[]
    for _ in range(int(n)):
        count=int(rows[pos]);pos+=1;sheet=[]
        if count<=0:raise ValueError('empty board')
        for _ in range(count):
            ti,x,y,w,h=map(int,rows[pos].split());pos+=1
            if not 0<=ti<len(keys):raise ValueError('unknown type')
            p=groups[keys[ti]].popleft()
            sheet.append((p,Rect(x+T,y+T,w-K,h-K)))
        sheets.append(sheet)
    if pos!=len(rows) or any(groups.values()):raise ValueError('incomplete output')
    raw=(sheets,[]);validate(raw,parts,W,H,K,T,N);p=serialize(raw,len(parts));verify_plan(case,p)
    return p,dict(lower_bound=lb,attempts=int(attempts),dynamic_attempts=int(dyn),first_internal_seconds=float(first),construct_seconds=perf_counter()-start,sequence=q.stderr.strip())

def optimize(case,budget=.2):
    start=perf_counter()
    p,tr=construct(case,budget*.80)
    remaining=budget-(perf_counter()-start)
    if remaining>.04:
        p,_,_,_,shape=search(case,p,budget=remaining);tr['shape']=shape
    verify_plan(case,p);tr['search_seconds']=perf_counter()-start
    return p,tr
