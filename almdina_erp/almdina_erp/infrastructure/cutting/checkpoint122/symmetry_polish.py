"""Independent same-count Pareto refinement of rectangle-only layouts.
Whole-sheet reflection/translation repositions rectangles, never mirrors
manufacturing features or generates CNC toolpaths.
"""
from time import perf_counter
from verify_results import verify_plan,integer
from scorecard import score,METRICS
from geometry import metrics as geometry
from advanced import board_metrics
from manufacturing import metrics as cam

def board_quality(s,args):
    g=geometry([s],*args)['per_board'][0];a=board_metrics(s,*args);c=cam([sorted(s,key=lambda q:(q['x'],q['y'],q['w'],q['h'],q['id']))],args[2])
    return (g['largest_reusable_cm2'],a['reusable_area_cm2'],g['alignment'],g['compactness'],a['row_column_alignment'],a['similarity_samples'],-a['similarity_distance'],-a['free_components'],-a['free_fragmentation'],a['straight_separable_fraction'],-c['rapid_xy_cm'])
def dominates(new,old,tol=1e-7):
    return all(a>=b-tol for a,b in zip(new,old)) and any(a>b+tol for a,b in zip(new,old))
def order_gate(new,old):
    changed=[];regressed=[]
    for name,(_,_,direction) in METRICS.items():
        if direction is None or new[name] is None or old[name] is None:continue
        d=direction*(new[name]-old[name])
        if d>1e-7:changed.append(name)
        if d<-1e-7:regressed.append(name)
    return changed,regressed
def polish(case,plan):
    t=perf_counter();verify_plan(case,plan);b=case['board'];W,H=(integer(b[k],10000) for k in ('length_cm','width_cm'));T=integer(b['trim_mm_each_side'],1000)
    args=(W/10000,H/10000,float(b['kerf_mm'])/10,T/10000);sheets=[];changes=[]
    for j,s in enumerate(plan['sheets']):
        data=[(p['id'],*[integer(p[k],10000) for k in ('x','y','w','h')]) for p in s]
        best=s;base=board_quality(s,args);quality=base;seen=set()
        def add(raw,dx,dy):
            nonlocal best,quality
            key=tuple((p[1]+dx,p[2]+dy,p[3],p[4]) for p in raw)
            if key in seen:return
            seen.add(key)
            cand=[dict(id=p[0],x=(p[1]+dx)/10000,y=(p[2]+dy)/10000,w=p[3]/10000,h=p[4]/10000) for p in raw]
            q=board_quality(cand,args)
            if dominates(q,quality):best=cand;quality=q
        for fx,fy in ((False,False),(True,False),(False,True),(True,True)):
            raw=[(i,W-x-w if fx else x,H-y-h if fy else y,w,h) for i,x,y,w,h in data]
            xlo=T-min(p[1] for p in raw);xhi=W-T-max(p[1]+p[3] for p in raw)
            ylo=T-min(p[2] for p in raw);yhi=H-T-max(p[2]+p[4] for p in raw)
            for dx,dy in {(0,0),(xlo,0),(0,ylo),(xlo,ylo),(xhi,ylo),(xlo,yhi),(xhi,yhi)}:add(raw,dx,dy)
        sheets.append(best)
        if best!=s:changes.append(j+1)
    result=dict(plan,sheets=sheets);verify_plan(case,result)
    improve,regress=order_gate(score(case,result)[0],score(case,plan)[0])
    accepted=bool(improve and not regress)
    return (result if accepted else plan),dict(engine='pareto_symmetry_polish',accepted=accepted,reason='strict_pareto_improvement' if accepted else 'no_dominating_change',changed_boards=changes if accepted else [],improved=improve if accepted else [],regressed=regress,seconds=perf_counter()-t)
