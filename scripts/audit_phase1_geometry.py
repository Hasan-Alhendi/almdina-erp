"""Read-only paired benchmark on a supplied private MASAR reference archive.

Run this same script in separate interpreters with --repo baseline and --repo
candidate. No database, saved plans, scoring weights or algorithms are changed.
"""
from argparse import ArgumentParser
from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
import csv
import json
from pathlib import Path
import platform
import sys
from time import perf_counter
from zipfile import ZipFile


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--reference", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--orders", nargs="*")
    parser.add_argument("--application", action="store_true")
    parser.add_argument("--dxf", action="store_true", help="Round trip Application snapshots through real JS export and strict import")
    parser.add_argument("--budget", type=float, default=1)
    args = parser.parse_args()
    sys.path.insert(0, str(args.repo.resolve()))
    from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups, sort_pieces
    from almdina_erp.almdina_erp.domain.cutting.strategies.skyline import pack_skyline
    from almdina_erp.almdina_erp.domain.cutting.kerf_layout import pack_with_stable_kerf
    from almdina_erp.almdina_erp.domain.cutting.optimizer import auto_fast

    def errors(plan, pieces, w, h, kerf):
        # Independent rectangular audit, matching the supplied audit's axis-gap
        # contract, plus exact instance inventory, dimensions and rotation.
        issues, found = [], []
        expected = {p["id"]: p for p in pieces}
        for sheet in plan["sheets"]:
            for i, a in enumerate(sheet["pieces"]):
                found.append(a["id"])
                source = expected.get(a["id"])
                if source is None or source["piece_instance_id"] != a["piece_instance_id"]:
                    issues.append("identity")
                else:
                    dims = (source["width_cm"], source["length_cm"])
                    if a.get("rotated"):
                        if not source["allow_rotation"]:
                            issues.append("rotation")
                        dims = dims[::-1]
                    if abs(dims[0]-a["w"]) > 1e-7 or abs(dims[1]-a["h"]) > 1e-7:
                        issues.append("dimensions")
                if min(a["x"], a["y"], w-a["x"]-a["w"], h-a["y"]-a["h"]) < -1e-7:
                    issues.append("bounds")
                for b in sheet["pieces"][i+1:]:
                    dx = max(a["x"]-b["x"]-b["w"], b["x"]-a["x"]-a["w"])
                    dy = max(a["y"]-b["y"]-b["h"], b["y"]-a["y"]-a["h"])
                    if max(dx, dy) < kerf-1e-7:
                        issues.append("kerf")
        if sorted(found) != sorted(expected) or plan.get("unplaced"):
            issues.append("inventory")
        return issues

    records = []
    with ZipFile(args.reference) as archive:
        for name in sorted(archive.namelist()):
            if not name.startswith("Cases/") or not name.endswith(".json"):
                continue
            case = json.loads(archive.read(name))
            if args.orders and case["order"] not in args.orders:
                continue
            board = case["board"]
            trim, kerf = float(board["trim_mm_each_side"])/10, float(board["kerf_mm"])/10
            w, h = float(board["width_cm"])-2*trim, float(board["length_cm"])-2*trim
            rows = [dict(width_cm=float(p["width_cm"]), length_cm=float(p["length_cm"]),
                         qty=p["qty"], allow_rotation=bool(p["allow_rotation"]), piece_type="Regular",
                         piece_instance_id=p["label"], deduct_edge_thickness=False) for p in case["pieces"]]
            pieces = expand_piece_groups(rows)
            for mode, order in (("best_fit", "area_desc"), ("bottom_left", "long_side_desc"), ("auto_fast", None)):
                started = perf_counter()
                if order:
                    plan = pack_with_stable_kerf(pack_skyline, sort_pieces(pieces, order), w, h, kerf, (mode,))
                else:
                    plan = auto_fast(pieces, w, h, kerf, "CNC Router")
                seconds = perf_counter()-started
                faults = errors(plan, pieces, w, h, kerf)
                records.append(dict(order=case["order"], mode=mode, boards=len(plan["sheets"]),
                                    seconds=seconds, valid=not faults, issues=json.dumps(faults)))
            if args.application:
                from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
                    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
                )
                from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
                command = OptimizeOrderPlanCommand(
                    engine_version="phase1-audit", input_fingerprint=sha256(archive.read(name)).hexdigest(),
                    board=BoardGeometry(w+2*trim, h+2*trim, trim, kerf),
                    optimizer=OptimizerOptions("smart", "CNC Router", args.budget, 40, 30, 30, .09,
                                               alignment_search_budget_sec=min(1, args.budget)),
                    piece_rows=tuple(rows),
                )
                started = perf_counter()
                result = optimize_order_plan(command, engine=DomainCuttingEngineAdapter())
                seconds = perf_counter()-started
                plan = result.snapshot
                faults = errors(plan, pieces, w, h, kerf)
                for snapshot in result.candidate_snapshots:
                    faults.extend(errors(snapshot, pieces, w, h, kerf))
                    if not snapshot["validation"]["is_valid"]:
                        faults.append("gallery_validation")
                if not plan["validation"]["is_valid"]:
                    faults.append("application_validation")
                if any(plan[k] < trim-1e-9 for k in ("applied_trim_width_cm", "applied_trim_length_cm")):
                    faults.append("trim")
                if args.dxf:
                    # Reuse the existing persisted-snapshot/DXF test contract.
                    # All artifacts remain beside the private benchmark CSV.
                    from almdina_erp.tests.simple_placement_support import assert_snapshot_dxf_roundtrip
                    directory = args.output.parent / (args.output.stem + "-dxf") / case["order"]
                    directory.mkdir(parents=True, exist_ok=False)
                    order_rows = [dict(row, piece_no=i) for i, row in enumerate(rows, 1)]
                    # Independent DXF import numbers boards in display order,
                    # while native packing retains reversed internal sheet_no.
                    # Normalize only these labels on a detached test snapshot;
                    # geometry, instance inventory and the real source stay exact.
                    display_snapshot = deepcopy(plan)
                    for number, sheet in enumerate(display_snapshot["sheets"], 1):
                        sheet["sheet_no"] = number
                    assert_snapshot_dxf_roundtrip(directory, replace(result, snapshot=display_snapshot), rows=order_rows)
                    (directory / "snapshot.json").write_text(json.dumps(plan), encoding="utf-8")
                records.append(dict(order=case["order"], mode="smart_application", boards=len(plan["sheets"]),
                                    seconds=seconds, valid=not faults, issues=json.dumps(faults)))
            print(case["order"], flush=True)
    with args.output.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(records[0]))
        writer.writeheader()
        writer.writerows(records)
    metadata = dict(reference_sha256=sha256(args.reference.read_bytes()).hexdigest(),
                    repo=str(args.repo.resolve()), python=sys.version, platform=platform.platform(),
                    budget=args.budget, orders=len({r["order"] for r in records}),
                    invalid=sum(not r["valid"] for r in records))
    args.output.with_suffix(".meta.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(metadata)


if __name__ == "__main__":
    main()
