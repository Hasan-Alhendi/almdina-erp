"""Board-local conservative Pareto policy. No arbitrary weighted score."""
from geometry import metrics
from advanced import board_metrics
DIRECTIONS = dict(largest_reusable_cm2=1, alignment=1, compactness=1,
                  reusable_area_cm2=1, similarity_distance=-1,
                  free_components=-1, free_fragmentation=-1,
                  straight_separable_fraction=1, row_column_alignment=1)

def evaluate(sheet,W,H,K,T):
    s=[dict(x=r.x/10000,y=r.y/10000,w=r.w/10000,h=r.h/10000) for _,r in sheet]
    args=(W/10000,H/10000,K/10000,T/10000)
    a=metrics([s],*args); a.update(board_metrics(s,*args))
    return {k:a[k] for k in DIRECTIONS}

def compare(candidate, incumbent):
    delta={k:(candidate[k]-incumbent[k])*d for k,d in DIRECTIONS.items()}
    worse=[k for k,v in delta.items() if v < -1e-9]
    better=[k for k,v in delta.items() if v > 1e-9]
    return not worse and bool(better), better, worse
