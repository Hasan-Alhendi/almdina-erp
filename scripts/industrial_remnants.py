"""Offline shadow metrics for verified snapshots. Requires the lab's Shapely 2.

Coordinates are in usable-board cm. The sweep uses the existing center network
and a circular tool. The polygonal approximation is circumscribed to avoid
crediting blade space. Thresholds screen handling, not machine certification.
"""
import argparse
from functools import lru_cache
import json
import math
from pathlib import Path
import sys

import numpy as np
import shapely
from shapely import LineString, Polygon, box

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from almdina_erp.almdina_erp.domain.cutting.cut_line_quality import plan_cut_line_quality
from almdina_erp.almdina_erp.domain.cutting.cutter_center_paths import cutter_center_segments
from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import finished_part_geometry_cm
from almdina_erp.almdina_erp.domain.cutting.sheet_edge_trim import resolved_sheet_trim_cm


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
    cells = shapely.box(xs[:-1, None], ys[None, :-1], xs[1:, None], ys[None, 1:])
    shapely.prepare(region)
    covered = shapely.covers(region, cells)
    heights = np.zeros(len(xs)-1)
    largest = eligible = 0.
    mw, mh, area = minimum
    for row, step in zip(covered.T, np.diff(ys)):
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


def _remaining(sheet, kerf):
    board = box(0, 0, sheet["w"], sheet["h"])
    shapes, occupied = [], []
    for piece in sheet["pieces"]:
        part = finished_part_geometry_cm(piece)
        if part is None:
            raise ValueError("unavailable finished geometry")
        poly = Polygon(part.outer, part.holes)
        if not poly.is_valid or not board.buffer(1e-7).covers(poly):
            raise ValueError("invalid or out-of-frame geometry")
        occupied.append(poly)
        shapes.append(([(x*10, y*10) for x, y in part.outer],
                       [[(x*10, y*10) for x, y in ring] for ring in part.holes]))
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
def _sheet(payload, kerf, machine, minimum):
    sheet = json.loads(payload)
    board, free, remaining = _remaining(sheet, kerf)
    regions = _polygons(remaining)
    result = dict(free_m2=free.area/10000, remaining_m2=remaining.area/10000,
                  kerf_m2=(free.area-remaining.area)/10000, components=len(regions),
                  largest_rectangle_m2=0., reusable_m2=0., largest_connected_m2=0.,
                  narrow_connections=0, reusable_components=0, reasons=[])
    for region in regions:
        largest, eligible = _rectangle(region, minimum)
        result["largest_rectangle_m2"] = max(result["largest_rectangle_m2"], largest)
        reason = "eligible"
        if not eligible:
            reason = "minimum"
        elif region.boundary.intersection(board.boundary).length <= 1e-7:
            reason = "enclosed"
        elif machine == "Panel Saw":
            x, y, right, bottom = region.bounds
            if (not region.equals(box(x, y, right, bottom))
                    or (right-x < sheet["w"]-1e-7 and bottom-y < sheet["h"]-1e-7)):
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


def evaluate(plan, *, minimum):
    """Read-only diagnostic. Never write these values into industrial_rank."""
    machine, kerf = plan["machine_type"], plan["kerf_cm"]
    if (machine not in ("Auto", "CNC Router", "Panel Saw") or len(minimum) != 3
            or not all(math.isfinite(v) and v >= 0 for v in (*minimum, kerf))
            or plan.get("unplaced") or not plan["sheets"]):
        raise ValueError("unsupported diagnostic inputs")
    boards = []
    for sheet in plan["sheets"]:
        tx, ty = (resolved_sheet_trim_cm(sheet, plan, axis=axis) for axis in ("x", "y"))
        payload = json.dumps(sheet, sort_keys=True, allow_nan=False)
        values = _sheet(payload, kerf, machine, tuple(minimum))
        trim = ((sheet["w"]+2*tx)*(sheet["h"]+2*ty)-sheet["w"]*sheet["h"])/10000
        boards.append(dict(values, trim_m2=trim))
    result = {key: sum(board[key] for board in boards) for key in (
        "free_m2", "remaining_m2", "kerf_m2", "trim_m2", "components",
        "reusable_m2", "reusable_components", "narrow_connections")}
    for key in ("largest_rectangle_m2", "largest_connected_m2"):
        result[key] = max(board[key] for board in boards)
    result["scrap_m2"] = result["remaining_m2"] - result["reusable_m2"]
    result["fragmentation"] = (1-result["largest_connected_m2"]/result["reusable_m2"]
                               if result["reusable_m2"] else 0.)
    result["boards"] = boards
    result["cut_network"] = plan_cut_line_quality(plan, kerf)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gallery", type=Path)
    parser.add_argument("--minimum", nargs=3, type=float, required=True)
    args = parser.parse_args()
    plans = json.loads(args.gallery.read_text(encoding="utf-8"))
    results = [dict(rank=p["industrial_rank"], shadow=evaluate(p, minimum=args.minimum))
               for p in plans]
    print(json.dumps(results, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
