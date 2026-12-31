"""Original, bounded orientation and multi-board reconstruction experiments.
No comparator, order IDs or reference board counts are used to direct search.
"""
from collections import defaultdict, Counter
from random import Random
from time import perf_counter
from engine import Part, Rect, pack, validate, parse
from ruin import subtract

def shape(p):
    return tuple(sorted((p.w,p.h)))

def orientations(p,W,H,T):
    return tuple(sorted({(w,h) for w,h in ((p.w,p.h),(p.h,p.w)) if (p.rotate or (w,h)==(p.w,p.h)) and w<=W-2*T and h<=H-2*T}))

def preferred(parts, plan, W,H,T, policy, trial):
    """Lock only feasible orientations; preserve part ID and nonrotatable constraints."""
    rng=Random(92017+trial)
    groups=sorted({shape(p) for p in parts if p.rotate and p.w!=p.h})
    votes=defaultdict(Counter)
    for sheet in plan[0]:
        for p,r in sheet:
            if p.rotate:votes[shape(p)][(r.w,r.h)]+=1
    choices={}
    for i,g in enumerate(groups):
        lo,hi=g
        if policy=='horizontal':choice=(hi,lo)
        elif policy=='vertical':choice=(lo,hi)
        elif policy=='original':choice=None
        elif policy=='alternating':choice=(hi,lo) if (i+trial)%2==0 else (lo,hi)
        elif policy=='dominant':
            choice=max(((hi,lo),(lo,hi)),key=lambda wh:(votes[g][wh],wh))
            # Flip one or several groups from the current board orientations.
            if trial and (i+trial)%max(2,min(len(groups),5))==0:choice=choice[::-1]
        elif policy=='mixed':choice=rng.choice(((hi,lo),(lo,hi),None))
        elif policy=='free':choice=None
        else:raise ValueError('Unknown orientation policy')
        choices[g]=choice
    result={}
    for p in parts:
        if not p.rotate or p.w==p.h:result[p.id]=p;continue
        allowed=orientations(p,W,H,T)
        if not allowed:result[p.id]=p;continue
        choice=(p.w,p.h) if policy=='original' else choices[shape(p)]
        if choice is None:result[p.id]=p if len(allowed)>1 else Part(p.id,*allowed[0],False)
        else:result[p.id]=Part(p.id,*(choice if choice in allowed else allowed[0]),False)
    return result

def rebind(plan,parts,W,H,K,T,N):
    """Always validate against original rotation/identity, not trial constraints."""
    orig={p.id:p for p in parts}
    out=([[(orig[p.id],r) for p,r in s] for s in plan[0]], [orig[p.id] for p in plan[1]])
    validate(out,parts,W,H,K,T,N)
    return out

def snapshot(plan):
    return [[dict(id=p.id,x=r.x/10000,y=r.y/10000,w=r.w/10000,h=r.h/10000) for p,r in sheet] for sheet in plan[0]]

def area(p):return p.w*p.h

SORTS=(('area',area),('longest',lambda p:max(p.w,p.h)),('width',lambda p:p.w),
       ('height',lambda p:p.h),('perimeter',lambda p:p.w+p.h),('shortest',lambda p:min(p.w,p.h)))

def orient_search(incumbent,parts,W,H,K,T,N,lower,deadline,policies,trials,trace):
    best=incumbent;seen=set();rng=Random(92101)
    for t in range(trials):
        if perf_counter()>=deadline or len(best[0])<=lower:break
        start=perf_counter();policy=policies[t%len(policies)]
        mode=('maxrects','guillotine_h','guillotine_v')[(t//len(policies))%3]
        name,key=SORTS[(t//(3*len(policies)))%len(SORTS)]
        score=('area','short')[(t//(18*len(policies)))%2]
        mapping=preferred(parts,best,W,H,T,policy,t//len(policies))
        ordered=[mapping[p.id] for p in parts]
        if t>=36:rng.shuffle(ordered)
        ordered.sort(key=key,reverse=True)
        target=len(best[0])-1
        sig=(target,mode,score,tuple((p.id,p.w,p.h,p.rotate) for p in ordered))
        row=dict(engine='orientation_pack',trial=t+1,orientation=policy,sort=name,mode=mode,score=score,
                 target=target,locked=sum(p.rotate and not mapping[p.id].rotate for p in parts),
                 forced_swaps=sum((p.w,p.h)!=(mapping[p.id].w,mapping[p.id].h) for p in parts),accepted=False)
        if sig in seen:
            row.update(reason='duplicate',seconds=round(perf_counter()-start,6));trace.append(row);continue
        seen.add(sig);cand=pack(ordered,W,H,K,T,target,mode,score,deadline)
        if cand is None:row.update(reason='timeout')
        else:
            cand=rebind(cand,parts,W,H,K,T,N)
            win=not cand[1] and len(cand[0])<len(best[0])
            row.update(reason='reduced' if win else 'unplaced_or_no_reduction',accepted=win,boards=len(cand[0]),unplaced=len(cand[1]))
            if win:best=cand;row['accepted_sheets']=snapshot(cand)
        row['seconds']=round(perf_counter()-start,6);trace.append(row)
    return best

def groups_of(sheet,kind):
    groups=defaultdict(list)
    for p,r in sheet:
        key=shape(p) if kind=='similar' else (r.y,r.h) if kind=='row' else (r.x,r.w) if kind=='column' else p.id
        groups[key].append((p,r))
    return list(groups.values())

def select_groups(sheet,kind,fraction,policy,rng):
    groups=groups_of(sheet,kind)
    if policy==0:groups.sort(key=lambda g:sum(area(p) for p,r in g))
    elif policy==1:groups.sort(key=lambda g:max(r.x+r.y for p,r in g),reverse=True)
    elif policy==2:groups.sort(key=lambda g:len(g),reverse=True)
    else:rng.shuffle(groups)
    limit=max(1,round(len(sheet)*fraction));removed=[];sizes=[]
    for g in groups:
        removed.extend(g);sizes.append(len(g))
        if len(removed)>=limit:break
    ids={p.id for p,r in removed}
    return [z for z in sheet if z[0].id not in ids], [p for p,r in removed], sizes

def block_repair(kept,pending,W,H,K,T,deadline,policy,max_block):
    """Place contiguous identical-size row/column blocks; always allow singleton.
    Existing donor geometry is immutable. Free space is recomputed with kerf.
    """
    sheets=[list(s) for s in kept];free=[];steps=[]
    for s in sheets:
        fs=[Rect(T,T,W-2*T+K,H-2*T+K)]
        for _,r in s:
            if perf_counter()>=deadline:return None,steps,'timeout'
            fs=subtract(fs,Rect(r.x,r.y,r.w+K,r.h+K))
        free.append(fs)
    pending=list(pending)
    while pending:
        if perf_counter()>=deadline:return None,steps,'timeout'
        p=pending[0];best=None;match={}
        for w,h in orientations(p,W,H,T):
            match[w,h]=[q for q in pending if shape(q)==shape(p) and (w,h) in orientations(q,W,H,T)]
        for i,fs in enumerate(free):
            for f in fs:
                if perf_counter()>=deadline:return None,steps,'timeout'
                for (w,h),qs in match.items():
                    a,b=w+K,h+K
                    if a>f.w or b>f.h:continue
                    for axis in ('row','column'):
                        k=min(len(qs),max_block,f.w//a if axis=='row' else f.h//b)
                        # A smaller block or singleton can be more useful than a full strip.
                        for n in sorted({1,k,max(1,k//2)}):
                            bw,bh=(a*n,b) if axis=='row' else (a,b*n)
                            waste=f.w*f.h-bw*bh;short=min(f.w-bw,f.h-bh)
                            rank=((-n,waste,short) if policy==0 else (waste,-n,short) if policy==1 else (short,-n,waste))
                            rank+= (i,f.y,f.x,w,h,axis,n)
                            if best is None or rank<best[0]:best=(rank,i,f,w,h,axis,n,qs[:n],bw,bh)
        if best is None:
            steps.append(dict(reason='no_feasible_slot',piece=p.id,remaining=len(pending)))
            return None,steps,'repair_failed'
        _,i,f,w,h,axis,n,qs,bw,bh=best
        for j,q in enumerate(qs):
            x=f.x+(w+K)*j if axis=='row' else f.x
            y=f.y+(h+K)*j if axis=='column' else f.y
            sheets[i].append((q,Rect(x,y,w,h)))
        free[i]=subtract(free[i],Rect(f.x,f.y,bw,bh))
        ids={q.id for q in qs};pending=[q for q in pending if q.id not in ids]
        steps.append(dict(board=i+1,axis=axis,count=n,ids=[q.id for q in qs],x=f.x,y=f.y,w=w,h=h,remaining=len(pending)))
    return (sheets,[]),steps,'complete'

def reconstruct(incumbent,parts,W,H,K,T,N,lower,deadline,kind,orientation,trials,trace):
    rng=Random(92231);best=incumbent
    for t in range(trials):
        if len(best[0])<=lower or perf_counter()>=deadline:break
        start=perf_counter();sheets=best[0]
        ranked=sorted(range(len(sheets)),key=lambda i:sum(area(p) for p,r in sheets[i]))
        victim=ranked[t%min(4,len(ranked))]
        pending=[p for p,r in sheets[victim]];kept=[];donors=[];board_map=[]
        target_shapes={shape(p) for p in pending}
        # Donors with complementary/similar content plus a deterministic shuffled exploration.
        donor_rank=[i for i in ranked if i!=victim]
        if t%3==0:donor_rank.sort(key=lambda i:-sum(area(p) for p,r in sheets[i] if shape(p) in target_shapes))
        elif t%3==2:rng.shuffle(donor_rank)
        width=(1,2,3,5,len(donor_rank))[(t//4)%5]
        chosen=set(donor_rank[:width]);fraction=(.25,.5,.75,1.)[(t//20)%4]
        group=('similar','row','column','single')[(t//4+t//20)%4] if kind=='mixed' else kind
        for i,s in enumerate(sheets):
            if i==victim:continue
            board_map.append(i+1)
            if i in chosen:
                remain,removed,sizes=select_groups(s,group,fraction,(t//3)%4,rng)
                kept.append(remain);pending.extend(removed);donors.append(dict(board=i+1,removed=len(removed),removed_ids=[p.id for p in removed],group_sizes=sizes))
            else:kept.append(list(s))
        policy=('free','dominant','horizontal','vertical','alternating','mixed')[t%6] if orientation=='adaptive' else orientation
        mapping=preferred(pending,best,W,H,T,policy,t)
        pending=[mapping[p.id] for p in pending]
        sort,key=SORTS[(t//5)%len(SORTS)];rng.shuffle(pending);pending.sort(key=key,reverse=True)
        raw,steps,reason=block_repair(kept,pending,W,H,K,T,deadline,t%3,1 if group=='single' else (2,4,8)[(t//4)%3])
        row=dict(engine='group_reconstruct',trial=t+1,victim=victim+1,donors=donors,removal_kind=group,
          fraction=fraction,orientation=policy,pending=len(pending),pending_ids=[p.id for p in pending],kept_board_map=board_map,sort=sort,score=t%3,target=len(sheets)-1,
          placed_in_blocks=sum(s.get('count',0) for s in steps if s.get('count',0)>1),placement_steps=steps,
          accepted=False,reason=reason,seconds=round(perf_counter()-start,6))
        if raw is not None:
            raw=rebind(([s for s in raw[0] if s],[]),parts,W,H,K,T,N)
            win=len(raw[0])<len(sheets);row.update(boards=len(raw[0]),unplaced=0,accepted=win,reason='reduced' if win else 'no_reduction')
            if win:best=raw;row['accepted_sheets']=snapshot(raw)
        trace.append(row)
    return best

def improve(case, incumbent, config, deadline, trace):
    W,H,K,T,N,parts=parse(case)
    cap=(W-2*T+K)*(H-2*T+K)
    lower=(sum((p.w+K)*(p.h+K) for p in parts)+cap-1)//cap
    if len(incumbent[0])<=lower:
        trace.append(dict(engine='lower_bound',reason='area_bound_reached',boards=len(incumbent[0]),accepted=False,seconds=0));return incumbent
    k=config['kind'];trials=config['trials']
    if k=='orientation':
        return orient_search(incumbent,parts,W,H,K,T,N,lower,deadline,config['policies'],trials,trace)
    if k=='reconstruct':
        return reconstruct(incumbent,parts,W,H,K,T,N,lower,deadline,config['group'],config['orientation'],trials,trace)
    if k=='unified':
        # Fixed pipeline, not selecting experiment settings by order or reference.
        t=perf_counter();phase=t+max(0,deadline-t)*.35
        best=orient_search(incumbent,parts,W,H,K,T,N,lower,phase,('original','horizontal','vertical','dominant','mixed'),trials//3,trace)
        return reconstruct(best,parts,W,H,K,T,N,lower,deadline,'mixed','adaptive',trials,trace)
    raise ValueError('Unknown configuration')
