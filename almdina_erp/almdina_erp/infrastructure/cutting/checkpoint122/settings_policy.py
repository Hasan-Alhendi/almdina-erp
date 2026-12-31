"""Machine-specific compatibility and optional whole-order exact phase.

The established CNC portfolio is unchanged for orders above the exact limit.
Panel Saw never enters the unrestricted rectangle search.
"""
from time import perf_counter
from copy import deepcopy
import json

from engine import parse, pack, validate
from deep_experiments import serialize, deserialize
from policy122 import optimize
from exact_multibin import search as exact_search
from conservative_bound import lower_bound
from verify_results import verify_plan


def _panel(case, budget, *, observe=None, target_boards=None):
    W, H, K, T, N, parts = parse(case)
    end = perf_counter() + budget
    best = None
    best_rank = None
    keys = (
        lambda p: p.w*p.h, lambda p: max(p.w,p.h), lambda p:p.w,
        lambda p:p.h, lambda p:p.w+p.h,
    )
    for key in keys:
        ordered = sorted(parts, key=key, reverse=True)
        for mode in ("guillotine_h", "guillotine_v"):
            for score in ("short", "area"):
                if perf_counter() >= end:
                    break
                stock = min(target_boards, N) if target_boards else N
                candidate = pack(ordered, W,H,K,T,stock,mode,score,end)
                if candidate is None or candidate[1]:
                    continue
                validate(candidate,parts,W,H,K,T,N)
                if observe is not None:
                    observe(f"panel_{mode}_{score}",serialize(candidate,len(parts)))
                rank = (len(candidate[0]), sum(max(r.x+r.w for _,r in sheet) *
                         max(r.y+r.h for _,r in sheet) for sheet in candidate[0]))
                if best is None or rank < best_rank:
                    best, best_rank = candidate, rank
    if best is None:
        if target_boards is not None and perf_counter() < end:
            return _panel(case, end-perf_counter(), observe=observe)
        raise ValueError("no complete guillotine solution")
    return serialize(best,len(parts))


def optimize_with_settings(case, budget, machine, exact_limit, *, capture_portfolio=False,
                           target_boards=None, publish=None):
    if machine not in {"Auto","CNC Router","Panel Saw"} or exact_limit < 0:
        raise ValueError("unsupported machine or exact limit")
    started = perf_counter()
    W,H,K,T,N,parts = parse(case)
    if target_boards is not None and (type(target_boards) is not int or target_boards <= 0):
        raise ValueError("invalid target board count")
    trace = {"machine_type":machine, "exact_piece_limit":exact_limit,
             "whole_order_exact_status":"above_configured_limit"}
    # Optional bounded exchange of already verified stage results. No change
    # to the original policy's acceptance, ordering, or time allocations.
    candidates, signatures = [], set()
    def observe(stage, plan):
        if publish is not None:
            publish(stage, plan)
        if not capture_portfolio:
            return
        if len(candidates) >= 8:
            return
        signature = json.dumps(plan['sheets'],sort_keys=True,separators=(',',':'))
        if signature not in signatures:
            signatures.add(signature)
            candidates.append(dict(stage=stage,plan=deepcopy(plan)))
    observer = {'observe':observe} if capture_portfolio or publish is not None else {}
    if machine == "Panel Saw":
        result = _panel(case,budget,target_boards=target_boards,**observer)
        trace["whole_order_exact_status"] = "not_applicable_panel_saw"
    else:
        eligible = len(parts) <= exact_limit
        reserve = budget*.2 if eligible and len(parts) <= 34 else 0
        result, diagnostics = optimize(case,budget-reserve,target_boards=target_boards,**observer)
        if capture_portfolio:
            initial = diagnostics['initial']
            trace['portfolio'] = {
                'lower_bound': diagnostics['lower_bound'],
                'target_boards': target_boards,
                'reduce_stop': diagnostics['reduce_stop'],
                'first_feasible_seconds': diagnostics['first_feasible_seconds'],
                'constructive_decision': initial.get('decision'),
                'constructive_boards': initial.get('compiled_boards'),
                'stages': [{key: stage[key] for key in ('stage','accepted','boards','seconds')}
                           for stage in diagnostics['stages']],
            }
        if eligible:
            lb = lower_bound(parts,W,H,K,T)
            remaining = budget-(perf_counter()-started)-.1
            if result["boards"]<=lb:
                trace["whole_order_exact_status"]="lower_bound_reached"
            elif len(parts)>34:
                trace["whole_order_exact_status"]="backend_size_limit"
            elif remaining<=.1:
                trace["whole_order_exact_status"]="deadline"
            else:
                candidate, details = exact_search(deserialize(case,result),parts,W,H,K,T,N,lb,remaining)
                trace["whole_order_exact_status"]=details.get("reason","completed")
                if candidate is not None:
                    improved=serialize(candidate,len(parts))
                    verify_plan(case,improved)
                    if observer: observe("whole_order_exact",improved)
                    if improved["boards"]<result["boards"]:
                        result=improved
    verify_plan(case,result)
    result["settings_trace"]=trace
    if capture_portfolio:
        result["portfolio_candidates"] = candidates
    return result
