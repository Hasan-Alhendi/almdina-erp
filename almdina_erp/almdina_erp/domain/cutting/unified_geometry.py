"""Geometry views for the experimental nesting search, in usable board cm."""
from __future__ import annotations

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
            continue
        width, height = row['w'], row['h']
        if not (EPS < width <= limits.width + EPS and EPS < height <= limits.height + EPS):
            continue
        hole = opening_board_rect(row)
        if kind == 'Glass' and hole is None:
            continue
        opening = None if hole is None else (hole['x'], hole['y'], hole['x'] + hole['w'], hole['y'] + hole['h'])
        variants.append(Orientation(row, width, height, outer, opening))
    if not variants:
        return Part(piece['id'], kind, (), 0.)
    first = variants[0]
    area = polygon_area(first.outer)
    if first.opening:
        a, b, c, d = first.opening
        area -= (c - a) * (d - b)
    return Part(piece['id'], kind, tuple(variants), area)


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
        fixed = current.orientation.outer
        moving = orientation.outer
        if len(fixed) == len(moving) == 4:
            # Even rectangular contours can clear a diagonal corner gap.
            dx = max(current.x - right, x - current.right)
            dy = max(current.y - bottom, y - current.bottom)
            if max(dx, dy) < -EPS or math.hypot(max(0., dx), max(0., dy)) + EPS < kerf:
                return None
        else:
            dx, dy = x - current.x, y - current.y
            shifted = tuple((u + dx, v + dy) for u, v in moving)
            if polygons_overlap(fixed, shifted) or polygon_distance(fixed, shifted) + EPS < kerf:
                return None
    if host is None:
        return Placement(orientation, x, y)
    if host.depth < MAX_NESTING_DEPTH:
        return Placement(orientation, x, y, host.id, host.depth + 1)
    return None
