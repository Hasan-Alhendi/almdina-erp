"""Run isolated research arms. Only this entry point can load reference layouts."""

from argparse import ArgumentParser
from dataclasses import asdict, replace
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import time

from .analysis import trace_sheets
from .engine import Settings, environment, normalize, worker
from .geometry import Case, SCALE, canonical, digest, geometry_fingerprint, validate
from .policies import (abc_worker, auto_validity_worker, multi_seed_worker, ordered_worker,
                       portfolio_worker, repack_worker)
from .reference import read_cases
from .run import ROOT, checked, envelope, outside_repo, source_hash, store_once


def as_seed(case, sheets, expanded, *, source="Cutting"):
    from almdina_erp.almdina_erp.domain.cutting.optimizer import _candidate_methods
    from almdina_erp.almdina_erp.domain.cutting.primitives import make_placed_piece

    if issues := validate(case, sheets):
        raise ValueError(f"invalid reference seed: {issues}")
    by_id = {p["piece_instance_id"]: p for p in expanded}
    width = (case.width - 2*case.trim) / SCALE
    height = (case.length - 2*case.trim) / SCALE
    return dict(sheets=[dict(sheet_no=index, w=width, h=height, pieces=[
        make_placed_piece(by_id[f'{p["label"]}:{p["copy"]}'], (p["y"] - case.trim) / SCALE,
                          (p["x"] - case.trim) / SCALE, p["width"] / SCALE,
                          p["length"] / SCALE, p["rotated"] and p["length"] != p["width"]) for p in sheet])
        for index, sheet in enumerate(sheets, 1)], unplaced=[], method_key=_candidate_methods("CNC Router")[0], research_seed_source=source)


def seeded_worker(task):
    from unittest.mock import patch
    from almdina_erp.almdina_erp.domain.cutting.optimizer import enrich_plan_metrics
    from almdina_erp.almdina_erp.infrastructure.cutting import domain_engine

    seed_sheets = task["reference_seed"]
    seed_source = task.get("seed_source", "Cutting")
    case = Case.load(task["case"])
    evidence = dict(source=seed_source, provenance=task.get("seed_provenance"),
                    square_rotations_canonicalized=sum(p["rotated"] and p["length"] == p["width"]
                                                       for sheet in seed_sheets for p in sheet))

    class SeedRejected(ValueError):
        pass
    original = domain_engine.DomainCuttingEngineAdapter

    class SeededAdapter(original):
        def optimize(self, pieces, width, length, kerf, **kwargs):
            plan = as_seed(case, seed_sheets, pieces, source=seed_source)
            plan["kerf_cm"] = kerf
            evidence["domain_errors"] = self.validate(plan, pieces, width, length)
            if evidence["domain_errors"]:
                raise SeedRejected("reference seed failed MASAR Domain validation")
            ranked = enrich_plan_metrics(plan, plan["method_key"], kwargs["machine_type"],
                                         **{k: kwargs[k] for k in ("min_remnant_width_cm",
                                                                 "min_remnant_length_cm", "min_remnant_area_m2")})
            evidence["seed_rank"] = ranked["industrial_rank"]
            evidence["seed_fingerprint"] = geometry_fingerprint(seed_sheets)
            evidence["seed_boards"] = len(seed_sheets)
            return super().optimize(pieces, width, length, kerf, **dict(kwargs, seed_plans=(ranked,)))

    with patch.object(domain_engine, "DomainCuttingEngineAdapter", SeededAdapter):
        result = worker(task)
    evidence["retained_visible"] = any(c["fingerprint"] == evidence["seed_fingerprint"] for c in result["candidates"])
    evidence["selected_boards"] = len(result["selected"]["sheets"])
    evidence["selected_rank"] = result["selected"]["rank"]
    return dict(result, seed=evidence)


def cp_sat_hints(case, sheets, expanded):
    if issues := validate(case, sheets):
        raise ValueError(f"CP-SAT hint failed independent validation: {issues}")
    keys = [p["piece_instance_id"] for p in expanded]
    indexed = [{f'{p["label"]}:{p["copy"]}': p for p in board} for board in sheets]
    first = next(i for i, board in enumerate(indexed) if keys[0] in board)
    indexed[0], indexed[first] = indexed[first], indexed[0]
    hints = {}
    for i, key in enumerate(keys):
        for j, board in enumerate(indexed):
            hints[f"present_{i}_{j}"] = int(key in board)
            if p := board.get(key):
                hints[f"x_{i}_{j}"] = (p["y"] - case.trim) // 100
                hints[f"y_{i}_{j}"] = (p["x"] - case.trim) // 100
                hints[f"rot_{i}"] = int(p["rotated"] and p["length"] != p["width"])
    return hints


def cp_sat_worker(task):
    from unittest.mock import patch
    from ortools.sat.python import cp_model
    from almdina_erp.almdina_erp.domain.cutting.optimizer import _solve_cp_sat
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter

    case = Case.load(task["case"])
    if any(n % 100 for n in (case.length, case.width, *(v for p in case.pieces for v in p[2:4]))):
        return dict(status="ineligible", reason="production CP-SAT uses a whole-millimetre grid")
    engine = DomainCuttingEngineAdapter()
    expanded = engine.expand_pieces([
        dict(piece_instance_id=label, piece_type="Regular", allow_rotation=True, qty=qty,
             length_cm=length / SCALE, width_cm=width / SCALE)
        for label, _, length, width, qty in case.pieces])
    hints = cp_sat_hints(case, task["cp_sat_hint"], expanded) if "cp_sat_hint" in task else {}
    if "cp_sat_hint" in task and any(p[k] % 100 for s in task["cp_sat_hint"] for p in s for k in ("x", "y")):
        return dict(status="ineligible", reason="reference coordinates exceed CP-SAT millimetre precision")
    original_solve = cp_model.CpSolver.solve
    evidence = {}

    def record_solve(solver, model, *args, **kwargs):
        n = 0
        for index, variable in enumerate(model.proto.variables):
            if variable.name in hints:
                model.add_hint(model.get_int_var_from_proto_index(index), hints[variable.name])
                n += 1
        status = original_solve(solver, model, *args, **kwargs)
        evidence.update(solver_status=solver.status_name(status), solver_seconds=solver.wall_time, hinted_variables=n)
        return status

    started = time.perf_counter()
    with patch.object(cp_model.CpSolver, "solve", record_solve):
        plan = _solve_cp_sat(expanded, (case.width - 2*case.trim)/SCALE, (case.length - 2*case.trim)/SCALE,
                             case.kerf/SCALE, task["upper"], task["budget"])
    elapsed = time.perf_counter() - started
    if not plan:
        return dict(status="no_solution_reported", search_seconds=elapsed, upper=task["upper"], experiment=evidence)
    for sheet in plan["sheets"]:
        sheet.update(applied_trim_width_cm=case.trim/SCALE, applied_trim_length_cm=case.trim/SCALE)
    plan.update(validation={"is_valid": not engine.validate(plan, expanded, (case.width-2*case.trim)/SCALE,
                                                           (case.length-2*case.trim)/SCALE)},
                edge_protection_horizontal_mm=0, edge_protection_vertical_mm=0, max_centerable_edge_gap_cm=0,
                final_sheet_positioning={"sheets": [dict(dx_mm=0, dy_mm=0) for _ in plan["sheets"]]},
                industrial_rank=plan.get("industrial_rank", []), attempts=plan.get("attempts", 0))
    selected = normalize(case, plan, expanded)
    return dict(status="valid" if selected["valid"] else "invalid", search_seconds=elapsed,
                solver_status=plan["solver_status"], upper=task["upper"], selected=selected, experiment=evidence)


def replay_seed(root, case, input_hash):
    from .run import read_checkpoint

    manifest = checked(root / "manifest.json")["build"]
    identity = dict(manifest, order=case.order, input=input_hash, trace=True, repeat=0)
    checkpoint = read_checkpoint(root / "on" / f"{case.order}-0.json", identity)
    trace = checkpoint.get("trace")
    if not trace:
        return None
    checked_poses = set()
    eligible = []
    for event in trace["events"]:
        if event["kind"] != "candidate" or event.get("reason") not in {"batch_shortlist_limit", "completion_limit", "deadline"}:
            continue
        key = event.get("candidate_id")
        if not key or key in checked_poses:
            continue
        checked_poses.add(key)
        candidate = trace["candidates"][key]
        drawing = trace["geometries"].get(candidate["geometry_fingerprint"])
        if not drawing or not candidate["complete"]:
            continue
        try:
            sheets = trace_sheets(case, drawing)
        except (KeyError, TypeError, ValueError):
            continue
        if sheets:
            eligible.append((len(sheets), event["seq"], key, event["reason"], candidate["industrial_rank"], sheets))
    if not eligible:
        return None
    _, seq, key, reason, rank, sheets = min(eligible, key=lambda item: item[:2])
    return dict(reference_seed=sheets, seed_source="MASAR SearchReport", seed_provenance=dict(
        run_id=trace["run_id"], diagnostic_build=root.name, candidate_id=key, event_seq=seq,
        reason=reason, recorded_native_rank=rank, coverage=trace["coverage_manifest"]["status"]))


def run_experiments(args):
    audit = checked(args.audit)
    cases = {case.order: raw for case, raw in read_cases(args.reference)}
    base = Settings(native=args.budget, alignment=0.1, alns=0, pattern=0, corner=0)
    # The unbudgeted projection tail can differ across arms. Keep its elapsed cost in the results.
    arms = dict(native=base, native_alns=replace(base, native=args.budget / 2, alns=args.budget / 2),
                native_pattern=replace(base, native=args.budget / 2, pattern=args.budget / 2),
                combined=replace(base, native=args.budget / 3, alns=args.budget / 3, pattern=args.budget / 3),
                reference_seed=replace(base, native=args.budget / 3, alns=args.budget / 3, pattern=args.budget / 3),
                reference_alns=replace(base, native=args.budget / 2, alns=args.budget / 2),
                reference_pattern=replace(base, native=args.budget / 2, pattern=args.budget / 2))
    arms.update(pattern_then_alns=arms["combined"], multi_seed=arms["combined"],
                repack_control=arms["combined"], without_repack=arms["combined"],
                portfolio_three=arms["combined"], portfolio_eight=arms["combined"],
                auto_validity_control=Settings(native=args.budget), auto_valid_incumbent=Settings(native=args.budget),
                raw_candidate_replay=arms["combined"], raw_replay_control=arms["combined"])
    git_sha = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    provenance = dict(git_sha=git_sha, source=source_hash(ROOT), environment=environment(),
                      experiment_source=digest([sha256(Path(__file__).with_name(name).read_bytes()).hexdigest()
                                                for name in ("experiments.py", "policies.py", "analysis.py")]),
                      raw_trace_run=checked(args.raw_trace_run / "manifest.json")["build"] if args.raw_trace_run else None,
                      audit_archives=audit["archive_hashes"], budget=args.budget, timeout=args.timeout)
    target = args.output / digest(provenance)[:24]
    store_once(target / "manifest.json", envelope(provenance))
    print(target, flush=True)
    for order in args.order:
        raw = cases[order]
        ref = audit["records"][order]
        if ref["split"] != "development":
            raise ValueError(f"{order}: use Development cases for exploratory experiments")
        input_hash = sha256(raw).hexdigest()
        replay = replay_seed(args.raw_trace_run, Case.load(json.loads(raw)), input_hash) if args.raw_trace_run else None
        for repeat in range(args.repetitions):
            ordered = args.arm if repeat % 2 == 0 else args.arm[::-1]
            for arm in ordered:
                path = target / f"{order}-{arm}-{repeat}.json"
                if path.exists():
                    checked(path)
                    continue
                settings = arms.get(arm, base)
                if arm == "adaptive":
                    share = 0.6 if ref["pieces"] > settings.exact_limit else 0.4
                    tail = args.budget * (1 - share) / 2
                    settings = replace(base, native=args.budget * share, alns=tail, pattern=tail)
                identity = dict(input=input_hash, settings=digest(settings.contract()), git_sha=git_sha,
                                trace=arm.startswith("reference_") or arm in {"raw_candidate_replay", "raw_replay_control"},
                                arm=arm, repeat=repeat, order=order)
                task = dict(identity=identity, case=json.loads(raw), settings=asdict(settings), engine_root=str(ROOT),
                            budget=args.budget)
                if arm == "raw_candidate_replay":
                    if replay is None:
                        store_once(path, envelope(dict(identity=identity, status="no_replay_candidate")))
                        continue
                    task.update(replay)
                if arm.startswith("reference_"):
                    task["reference_seed"] = ref["sheets"]
                if arm.startswith("cp_sat"):
                    task["upper"] = ref["metrics"]["boards"] - int(arm == "cp_sat")
                    if arm == "cp_sat_hint":
                        task["cp_sat_hint"] = ref["sheets"]
                    if arm == "cp_sat_witness":
                        witness = next((w for w in audit["witnesses"] if w["order"] == order), None)
                        if witness is None:
                            raise ValueError(f"{order}: no independent witness available to hint")
                        task.update(upper=witness["boards"], cp_sat_hint=witness["sheets"])
                    if task["upper"] < ref["bound"]["boards"]:
                        store_once(path, envelope(dict(identity=identity, status="proven_ineligible")))
                        continue
                process_started = time.perf_counter()
                try:
                    process = subprocess.run([sys.executable, "-E", "-s", "-B", "-m",
                                              "scripts.rectangle_lab.experiments", "--worker"],
                                             cwd=ROOT, input=canonical(task).encode("utf-8"),
                                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=args.timeout)
                    result = (json.loads(process.stdout) if not process.returncode else
                              dict(status="error", error=process.stderr.decode("utf-8", errors="replace")[-6000:]))
                except subprocess.TimeoutExpired:
                    result = dict(status="timeout", timeout_seconds=args.timeout)
                store_once(path, envelope(dict(result, identity=identity,
                                               process_seconds=time.perf_counter()-process_started)))
                print(order, arm, repeat, result["status"], len(result.get("selected", {}).get("sheets", [])), flush=True)


def main():
    if sys.argv[1:] == ["--worker"]:
        task = json.load(sys.stdin)
        arm = task["identity"]["arm"]
        operations = dict(cp_sat=cp_sat_worker, cp_sat_match=cp_sat_worker,
                          cp_sat_hint=cp_sat_worker, cp_sat_witness=cp_sat_worker, pattern_then_alns=ordered_worker, multi_seed=multi_seed_worker,
                          abc_schedule=abc_worker, abc_retention=abc_worker,
                          repack_control=repack_worker, without_repack=repack_worker,
                          portfolio_three=portfolio_worker, portfolio_eight=portfolio_worker,
                          auto_validity_control=auto_validity_worker, auto_valid_incumbent=auto_validity_worker)
        operation = seeded_worker if arm.startswith("reference_") or arm == "raw_candidate_replay" else operations.get(arm, worker)
        sys.stdout.reconfigure(encoding="utf-8")
        print(canonical(operation(task)))
        return
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--audit", type=Path, required=True)
    parser.add_argument("--reference", type=Path, required=True)
    parser.add_argument("--output", type=outside_repo, required=True)
    parser.add_argument("--order", action="append", required=True)
    parser.add_argument("--arm", action="append", required=True,
                        choices=("native", "native_alns", "native_pattern", "combined", "reference_seed",
                                 "reference_alns", "reference_pattern", "cp_sat", "cp_sat_match", "cp_sat_hint",
                                 "cp_sat_witness", "pattern_then_alns",
                                 "multi_seed", "abc_schedule", "abc_retention", "adaptive",
                                 "repack_control", "without_repack", "portfolio_three", "portfolio_eight",
                                 "auto_validity_control", "auto_valid_incumbent", "raw_candidate_replay", "raw_replay_control"))
    parser.add_argument("--budget", type=float, default=3)
    parser.add_argument("--timeout", type=float, default=120)
    parser.add_argument("--repetitions", type=int, default=2)
    parser.add_argument("--raw-trace-run", type=Path)
    args = parser.parse_args()
    if "raw_candidate_replay" in args.arm and not args.raw_trace_run:
        parser.error("raw_candidate_replay requires --raw-trace-run")
    if args.repetitions < 1 or not 0 < args.budget < 60 or not 0 < args.timeout < 3600:
        parser.error("invalid budget, timeout or repetition count")
    run_experiments(args)


if __name__ == "__main__":
    main()
