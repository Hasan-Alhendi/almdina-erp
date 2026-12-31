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


from ...domain.cutting.search_trace import trace_event, traced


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


def _checkpoint_layout(result, sizes, case, board_limit):
    if result['boards'] > board_limit:
        return None, "board_limit"
    if result['unplaced'] or result['requested'] != len(sizes):
        return None, "incomplete"
    boards, used = [], set()
    for sheet in result['sheets']:
        layout = []
        for row in sheet:
            index = int(row['id'].split(':')[0])
            if index in used or not 0 <= index < len(sizes):
                return None, "invalid_identity"
            used.add(index)
            expected = case['pieces'][index]
            x,y,w,h = map(float,(row['y'],row['x'],row['h'],row['w']))
            if not all(map(math.isfinite,(x,y,w,h))):
                return None, "nonfinite_placement"
            original = (expected['width_cm'],expected['length_cm'])
            turned = abs(w-original[0]) > 1e-7 or abs(h-original[1]) > 1e-7
            correct = original[::-1] if turned and expected['allow_rotation'] else original
            if abs(w-correct[0]) > 1e-7 or abs(h-correct[1]) > 1e-7:
                return None, "invalid_orientation"
            layout.append((index,x,y,turned))
        boards.append(layout)
    if len(used) != len(sizes) or len(boards) != result['boards'] or not all(boards):
        return None, "invalid_result"
    return boards, "complete"


def pack_checkpoint_portfolio(sizes,limits,board_limit,deadline,*,exact_piece_limit,observe=None,purpose='envelopes',include_stage_candidates=False):
    """Run the established compiled/column/cover/priced/repair portfolio in its worker."""
    started=time.monotonic()
    remaining=deadline-started
    if os.name!='posix' or remaining<1.05:
        trace_event("eligibility", name="checkpoint_portfolio", status="INELIGIBLE",
                    reason="platform" if os.name != "posix" else "slice_too_short",
                    purpose=purpose, rectangles=len(sizes), board_limit=board_limit, remaining_sec=remaining)
        return
    attempt=dict(purpose=purpose, rectangles=len(sizes), board_limit=board_limit,
                 budget_sec=round(remaining, 4), status='invalid_result')
    try:
        case={"board":{"width_cm":checkpoint_engine._precise(limits.width,4),
                       "length_cm":checkpoint_engine._precise(limits.height,4),
                       "kerf_mm":checkpoint_engine._precise(limits.kerf*10,3),
                       "trim_mm_each_side":0,"stock_quantity":len(sizes)},
              "pieces":[{"label":str(i),"width_cm":math.ceil(w*10000-1e-8)/10000,
                         "length_cm":math.ceil(h*10000-1e-8)/10000,"qty":1,"allow_rotation":rotate}
                        for i,(w,h,rotate) in enumerate(sizes)]}
        remaining=deadline-time.monotonic()
        if remaining<1.05:
            attempt['status']='deadline'
            return
        result=checkpoint_engine._invoke(case,remaining,limits.machine,exact_piece_limit,
                                         capture_portfolio=include_stage_candidates or observe is not None,
                                         target_boards=board_limit)
        attempt['settings'] = result.get('settings_trace', {})
        attempt['returned_boards'] = result['boards']
        layout, attempt['status'] = _checkpoint_layout(result, sizes, case, board_limit)
        if layout is not None:
            yield layout
        if not include_stage_candidates:
            return

        seen = [] if layout is None else [layout]
        stages = attempt['stage_offers'] = []
        for entry in result.get("portfolio_candidates", ())[:8]:
            if time.monotonic() >= deadline:
                attempt['stage_stop'] = 'deadline'
                break
            stage = str(entry.get("stage", "unknown"))
            try:
                layout, status = _checkpoint_layout(entry["plan"], sizes, case, board_limit)
            except (ValueError, KeyError, TypeError, ArithmeticError):
                layout, status = None, "invalid_result"
            if layout is not None and layout in seen:
                layout, status = None, "duplicate"
            stages.append(dict(stage=stage, status=status))
            if layout is not None:
                seen.append(layout)
                yield layout
    except (OSError,ValueError,ArithmeticError,LookupError,TypeError,RuntimeError,subprocess.SubprocessError) as error:
        attempt['status']=type(error).__name__
        return
    finally:
        trace_event("worker_end", name="checkpoint_portfolio", **attempt)
        if observe is not None:
            attempt['elapsed_sec']=round(time.monotonic()-started,4)
            observe(attempt)


@traced("optimize")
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
    worker_trace = []

    def portfolio(sizes,limits,cap,end,*,purpose='envelopes'):
        yield from pack_checkpoint_portfolio(sizes,limits,cap,end,exact_piece_limit=exact_piece_limit,
                                              observe=worker_trace.append,purpose=purpose)

    plans, trace = search(pieces, limits, deadline, seeds=seeds, rectangle_packer=pack_envelopes,
                          portfolio_packer=portfolio if checkpoint_engine.worker_available() else None,
                          native_search=lambda end:verified(run_native(max(0.,end-time.monotonic()))))
    native_trace = incumbent.get('smart_search') or {}
    result = dict(incumbent)
    if plans:
        result['smart_candidates'] = [{k: v for k, v in plan.items() if k != 'smart_candidates'} for plan in plans]
    result['smart_search'] = dict(native_trace, unified={
        'budget_sec': budget,
        'elapsed_sec': round(time.monotonic() - started, 4),
        'seed_count': len(seeds), 'candidate_count': len(plans),
        'checkpoint_worker': worker_trace,
        'families': {name: dict(metrics) for name, metrics in trace.items()},
    })
    return result
