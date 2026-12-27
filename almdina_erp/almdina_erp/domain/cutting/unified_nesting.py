"""Joint material placement and bounded repacking for experimental CNC plans."""
from __future__ import annotations

from collections import Counter
from copy import deepcopy
from collections.abc import Callable
from .search_trace import trace_event, trace_enabled, position, candidate as record_candidate, traced, span
from dataclasses import dataclass
from functools import partial
import math
import random
import time

from .evaluation import evaluate_plan, placement_permission_errors, validate_plan
from .machining_overlay import MACHINING_ADDONS
from .optimizer import _free_rectangles_for_sheet, enrich_plan_metrics
from .plan_portfolio import geometry_signature, manufacturing_export_rejection
from .primitives import create_sheet
from .unified_groups import Envelope, cavity_partition, fill_partition, pair_partitions, single_partition
from .unified_material_packing import (
    FreeBoard, RectangleResidual, _allocate_restricted_guests, construct as construct_material, construct_groups,
)
from .unified_geometry import (
    CORNER_TYPES, EPS, SHAPE_TYPES, Constraints, Placement, contact_offsets, make_part,
    opening_bounds, prove_placement,
)

METHOD = 'MASAR Unified'
_PACKING_METHOD = 'MaxRects Best Short Side'


@dataclass(frozen=True, slots=True)
class Board:
    pieces: tuple[Placement, ...] = ()
    right: float = 0.
    bottom: float = 0.

    def append(self, placement):
        return Board((*self.pieces, placement), max(self.right, placement.right),
                     max(self.bottom, placement.bottom))


def eligible(pieces, limits):
    return (limits.machine in {'Auto', 'CNC Router'} and bool(pieces)
            and all(math.isfinite(v) and v > 0 for v in (limits.width, limits.height))
            and math.isfinite(limits.kerf) and limits.kerf >= 0
            and any(p['piece_type'] in SHAPE_TYPES for p in pieces)
            and all(p['piece_type'] in SHAPE_TYPES | {'Regular'} and not p.get('extra_double')
                    and p.get('resource_kind', 'FULL_BOARD') == 'FULL_BOARD'
                    for p in pieces))


def _axes(start, end, span, gap):
    return (start, end - span, start - span - gap, end + gap)


def _spots(orientation, board, limits, contact, axis_bias):
    width = limits.width - orientation.width
    height = limits.height - orientation.height
    gap = limits.kerf
    xs, ys = {0., width}, {0., height}
    extra = set()
    for fixed in board.pieces:
        xs.update(_axes(fixed.x, fixed.right, orientation.width, gap))
        ys.update(_axes(fixed.y, fixed.bottom, orientation.height, gap))
        opening = opening_bounds(fixed, max(gap, 1e-6))
        if opening:
            x, y, right, bottom = opening
            xs.update((x, right - orientation.width))
            ys.update((y, bottom - orientation.height))
        if contact and (len(fixed.orientation.outer) > 4 or len(orientation.outer) > 4):
            extra.update((fixed.x + x, fixed.y + y)
                         for x, y in contact_offsets(fixed.orientation.outer, orientation.outer, gap))

    def priority(point):
        x, y = point
        right, bottom = max(board.right, x + orientation.width), max(board.bottom, y + orientation.height)
        return right * bottom, (right, bottom) if axis_bias else (bottom, right), x + y, y, x

    xs = {min(width, max(0., round(x, 9))) for x in xs if -EPS <= x <= width + EPS}
    ys = {min(height, max(0., round(y, 9))) for y in ys if -EPS <= y <= height + EPS}
    positions = {(x, y) for x in xs for y in ys}
    positions.update((max(0., x), max(0., y)) for x, y in extra if -EPS <= x <= width + EPS and -EPS <= y <= height + EPS)
    return sorted(positions, key=priority)


def _placements(part, board, limits, contact, axis_bias, deadline, stats, sheet_no=None):
    found = []
    for orientation in part.variants:
        count = 0
        generated = _spots(orientation, board, limits, contact, axis_bias)
        if trace_enabled():
            trace_event("positions", piece_instance_id=orientation.row.get("piece_instance_id"),
                        sheet_no=sheet_no, generated=len(generated), limit=96, unexamined=max(0, len(generated)-96))
        for index, (x, y) in enumerate(generated[:96]):
            if time.monotonic() >= deadline:
                trace_event("stop", reason="deadline", unexamined=min(len(generated),96)-index)
                return found
            stats['tested'] += 1
            placement = prove_placement(orientation, x, y, board.pieces, limits.kerf)
            if placement is None or (placement.host is not None and any(
                    orientation.row.get(addon.enabled_field) for addon in MACHINING_ADDONS)):
                position(orientation.row, x, y, "placement_failed" if placement is None else "guest_addon", sheet_no=sheet_no)
                stats['rejected'] += 1
                continue
            position(orientation.row, x, y, "feasible", group=placement.host, depth=placement.depth, sheet_no=sheet_no)
            stats['feasible'] += 1
            found.append(board.append(placement))
            count += 1
            if count == 2:
                trace_event("stop", reason="feasible_limit", unexamined=min(len(generated),96)-index-1)
                break
    return found


def _key(boards, axis_bias):
    # Search heuristic only. The final portfolio uses the industrial comparator.
    boxes = [board.right * board.bottom for board in boards]
    length = sum(board.right if axis_bias else board.bottom for board in boards)
    return len(boards), sum(boxes), length, -sum(box * box for box in boxes)


def _state_key(boards):
    return tuple(sorted(tuple(sorted((p.id, round(p.x, 7), round(p.y, 7), p.host or 0,
                                     p.orientation.row.get('corner_rotation_quarter_turns', int(p.orientation.row['rotated'])),
                                     p.orientation.row.get('mirrored', False)) for p in b.pieces))
                        for b in boards))


@traced("_beam")
def _beam(order, boards, board_limit, limits, deadline, *, contact, axis_bias, width, stats):
    beam = [boards]
    for part in order:
        if time.monotonic() >= deadline:
            return []
        proposals = []
        for state in beam:
            for index in range(min(len(state) + 1, board_limit)):
                if time.monotonic() >= deadline:
                    break
                board = state[index] if index < len(state) else Board()
                for updated in _placements(part, board, limits, contact, axis_bias, deadline, stats, index+1):
                    proposal = (*state[:index], updated, *state[index + 1:])
                    proposals.append((_key(proposal, axis_bias), proposal))
        if not proposals:
            trace_event("stop", reason="no_proposals", piece_id=part.id)
            return []
        beam, seen = [], set()
        for index, (score, proposal) in enumerate(sorted(proposals, key=lambda option: option[0])):
            key = _state_key(proposal)
            if key in seen:
                trace_event("pruning", reason="duplicate_state", search_score=score)
                continue
            seen.add(key)
            beam.append(proposal)
            if trace_enabled():
                trace_event("state", reason="beam_retained", search_score=score, piece_id=part.id,
                            sheets=[dict(sheet_no=i, w=limits.width, h=limits.height,
                                         pieces=[p.record() for p in b.pieces])
                                    for i,b in enumerate(proposal, 1)])
            if len(beam) == width:
                trace_event("pruning", reason="beam_limit", width=width, unexamined=len(proposals)-index-1)
                break
    trace_event("pruning", reason="beam_output_limit", unexamined=max(0, len(beam)-2))
    return beam[:2]


def _sheets(boards, limits):
    result = []
    for board in boards:
        sheet = create_sheet(len(result) + 1, limits.width, limits.height)
        sheet['pieces'] = [placement.record() for placement in board.pieces]
        sheet['free_rects'] = _free_rectangles_for_sheet(sheet)
        result.append(sheet)
    return result


@traced("_certify")
def _certify(sheets, pieces, limits, stats):
    candidate = {'sheets': sheets, 'unplaced': []}
    expected = Counter((p['id'], p['piece_instance_id']) for p in pieces)
    actual = Counter((p['id'], p['piece_instance_id']) for sheet in sheets for p in sheet['pieces'])
    if actual != expected or validate_plan(candidate, pieces, limits.width, limits.height, kerf_cm=limits.kerf):
        stats['invalid_geometry'] += 1
        record_candidate(candidate, "invalid_geometry")
        return None
    if placement_permission_errors(candidate, pieces, mirroring_allowed=limits.mirror) or manufacturing_export_rejection(candidate):
        stats['invalid_manufacturing'] += 1
        record_candidate(candidate, "invalid_manufacturing")
        return None
    raw = evaluate_plan(candidate, pieces, limits.width, limits.height, METHOD, _PACKING_METHOD, 3,
                        present_rectangular_packing=False)
    raw = enrich_plan_metrics(raw, _PACKING_METHOD, limits.machine, *limits.remnant)
    raw.update(kerf_cm=limits.kerf, optimization_mode='Smart Search')
    record_candidate(raw, "geometry_certified", validation="passed")
    return raw


def _retain(finals, candidate):
    if candidate is None:
        return
    key = geometry_signature(candidate)
    for index, existing in enumerate(finals):
        if geometry_signature(existing) == key:
            if tuple(candidate['industrial_rank']) < tuple(existing['industrial_rank']):
                finals[index] = candidate
            else:
                record_candidate(candidate, "duplicate_rank", previous_rank=existing["industrial_rank"])
            break
    else:
        finals.append(candidate)
    finals.sort(key=lambda p: tuple(p['industrial_rank']))
    # Same board count is a minimum quality gate for displaying alternatives.
    best = finals[0]['industrial_rank'][:3]
    finals[:] = [p for p in finals if p['industrial_rank'][:3] == best][:5]
    if trace_enabled():
        record_candidate(candidate, "geometry_retained" if any(p is candidate for p in finals)
                         else "geometry_not_retained", best_prefix=best)


def _restore_board(sheet, parts, limits):
    board = Board()
    waiting = list(sheet['pieces'])
    while waiting:
        previous = len(waiting)
        for row in waiting[:]:
            part = parts[row['id']]
            preferred = next((v for v in part.variants if all(v.row.get(key, False) == row.get(key, False)
                             for key in ('rotated', 'mirrored', 'corner_rotation_quarter_turns'))), None)
            if preferred is None or row.get('placement_outline_cm'):
                return None
            placement = prove_placement(preferred, row['x'], row['y'], board.pieces, limits.kerf)
            if placement is None or placement.host != (row.get('glass_host_piece_id') or None):
                continue
            waiting.remove(row)
            board = board.append(placement)
        if len(waiting) == previous:
            return None
    return board


def _repair(incumbent, order, limits, deadline, stats):
    """Ruin one or two sparsely loaded sheets, including hosts and guests."""
    parts = {part.id: part for part in order}
    sheets = incumbent['sheets']
    if len(sheets) < 2:
        return
    victims = sorted(range(len(sheets)), key=lambda i: sum(parts[p['id']].material_area for p in sheets[i]['pieces']))
    choices = [((i,), False) for i in victims[:3]]
    choices.extend(((tuple(victims[:2]), False), ((victims[0],), True)))
    for removed, release_small_parts in choices:
        if time.monotonic() >= deadline:
            break
        ids = {p['id'] for i in removed for p in sheets[i]['pieces']}
        retained = [sheet for i, sheet in enumerate(sheets) if i not in removed]
        if release_small_parts:
            # Regular pieces cannot be hosts. Reinsert a few small pieces from
            # surviving boards together with the victim's entire demand.
            loose = [p for s in retained for p in s['pieces'] if p['piece_type'] == 'Regular']
            loose.sort(key=lambda p: (not bool(p.get('glass_host_piece_id')), parts[p['id']].material_area, p['id']))
            released = {p['id'] for p in loose[:4]}
            stats['released'] += len(released)
            ids.update(released)
            retained = [dict(sheet, pieces=[p for p in sheet['pieces'] if p['id'] not in released])
                        for sheet in retained]
        if trace_enabled():
            trace_event("state", reason="removed", sheets=retained, removed_sheets=removed,
                        removed_piece_ids=sorted(ids), sheet_index_base=0)
        fixed = tuple(_restore_board(sheet, parts, limits) for sheet in retained if sheet['pieces'])
        if any(board is None for board in fixed):
            continue
        remaining = [part for part in order if part.id in ids]
        stats['attempts'] += 1
        # Try eliminating the victim first. A same-count rearrangement is a
        # separate quality proposal and cannot consume the elimination slice.
        yield from _beam(remaining, fixed, len(sheets)-1, limits, deadline, contact=True,
                         axis_bias=False, width=5, stats=stats)


def _regular_tail(incumbent, parts, limits, deadline, stats):
    """Keep proven shape-bearing sheets while rebuilding their rectangular tail."""
    catalog = {part.id: part for part in parts}
    boards = []
    loose = []
    for sheet in incumbent['sheets']:
        if time.monotonic() >= deadline:
            return None
        if all(row['piece_type']=='Regular' for row in sheet['pieces']):
            loose.extend(catalog[row['id']] for row in sheet['pieces'])
            continue
        restored = _restore_board(sheet, catalog, limits)
        if restored is None:
            return None
        free = FreeBoard.empty(limits)
        for placed in restored.pieces:
            free = free.with_piece(placed, limits.kerf)
        boards.append(free)
    if not boards or not loose:
        return None
    boards, loose = _allocate_restricted_guests(boards, loose, limits, deadline, stats)
    return RectangleResidual(boards, tuple(loose))


def _pack_groups(groups: list[Envelope], limits, board_limit, deadline, rectangle_packer):
    from .shape_aware_nesting import _translate_pieces

    sizes = tuple((g.width, g.height, g.turned is not None) for g in groups)
    for packed in rectangle_packer(sizes, limits, board_limit, deadline):
        sheets = []
        for placements in packed:
            sheet = create_sheet(len(sheets) + 1, limits.width, limits.height)
            for index, x, y, rotated in placements:
                group = groups[index]
                rows = group.turned if rotated else group.rows
                sheet['pieces'].extend(_translate_pieces(rows, x - group.x, y - group.y))
            sheet['free_rects'] = _free_rectangles_for_sheet(sheet)
            sheets.append(sheet)
        yield sheets


@dataclass
class Strategy:
    name: str
    run: Callable[[float, int], None]
    estimate: float
    limit: int
    prior: float = 1.
    ready: Callable[[], bool] = lambda: True
    attempts: int = 0
    reward: float = 0.

    def priority(self):
        if not self.attempts:
            return self.prior / self.estimate
        return (self.reward + self.prior / (4 * self.attempts)) / max(.01,self.estimate)


@traced("_schedule")
def _schedule(strategies, finals, deadline, trace):
    """Allocate cooperative slices using observed whole-plan utility and cost."""
    while time.monotonic()<deadline:
        remaining=deadline-time.monotonic()
        ready=[s for s in strategies if s.attempts<s.limit and s.estimate<=remaining*1.5 and s.ready()]
        if not ready:
            trace_event("stop", reason="no_ready_strategy", remaining_sec=remaining)
            break
        arm=max(ready,key=lambda s:s.priority())
        started=time.monotonic()
        previous=tuple(finals[0]['industrial_rank']) if finals else None
        # A slice can finish early. Its measured cost updates the next race.
        share=min(remaining,max(.08,arm.estimate*2))
        if trace_enabled():
            with span(arm.name, attempt=arm.attempts, allocation_sec=share, remaining_sec=remaining,
                      priority=arm.priority(), limit=arm.limit, ready=[s.name for s in ready]):
                arm.run(min(deadline,started+share),arm.attempts)
        else:
            arm.run(min(deadline,started+share),arm.attempts)
        elapsed=max(.001,time.monotonic()-started)
        current=tuple(finals[0]['industrial_rank']) if finals else None
        gain=0.
        if current is not None and (previous is None or current<previous):
            gain=10. if previous is None else (max(0,previous[1]-current[1])*10 + 1)
        trace_event("attempt", name=arm.name, elapsed_ms=elapsed*1000, previous_rank=previous,
                    rank=current, status="IMPROVED" if gain else "COMPLETED")
        stats=trace[arm.name]
        stats['attempts']+=1
        stats['seconds']+=round(elapsed,5)
        stats['gain']+=gain
        if current is not None:
            stats['best_boards']=current[1]
        arm.attempts+=1
        arm.reward=(arm.reward*(arm.attempts-1)+gain)/arm.attempts
        arm.estimate=.6*arm.estimate+.4*elapsed


@traced("search")
def search(pieces, limits: Constraints, deadline, *, seeds=(), rectangle_packer=None, portfolio_packer=None,
           native_search=None, final_candidate_callback=None):
    """Search source geometry under a single deadline and retain complete plans."""
    trace_event("start", name="geometry_search", deadline=deadline)
    trace = {name: Counter() for name in ('axis','contact','material','group_material','single','cavity','pair','checkpoint','checkpoint_tail','repack','native','validation')}
    finals = []
    for plan in seeds:
        # Seeds are proven by the caller against this exact request.
        _retain(finals, plan)
    def retain(candidate):
        _retain(finals, candidate)
        if final_candidate_callback is not None and any(p is candidate for p in finals):
            final_candidate_callback(deepcopy(candidate))

    started = time.monotonic()
    if not eligible(pieces, limits) or started >= deadline:
        return finals, trace
    parts = [make_part(piece, limits) for piece in pieces]
    if any(not part.variants for part in parts):
        trace_event("stop", reason="unsupported_geometry")
        trace['validation']['unsupported_geometry'] += 1
        return finals, trace

    def submit(layouts, family):
        for boards in layouts:
            candidate = _certify(_sheets(boards, limits), pieces, limits, trace['validation'])
            if candidate:
                trace[family]['complete'] += 1
                retain(candidate)

    def area(part):
        return part.variants[0].width * part.variants[0].height

    order = sorted(parts, key=lambda p: (p.kind != 'Glass', p.kind not in CORNER_TYPES, -area(p), p.id))
    alternate = sorted(parts, key=lambda p: (p.kind != 'Glass', -area(p), p.id))
    def direct(local_deadline, attempt, contact=True):
        sequence = (order, alternate)[attempt % 2]
        if attempt >= 4:
            rng=random.Random(attempt)
            sequence = sorted(sequence, key=lambda p: (p.kind != 'Glass', -area(p) * rng.uniform(.75, 1.25), p.id))
        family='contact' if contact else 'axis'
        submit(_beam(sequence, (), cap(), limits, local_deadline, contact=contact,
                     axis_bias=bool(attempt % 2), width=2 if len(parts)>12 else 5,
                     stats=trace[family]),family)

    def cap():
        return len(finals[0]['sheets']) if finals else len(pieces)

    residuals = {}
    tried_residuals = set()

    def observe_residual(residual):
        if portfolio_packer and residual.board_floor(limits)<cap():
            key = len(residual.fixed_boards), tuple(sorted(p.id for p in residual.rectangles))
            residuals.setdefault(key, residual)

    def material(local_deadline,attempt):
        def contacts(part,free_board,end):
            board=Board(free_board.pieces,max((p.right for p in free_board.pieces),default=0.),
                        max((p.bottom for p in free_board.pieces),default=0.))
            return [b.pieces[-1] for b in _placements(part,board,limits,True,bool(attempt%2),end,trace['material'])]

        submit(construct_material(parts,limits,cap(),local_deadline,trace['material'],mode=attempt,
                                  shape_options=contacts,residual_packer=rectangle_packer if attempt!=0 else None,
                                  observe_residual=observe_residual),'material')

    partitions=[]
    paired=[]
    def pack(groups, local_deadline, family, packer):
        best=None
        for sheets in _pack_groups(groups,limits,cap(),local_deadline,packer):
            candidate=_certify(sheets,pieces,limits,trace['validation'])
            if candidate:
                trace[family]['complete']+=1
                retain(candidate)
                rank=tuple(candidate['industrial_rank'])
                best=rank if best is None else min(best,rank)
        if family!='checkpoint':
            signature=tuple(sorted((round(g.width,5),round(g.height,5),tuple(sorted(p['id'] for p in g.rows))) for g in groups))
            if all(signature!=item[2] for item in partitions):
                partitions.append((best or (0,cap()+1),groups,signature))

    def single(local_deadline, attempt):
        pack(single_partition(parts,limits),local_deadline,'single',rectangle_packer)

    def cavities(local_deadline, attempt):
        group_keys=(lambda p:-p.material_area,lambda p:-min(p.variants[0].width,p.variants[0].height),
                    lambda p:-max(p.variants[0].width,p.variants[0].height),lambda p:p.material_area)
        groups=cavity_partition(parts,limits,local_deadline,order_by=group_keys[attempt%len(group_keys)],
                                prefer_small_cavities=attempt%2==0)
        trace['cavity']['guests']+=sum(len(g.rows)-1 for g in groups)
        pack(groups,local_deadline,'cavity',rectangle_packer)

    def pair(local_deadline, attempt):
        if not paired:
            now=time.monotonic()
            paired.extend(pair_partitions(parts,limits,now+(local_deadline-now)*.8,trace['pair']))
        if paired:
            groups=paired[attempt%len(paired)]
            guests=fill_partition(groups,parts,limits,local_deadline,order_by=lambda p:-p.material_area if attempt%2==0 else -max(p.variants[0].width,p.variants[0].height))
            trace['pair']['guests']+=sum(len(g.rows)-1 for g in guests)
            pack(guests,local_deadline,'pair',rectangle_packer)

    def group_material(local_deadline,attempt):
        if not paired:
            return
        groups=paired[attempt%len(paired)]
        mode=0 if attempt<len(paired) else 4+attempt%2
        submit(construct_groups(groups,parts,limits,cap(),local_deadline,trace['group_material'],mode=mode,
                               residual_packer=None if attempt==0 else rectangle_packer,
                               observe_residual=observe_residual),
               'group_material')

    def checkpoint(local_deadline, attempt):
        if cap()<=material_floor:
            return
        if not partitions or (attempt==0 and envelope_floor==material_floor):
            groups=single_partition(parts,limits)
        else:
            ordered=sorted(partitions,key=lambda item:item[0])
            groups=ordered[min(attempt if envelope_floor!=material_floor else max(0,attempt-1),len(ordered)-1)][1]
        pack(groups,local_deadline,'checkpoint',portfolio_packer)

    def repack(local_deadline, attempt):
        if finals and cap()>material_floor:
            submit(_repair(finals[0],order,limits,local_deadline,trace['repack']),'repack')

    def feasible_tails():
        return [(key,residual) for key,residual in residuals.items()
                if key not in tried_residuals and residual.board_floor(limits)<cap()]

    def has_regular_tail():
        has_material_plan = trace['group_material']['complete'] or trace['material']['complete']
        if not finals or not has_material_plan or cap()<=material_floor:
            return False
        regular_boards=sum(all(row['piece_type']=='Regular' for row in s['pieces'])
                           for s in finals[0]['sheets'])
        return 2<=regular_boards<cap()

    def checkpoint_tail(local_deadline, attempt):
        if has_regular_tail():
            residual=_regular_tail(finals[0],parts,limits,min(local_deadline,time.monotonic()+.2),
                                   trace['checkpoint_tail'])
            if residual is not None:
                if not residual.rectangles:
                    submit([residual.fixed_boards],'checkpoint_tail')
                    return
                observe_residual(residual)
        options=feasible_tails()
        if not options:
            trace['checkpoint_tail']['bound_pruned']+=1
            return
        key,residual=min(options,key=lambda entry:(entry[1].board_floor(limits),len(entry[1].rectangles)))
        tried_residuals.add(key)
        packer=partial(portfolio_packer,purpose='residual')
        submit(residual.pack(limits,cap()-1,local_deadline,packer),'checkpoint_tail')

    def native(local_deadline, attempt):
        for candidate in native_search(local_deadline):
            trace['native']['complete']+=1
            retain(candidate)

    complexity=len(parts)
    corners=sum(p.kind in CORNER_TYPES for p in parts)
    material_floor=math.ceil(sum(p.material_area for p in parts)/(limits.width*limits.height)-EPS)
    envelope_floor=math.ceil(sum(area(p) for p in parts)/(limits.width*limits.height)-EPS)
    arms=[Strategy('contact',direct,max(.08,complexity*.012),2 if complexity>12 else 4),
          Strategy('repack',repack,max(.1,complexity*.01),1,ready=lambda:bool(finals) and cap()>material_floor)]
    if complexity<=12:
        arms.append(Strategy('axis',lambda end,index:direct(end,index,False),.06,2))
    if rectangle_packer:
        arms.append(Strategy('single',single,.04+complexity*.0008,1,3.))
        if corners>=2:
            arms.append(Strategy('pair',pair,.12+.04*corners,3,4.))
            arms.append(Strategy('group_material',group_material,max(.2,complexity*.011),4,7.,ready=lambda:bool(paired)))
        arms.append(Strategy('cavity',cavities,.06+complexity*.0015,4,2.))
        if any(p.kind in {'L-Shaped Corner','Glass'} for p in parts):
            arms.append(Strategy('material',material,max(.16,complexity*.008),4,3.))
    if portfolio_packer:
        arms.append(Strategy('checkpoint',checkpoint,1.75 if envelope_floor==material_floor else .95,2,
                             55. if envelope_floor==material_floor else 6.,ready=lambda:cap()>material_floor))
        arms.append(Strategy('checkpoint_tail',checkpoint_tail,1.25,1,14.,
                             ready=lambda:bool(feasible_tails()) or has_regular_tail()))
    if native_search:
        arms.append(Strategy('native',native,.4+complexity*.003,1,1.5))
    if trace_enabled():
        trace_event("schedule", operators=[s.name for s in arms], material_floor=material_floor,
                    envelope_floor=envelope_floor, corners=corners, complexity=complexity)
    if trace_enabled():
        trace_event("state", reason="empty_board", sheets=[dict(sheet_no=1, w=limits.width,
                    h=limits.height, pieces=[])])
    _schedule(arms,finals,deadline,trace)
    trace_event("statistics", strategies=trace)
    return finals, trace
