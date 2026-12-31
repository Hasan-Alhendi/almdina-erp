"""Four-corner, contact-biased constructive pricing; exact integer geometry."""
from cover_search_v1 import cut_free
def generate(order,dims,demand,U,V,K,rng,mode=0,cap=1):
    boards=[]
    # Alternate corner preference per type/placement; reflect patterns with
    # different anchors, not just global reflection of the same layout.
    policy=rng.randrange(6)
    for i in order:
        best=None
        for j,(free,placed) in enumerate(boards):
            prefer=rng.randrange(4)
            for a,b,c,d in free:
                for w,h in dims[i]:
                    if w>c or h>d:continue
                    s,l=sorted((c-w,d-h));area=c*d-w*h
                    for corner,(x,y) in enumerate(((a,b),(a+c-w,b),(a,b+d-h),(a+c-w,b+d-h))):
                        # Contact with the material boundary or already placed inflated rectangles.
                        contact=(h if x==0 else 0)+(h if x+w==U else 0)+(w if y==0 else 0)+(w if y+h==V else 0)
                        for _,px,py,pw,ph in placed:
                            pw+=K;ph+=K
                            if x==px+pw or x+w==px:contact+=max(0,min(y+h,py+ph)-max(y,py))
                            if y==py+ph or y+h==py:contact+=max(0,min(x+w,px+pw)-max(x,px))
                        tie=(corner-prefer)%4
                        key=(s,l,-contact,area,tie) if policy in (0,1) else (area,-contact,s,l,tie) if policy==2 else (-contact,s,l,area,tie) if policy in (3,4) else (s,-contact,area,l,tie)
                        rank=(j,*key,y,x,w,h)
                        if best is None or rank<best[0]:best=(rank,j,(x,y,w,h))
            if best is not None:break
        if best is None and len(boards)<cap:
            opts=[(w,h) for w,h in dims[i] if w<=U and h<=V]
            if not opts:continue
            w,h=min(opts,key=lambda q:(min(U-q[0],V-q[1]),max(U-q[0],V-q[1])))
            x,y=rng.choice(((0,0),(U-w,0),(0,V-h),(U-w,V-h)))
            best=(None,len(boards),(x,y,w,h));boards.append(([(0,0,U,V)],[]))
        if best is None:continue
        _,j,r=best;free,placed=boards[j];free[:]=cut_free(free,r)
        x,y,w,h=r;placed.append((i,x,y,w-K,h-K))
    return [p for _,p in boards if p]
