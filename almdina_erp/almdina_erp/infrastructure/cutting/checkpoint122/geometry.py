"""Comparable geometry metrics in cm; free rectangle excludes kerf around parts."""
def metrics(sheets,W,H,K,T):
 out=[]
 for s in sheets:
  area=sum(p['w']*p['h'] for p in s); edges=[{},{}]; aligned=0
  for p in s:
   for d,(a,b) in enumerate(((p['x'],p['x']+p['w']),(p['y'],p['y']+p['h']))):
    for v in (a,b): edges[d][round(v,4)]=edges[d].get(round(v,4),0)+1
  aligned=sum(n for e in edges for n in e.values() if n>1)/(4*len(s)) if s else 0
  # exact largest axis-aligned empty rectangle using obstacle boundaries and vertical sweep
  obs=[(max(T,p['x']-K),max(T,p['y']-K),min(W-T,p['x']+p['w']+K),min(H-T,p['y']+p['h']+K)) for p in s]
  xs=sorted({T,W-T,*[v for o in obs for v in (o[0],o[2])]}); largest=0
  for i,a in enumerate(xs):
   for b in xs[i+1:]:
    intervals=sorted((y,z) for x,y,t,z in obs if x<b-1e-8 and t>a+1e-8); end=T; gap=0
    for y,z in intervals:gap=max(gap,y-end);end=max(end,z)
    largest=max(largest,(b-a)*max(gap,H-T-end))
  bounds=(max(p['x']+p['w'] for p in s)-min(p['x'] for p in s))*(max(p['y']+p['h'] for p in s)-min(p['y'] for p in s)) if s else 0
  out.append(dict(parts=len(s),utilization=100*area/(W*H),unused_cm2=W*H-area,largest_reusable_cm2=largest,alignment=aligned,compactness=area/bounds if bounds else 0))
 return dict(per_board=out,largest_reusable_cm2=sum(x['largest_reusable_cm2'] for x in out),alignment=sum(x['alignment']*x['parts'] for x in out)/max(1,sum(x['parts'] for x in out)),compactness=sum(x['compactness'] for x in out)/max(1,len(out)))
