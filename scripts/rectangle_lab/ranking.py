"""Common, evidence-gated research ranking for rectangular CNC geometry."""

from collections import defaultdict
from decimal import Decimal
from itertools import product

from .geometry import validate

CRITERIA = (
    ("geometry", "سلامة الهندسة وقابلية الفصل الهندسية", "min"),
    ("boards", "عدد الألواح", "min"),
    ("reusable_area", "المساحة القابلة للفصل وفق العقد", "max"),
    ("remnant_distribution", "أبعاد وتوزيع الفضلات المؤهلة", "max"),
    ("centerline_length", "الطول الهندسي لشبكة مركز الريشة", "min"),
    ("continuity", "عدد مكونات وخطوط القص واستمراريتها", "min"),
    ("computation_time", "زمن الحساب عند تكافؤ الجودة", "min"),
)


def merged_centerlines(sheet, radius):
    lines = defaultdict(list)
    for p in sheet:
        left, top = p["x"] - radius, p["y"] - radius
        right = p["x"] + p["length"] + radius
        bottom = p["y"] + p["width"] + radius
        for y in (top, bottom):
            lines["h", y].append((left, right))
        for x in (left, right):
            lines["v", x].append((top, bottom))
    output = {"h": [], "v": []}
    for (axis, ordinate), intervals in lines.items():
        first, *rest = sorted(intervals)
        start, end = first
        for left, right in rest:
            if left > end:
                output[axis].append((ordinate, start, end))
                start = left
            end = max(end, right)
        output[axis].append((ordinate, start, end))
    return output


def network_components(horizontal, vertical):
    count = len(horizontal) + len(vertical)
    parents = list(range(count))

    def root(node):
        while parents[node] != node:
            parents[node] = parents[parents[node]]
            node = parents[node]
        return node

    for (i, (y, x0, x1)), (j, (x, y0, y1)) in product(
            enumerate(horizontal), enumerate(vertical, len(horizontal))):
        if x0 <= x <= x1 and y0 <= y <= y1:
            a, b = root(i), root(j)
            if a != b:
                parents[b] = a
                count -= 1
    return count


def contour_demand(sheets, radius=250):
    total, longest, segments, components = 0, 0, 0, 0
    for board in sheets:
        lines = merged_centerlines(board, radius)
        lengths = [right-left for axis in lines.values() for _, left, right in axis]
        total += sum(lengths)
        longest = max(longest, *lengths)
        segments += len(lengths)
        components += network_components(lines["h"], lines["v"])
    return dict(model="square_corner_outer_offset_union", length_units=total,
                longest_units=longest, length_mm=total / 100, longest_mm=longest / 100,
                components=components, segments=segments)


def certified_remnant(case, board, candidate):
    if not candidate:
        return None
    x, y, length, width = (candidate[k] for k in ("x", "y", "length", "width"))
    if (min(length, width) < 30000 or length*width < 900_000_000 or min(x, y) < case.trim
            or x + length > case.length - case.trim or y + width > case.width - case.trim):
        raise ValueError("remnant geometry outside the declared qualification contract")
    for p in board:
        if max(x - p["x"] - p["length"], p["x"] - x - length,
               y - p["y"] - p["width"], p["y"] - y - width) < case.kerf:
            raise ValueError("remnant perimeter cannot be released without cutting a piece")
    return dict(candidate, model="one_disjoint_harvestable_rectangle_per_board",
                release_centerline=dict(x=x-case.kerf//2, y=y-case.kerf//2,
                                        length=length+case.kerf, width=width+case.kerf))


def certificate(case, sheets, metrics):
    if issues := validate(case, sheets):
        raise ValueError(f"unverified ranking geometry: {issues}")
    if case.kerf % 2 or case.trim < case.kerf // 2:
        raise ValueError("piece centerline would exceed the physical stock")
    if len(sheets) != len(metrics["sheets"]):
        raise ValueError("sheet metrics do not match the blessed geometry")
    remnants = [certified_remnant(case, board, m["reusable_candidate"])
                for board, m in zip(sheets, metrics["sheets"])]
    eligible = [r for r in remnants if r]
    signature = tuple(sorted(((min(r["length"], r["width"]), r["area"], max(r["length"], r["width"]))
                              for r in eligible), reverse=True))
    network = contour_demand(sheets, case.kerf // 2)
    return dict(scores=dict(geometry=0, boards=len(sheets), reusable_area=sum(r["area"] for r in eligible),
                            remnant_distribution=signature, centerline_length=network["length_units"],
                            continuity=(network["components"], network["segments"], -network["longest_units"])),
                evidence=dict(remnants=remnants, network=network,
                              machining_model="validated_rectangular_contour_clearance_only",
                              machine_run_validated=False))


def compare_scores(cutting_scores, masar_scores):
    winner, decisive = None, None
    criteria = []
    for key, label, order in CRITERIA:
        a, b = cutting_scores.get(key), masar_scores.get(key)
        if a is None or b is None:
            current = "unknown"
        elif a == b:
            current = "tie"
        elif (a < b) == (order == "min"):
            current = "cutting"
        else:
            current = "masar"
        criteria.append(dict(key=key, label=label, cutting=a, masar=b, winner=current))
        # An unknown higher criterion also stops the global decision.
        if decisive is None and current != "tie":
            decisive, winner = key, current
    return dict(winner=winner or "tie", deciding_criterion=decisive, criteria=criteria)


def evaluate(case, reference, off, *, price=None, price_scope=None, timing=None):
    ref = certificate(case, reference["sheets"], reference["metrics"])
    masar = None
    if off and off["status"] == "valid":
        masar = certificate(case, off["selected"]["sheets"], off["selected"]["metrics"])
    cutting_scores = ref["scores"]
    masar_scores = masar["scores"] if masar else {"geometry": 1 if off and off["status"] == "invalid" else None}
    if timing and timing["comparable"]:
        cutting_scores["computation_time"] = timing["cutting_us"]
        masar_scores["computation_time"] = timing["masar_us"]
    comparison = compare_scores(cutting_scores, masar_scores)
    economics = None
    if masar and price is not None:
        cutting_count, masar_count = cutting_scores["boards"], masar_scores["boards"]
        economics = dict(unit_price=str(price), currency=price_scope,
                         cutting=str(price*cutting_count), masar=str(price*masar_count),
                         saved=str(price*(cutting_count-masar_count)))
    return dict(comparison, cutting_evidence=ref["evidence"], masar_evidence=masar["evidence"] if masar else None,
                timing=timing or dict(comparable=False, reason="unmatched_cutting_host_or_measurement_scope"),
                economics=economics)


def decimal_price(value):
    price = Decimal(value)
    if not price.is_finite() or price < 0:
        raise ValueError("board price must be finite and nonnegative")
    return price
