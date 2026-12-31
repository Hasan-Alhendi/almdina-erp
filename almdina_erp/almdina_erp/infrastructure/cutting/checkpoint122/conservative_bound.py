"""Conservative scale lower bounds, using integer dual-feasible transforms.
If sum lengths <= capacity, transformed sum <= capacity. Product transforms
on the two axes yield a valid 2D packing bound (conservative scales).
Orientation is relaxed by using the minimum among allowable fitting orientations.
"""
from collections import Counter
import numpy as np
from cover_search_v1 import type_key

def transforms(lengths,C):
    values=np.asarray(lengths,dtype=np.int64)
    options={tuple(values.tolist())}
    for t in sorted(set([x for x in lengths if 0<x<=C]+[C-x for x in lengths if 0<C-x<=C])):
        k=C//t
        options.add(tuple(np.where(values>=t,C//k,0).tolist()))
        if 2*t<=C:
            options.add(tuple(np.where(values<t,0,np.where(values>C-t,C,values)).tolist()))
    return np.array(sorted(options),dtype=np.int64)

def lower_bound(parts,W,H,K,T):
    U,V=W-2*T+K,H-2*T+K
    types=Counter(type_key(p) for p in parts)
    a=[];b=[];counts=[]
    for (w,h,rot),n in sorted(types.items()):
        orientation=[(w+K,h+K)]
        if rot and w!=h:orientation.append((h+K,w+K))
        orientation=[(x,y) for x,y in orientation if x<=U and y<=V]
        if not orientation:raise ValueError('infeasible piece')
        a.append(orientation[0]);b.append(orientation[-1]);counts.append(n)
    ax=transforms([x for x,y in a]+[x for x,y in b],U)
    ay=transforms([y for x,y in a]+[y for x,y in b],V)
    n=len(counts);d=np.array(counts,dtype=np.int64)
    cap=U*V;lb=0
    # Loop over x-scales to bound memory; min over legal rotations.
    for x in ax:
        load=(np.minimum(ay[:,:n]*x[:n],ay[:,n:]*x[n:])*d).sum(axis=1)
        lb=max(lb,(int(np.max(load))+cap-1)//cap)
    return lb
