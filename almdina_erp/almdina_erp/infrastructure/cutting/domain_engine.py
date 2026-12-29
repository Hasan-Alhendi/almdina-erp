from __future__ import annotations

import math
import time
from typing import Any

from . import checkpoint_engine, unified_engine
from almdina_erp.almdina_erp.domain.cutting.abc_search import ABCSearchPolicy
from almdina_erp.almdina_erp.domain.cutting.calculation_control import check_cancelled

from almdina_erp.almdina_erp.domain.cutting import (
    expand_piece_groups,
    optimize_plan,
    validate_plan,
)
from almdina_erp.almdina_erp.domain.cutting.catalog import require_engine_mode
from almdina_erp.almdina_erp.domain.cutting.unified_nesting import Constraints, eligible as unified_eligible


from ...domain.cutting.search_trace import trace_event, traced


class DomainCuttingEngineAdapter:
    """Adapt the pure cutting Domain to the Application cutting engine port."""

    def expand_pieces(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return expand_piece_groups(rows)

    @traced("domain_engine")
    def optimize(
        self,
        pieces: list[dict[str, Any]],
        board_width_cm: float,
        board_length_cm: float,
        kerf_cm: float,
        *,
        selected_mode: str,
        machine_type: str,
        time_limit_sec: float,
        exact_piece_limit: int,
        min_remnant_width_cm: float,
        min_remnant_length_cm: float,
        min_remnant_area_m2: float,
        mirroring_allowed: bool = False,
        seed_plans: tuple[dict[str, Any], ...] = (),
        search_round: int = 0,
        research_abc: ABCSearchPolicy | None = None,
    ) -> dict[str, Any]:
        check_cancelled()
        selected_mode = require_engine_mode(selected_mode)
        experimental_enabled = checkpoint_engine.enabled()
        experimental_status = "skipped_ineligible"
        if experimental_enabled and checkpoint_engine.eligible(
            pieces, machine_type, selected_mode, time_limit_sec, mirroring_allowed,
            seed_plans, search_round, research_abc,
        ):
            started = time.monotonic()
            candidate = checkpoint_engine.try_optimize(
                pieces, board_width_cm, board_length_cm, kerf_cm, time_limit_sec,
                (min_remnant_width_cm, min_remnant_length_cm, min_remnant_area_m2),
                machine_type, exact_piece_limit,
            )
            if candidate is not None:
                trace_event("selection", name="checkpoint122")
                return candidate
            experimental_status = "fallback"
            time_limit_sec = max(0.0, time_limit_sec - (time.monotonic() - started))

        def run_native(budget):
            return optimize_plan(
                pieces, board_width_cm, board_length_cm, kerf_cm,
                selected_mode=selected_mode, machine_type=machine_type, time_limit_sec=budget,
                exact_piece_limit=exact_piece_limit, min_remnant_width_cm=min_remnant_width_cm,
                min_remnant_length_cm=min_remnant_length_cm, min_remnant_area_m2=min_remnant_area_m2,
                mirroring_allowed=mirroring_allowed, seed_plans=seed_plans, search_round=search_round,
                **({'research_abc': research_abc} if research_abc is not None else {}),
            )

        if (unified_engine.enabled() and selected_mode == 'Smart Search' and math.isfinite(time_limit_sec)
                and time_limit_sec >= 1 and not seed_plans and not search_round and research_abc is None):
            limits = Constraints(
                board_width_cm, board_length_cm, kerf_cm, machine_type, mirroring_allowed,
                (min_remnant_width_cm, min_remnant_length_cm, min_remnant_area_m2),
            )
            if unified_eligible(pieces, limits):
                trace_event("selection", name="unified")
                plan = unified_engine.optimize(pieces, limits, time_limit_sec, run_native,
                                               exact_piece_limit=exact_piece_limit)
                plan['kerf_cm'] = limits.kerf
                return plan
        trace_event("selection", name="native", checkpoint_status=experimental_status)
        plan = run_native(time_limit_sec)
        if experimental_enabled and selected_mode == "Smart Search":
            plan["smart_search"] = dict(plan.get("smart_search") or {})
            plan["smart_search"]["experiment_engine_status"] = experimental_status
        plan["kerf_cm"] = max(0.0, float(kerf_cm or 0))
        return plan

    def validate(
        self,
        plan: dict[str, Any],
        pieces: list[dict[str, Any]],
        board_width_cm: float,
        board_length_cm: float,
    ) -> list[str]:
        errors = validate_plan(
            plan,
            pieces,
            board_width_cm,
            board_length_cm,
            kerf_cm=max(0.0, float(plan.get("kerf_cm") or 0)),
        )
        if plan.get("method_label") == "MASAR Checkpoint 122":
            errors.extend(checkpoint_engine.corner_errors(plan, pieces))
            errors.extend(checkpoint_engine.special_errors(plan, pieces, max(0.0, float(plan.get("kerf_cm") or 0))))
            errors.extend(checkpoint_engine.glass_errors(plan, pieces, max(0.0, float(plan.get("kerf_cm") or 0))))
            rejection = checkpoint_engine.manufacturing_export_rejection(plan)
            if rejection:
                errors.append(f"Experimental manufacturing rejection: {rejection}")
        if (plan.get("method_label") == "MASAR Checkpoint 122"
                and str(plan.get("method_key") or "").startswith("Guillotine")
                and not checkpoint_engine.is_guillotine(
                    plan.get("sheets") or [], max(0.0, float(plan.get("kerf_cm") or 0)))):
            errors.append("Experimental Panel Saw plan is not guillotine separable.")
        return errors

    def solve_pattern_master(self, columns, demand, max_boards, *, deadline, hint=()):
        from .pattern_solver import solve_pattern_master
        return solve_pattern_master(columns,demand,max_boards,deadline=deadline,hint=hint)

    def solve_shelf_master(self,*args,**kwargs):
        from .pattern_solver import solve_shelf_master
        return solve_shelf_master(*args,**kwargs)


domain_cutting_engine = DomainCuttingEngineAdapter()


__all__ = ["DomainCuttingEngineAdapter", "domain_cutting_engine"]
