"""Physical remnant evaluation for complete System layouts.

Coordinates are in usable-board cm. The sweep uses the existing center network
and a circular tool. The polygonal approximation is circumscribed to avoid
crediting blade space. Thresholds screen handling, not machine certification.
"""
from functools import lru_cache
import math

import numpy as np
import shapely
from shapely import LineString, Polygon, box

from almdina_erp.almdina_erp.domain.cutting.cut_line_quality import plan_cut_line_quality
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import cutter_center_segments
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import (
    finished_part_geometry_cm, geometry_reserves_blank,
)
from almdina_erp.almdina_erp.domain.cutting.sheet_edge_trim import resolved_sheet_trim_cm

_MAX_GRID_CELLS_PER_BATCH = 4096


def _polygons(geometry):
    return [p for p in shapely.get_parts(geometry) if p.geom_type == "Polygon" and p.area > 1e-8]


def _rectangle(region, minimum):
    """Largest covered grid rectangle. Exact on orthogonal vertex grids.

    On sloping or rounded edges this is a certified lower bound. Restrict
    dense grids to a bounded sample of coordinates and test entire cells.
    """
    points = shapely.get_coordinates(region)
    axes = []
    for axis in points.T:
        coords = np.unique(axis)
        if len(coords) > 160:
            coords = coords[np.linspace(0, len(coords)-1, 160, dtype=int)]
        axes.append(coords)
    xs, ys = axes
    shapely.prepare(region)
    columns, rows = len(xs)-1, len(ys)-1
    covered = np.empty((rows, columns), dtype=bool)
    rows_per_batch = _MAX_GRID_CELLS_PER_BATCH // columns
    for start in range(0, rows, rows_per_batch):
        end = min(start + rows_per_batch, rows)
        cells = shapely.box(xs[:-1], ys[start:end, None], xs[1:], ys[start+1:end+1, None])
        covered[start:end] = shapely.covers(region, cells)
        del cells
    heights = np.zeros(len(xs)-1)
    largest = eligible = 0.
    mw, mh, area = minimum
    for row, step in zip(covered, np.diff(ys)):
        heights = np.where(row, heights + step, 0)
        stack = []
        for i, height in enumerate([*heights, 0]):
            start = i
            while stack and stack[-1][1] > height:
                start, h = stack.pop()
                w = xs[i] - xs[start]
                size = w*h/10000
                largest = max(largest, size)
                if size >= area and ((w >= mw and h >= mh) or (w >= mh and h >= mw)):
                    eligible = max(eligible, size)
            if not stack or stack[-1][1] < height:
                stack.append((start, height))
    return largest, eligible


def _remaining(width, height, footprints, kerf):
    board = box(0, 0, width, height)
    tolerance_board = board.buffer(1e-7)
    shapes, occupied = [], []
    for outer, holes in footprints:
        poly = Polygon(outer, holes)
        if not poly.is_valid or not tolerance_board.covers(poly):
            raise ValueError("invalid or out-of-frame geometry")
        occupied.append(poly)
        shapes.append(([(x*10, y*10) for x, y in outer],
                       [[(x*10, y*10) for x, y in ring] for ring in holes]))
    free = board.difference(shapely.union_all(occupied))
    if not kerf:
        return board, free, free
    centers = cutter_center_segments(shapes, kerf*5)
    paths = [LineString([(x/10, y/10) for x, y in segment]) for segment in centers]
    if shapes and not paths:
        raise ValueError("missing cutter geometry")
    radius = kerf/2
    strips = shapely.buffer(paths, radius, cap_style="flat")
    ends = shapely.points([point for path in paths for point in path.coords])
    caps = shapely.buffer(ends, radius/math.cos(math.pi/128), quad_segs=32)
    swept = shapely.union_all([*strips, *caps])
    return board, free, free.difference(swept)


@lru_cache(maxsize=128)
def _sheet(width, height, footprints, kerf, machine, minimum, rank_only):
    board, free, remaining = _remaining(width, height, footprints, kerf)
    regions = _polygons(remaining)
    result = dict(free_m2=free.area/10000, remaining_m2=remaining.area/10000,
                  kerf_m2=(free.area-remaining.area)/10000, components=len(regions),
                  largest_rectangle_m2=0., reusable_m2=0., largest_connected_m2=0.,
                  narrow_connections=0, reusable_components=0, reasons=[])
    for region in regions:
        x, y, right, bottom = region.bounds
        bounds = sorted((right-x, bottom-y))
        sides = sorted(minimum[:2])
        if rank_only and (bounds[0] < sides[0] or bounds[1] < sides[1]
                          or bounds[0]*bounds[1]/10000 < minimum[2]):
            largest = eligible = 0.
        else:
            largest, eligible = _rectangle(region, minimum)
        result["largest_rectangle_m2"] = max(result["largest_rectangle_m2"], largest)
        reason = "eligible"
        if not eligible:
            reason = "minimum"
        elif region.boundary.intersection(board.boundary).length <= 1e-7:
            reason = "enclosed"
        elif machine == "Panel Saw":
            if (not region.equals(box(x, y, right, bottom))
                    or (right-x < width-1e-7 and bottom-y < height-1e-7)):
                reason = "no_through_strip"
        else:
            core = region.buffer(-min(minimum[:2])/2, join_style="mitre")
            if len(_polygons(core)) > 1:
                result["narrow_connections"] += 1
                reason = "narrow_connection"
        result["reasons"].append(reason)
        if reason == "eligible":
            area = region.area/10000
            result["reusable_components"] += 1
            result["reusable_m2"] += area
            result["largest_connected_m2"] = max(result["largest_connected_m2"], area)
    return result


def _plan_sheets(plan, minimum, *, rank_only):
    machine, kerf = plan["machine_type"], plan["kerf_cm"]
    if (machine not in ("Auto", "CNC Router", "Panel Saw") or len(minimum) != 3
            or not all(math.isfinite(v) and v >= 0 for v in (*minimum, kerf))
            or plan.get("unplaced") or not plan["sheets"]):
        raise ValueError("unsupported diagnostic inputs")
    for sheet in plan["sheets"]:
        tx, ty = (resolved_sheet_trim_cm(sheet, plan, axis=axis) for axis in ("x", "y"))
        footprints = []
        width, height = sheet["w"], sheet["h"]
        if not all(math.isfinite(v) and v > 0 for v in (width, height)):
            raise ValueError("invalid board geometry")
        for piece in sheet["pieces"]:
            part = finished_part_geometry_cm(piece)
            if part is None or geometry_reserves_blank(piece):
                raise ValueError("unavailable finished geometry")
            footprints.append((part.outer, part.holes))
        values = _sheet(width, height, tuple(sorted(footprints)), kerf, machine, tuple(minimum), rank_only)
        trim = ((width+2*tx)*(height+2*ty)-width*height)/10000
        yield dict(values, trim_m2=trim, reasons=list(values["reasons"]))


def evaluate(plan, *, minimum, include_network=True):
    """Measure physical remaining material and screened recoverable remnants."""
    boards = list(_plan_sheets(plan, minimum, rank_only=False))
    result = {key: sum(board[key] for board in boards) for key in (
        "free_m2", "remaining_m2", "kerf_m2", "trim_m2", "components",
        "reusable_m2", "reusable_components", "narrow_connections")}
    for key in ("largest_rectangle_m2", "largest_connected_m2"):
        result[key] = max(board[key] for board in boards)
    result["scrap_m2"] = result["remaining_m2"] - result["reusable_m2"]
    result["fragmentation"] = (1-result["largest_connected_m2"]/result["reusable_m2"]
                               if result["reusable_m2"] else 0.)
    result["boards"] = boards
    if include_network:
        result["cut_network"] = plan_cut_line_quality(plan, plan["kerf_cm"])
    return result


def remnant_value(plan, minimum):
    """Rank the best single recoverable region, then total recoverable area."""
    try:
        boards = list(_plan_sheets(plan, minimum, rank_only=True))
    except (ValueError, KeyError, TypeError, shapely.GEOSException):
        return None
    return (-round(max(board["largest_connected_m2"] for board in boards), 6),
            -round(sum(board["reusable_m2"] for board in boards), 6))
