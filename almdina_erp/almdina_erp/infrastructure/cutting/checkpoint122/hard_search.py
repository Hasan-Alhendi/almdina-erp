"""Optional extra budget: seeded restarts using existing rectangle packer.
Only a complete, validated, smaller plan can replace the incumbent.
No reference plans or order-specific rules are used.
"""
from random import Random
from time import perf_counter
from engine import pack, validate

def improve(plan, parts, W,H,K,T,N,lower,deadline):
    best=plan; attempts=[]; rng=Random(7309); seen=set()
    keys=(lambda p:p.w*p.h,lambda p:max(p.w,p.h),lambda p:p.w+p.h,
          lambda p:p.w,lambda p:p.h,lambda p:min(p.w,p.h))
    for trial in range(96):
        if perf_counter()>=deadline or len(best[0])<=lower: break
        ordered=list(parts)
        rng.shuffle(ordered)
        # Existing sort heuristics with seeded tie-order variation and
        # different orientations; every fourth restart is unsorted.
        if trial%4!=3: ordered.sort(key=keys[trial%len(keys)],reverse=True)
        mode=('maxrects','guillotine_h','guillotine_v')[trial%3]
        score=('area','short')[(trial//3)%2]
        stock=len(best[0])-1
        sig=(mode,score,stock,tuple(p.id for p in ordered))
        if sig in seen: continue
        seen.add(sig)
        start=perf_counter()
        candidate=pack(ordered,W,H,K,T,stock,mode,score,deadline)
        accepted=False; removed=0
        if candidate is not None:
            validate(candidate,parts,W,H,K,T,N)
            accepted=not candidate[1] and len(candidate[0])<len(best[0])
            if accepted:
                removed=len(best[0])-len(candidate[0]); best=candidate
        attempts.append(dict(trial=trial,mode=mode,score=score,target=stock,accepted=accepted,
            reason='accepted' if accepted else 'timeout' if candidate is None else 'unplaced_or_no_reduction',
            unplaced=None if candidate is None else len(candidate[1]),removed_boards=removed,
            seconds=round(perf_counter()-start,4)))
    return best,attempts
