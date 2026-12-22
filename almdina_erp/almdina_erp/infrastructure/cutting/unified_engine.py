"""Opt-in wiring for unified geometry search and the Checkpoint rectangle kernel."""
from __future__ import annotations

import math
import os
import time

from almdina_erp.almdina_erp.domain.cutting.evaluation import placement_permission_errors, validate_plan
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import manufacturing_export_rejection
from almdina_erp.almdina_erp.domain.cutting.unified_nesting import search


def enabled():
    return os.environ.get('MASAR_NESTING_ENGINE') == 'unified'


def pack_envelopes(sizes, limits, board_limit, deadline):
    """Use Checkpoint's bounded MaxRects primitive without launching a worker."""
    from .checkpoint122.engine import Part, cm, pack, validate

    try:
        width, height, kerf = (cm(v) for v in (limits.width, limits.height, limits.kerf))
    except ValueError:
        return
    # Round reservations outwards to the rectangle kernel's integral grid.
    parts = [Part(str(index), math.ceil(w * 10000 - 1e-8), math.ceil(h * 10000 - 1e-8), rotate)
             for index, (w, h, rotate) in enumerate(sizes)]
    orders = (sorted(parts, key=lambda p: (-p.w * p.h, p.id)),
              sorted(parts, key=lambda p: (-max(p.w, p.h), -p.w * p.h, p.id)))
    for ordering, score in zip(orders, ('area', 'short')):
        if time.monotonic() >= deadline:
            break
        # The kernel uses perf_counter. Pass it only the remaining duration.
        result = pack(ordering, width, height, kerf, 0, board_limit, 'maxrects', score,
                      time.perf_counter() + max(0., deadline - time.monotonic()))
        if result is None or result[1]:
            continue
        validate(result, parts, width, height, kerf, 0, board_limit)
        yield [[(int(part.id), rect.x / 10000, rect.y / 10000, rect.w != part.w) for part, rect in board]
               for board in result[0]]


def optimize(pieces, limits: Constraints, budget, run_native):
    started = time.monotonic()
    deadline = started + budget
    # A complete native incumbent remains available if the new search expires.
    native_budget = budget * .52
    incumbent = run_native(native_budget)
    seeds = tuple(plan for plan in (incumbent, *incumbent.get('smart_candidates', ()))
                  if not plan.get('unplaced') and plan.get('industrial_rank')
                  and not validate_plan(plan, pieces, limits.width, limits.height, kerf_cm=limits.kerf)
                  and not placement_permission_errors(plan, pieces, mirroring_allowed=limits.mirror)
                  and not manufacturing_export_rejection(plan))
    plans, trace = search(pieces, limits, deadline, seeds=seeds, rectangle_packer=pack_envelopes)
    native_trace = incumbent.get('smart_search') or {}
    result = dict(incumbent)
    if plans:
        result['smart_candidates'] = [{k: v for k, v in plan.items() if k != 'smart_candidates'} for plan in plans]
    result['smart_search'] = dict(native_trace, unified={
        'budget_sec': budget, 'native_budget_sec': native_budget,
        'elapsed_sec': round(time.monotonic() - started, 4),
        'seed_count': len(seeds), 'candidate_count': len(plans),
        'families': {name: dict(metrics) for name, metrics in trace.items()},
    })
    return result
