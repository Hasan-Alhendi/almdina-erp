"""Independent rectangular packing, integer micrometres (1 mm = 1000)."""
from dataclasses import dataclass
from decimal import Decimal
from time import perf_counter
from collections import Counter
from math import isfinite

def mm(v):
    n=Decimal(str(v))*1000
    if not n.is_finite() or n!=n.to_integral_value(): raise ValueError('Invalid precision')
    return int(n)
def cm(v): return mm(Decimal(str(v))*10)
@dataclass(frozen=True)
class Part:
    id:str; w:int; h:int; rotate:bool
@dataclass(frozen=True)
class Rect:
    x:int; y:int; w:int; h:int
    def intersects(self,b): return self.x<b.x+b.w and b.x<self.x+self.w and self.y<b.y+b.h and b.y<self.y+self.h
    def contains(self,b): return self.x<=b.x and self.y<=b.y and self.x+self.w>=b.x+b.w and self.y+self.h>=b.y+b.h

def parse(case):
    b=case['board']; W,H,K,T,N=cm(b['length_cm']),cm(b['width_cm']),mm(b['kerf_mm']),mm(b['trim_mm_each_side']),int(b['stock_quantity'])
    if min(W,H,N)<=0 or min(K,T)<0 or min(W,H)<=2*T: raise ValueError('Invalid board settings')
    parts=[]
    for i,p in enumerate(case['pieces']):
        w,h,q=cm(p['length_cm']),cm(p['width_cm']),int(p['qty'])
        if min(w,h,q)<=0 or q!=Decimal(str(p['qty'])): raise ValueError('Invalid part')
        parts.extend(Part(f"{p.get('label',i)}:{i}:{j+1}",w,h,bool(p.get('allow_rotation',True))) for j in range(q))
    if not parts: raise ValueError('No parts')
    return W,H,K,T,N,parts

def split(f,r,mode):
    if not f.intersects(r): return [f]
    if mode.startswith('guillotine'):
        if mode=='guillotine_h': return [Rect(r.x+r.w,f.y,f.w-r.w,r.h),Rect(f.x,r.y+r.h,f.w,f.h-r.h)]
        return [Rect(r.x+r.w,f.y,f.w-r.w,f.h),Rect(f.x,r.y+r.h,r.w,f.h-r.h)]
    return [Rect(f.x,f.y,r.x-f.x,f.h),Rect(r.x+r.w,f.y,f.x+f.w-r.x-r.w,f.h),Rect(f.x,f.y,f.w,r.y-f.y),Rect(f.x,r.y+r.h,f.w,f.y+f.h-r.y-r.h)]

def pack(parts,W,H,K,T,N,mode,score,deadline):
    sheets=[]; missing=[]
    for p in parts:
        if perf_counter()>deadline: return None
        best=None
        for i in range(len(sheets)+1):
            if i==len(sheets):
                if best is not None or i>=N: break
                free=[Rect(T,T,W-2*T+K,H-2*T+K)]
            else: free=sheets[i][0]
            for f in free:
                for w,h in {(p.w,p.h),(p.h,p.w)} if p.rotate else {(p.w,p.h)}:
                    a,b=w+K,h+K
                    if a>f.w or b>f.h: continue
                    s,l=sorted((f.w-a,f.h-b)); area=f.w*f.h-a*b
                    rank=(i,*( (area,s,l) if score=='area' else (s,l,area)),f.y,f.x,w,h)
                    if best is None or rank<best[0]: best=(rank,i,Rect(f.x,f.y,a,b),f,w,h)
        if best is None: missing.append(p); continue
        _,i,r,f,w,h=best
        if i==len(sheets): sheets.append(([Rect(T,T,W-2*T+K,H-2*T+K)],[]))
        free,placed=sheets[i]
        new=[x for a in free for x in (split(a,r,mode) if not mode.startswith('guillotine') or a==f else [a]) if x.w>0 and x.h>0]
        new=list(dict.fromkeys(new)); free[:]=[a for a in new if not any(b!=a and b.contains(a) for b in new)]
        placed.append((p,Rect(r.x,r.y,w,h)))
    return [s[1] for s in sheets],missing

def validate(plan,parts,W,H,K,T,N):
    sheets,missing=plan
    if len(sheets)>N: raise ValueError('Stock exceeded')
    ids=[]
    for sheet in sheets:
        for i,(p,r) in enumerate(sheet):
            ids.append(p.id)
            if (r.w,r.h)!=(p.w,p.h) and not(p.rotate and (r.w,r.h)==(p.h,p.w)): raise ValueError('Rotation')
            if min(r.x,r.y)<T or r.x+r.w>W-T or r.y+r.h>H-T: raise ValueError('Margin')
            for _,s in sheet[:i]:
                if not (r.x+r.w+K<=s.x or s.x+s.w+K<=r.x or r.y+r.h+K<=s.y or s.y+s.h+K<=r.y): raise ValueError('Overlap / kerf')
    if Counter(ids+[p.id for p in missing])!=Counter(p.id for p in parts): raise ValueError('Identity')

def solve(case,seconds=3,enable_columns=True,enable_patterns=True,enable_blocks=True,block_policy="adaptive",geometry_seconds=0.0,rescue_enabled=True,ruin_enabled=True,polish_enabled=True,geometry_policy="structured", performance=True, hard_seconds=0.0):
    W,H,K,T,N,parts=parse(case); start=perf_counter(); deadline=start+max(.01,seconds); trace=[]; best=([],parts); rank=(len(parts),0,0,0)
    if not isfinite(hard_seconds) or hard_seconds < 0: raise ValueError('Invalid hard search budget')
    # Run-local exact-order deduplication; never skip unfinished searches.
    completed=set(); skipped=0
    orders={'area':lambda p:p.w*p.h,'longest':lambda p:max(p.w,p.h),'width':lambda p:p.w,'height':lambda p:p.h,'perimeter':lambda p:p.w+p.h}
    for mode in ('maxrects','guillotine_h','guillotine_v'):
        for name,key in orders.items():
            for score in ('area','short'):
                if perf_counter()>deadline: break
                t=perf_counter(); ordered=sorted(parts,key=key,reverse=True)
                signature=(mode,score,tuple(p.id for p in ordered)) if performance else None
                if performance and signature in completed:
                    skipped+=1
                    trace.append(dict(engine=mode,sort=name,score=score,accepted=False,status='skipped',reason='identical_order',seconds=round(perf_counter()-t,4)))
                    continue
                result=pack(ordered,W,H,K,T,N,mode,score,deadline)
                if result is None: break
                if performance: completed.add(signature)
                validate(result,parts,W,H,K,T,N); sheets,missing=result
                last=sum(r.w*r.h for _,r in sheets[-1]) if sheets else 0
                bounds=sum(max(r.x+r.w for _,r in s)*max(r.y+r.h for _,r in s) for s in sheets)
                candidate=(len(missing),len(sheets),last,bounds); accepted=candidate<rank
                if accepted: best,rank=result,candidate
                trace.append(dict(engine=mode,sort=name,score=score,boards=len(sheets),unplaced=len(missing),accepted=accepted,seconds=round(perf_counter()-t,4)))
    if enable_columns:
        from column import columns
        for axis in (False,True):
            for policy in ('area','height'):
                if perf_counter()>deadline: break
                t=perf_counter(); result=columns(parts,W,H,K,T,N,axis,policy,deadline)
                if result is None: break
                validate(result,parts,W,H,K,T,N); sheets,missing=result
                last=sum(r.w*r.h for _,r in sheets[-1]) if sheets else 0
                bounds=sum(max(r.x+r.w for _,r in s)*max(r.y+r.h for _,r in s) for s in sheets)
                candidate=(len(missing),len(sheets),last,bounds); accepted=candidate<rank
                if accepted: best,rank=result,candidate
                trace.append(dict(engine='column_horizontal' if axis else 'column_vertical',sort='internal',score=policy,boards=len(sheets),unplaced=len(missing),accepted=accepted,seconds=round(perf_counter()-t,4)))
    if enable_columns and enable_patterns:
        from pattern import patterns
        for axis in (False,True):
            if perf_counter()>deadline: break
            t=perf_counter(); result=patterns(parts,W,H,K,T,N,axis,deadline,performance=performance)
            if result is None:
                trace.append(dict(engine='pattern_horizontal' if axis else 'pattern_vertical',sort='internal',score='knapsack',boards=None,unplaced=None,accepted=False,seconds=round(perf_counter()-t,4),status='timeout'))
                break
            validate(result,parts,W,H,K,T,N); sheets,missing=result
            last=sum(r.w*r.h for _,r in sheets[-1]) if sheets else 0
            bounds=sum(max(r.x+r.w for _,r in s)*max(r.y+r.h for _,r in s) for s in sheets)
            candidate=(len(missing),len(sheets),last,bounds); accepted=candidate<rank
            if accepted: best,rank=result,candidate
            trace.append(dict(engine='pattern_horizontal' if axis else 'pattern_vertical',sort='internal',score='knapsack',boards=len(sheets),unplaced=len(missing),accepted=accepted,seconds=round(perf_counter()-t,4)))
    # Safe area bound using the same trailing-kerf convention as packing.
    capacity=(W-2*T+K)*(H-2*T+K)
    lower_bound=(sum((p.w+K)*(p.h+K) for p in parts)+capacity-1)//capacity
    target=max(1,len(best[0])-1)
    can_reduce=bool(best[1]) or len(best[0])>lower_bound
    if block_policy not in ('adaptive','all','off'): raise ValueError('Invalid block policy')
    if enable_columns and enable_blocks and block_policy!='off' and perf_counter()<deadline and (block_policy=='all' or can_reduce or geometry_seconds>0):
        from block import blocks
        t=perf_counter()
        block_deadline=deadline if block_policy=='all' else min(deadline,t+(max(.05,seconds*.35) if can_reduce else geometry_seconds))
        stock=N if block_policy=='all' or best[1] else (target if can_reduce else len(best[0]))
        result=blocks(parts,W,H,K,T,stock,block_deadline,width=16 if len(parts)>60 else 32,performance=performance)
        if result is not None:
            validate(result,parts,W,H,K,T,N); sheets,missing=result
            candidate=(len(missing),len(sheets),sum(r.w*r.h for _,r in sheets[-1]) if sheets else 0,sum(max(r.x+r.w for _,r in sh)*max(r.y+r.h for _,r in sh) for sh in sheets))
            accepted=candidate<rank
            if accepted: best,rank=result,candidate
            trace.append(dict(engine='block_beam',sort='internal',score='area_bound',boards=len(sheets),unplaced=len(missing),accepted=accepted,seconds=round(perf_counter()-t,4)))
        else: trace.append(dict(engine='block_beam',sort='internal',score='area_bound',boards=None,unplaced=None,accepted=False,seconds=round(perf_counter()-t,4),status='timeout'))
    elif enable_columns and enable_blocks:
        trace.append(dict(engine='block_beam',accepted=False,status='skipped',reason='disabled' if block_policy=='off' else 'deadline' if perf_counter()>=deadline else 'area_lower_bound',seconds=0))
    if rescue_enabled and not best[1] and len(best[0])>lower_bound and perf_counter()<deadline:
        from rescue import rescue
        t=perf_counter(); result,methods=rescue(best,parts,W,H,K,T,N,lower_bound,deadline)
        accepted=len(result[0])<len(best[0])
        if accepted: best=result
        trace.append(dict(engine='board_rescue',accepted=accepted,boards=len(result[0]),unplaced=len(result[1]),methods=methods,seconds=round(perf_counter()-t,4)))
    if ruin_enabled and not best[1] and len(best[0])>lower_bound and perf_counter()<deadline:
        from ruin import ruin
        t=perf_counter(); result,attempts,methods=ruin(best,parts,W,H,K,T,N,lower_bound,min(deadline,t+seconds*.20))
        accepted=len(result[0])<len(best[0])
        if accepted: best=result
        trace.append(dict(engine='ruin_recreate',accepted=accepted,boards=len(result[0]),unplaced=len(result[1]),attempts=attempts,methods=methods,seconds=round(perf_counter()-t,4)))
    if polish_enabled and not best[1] and perf_counter()<deadline:
        from polish import polish
        t=perf_counter(); best,changes,decisions=polish(best,parts,W,H,K,T,N,min(deadline,t+seconds*.15),geometry_policy,performance=performance)
        trace.append(dict(engine="geometry_polish",accepted=bool(changes),boards=len(best[0]),unplaced=0,changed_boards=changes,policy=geometry_policy,decisions=decisions,seconds=round(perf_counter()-t,4)))
    if hard_seconds and not best[1] and len(best[0])>lower_bound:
        from hard_search import improve
        t=perf_counter()
        before=len(best[0]); best,attempts=improve(best,parts,W,H,K,T,N,lower_bound,t+hard_seconds)
        trace.append(dict(engine='hard_restart',accepted=len(best[0])<before,boards=len(best[0]),unplaced=len(best[1]),attempts=attempts,seconds=round(perf_counter()-t,4)))
    validate(best,parts,W,H,K,T,N); sheets,missing=best
    return dict(performance=performance,hard_seconds=hard_seconds,duplicate_pack_skipped=skipped,lower_bound=lower_bound,boards=len(sheets),requested=len(parts),unplaced=len(missing),seconds=round(perf_counter()-start,4),utilization=100*sum(r.w*r.h for s in sheets for _,r in s)/(W*H*len(sheets)) if sheets else 0,sheets=[[dict(id=p.id,x=r.x/10000,y=r.y/10000,w=r.w/10000,h=r.h/10000) for p,r in s] for s in sheets],trace=trace)
