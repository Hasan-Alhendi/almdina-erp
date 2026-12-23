"""Bounded multi-board sequence-pair annealing.

All states have exactly one identity per part. Intermediate overflowing boards
are allowed in the search, never in the returned layout. No reference input.
"""
from math import exp
from random import Random
from time import perf_counter
from engine import Rect,validate
from sequence_pair import decode
from intelligent_search import orientations

def topological(n,edges):
    adj=[[] for _ in range(n)];deg=[0]*n
    for i,j in edges:adj[i].append(j);deg[j]+=1
    q=[i for i in range(n) if deg[i]==0];out=[]
    while q:
        i=q.pop();out.append(i)
        for j in adj[i]:
            deg[j]-=1
            if deg[j]==0:q.append(j)
    return out if len(out)==n else None

def seed_pairs(sheet,K):
    n=len(sheet)
    # Try horizontal-/vertical-priority separation. A directed order in each
    # sequence encodes the chosen valid non-overlap relation.
    for horiz in (True,False):
        A=[];B=[]
        for i,(_,a) in enumerate(sheet):
            for j,(_,b) in enumerate(sheet[i+1:],i+1):
                hr=(i,j) if a.x+a.w+K<=b.x else (j,i) if b.x+b.w+K<=a.x else None
                vr=(i,j) if a.y+a.h+K<=b.y else (j,i) if b.y+b.h+K<=a.y else None
                if hr is not None and (horiz or vr is None):A.append(hr);B.append(hr)
                elif vr is not None:A.append(vr);B.append(vr[::-1])
                else:raise ValueError('invalid seed separation')
        a,b=topological(n,A),topological(n,B)
        if a is not None and b is not None:return [sheet[i][0] for i in a],[sheet[i][0] for i in b]
    # Unconstrained exploratory seed, no claim that it reproduces the input.
    p=[p for p,r in sheet];return p[:],list(reversed(p))

def search(plan,parts,W,H,K,T,N,deadline,max_iterations=240000,seed=95071):
    start=perf_counter();target=len(plan[0])-1;CW,CH=W-2*T+K,H-2*T+K;cap=CW*CH
    n=len(parts);idx={p.id:i for i,p in enumerate(parts)};rng=Random(seed)
    opts=[tuple((w+K,h+K) for w,h in orientations(p,W,H,T)) for p in parts]
    area=[(p.w+K)*(p.h+K) for p in parts]
    info=dict(engine='partition_sequence_pair',target=target,parts=n,accepted=False)
    if target<1 or sum(area)>target*cap or any(not v for v in opts):return None,dict(info,reason='area_or_orientation_bound',seconds=0)
    sheets=plan[0];orient=[0]*n
    for s in sheets:
        for p,r in s:orient[idx[p.id]]=opts[idx[p.id]].index((r.w+K,r.h+K))
    init=[]
    for s in sheets:
        a,b=seed_pairs(s,K);init.append(([idx[p.id] for p in a],[idx[p.id] for p in b]))
    def evaluate(pair,o):
        a,b=pair
        if not a:return 0.,0.,0
        # decode uses local dense indexing for each board.
        ids=a;loc={v:i for i,v in enumerate(ids)}
        ws=[opts[i][o[i]][0] for i in ids];hs=[opts[i][o[i]][1] for i in ids]
        X,Y,_,_=decode(list(range(len(ids))),[loc[i] for i in b],ws,hs)
        dx=max(0,X-CW)/CW;dy=max(0,Y-CH)/CH
        load=sum(area[i] for i in ids)
        over_area=max(0,load-cap)/cap
        # Continuous landscape with a true zero only for feasible coordinates.
        return dx+dy+.35*(dx*dx+dy*dy)+.65*over_area,load/cap,len(ids)
    def solution(state,o):
        sheets=[]
        for a,b in state:
            if not a:continue
            loc={v:i for i,v in enumerate(a)}
            ws=[opts[i][o[i]][0] for i in a];hs=[opts[i][o[i]][1] for i in a]
            X,Y,x,y=decode(list(range(len(a))),[loc[i] for i in b],ws,hs)
            if X>CW or Y>CH:raise ValueError('nonzero overflow')
            sheets.append([(parts[i],Rect(T+x[j],T+y[j],ws[j]-K,hs[j]-K)) for j,i in enumerate(a)])
        raw=(sheets,[]);validate(raw,parts,W,H,K,T,N);return raw
    ranked=sorted(range(len(sheets)),key=lambda i:sum(area[j] for j in init[i][0]))
    attempts=0;restarts=0;best_score=float('inf');best_saved=None;best_iteration=0
    while perf_counter()<deadline and attempts<max_iterations:
        restarts+=1;o=orient[:]
        if best_saved and restarts%3==0:
            state=[(a[:],b[:]) for a,b in best_saved[0]];o=best_saved[1][:]
        else:
            victim=ranked[(restarts-1)%min(len(ranked),4)]
            state=[(a[:],b[:]) for k,(a,b) in enumerate(init) if k!=victim]
            pending=init[victim][0][:];rng.shuffle(pending)
            pending.sort(key=lambda i:area[i],reverse=True)
            for j in pending:
                if perf_counter()>=deadline:break
                receivers=sorted(range(target),key=lambda k:sum(area[i] for i in state[k][0]))
                # Candidate insertions on several less-loaded boards.
                options=[]
                for k in receivers[:min(4,target)]:
                    a,b=state[k]
                    for _ in range(5):
                        aa=a[:];bb=b[:];aa.insert(rng.randrange(len(aa)+1),j);bb.insert(rng.randrange(len(bb)+1),j)
                        options.append((evaluate((aa,bb),o)[0],rng.random(),k,aa,bb))
                _,_,k,aa,bb=min(options);state[k]=(aa,bb)
            if sum(len(a) for a,b in state)!=n:break
        ev=[evaluate(p,o) for p in state];obj=sum(x[0] for x in ev)
        length=4500 if target==1 else 2800
        for it in range(length):
            if perf_counter()>=deadline or attempts>=max_iterations:break
            attempts+=1
            if obj<best_score-1e-12:
                best_score=obj;best_saved=([(a[:],b[:]) for a,b in state],o[:]);best_iteration=attempts
            if all(v[0]==0 for v in ev):
                result=solution(state,o)
                return result,dict(info,reason='reduced',iterations=attempts,restarts=restarts,best_overflow=0,seconds=perf_counter()-start)
            # Bias towards overflowing boards but still explore the whole partition.
            weights=[v[0]+.025 for v in ev];weights=[v if state[k][0] else 0 for k,v in enumerate(weights)]
            k=rng.choices(range(target),weights=weights)[0];a,b=state[k];m=rng.randrange(8)
            changed={k:(a[:],b[:])};oo=o[:];aa,bb=changed[k]
            if m==0:
                j=rng.choice(a)
                if len(opts[j])>1:oo[j]=1-oo[j]
                else:continue
            elif m in (1,2,3,4) or target==1:
                if len(a)<2:continue
                j,h=rng.sample(a,2)
                if m==1:
                    u,v=aa.index(j),aa.index(h);aa[u],aa[v]=aa[v],aa[u]
                elif m==2:
                    u,v=bb.index(j),bb.index(h);bb[u],bb[v]=bb[v],bb[u]
                elif m==3:
                    for seq in (aa,bb):
                        u,v=seq.index(j),seq.index(h);seq[u],seq[v]=seq[v],seq[u]
                else:
                    seq=aa if rng.random()<.5 else bb;seq.remove(j);seq.insert(rng.randrange(len(seq)+1),j)
            else:
                d=rng.randrange(target-1);d+=d>=k
                ca,cb=state[d][0][:],state[d][1][:];changed[d]=(ca,cb);j=rng.choice(a)
                if m in (6,7) and ca:
                    h=rng.choice(ca)
                    for seq in (aa,bb):seq[seq.index(j)]=h
                    for seq in (ca,cb):seq[seq.index(h)]=j
                    if m==7 and len(opts[j])>1:oo[j]=1-oo[j]
                else:
                    aa.remove(j);bb.remove(j);ca.insert(rng.randrange(len(ca)+1),j);cb.insert(rng.randrange(len(cb)+1),j)
            values={i:evaluate(p,oo) for i,p in changed.items()}
            new=obj+sum(values[i][0]-ev[i][0] for i in changed)
            temp=.08*(.0015/.08)**(it/max(1,length-1))
            if new<=obj or rng.random()<exp(-max(0,new-obj)/temp):
                for i,p in changed.items():state[i]=p;ev[i]=values[i]
                o=oo;obj=new
    return None,dict(info,reason='timeout' if perf_counter()>=deadline else 'iteration_limit',iterations=attempts,restarts=restarts,best_overflow=best_score if best_saved else None,best_iteration=best_iteration,seconds=perf_counter()-start)
