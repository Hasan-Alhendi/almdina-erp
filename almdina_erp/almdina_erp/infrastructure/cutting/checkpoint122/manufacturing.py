"""Diagnostic CAM proxy: independent rectangular contours, no shared cuts.
Coordinates in cm; rapid travel starts and ends at board origin.
Not a toolpath generator; excludes leads, tabs, Z travel and acceleration.
"""
from math import hypot
FIELDS=('contour_cm','rapid_xy_cm','plunges','retracts')
def metrics(sheets,kerf):
    out=dict.fromkeys(FIELDS,0)
    for s in sheets:
        pending=[(q['x']-kerf/2,q['y']-kerf/2,i) for i,q in enumerate(s)]
        out['contour_cm']+=sum(2*(q['w']+q['h']+2*kerf) for q in s)
        out['plunges']+=len(s);out['retracts']+=len(s)
        x=y=0
        while pending:
            a,b,i=min(pending,key=lambda p:(hypot(p[0]-x,p[1]-y),p[2]))
            out['rapid_xy_cm']+=hypot(a-x,b-y);pending.remove((a,b,i));x,y=a,b
        out['rapid_xy_cm']+=hypot(x,y)
    return out
