"""Bounded one-board integer MILP feasibility model (SciPy/HiGHS).

Coordinates and dimensions are integer multiples of a common exact unit.
All separation directions are allowed, as are legal 90-degree rotations.
The solver's floating-point internals are NOT an independent geometry proof:
every candidate is rounded to integer variables and revalidated exactly.
"""
from math import gcd
from functools import reduce
from time import perf_counter
from collections import defaultdict
from engine import Rect, validate

def backend_version():
    import scipy
    return scipy.__version__

def solve_one(parts,W,H,K,T,N,deadline):
    start=perf_counter()
    info=dict(engine='exact_milp',backend='scipy-highs',target=1,parts=len(parts),accepted=False)
    if not parts:return None,dict(info,reason='empty')
    if len(parts)>18:return None,dict(info,reason='size_limit')
    if deadline<=start:return None,dict(info,reason='deadline')
    if sum((p.w+K)*(p.h+K) for p in parts)>(W-2*T+K)*(H-2*T+K):
        return None,dict(info,reason='area_infeasible',seconds=0)
    # Trailing kerf convention used by the existing independent validator.
    u=reduce(gcd,[W-2*T+K,H-2*T+K]+[v for p in parts for v in (p.w+K,p.h+K)])
    CW,CH=(W-2*T+K)//u,(H-2*T+K)//u
    try:
        import numpy as np
        from scipy.optimize import milp,Bounds,LinearConstraint
        from scipy.sparse import coo_matrix
    except ImportError:
        return None,dict(info,reason='backend_unavailable',seconds=round(perf_counter()-start,6))
    n=len(parts);pairs=[(i,j) for i in range(n) for j in range(i+1,n)]
    size=3*n+4*len(pairs);lo=np.zeros(size);hi=np.ones(size);c=np.zeros(size)
    ri=[];ci=[];vv=[];lb=[];ub=[]
    def add(terms,lower=-np.inf,upper=np.inf):
        for k,v in terms:
            if v:ri.append(len(lb));ci.append(k);vv.append(float(v))
        lb.append(lower);ub.append(upper)
    def x(i):return i
    def y(i):return n+i
    def r(i):return 2*n+i
    dims=[]
    for i,p in enumerate(parts):
        a,b=(p.w+K)//u,(p.h+K)//u;d=b-a;dims.append((a,b,d))
        hi[x(i)]=CW;hi[y(i)]=CH
        if not p.rotate or a==b:hi[r(i)]=0
        add(((x(i),1),(r(i),d)),upper=CW-a)
        add(((y(i),1),(r(i),-d)),upper=CH-b)
    # Reflection symmetry: anchor one largest piece to its left/bottom half.
    i=max(range(n),key=lambda j:parts[j].w*parts[j].h);a,b,d=dims[i]
    add(((x(i),2),(r(i),d)),upper=CW-a)
    add(((y(i),2),(r(i),-d)),upper=CH-b)
    # Symmetry among identical original dimensions and rotation permissions.
    # The anchor is an identity, so never order an equivalent piece before it.
    groups=defaultdict(list)
    for j,p in enumerate(parts):groups[(p.w,p.h,p.rotate)].append(j)
    # Avoid combining reflection and an incompatible x-order for anchor group.
    for g in groups.values():
        if i in g:continue
        for lhs,rhs in zip(g,g[1:]):add(((x(lhs),1),(x(rhs),-1)),upper=0)
    for k,(i,j) in enumerate(pairs):
        a,b,d=dims[i];aa,bb,dd=dims[j];s=3*n+k*4
        add(((s,1),(s+1,1),(s+2,1),(s+3,1)),lower=1,upper=1)
        add(((x(i),1),(x(j),-1),(r(i),d),(s,CW)),upper=CW-a)
        add(((x(j),1),(x(i),-1),(r(j),dd),(s+1,CW)),upper=CW-aa)
        add(((y(i),1),(y(j),-1),(r(i),-d),(s+2,CH)),upper=CH-b)
        add(((y(j),1),(y(i),-1),(r(j),-dd),(s+3,CH)),upper=CH-bb)
    A=coo_matrix((vv,(ri,ci)),shape=(len(lb),size)).tocsc()
    remaining=deadline-perf_counter()
    info.update(integer_unit_um=u,variables=size,rows=len(lb),pair_disjunctions=len(pairs))
    if remaining<=0:return None,dict(info,reason='deadline',seconds=round(perf_counter()-start,6))
    result=milp(c,integrality=np.ones(size),bounds=Bounds(lo,hi),constraints=LinearConstraint(A,lb,ub),
                options={'time_limit':max(.001,remaining),'presolve':True,'disp':False})
    info.update(solver_status=int(result.status),solver_message=str(result.message),
                nodes=int(getattr(result,'mip_node_count',0) or 0))
    plan=None
    if result.x is not None and np.all(np.isfinite(result.x)):
        values=np.rint(result.x).astype(np.int64)
        if float(np.max(np.abs(result.x-values)))<=1e-4:
            sheet=[]
            for i,p in enumerate(parts):
                rot=int(values[r(i)]);w,h=(p.h,p.w) if rot else (p.w,p.h)
                sheet.append((p,Rect(T+int(values[x(i)])*u,T+int(values[y(i)])*u,w,h)))
            candidate=([sheet],[])
            try:validate(candidate,parts,W,H,K,T,N)
            except ValueError:info['reason']='solver_candidate_rejected'
            else:plan=candidate;info.update(reason='feasible_validated',boards=1,unplaced=0)
        else:info['reason']='nonintegral_candidate_rejected'
    if plan is None:info.setdefault('reason','solver_infeasible' if result.status==2 else 'solver_limit_or_unknown' if result.status==1 else 'solver_no_valid_candidate')
    info['seconds']=round(perf_counter()-start,6)
    return plan,info
