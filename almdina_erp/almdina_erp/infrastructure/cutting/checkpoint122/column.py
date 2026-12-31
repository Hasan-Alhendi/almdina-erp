"""Independent strip/column heuristic; no reference geometry input."""
from time import perf_counter

def columns(parts,W,H,K,T,N,axis,policy,deadline):
 from engine import Rect
 if axis: W,H=H,W
 U,V=W-2*T+K,H-2*T+K
 remaining=list(parts); sheets=[]
 def orientations(p):
  base=(p.h,p.w) if axis else (p.w,p.h)
  return sorted(set([base,base[::-1]] if p.rotate else [base]))
 while remaining and len(sheets)<N:
  x=0; sheet=[]
  while x<U:
   if perf_counter()>deadline:return None
   widths=sorted({w+K for p in remaining for w,h in orientations(p) if w+K<=U-x and h+K<=V})
   best=None
   for width in widths:
    if perf_counter()>deadline:return None
    options=[]
    for p in remaining:
     for w,h in orientations(p):
      if w+K<=width and h+K<=V:options.append((p,w,h))
    options.sort(key=lambda q: (q[1]==width-K, q[1]*q[2] if policy=='area' else q[2],q[1],q[2]),reverse=True)
    y=0; chosen=[]; used=set()
    for p,w,h in options:
     if p.id not in used and y+h+K<=V:
      chosen.append((p,w,h,y));used.add(p.id);y+=h+K
    if not chosen:continue
    actual=max(w+K for p,w,h,y in chosen); area=sum(w*h for p,w,h,y in chosen)
    rank=(area/actual,area,-actual)
    if best is None or rank>best[0]:best=(rank,actual,chosen,used)
   if best is None:break
   _,width,chosen,used=best
   for p,w,h,y in chosen:sheet.append((p,Rect(T+y,T+x,h,w) if axis else Rect(T+x,T+y,w,h)))
   remaining=[p for p in remaining if p.id not in used];x+=width
  if not sheet:break
  sheets.append(sheet)
 return sheets,remaining
