"""Isolated paired observations on the repository's manufacturing witnesses."""
import argparse
from collections import Counter
import json
from dataclasses import replace
from hashlib import sha256
from pathlib import Path
import platform
import resource
import subprocess
import sys
import time

from zipfile import ZipFile

from benchmark_unified_nesting import (
    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
    verify_gallery_dxf, geometry_signature,
)
from almdina_erp.almdina_erp.application.cutting.inspector import Recorder, digest, replay
from almdina_erp.almdina_erp.application.cutting.version import ENGINE_VERSION
from almdina_erp.almdina_erp.domain.cutting.plan_settings import EdgeProtectionPolicy, PlanSettings
from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups
from almdina_erp.almdina_erp.domain.cutting.system_plan_special_outline import collect_system_plan_special_outline_issues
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


def evidence_problem(path):
    with ZipFile(path) as archive:
        manifest = json.loads(archive.read("manifest.json"))
        raw = archive.read("summary.json")
        if sha256(raw).hexdigest() != manifest["files"]["summary.json"]["sha256"]:
            raise ValueError("summary checksum")
        summary = json.loads(raw)
    settings = summary["settings"]
    pieces = []
    for row in summary["inputs"]:
        piece = expand_piece_groups([dict(row, qty=1)])[0]
        piece.update(row, label=f'{row["source_piece_no"]}.{row["copy_no"]}')
        pieces.append(piece)
    if not pieces:
        raise ValueError("missing engineering inputs")
    replay_hash = digest([{k:v for k,v in piece.items() if k not in ("notes", "display_label")}
                          for piece in pieces])
    options = dict(settings["optimizer"])
    options["edge_protection"] = EdgeProtectionPolicy(**options["edge_protection"])
    command = OptimizeOrderPlanCommand(
        settings["engine_version"], replay_hash, BoardGeometry(**settings["board"]),
        OptimizerOptions(**options), (), PlanSettings(**settings["plan"]),
        allow_piece_mirroring=settings["mirroring"],
    )
    return command, pieces, replay_hash == manifest["input_hash"]


def rows_for_evidence_dxf(pieces):
    groups = {}
    for piece in pieces:
        base_id, separator, copy = piece["piece_instance_id"].rpartition(":")
        if not separator or copy != str(piece["copy_no"]):
            raise ValueError("unrecognized expanded identity")
        group = groups.setdefault(piece["source_piece_no"], dict(piece, piece_instance_id=base_id, qty=0))
        if group["piece_instance_id"] != base_id or piece["copy_no"] != group["qty"] + 1:
            raise ValueError("inconsistent evidence source group")
        group["qty"] += 1
    rows = [groups[number] for number in sorted(groups)]
    profiles = {}
    for row in rows:
        for axis, sides in (("width", ("top", "bottom")), ("long", ("left", "right"))):
            for side in sides:
                field = f"edge_{axis}_{side}"
                if not row.get(field):
                    continue
                override = field + "_type_override"
                name = row.get(override) or row.get(f"edge_{axis}_type") or row.get("edge_type")
                thickness = row.get(f"edge_{axis}_thickness_mm")
                if not name or thickness is None:
                    raise ValueError("unrecorded edge profile")
                profile = dict(name=name, thickness_mm=thickness, disabled=0)
                if profiles.setdefault(name, profile) != profile:
                    raise ValueError("inconsistent recorded edge profile")
                row[override] = name
    return rows, profiles


def measure(name, mode, budget, directory, repeat, evidence_path=None):
    engine = V1DomainCuttingEngineAdapter()
    hash_matches = None
    if evidence_path:
        from copy import deepcopy
        command, pieces, hash_matches = evidence_problem(evidence_path)
        engine.expand_pieces = lambda _: deepcopy(pieces)
    else:
        width, height, trim, rows = problem(name)
        command = OptimizeOrderPlanCommand(
            ENGINE_VERSION, digest(rows), BoardGeometry(width, height, trim, .3),
            OptimizerOptions("smart", "CNC Router", budget, 20, 30, 30, .09,
                             alignment_search_budget_sec=.1),
            tuple(rows), allow_piece_mirroring=name != "rectangles-42",
        )
    if budget is not None:
        command = replace(command, optimizer=replace(command.optimizer, time_limit_sec=budget),
                          plan_settings=replace(command.plan_settings, optimization_time_limit_sec=budget)
                          if command.plan_settings else None)
    recorder = Recorder(mode, version=ENGINE_VERSION)
    optimize = engine.optimize
    engine_elapsed = 0.

    def timed_optimize(*args, **kwargs):
        nonlocal engine_elapsed
        started = time.monotonic()
        try:
            return optimize(*args, **kwargs)
        finally:
            engine_elapsed += time.monotonic() - started

    engine.optimize = timed_optimize
    wall, cpu = time.monotonic(), time.process_time()
    with observe_search(recorder if mode != "off" else None):
        try:
            outcome = optimize_order_plan(command, engine=engine)
        except RuntimeError as error:
            if not evidence_path or str(error) != "V1 did not certify a candidate within the requested budget":
                raise
            outcome, gallery = None, ()
            recorder.failure("no_certified_candidate", error)
        else:
            gallery = outcome.candidate_snapshots or (outcome.snapshot,)
            for snapshot in gallery:
                recorder.publish(snapshot)
    elapsed = time.monotonic() - wall
    parent_cpu = time.process_time() - cpu
    report = recorder.report() if mode != "off" else None
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    children = resource.getrusage(resource.RUSAGE_CHILDREN)
    expected = Counter(p["piece_instance_id"] for p in (outcome.expanded_pieces if outcome else pieces))
    for plan in gallery:
        actual = Counter(p["piece_instance_id"] for sheet in plan["sheets"] for p in sheet["pieces"])
        if actual != expected or not plan["validation"]["is_valid"]:
            raise ValueError("invalid gallery")
    approval_blocks = sum(bool(collect_system_plan_special_outline_issues(p)) for p in gallery)
    has_raw_stock = evidence_path and any(p["piece_type"] == "Special"
                                          and not p.get("special_shape_geometry_json")
                                          for p in pieces)
    if has_raw_stock and gallery and approval_blocks != len(gallery):
        raise ValueError("expected that the undrawn Special blocks approval")
    if evidence_path:
        rows, profiles = rows_for_evidence_dxf(pieces) if not has_raw_stock else ([], {})
        dxf = [] if has_raw_stock else verify_gallery_dxf(
            gallery, rows, preserve_identity=True, edge_profiles=profiles)
    else:
        dxf = verify_gallery_dxf(gallery, rows)
    if not evidence_path and not all(item["passed"] for item in dxf):
        raise ValueError(dxf)
    result = dict(case=name, mode=mode, repeat=repeat, budget_sec=command.optimizer.time_limit_sec, pieces=sum(expected.values()),
                  runtime=platform.python_version(), engine=ENGINE_VERSION,
                  wall_ms=round(elapsed*1000, 3), engine_wall_ms=round(engine_elapsed*1000, 3),
                  parent_cpu_ms=round(parent_cpu*1000, 3),
                  child_cpu_ms=round((children.ru_utime+children.ru_stime)*1000, 3),
                  peak_kib=peak, child_peak_kib=children.ru_maxrss,
                  boards=outcome.required_boards if outcome else None,
                  geometry=geometry_signature(outcome.snapshot) if outcome else None,
                  gallery=len(gallery), dxf_verified=sum(item["passed"] for item in dxf),
                  dxf_failures=[item["reason"] for item in dxf if not item["passed"]],
                  approval_blocks=approval_blocks,
                  original_input_hash_matches=hash_matches)
    if outcome is not None:
        result["industrial_metrics"] = outcome.snapshot["industrial_metrics"]
        result["industrial_rank"] = outcome.snapshot["industrial_rank"]
        result["mirroring_allowed"] = command.allow_piece_mirroring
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
        result["checkpoint_retained"] = sum(c.get("operator") == "checkpoint122" and c.get("reason") == "retained"
                                             for c in report["candidates"])
        result["handoffs"] = [(e.get("operator"), e.get("inputs")) for e in report["events"]
                              if e["kind"] == "operator_start"]
        result.update(status=report["coverage"]["status"], lost=report["coverage"]["lost"],
                      errors=report["coverage"]["errors"], bytes=len(evidence),
                      events=len(report["events"]), frames=len(report["geometry"]["frames"]),
                      observer_ms=report["performance"]["observer_ms"])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path)
    cases = (*FIXTURES, "recorded-evidence")
    parser.add_argument("--case", choices=cases, nargs="+")
    parser.add_argument("--evidence", type=Path, help="Local Inspector evidence ZIP for an archived order.")
    parser.add_argument("--mode", choices=("off", "summary", "full"), nargs="+", default=("off", "full"))
    parser.add_argument("--budget", type=float)
    parser.add_argument("--repeat", type=int, default=1)
    parser.add_argument("--child", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    args.case = args.case or (("recorded-evidence",) if args.evidence else FIXTURES)
    if (args.evidence and tuple(args.case) != ("recorded-evidence",)
            or not args.evidence and "recorded-evidence" in args.case):
        parser.error("--evidence is only for the recorded-evidence case")
    if args.budget is None and not args.evidence:
        args.budget = 3
    args.output.mkdir(parents=True, exist_ok=True)
    if args.child:
        print(json.dumps(measure(args.case[0], args.mode[0], args.budget, args.output, args.repeat, args.evidence)))
        return
    results = []
    for name in args.case:
        for index in range(1, args.repeat+1):
            for mode in args.mode:
                data = subprocess.check_output([
                    sys.executable, __file__, "--child", "--case", name, "--mode", mode,
                    "--repeat", str(index), "--output", str(args.output),
                    *(["--budget", str(args.budget)] if args.budget is not None else []),
                    *(["--evidence", str(args.evidence)] if args.evidence else []),
                ], timeout=(args.budget or 120)+90)
                result = json.loads(data)
                results.append(result)
                print(name, mode, result["wall_ms"], result["boards"], result.get("status"), flush=True)
                (args.output / "observations.json").write_text(json.dumps(results, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
