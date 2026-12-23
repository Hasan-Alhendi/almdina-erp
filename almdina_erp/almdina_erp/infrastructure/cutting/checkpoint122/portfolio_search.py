"""One fixed, reference-independent portfolio and local subset repacking."""
from collections import Counter
from itertools import combinations
from random import Random
from time import perf_counter
from engine import parse,pack,validate,Rect
from intelligent_search import reconstruct,orient_search,snapshot,SORTS,shape,orientations
from ruin import subtract
from exact_rect import solve_one
from sequence_pair import search as sequence_search

def area_with_kerf(p,K):return (p.w+K)*(p.h+K)

def subset_options(sheets,W,H,K,T):
    cap=(W-2*T+K)*(H-2*T+K);n=len(sheets)
    loads=[sum(area_with_kerf(p,K) for p,r in s) for s in sheets]
    ranked=sorted(range(n),key=lambda i:(loads[i],i))
    options=set()
    # Enumerate restricted neighborhoods around less-filled boards.
    for victim in ranked[:min(4,n)]:
        donors=[i for i in ranked if i!=victim]
        types={shape(p) for p,r in sheets[victim]}
        near=sorted(donors,key=lambda i:(-sum(area_with_kerf(p,K) for p,r in sheets[i] if shape(p) in types),loads[i],i))
        pool=list(dict.fromkeys(donors[:5]+near[:5]))
        for k in range(1,min(3,len(pool))+1):
            for comb in combinations(pool,k):
                ids=tuple(sorted((victim,*comb)))
                if sum(loads[i] for i in ids)<=k*cap:options.add(ids)
    options.add(tuple(range(n)))
    return sorted(options,key=lambda ids:(len(ids),sum(loads[i] for i in ids),ids))

def local_repack(best,parts,W,H,K,T,N,lower,deadline,trials,trace):
    rng=Random(93011);options=subset_options(best[0],W,H,K,T);seen=set()
    for t in range(trials):
        if len(best[0])<=lower or perf_counter()>=deadline:break
        start=perf_counter();sheets=best[0]
        # Every fourth batch fully repacks, otherwise explore local neighborhoods.
        k=t//12
        ids=options[-1] if k%4==3 else options[(k-k//4)%len(options)]
        pending=[p for i in ids for p,r in sheets[i]];target=len(ids)-1
        rng.shuffle(pending)
        name,key=SORTS[t%len(SORTS)]
        if t%4!=3:pending.sort(key=key,reverse=True)
        else:name='random'
        mode=('maxrects','guillotine_h','guillotine_v')[(t//3)%3];score=('area','short')[(t//2)%2]
        sig=(tuple(ids),tuple(p.id for p in pending),mode,score)
        row=dict(engine='local_repack',trial=t+1,selected_boards=[i+1 for i in ids],pending=len(pending),target=target,
                 mode=mode,sort=name,score=score,accepted=False)
        if sig in seen:row['reason']='duplicate'
        else:
            seen.add(sig);rep=pack(pending,W,H,K,T,target,mode,score,deadline)
            if rep is None:row['reason']='timeout'
            elif rep[1]:row.update(reason='unplaced_or_no_reduction',unplaced=len(rep[1]))
            else:
                candidate=([s for i,s in enumerate(sheets) if i not in ids]+rep[0],[])
                validate(candidate,parts,W,H,K,T,N)
                if len(candidate[0])<len(sheets):
                    best=candidate;row.update(accepted=True,reason='reduced',boards=len(best[0]),unplaced=0,accepted_sheets=snapshot(best))
                    options=subset_options(best[0],W,H,K,T);seen.clear()
                else:row['reason']='no_reduction'
        row['seconds']=round(perf_counter()-start,6);trace.append(row)
    return best

def small_beam(parts,W,H,K,T,N,deadline,width=48):
    """Bounded non-guillotine beam over part-family choices and corner placements.

    Not a complete enumeration; unlike the MILP it cannot prove infeasibility.
    """
    start=perf_counter()
    opts={p.id:orientations(p,W,H,T) for p in parts}
    # state: free maxrects, remaining parts, placed
    initial=(tuple([Rect(T,T,W-2*T+K,H-2*T+K)]),tuple(parts),())
    beam=[initial];expanded=generated=0;depth=0
    types=lambda p:(p.w,p.h,p.rotate)
    while beam and perf_counter()<deadline:
        depth+=1;next_states=[];seen=set()
        for fs,rest,placed in beam:
            if perf_counter()>=deadline:break
            expanded+=1;choices={}
            for p in rest:choices.setdefault(types(p),p)
            fits=[]
            for p in choices.values():
                slots=[(f,w,h) for w,h in opts[p.id] for f in fs if w+K<=f.w and h+K<=f.h]
                if not slots:break
                fits.append((len(slots),-area_with_kerf(p,K),p.id,p,slots))
            else:
                # Explore a few constrained/larger types instead of only one fixed ordering.
                for _,_,_,p,slots in sorted(fits)[:4]:
                    remaining=tuple(q for q in rest if q.id!=p.id)
                    positions=set()
                    for f,w,h in slots:
                        a,b=w+K,h+K
                        for x,y in ((f.x,f.y),(f.x+f.w-a,f.y),(f.x,f.y+f.h-b),(f.x+f.w-a,f.y+f.h-b)):
                            positions.add((x,y,w,h))
                    for x,y,w,h in sorted(positions):
                        if perf_counter()>=deadline:break
                        r=Rect(x,y,w,h);newplaced=placed+((p,r),)
                        if not remaining:
                            raw=([list(newplaced)],[]);validate(raw,parts,W,H,K,T,N)
                            return raw,dict(engine='one_sheet_beam',reason='feasible_validated',expanded=expanded,generated=generated,depth=depth,width=width,seconds=round(perf_counter()-start,6),accepted=False)
                        nf=tuple(sorted(subtract(fs,Rect(x,y,w+K,h+K)),key=lambda q:(q.x,q.y,q.w,q.h)))
                        sig=(nf,tuple(sorted(Counter(types(q) for q in remaining).items())))
                        if sig in seen:continue
                        seen.add(sig)
                        fit_counts=[]
                        for q in {types(q):q for q in remaining}.values():
                            count=sum(a+K<=f.w and b+K<=f.h for a,b in opts[q.id] for f in nf)
                            if not count:break
                            fit_counts.append(count)
                        else:
                            # Prefer residual space that remains useful to many part families.
                            generated+=1
                            maxfree=max((f.w*f.h for f in nf),default=0)
                            occupied=sum(area_with_kerf(q,K) for q,_ in newplaced)
                            rank=(occupied,min(fit_counts),sum(fit_counts),maxfree,-len(nf))
                            next_states.append((rank,(nf,remaining,newplaced)))
            if perf_counter()>=deadline:break
        next_states.sort(key=lambda z:z[0],reverse=True);beam=[s for _,s in next_states[:width]]
    return None,dict(engine='one_sheet_beam',reason='timeout' if perf_counter()>=deadline else 'beam_exhausted',expanded=expanded,generated=generated,depth=depth,width=width,seconds=round(perf_counter()-start,6),accepted=False)

def exact_stage(best,parts,W,H,K,T,N,deadline,trace,backend,beam_seconds=0):
    if len(best[0])!=2 or len(parts)>18:
        trace.append(dict(engine='exact_gate',reason='requires_two_boards_and_at_most_18_parts',accepted=False,seconds=0));return best
    if beam_seconds>0 and perf_counter()<deadline:
        raw,row=sequence_search(parts,W,H,K,T,N,min(deadline,perf_counter()+beam_seconds))
        if raw is not None:
            row.update(accepted=True,reason='reduced',boards=1,unplaced=0,accepted_sheets=snapshot(raw));trace.append(row);return raw
        trace.append(row)
    if backend=='off':
        trace.append(dict(engine='exact_milp',reason='backend_disabled',accepted=False,seconds=0));return best
    raw,row=solve_one(parts,W,H,K,T,N,deadline)
    if raw is not None:
        row.update(accepted=True,reason='reduced',boards=1,unplaced=0,accepted_sheets=snapshot(raw));best=raw
    trace.append(row);return best

def improve(case,incumbent,config,deadline,trace):
    W,H,K,T,N,parts=parse(case);cap=(W-2*T+K)*(H-2*T+K)
    lower=(sum(area_with_kerf(p,K) for p in parts)+cap-1)//cap;best=incumbent
    if len(best[0])<=lower:
        trace.append(dict(engine='lower_bound',reason='area_bound_reached',boards=len(best[0]),accepted=False,seconds=0));return best
    if config['kind']=='small_search':
        return exact_stage(best,parts,W,H,K,T,N,deadline,trace,config['backend'],beam_seconds=0)
    n=config['trials'];start=perf_counter();budget=max(0,deadline-start)
    # Keep a math-search reserve for geometrically small two-to-one cases only.
    small=len(best[0])==2 and len(parts)<=18 and lower==1
    heuristic_deadline=start+budget*(.5 if small else 1)
    stages=[
      ('strips',.30,lambda b,d:reconstruct(b,parts,W,H,K,T,N,lower,d,'mixed','free',n,trace)),
      ('similar',.18,lambda b,d:reconstruct(b,parts,W,H,K,T,N,lower,d,'similar','free',n,trace)),
      ('local_repack',.25,lambda b,d:local_repack(b,parts,W,H,K,T,N,lower,d,n*2,trace)),
      ('single',.10,lambda b,d:reconstruct(b,parts,W,H,K,T,N,lower,d,'single','free',n,trace)),
      ('orient_free_groups',.17,lambda b,d:orient_search(b,parts,W,H,K,T,N,lower,d,('free','dominant','alternating','mixed'),n,trace))]
    # Each stage receives a cumulative deadline, so unused earlier time carries forward.
    total=heuristic_deadline-start;used=0
    for label,fraction,fn in stages:
        if len(best[0])<=lower or perf_counter()>=heuristic_deadline:break
        used+=fraction;stage_deadline=min(heuristic_deadline,start+total*used)
        if perf_counter()>=stage_deadline:continue
        before=len(best[0]);t=perf_counter();idx=len(trace)
        best=fn(best,stage_deadline)
        for e in trace[idx:]:e['stage']=label
        trace.append(dict(engine='portfolio_stage',stage=label,reason='stage_complete',accepted=False,
            before_boards=before,boards=len(best[0]),attempts=len(trace)-idx,seconds=round(perf_counter()-t,6)))
    if len(best[0])>lower and len(best[0])==2 and len(parts)<=18 and lower==1 and perf_counter()<deadline:
        best=exact_stage(best,parts,W,H,K,T,N,deadline,trace,config['backend'],beam_seconds=min(3.0,max(0,deadline-perf_counter())*.65))
    return best
