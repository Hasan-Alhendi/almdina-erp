"""Temporary envelope formations and global allocation of rectangular guests."""
from __future__ import annotations

from .search_trace import position, trace_event, trace_enabled
from dataclasses import dataclass
from itertools import combinations, product
import time

from .machining_overlay import MACHINING_ADDONS
from .placement_orientation import resolve_placement_orientation
from .primitives import prune_free_rects, split_free_rect
from .shape_aware_nesting import _notch_bounds
from .unified_geometry import CORNER_TYPES, EPS, Placement, contact_offsets, material_clear, prove_placement


@dataclass(frozen=True, slots=True)
class Envelope:
    x: float
    y: float
    width: float
    height: float
    rows: tuple[dict, ...]
    turned: tuple[dict, ...] | None = None


def _sensitive(row):
    return (any(row.get(key) for key in ('edge_width_top', 'edge_width_bottom', 'edge_long_left',
                                         'edge_long_right', 'edge_break', 'edge_break_only', 'extra_double'))
            or any(row.get(addon.enabled_field) for addon in MACHINING_ADDONS))


def envelope(placements, parts, limits):
    """Keep a second orientation only when the rigid quarter-turn is proven."""
    left = min(p.x for p in placements)
    top = min(p.y for p in placements)
    width = max(p.right for p in placements) - left
    height = max(p.bottom for p in placements) - top
    normalized = tuple(Placement(p.orientation, p.x-left, p.y-top, p.host, p.depth) for p in placements)
    turned = None
    if height <= limits.width + EPS and width <= limits.height + EPS:
        for sign in (1, -1):
            rotated = []
            for p in normalized:
                current = resolve_placement_orientation(p.orientation.row)
                desired = (current.quarter_turns + sign) % 4
                part = parts[p.id]
                if not part.allow_rotation:
                    break
                candidates = []
                for variant in part.variants:
                    orientation = resolve_placement_orientation(variant.row)
                    if orientation.mirrored != current.mirrored:
                        continue
                    if abs(variant.width-p.orientation.height)>EPS or abs(variant.height-p.orientation.width)>EPS:
                        continue
                    if orientation.quarter_turns != desired:
                        square = abs(variant.width - variant.height) <= EPS
                        if (part.kind in CORNER_TYPES or _sensitive(variant.row) or
                                (not square and bool(variant.row.get('rotated')) != bool(desired % 2))):
                            continue
                    if p.orientation.opening:
                        a,b,c,d = p.orientation.opening
                        expected = ((p.orientation.height-d,a,p.orientation.height-b,c) if sign==1
                                    else (b,p.orientation.width-c,d,p.orientation.width-a))
                        if variant.opening is None or any(abs(x-y)>EPS for x,y in zip(expected,variant.opening)):
                            continue
                    candidates.append(variant)
                if not candidates:
                    break
                x,y = (height-p.bottom,p.x) if sign==1 else (p.y,width-p.right)
                rotated.append(Placement(candidates[0], x, y, p.host, p.depth))
            if len(rotated) == len(normalized):
                turned = tuple(p.record() for p in rotated)
                break
    if trace_enabled():
        trace_event("group", group=normalized[0].id, pieces=[p.orientation.row.get("piece_instance_id")
                    for p in normalized], width=width, height=height, turned=turned)
    return Envelope(0.,0.,width,height,tuple(p.record() for p in normalized),turned)


def _cavity(placement, kerf):
    orientation = placement.orientation
    if orientation.opening:
        a,b,c,d = orientation.opening
        gap=max(kerf,1e-6)
        return dict(x=a+gap,y=b+gap,w=c-a-2*gap,h=d-b-2*gap)
    if orientation.row['piece_type'] not in CORNER_TYPES:
        return None
    notch = _notch_bounds(orientation.outer)
    if notch is None:
        return None
    a,b,w,h = (notch[k] for k in ('x','y','w','h'))
    # The two outer envelope edges are free. Only the material-facing edges
    # need a physical kerf inset within the group reservation.
    return dict(x=a+(kerf if a>EPS else 0), y=b+(kerf if b>EPS else 0), w=w-kerf,h=h-kerf)


def _place_guest(part, occupants, free, kerf):
    host=occupants[0]
    options = []
    for variant in part.variants:
        if host.orientation.opening and any(
                variant.row.get(addon.enabled_field) for addon in MACHINING_ADDONS):
            continue
        for rect in free:
            w,h = variant.width+kerf,variant.height+kerf
            if w>rect['w']+EPS or h>rect['h']+EPS:
                continue
            rank = (min(rect['w']-w,rect['h']-h),rect['w']*rect['h']-w*h)
            x,y=rect['x'],rect['y']
            anchors=[(x,y)]
            if host.orientation.row['piece_type']=='Clipped Corner':
                anchors.extend(((x+rect['w']-w,y),(x,y+rect['h']-h),(x+rect['w']-w,y+rect['h']-h)))
            for px,py in anchors:
                point=prove_placement(variant,px,py,occupants,kerf)
                if point is not None:
                    position(variant.row, px, py, "guest_feasible", group=host.id, search_score=rank)
                    options.append((rank,point,dict(x=px,y=py,w=w,h=h)))
                else:
                    position(variant.row, px, py, "guest_rejected", group=host.id)
    return options


def cavity_partition(parts, limits, deadline, *, order_by, prefer_small_cavities=True):
    """Pack guests across all openings and L notches before packing envelopes."""
    groups = {p.id:[Placement(p.variants[0],0.,0.)] for p in parts if p.kind!='Regular'}
    free = {}
    for key, (host,) in groups.items():
        rect = _cavity(host,limits.kerf)
        if rect and min(rect['w'],rect['h'])>EPS:
            free[key]=[dict(rect,w=rect['w']+limits.kerf,h=rect['h']+limits.kerf)]
    remaining=[]
    for part in sorted((p for p in parts if p.kind=='Regular'),key=order_by):
        if time.monotonic()>=deadline:
            remaining.append(part)
            continue
        options=[]
        for key,rects in free.items():
            for rank,placed,used in _place_guest(part,groups[key],rects,limits.kerf):
                priority=(rank[0],rank[1]) if prefer_small_cavities else (rank[1],rank[0])
                options.append((priority,key,placed,used))
        if not options:
            remaining.append(part)
            continue
        _,key,placed,used=min(options,key=lambda v:(v[0],v[1],v[2].x,v[2].y))
        groups[key].append(placed)
        position(placed.orientation.row, placed.x, placed.y, "guest_selected", group=key)
        free[key]=prune_free_rects([r for rect in free[key] for r in split_free_rect(rect,used)])
    catalog={p.id:p for p in parts}
    return [envelope(group,catalog,limits) for group in groups.values()]+[
        envelope([Placement(p.variants[0],0.,0.)],catalog,limits) for p in remaining]


def single_partition(parts, limits):
    catalog={p.id:p for p in parts}
    return [envelope([Placement(p.variants[0],0.,0.)],catalog,limits) for p in parts]


def _pair_options(first,second,limits,deadline):
    """Consider relative translations in both directions and preserve aspect choices."""
    best={}
    for a,b in product(first.variants,second.variants):
        if time.monotonic()>=deadline:
            break
        anchors=[]
        for x,y in contact_offsets(a.outer,b.outer,limits.kerf):
            left,top=min(0.,x),min(0.,y)
            w,h=max(a.width,x+b.width)-left,max(a.height,y+b.height)-top
            if (w>limits.width+EPS or h>limits.height+EPS or
                    w*h>=a.width*a.height+b.width*b.height-EPS):
                continue
            anchors.append((w*h,w,h,x,y,left,top))
        for _,w,h,x,y,left,top in sorted(anchors):
            if time.monotonic()>=deadline:
                break
            aspect=(round(w,6),round(h,6))
            if (aspect in best or any(u<=aspect[0] and v<=aspect[1] for u,v in best)
                    or not material_clear(a.outer,b.outer,x,y,limits.kerf)):
                continue
            best[aspect]=(Placement(a,-left,-top),Placement(b,x-left,y-top))
            position(b.row, x-left, y-top, "pair_feasible", group=first.id, search_score=aspect)
    values=list(best.items())
    # Remove only dominated bounding dimensions for the same pair of identities.
    return [body for (w,h),body in values if not any(u<=w and v<=h and (u<w or v<h)
                                                   for (u,v),_ in values)]


def pair_partitions(parts,limits,deadline,stats):
    catalog={p.id:p for p in parts}
    corners=[p for p in parts if p.kind in CORNER_TYPES]
    pairs=[]
    cache={}

    sizes = {p.id: tuple(sorted((p.variants[0].width, p.variants[0].height))) for p in corners}
    families = {}
    for part in corners:
        families.setdefault(sizes[part.id], []).append(part)

    def candidates():
        for size in sorted(families, key=lambda dims: -dims[0]*dims[1]):
            yield from combinations(families[size], 2)
        yield from ((a,b) for a,b in combinations(corners,2) if sizes[a.id] != sizes[b.id])

    # Comparable envelopes often share the constraining board axis. Probe
    # them first so cross-size enumeration cannot exhaust all pair time.
    for first,second in candidates():
        if time.monotonic()>=deadline:
            break
        key=tuple(tuple(v.outer for v in part.variants) for part in (first,second))
        if key not in cache:
            bodies=_pair_options(first,second,limits,deadline)
            cache[key]=[tuple((part.variants.index(p.orientation),p.x,p.y)
                              for part,p in zip((first,second),body)) for body in bodies]
        else:
            stats['reused_pairs']+=1
        for geometry in cache[key]:
            body=tuple(Placement(part.variants[index],x,y)
                       for part,(index,x,y) in zip((first,second),geometry))
            group=envelope(body,catalog,limits)
            saving=sum(p.orientation.width*p.orientation.height for p in body)-group.width*group.height
            pairs.append((saving,first.id,second.id,group))
    stats['pair_options']+=len(pairs)
    aspect_keys=(lambda item:(item[3].height,-item[0],item[1],item[2]),
                 lambda item:(item[3].width,-item[0],item[1],item[2]))
    if limits.width>limits.height:
        aspect_keys=aspect_keys[::-1]
    for key in (*aspect_keys,lambda item:(-item[0],item[1],item[2])):
        used=set()
        groups=[]
        for _,a,b,group in sorted(pairs,key=key):
            if a in used or b in used:
                continue
            used.update((a,b))
            groups.append(group)
        if groups:
            yield groups+single_partition([p for p in parts if p.id not in used],limits)


def group_placements(rows,catalog,x=0.,y=0.):
    placed=[]
    for row in rows:
        part=catalog[row['id']]
        orientation=next(v for v in part.variants if all(v.row.get(k,False)==row.get(k,False)
                         for k in ('rotated','mirrored','corner_rotation_quarter_turns')))
        placed.append(Placement(orientation,row['x']+x,row['y']+y,row.get('glass_host_piece_id')))
    return tuple(placed)


def fill_partition(groups,parts,limits,deadline,*,order_by):
    """Assign guests jointly over the real free regions of alternate pair groups."""
    from dataclasses import replace
    from .unified_material_packing import FreeBoard, _rect_options

    catalog={p.id:p for p in parts}
    hosts=[]
    remaining=[]
    for group in groups:
        if len(group.rows)==1 and group.rows[0]['piece_type']=='Regular':
            remaining.append(catalog[group.rows[0]['id']])
            continue
        local=replace(limits,width=group.width,height=group.height)
        board=FreeBoard.empty(local)
        for placed in group_placements(group.rows,catalog):
            board=board.with_piece(placed,limits.kerf)
        hosts.append((local,board))
    loose=[]
    for part in sorted(remaining,key=order_by):
        if time.monotonic()>=deadline:
            loose.append(part)
            continue
        choices=[]
        for i,(local,host) in enumerate(hosts):
            for rank,placed in _rect_options(part,host,local,'short',four_corners=False):
                choices.append((rank,i,placed))
        if not choices:
            loose.append(part)
            continue
        _,index,placed=min(choices,key=lambda item:(item[0],item[1]))
        local,host=hosts[index]
        hosts[index]=local,host.with_piece(placed,limits.kerf)
    return [envelope(board.pieces,catalog,limits) for _,board in hosts]+single_partition(loose,limits)
