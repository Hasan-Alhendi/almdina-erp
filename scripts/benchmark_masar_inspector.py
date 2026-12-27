"""Isolated paired observations on the repository's manufacturing witnesses."""
import argparse
from collections import Counter
import json
from pathlib import Path
import platform
import resource
import subprocess
import sys
import time

from benchmark_unified_nesting import (
    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
    verify_gallery_dxf, geometry_signature,
)
from almdina_erp.almdina_erp.application.cutting.inspector import Recorder, digest, replay
from almdina_erp.almdina_erp.application.cutting.version import ENGINE_VERSION
from almdina_erp.almdina_erp.domain.cutting.search_trace import observe_search
from almdina_erp.almdina_erp.infrastructure.cutting.v1_domain_engine import V1DomainCuttingEngineAdapter
from almdina_erp.almdina_erp.presentation.cutting.inspector import bundle, html
from almdina_erp.tests.geometry_nesting_cases import CASES, source_rows

FIXTURES = ("P5-realistic-mixed", "P5-L-addon", "P5-clip-different", "P5-many-guests", "rectangles-42")


def problem(name):
    if name == "rectangles-42":
        from almdina_erp.tests.test_final_cut_line_alignment import _three_sheet_dxf_geometry_witness
        pieces, _ = _three_sheet_dxf_geometry_witness()
        rows = [dict(width_cm=p["width_cm"], length_cm=p["length_cm"], qty=1,
                     piece_type="Regular", piece_instance_id=f"smart:{index}")
                for index, p in enumerate(pieces, 1)]
        return 122, 244, 0, rows
    width, length, trim, _ = CASES[name]
    return width, length, trim, [dict(p, piece_instance_id=f"smart:{i}")
                                for i, p in enumerate(source_rows(name), 1)]


def measure(name, mode, budget, directory, repeat):
    width, height, trim, rows = problem(name)
    command = OptimizeOrderPlanCommand(
        ENGINE_VERSION, digest(rows), BoardGeometry(width, height, trim, .3),
        OptimizerOptions("smart", "CNC Router", budget, 20, 30, 30, .09,
                         alignment_search_budget_sec=.1),
        tuple(rows), allow_piece_mirroring=name != "rectangles-42",
    )
    engine = V1DomainCuttingEngineAdapter()
    recorder = Recorder(mode, version=ENGINE_VERSION)
    wall, cpu = time.monotonic(), time.process_time()
    with observe_search(recorder if mode != "off" else None):
        outcome = optimize_order_plan(command, engine=engine)
        gallery = outcome.candidate_snapshots or (outcome.snapshot,)
        for snapshot in gallery:
            recorder.publish(snapshot)
    elapsed = time.monotonic() - wall
    parent_cpu = time.process_time() - cpu
    report = recorder.report() if mode != "off" else None
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    children = resource.getrusage(resource.RUSAGE_CHILDREN)
    expected = Counter(p["piece_instance_id"] for p in outcome.expanded_pieces)
    for plan in gallery:
        actual = Counter(p["piece_instance_id"] for sheet in plan["sheets"] for p in sheet["pieces"])
        if actual != expected or not plan["validation"]["is_valid"]:
            raise ValueError("invalid gallery")
    dxf = verify_gallery_dxf(gallery, rows)
    if not all(item["passed"] for item in dxf):
        raise ValueError(dxf)
    result = dict(case=name, mode=mode, repeat=repeat, budget_sec=budget, pieces=sum(expected.values()),
                  runtime=platform.python_version(), engine=ENGINE_VERSION,
                  wall_ms=round(elapsed*1000, 3), parent_cpu_ms=round(parent_cpu*1000, 3),
                  child_cpu_ms=round((children.ru_utime+children.ru_stime)*1000, 3),
                  peak_kib=peak, child_peak_kib=children.ru_maxrss,
                  boards=outcome.required_boards, geometry=geometry_signature(outcome.snapshot),
                  gallery=len(gallery), dxf_verified=len(dxf))
    if report is not None:
        for frame in report["geometry"]["frames"]:
            replay(report["geometry"], frame)
        if mode == "full" and not all(c.get("frame") for c in report["candidates"] if c["reason"] == "published"):
            raise ValueError("missing final geometry")
        evidence = bundle(report)
        if len(evidence) > 12_000_000:
            raise ValueError("evidence exceeds size contract")
        label = f"{name}-{mode}-{repeat}"
        (directory / (label + ".zip")).write_bytes(evidence)
        (directory / (label + ".html")).write_bytes(html(report))
        result.update(status=report["coverage"]["status"], lost=report["coverage"]["lost"],
                      errors=report["coverage"]["errors"], bytes=len(evidence),
                      events=len(report["events"]), frames=len(report["geometry"]["frames"]),
                      observer_ms=report["performance"]["observer_ms"])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--case", choices=FIXTURES, nargs="+", default=FIXTURES)
    parser.add_argument("--mode", choices=("off", "summary", "full"), nargs="+", default=("off", "full"))
    parser.add_argument("--budget", type=float, default=3)
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    if args.child:
        print(json.dumps(measure(args.case[0], args.mode[0], args.budget, args.output, args.repeat)))
        return
    results = []
    for name in args.case:
        for index in range(1, args.repeat+1):
            for mode in args.mode:
                data = subprocess.check_output([
                    sys.executable, __file__, "--child", "--case", name, "--mode", mode,
                    "--budget", str(args.budget), "--repeat", str(index), "--output", str(args.output),
                ], timeout=args.budget+90)
                result = json.loads(data)
                results.append(result)
                print(name, mode, result["wall_ms"], result["boards"], result.get("status"), flush=True)
                (args.output / "observations.json").write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
