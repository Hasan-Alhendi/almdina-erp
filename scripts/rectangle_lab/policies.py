"""Process-local research variants that call the existing refiners."""

from copy import deepcopy
from dataclasses import replace
from unittest.mock import patch

from .engine import worker


def ordered_worker(task):
    from importlib import import_module

    app = import_module("almdina_erp.almdina_erp.application.cutting.optimize_order_plan")
    from almdina_erp.almdina_erp.domain.cutting.cut_line_quality import final_system_sort_keys

    alns = app._refine_smart_gallery
    pattern = app._refine_pattern_gallery
    pending = {}
    evidence = {}

    def defer(command, engine, expanded, raw, incumbent, trim, decision, settings, seconds, *, formation_seeds):
        pending["raw"] = raw
        pending["seconds"] = seconds
        return [], {"stop": "research_deferred_until_after_pattern"}

    def pattern_then_alns(command, engine, expanded, seeds, incumbent, trim, decision, settings, seconds,
                          formation_seeds, *, corner_only=False):
        first, pattern_info = pattern(command, engine, expanded, seeds, incumbent, trim, decision, settings,
                                      seconds, formation_seeds, corner_only=corner_only)
        ranked = [(incumbent, pending["raw"]), *first]
        keys = final_system_sort_keys([s for s, _ in ranked])
        best = min(range(len(keys)), key=keys.__getitem__)
        selected, raw = ranked[best]
        additional, alns_info = alns(command, engine, expanded, raw, selected, trim, decision,
                                     settings, pending["seconds"], formation_seeds=None)
        evidence.update(pattern=pattern_info, alns=alns_info, alns_start="pattern" if best else "native")
        return [*first, *additional], dict(pattern_info, deferred_alns=alns_info)

    with patch.object(app, "_refine_smart_gallery", defer), patch.object(app, "_refine_pattern_gallery", pattern_then_alns):
        result = worker(task)
    return dict(result, experiment=evidence)


def multi_seed_worker(task):
    from importlib import import_module

    app = import_module("almdina_erp.almdina_erp.application.cutting.optimize_order_plan")
    from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import geometry_signature
    from almdina_erp.almdina_erp.infrastructure.cutting import domain_engine

    original = domain_engine.DomainCuttingEngineAdapter
    alns = app._refine_smart_gallery
    native = []
    evidence = {}

    class CandidateAdapter(original):
        def optimize(self, *args, **kwargs):
            plan = super().optimize(*args, **kwargs)
            native.extend(deepcopy(plan.get("smart_candidates", [])))
            return plan

    def multiple(command, engine, expanded, raw, incumbent, trim, decision, settings, seconds, *, formation_seeds):
        # Keep the actual Application head seed first, then up to two distinct native finals.
        portfolio = {geometry_signature(raw): raw}
        for seed in native:
            portfolio.setdefault(geometry_signature(seed), seed)
            if len(portfolio) == 3:
                break
        additions, stages = [], []
        for seed in portfolio.values():
            proposals, stats = alns(command, engine, expanded, seed, incumbent, trim, decision,
                                    settings, seconds / len(portfolio), formation_seeds=formation_seeds)
            additions.extend(proposals)
            stages.append(stats)
        evidence.update(seed_count=len(portfolio), alns_stages=stages)
        return additions, dict(budget_sec=seconds, seed_count=len(portfolio),
                               projected_improvements=len(additions))

    with patch.object(domain_engine, "DomainCuttingEngineAdapter", CandidateAdapter), patch.object(
            app, "_refine_smart_gallery", multiple):
        result = worker(task)
    return dict(result, experiment=evidence)


def abc_worker(task):
    from importlib import import_module

    app = import_module("almdina_erp.almdina_erp.application.cutting.optimize_order_plan")
    from almdina_erp.almdina_erp.domain.cutting.abc_search import ABCSearchPolicy

    operation = app.optimize_order_plan
    arm = task["identity"]["arm"]
    policy = ABCSearchPolicy(schedule=arm == "abc_schedule", retention=arm == "abc_retention")

    def with_policy(command, *, engine):
        return operation(replace(command, optimizer=replace(command.optimizer, research_abc=policy)), engine=engine)

    with patch.object(app, "optimize_order_plan", with_policy):
        return worker(task)

def repack_worker(task):
    from almdina_erp.almdina_erp.domain.cutting import plan_search

    operation = plan_search._repacked_board_candidates
    observations = {"calls": 0, "plans": 0}
    enabled = task["identity"]["arm"] != "without_repack"

    def observed(*args, **kwargs):
        observations["calls"] += 1
        if enabled:
            for candidate in operation(*args, **kwargs):
                observations["plans"] += 1
                yield candidate

    with patch.object(plan_search, "_repacked_board_candidates", observed):
        result = worker(task)
    return dict(result, experiment=dict(whole_and_distributed_repack_enabled=enabled, **observations))

def portfolio_worker(task):
    from almdina_erp.almdina_erp.domain.cutting import plan_portfolio

    capacity = {"portfolio_three": 3, "portfolio_eight": 8}[task["identity"]["arm"]]
    original = plan_portfolio.retain_diverse_finals
    evidence = dict(capacity=capacity, calls=0, peak_retained=0)

    def capacity_limit(candidates, limit=5):
        retained = original(candidates, capacity if limit == 5 else limit)
        evidence["calls"] += 1
        evidence["peak_retained"] = max(evidence["peak_retained"], len(retained))
        return retained

    with patch.object(plan_portfolio, "retain_diverse_finals", capacity_limit):
        result = worker(task)
    return dict(result, experiment=evidence)
