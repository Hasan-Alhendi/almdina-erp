"""Diagnostic geometry proxies; disjoint free cells, not CAM toolpaths."""
from collections import defaultdict
from math import hypot

FIELDS=('similarity_distance','free_components','free_fragmentation','reusable_rectangles','reusable_area_cm2','straight_separable_fraction','row_column_alignment')

def board_metrics(s,W,H,K,T,min_side=10):
    # conservative clearance; integer grid in micrometres avoids float slivers
    W,H,K,T=map(lambda x:round(x*10000),(W,H,K,T)); minimum=round(min_side*10000)
    p=[tuple(round(q[k]*10000) for k in ('x','y','w','h')) for q in s]
    obs=[(max(T,x-K),max(T,y-K),min(W-T,x+w+K),min(H-T,y+h+K)) for x,y,w,h in p]
    xs=sorted({T,W-T,*[v for o in obs for v in (o[0],o[2])]}); ys=sorted({T,H-T,*[v for o in obs for v in (o[1],o[3])]})
    xi={v:i for i,v in enumerate(xs)}; yi={v:i for i,v in enumerate(ys)}; nx=len(xs)-1; ny=len(ys)-1
    free=[bytearray(b'\1')*ny for _ in range(nx)]
    for a,b,c,d in obs:
        for i in range(xi[a],xi[c]): free[i][yi[b]:yi[d]]=bytes(yi[d]-yi[b])
    # disjoint horizontal runs merged vertically when their span is identical
    active={}; rectangles=[]
    for j in range(ny):
        runs=[]; i=0
        while i<nx:
            if not free[i][j]: i+=1; continue
            a=i
            while i<nx and free[i][j]: i+=1
            runs.append((a,i))
        current={r:active.get(r,j) for r in runs}
        rectangles.extend((xs[b]-xs[a],ys[j]-ys[start]) for (a,b),start in active.items() if (a,b) not in current)
        active=current
    rectangles.extend((xs[b]-xs[a],ys[-1]-ys[start]) for (a,b),start in active.items())
    usable=[w*h for w,h in rectangles if min(w,h)>=minimum]
    areas=[]
    for i in range(nx):
        for j in range(ny):
            if not free[i][j]: continue
            stack=[(i,j)];free[i][j]=0;area=0
            while stack:
                a,b=stack.pop();area+=(xs[a+1]-xs[a])*(ys[b+1]-ys[b])
                for c,d in ((a-1,b),(a+1,b),(a,b-1),(a,b+1)):
                    if 0<=c<nx and 0<=d<ny and free[c][d]:free[c][d]=0;stack.append((c,d))
            areas.append(area)
    groups=defaultdict(list); rows=defaultdict(int);cols=defaultdict(int)
    for x,y,w,h in p:groups[tuple(sorted((w,h)))].append((x+w/2,y+h/2));rows[y]+=1;cols[x]+=1
    distances=[min(hypot(x-a,y-b) for j,(a,b) in enumerate(g) if i!=j)/hypot(W,H) for g in groups.values() if len(g)>1 for i,(x,y) in enumerate(g)]
    # recursively split at full-width/height clear gaps; unresolved groups are not separable
    def separated(items):
        if len(items)<=1:return len(items)
        for axis in (0,1):
            q=sorted(items,key=lambda r:r[axis]);end=q[0][axis]+q[0][axis+2]
            for i,r in enumerate(q[1:],1):
                if r[axis]-end>=K:return separated(q[:i])+separated(q[i:])
                end=max(end,r[axis]+r[axis+2])
        return 0
    return dict(similarity_distance=sum(distances)/len(distances) if distances else 0,similarity_samples=len(distances),free_components=len(areas),free_fragmentation=1-max(areas,default=0)/sum(areas) if areas else 0,reusable_rectangles=len(usable),reusable_area_cm2=sum(usable)/1e8,straight_separable_fraction=separated(p)/max(1,len(p)),row_column_alignment=(sum(n for n in rows.values() if n>1)+sum(n for n in cols.values() if n>1))/max(1,2*len(p)),parts=len(p))

def metrics(sheets,*args):
    boards=[board_metrics(s,*args) for s in sheets]; n=sum(b['parts'] for b in boards); samples=sum(b['similarity_samples'] for b in boards)
    out={k:sum(b[k] for b in boards) for k in ('free_components','reusable_rectangles','reusable_area_cm2')}
    out.update({k:sum(b[k]*b['parts'] for b in boards)/max(1,n) for k in ('straight_separable_fraction','row_column_alignment')})
    out['free_fragmentation']=sum(b['free_fragmentation'] for b in boards)/max(1,len(boards));out['similarity_distance']=sum(b['similarity_distance']*b['similarity_samples'] for b in boards)/max(1,samples);out['similarity_samples']=samples;out['per_board']=boards
    return out
