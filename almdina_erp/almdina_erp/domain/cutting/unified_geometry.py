"""Geometry views for the experimental nesting search, in usable board cm."""
from __future__ import annotations

from .search_trace import position, trace_event, trace_enabled
from dataclasses import dataclass
from functools import lru_cache
import math

from . import shape_aware_nesting as corners
from .dxf_geometry import polygon_area, polygon_distance, polygons_overlap
from .glass_opening_nesting import MAX_NESTING_DEPTH, occupancy_outline_cm, opening_board_rect
from .primitives import make_placed_piece, orientations_for

CORNER_TYPES = frozenset({'L-Shaped Corner', 'Clipped Corner'})
SHAPE_TYPES = CORNER_TYPES | {'Glass'}
EPS = 1e-7


@dataclass(frozen=True, slots=True)
class Constraints:
    width: float
    height: float
    kerf: float
    machine: str = 'CNC Router'
    mirror: bool = False
    remnant: tuple[float, float, float] = (30., 30., .09)


@dataclass(frozen=True, slots=True)
class Orientation:
    row: dict
    width: float
    height: float
    outer: tuple[tuple[float, float], ...]
    # Left, top, right, bottom in the oriented footprint's local coordinates.
    opening: tuple[float, float, float, float] | None


@dataclass(frozen=True, slots=True)
class Part:
    id: int
    kind: str
    variants: tuple[Orientation, ...]
    material_area: float
    allow_rotation: bool


@dataclass(frozen=True, slots=True)
class Placement:
    orientation: Orientation
    x: float
    y: float
    host: int | None = None
    depth: int = 0

    @property
    def right(self):
        return self.x + self.orientation.width

    @property
    def bottom(self):
        return self.y + self.orientation.height

    @property
    def id(self):
        return self.orientation.row['id']

    def record(self):
        row = dict(self.orientation.row, x=self.x, y=self.y)
        if self.host is not None:
            row['glass_host_piece_id'] = self.host
        return row


def make_part(piece, limits):
    kind = piece['piece_type']
    if kind in CORNER_TYPES:
        records = (corners._placed_corner(piece, x_cm=0, y_cm=0, mirrored=mirrored, turns=turns)
                   for mirrored, turns, _, _, _ in corners._orientations(piece, limits.mirror))
    else:
        records = (make_placed_piece(piece, 0, 0, o['w'], o['h'], o['rotated'])
                   for o in orientations_for(piece))
    variants = []
    for row in records:
        outer = occupancy_outline_cm(row)
        if not outer or polygon_area(outer) <= EPS:
            position(row, 0, 0, "invalid_geometry", stage="orientation")
            continue
        width, height = row['w'], row['h']
        if not (EPS < width <= limits.width + EPS and EPS < height <= limits.height + EPS):
            position(row, 0, 0, "outside_board", stage="orientation")
            continue
        hole = opening_board_rect(row)
        if kind == 'Glass' and hole is None:
            position(row, 0, 0, "invalid_opening", stage="orientation")
            continue
        opening = None if hole is None else (hole['x'], hole['y'], hole['x'] + hole['w'], hole['y'] + hole['h'])
        position(row, 0, 0, "eligible", stage="orientation")
        variants.append(Orientation(row, width, height, outer, opening))
    if not variants:
        return Part(piece['id'], kind, (), 0., bool(piece.get('allow_rotation')))
    first = variants[0]
    area = polygon_area(first.outer)
    if first.opening:
        a, b, c, d = first.opening
        area -= (c - a) * (d - b)
    return Part(piece['id'], kind, tuple(variants), area, bool(piece.get('allow_rotation')))


def opening_bounds(placement, gap):
    if placement.orientation.opening is None:
        return None
    left, top, right, bottom = placement.orientation.opening
    return placement.x + left + gap, placement.y + top + gap, placement.x + right - gap, placement.y + bottom - gap


@lru_cache(maxsize=128)
def _normals(outer):
    offsets = set()
    for (x, y), (nx, ny) in zip(outer, (*outer[1:], outer[0])):
        dx, dy = nx - x, ny - y
        if abs(dx) > EPS and abs(dy) > EPS:
            length = math.hypot(dx, dy)
            offsets.update({(dy / length, -dx / length), (length / abs(dy), 0.), (0., length / abs(dx))})
    return tuple(sorted(offsets))


@lru_cache(maxsize=256)
def contact_offsets(fixed, moving, kerf):
    """Vertex contacts and intercepts of kerf-offset diagonal edges."""
    offsets = {(0., 0.), (kerf, 0.), (-kerf, 0.), (0., kerf), (0., -kerf)}
    for dx, dy in (*_normals(fixed), *_normals(moving), (1., 1.), (1., -1.)):
        offsets.update({(kerf * dx, kerf * dy), (-kerf * dx, -kerf * dy)})
    return tuple(sorted({(round(x - u + dx, 9), round(y - v + dy, 9))
                         for x, y in fixed for u, v in moving for dx, dy in offsets}))


@lru_cache(maxsize=256)
def _material_rectangles(outer):
    """Decompose supported orthogonal material into disjoint rectangles."""
    if any(abs(x-u)>EPS and abs(y-v)>EPS for (x,y),(u,v) in zip(outer,(*outer[1:],outer[0]))):
        return None
    xs=sorted({x for x,_ in outer})
    rectangles=[]
    for left,right in zip(xs,xs[1:]):
        middle=(left+right)/2
        ys=sorted(y for (x,y),(u,v) in zip(outer,(*outer[1:],outer[0])) if min(x,u)<middle<max(x,u))
        rectangles.extend((left,top,right,bottom) for top,bottom in zip(ys[::2],ys[1::2]))
    return tuple(rectangles)


def material_clear(fixed,moving,dx,dy,kerf):
    a,b=_material_rectangles(fixed),_material_rectangles(moving)
    if a is None or b is None:
        shifted=tuple((x+dx,y+dy) for x,y in moving)
        return not polygons_overlap(fixed,shifted) and polygon_distance(fixed,shifted)+EPS>=kerf
    for l,t,r,d in a:
        for x,y,u,v in b:
            gap_x=max(l-u-dx,x+dx-r)
            gap_y=max(t-v-dy,y+dy-d)
            if max(gap_x,gap_y)<-EPS or math.hypot(max(0.,gap_x),max(0.,gap_y))+EPS<kerf:
                return False
    return True


def prove_placement(orientation, x, y, board, kerf):
    """Prove new material clearance and assign the innermost containing host."""
    right, bottom = x + orientation.width, y + orientation.height
    gap = max(kerf, 1e-6)
    host = None
    for current in board:
        hole = opening_bounds(current, gap)
        if hole and hole[0] <= x + EPS and hole[1] <= y + EPS and hole[2] >= right - EPS and hole[3] >= bottom - EPS:
            if host is None or current.depth > host.depth:
                host = current
            continue
        if (right + kerf <= current.x + EPS or current.right + kerf <= x + EPS
                or bottom + kerf <= current.y + EPS or current.bottom + kerf <= y + EPS):
            continue
        if not material_clear(current.orientation.outer,orientation.outer,x-current.x,y-current.y,kerf):
            position(orientation.row, x, y, "material_clearance", kerf=kerf,
                     blocker=current.orientation.row.get("piece_instance_id"))
            return None
    if host is None:
        return Placement(orientation, x, y)
    if trace_enabled():
        trace_event("nesting", group=host.id, piece_instance_id=orientation.row.get("piece_instance_id"),
                    depth=host.depth+1, x=x, y=y, limit=MAX_NESTING_DEPTH)
    if host.depth < MAX_NESTING_DEPTH:
        return Placement(orientation, x, y, host.id, host.depth + 1)
    position(orientation.row, x, y, "nesting_depth", group=host.id)
    return None
