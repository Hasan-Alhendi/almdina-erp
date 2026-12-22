"""Joint material placement and bounded repacking for experimental CNC plans."""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
import math
import random
import time

from .evaluation import evaluate_plan, placement_permission_errors, validate_plan
from .machining_overlay import MACHINING_ADDONS
from .optimizer import _free_rectangles_for_sheet, enrich_plan_metrics
from .plan_portfolio import geometry_signature, manufacturing_export_rejection
from .primitives import create_sheet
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


@dataclass(frozen=True, slots=True)
class Envelope:
    x: float
    y: float
    width: float
    height: float
    rows: tuple[dict, ...]
    turned: dict | None = None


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


def _placements(part, board, limits, contact, axis_bias, deadline, stats):
    found = []
    for orientation in part.variants:
        count = 0
        for x, y in _spots(orientation, board, limits, contact, axis_bias)[:96]:
            if time.monotonic() >= deadline:
                return found
            stats['tested'] += 1
            placement = prove_placement(orientation, x, y, board.pieces, limits.kerf)
            if placement is None or (placement.host is not None and any(
                    orientation.row.get(addon.enabled_field) for addon in MACHINING_ADDONS)):
                stats['rejected'] += 1
                continue
            stats['feasible'] += 1
            found.append(board.append(placement))
            count += 1
            if count == 2:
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
                for updated in _placements(part, board, limits, contact, axis_bias, deadline, stats):
                    proposal = (*state[:index], updated, *state[index + 1:])
                    proposals.append((_key(proposal, axis_bias), proposal))
        if not proposals:
            return []
        beam, seen = [], set()
        for _, proposal in sorted(proposals, key=lambda option: option[0]):
            key = _state_key(proposal)
            if key in seen:
                continue
            seen.add(key)
            beam.append(proposal)
            if len(beam) == width:
                break
    return beam[:2]


def _sheets(boards, limits):
    result = []
    for board in boards:
        sheet = create_sheet(len(result) + 1, limits.width, limits.height)
        sheet['pieces'] = [placement.record() for placement in board.pieces]
        sheet['free_rects'] = _free_rectangles_for_sheet(sheet)
        result.append(sheet)
    return result


def _certify(sheets, pieces, limits, stats):
    candidate = {'sheets': sheets, 'unplaced': []}
    expected = Counter((p['id'], p['piece_instance_id']) for p in pieces)
    actual = Counter((p['id'], p['piece_instance_id']) for sheet in sheets for p in sheet['pieces'])
    if actual != expected or validate_plan(candidate, pieces, limits.width, limits.height, kerf_cm=limits.kerf):
        stats['invalid_geometry'] += 1
        return None
    if placement_permission_errors(candidate, pieces, mirroring_allowed=limits.mirror) or manufacturing_export_rejection(candidate):
        stats['invalid_manufacturing'] += 1
        return None
    raw = evaluate_plan(candidate, pieces, limits.width, limits.height, METHOD, _PACKING_METHOD, 3,
                        present_rectangular_packing=False)
    raw = enrich_plan_metrics(raw, _PACKING_METHOD, limits.machine, *limits.remnant)
    raw.update(kerf_cm=limits.kerf, optimization_mode='Smart Search')
    return raw


def _retain(finals, candidate):
    if candidate is None:
        return
    key = geometry_signature(candidate)
    for index, existing in enumerate(finals):
        if geometry_signature(existing) == key:
            if tuple(candidate['industrial_rank']) < tuple(existing['industrial_rank']):
                finals[index] = candidate
            break
    else:
        finals.append(candidate)
    finals.sort(key=lambda p: tuple(p['industrial_rank']))
    # Same board count is a minimum quality gate for displaying alternatives.
    best = finals[0]['industrial_rank'][:3]
    finals[:] = [p for p in finals if p['industrial_rank'][:3] == best][:5]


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
        fixed = tuple(_restore_board(sheet, parts, limits) for sheet in retained if sheet['pieces'])
        if any(board is None for board in fixed):
            continue
        remaining = [part for part in order if part.id in ids]
        stats['attempts'] += 1
        yield from _beam(remaining, fixed, len(sheets), limits, deadline, contact=True,
                         axis_bias=False, width=5, stats=stats)


def _envelopes(plan, kerf):
    """Partition proven placements into rigid groups where envelopes conflict."""
    groups = []
    for sheet in plan['sheets']:
        pending = list(sheet['pieces'])
        while pending:
            members = [pending.pop(0)]
            left = top = right = bottom = 0.
            # A merge expands the envelope. Reconsider neighbors of the expanded box.
            while True:
                left = min(p['x'] for p in members)
                top = min(p['y'] for p in members)
                right = max(p['x'] + p['w'] for p in members)
                bottom = max(p['y'] + p['h'] for p in members)
                nearby = [p for p in pending if (p['x'] < right + kerf - EPS
                          and p['x'] + p['w'] > left - kerf + EPS and p['y'] < bottom + kerf - EPS
                          and p['y'] + p['h'] > top - kerf + EPS)]
                if not nearby:
                    break
                ids = {p['id'] for p in nearby}
                pending = [p for p in pending if p['id'] not in ids]
                members.extend(nearby)
            groups.append(Envelope(left, top, right - left, bottom - top, tuple(members)))
    return groups


def _pack_groups(groups, limits, board_limit, deadline, rectangle_packer):
    from .shape_aware_nesting import _translate_pieces

    sizes = tuple((g.width, g.height, g.turned is not None) for g in groups)
    for packed in rectangle_packer(sizes, limits, board_limit, deadline):
        sheets = []
        for placements in packed:
            sheet = create_sheet(len(sheets) + 1, limits.width, limits.height)
            for index, x, y, rotated in placements:
                group = groups[index]
                rows = (group.turned,) if rotated else group.rows
                sheet['pieces'].extend(_translate_pieces(rows, x - group.x, y - group.y))
            sheet['free_rects'] = _free_rectangles_for_sheet(sheet)
            sheets.append(sheet)
        yield sheets


def _compound_groups(order, limits, deadline, stats, *, guest_first):
    """Propose optional rigid groups, keeping unused demand available to the packer."""
    unused = {p.id: p for p in order}
    groups = []
    for part in order:
        if time.monotonic() >= deadline:
            break
        if part.id not in unused or part.kind == 'Regular':
            continue
        v = part.variants[int(guest_first) % len(part.variants)]
        board = Board().append(Placement(v, 0., 0.))
        unused.pop(part.id)
        for _ in range(4):
            best = None
            for other in sorted(unused.values(), key=lambda p: (p.kind != 'Regular' if guest_first else p.kind == 'Regular',
                                                               -p.material_area, p.id))[:16]:
                if time.monotonic() >= deadline:
                    break
                footprint = other.variants[0]
                old_area = board.right * board.bottom
                for choice in _placements(other, board, limits, True, guest_first, deadline, stats):
                    growth = choice.right * choice.bottom - old_area
                    reserve = footprint.width * footprint.height
                    saving = reserve - growth
                    if saving <= max(EPS, reserve * .1):
                        continue
                    priority = (saving, -growth, -choice.bottom, -choice.right)
                    if best is None or priority > best[0]:
                        best = priority, other.id, choice
            if best is None:
                break
            _, partner, board = best
            unused.pop(partner)
        if len(board.pieces) == 1:
            unused[part.id] = part
        else:
            groups.append(Envelope(0., 0., board.right, board.bottom,
                                   tuple(placed.record() for placed in board.pieces)))
    for part in unused.values():
        base = part.variants[0]
        turned = next((o.row for o in part.variants if o.width == base.height and o.height == base.width
                       and (o.width, o.height) != (base.width, base.height)), None)
        groups.append(Envelope(0., 0., base.width, base.height, (base.row,), turned))
    return groups


def _repack_envelopes(finals, pieces, limits, deadline, trace, rectangle_packer):
    stats = trace['envelopes']
    for plan in finals[:2]:
        if time.monotonic() >= deadline:
            break
        groups = _envelopes(plan, limits.kerf)
        stats['attempts'] += 1
        stats['compound_groups'] += sum(len(group.rows) > 1 for group in groups)
        for sheets in _pack_groups(groups, limits, len(plan['sheets']), deadline, rectangle_packer):
            candidate = _certify(sheets, pieces, limits, trace['validation'])
            if candidate:
                stats['complete'] += 1
                _retain(finals, candidate)


def search(pieces, limits: Constraints, deadline, *, seeds=(), rectangle_packer=None):
    """Search source geometry under a single deadline and retain complete plans."""
    trace = {name: Counter() for name in ('axis', 'contact', 'compound', 'repack', 'envelopes', 'validation')}
    finals = []
    for plan in seeds:
        # Seeds are proven by the caller against this exact request.
        _retain(finals, plan)
    started = time.monotonic()
    if not eligible(pieces, limits) or started >= deadline:
        return finals, trace
    parts = [make_part(piece, limits) for piece in pieces]
    if any(not part.variants for part in parts):
        trace['validation']['unsupported_geometry'] += 1
        return finals, trace

    def submit(layouts, family):
        for boards in layouts:
            candidate = _certify(_sheets(boards, limits), pieces, limits, trace['validation'])
            if candidate:
                trace[family]['complete'] += 1
                _retain(finals, candidate)

    def area(part):
        return part.variants[0].width * part.variants[0].height

    order = sorted(parts, key=lambda p: (p.kind != 'Glass', p.kind not in CORNER_TYPES, -area(p), p.id))
    alternate = sorted(parts, key=lambda p: (p.kind != 'Glass', -area(p), p.id))
    available = max(0., deadline - started)
    quick_deadline = started + available * .21
    trace['axis']['attempts'] += 1
    submit(_beam(order, (), len(finals[0]['sheets']) if finals else len(pieces), limits, quick_deadline,
                 contact=False, axis_bias=False, width=2, stats=trace['axis']), 'axis')
    if rectangle_packer and len(parts) > 8:
        stats = trace['compound']
        for index, order_ in enumerate((order, alternate)):
            local_deadline = started + available * (.37 + index * .16)
            if time.monotonic() >= local_deadline:
                continue
            stats['attempts'] += 1
            groups = _compound_groups(order_, limits, local_deadline - min(.05, available * .04), stats,
                                      guest_first=bool(index))
            stats['groups'] += sum(len(group.rows) > 1 for group in groups)
            cap = len(finals[0]['sheets']) if finals else len(pieces)
            for sheets in _pack_groups(groups, limits, cap, local_deadline, rectangle_packer):
                candidate = _certify(sheets, pieces, limits, trace['validation'])
                if candidate:
                    stats['complete'] += 1
                    _retain(finals, candidate)
    direct_deadline = started + available * .78
    rng = random.Random(0)
    for attempt in range(8):
        if time.monotonic() >= direct_deadline:
            break
        sequence = (order, alternate)[attempt % 2]
        if attempt >= 4:
            sequence = sorted(sequence, key=lambda p: (p.kind != 'Glass', -area(p) * rng.uniform(.75, 1.25), p.id))
        cap = len(finals[0]['sheets']) if finals else len(pieces)
        trace['contact']['attempts'] += 1
        submit(_beam(sequence, (), cap, limits, direct_deadline, contact=True,
                     axis_bias=bool(attempt % 2), width=3 if attempt < 2 else 5,
                     stats=trace['contact']), 'contact')
    if finals and rectangle_packer and time.monotonic() < deadline:
        envelope_deadline = min(deadline, max(time.monotonic(), direct_deadline) + available * .09)
        _repack_envelopes(finals, pieces, limits, envelope_deadline, trace, rectangle_packer)
    if finals:
        submit(_repair(finals[0], order, limits, deadline, trace['repack']), 'repack')
    return finals, trace
