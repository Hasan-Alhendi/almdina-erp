"""Bounded mixed-integer multi-bin feasibility formulation. Independent candidate
validation; solver infeasibility is reported as solver status, not a formal proof.
"""
from time import perf_counter
from math import gcd
from functools import reduce
from collections import defaultdict
import warnings
import numpy as np
from scipy.optimize import milp,Bounds,LinearConstraint
from scipy.sparse import coo_matrix
from engine import Rect,validate
from vector_bound import data_for

def search(raw,parts,W,H,K,T,N,lower,budget=12):
 t=perf_counter();target=len(raw[0])-1;n=len(parts);trace=dict(engine='exact_multibin_milp',target=target,parts=n,accepted=False)
 if target<lower or n>34 or target<1:return None,dict(trace,reason='size_or_bound',seconds=0)
 U,V=W-2*T+K,H-2*T+K;unit=reduce(gcd,[U,V]+[v for p in parts for v in (p.w+K,p.h+K)]);u,v=U//unit,V//unit
 dims=[]
 for p in parts:
  a=[((p.w+K)//unit,(p.h+K)//unit)]
  if p.rotate and p.w!=p.h:a.append((a[0][1],a[0][0]))
  a=[q for q in a if q[0]<=u and q[1]<=v]
  if not a:raise ValueError('infeasible dimensions')
  dims.append(a)
 # Descending area order is used for symmetry breaking and target selection.
 order=sorted(range(n),key=lambda i:-(parts[i].w+K)*(parts[i].h+K));rank={i:j for j,i in enumerate(order)}
 lows=[];highs=[];integer=[];rr=[];cc=[];vv=[];lb=[];ub=[]
 def var(lo,hi,integ=1):
  j=len(lows);lows.append(lo);highs.append(hi);integer.append(integ);return j
 def row(terms,lo=-np.inf,hi=np.inf):
  for j,c in terms:
   if c:rr.append(len(lb));cc.append(j);vv.append(float(c))
  lb.append(lo);ub.append(hi)
 X=[var(0,u,0) for _ in parts];Y=[var(0,v,0) for _ in parts]
 Z=[];R=[]
 for i,p in enumerate(parts):
  z=[[var(0,int(b<=rank[i])) for o in dims[i]] for b in range(target)];Z.append(z)
  row([(q,1) for a in z for q in a],1,1)
  ri=[(q,1) for a in z for o,q in enumerate(a) if o==1];R.append(ri)
  row([(X[i],1)]+[(q,w) for a in z for q,(w,h) in zip(a,dims[i])],hi=u)
  row([(Y[i],1)]+[(q,h) for a in z for q,(w,h) in zip(a,dims[i])],hi=v)
 # Board area plus orientation-aware valid conservative-scale rows.
 relaxed=data_for(parts,W,H,K,T,target,8)
 if relaxed:
  for b in range(target):
   for k,cap in enumerate(relaxed['cap']):
    row([(q,relaxed['vectors'][i][o][k]/cap) for i in range(n) for o,q in enumerate(Z[i][b])],hi=1)
 else:
  for b in range(target):row([(q,w*h/(u*v)) for i in range(n) for q,(w,h) in zip(Z[i][b],dims[i])],hi=1)
 # Identical original dimensions: board IDs ordered to cut label permutations.
 groups=defaultdict(list)
 for i in order:groups[(parts[i].w,parts[i].h,parts[i].rotate)].append(i)
 for g in groups.values():
  for i,j in zip(g,g[1:]):row([(q,b) for b,a in enumerate(Z[i]) for q in a]+[(q,-b) for b,a in enumerate(Z[j]) for q in a],hi=0)
 for i in range(n):
  for j in range(i):
   legal=[]
   for ax,C in ((0,u),(1,v)):
    if any(a[ax]+b[ax]<=C for a in dims[i] for b in dims[j]):
     legal.extend([(ax,i,j,C),(ax,j,i,C)])
   if not legal:
    for b in range(target):row([(q,1) for q in Z[i][b]+Z[j][b]],hi=1)
    continue
   directions=[]
   for ax,a,b,C in legal:
    z=var(0,1);directions.append(z);A=X if ax==0 else Y
    row([(A[a],1),(A[b],-1),(z,C)]+[(q,dims[a][o][ax]) for zz in Z[a] for o,q in enumerate(zz)],hi=C)
    # Strong orientation cuts: exclude selecting an impossible separation
    # given either fixed orientation pair.
    for oa,da in enumerate(dims[a]):
     for ob,db in enumerate(dims[b]):
      if da[ax]+db[ax]>C:
       row([(z,1)]+[(zz[oa],1) for zz in Z[a]]+[(zz[ob],1) for zz in Z[b]],hi=2)
   row([(z,1) for z in directions],hi=1)
   for b in range(target):row([(z,1) for z in directions]+[(q,-1) for q in Z[i][b]+Z[j][b]],lo=-1)
 # Reflection of board 0 is safe because its largest anchor is fixed there.
 i=order[0];row([(X[i],2)]+[(q,w) for a in Z[i] for q,(w,h) in zip(a,dims[i])],hi=u)
 row([(Y[i],2)]+[(q,h) for a in Z[i] for q,(w,h) in zip(a,dims[i])],hi=v)
 M=coo_matrix((vv,(rr,cc)),shape=(len(lb),len(lows))).tocsc()
 trace.update(variables=len(lows),rows=len(lb))
 remain=budget-(perf_counter()-t)
 if remain<=.02:return None,dict(trace,reason='construction_deadline',seconds=perf_counter()-t)
 with warnings.catch_warnings():
  warnings.filterwarnings('ignore',message='Unrecognized options detected.*',category=RuntimeWarning)
  sol=milp(np.zeros(len(lows)),integrality=np.array(integer),bounds=Bounds(lows,highs),constraints=LinearConstraint(M,lb,ub),options={'time_limit':remain,'threads':1})
 trace.update(solver_status=int(sol.status),solver_message=str(sol.message),nodes=int(getattr(sol,'mip_node_count',0) or 0))
 if sol.x is not None and np.all(np.isfinite(sol.x)):
  sheets=[[] for b in range(target)]
  for i,p in enumerate(parts):
   chosen=[(b,o) for b,zz in enumerate(Z[i]) for o,q in enumerate(zz) if sol.x[q]>.5]
   if len(chosen)!=1:return None,dict(trace,reason='nonintegral_candidate',seconds=perf_counter()-t)
   b,o=chosen[0];w,h=dims[i][o]
   sheets[b].append((p,Rect(T+round(sol.x[X[i]])*unit,T+round(sol.x[Y[i]])*unit,w*unit-K,h*unit-K)))
  res=([s for s in sheets if s],[])
  try:validate(res,parts,W,H,K,T,N)
  except ValueError:return None,dict(trace,reason='candidate_rejected',seconds=perf_counter()-t)
  return res,dict(trace,accepted=True,reason='feasible_validated',seconds=perf_counter()-t)
 return None,dict(trace,reason='solver_infeasible' if sol.status==2 else 'limit_or_unknown',seconds=perf_counter()-t)
