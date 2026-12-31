"""Bounded multiple-choice knapsack for straight strips, independent implementation."""
from time import perf_counter



def patterns(parts,W,H,K,T,N,axis,deadline,performance=True):
 from engine import Rect
 if axis: W,H=H,W
 U,V=W-2*T+K,H-2*T+K
 remaining=list(parts); sheets=[]
 def orientations(p):
  base=(p.h,p.w) if axis else (p.w,p.h)
  return sorted(set([base,base[::-1]] if p.rotate else [base]))
 orientation_cache={p:orientations(p) for p in parts} if performance else None
 # The same dimensions and height constraints recur across strips.
 options_cache={}
 def eligible(p,width):
  if not performance:return [(w,h) for w,h in orientations(p) if w+K<=width and h+K<=V]
  k=(p.w,p.h,p.rotate,width)
  if k not in options_cache:
   options_cache[k]=[(w,h) for w,h in orientation_cache[p] if w+K<=width and h+K<=V]
  return options_cache[k]
 while remaining and len(sheets)<N:
  x=0; sheet=[]
  while x<U:
   if perf_counter()>deadline:return None
   best=None
   widths=sorted({w+K for p in remaining for w,h in (orientation_cache[p] if performance else orientations(p)) if w+K<=U-x and h+K<=V})
   for width in widths:
    if perf_counter()>deadline:return None
    # Each identity can be selected at most once, even with two orientations.
    states={0:(0,())}
    for p in remaining:
     opts=eligible(p,width)
     if not opts:continue
     new=states.copy()
     for used,(area,seq) in states.items():
      for w,h in opts:
       length=used+h+K
       if length<=V and (length not in new or area+w*h>new[length][0]):new[length]=(area+w*h,seq+((p,w,h),))
     # Bounded sparse DP; prune dominated states, then cap search size.
     peak=-1; states={}
     for length,(area,seq) in sorted(new.items()):
      if area>peak:states[length]=(area,seq);peak=area
     if len(states)>512:
      states=dict(sorted(states.items(),key=lambda z:(z[1][0],-z[0]),reverse=True)[:512])
     if perf_counter()>deadline:return None
    area,seq=max(states.values(),key=lambda z:z[0])
    if not seq:continue
    actual=max(w+K for p,w,h in seq); rank=(area/actual,area,-actual)
    if best is None or rank>best[0]:best=(rank,actual,seq)
   if best is None:break
   _,width,seq=best; y=0; ids=set()
   for p,w,h in sorted(seq,key=lambda z:(z[1],z[2]),reverse=True):
    sheet.append((p,Rect(T+y,T+x,h,w) if axis else Rect(T+x,T+y,w,h))); y+=h+K;ids.add(p.id)
   remaining=[p for p in remaining if p.id not in ids];x+=width
  if not sheet:break
  sheets.append(sheet)
 return sheets,remaining
