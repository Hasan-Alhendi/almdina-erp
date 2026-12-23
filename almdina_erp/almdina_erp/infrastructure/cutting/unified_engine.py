"""Opt-in wiring for unified geometry search and the Checkpoint rectangle kernel."""
from __future__ import annotations

import math
import os
import subprocess
import time

from almdina_erp.almdina_erp.domain.cutting.evaluation import placement_permission_errors, validate_plan
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import manufacturing_export_rejection
from almdina_erp.almdina_erp.domain.cutting.unified_nesting import search
from . import checkpoint_engine


def enabled():
    return os.environ.get('MASAR_NESTING_ENGINE') == 'unified'


def pack_envelopes(sizes, limits, board_limit, deadline):
    """Screen compound partitions with Checkpoint's rectangular constructors."""
    from .checkpoint122.engine import Part, cm, pack, validate

    try:
        width, height, kerf = (cm(v) for v in (limits.width, limits.height, limits.kerf))
    except ValueError:
        return
    # Round reservations outwards to the rectangle kernel's integral grid.
    parts = [Part(str(index), math.ceil(w * 10000 - 1e-8), math.ceil(h * 10000 - 1e-8), rotate)
             for index, (w, h, rotate) in enumerate(sizes)]
    keys=(lambda p:p.w*p.h,lambda p:max(p.w,p.h),lambda p:p.w,lambda p:p.h,lambda p:p.w+p.h)
    orders={tuple(sorted(parts,key=key,reverse=True)) for key in keys}
    orders=sorted(orders,key=lambda order:(-order[0].w*order[0].h,tuple(p.id for p in order)))
    found=[]
    for mode in ('maxrects','guillotine_h','guillotine_v'):
        for ordering in orders:
            for score in ('short','area'):
                if time.monotonic()>=deadline:
                    break
                result=pack(ordering,width,height,kerf,0,board_limit,mode,score,
                            time.perf_counter()+max(0.,deadline-time.monotonic()))
                if result is None or result[1]:
                    continue
                validate(result,parts,width,height,kerf,0,board_limit)
                sheets=result[0]
                rank=(len(sheets),min(sum(r.w*r.h for _,r in board) for board in sheets),
                      sum(max(r.x+r.w for _,r in board)*max(r.y+r.h for _,r in board) for board in sheets))
                coordinates=[[(int(p.id),r.x/10000,r.y/10000,r.w!=p.w) for p,r in board] for board in sheets]
                if all(coordinates!=previous for _,previous in found):
                    found.append((rank,coordinates))
    for _,coordinates in sorted(found,key=lambda item:item[0])[:3]:
        yield coordinates


def pack_checkpoint_portfolio(sizes,limits,board_limit,deadline,*,exact_piece_limit):
    """Run the established compiled/column/cover/priced/repair portfolio in its worker."""
    remaining=deadline-time.monotonic()
    if os.name!='posix' or remaining<1.05:
        return
    try:
        case={"board":{"width_cm":checkpoint_engine._precise(limits.width,4),
                       "length_cm":checkpoint_engine._precise(limits.height,4),
                       "kerf_mm":checkpoint_engine._precise(limits.kerf*10,3),
                       "trim_mm_each_side":0,"stock_quantity":len(sizes)},
              "pieces":[{"label":str(i),"width_cm":math.ceil(w*10000-1e-8)/10000,
                         "length_cm":math.ceil(h*10000-1e-8)/10000,"qty":1,"allow_rotation":rotate}
                        for i,(w,h,rotate) in enumerate(sizes)]}
        result=checkpoint_engine._invoke(case,remaining,limits.machine,exact_piece_limit)
        if result['unplaced'] or result['requested']!=len(sizes) or result['boards']>board_limit:
            return
        boards=[]
        for sheet in result['sheets']:
            layout=[]
            for row in sheet:
                index=int(row['id'].split(':')[0])
                expected=case['pieces'][index]
                turned=abs(float(row['h'])-expected['width_cm'])>1e-7
                layout.append((index,float(row['y']),float(row['x']),turned))
            boards.append(layout)
        yield boards
    except (OSError,ValueError,ArithmeticError,LookupError,TypeError,RuntimeError,subprocess.SubprocessError):
        return


def optimize(pieces, limits: Constraints, budget, run_native, *, exact_piece_limit=20):
    started = time.monotonic()
    deadline = started + budget
    # A complete native incumbent remains available if the new search expires.
    incumbent = run_native(0.)

    def verified(result):
        return tuple(plan for plan in (result, *result.get('smart_candidates', ()))
                     if not plan.get('unplaced') and plan.get('industrial_rank')
                     and not validate_plan(plan, pieces, limits.width, limits.height, kerf_cm=limits.kerf)
                     and not placement_permission_errors(plan, pieces, mirroring_allowed=limits.mirror)
                     and not manufacturing_export_rejection(plan))

    seeds = verified(incumbent)

    def portfolio(sizes,limits,cap,end):
        yield from pack_checkpoint_portfolio(sizes,limits,cap,end,exact_piece_limit=exact_piece_limit)

    plans, trace = search(pieces, limits, deadline, seeds=seeds, rectangle_packer=pack_envelopes,
                          portfolio_packer=portfolio if os.name=='posix' else None,
                          native_search=lambda end:verified(run_native(max(0.,end-time.monotonic()))))
    native_trace = incumbent.get('smart_search') or {}
    result = dict(incumbent)
    if plans:
        result['smart_candidates'] = [{k: v for k, v in plan.items() if k != 'smart_candidates'} for plan in plans]
    result['smart_search'] = dict(native_trace, unified={
        'budget_sec': budget,
        'elapsed_sec': round(time.monotonic() - started, 4),
        'seed_count': len(seeds), 'candidate_count': len(plans),
        'families': {name: dict(metrics) for name, metrics in trace.items()},
    })
    return result
