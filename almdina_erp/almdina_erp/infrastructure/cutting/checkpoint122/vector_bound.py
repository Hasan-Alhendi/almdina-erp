"""Exact finite feasibility relaxation, based on necessary conservative scales.
Chosen rows are integer capacity constraints, each item retains legal orientations.
An exhausted search can tighten the lower bound; a timeout proves nothing.
"""
from pathlib import Path
from time import perf_counter
import json,subprocess,shutil
from collections import Counter
import numpy as np
from conservative_bound import transforms

def data_for(parts,W,H,K,T,target,max_rows=18):
 U,V=W-2*T+K,H-2*T+K;cap=U*V
 dims=[]
 for p in parts:
  a=[(p.w+K,p.h+K)];a.extend([(p.h+K,p.w+K)] if p.rotate and p.w!=p.h else [])
  a=[(x,y) for x,y in a if x<=U and y<=V]
  if not a:raise ValueError('infeasible piece')
  dims.append(a)
 n=len(parts);d0=[d[0] for d in dims];d1=[d[-1] for d in dims]
 ax=transforms([x for x,y in d0+d1],U);ay=transforms([y for x,y in d0+d1],V)
 if len(ax)*len(ay)*n>20_000_000:return None
 rows=(ax[:,None,:]*ay[None,:,:]).reshape(-1,2*n);rows=np.unique(rows,axis=0)
 area=np.array([x*y for x,y in d0+d1],dtype=np.int64)
 # Area must be first; remaining rows selected by global load and orientation discrimination.
 strength=np.minimum(rows[:,:n],rows[:,n:]).sum(axis=1)
 diff=np.abs(rows[:,:n]-rows[:,n:]).sum(axis=1)
 idx=np.argsort(strength)[::-1];idx2=np.argsort(strength+.12*diff)[::-1]
 selected=[area]
 for idxs,quota in ((idx[:max_rows*2],max_rows//2),(idx2[:max_rows*2],max_rows)):
  for i in idxs:
   q=rows[i]
   if len(selected)>=quota:break
   if not any(np.array_equal(q,s) for s in selected):selected.append(q)
  if len(selected)>=max_rows:break
 # Fill remaining slots with strongest distinct rows.
 for i in idx:
  if len(selected)>=max_rows:break
  if not any(np.array_equal(rows[i],s) for s in selected):selected.append(rows[i])
 vectors=[[[int(q[i]) for q in selected]]+([[int(q[i+n]) for q in selected]] if len(dims[i])>1 else []) for i in range(n)]
 conflicts=[[] for _ in dims]
 for i in range(n):
  for j in range(i):
   if not any(x+a<=U or y+b<=V for x,y in dims[i] for a,b in dims[j]):
    conflicts[i].append(j);conflicts[j].append(i)
 # The JS additions are exact for integer inputs <= 2^53.
 if cap*2>=2**53:return None
 return dict(vectors=vectors,conflicts=conflicts,cap=[cap]*len(selected),target=target)

def search(parts,W,H,K,T,lower,upper,budget=1.5,rows=18):
 start=perf_counter();node=shutil.which('node')
 if not node or len(parts)>80:return lower,dict(reason='size_or_backend_limit',seconds=0)
 data=data_for(parts,W,H,K,T,lower,rows)
 if data is None:return lower,dict(reason='matrix_limit',seconds=perf_counter()-start)
 data.update(ms=max(1,int(budget*1000)),nodeLimit=1_500_000)
 try:
  p=subprocess.run([node,str(Path(__file__).parent/'js'/'vector_relaxation.js')],input=json.dumps(data),capture_output=True,text=True,timeout=budget+2,check=True);out=json.loads(p.stdout)
 except (ValueError,subprocess.SubprocessError) as e:return lower,dict(reason='backend_error',error=str(e),seconds=perf_counter()-start)
 trace=dict(reason=out['status'],nodes=out['nodes'],pruned=out['pruned'],cacheHits=out['cacheHits'],rows=len(data['cap']),target=lower,seconds=perf_counter()-start)
 if out['status']=='relaxation_feasible':
  # Verify the returned relaxed bin assignment exactly, not a geometric plan.
  ll=[[0]*len(data['cap']) for _ in range(lower)];assigned={}
  assert len(out['assignment'])==len(parts)
  for i,b,o in out['assignment']:
   assert i not in assigned and 0<=b<lower and 0<=o<len(data['vectors'][i])
   assert not any(assigned.get(j)==b for j in data['conflicts'][i])
   assigned[i]=b;ll[b]=[a+h for a,h in zip(ll[b],data['vectors'][i][o])]
  assert all(q<=c for l in ll for q,c in zip(l,data['cap']))
  trace['assignment']=out['assignment']
 if out['status']=='exhausted_relaxation_infeasible':
  new=lower+1
  if new>upper:raise ValueError('relaxation contradicts validated plan')
  trace['constraint_data']=data;trace['new_bound']=new
  return new,trace
 return lower,trace
