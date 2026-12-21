"""Verify a rectangle layout admits recursive straight separating cuts."""
from __future__ import annotations


def is_guillotine(sheets, kerf):
    for sheet in sheets:
        pending = [list(sheet.get("pieces") or [])]
        while pending:
            group = pending.pop()
            if len(group) <= 1:
                continue
            for axis, extent in (("x","w"),("y","h")):
                ordered = sorted(group,key=lambda p:p[axis])
                end = ordered[0][axis]+ordered[0][extent]
                split = None
                for index,p in enumerate(ordered[1:],1):
                    if p[axis] >= end+kerf-1e-7:
                        split=index
                        break
                    end=max(end,p[axis]+p[extent])
                if split is not None:
                    pending.extend((ordered[:split],ordered[split:]))
                    break
            else:
                return False
    return True
