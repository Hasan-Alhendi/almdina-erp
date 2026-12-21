"""Independent bounded guillotine beam search. Coordinates include trailing kerf."""
from time import perf_counter
from collections import Counter

def blocks(parts,W,H,K,T,N,deadline,width=24,performance=True,diagnostics=None):
 from engine import Rect
 U,V=W-2*T+K,H-2*T+K
 remaining=tuple(parts); sheets=[]
 if diagnostics is not None: diagnostics.update(expanded_states=0,generated_states=0,levels=0,completed_boards=0,placed=0,status="running")
 while remaining and len(sheets)<N:
  # state: free rectangles, remaining identities, placements, occupied area
  beam=[((Rect(T,T,U,V),),remaining,(),0)]; best=beam[0]
  while beam:
   if perf_counter()>deadline:
    if diagnostics is not None: diagnostics["status"]="timeout"
    return None
   candidates=[]; seen=set()
   for free,rest,placed,area in beam:
    if diagnostics is not None: diagnostics["expanded_states"]+=1
    if area>best[3]:best=(free,rest,placed,area)
    if not free or not rest:continue
    f=max(free,key=lambda r:r.w*r.h); other=tuple(r for r in free if r!=f)
    options=[]; types=set()
    for p in rest:
     typ=(p.w,p.h,p.rotate)
     if typ in types:continue
     types.add(typ)
     for w,h in sorted({(p.w,p.h),(p.h,p.w)} if p.rotate else {(p.w,p.h)}):
      if w+K<=f.w and h+K<=f.h:options.append((p,w,h))
    options.sort(key=lambda z:(z[1]*z[2],-min(f.w-z[1]-K,f.h-z[2]-K)),reverse=True)
    groups=[]
    for p,w,h in options[:12]:
     groups.append(((p,Rect(f.x,f.y,w,h)),))
     # explicit repeated row/column blocks; mixed nested blocks arise from recursive splits
     same=[q for q in rest if q.id!=p.id and (q.w,q.h,q.rotate)==(p.w,p.h,p.rotate)]
     for horizontal in (True,False):
      step=(w if horizontal else h)+K; capacity=(f.w if horizontal else f.h)//step
      n=min(len(same)+1,capacity)
      if n>1:groups.append(tuple((q,Rect(f.x+i*step if horizontal else f.x,f.y if horizontal else f.y+i*step,w,h)) for i,q in enumerate([p]+same[:n-1])))
    for group in groups:
     ids={p.id for p,r in group}; left=tuple(p for p in rest if p.id not in ids)
     a=max(r.x+r.w for p,r in group)-f.x+K;b=max(r.y+r.h for p,r in group)-f.y+K
     newarea=area+sum(r.w*r.h for p,r in group)
     if performance:
      left_types=tuple(sorted(Counter((p.w,p.h,p.rotate) for p in left).items()))
      left_area=sum(p.w*p.h for p in left)
     for axis in (0,1):
      split=(Rect(f.x+a,f.y,f.w-a,f.h if axis else b),Rect(f.x,f.y+b,a if axis else f.w,f.h-b))
      nf=tuple(sorted(other+tuple(r for r in split if r.w>0 and r.h>0),key=lambda r:(r.x,r.y,r.w,r.h)))
      key=(nf,left_types if performance else tuple(sorted(Counter((p.w,p.h,p.rotate) for p in left).items())))
      if key in seen:continue
      seen.add(key)
      potential=sum(r.w*r.h for r in nf); bound=newarea+min(potential,left_area if performance else sum(p.w*p.h for p in left))
      state=(nf,left,placed+group,newarea)
      if newarea>best[3]:best=state
      candidates.append(((bound,newarea,max((r.w*r.h for r in nf),default=0)),state))
    if other:candidates.append(((area+min(sum(r.w*r.h for r in other),sum(p.w*p.h for p in rest)),area,0),(other,rest,placed,area)))
    if perf_counter()>deadline:
     if diagnostics is not None: diagnostics["status"]="timeout"
     return None
   if diagnostics is not None:
    diagnostics["generated_states"]+=len(candidates);diagnostics["levels"]+=1
   candidates.sort(key=lambda x:x[0],reverse=True);beam=[s for _,s in candidates[:width]]
  if not best[2]:break
  sheets.append(list(best[2]));remaining=best[1]
  if diagnostics is not None:
   diagnostics["completed_boards"]=len(sheets);diagnostics["placed"]=len(parts)-len(remaining)
 if diagnostics is not None: diagnostics["status"]="complete" if not remaining else "incomplete"
 return sheets,list(remaining)
