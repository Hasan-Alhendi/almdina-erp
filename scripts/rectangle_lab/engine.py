"""Run one case through the production Application port in a fresh interpreter."""

from dataclasses import asdict, dataclass
import importlib.metadata
import json
from pathlib import Path
import platform
import sys
import time

from .geometry import Case, SCALE, geometry_fingerprint, measure, placement, units, validate


@dataclass(frozen=True)
class Settings:
    native: float = 10.0
    alignment: float = 1.0
    alns: float = 10.0
    pattern: float = 10.0
    corner: float = 10.0
    exact_limit: int = 40
    remnant_side_cm: float = 30.0
    remnant_area_m2: float = 0.09
    center_limit: float = 0.0
    edge_protection_horizontal_mm: float = 0.0
    edge_protection_vertical_mm: float = 0.0
    max_events: int = 30000
    max_geometry_bytes: int = 16 * 1024 * 1024

    def contract(self):
        return dict(asdict(self), mode="smart", machine="CNC Router", trim_mm=3, kerf_mm=5,
                    rotation=True, mirroring=False, deduct_edge_thickness=False, search_round=0,
                    warm_seeds=0, effective_alignment=min(self.native, self.alignment),
                    effective_alns=min(self.native, self.alns, 10),
                    effective_pattern=min(self.native, self.pattern, 10), effective_corner=0)


def normalize(case, snapshot, expanded):
    mapping = {}
    issues = []
    for p in expanded:
        label, source_idx, *_ = case.pieces[p["source_piece_no"] - 1]
        copy = p["copy_no"]
        instance = f"{label}:{copy}"
        if p["piece_instance_id"] != instance or p["id"] in mapping:
            raise ValueError("MASAR expansion changed instance identity")
        mapping[p["id"]] = dict(label=label, copy=copy, source_idx=source_idx, instance=instance)
    if {(p["label"], p["copy"]) for p in mapping.values()} != case.inventory.keys():
        raise ValueError("MASAR expansion changed inventory")
    for field in ("edge_protection_horizontal_mm", "edge_protection_vertical_mm", "max_centerable_edge_gap_cm"):
        if snapshot.get(field) != 0:
            issues.append(f"positioning_setting:{field}")
    offsets = snapshot.get("final_sheet_positioning", {}).get("sheets", ())
    if len(offsets) != len(snapshot["sheets"]) or any(p["dx_mm"] != 0 or p["dy_mm"] != 0 for p in offsets):
        issues.append("positioning_not_proven_disabled")
    sheets = []
    for s in snapshot["sheets"]:
        if (s.get("resource_kind", "FULL_BOARD") != "FULL_BOARD"
                or s.get("source_type", "Full Board") not in {"Full Board", "FULL_BOARD"}
                or units(s["applied_trim_width_cm"], engine=True) != case.trim
                or units(s["applied_trim_length_cm"], engine=True) != case.trim
                or units(s["w"], engine=True) != case.width - 2 * case.trim
                or units(s["h"], engine=True) != case.length - 2 * case.trim):
            issues.append("MASAR_sheet_dimensions_or_stock_type")
        board = []
        for p in s["pieces"]:
            source = mapping[p["id"]]
            if (source["instance"] != p["piece_instance_id"] or p.get("piece_type") != "Regular"
                    or p.get("mirrored") or p.get("orientation_mirrored")):
                issues.append(f"MASAR_piece_contract:{p['id']}")
            # Native x follows board width, y follows length, both from the usable origin.
            board.append(placement(source["label"], source["copy"],
                                   units(p["y"], engine=True) + case.trim,
                                   units(p["x"], engine=True) + case.trim,
                                   units(p["h"], engine=True), units(p["w"], engine=True), p["rotated"]))
        sheets.append(board)
    issues.extend(validate(case, sheets))
    if not snapshot["validation"]["is_valid"] or snapshot["unplaced"]:
        issues.append("MASAR_validation_failed")
    return dict(valid=not issues, issues=issues, sheets=sheets, mapping=mapping,
                fingerprint=geometry_fingerprint(sheets),
                metrics=measure(case, sheets) if not issues else None,
                rank=snapshot["industrial_rank"], attempts=snapshot["attempts"],
                snapshot=snapshot)


def worker(task):
    sys.path.insert(0, task["engine_root"])
    from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
        BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
    )
    from almdina_erp.almdina_erp.application.cutting.version import ENGINE_VERSION
    from almdina_erp.almdina_erp.domain.cutting.plan_settings import EdgeProtectionPolicy, PlanSettings
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
    from scripts.benchmark_abc import peak_rss_kib

    case = Case.load(task["case"])
    settings = Settings(**task["settings"])
    rows = tuple(dict(piece_instance_id=label, piece_type="Regular", allow_rotation=True, qty=qty,
                      length_cm=length / SCALE, width_cm=width / SCALE, deduct_edge_thickness=False)
                 for label, _, length, width, qty in case.pieces)
    command = OptimizeOrderPlanCommand(
        engine_version=ENGINE_VERSION, input_fingerprint=task["identity"]["input"],
        board=BoardGeometry(case.width / SCALE, case.length / SCALE, case.trim / SCALE, case.kerf / SCALE),
        plan_settings=PlanSettings("smart", "CNC Router", settings.native, 5, 3, deduct_edge_thickness=False),
        optimizer=OptimizerOptions(
            "smart", "CNC Router", settings.native, settings.exact_limit,
            settings.remnant_side_cm, settings.remnant_side_cm, settings.remnant_area_m2,
            max_centerable_edge_gap_cm=settings.center_limit,
            alignment_search_budget_sec=settings.alignment, alns_search_budget_sec=settings.alns,
            pattern_search_budget_sec=settings.pattern, corner_search_budget_sec=settings.corner,
            edge_protection=EdgeProtectionPolicy(settings.edge_protection_horizontal_mm,
                                                settings.edge_protection_vertical_mm)),
        piece_rows=rows)
    report = None
    if task["identity"]["trace"]:
        from almdina_erp.almdina_erp.application.cutting.search_report import SearchReport
        from almdina_erp.almdina_erp.domain.cutting.search_trace import observe_search

        report = SearchReport(max_events=settings.max_events, max_geometry_bytes=settings.max_geometry_bytes,
                              engine_version=ENGINE_VERSION, git_sha=task["identity"]["git_sha"],
                              witness_context="Independent MASAR_RECTANGLE_V1 Application benchmark",
                              input_fingerprint=command.input_fingerprint,
                              settings_fingerprint=task["identity"]["settings"])
    started = time.perf_counter()
    if report is None:
        outcome = optimize_order_plan(command, engine=DomainCuttingEngineAdapter())
    else:
        with observe_search(report):
            outcome = optimize_order_plan(command, engine=DomainCuttingEngineAdapter())
    elapsed = time.perf_counter() - started
    peak = peak_rss_kib()
    alternatives = list(outcome.candidate_snapshots or (outcome.snapshot,))
    selected = normalize(case, outcome.snapshot, outcome.expanded_pieces)
    candidates = [normalize(case, s, outcome.expanded_pieces) for s in alternatives]
    if report is not None:
        report.gallery([], alternatives, "published_preview")
        trace = report.export()
    else:
        trace = None
    return dict(status="valid" if selected["valid"] and all(c["valid"] for c in candidates) else "invalid",
                engine_version=ENGINE_VERSION, selected=selected, candidates=candidates,
                search_seconds=elapsed, search_peak_rss_kib=peak, trace=trace,
                worker_peak_rss_kib=peak_rss_kib())


def environment():
    packages = sorted((d.metadata["Name"], d.version) for d in importlib.metadata.distributions()
                      if d.metadata["Name"])
    return dict(python=sys.version, implementation=platform.python_implementation(),
                os=platform.platform(), cpu=platform.processor(), packages=packages)


if __name__ == "__main__":
    task = json.load(sys.stdin)
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps(worker(task), ensure_ascii=False, allow_nan=False))
