"""Independent, integer rectangle contract. A unit is 0.001 cm."""

from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from hashlib import sha256
from itertools import combinations
import json
import re

PROFILE = "MASAR_RECTANGLE_V1"
SCALE = 1000


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value):
    return sha256(canonical(value).encode("utf-8")).hexdigest()


def units(value, *, engine=False):
    number = Decimal(str(value)) * SCALE
    if not number.is_finite():
        raise ValueError("nonfinite coordinate")
    nearest = number.to_integral_value()
    # Accept binary floating-point representation noise only at the MASAR boundary.
    if abs(number - nearest) > (Decimal("0.0001") if engine else 0):
        raise ValueError(f"off-grid measurement: {value}")
    return int(nearest)


def positive_int(value):
    if type(value) is not int or value < 1:
        raise ValueError(f"expected a positive integer: {value!r}")
    return value


@dataclass(frozen=True)
class Case:
    order: str
    length: int
    width: int
    stock: int
    pieces: tuple
    kerf: int = 500
    trim: int = 300

    @property
    def inventory(self):
        return {(label, copy): (length, width)
                for label, _, length, width, qty in self.pieces
                for copy in range(1, qty + 1)}

    @property
    def group(self):
        demand = Counter()
        for _, _, length, width, qty in self.pieces:
            demand[tuple(sorted((length, width)))] += qty
        return digest([sorted((self.length, self.width)), sorted(demand.items())])

    @classmethod
    def load(cls, raw):
        if raw["profile"] != PROFILE or not re.fullmatch(r"[0-9]+-[0-9]+", raw["order"]):
            raise ValueError("invalid case profile or order ID")
        board = raw["board"]
        if Decimal(board["trim_mm_each_side"]) != 3 or Decimal(board["kerf_mm"]) != 5:
            raise ValueError("invalid reference kerf or trim")
        pieces = tuple((p["label"], positive_int(p["source_idx"]), units(p["length_cm"]),
                        units(p["width_cm"]), positive_int(p["qty"])) for p in raw["pieces"]
                       if p["allow_rotation"] is True)
        if (len(pieces) != len(raw["pieces"]) or len({p[0] for p in pieces}) != len(pieces)
                or len({p[1] for p in pieces}) != len(pieces)
                or any(not re.fullmatch(r"P[0-9]+", p[0]) or min(p[2:4]) <= 0 for p in pieces)
                or sum(p[4] for p in pieces) != positive_int(raw["requested"])):
            raise ValueError("invalid piece inventory")
        case = cls(raw["order"], units(board["length_cm"]), units(board["width_cm"]),
                   positive_int(board["stock_quantity"]), pieces)
        if min(case.length, case.width) <= 2 * case.trim:
            raise ValueError("invalid board size")
        return case


def placement(label, copy, x, y, length, width, rotated):
    return dict(label=label, copy=copy, x=x, y=y, length=length, width=width, rotated=rotated)


def validate(case, sheets):
    inventory = case.inventory
    seen = Counter()
    issues = []
    if not 0 < len(sheets) <= case.stock:
        issues.append("stock_count")
    for board_no, board in enumerate(sheets, 1):
        if not board:
            issues.append(f"{board_no}:empty_board")
        rectangles = []
        for piece in board:
            label, copy = piece["label"], piece["copy"]
            identity = (label, copy)
            x, y, length, width = (piece[key] for key in ("x", "y", "length", "width"))
            rotated = piece["rotated"]
            if type(copy) is not int or type(rotated) is not bool:
                issues.append(f"{board_no}:{identity}:identity_or_rotation")
                continue
            seen[identity] += 1
            if any(type(n) is not int for n in (x, y, length, width)) or min(length, width) <= 0:
                issues.append(f"{board_no}:{identity}:measurement")
                continue
            expected = inventory.get(identity)
            if expected is None or (length, width) != (expected[::-1] if rotated else expected):
                issues.append(f"{board_no}:{identity}:dimensions_or_rotation")
            if (min(x, y) < case.trim or x + length > case.length - case.trim
                    or y + width > case.width - case.trim):
                issues.append(f"{board_no}:{identity}:trim_or_boundary")
            rectangles.append((identity, x, y, x + length, y + width))
        for (i, ax, ay, ar, ab), (j, bx, by, br, bb) in combinations(rectangles, 2):
            x_gap, y_gap = max(ax - br, bx - ar), max(ay - bb, by - ab)
            if max(x_gap, y_gap) < case.kerf:
                issue = "overlap" if max(x_gap, y_gap) < 0 else "kerf"
                issues.append(f"{board_no}:{i}:{j}:{issue}")
    if seen != Counter(inventory.keys()):
        issues.append("inventory_missing_duplicate_or_unknown")
    return issues


def largest_free(case, sheet, *, kerf_clearance=False, min_side=0, min_area=0):
    """Sweep x-boundary pairs over merged blocked y intervals."""
    trim = case.trim
    right, bottom = case.length - trim, case.width - trim
    padding = case.kerf if kerf_clearance else 0
    blocked = sorted((max(trim, p["y"] - padding), min(bottom, p["y"] + p["width"] + padding),
                      max(trim, p["x"] - padding), min(right, p["x"] + p["length"] + padding))
                     for p in sheet)
    edges = sorted({trim, right, *(edge for _, _, a, b in blocked for edge in (a, b))})
    best = None
    for i, left in enumerate(edges[:-1]):
        active = [r for r in blocked if r[3] > left]
        for end in edges[i + 1:]:
            span = end - left
            if span < min_side or (best and span * (bottom - trim) < best[0]):
                continue
            top = trim
            for y, stop, start, _ in [*active, (bottom, bottom, trim, right)]:
                if start >= end:
                    continue
                height = y - top
                area = span * height
                if height > 0 and height >= min_side and area >= min_area:
                    candidate = (area, left, top, span, height)
                    best = max(best, candidate) if best else candidate
                top = max(top, stop)
    return dict(zip(("area", "x", "y", "length", "width"), best)) if best else None


def measure(case, sheets, *, remnants=True):
    areas = [sum(p["length"] * p["width"] for p in s) for s in sheets]
    gross = case.length * case.width
    usable = (case.length - 2 * case.trim) * (case.width - 2 * case.trim)
    return dict(boards=len(sheets), part_area=sum(areas), gross_area=gross * len(sheets),
                usable_area=usable * len(sheets), gross_utilization=sum(areas) / (gross * len(sheets)),
                usable_utilization=sum(areas) / (usable * len(sheets)),
                last_board_utilization=areas[-1] / usable,
                sheets=[dict(part_area=area, usable_utilization=area / usable,
                             largest_free=largest_free(case, s) if remnants else None,
                             reusable_candidate=largest_free(case, s, kerf_clearance=True,
                                 min_side=30000, min_area=900_000_000) if remnants else None)
                        for s, area in zip(sheets, areas)])


def geometry_fingerprint(sheets):
    # Copies of one source group are interchangeable for geometry comparison.
    return digest(sorted(sorted((p["label"], p["x"], p["y"], p["length"], p["width"])
                                for p in board) for board in sheets))
