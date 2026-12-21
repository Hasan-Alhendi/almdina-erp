"""Instrumented partial master; an operational solver failure is not infeasibility."""
import warnings
import numpy as np
from scipy.optimize import milp,Bounds,LinearConstraint
from scipy.sparse import csc_matrix,hstack,vstack,eye
def partial_master(A,demand,target,areas,keep,budget,diagnostics=None):
    if not len(keep):return None
    B=A[:,keep];m=len(keep);n=len(demand)
    C=vstack([hstack([B,eye(n)],format='csc'),csc_matrix(np.r_[np.ones(m),np.zeros(n)].reshape(1,-1))],format='csc')
    constraint=LinearConstraint(C,np.r_[demand,0],np.r_[np.full(n,np.inf),target])
    objective=np.r_[np.zeros(m),areas+1e-5]
    with warnings.catch_warnings():
        warnings.filterwarnings('ignore',message='Unrecognized options detected.*',category=RuntimeWarning)
        sol=milp(objective,integrality=np.r_[np.ones(m),np.zeros(n)],bounds=Bounds(np.zeros(m+n),np.r_[np.full(m,target),demand]),constraints=constraint,options={'time_limit':budget,'threads':1})
    if diagnostics is not None:diagnostics.update(solver_status=int(sol.status),solver_message=str(sol.message))
    if sol.status==4:raise RuntimeError("HiGHS model/solver failure: "+str(sol.message))
    if sol.x is None:return None
    x=np.zeros(A.shape[1],dtype=int);x[keep]=np.maximum(0,np.rint(sol.x[:m]).astype(int))
    if x.sum()>target:return None
    miss=np.maximum(0,demand-A@x);cost=float(miss@areas)
    return x,cost,int(miss.sum()),int(sol.status)

