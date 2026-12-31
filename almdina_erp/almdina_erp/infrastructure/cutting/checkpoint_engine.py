"""Opt-in experimental rectangle engine at the existing domain port."""
from __future__ import annotations

import json
import logging
import math
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import time
from decimal import Decimal

from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
    CalculationCancelled,
    check_cancelled,
)
from almdina_erp.almdina_erp.domain.cutting.evaluation import (
    evaluate_plan, placement_permission_errors, validate_plan,
)
from almdina_erp.almdina_erp.domain.cutting.optimizer import (
    _free_rectangles_for_sheet, enrich_plan_metrics,
)
from almdina_erp.almdina_erp.domain.cutting.plan_portfolio import manufacturing_export_rejection
from almdina_erp.almdina_erp.domain.cutting.primitives import create_sheet, make_placed_piece
from almdina_erp.almdina_erp.domain.cutting.machining_overlay import MACHINING_ADDONS
from .guillotine_proof import is_guillotine
from .checkpoint_geometry import supports_envelope, corner_errors, special_errors, glass_errors, prove_envelope_clearance

LOGGER = logging.getLogger(__name__)
ROOT = Path(__file__).resolve().parent / "checkpoint122"


from ...domain.cutting.search_trace import trace_event, traced, candidate as record_candidate


def enabled():
    return os.environ.get("MASAR_NESTING_ENGINE") == "checkpoint122"


def eligible(pieces, machine_type, selected_mode, budget, mirroring_allowed,
             seed_plans, search_round, research_abc):
    if os.name != "posix":
        reason = "platform"
    elif machine_type not in {"Auto", "CNC Router", "Panel Saw"}:
        reason = "machine"
    elif selected_mode != "Smart Search":
        reason = "mode"
    elif not math.isfinite(budget) or budget < 3:
        reason = "budget"
    elif mirroring_allowed:
        reason = "standalone_mirroring"
    elif seed_plans or search_round:
        reason = "continuation"
    elif research_abc is not None:
        reason = "research_policy"
    elif not pieces:
        reason = "empty_order"
    else:
        for piece in pieces:
            if not supports_envelope(piece, machine_type):
                reason = "unsupported_envelope"
            elif piece.get("resource_kind", "FULL_BOARD") != "FULL_BOARD":
                reason = "stock_resource"
            elif piece.get("extra_double"):
                reason = "double_piece"
            elif machine_type == "Panel Saw" and (piece.get("liner_specs_json")
                    or any(piece.get(addon.enabled_field) for addon in MACHINING_ADDONS)):
                reason = "panel_saw_addon"
            else:
                continue
            trace_event("eligibility", name="checkpoint122", status="INELIGIBLE",
                        reason=reason, piece_instance_id=piece.get("piece_instance_id"))
            return False
        return True
    trace_event("eligibility", name="checkpoint122", status="INELIGIBLE", reason=reason)
    return False


def _precise(value, digits):
    value = Decimal(str(value))
    rounded = value.quantize(Decimal(1).scaleb(-digits))
    if not value.is_finite() or abs(value - rounded) > Decimal("0.00000001"):
        raise ValueError("unsupported dimension precision")
    return str(rounded)


def _case(pieces, width, length, kerf):
    # Native Application already removed mandatory trim from both axes.
    return {
        "board": {"width_cm": _precise(width, 4), "length_cm": _precise(length, 4),
                  "kerf_mm": _precise(Decimal(str(kerf)) * 10, 3),
                  "trim_mm_each_side": 0, "stock_quantity": len(pieces)},
        "pieces": [{"label": str(i), "width_cm": _precise(p["width_cm"], 4),
                    "length_cm": _precise(p["length_cm"], 4), "qty": 1,
                    "allow_rotation": bool(p.get("allow_rotation"))}
                   for i, p in enumerate(pieces)],
    }


def worker_available():
    return os.name == 'posix' and bool(shutil.which("node")) and all(
        os.access(ROOT / "cpp" / name, os.X_OK) for name in ("construct115c", "construct115d")
    )


def _last_complete_incumbent(output):
    """A killed worker can leave one truncated trailing frame."""
    for line in reversed(output.splitlines()):
        try:
            frame = json.loads(line)
            plan = frame["incumbent"]
            if not isinstance(plan, dict):
                continue
        except (ValueError, KeyError, TypeError):
            continue
        return dict(plan, settings_trace={"worker_stop": "timeout_incumbent", "stage": frame.get("stage")})
    return None


@traced("_invoke")
def _invoke(case, budget, machine_type, exact_piece_limit, *, capture_portfolio=False, target_boards=None):
    if not worker_available():
        trace_event("eligibility", status="INELIGIBLE", reason="helpers_missing")
        raise RuntimeError("checkpoint122 helpers not installed")
    env = dict(os.environ)
    for key in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
        env[key] = "1"
    # Keep the whole descendant process group within the timeout; the worker's
    # internal solver deadlines alone are not a wall-clock guarantee.
    trace_event("worker_start", name="checkpoint122", budget_sec=budget, machine=machine_type,
                exact_limit=exact_piece_limit, board=case.get("board"), part_count=len(case.get("pieces", ())),
                capture_portfolio=capture_portfolio)
    with subprocess.Popen(
        [os.environ.get("MASAR_NESTING_PYTHON") or sys.executable, "-I", "-c",
         "import sys,runpy; sys.path.insert(0,sys.argv[1]); runpy.run_path(sys.argv[1]+'/worker.py',run_name='__main__')",
         str(ROOT)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, env=env, start_new_session=True,
    ) as proc:
        payload = json.dumps({"case": case, "budget": max(.1, budget - .75),
                              "machine_type": machine_type, "exact_piece_limit": exact_piece_limit,
                              "capture_portfolio": capture_portfolio,
                              "target_boards": target_boards})
        deadline = time.monotonic() + max(0.1, float(budget))
        out = ""
        try:
            first = True
            while True:
                check_cancelled()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(proc.args, budget)
                try:
                    out, _ = proc.communicate(
                        payload if first else None,
                        timeout=min(0.1, remaining),
                    )
                    break
                except subprocess.TimeoutExpired:
                    first = False
                    continue
        except BaseException as error:
            trace_event("worker_error", error=type(error).__name__,
                        status="TIMEOUT" if isinstance(error, subprocess.TimeoutExpired) else "FAILED")

            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            partial, _ = proc.communicate()
            if isinstance(error, subprocess.TimeoutExpired):
                incumbent = _last_complete_incumbent(partial)
                if incumbent is not None:
                    trace_event("worker_end", name="checkpoint122", status="TIMEOUT_INCUMBENT",
                                settings=incumbent["settings_trace"], boards=incumbent["boards"])
                    return incumbent
            raise
        if proc.returncode:
            trace_event("worker_error", exit_code=proc.returncode, status="FAILED")
            raise RuntimeError("checkpoint122 worker failed")
    result = json.loads(out.splitlines()[-1])
    trace_event("worker_end", name="checkpoint122", settings=result.get("settings_trace"),
                boards=result.get("boards"), status="COMPLETED")
    return result


@traced("_materialize")
def _materialize(result, pieces, width, length, kerf, remnant, machine_type="CNC Router"):
    if (result["requested"] != len(pieces) or result["unplaced"] != 0
            or result["boards"] != len(result["sheets"]) or not result["sheets"]
            or len(result["sheets"]) > len(pieces)):
        raise ValueError("incomplete candidate")
    byid = {f"{i}:{i}:1": p for i, p in enumerate(pieces)}
    sheets = []
    for i, rows in enumerate(result["sheets"], 1):
        if not rows:
            raise ValueError("empty candidate sheet")
        sheet = create_sheet(i, width, length)
        for p in rows:
            original = byid.pop(p["id"])
            w, h = float(p["h"]), float(p["w"])
            x, y = float(p["y"]), float(p["x"])
            if not all(map(math.isfinite, (w, h, x, y))):
                raise ValueError("non-finite candidate geometry")
            ow, oh = original["width_cm"], original["length_cm"]
            rotated = not (abs(w-ow) <= 1e-8 and abs(h-oh) <= 1e-8)
            if rotated and (not original.get("allow_rotation")
                            or abs(w-oh) > 1e-8 or abs(h-ow) > 1e-8):
                raise ValueError("candidate dimension or rotation")
            sheet["pieces"].append(make_placed_piece(original, x, y, w, h, rotated))
        sheet["free_rects"] = _free_rectangles_for_sheet(sheet)
        sheets.append(sheet)
    if byid:
        raise ValueError("missing candidate identity")
    prove_envelope_clearance(sheets, kerf)
    method = "Guillotine Short Axis" if machine_type == "Panel Saw" else "MaxRects Best Short Side"
    if machine_type == "Panel Saw" and not is_guillotine(sheets, kerf):
        raise ValueError("candidate is not guillotine separable")
    raw = evaluate_plan({"sheets": sheets, "unplaced": []}, pieces, width, length,
                        "MASAR Checkpoint 122", method, 3)
    raw = enrich_plan_metrics(raw, method, machine_type, *remnant)
    errors = validate_plan(raw, pieces, width, length, kerf_cm=kerf)
    errors += placement_permission_errors(raw, pieces, mirroring_allowed=False)
    errors += corner_errors(raw, pieces)
    errors += special_errors(raw, pieces, kerf)
    errors += glass_errors(raw, pieces, kerf)
    if errors or manufacturing_export_rejection(raw):
        raise ValueError("native manufacturing gate rejected candidate")
    raw["kerf_cm"] = kerf
    return raw


@traced("try_optimize")
def try_optimize(pieces, width, length, kerf, budget, remnant, machine_type, exact_piece_limit, capture_portfolio=False):
    started = time.monotonic()
    try:
        # Reserve part of the original search allocation for native fallback.
        candidate_budget = budget * .7
        result = _invoke(_case(pieces, width, length, kerf), candidate_budget,
                         machine_type, max(0, int(exact_piece_limit)),
                         **({"capture_portfolio": True} if capture_portfolio else {}))
        plan = _materialize(result, pieces, width, length, kerf, remnant, machine_type)
        plan["smart_search"] = {"experiment_engine": "checkpoint122",
                                "experiment_engine_status": "accepted",
                                "experiment_budget_sec": candidate_budget,
                                "experiment_settings": result.get("settings_trace", {}),
                                "geometry_search_model": "outer_envelope",
                                "corner_pieces": sum(p.get("piece_type") in {"Clipped Corner", "L-Shaped Corner"} for p in pieces),
                                "special_pieces": sum(p.get("piece_type") == "Special" for p in pieces),
                                "glass_pieces": sum(p.get("piece_type") == "Glass" for p in pieces),
                                "experiment_seconds": round(time.monotonic()-started, 3)}
        if capture_portfolio:
            # Worker stage proposals are untrusted until each one passes the
            # same independent materialization and manufacturing gate.
            alternatives = []
            for entry in result.get('portfolio_candidates', ())[:8]:
                try:
                    candidate = _materialize(entry['plan'], pieces, width, length, kerf, remnant, machine_type)
                    candidate['checkpoint_stage'] = str(entry['stage'])
                    alternatives.append(candidate)
                    record_candidate(candidate, "checkpoint_stage", stage=candidate["checkpoint_stage"])
                except (ValueError, KeyError, TypeError, ArithmeticError, RuntimeError) as exc:
                    trace_event("worker_error", reason="stage_rejected", error=type(exc).__name__)
                    LOGGER.warning("checkpoint122 stage rejected: %s", type(exc).__name__)
            plan['smart_candidates'] = alternatives
        LOGGER.info("checkpoint122 candidate accepted by raw native gate")
        return plan
    except CalculationCancelled:
        raise
    except (OSError, ValueError, ArithmeticError, KeyError, TypeError, RuntimeError, subprocess.SubprocessError) as exc:
        trace_event("fallback", name="checkpoint122", error=type(exc).__name__)
        LOGGER.warning("checkpoint122 fallback: %s", type(exc).__name__)
        return None
