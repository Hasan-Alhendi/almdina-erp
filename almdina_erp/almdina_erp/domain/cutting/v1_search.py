"""Opt-in search over a single request-local store; no application dispatch."""
from .search_trace import trace_event, trace_enabled, traced, candidate as record_candidate
from .v1_foundation import CandidateStore, Deadline, Produced, StreamingOperator, run_operators
from .abc_search import ABCSearchPolicy
from .plan_search import regular_board_floor_proven
from .optimizer import optimize_plan, AUTO_FAST, SMART_SEARCH, auto_fast
from .system_layout_refinement import refine_system_layout
from .pattern_layout_search import refine_pattern_layout
from .nesting_consolidation import consolidate_nested_boards
from .joint_nesting import JointSearchOptions, has_joint_sources, joint_input_signature, joint_nesting_candidates
from functools import partial
from .unified_nesting import Constraints, eligible as geometry_eligible, search as geometry_search
from .same_count_layout_search import OPERATORS, FixedBoardSearchPolicy, improve_fixed_board_layout
from ..v1_ports import load_ports
from .checkpoint_geometry import corner_errors, special_errors, glass_errors
from .plan_portfolio import geometry_signature, manufacturing_export_rejection

ports = load_ports()
checkpoint_engine = ports.checkpoint


@traced("search")
def search(context, seconds, *, cancelled=lambda: False, cooperative=True, initial_plans=(), isolated=True):
    # Reserve a bounded tail for final snapshot/worker teardown. This is
    # inside the caller's budget, not an extension of the legacy policy.
    budget=Deadline(seconds,cancelled=cancelled)
    budget.end -= min(.05,.05*seconds)
    pieces,c=context.read()
    if trace_enabled():
        trace_event("problem", pieces=pieces, settings={k:v for k,v in c.items() if k != "seed_plans"},
                    budget_sec=seconds, seed_count=len(initial_plans)+len(c.get("seed_plans", ())))
    if isinstance(c.get("research_abc"), dict):
        c["research_abc"] = ABCSearchPolicy(**c["research_abc"])
    regular=all(p['piece_type']=='Regular' for p in pieces)
    store=CandidateStore(context, rank_material=not regular and c.get('mode') == SMART_SEARCH)
    details={}
    supplied_seeds = tuple(c.get('seed_plans', ()))
    for plan in (*initial_plans, *supplied_seeds):
        if not store.offer(plan,"trusted_seed",(),budget):
            # A valid duplicate must not invalidate continuation, but all
            # submitted seeds still pass the source-bound gate independently.
            check = CandidateStore(context, max_candidates=1)
            if not check.offer(plan,"trusted_seed",(),budget):
                raise ValueError("invalid initial plan")
    admitted_seeds = tuple(item.plan for item in store.snapshot())
    limits=Constraints(c['width'],c['height'],c['kerf'],c['machine_type'],c['mirroring_allowed'],tuple(c['remnant']))
    mode=c.get('mode',AUTO_FAST); seeds=admitted_seeds; round_no=c.get('search_round',0)
    joint_eligible = mode == SMART_SEARCH and has_joint_sources(pieces, limits.machine)
    metrics=dict(zip(('min_remnant_width_cm','min_remnant_length_cm','min_remnant_area_m2'),c['remnant']))
    def checkpoint(ctx,b,inputs):
        allocation=details.get('checkpoint_allocation',b.remaining())
        # This producer serializes rotations only. Offer its unmirrored subset
        # while the original order permission still governs Geometry and admission.
        if not checkpoint_engine.eligible(pieces,c['machine_type'],mode,allocation,False,supplied_seeds,round_no,c.get('research_abc')):
            trace_event("eligibility", operator="checkpoint122", status="INELIGIBLE",
                        reason="checkpoint_eligible_false", allocation_sec=allocation)
            details['checkpoint_status']='ineligible'; return
        details['checkpoint_status']='started'
        trace_event("eligibility", operator="checkpoint122", status="COMPLETED", allocation_sec=allocation,
                    order_mirroring_allowed=c["mirroring_allowed"], worker_mirroring=False)
        # Leave time in the existing phase to map and verify large worker
        # results before the isolated producer is stopped.
        certification_reserve = min(allocation * .25, max(0, len(pieces) - 64) * .008)
        if certification_reserve:
            trace_event("budget", name="checkpoint_certification", reserved_sec=certification_reserve * .7)
        p=checkpoint_engine.try_optimize(pieces,c['width'],c['height'],c['kerf'],
            allocation-certification_reserve,c['remnant'],c['machine_type'],c.get('exact_piece_limit',5),True)
        details['checkpoint_status']='completed' if p else 'no_candidate'
        if p:
            details['checkpoint_settings'] = p.get('smart_search', {}).get('experiment_settings', {})
        if p:
            for candidate in (p, *p.get('smart_candidates', ())):
                if not (corner_errors(candidate,pieces)+special_errors(candidate,pieces,c['kerf'])+glass_errors(candidate,pieces,c['kerf'])) and not manufacturing_export_rejection(candidate):
                    yield candidate
                else:
                    record_candidate(candidate, "checkpoint_manufacturing_gate")
    def native(ctx,b,inputs,emit):
        # Publish the existing bounded Auto seed before a potentially long Smart pass.
        # A fresh Native pass is not Continue Search. On a certified regular
        # board floor, preserve its original quality-search trajectory rather
        # than substituting a Checkpoint plan as its Auto seed.
        independent_quality = (regular and mode == SMART_SEARCH and not seeds and not round_no
            and c.get('research_abc') is None and inputs
            and regular_board_floor_proven(inputs[0].plan, pieces, c['width'], c['height']))
        warm = () if independent_quality else (tuple(p.plan for p in inputs) if mode == SMART_SEARCH and inputs else seeds)
        details['native_independent_quality'] = bool(independent_quality)
        if trace_enabled():
            reason = ("certified_regular_board_floor" if independent_quality else
                      "shared_portfolio" if mode == SMART_SEARCH and inputs else
                      "trusted_seeds" if seeds else "no_eligible_seed")
            trace_event("selection", name="native", independent_quality=bool(independent_quality),
                        warm_count=len(warm), mode=mode, reason=reason,
                        seed_candidate_ids=[item.serial for item in inputs[:5]] if reason == "shared_portfolio" else [])

        if mode == SMART_SEARCH and not joint_eligible and not warm and not independent_quality and not round_no and c.get("research_abc") is None:
            best_raw = None
            def raw_candidate(candidate):
                nonlocal best_raw
                rank = tuple(candidate['industrial_rank'])
                if best_raw is None or rank < best_raw:
                    best_raw = rank
                    emit(candidate)
            seed = auto_fast(pieces,c["width"],c["height"],c["kerf"],c["machine_type"],deadline_monotonic=b.end-.05,candidate_callback=raw_candidate,**metrics)
            emit(seed)
            if b.stopped(): return
            # Only reuse a seed admitted by the same source-bound gate.
            check = CandidateStore(ctx)
            if check.offer(seed, "auto_seed", (), b):
                warm = (check.snapshot()[0].plan,)
        # Existing Native raw packings are complete proposals, but its own
        # batch/finishing policy may not publish them before the deadline.
        # Stream improving raw proposals to the mandatory independent gate.
        # No raw producer claim bypasses CandidateStore validation.
        best_raw_rank = tuple(inputs[0].plan['industrial_rank']) if inputs else None
        def observe_raw(candidate):
            nonlocal best_raw_rank
            rank=tuple(candidate['industrial_rank'])
            if best_raw_rank is None or rank < best_raw_rank:
                best_raw_rank=rank
                details['native_raw_proposals']=details.get('native_raw_proposals',0)+1
                emit(dict(candidate,v1_native_stage='raw_portfolio'))
        joint_options = {}
        if joint_eligible:
            joint_options['joint_search'] = JointSearchOptions(seconds, details.setdefault('joint_attempts', []))
        raw_callback = observe_raw if mode == SMART_SEARCH and (regular or joint_eligible) and c.get('research_abc') is None else None
        result = optimize_plan(
            pieces, c['width'], c['height'], c['kerf'], machine_type=c['machine_type'],
            selected_mode=mode, time_limit_sec=b.remaining(), exact_piece_limit=c.get('exact_piece_limit', 5),
            seed_plans=warm[:5], search_round=round_no, mirroring_allowed=c['mirroring_allowed'],
            research_abc=c.get('research_abc'), final_candidate_callback=emit,
            **({'raw_candidate_callback': raw_callback} if raw_callback is not None else {}),
            **({'prioritize_deterministic_orders': True} if independent_quality else {}),
            **joint_options, **metrics,
        )
        if result is not None:
            emit(result)
            # Preserve Native's existing final gallery, not only its winner.
            # All entries are independently certified by the parent store.
            for candidate in result.get('smart_candidates', ()):
                emit(candidate)
            # ABC nominees remain research-only, as in the original engine.
            if c.get('research_abc') is not None:
                research_store = CandidateStore(ctx)
                for candidate in result.get('smart_research_candidates', ()):
                    research_store.offer(candidate,'native_research',(),b)
                details['native_research_candidates'] = [item.plan for item in research_store.snapshot()]
    def geometry(ctx,b,inputs,emit):
        portfolio_packer = None
        if checkpoint_engine.worker_available():
            portfolio_packer = partial(
                ports.pack_checkpoint_portfolio, exact_piece_limit=c.get('exact_piece_limit', 5),
                include_stage_candidates=True, observe=details.setdefault('worker', []).append,
            )
        else:
            trace_event("eligibility", name="checkpoint_portfolio", status="INELIGIBLE",
                        reason="helpers_missing")
        plans, details['geometry'] = geometry_search(
            pieces, limits, b.end, seeds=tuple(p.plan for p in inputs),
            rectangle_packer=ports.pack_envelopes, portfolio_packer=portfolio_packer, final_candidate_callback=emit,
        )
        # The existing search does not expose per-output causal lineage.
        # Seeds may influence search, but do not claim a specific parent.
        for plan in plans:
            emit(plan)
    def alns(ctx,b,inputs):
        if not inputs:
            trace_event("stop", reason="no_inputs")
            return
        policy = FixedBoardSearchPolicy(
            operators=OPERATORS if regular else ("transfer", "owner_repack", "concentrate", *OPERATORS),
            pinned_shapes=not regular, allow_fewer_boards=True, industrial_remnants=not regular,
        )
        for i,parent in enumerate(inputs):
            if b.stopped(): break
            end=min(b.end, __import__('time').monotonic()+b.remaining()/(len(inputs)-i))
            plans,info=improve_fixed_board_layout(parent.plan,pieces,c['width'],c['height'],c['kerf'],
                deadline=end,policy=policy,machine_type=c['machine_type'],metric_kwargs=metrics,
                cancelled=b.cancelled,mirroring_allowed=c['mirroring_allowed'])
            details.setdefault('alns_parents',[]).append(dict(parent=parent.serial,trace=info))
            details['alns']=info
            yield from (Produced(p,(parent.serial,)) for p in plans)
    def joint_nesting(ctx, b, inputs):
        if not inputs or len(inputs[0].plan["sheets"]) == 1:
            return
        incumbent = inputs[0]
        signature = geometry_signature(incumbent.plan)
        baseline = next((candidate for candidate in inputs if candidate.operator == "geometry"
                         and geometry_signature(candidate.plan) != signature
                         and joint_input_signature(candidate.plan, incumbent.plan)
                         not in details.get('joint_attempts', ())), None)
        if baseline is None or b.stopped():
            return
        plans, diagnostics = joint_nesting_candidates(
            baseline.plan, incumbent.plan, pieces, c['width'], c['height'], c['kerf'],
            machine_type=limits.machine, mirroring_allowed=limits.mirror,
            deadline=b.end, metric_kwargs=metrics,
        )
        details['joint_nesting'] = diagnostics
        yield from (Produced(plan, (baseline.serial, incumbent.serial)) for plan in plans)
    operators=[]
    if joint_eligible:
        operators.append(('native', StreamingOperator(native), cooperative))
    if not regular and geometry_eligible(pieces,limits): operators.append(('geometry',StreamingOperator(geometry),cooperative))
    operators.append(('checkpoint122',checkpoint,False))
    if not joint_eligible:
        operators.append(('native',StreamingOperator(native),cooperative))
    if regular and geometry_eligible(pieces,limits): operators.append(('geometry',StreamingOperator(geometry),cooperative))
    def consolidation(ctx,b,inputs):
        if not inputs:
            trace_event("stop", reason="no_inputs")
            return
        parent=inputs[0]
        result=consolidate_nested_boards(parent.plan,pieces,limits.width,limits.height,limits.kerf,machine_type=limits.machine,mirroring_allowed=limits.mirror,deadline=b.end)
        yield Produced(result,(parent.serial,))
    if geometry_eligible(pieces,limits): operators.append(('consolidation',consolidation,True))
    if joint_eligible:
        operators.append(('joint_nesting', joint_nesting, True))
    operators.append(('alns',alns,True))
    def system(ctx,b,inputs):
        if not inputs:
            trace_event("stop", reason="no_inputs")
            return
        for i,parent in enumerate(inputs):
            if b.stopped(): break
            end=min(b.end, __import__('time').monotonic()+b.remaining()/(len(inputs)-i))
            plans,_=refine_system_layout(parent.plan,pieces,limits.width,limits.height,limits.kerf,deadline=end,machine_type=limits.machine,mirroring_allowed=limits.mirror,metric_kwargs=metrics)
            yield from (Produced(p,(parent.serial,)) for p in plans)
    def pattern(ctx,b,inputs):
        if not inputs:
            trace_event("stop", reason="no_inputs")
            return
        parent=inputs[0]
        plans,_=refine_pattern_layout(parent.plan,tuple(p.plan for p in inputs),pieces,limits.width,limits.height,limits.kerf,deadline=b.end,machine_type=limits.machine,mirroring_allowed=limits.mirror,metric_kwargs=metrics,solver=ports.solve_pattern_master,row_solver=ports.solve_shelf_master)
        # Pool search can generate independent patterns; no per-output attribution.
        yield from plans
    if limits.machine in ('Auto','CNC Router'):
        operators.append(('system_refinement',system,True))
        if all(p['piece_type'] in ('Regular','L-Shaped Corner','Clipped Corner') for p in pieces):
            operators.append(('pattern_search',pattern,True))
    if trace_enabled():
        scheduled = [item[0] for item in operators]
        excluded = {
            "geometry": "geometry_eligibility",
            "consolidation": "geometry_eligibility",
            "system_refinement": "machine_ineligible",
            "pattern_search": ("machine_ineligible" if limits.machine not in ("Auto", "CNC Router")
                               else "shape_cohort_ineligible"),
        }
        trace_event("schedule", operators=scheduled, regular=regular, machine=limits.machine,
                    piece_types=sorted({p["piece_type"] for p in pieces}), cooperative=cooperative,
                    exclusions={name: reason for name, reason in excluded.items() if name not in scheduled})
    # Retain the original Checkpoint policy budget (.7 worker + fallback).
    # Do not grant the isolated process the whole remaining horizon: a stuck
    # worker must not consume Native's opportunity. Geometry gets a bounded
    # initial opportunity; streaming preserves its first completed finals.
    # These outer allocations remain experimental, not parity-certified.
    def allocate(i,b):
        available=max(0.,b.remaining()-.05)
        # Joint sources need a raw Native seed and time to finish it. Give
        # Native the first slice and let Geometry use half of what remains.
        # Both run inside the original deadline and leave time for the tail.
        if joint_eligible and operators[i][0] == 'native':
            return available * .75
        if joint_eligible and operators[i][0] == 'geometry':
            return available * .5
        if operators[i][0] == 'joint_nesting':
            return min(1.5, seconds * .2, available / (len(operators) - i))
        if operators[i][0]=='checkpoint122':
            details['checkpoint_allocation']=available
            return min(available, .7*available+min(.25,.1*available))
        if operators[i][0]=='geometry' and not store.candidate_ids():
            return min(available,max(1.5,.3*available))
        if operators[i][0]=='native':
            incumbent=store.incumbent()
            if not incumbent: return available
            if regular and mode==SMART_SEARCH and not seeds and not round_no and c.get('research_abc') is None and regular_board_floor_proven(incumbent.plan,pieces,c['width'],c['height']):
                return max(0.,available-min(.3,.15*available))
        return max(0., b.remaining()-.05)/max(1,len(operators)-i-(2 if regular else 1)) if operators[i][0] in ('native','geometry') else max(0., b.remaining()-.05)/max(1,len(operators)-i)
    trace=run_operators(context,budget,store,operators,isolated=isolated,allocate=allocate,diagnostics=details)
    if trace_enabled():
        trace_event("portfolio", retained=store.candidate_ids(), remaining_sec=budget.remaining(),
                    reason="schedule_drained" if len(trace) == len(operators) else "schedule_interrupted")
    return store.snapshot(),trace,details
