"""Read and audit the attached reference without executing its scripts."""

from collections import Counter
import csv
from decimal import Decimal
from hashlib import sha256
import json
from xml.etree import ElementTree
from zipfile import ZipFile

from .geometry import Case, geometry_fingerprint, measure, placement, positive_int, units, validate


def read_cases(archive):
    with ZipFile(archive) as source:
        for name in sorted(p for p in source.namelist() if p.startswith("Cases/") and p.endswith(".json")):
            data = source.read(name)
            raw = json.loads(data)
            case = Case.load(raw)
            if name != f"Cases/{case.order}.json":
                raise ValueError(f"case filename mismatch: {name}")
            yield case, data
    # The independent worker receives just one case JSON over stdin.


def reference_sheets(groups):
    counts = Counter()
    sheets = []
    for group in groups:
        for _ in range(positive_int(group["quantity"])):
            sheet = []
            for p in group["pieces"]:
                label = p["label"]
                counts[label] += 1
                sheet.append(placement(label, counts[label], units(p["x_cm"]), units(p["y_cm"]),
                                       units(p["length_cm"]), units(p["width_cm"]), p["rotated"]))
            sheets.append(sheet)
    return sheets


def xml_sheets(xml, case):
    root = ElementTree.fromstring(xml)
    groups = []
    for sheet in root.findall("./results/rectangular/sheet"):
        board = sheet.find("board")
        dimensions = tuple(units(board.findtext(key)) for key in ("length", "width"))
        if dimensions != (case.length, case.width) or any(units(board.findtext(f"trim/{side}_thick"))
                != case.trim for side in ("left", "right", "top", "bottom")):
            raise ValueError("Cutting output board or trim mismatch")
        pieces = []
        for p in sheet.findall("./pieces/piece"):
            fields = {alias: p.findtext(tag) for alias, tag in dict(
                x_cm="top_x", y_cm="top_y", length_cm="length", width_cm="width").items()}
            if (units(fields["x_cm"]) + units(fields["length_cm"]) != units(p.findtext("bottom_x"))
                    or units(fields["y_cm"]) + units(fields["width_cm"]) != units(p.findtext("bottom_y"))
                    or p.findtext("rotated") not in {"0", "1"}):
                raise ValueError("inconsistent Cutting rectangle")
            pieces.append(dict(fields, label=p.findtext("label"), rotated=p.findtext("rotated") == "1"))
        if len(pieces) != int(sheet.findtext("num_pieces")):
            raise ValueError("Cutting sheet piece count mismatch")
        groups.append(dict(quantity=int(sheet.findtext("quantity")), pieces=pieces))
    return reference_sheets(groups)


def verify_input(xml, case):
    root = ElementTree.fromstring(xml)
    stock, = root.findall("./stock/row")
    supplied = sorted((p.findtext("label"), units(p.findtext("length")), units(p.findtext("width")),
                       int(p.findtext("quantity")), p.findtext("allow_rotation")) for p in root.findall("./parts/row"))
    expected = sorted((label, length, width, qty, "-1") for label, _, length, width, qty in case.pieces)
    if (supplied != expected or int(stock.findtext("quantity")) != case.stock
            or units(stock.findtext("length")) != case.length or units(stock.findtext("width")) != case.width
            or any(units(stock.findtext(f"trim/{side}_thick")) != case.trim
                   for side in ("left", "right", "top", "bottom"))):
        raise ValueError("Cutting input differs from Cases")


def lower_bound(case):
    """Integer conservative scales over kerf-inflated rectangles."""
    import numpy as np

    length = case.length - 2 * case.trim + case.kerf
    width = case.width - 2 * case.trim + case.kerf
    a, b, qty = np.array([(l + case.kerf, w + case.kerf, q)
                          for _, _, l, w, q in case.pieces], dtype=np.int64).T
    # Keep vectorized products and sums in their exact int64 range.
    if max(length, width, int(a.max()), int(b.max())) ** 2 * int(qty.sum()) >= 2**60:
        raise ValueError("input exceeds integer bound arithmetic range")

    def scale(values, cap):
        values = np.minimum(values, cap)
        functions = [("id", cap, values)]
        for k in range(1, 13):
            functions += [(f"floor{k}", k, k * values // cap),
                          (f"threshold{k}", k, (values * (k + 1) > cap).astype(np.int64))]
        for k in range(1, 11):
            functions += [(f"eps{k}/20", cap,
                           np.where(values * 20 < k * cap, 0,
                                    np.where(values * 20 > (20 - k) * cap, cap, values)))]
        names, denominators, vectors = zip(*functions)
        return names, np.array(denominators), np.stack(vectors)

    xx, xd, ax = scale(a, length)
    _, _, bx = scale(b, length)
    yy, yd, ay = scale(a, width)
    _, _, by = scale(b, width)
    fits = (a <= length) & (b <= width)
    turned = (b <= length) & (a <= width)
    if not (fits | turned).all():
        raise ValueError("piece cannot fit any board")
    weights = np.minimum(np.where(fits, ax[:, None, :] * by[None, :, :], 2**60),
                         np.where(turned, bx[:, None, :] * ay[None, :, :], 2**60))
    numerator = weights @ qty
    denominator = xd[:, None] * yd[None, :]
    bounds = (numerator + denominator - 1) // denominator
    i, j = np.unravel_index(bounds.argmax(), bounds.shape)
    return dict(boards=int(bounds[i, j]), x_scale=xx[i], y_scale=yy[j],
                numerator=int(numerator[i, j]), denominator=int(denominator[i, j]),
                inflated_area_bound=int(bounds[0, 0]))


def audit(reference, research):
    records = {}
    with ZipFile(reference) as source, ZipFile(research) as stage:
        checksums = [line.split("  ", 1) for line in source.read("SHA256SUMS.txt").decode().splitlines()]
        expected = set(source.namelist()) - {"SHA256SUMS.txt"}
        if len(checksums) != len(expected) or {n for _, n in checksums} != expected:
            raise ValueError("incomplete reference hash manifest")
        for checksum, name in checksums:
            if sha256(source.read(name)).hexdigest() != checksum:
                raise ValueError(f"reference checksum mismatch: {name}")
        table = {r["order"]: r for r in csv.DictReader(stage.read("MASAR_Rectangle_Bounds_Study.csv")
                                                       .decode("utf-8-sig").splitlines())}
        for case, data in read_cases(reference):
            order = case.order
            case_json = json.loads(data)
            input_xml = source.read(f"Input/{order}.xml")
            output_xml = source.read(f"Output/{order}.xml")
            geo = json.loads(source.read(f"Geometry/{order}.json"))
            if (sha256(input_xml).hexdigest() != case_json["input_sha256"]
                    or source.read(f"Output/{order}.sha256").decode().strip() != case_json["input_sha256"]
                    or geo["input_sha256"] != case_json["input_sha256"]
                    or sha256(output_xml).hexdigest() != geo["output_sha256"]
                    or any(geo[k] != case_json[k] for k in ("order", "profile", "board", "pieces", "requested"))):
                raise ValueError(f"{order}: reference provenance mismatch")
            verify_input(input_xml, case)
            sheets = xml_sheets(output_xml, case)
            if sheets != reference_sheets(geo["sheets"]) or len(sheets) != geo["boards"]:
                raise ValueError(f"{order}: XML and normalized geometry disagree")
            issues = validate(case, sheets)
            bound = lower_bound(case)
            if issues or bound["boards"] > len(sheets):
                raise ValueError(f"{order}: invalid reference: {issues}, {bound}")
            if bound["boards"] != int(table[order]["stronger_lower_bound"]):
                raise ValueError(f"{order}: independently computed bound disagrees: {bound}")
            bucket = int(case.group[:8], 16) % 100
            records[order] = dict(sheets=sheets, metrics=measure(case, sheets),
                                  fingerprint=geometry_fingerprint(sheets), pieces=len(case.inventory),
                                  board=[case.length, case.width], input_sha256=case_json["input_sha256"],
                                  bound=bound, group=case.group,
                                  split="development" if bucket < 60 else "validation" if bucket < 80 else "holdout")
        witnesses = []
        for w in json.loads(stage.read("MASAR_Independent_Packing_Witnesses.json"))["witnesses"]:
            order = w["order"]
            row = records[order]
            case = Case.load(json.loads(source.read(f"Cases/{order}.json")))
            sheets = []
            for sheet in w["sheets"]:
                normalized = []
                for p in sheet:
                    dims = units(p["length_cm"]), units(p["width_cm"])
                    key = p["label"], positive_int(p["instance"])
                    normalized.append(placement(*key, units(p["x_cm"]), units(p["y_cm"]), *dims,
                                                dims != case.inventory.get(key)))
                sheets.append(normalized)
            issues = validate(case, sheets)
            if (issues or w["input_sha256"] != row["input_sha256"] or len(sheets) != w["boards"]
                    or w["cutting_boards"] != row["metrics"]["boards"]
                    or not row["bound"]["boards"] <= len(sheets) < row["metrics"]["boards"]):
                raise ValueError(f"{order}: invalid witness: {issues}")
            witnesses.append(dict(order=order, sheets=sheets, boards=len(sheets),
                                  cutting_boards=w["cutting_boards"], optimal=len(sheets) == row["bound"]["boards"]))
    metrics = [r["metrics"] for r in records.values()]
    optimal = sum(row["bound"]["boards"] == row["metrics"]["boards"] for row in records.values())
    return dict(records=records, witnesses=witnesses, archive_hashes={
                    "reference": sha256(reference.read_bytes()).hexdigest(),
                    "research": sha256(research.read_bytes()).hexdigest()},
                summary=dict(orders=len(records), pieces=sum(r["pieces"] for r in records.values()),
                             boards=sum(m["boards"] for m in metrics),
                             weighted_utilization=sum(m["part_area"] for m in metrics) / sum(m["gross_area"] for m in metrics),
                             lower_bounds=sum(r["bound"]["boards"] for r in records.values()),
                             proven_optimal=optimal, unresolved=len(records) - optimal,
                             groups=len({r["group"] for r in records.values()}),
                             split=dict(Counter(r["split"] for r in records.values()))))
