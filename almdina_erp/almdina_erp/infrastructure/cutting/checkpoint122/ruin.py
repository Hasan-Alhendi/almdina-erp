"""Deterministic bounded partial-layout repair, independent of reference plans."""
from time import perf_counter
from random import Random
from engine import Rect, split, validate

def subtract(fs,r):
    fs=list(dict.fromkeys(q for f in fs for q in split(f,r,'maxrects') if q.w>0 and q.h>0))
    return [f for f in fs if not any(g!=f and g.contains(f) for g in fs)]

def repair(kept, pending,W,H,K,T,deadline,policy):
    sheets=[list(s) for s in kept]; free=[]
    for s in sheets:
        fs=[Rect(T,T,W-2*T+K,H-2*T+K)]
        for _,r in s:
            if perf_counter()>=deadline:return None
            fs=subtract(fs,Rect(r.x,r.y,r.w+K,r.h+K))
        free.append(fs)
    for p in pending:
        if perf_counter()>=deadline:return None
        best=None
        for i,fs in enumerate(free):
            for f in fs:
                for w,h in sorted({(p.w,p.h),(p.h,p.w)} if p.rotate else {(p.w,p.h)}):
                    a,b=w+K,h+K
                    if a>f.w or b>f.h:continue
                    short=min(f.w-a,f.h-b); waste=f.w*f.h-a*b
                    rank=(waste,short) if policy==0 else (short,waste)
                    candidate=(*rank,i,f.y,f.x,w,h)
                    if best is None or candidate<best:best=candidate
        if best is None:return None
        _,_,i,y,x,w,h=best
        sheets[i].append((p,Rect(x,y,w,h)));free[i]=subtract(free[i],Rect(x,y,w+K,h+K))
    return sheets,[]

def ruin(plan,parts,W,H,K,T,N,lower,deadline,max_trials=72,diagnostics=None):
    rng=Random(731); sheets=plan[0]; attempts=0; wins=[]
    while len(sheets)>lower and perf_counter()<deadline:
        found=None
        victims=sorted(range(len(sheets)),key=lambda i:sum(p.w*p.h for p,r in sheets[i]))[:3]
        for trial in range(max_trials):
            if perf_counter()>=deadline:break
            victim=victims[trial%len(victims)]; kept=[]; pending=[p for p,r in sheets[victim]]
            fraction=(.15,.30,.50,.75,1.0)[(trial//len(victims))%5]
            for i,s in enumerate(sheets):
                if i==victim:continue
                # For a single target sheet, include complete rebuilds; otherwise preserve most boards.
                if len(sheets)>2 and i not in victims and rng.random()>.35:
                    kept.append(list(s));continue
                count=min(len(s),max(1,round(len(s)*fraction)))
                indices=list(range(len(s)))
                if trial%3==0:indices.sort(key=lambda j:s[j][0].w*s[j][0].h)
                elif trial%3==1:indices.sort(key=lambda j:-(s[j][1].x+s[j][1].y))
                else:rng.shuffle(indices)
                removed=set(indices[:count]);kept.append([z for j,z in enumerate(s) if j not in removed]);pending.extend(p for j,(p,r) in enumerate(s) if j in removed)
            key=(lambda p:p.w*p.h,lambda p:max(p.w,p.h),lambda p:p.w+p.h,lambda p:p.w,lambda p:p.h)[trial%5]
            rng.shuffle(pending);pending.sort(key=key,reverse=True)
            attempts+=1; started=perf_counter(); candidate=repair(kept,pending,W,H,K,T,deadline,trial%2)
            record=dict(trial=attempts,victim=victim+1,fraction=fraction,pending=len(pending),policy=trial%2,seconds=round(perf_counter()-started,6),accepted=False) if diagnostics is not None else None
            if record is not None: diagnostics.append(record);record["reason"]="timeout" if candidate is None and perf_counter()>=deadline else "repair_failed" if candidate is None else "no_reduction"
            if candidate is not None:
                candidate=([s for s in candidate[0] if s],[]);validate(candidate,parts,W,H,K,T,N)
                if len(candidate[0])<len(sheets):
                    if record is not None: record.update(accepted=True,reason='reduced',boards=len(candidate[0]))
                    found=candidate;wins.append('single_sheet' if len(candidate[0])==1 else 'partial_repair');break
        if found is None:break
        sheets=found[0]
    return (sheets,[]),attempts,wins
