"""Exact rectangle frontier: max area and max area satisfying a minimum side.
Integers in micrometres; clearance and trim identical to remnant_search.
"""
def rectangles(sheet,W,H,K,T,min_side):
    obs=[(max(T,r.x-K),max(T,r.y-K),min(W-T,r.x+r.w+K),min(H-T,r.y+r.h+K)) for p,r in sheet]
    xs=sorted({T,W-T,*[v for q in obs for v in (q[0],q[2])]})
    largest=wide=(0,0,0,0,0)
    def rank(r):return (r[0],min(r[3:]),max(r[3:]))
    for i,a in enumerate(xs):
        for b in xs[i+1:]:
            intervals=sorted((y,z) for x,y,t,z in obs if x<b and t>a)
            end=T
            for y,z in intervals+[(H-T,H-T)]:
                if y>end:
                    q=((b-a)*(y-end),a,end,b-a,y-end)
                    if rank(q)>rank(largest):largest=q
                    if min(q[3:])>=min_side and rank(q)>rank(wide):wide=q
                end=max(end,z)
    return largest,wide

def order_shape(rows):
    key=lambda r:(r[0],min(r[3:]),max(r[3:]))
    a=max((r[0] for r in rows),key=key);b=max((r[1] for r in rows),key=key)
    return dict(largest_rect_um=list(a),wide_rect_um=list(b),short_side_cm=min(a[3:])/10000,wide_area_m2=b[0]/1e12)

def shape_gate(new,old):
    return new['short_side_cm']>=old['short_side_cm']-1e-8 and new['wide_area_m2']>=old['wide_area_m2']-1e-8
