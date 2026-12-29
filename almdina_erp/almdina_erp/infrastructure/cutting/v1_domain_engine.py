"""Explicit QA adapter for the V1 engine. Never installed as the default port."""
from copy import deepcopy
from dataclasses import asdict
import time

from ...domain.cutting.search_trace import trace_enabled, trace_event
from .domain_engine import DomainCuttingEngineAdapter
from ...domain.cutting.catalog import require_engine_mode
from ...domain.cutting.v1_foundation import ProblemContext
from ...domain.cutting.v1_search import search
from .unified_engine import pack_envelopes


class V1DomainCuttingEngineAdapter(DomainCuttingEngineAdapter):
    pack_envelopes = staticmethod(pack_envelopes)

    def optimize(self, pieces, board_width_cm, board_length_cm, kerf_cm, *,
                 selected_mode, machine_type, time_limit_sec, exact_piece_limit,
                 min_remnant_width_cm, min_remnant_length_cm, min_remnant_area_m2,
                 mirroring_allowed=False, seed_plans=(), search_round=0, research_abc=None):
        # Application already applies physical trim before calling the port.
        context = ProblemContext.capture(pieces, dict(width=board_width_cm,
            height=board_length_cm,kerf=kerf_cm,trim=0, machine_type=machine_type,
            mirroring_allowed=mirroring_allowed,mode=require_engine_mode(selected_mode),
            remnant=(min_remnant_width_cm,min_remnant_length_cm,min_remnant_area_m2),
            exact_piece_limit=exact_piece_limit,seed_plans=seed_plans,search_round=search_round,
            research_abc=asdict(research_abc) if research_abc is not None else None))
        if trace_enabled():
            started = time.monotonic()
            try:
                candidates, trace, details = search(context, time_limit_sec)
            finally:
                trace_event("engine_timing", elapsed_ms=(time.monotonic()-started)*1000)
        else:
            candidates, trace, details = search(context, time_limit_sec)
        if not candidates:
            raise RuntimeError('V1 did not certify a candidate within the requested budget')
        result=deepcopy(candidates[0].plan)
        result['smart_candidates']=[deepcopy(c.plan) for c in candidates]
        if details.get('native_research_candidates'):
            result['smart_research_candidates']=deepcopy(details['native_research_candidates'])
        result['smart_search']=dict(result.get('smart_search') or {},experiment_engine='unified_v1',
                                    experiment_engine_status='accepted')
        return result
