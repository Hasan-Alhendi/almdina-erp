"""Bounded sequence-pair annealing for small one-board packing.

Every decoded state is non-overlapping by construction (inflated kerf boxes).
Search is heuristic; a failure never proves infeasibility.
"""
from random import Random
from time import perf_counter
from math import exp
from engine import Rect,validate

def decode(a,b,ws,hs):
    n=len(a);pos=[0]*n
    for k,i in enumerate(b):pos[i]=k
    x=[0]*n;y=[0]*n
    for k,i in enumerate(a):
        xi=yi=0;pi=pos[i]
        for h in range(k):
            j=a[h]
            if pos[j]<pi:xi=max(xi,x[j]+ws[j])
            else:yi=max(yi,y[j]+hs[j])
        x[i]=xi;y[i]=yi
    return max(x[i]+ws[i] for i in range(n)),max(y[i]+hs[i] for i in range(n)),x,y

def search(parts,W,H,K,T,N,deadline,max_iterations=240000):
    start=perf_counter();n=len(parts);CW,CH=W-2*T+K,H-2*T+K;rng=Random(93129)
    if not n:return None,dict(engine='sequence_pair',reason='empty',seconds=0,accepted=False)
    legal=[]
    for p in parts:
        options=[(w+K,h+K) for w,h in sorted({(p.w,p.h),(p.h,p.w)} if p.rotate else {(p.w,p.h)}) if w<=W-2*T and h<=H-2*T]
        if not options:return None,dict(engine='sequence_pair',reason='no_legal_orientation',seconds=0,accepted=False)
        legal.append(options)
    rotatable=[i for i,o in enumerate(legal) if len(o)>1]
    attempts=0;best_obj=float('inf');best_size=None;best_state=None;restart=0
    def evaluate(a,b,o):
        ws=[legal[i][o[i]][0] for i in range(n)];hs=[legal[i][o[i]][1] for i in range(n)]
        X,Y,x,y=decode(a,b,ws,hs)
        dx=max(0,X-CW)/CW;dy=max(0,Y-CH)/CH
        # Exact zero only when both bounding dimensions fit.
        score=dx+dy+.15*(dx*dx+dy*dy)
        return score,X,Y,x,y,ws,hs
    while attempts<max_iterations and perf_counter()<deadline:
        restart+=1
        early=attempts<80000
        if not early and best_state is not None and restart%3==0:
            a,b,o=(v[:] for v in best_state)
        else:
            a=list(range(n));b=list(range(n));rng.shuffle(a);rng.shuffle(b)
            o=[rng.randrange(len(legal[i])) for i in range(n)]
        ev=evaluate(a,b,o);length=2400 if early else (2400,3600,1600)[(restart-1)%3]
        for it in range(length):
            if attempts>=max_iterations or perf_counter()>=deadline:break
            attempts+=1
            if ev[0]<best_obj:best_obj=ev[0];best_size=[ev[1],ev[2]];best_state=(a[:],b[:],o[:])
            if ev[0]==0:
                _,X,Y,x,y,ws,hs=ev
                r=([[(p,Rect(T+x[i],T+y[i],ws[i]-K,hs[i]-K)) for i,p in enumerate(parts)]],[])
                validate(r,parts,W,H,K,T,N)
                return r,dict(engine='sequence_pair',reason='feasible_validated',iterations=attempts,best_overflow=0,accepted=False,seconds=round(perf_counter()-start,6))
            aa=a[:];bb=b[:];oo=o[:];m=rng.randrange(5)
            if m==0 and rotatable:
                i=rng.choice(rotatable);oo[i]=1-oo[i]
            elif n>1:
                i,j=rng.sample(range(n),2)
                if m==1:aa[i],aa[j]=aa[j],aa[i]
                elif m==2:bb[i],bb[j]=bb[j],bb[i]
                elif m==3:
                    u,v=aa[i],aa[j];aa[i],aa[j]=v,u;l,k=bb.index(u),bb.index(v);bb[l],bb[k]=v,u
                else:
                    seq=aa if rng.random()<.5 else bb;v=seq.pop(i);seq.insert(j,v)
            else:break
            new=evaluate(aa,bb,oo);temp=(.035 if not early and restart%3==0 else .065)*(.002/.065)**(it/max(1,length-1))
            if new[0]<=ev[0] or rng.random()<exp(-(new[0]-ev[0])/temp):a,b,o,ev=aa,bb,oo,new
    return None,dict(engine='sequence_pair',reason='timeout' if perf_counter()>=deadline else 'iteration_limit',iterations=attempts,best_overflow=best_obj if best_size else None,best_bounds_um=best_size,accepted=False,seconds=round(perf_counter()-start,6))
