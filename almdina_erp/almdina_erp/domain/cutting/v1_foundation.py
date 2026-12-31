"""Experimental, request-local cooperation. Not wired into production dispatch."""
from copy import deepcopy
from collections import Counter
from .search_trace import candidate as observe_candidate, observe_search, trace_event, trace_enabled, worker_trace
from .unified_geometry import Constraints, make_part
from .glass_opening_nesting import (
    finished_part_geometry_cm, is_undrawn_special, material_outline_cm, raw_special_reservation_cm,
)
from .evaluation import validate_plan, placement_permission_errors
from .dxf_geometry import polygon_area
from .optimizer import enrich_plan_metrics, _free_rectangles_for_sheet
from .registry import METHOD_CONFIGS
from .primitives import make_placed_piece, orientations_for
from .guillotine_proof import is_guillotine
from .checkpoint_geometry import special_errors
from .plan_portfolio import manufacturing_export_rejection, geometry_signature, retain_diverse_finals
from dataclasses import dataclass
from hashlib import sha256
import json
import math
import time
from typing import Callable, Iterable, Protocol


@dataclass(frozen=True)
class ProblemContext:
    payload: str

    @classmethod
    def capture(cls, pieces, constraints):
        return cls(json.dumps([pieces, constraints], sort_keys=True, allow_nan=False))

    def __post_init__(self):
        try:
            pieces, constraints = json.loads(self.payload)
            self._check(pieces, constraints)
            object.__setattr__(self, "payload", json.dumps([pieces, constraints], sort_keys=True, allow_nan=False))
        except (TypeError, KeyError, ValueError, AttributeError) as exc:
            raise ValueError("invalid context") from exc

    @staticmethod
    def _check(pieces, constraints):
        if not isinstance(pieces, list) or not pieces or not isinstance(constraints, dict):
            raise ValueError('invalid context')
        for key in ('width', 'height', 'kerf', 'trim'):
            value = constraints[key]
            if type(value) not in (int, float) or not math.isfinite(value) or value < 0 or (key in ('width','height') and value == 0):
                raise ValueError(key)
        if constraints['machine_type'] not in ('CNC Router', 'Auto', 'Panel Saw') or type(constraints['mirroring_allowed']) is not bool:
            raise ValueError('machine or permissions')
        if len(constraints['remnant']) != 3 or any(type(v) not in (int,float) or not math.isfinite(v) or v < 0 for v in constraints['remnant']):
            raise ValueError('remnant')
        for key in ('id','piece_instance_id'):
            if any(not p[key] for p in pieces) or len({p[key] for p in pieces}) != len(pieces):
                raise ValueError('identity')
        for p in pieces:
            if any(type(p[k]) not in (int,float) or not math.isfinite(p[k]) or p[k] <= 0 for k in ('width_cm','length_cm')):
                raise ValueError('piece dimensions')

    @property
    def fingerprint(self):
        return sha256(self.payload.encode()).hexdigest()

    def read(self):
        return json.loads(self.payload)


class Deadline:
    def __init__(self, seconds, *, cancelled=lambda: False):
        if not math.isfinite(seconds) or seconds < 0:
            raise ValueError('invalid budget')
        self.end = time.monotonic() + seconds
        self.cancelled = cancelled

    def remaining(self):
        return max(0., self.end - time.monotonic())

    def stopped(self):
        if self.cancelled():
            trace_event("stop", reason="cancelled", status="CANCELLED")
            return True
        if self.remaining() == 0:
            trace_event("stop", reason="deadline", status="TIMEOUT")
            return True
        return False


@dataclass(frozen=True)
class Candidate:
    serial: int
    plan: dict
    operator: str
    parents: tuple[int, ...]


class CandidateStore:
    """Mandatory existing validators plus narrow source-bound geometry admission."""
    def __init__(self, context: ProblemContext, validate=None, *, max_candidates=5,
                 max_bytes=16_000_000, rank_material=False):
        if max_candidates < 1 or max_bytes < 1:
            raise ValueError('invalid store limits')
        self.context = context
        self._validate = validate
        self._items = []
        self._serial = 0
        self._lineage = {}
        self._source_variants = None
        # Reject-only exact manufacturing/rank payload cache. All geometry,
        # identity, sheet/resource data and method remain in the key; only
        # derived free rectangles and top-level diagnostics are excluded.
        self._retained_raw = {}
        self._retained_signatures = {}
        self._retained_sizes = {}
        self.max_candidates = max_candidates
        self.max_bytes = max_bytes
        self._rank_material = rank_material

    @property
    def lineage(self):
        return dict(self._lineage)

    def snapshot(self):
        return deepcopy(tuple(self._items))

    def candidate_ids(self):
        return tuple(item.serial for item in self._items)

    def incumbent(self):
        return deepcopy(self._items[0]) if self._items else None

    def offer(self, plan, operator, parents, budget):
        def reject(reason, **evidence):
            if trace_enabled():
                observe_candidate(plan, reason, operator=operator, parents=parents, admission=True,
                                  before=self.candidate_ids(), after=self.candidate_ids(), **evidence)
            return False

        if budget.stopped():
            return reject("budget")
        if not set(parents) <= self._lineage.keys():
            return reject("invalid_parent")
        pieces, c = self.context.read()
        if not isinstance(plan, dict):
            return reject("invalid_payload")
        try:
            raw = json.dumps(dict(sheets=[{k:v for k,v in sh.items() if k != 'free_rects'}
                for sh in plan['sheets']], unplaced=plan.get('unplaced'), method_key=plan.get('method_key'),
                kerf_cm=plan.get('kerf_cm', c['kerf'])), sort_keys=True, allow_nan=False)
        except (ValueError, TypeError, KeyError, AttributeError):
            return reject("invalid_payload")
        # A previously retained exact manufacturing payload cannot improve
        # its canonical rank just by changing diagnostics or derived totals.
        # This can only REJECT a duplicate, never admit an unvalidated plan.
        if self._validate is None and raw in self._retained_raw.values():
            return reject("duplicate_payload")
        # Each gallery entry is a distinct proposal. Never publish a nested,
        # unvalidated gallery through an otherwise valid main candidate.
        copy = deepcopy({k:v for k,v in plan.items() if k not in ('smart_candidates','smart_research_candidates')})
        # Unsupported resource and shape cohorts remain quarantined.
        if any(p.get("piece_type") not in {"Regular", "L-Shaped Corner", "Clipped Corner", "Glass", "Special"} or p.get("resource_kind") != "FULL_BOARD" for p in pieces):
            return reject("unsupported_source")
        if copy.get('kerf_cm', c['kerf']) != c['kerf']:
            return reject("kerf_mismatch")
        if copy.get('unplaced') or not copy.get('sheets'):
            return reject("incomplete")
        try:
            json.dumps(copy, allow_nan=False)
            sheets = copy['sheets']
            if any(sh.get('resource_kind','FULL_BOARD') != 'FULL_BOARD' or any(sh.get(k,0) != 0 for k in ('applied_trim_width_cm','applied_trim_length_cm')) or any(sh.get(k) for k in ('stock_id','material_id')) for sh in sheets):
                return reject("invalid_resource")
            if any(not sh['pieces'] or sh['w'] != c['width'] or sh['h'] != c['height'] for sh in sheets):
                return reject("invalid_sheet")
            if len({sh['sheet_no'] for sh in sheets}) != len(sheets):
                return reject("duplicate_sheet")
            sources = {p['id']: p for p in pieces}
            for sh in sheets:
                for p in sh['pieces']:
                    src = sources[p['id']]
                    if not isinstance(p.get('display_label', ''), str) or 'piece_instance_id' not in p:
                        return reject("identity_missing", stage="source_identity",
                                      piece_instance_id=src["piece_instance_id"], sheet_no=sh["sheet_no"])
                    if any(p.get(k) != src.get(k) for k in ('material_id','stock_id')):
                        return reject("resource_mismatch", stage="source_identity",
                                      piece_instance_id=src["piece_instance_id"], sheet_no=sh["sheet_no"])
                    if any(p.get(k) != src.get(k) for k in ('piece_type','source_piece_no','copy_no','resource_kind','special_shape_geometry_json')):
                        return reject("source_mismatch", stage="source_identity",
                                      piece_instance_id=src["piece_instance_id"], sheet_no=sh["sheet_no"])
                    if any(type(p[k]) not in (int,float) or p[k] <= 0 for k in ('w','h')):
                        return reject("invalid_dimensions", stage="source_identity",
                                      piece_instance_id=src["piece_instance_id"], sheet_no=sh["sheet_no"])
        except (ValueError, TypeError, KeyError):
            return reject("malformed_sheet")
        expected = Counter((p['id'], p['piece_instance_id']) for p in pieces)
        actual = Counter((p['id'], p['piece_instance_id']) for s in copy['sheets'] for p in s['pieces'])
        if expected != actual or any(n != 1 for n in expected.values()):
            return reject("identity_mismatch")
        # Existing CNC paths retain machining and double metadata. Do not grant
        # machining/shape eligibility to Panel Saw.
        if c['machine_type'] == 'Panel Saw' and any(
            p['piece_type'] != 'Regular' or any(p.get(k) for k in (
                'extra_double','extra_liner','extra_back_groove','extra_recessed_handle_cutout'))
            for p in pieces):
            return reject("machine_constraint")
        limits = Constraints(c['width'], c['height'], c['kerf'], c['machine_type'], c['mirroring_allowed'], tuple(c['remnant']))
        # Native/Checkpoint use make_placed_piece's legacy 0/90-degree
        # representation. Unified adds explicit quarter-turn/mirror fields.
        # Both must be reconstructed from source, not from producer claims.
        if budget.stopped():
            return reject("budget")
        if self._source_variants is None:
            # Context is immutable. Reconstruct the exact source variants once
            # per store; every offered row still has to match one of them.
            self._source_variants = {}
            for piece in pieces:
                # A blank only has the native stock orientations, never a shape-nesting variant.
                variants = [] if is_undrawn_special(piece) else [v.row for v in make_part(piece, limits).variants]
                variants.extend(make_placed_piece(piece, 0, 0, o['w'], o['h'], o['rotated'])
                                for o in orientations_for(piece))
                self._source_variants[piece['id']] = variants
        variants = self._source_variants
        areas = []
        reserved_areas = []
        unfinished_stock_count = 0
        for sheet in copy['sheets']:
            if budget.stopped():
                return reject("budget")
            for row in sheet['pieces']:
                if budget.stopped():
                    return reject("budget")
                # Narrow cohort: canonical quarter-turn records only. Compare
                # all source-derived placement fields, not candidate metadata.
                if any(type(row.get(k)) not in (int,float) for k in ('x','y')):
                    return reject("invalid_coordinates", stage="source_placement",
                                  piece_instance_id=row["piece_instance_id"], sheet_no=sheet["sheet_no"])
                if any(row.get(k) for k in ('placement_outline_cm','geometry','blank_reservation_cm')):
                    return reject("unsupported_placement", stage="source_placement",
                                  piece_instance_id=row["piece_instance_id"], sheet_no=sheet["sheet_no"])
                if not any(set(row) <= set(variant) | {'glass_host_piece_id', 'display_label'} and all(row.get(k) == v for k,v in variant.items() if k not in ('x','y'))
                           for variant in variants[row['id']]):
                    return reject("source_variant_mismatch", stage="source_placement",
                                  piece_instance_id=row["piece_instance_id"], sheet_no=sheet["sheet_no"])
                geometry = finished_part_geometry_cm(row)
                if geometry is None:
                    reservation = raw_special_reservation_cm(row)
                    if reservation is None:
                        return reject("invalid_geometry", stage="source_geometry",
                                      piece_instance_id=row["piece_instance_id"], sheet_no=sheet["sheet_no"])
                    unfinished_stock_count += 1
                    reserved_areas.append(polygon_area(reservation) / 10000)
                else:
                    outline = material_outline_cm(row)
                    if outline is None:
                        return reject("invalid_geometry", stage="source_geometry",
                                      piece_instance_id=row["piece_instance_id"], sheet_no=sheet["sheet_no"])
                    holes = sum(polygon_area(h) for h in geometry.holes)
                    areas.append((polygon_area(outline) - holes) / 10000)
                    reserved_areas.append((polygon_area(geometry.outer) - holes) / 10000)
        if errors := validate_plan(copy, pieces, c['width'], c['height'], kerf_cm=c['kerf'], deadline_monotonic=budget.end):
            return reject("geometry_validation", stage="layout", error_count=len(errors))
        if c['machine_type'] == 'Panel Saw' and not is_guillotine(copy['sheets'], c['kerf']):
            return reject("guillotine_required")
        if special_errors(copy, pieces, c['kerf']):
            return reject("special_geometry", stage="stock_clearance")
        if placement_permission_errors(copy, pieces, mirroring_allowed=c['mirroring_allowed']):
            return reject("permission_rejected", stage="orientation")
        if code := manufacturing_export_rejection(copy):
            return reject("export_rejected", stage="manufacturing", code=code)
        if self._validate is not None and not self._validate(deepcopy(copy)):
            return reject("custom_validation")
        if budget.stopped():
            return reject("budget")
        for sheet in copy['sheets']:
            if budget.stopped():
                return reject("budget")
            sheet['free_rects'] = _free_rectangles_for_sheet(sheet)
        finished = sum(areas)
        reserved = sum(reserved_areas)
        # Preserve the historical envelope-demand metric even when envelopes
        # overlap in certified nesting. It is not the physical occupied area.
        used = sum(p['width_cm'] * p['length_cm'] / 10000 for p in pieces)
        total = len(copy['sheets']) * c['width'] * c['height'] / 10000
        method = copy.get('method_key')
        if method not in METHOD_CONFIGS and method != 'Optimal Search':
            return reject("unknown_method")
        complexity = METHOD_CONFIGS[method][3] if method in METHOD_CONFIGS else 50
        copy.update(used_area_m2=used, envelope_area_m2=used, finished_geometry_area_m2=finished,
                    reserved_material_area_m2=reserved, unfinished_stock_count=unfinished_stock_count,
                    total_board_area_m2=total, waste_area_m2=max(0.,total-used),
                    complexity=complexity, kerf_cm=c['kerf'])
        if budget.stopped():
            return reject("budget")
        certified = deepcopy(copy)
        copy = enrich_plan_metrics(copy, copy['method_key'], c['machine_type'], *c['remnant'],
                                   tuple(sh['free_rects'] for sh in copy['sheets']))
        # The existing enricher may change ONLY these derived ranking fields.
        # Full payload equality outside those fields proves the already
        # validated geometry, identities, permissions, unplaced set and every
        # manufacturing input are identical. Repeating the O(n²) validator on
        # that identical payload cannot add a geometric proof.
        metrics = {'industrial_metrics', 'industrial_rank', 'score'}
        if not isinstance(copy, dict) or ({k:v for k,v in copy.items() if k not in metrics}
                != {k:v for k,v in certified.items() if k not in metrics}):
            return reject("enricher_mutation")
        if budget.stopped():
            return reject("budget")
        signature = geometry_signature(copy)
        duplicate = next((item for item in self._items if self._retained_signatures[item.serial] == signature), None)
        if trace_enabled():
            observe_candidate(copy, "certified", operator=operator, parents=parents, validation="passed", admission=True)
        if duplicate is not None and tuple(duplicate.plan['industrial_rank']) <= tuple(copy['industrial_rank']):
            return reject("duplicate_rank", compared_to=duplicate.serial,
                          rank=copy["industrial_rank"], previous_rank=duplicate.plan["industrial_rank"])
        self._serial += 1
        candidate = Candidate(self._serial, copy, operator, parents)
        pool = [item for item in self._items if item is not duplicate] + [candidate]
        plans = [item.plan for item in pool]
        nominate = None
        if self._rank_material:
            from .industrial_remnants import remnant_value
            minimum = c["remnant"]
            copy["machine_type"] = c["machine_type"]
            copy["connected_remnant_key"] = remnant_value(copy, minimum)
            if all(p.get("connected_remnant_key") is not None for p in plans):
                def nominate(plan):
                    rank = tuple(plan["industrial_rank"])
                    return (rank[:3], plan["connected_remnant_key"], rank[4:])
                if trace_enabled():
                    trace_event("comparison", name="candidate_store_industrial",
                                keys=[nominate(p) for p in plans])
        ranked = [next(item for item in pool if item.plan is plan)
                  for plan in retain_diverse_finals(plans, self.max_candidates, nominate=nominate)]
        retained = []
        size = 0
        candidate_size = len(json.dumps(candidate.plan, allow_nan=False).encode())
        for item in ranked:
            size += candidate_size if item is candidate else self._retained_sizes[item.serial]
            if size > self.max_bytes or len(retained) >= self.max_candidates:
                trace_event("pruning", reason="byte_limit" if size > self.max_bytes else "candidate_limit",
                            size=size, limit=self.max_bytes, candidate_limit=self.max_candidates)
                break
            retained.append(item)
        if budget.stopped():
            return reject("budget")
        if candidate not in retained:
            return reject("portfolio_limit", rank=copy["industrial_rank"],
                          ranked=[item.serial for item in ranked], bytes=size)
        if trace_enabled():
            before_ids = self.candidate_ids()
        self._items = retained
        kept = {item.serial for item in retained}
        self._retained_raw = {serial: payload for serial, payload in self._retained_raw.items() if serial in kept}
        self._retained_signatures = {serial: payload for serial, payload in self._retained_signatures.items() if serial in kept}
        self._retained_sizes = {serial: payload for serial, payload in self._retained_sizes.items() if serial in kept}
        self._retained_signatures[candidate.serial] = signature
        self._retained_sizes[candidate.serial] = candidate_size
        # Bound auxiliary cache separately to at most 1/8 of portfolio
        # bytes (and 1 MiB); oversized entries simply use normal validation.
        if self._validate is None and sum(len(v.encode()) for v in self._retained_raw.values()) + len(raw.encode()) <= min(self.max_bytes // 8, 1_048_576):
            self._retained_raw[candidate.serial] = raw
        self._lineage[candidate.serial] = (operator, parents)
        if trace_enabled():
            observe_candidate(copy, "retained", operator=operator, parents=parents, serial=candidate.serial,
                              before=before_ids, after=self.candidate_ids(), incumbent=retained[0] is candidate,
                              ranked=[item.serial for item in ranked], validation="passed")
        return True


@dataclass(frozen=True)
class Produced:
    plan: dict
    consumed: tuple[int, ...] = ()


@dataclass(frozen=True)
class StreamingOperator:
    """Opt-in producer that publishes completed candidates before it returns."""
    run: Callable


class Operator(Protocol):
    def __call__(self, context: ProblemContext, budget: Deadline,
                 candidates: tuple[Candidate, ...]) -> Iterable[dict]: ...


def run_operators(context, budget, store, operators: Iterable[tuple[str, Operator]], *, isolated=True, allocate=None, diagnostics=None):
    """Sequential portfolio with isolated workers by default; inline is diagnostic only."""
    if store.context != context:
        raise ValueError('context mismatch')
    trace = []
    for index, entry in enumerate(operators):
        name, operator = entry[:2]
        consumes = entry[2] if len(entry) == 3 else True
        if budget.stopped():
            trace_event("stop", reason="outer_budget", operator=name)
            break
        phase = budget if allocate is None else Deadline(min(budget.remaining(), allocate(index, budget)), cancelled=budget.cancelled)
        phase.end = min(phase.end, budget.end)
        start = time.monotonic()
        if trace_enabled():
            trace_event("operator_start", operator=name, allocation_sec=max(0., phase.end-start),
                        remaining_sec=budget.remaining(), inputs=store.candidate_ids() if consumes else (),
                        isolated=isolated)
        # Do not copy the full portfolio for an already exhausted phase.
        if phase.stopped():
            trace.append(dict(operator=name, inputs=(), offered_ids=store.candidate_ids() if consumes else (), outcomes=[], accepted=0, rejected=0, elapsed=0., context=context.fingerprint, error=None, allocation=0., skipped="no_operator_budget"))
            trace_event("operator_end", operator=name, status="SKIPPED", reason="no_operator_budget")
            continue
        inputs = store.snapshot() if consumes else ()
        parents = tuple(item.serial for item in inputs)
        if phase.stopped():
            trace.append(dict(operator=name, inputs=(), offered_ids=parents, outcomes=[], accepted=0, rejected=0, elapsed=time.monotonic()-start, context=context.fingerprint, error=None, allocation=max(0.,phase.end-start), skipped="snapshot_consumed_budget"))
            trace_event("operator_end", operator=name, status="SKIPPED", reason="snapshot_consumed_budget")
            continue
        accepted = rejected = 0
        consumed = set()
        outcomes = []
        error = None
        def accept(plan):
            nonlocal accepted, rejected
            if budget.stopped():
                return
            actual = plan.consumed if isinstance(plan, Produced) else ()
            payload = plan.plan if isinstance(plan, Produced) else plan
            valid_parents = set(actual) <= set(parents)
            if valid_parents:
                consumed.update(actual)
            if not valid_parents:
                observe_candidate(payload, "invalid_parent", operator=name, parents=actual)
            ok = valid_parents and store.offer(payload, name, actual, budget)
            outcomes.append(dict(consumed_ids=actual, accepted=ok, at=time.monotonic()-start))
            if ok:
                accepted += 1
            else:
                rejected += 1
        try:
            if not isolated and isinstance(operator, StreamingOperator):
                operator.run(context, phase, inputs, accept)
            else:
                results = _isolated_results(operator, context, phase, inputs, diagnostics) if isolated else operator(context, phase, inputs)
                for plan in results:
                    if budget.stopped():
                        break
                    accept(plan)
        except Exception as exc:
            error = type(exc).__name__
        if trace_enabled():
            status = "TIMEOUT" if error == "Timeout" else "FAILED" if error else "COMPLETED"
            trace_event("operator_end", operator=name, status=status, error=error, accepted=accepted,
                        rejected=rejected, elapsed_ms=(time.monotonic()-start)*1000,
                        remaining_sec=phase.remaining(), consumed=sorted(consumed))
        trace.append(dict(operator=name, inputs=tuple(sorted(consumed)), offered_ids=parents, outcomes=outcomes, accepted=accepted,
                          rejected=rejected, elapsed=time.monotonic()-start,
                          context=context.fingerprint, error=error, allocation=max(0, phase.end-start)))
    return trace


class Timeout(Exception):
    pass

def _receive_worker_frame(receiver, budget, *, max_bytes=64_000_000):
    """Deadline-aware read of the POSIX multiprocessing Connection frame.

    Connection.poll() only proves that some bytes are ready. recv() may block
    indefinitely after a partial header/body. Read the same wire format in
    bounded chunks; unpickle only a complete frame from our own worker.
    """
    import os, pickle, select, struct
    fd = receiver.fileno()
    os.set_blocking(fd, False)

    def read_exact(size):
        data = bytearray()
        while len(data) < size:
            if budget.stopped():
                raise Timeout()
            if not select.select([fd], [], [], min(.01, budget.remaining()))[0]:
                continue
            try:
                chunk = os.read(fd, min(65536, size-len(data)))
            except BlockingIOError:
                continue
            if not chunk:
                raise EOFError('incomplete worker frame')
            data.extend(chunk)
        return data

    length = struct.unpack('!i', read_exact(4))[0]
    if length == -1:  # multiprocessing large-message header
        length = struct.unpack('!Q', read_exact(8))[0]
    if not 0 < length <= max_bytes:
        raise ValueError('invalid worker frame size')
    data = read_exact(length)
    if budget.stopped():
        raise Timeout()
    return pickle.loads(data)


def _isolated_results(operator, context, budget, inputs, diagnostics=None):
    # Linux research runner only. Parent owns admission and incumbent.
    import multiprocessing as mp
    import os, signal
    receiver, sender = mp.get_context('fork').Pipe(False)
    child = worker_trace()
    def work():
        receiver.close()
        os.setsid()
        def terminate(signum, frame):
            raise SystemExit(128 + signum)
        signal.signal(signal.SIGTERM, terminate)
        try:
            def publish(result):
                if not budget.stopped():
                    sender.send(('result', (result, diagnostics)))
            with observe_search(child):
                if isinstance(operator, StreamingOperator):
                    operator.run(context, budget, inputs, publish)
                else:
                    for result in operator(context, budget, inputs):
                        publish(result)
            sender.send(('done', diagnostics))
        except (BrokenPipeError, EOFError):
            pass
        except Exception as exc:
            try:
                sender.send(('error', type(exc).__name__))
            except (BrokenPipeError, EOFError):
                pass
        finally:
            sender.close()
            if child is not None:
                try:
                    child.finish_worker()
                except Exception:
                    pass  # The parent records a missing completion marker.
    proc = mp.get_context('fork').Process(target=work)
    proc.start(); sender.close()
    try:
        while not budget.stopped():
            if receiver.poll(min(.01, budget.remaining())):
                kind, value = _receive_worker_frame(receiver, budget)
                if kind == 'done':
                    if diagnostics is not None and value is not None: diagnostics.update(value)
                    return
                if kind == 'error':
                    trace_event("worker_error", error=value)
                    raise RuntimeError(value)
                result, partial_details = value
                if diagnostics is not None and partial_details is not None:
                    diagnostics.update(partial_details)
                yield result
        raise Timeout()
    finally:
        receiver.close()
        if proc.is_alive():
            proc.terminate()
            proc.join(.015)
        if proc.is_alive():
            try: os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError: proc.kill()
        proc.join(.025)
        if child is not None:
            trace_event("worker_batch", child=child)
