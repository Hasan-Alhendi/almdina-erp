"""Near-feasible conflict-search repair with independently validated exact geometry.
Temporary overlapping candidate states are never returned or exported as layouts.
"""
from time import perf_counter
from math import gcd
from functools import reduce
import json,shutil,subprocess,warnings
from pathlib import Path
import numpy as np
from scipy.optimize import milp,Bounds,LinearConstraint
from scipy.sparse import coo_matrix
from engine import Rect,validate

def collides(a,b):
    return a['x']<b['x']+b['w'] and b['x']<a['x']+a['w'] and a['y']<b['y']+b['h'] and b['y']<a['y']+a['h']

def repair_board(ids,pos,parts,U,V,K,deadline):
    if len(ids)<=1 or not any(collides(pos[i],pos[j]) for a,i in enumerate(ids) for j in ids[:a]):return {i:pos[i] for i in ids}
    n=len(ids);original=[pos[i] for i in ids]
    if sum(q['w']*q['h'] for q in original)>U*V:return None
    conflicts={i for i,a in enumerate(original) if any(i!=j and collides(a,b) for j,b in enumerate(original))}
    # Exact unit reduction keeps coefficients manageable.
    g=reduce(gcd,[U,V]+[v for i in ids for v in (parts[i].w+K,parts[i].h+K)])
    u,v=U//g,V//g
    for policy in (0,1,2):
        left=deadline-perf_counter()
        if left<.025:return None
        lo=[];hi=[];integrality=[];rr=[];cc=[];vv=[];lb=[];ub=[]
        def var(a,b,integer=False):
            j=len(lo);lo.append(a);hi.append(b);integrality.append(int(integer));return j
        def row(terms,l=-np.inf,h=np.inf):
            for j,c in terms:
                if c:rr.append(len(lb));cc.append(j);vv.append(c)
            lb.append(l);ub.append(h)
        X=[var(0,u) for _ in ids];Y=[var(0,v) for _ in ids]
        # policy 0/1 fixes orientation. Last attempt permits legal rotation of conflicts.
        R=[];dims=[]
        for i,p in enumerate(original):
            w,h=p['w']//g,p['h']//g;delta=h-w
            rot=policy==2 and parts[ids[i]].rotate and i in conflicts and w!=h
            r=var(0,1 if rot else 0,True);R.append(r);dims.append((w,h,delta))
            row([(X[i],1),(r,delta)],h=u-w);row([(Y[i],1),(r,-delta)],h=v-h)
        for i,a in enumerate(original):
            for j,b in enumerate(original[:i]):
                # Four directional separations; keep only the near geometric orientations initially.
                slack=[b['x']-(a['x']+a['w']),a['x']-(b['x']+b['w']),b['y']-(a['y']+a['h']),a['y']-(b['y']+b['h'])]
                valid=[k for k,s in enumerate(slack) if s>=0]
                close=(i in conflicts or j in conflicts)
                if policy==0 and valid and not close:
                    options=[max(valid,key=lambda k:slack[k]/(U if k<2 else V))]
                elif policy==0:
                    options=sorted(range(4),key=lambda k:-slack[k]/(U if k<2 else V))[:2]
                    if valid and all(k not in options for k in valid):options.append(valid[0])
                elif policy==1 and valid and not close:options=valid
                else:options=list(range(4))
                vars=[]
                for k in options:
                    l,r=(i,j) if k%2==0 else (j,i)
                    w,h,delta=dims[l]
                    # x_l+w_l <= x_r or y_l+h_l <= y_r.
                    terms=[(X[l],1),(X[r],-1),(R[l],delta)] if k<2 else [(Y[l],1),(Y[r],-1),(R[l],-delta)]
                    bound=-w if k<2 else -h;big=u if k<2 else v
                    if len(options)==1:row(terms,h=bound)
                    else:
                        z=var(0,1,True);vars.append(z);row(terms+[(z,big)],h=bound+big)
                if vars:row([(z,1) for z in vars],l=1)
        A=coo_matrix((vv,(rr,cc)),shape=(len(lb),len(lo))).tocsc()
        with warnings.catch_warnings():
            warnings.filterwarnings('ignore',message='Unrecognized options detected.*',category=RuntimeWarning)
            sol=milp(np.zeros(len(lo)),integrality=np.array(integrality),bounds=Bounds(lo,hi),constraints=LinearConstraint(A,lb,ub),options={'time_limit':min(left*.9,1.2 if policy<2 else 2.5),'threads':1})
        if sol.x is None:continue
        new={}
        for i,id in enumerate(ids):
            w,h,delta=dims[i];rot=int(round(sol.x[R[i]]));new[id]=dict(b=original[i]['b'],x=int(round(sol.x[X[i]]))*g,y=int(round(sol.x[Y[i]]))*g,w=(w+delta*rot)*g,h=(h-delta*rot)*g)
        if all(0<=q['x']<=U-q['w'] and 0<=q['y']<=V-q['h'] for q in new.values()) and not any(collides(new[i],new[j]) for a,i in enumerate(ids) for j in ids[:a]):return new
    return None

def search(raw,parts,W,H,K,T,N,lower,budget=24,seed=9701):
    start=perf_counter();deadline=start+budget;target=len(raw[0])-1
    trace=dict(engine='conflict_exact_repair',target=target,accepted=False)
    node=shutil.which('node')
    if target<lower or not node:return None,dict(trace,reason='bound_or_node_unavailable',seconds=0)
    index={p.id:i for i,p in enumerate(parts)};initial=[None]*len(parts)
    for b,s in enumerate(raw[0]):
        for p,r in s:initial[index[p.id]]=dict(b=b,x=r.x-T,y=r.y-T,w=r.w+K,h=r.h+K)
    U,V=W-2*T+K,H-2*T+K
    js_ms=int(budget*.55*1000)
    data=dict(U=U,V=V,target=target,parts=[dict(w=p.w+K,h=p.h+K,rotate=p.rotate) for p in parts],initial=initial,ms=js_ms,seed=seed)
    try:
        run=subprocess.run([node,str(Path(__file__).parent/'js'/'conflict_near.js')],input=json.dumps(data),text=True,capture_output=True,timeout=budget+3,check=True);out=json.loads(run.stdout)
    except (subprocess.SubprocessError,ValueError) as e:return None,dict(trace,reason='backend_error',error=str(e),seconds=perf_counter()-start)
    trace.update({k:v for k,v in out.items() if k not in ('positions','near_positions')});trace['repair_candidates']=0;trace['repaired_boards']=0
    positions=[out['positions']] if out['ok'] else out.get('near_positions',[])
    for pos in positions:
        if perf_counter()>=deadline:break
        trace['repair_candidates']+=1
        bins=[[i for i,q in enumerate(pos) if q['b']==b] for b in range(target)]
        new=pos[:];failed=False
        for ids in bins:
            if sum(pos[i]['w']*pos[i]['h'] for i in ids)>U*V:failed=True;break
            if not any(collides(pos[i],pos[j]) for a,i in enumerate(ids) for j in ids[:a]):continue
            rr=repair_board(ids,pos,parts,U,V,K,min(deadline,perf_counter()+4.5))
            if rr is None:failed=True;break
            trace['repaired_boards']+=1
            for i,q in rr.items():new[i]=q
        if failed:continue
        sheets=[[] for _ in range(target)]
        for p,q in zip(parts,new):sheets[q['b']].append((p,Rect(q['x']+T,q['y']+T,q['w']-K,q['h']-K)))
        candidate=([s for s in sheets if s],[]);validate(candidate,parts,W,H,K,T,N)
        return candidate,dict(trace,reason='reduced',accepted=True,boards=len(candidate[0]),seconds=perf_counter()-start)
    return None,dict(trace,reason='no_valid_exact_repair',seconds=perf_counter()-start)
