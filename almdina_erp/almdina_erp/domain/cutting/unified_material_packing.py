"""Construct whole-demand layouts using free regions of real orthogonal material."""
from __future__ import annotations

from .search_trace import position, trace_event, trace_enabled
from dataclasses import dataclass
import math
import time

from .machining_overlay import MACHINING_ADDONS
from .primitives import prune_free_rects, split_free_rect
from .unified_geometry import EPS, Placement, _material_rectangles, prove_placement


@dataclass(frozen=True, slots=True)
class FreeBoard:
    pieces: tuple[Placement,...]
    free: tuple[dict,...]

    @classmethod
    def empty(cls,limits):
        return cls((),(dict(x=0.,y=0.,w=limits.width+limits.kerf,h=limits.height+limits.kerf),))

    def with_piece(self,placed,kerf):
        position(placed.orientation.row, placed.x, placed.y, "placed", group=placed.host)
        v=placed.orientation
        if v.opening:
            a,b,c,d=v.opening
            material=((0.,0.,v.width,b),(0.,d,v.width,v.height),(0.,b,a,d),(c,b,v.width,d))
        else:
            material=_material_rectangles(v.outer) or ((0.,0.,v.width,v.height),)
        free=self.free
        for x,y,right,bottom in material:
            used=dict(x=placed.x+x,y=placed.y+y,w=right-x+kerf,h=bottom-y+kerf)
            free=tuple(prune_free_rects([r for rect in free for r in split_free_rect(rect,used)]))
        return FreeBoard((*self.pieces,placed),free)


@dataclass(frozen=True, slots=True)
class RectangleResidual:
    fixed_boards: tuple[FreeBoard, ...]
    rectangles: tuple

    def board_floor(self, limits):
        gap = limits.kerf
        area = sum((p.variants[0].width+gap)*(p.variants[0].height+gap) for p in self.rectangles)
        return len(self.fixed_boards)+math.ceil(area/((limits.width+gap)*(limits.height+gap))-EPS)

    def pack(self, limits, cap, deadline, rectangle_packer):
        sizes = tuple((p.variants[0].width, p.variants[0].height, len(p.variants)>1) for p in self.rectangles)
        for packing in rectangle_packer(sizes, limits, cap-len(self.fixed_boards), deadline):
            additional = []
            for sheet in packing:
                placed = []
                for index, x, y, turned in sheet:
                    variant = self.rectangles[index].variants[0]
                    if turned:
                        variant = next(v for v in self.rectangles[index].variants
                                       if v.width == variant.height and v.height == variant.width)
                    placed.append(Placement(variant, x, y))
                additional.append(FreeBoard(tuple(placed), ()))
            yield (*self.fixed_boards, *additional)


def _rect_options(part,board,limits,score,*,four_corners=True):
    options=[]
    for v in part.variants:
        w,h=v.width+limits.kerf,v.height+limits.kerf
        for r in board.free:
            if w>r['w']+EPS or h>r['h']+EPS:
                position(v.row, r["x"], r["y"], "free_rectangle_too_small")
                continue
            short,long=sorted((r['w']-w,r['h']-h))
            waste=r['w']*r['h']-w*h
            rank=(waste,short,long) if score=='area' else (short,long,waste)
            # The free rectangle's other three corners can expose distinct
            # residual regions after a placement, especially next to a notch.
            corners=sorted({(r['x'],r['y']),(r['x']+r['w']-w,r['y']),
                        (r['x'],r['y']+r['h']-h),(r['x']+r['w']-w,r['y']+r['h']-h)},key=lambda p:(p[1],p[0]))
            for x,y in corners:
                p=prove_placement(v,x,y,board.pieces,limits.kerf)
                if p is None or (p.host is not None and any(v.row.get(a.enabled_field) for a in MACHINING_ADDONS)):
                    position(v.row, x, y, "placement_failed" if p is None else "guest_addon")
                    continue
                position(v.row, x, y, "feasible", search_score=rank, group=p.host)
                options.append(((*rank,y,x),p))
                if not four_corners:
                    break
    return options


def _rank(boards,remaining,limits):
    # Material density and maximum future fit guide the skeleton search;
    # completed candidates still use the common industrial comparator.
    holes=[r for b in boards for r in b.free]
    capacity=sum(max((r['w']*r['h'] for r in b.free),default=0.) for b in boards)
    difficult=sum(not any(any(v.width+limits.kerf<=r['w']+EPS and v.height+limits.kerf<=r['h']+EPS
                              for v in part.variants) for r in holes) for part in remaining[:10])
    return difficult,-capacity,sum(len(b.free) for b in boards)


def _finish(boards,remaining,cap,limits,deadline,score,stats,*,best_fit,residual_packer=None,observe_residual=None):
    boards=list(boards)
    deferred=[]
    for part in remaining:
        if time.monotonic()>=deadline:
            return
        candidates=[]
        for i,b in enumerate(boards):
            options=_rect_options(part,b,limits,score,four_corners=False)
            stats['positions']+=len(options)
            if options:
                rank,placed=min(options,key=lambda item:item[0])
                candidates.append((rank,i,placed))
                if not best_fit:
                    break
        if not candidates:
            if residual_packer:
                deferred.append(part)
                continue
            if len(boards)==cap:
                return
            new=FreeBoard.empty(limits)
            options=_rect_options(part,new,limits,score,four_corners=False)
            if not options:
                return
            rank,placed=min(options,key=lambda item:item[0])
            boards.append(new.with_piece(placed,limits.kerf))
        else:
            _,i,placed=min(candidates,key=lambda item:(item[0],item[1]))
            boards[i]=boards[i].with_piece(placed,limits.kerf)
    if not deferred:
        yield tuple(boards)
        return
    if len(boards)==cap or time.monotonic()>=deadline:
        return
    # Shape-bearing sheets have now used their actual material free regions.
    # Give the residual demand to the rectangle portfolio as a distinct
    # subproblem with a remaining board count, preserving all guest choices.
    stats['residual_parts']+=len(deferred)
    residual = RectangleResidual(tuple(boards), tuple(deferred))
    if observe_residual is not None:
        observe_residual(residual)
    yield from residual.pack(limits, cap, deadline, residual_packer)


def _allocate_restricted_guests(boards, remaining, limits, deadline, stats):
    """Use scarce host slots before committing flexible rectangular demand."""
    boards = list(boards)
    deferred = {part.id: part for part in remaining}
    offers = [{} for _ in boards]

    def update(index):
        offers[index] = {}
        for identity, part in deferred.items():
            if time.monotonic() >= deadline:
                return
            options = _rect_options(part, boards[index], limits, 'short', four_corners=False)
            stats['positions'] += len(options)
            if options:
                offers[index][identity] = min(options, key=lambda option: option[0])

    for index in range(len(boards)):
        update(index)
    while deferred and time.monotonic() < deadline:
        screen = []
        for identity, part in deferred.items():
            fitting = [(offer[identity], i) for i, offer in enumerate(offers) if identity in offer]
            if not fitting:
                continue
            (rank, placement), index = min(fitting, key=lambda fit: (fit[0][0], fit[1]))
            screen.append((len(fitting), -part.material_area, rank, identity, index, placement))
        if not screen:
            break
        _, _, _, identity, index, placement = min(screen, key=lambda item: item[:5])
        del deferred[identity]
        boards[index] = boards[index].with_piece(placement, limits.kerf)
        update(index)
    return tuple(boards), list(deferred.values())


def construct(parts,limits,cap,deadline,stats,*,mode,shape_options,residual_packer=None,observe_residual=None):
    """Place structural pieces first, then pack the remaining full demand."""
    def area(p):
        return p.variants[0].width*p.variants[0].height

    def structural(part):
        v=part.variants[0]
        # Long pieces constrain an entire board axis; deferring them can
        # make all of the remaining free regions unusable.
        return part.kind!='Regular' or (mode%3!=0 and (max(v.width,v.height)>=.8*limits.height
                                   or min(v.width,v.height)>=.65*limits.width))

    skeleton=sorted((p for p in parts if structural(p)),key=lambda p:(p.kind!='Glass',-area(p),p.id))
    if mode%3==2:
        skeleton.sort(key=lambda p:(p.kind!='Glass',-max(p.variants[0].width,p.variants[0].height),-area(p),p.id))
    leftover=sorted((p for p in parts if not structural(p)),key=lambda p:(-area(p),p.id))
    score='short' if mode%2==0 else 'area'
    if mode%4==3:
        leftover.sort(key=lambda p:(-max(p.variants[0].width,p.variants[0].height),-area(p),p.id))
    beam=[()]
    for part in skeleton:
        if time.monotonic()>=deadline:
            return
        candidates=[]
        for state in beam:
            for i in range(min(len(state)+1,cap)):
                board=state[i] if i<len(state) else FreeBoard.empty(limits)
                # Direct polygon contacts may place two nonrectangular
                # envelopes across each other; rectangles use free regions.
                options=_rect_options(part,board,limits,score)
                exact=shape_options(part,board,deadline) if part.kind!='Regular' and board.pieces else ()
                best=[]
                for _,placement in sorted(options,key=lambda item:item[0])[:3]:
                    best.append(placement)
                best.extend(exact)
                seen=set()
                for placement in best:
                    key=(round(placement.x,5),round(placement.y,5),placement.orientation.outer)
                    if key in seen:
                        trace_event("pruning", reason="duplicate_placement", piece_id=part.id)
                        continue
                    seen.add(key)
                    updated=board.with_piece(placement,limits.kerf)
                    proposal=(*state[:i],updated,*state[i+1:])
                    rank=_rank(proposal,leftover,limits)
                    candidates.append((len(proposal),rank,proposal))
                if time.monotonic()>=deadline:
                    break
        if not candidates:
            return
        # Keep distinct board-count states: splitting hosts can provide more
        # useful real free regions for large guests than a dense host-only board.
        grouped={}
        for count,rank,state in sorted(candidates,key=lambda item:(item[0],item[1])):
            if count not in grouped:
                grouped[count]=[]
            if len(grouped[count])<2:
                grouped[count].append(state)
        beam=[state for states in list(grouped.values())[:3] for state in states]
        trace_event("pruning", reason="material_beam_limit", generated=len(candidates),
                    retained=len(beam), per_count=2, count_limit=3)
    for state in beam:
        if time.monotonic()>=deadline:
            return
        stats['skeletons']+=1
        yield from _finish(state,leftover,cap,limits,deadline,score,stats,best_fit=bool(mode%2),
                           residual_packer=residual_packer,observe_residual=observe_residual)


def construct_groups(groups,parts,limits,cap,deadline,stats,*,mode,residual_packer=None,observe_residual=None):
    """Use alternate rigid interlocks as skeletons, then open their material voids."""
    from .unified_groups import group_placements

    catalog={p.id:p for p in parts}
    skeleton=[]
    regular=[]
    for group in groups:
        if len(group.rows)==1 and group.rows[0]['piece_type']=='Regular':
            part=catalog[group.rows[0]['id']]
            if mode%2==0 or max(group.width,group.height)<.8*max(limits.width,limits.height):
                regular.append(part)
                continue
        skeleton.append(group)
    skeleton.sort(key=lambda g:(-g.width*g.height,-max(g.width,g.height)))
    regular.sort(key=lambda p:(-max(p.variants[0].width,p.variants[0].height) if mode%3==2 else -p.material_area,p.id))
    beam=[()]
    for group in skeleton:
        if time.monotonic()>=deadline:
            return
        variants=[(group.width,group.height,group.rows)]
        if group.turned:
            variants.append((group.height,group.width,group.turned))
        options=[]
        for state in beam:
            separate=mode==3 and all(row['piece_type']!='Regular' for row in group.rows)
            indices=(len(state),) if separate and len(state)<cap else range(min(len(state)+1,cap))
            for index in indices:
                board=state[index] if index<len(state) else FreeBoard.empty(limits)
                for w,h,rows in variants:
                    for rect in board.free:
                        if w+limits.kerf>rect['w']+EPS or h+limits.kerf>rect['h']+EPS:
                            continue
                        updated=board
                        placed=group_placements(rows,catalog,rect['x'],rect['y'])
                        for item in placed:
                            updated=updated.with_piece(item,limits.kerf)
                        proposal=(*state[:index],updated,*state[index+1:])
                        options.append((len(proposal),_rank(proposal,regular,limits),proposal))
                if time.monotonic()>=deadline:
                    break
        if not options:
            return
        buckets={}
        for count,_,state in sorted(options,key=lambda item:(item[0],item[1])):
            if len(buckets.setdefault(count,[]))<2:
                buckets[count].append(state)
        beam=[state for states in list(buckets.values())[:3] for state in states]
        trace_event("pruning", reason="group_beam_limit", generated=len(options),
                    retained=len(beam), per_count=2, count_limit=3)
    for state in beam:
        if time.monotonic()>=deadline:
            break
        stats['skeletons']+=1
        pending = regular
        if mode>=4:
            state, pending = _allocate_restricted_guests(state, pending, limits, deadline, stats)
        yield from _finish(state,pending,cap,limits,deadline,'short' if mode%2==0 else 'area',stats,
                           best_fit=bool(mode%2),residual_packer=residual_packer,observe_residual=observe_residual)
