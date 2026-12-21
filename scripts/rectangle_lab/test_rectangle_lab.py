import json
from pathlib import Path
import subprocess
import sys
import time

import pytest

from scripts.rectangle_lab.analysis import match_boards
from scripts.rectangle_lab.ranking import contour_demand, evaluate
from scripts.rectangle_lab.engine import Settings, normalize
from scripts.rectangle_lab.geometry import Case, largest_free, placement, units, validate
from scripts.rectangle_lab.reference import lower_bound, reference_sheets
from scripts.rectangle_lab import run


def rectangle_case():
    return Case("26-00001", 10000, 8000, 3,
                (("P0001", 15, 4000, 2000, 1), ("P0002", 16, 4000, 2000, 1)))


@pytest.mark.parametrize("policy", ["ordered_worker", "multi_seed_worker"])
def test_research_adapters_use_the_mandatory_trim_application_contract(policy):
    from dataclasses import asdict
    from scripts.rectangle_lab import policies

    task = dict(
        engine_root=str(run.ROOT),
        settings=asdict(Settings(native=.2, alignment=0, alns=.1, pattern=.1, corner=0)),
        identity=dict(input="synthetic-policy-contract", trace=False),
        case=dict(profile="MASAR_RECTANGLE_V1", order="26-00001", requested=2,
                  board=dict(length_cm="10", width_cm="8", stock_quantity=3,
                             trim_mm_each_side="3", kerf_mm="5"),
                  pieces=[dict(label="P0001", source_idx=1, length_cm="4", width_cm="2",
                               qty=2, allow_rotation=True)]),
    )
    result = getattr(policies, policy)(task)
    assert result["status"] == "valid"
    assert result["selected"]["valid"]
    assert all(candidate["valid"] for candidate in result["candidates"])
    assert len(result["selected"]["mapping"]) == 2
    if policy == "ordered_worker":
        assert {"pattern", "alns", "alns_start"} <= result["experiment"].keys()
    else:
        assert result["experiment"]["seed_count"] >= 1
        assert result["experiment"]["alns_stages"]


def test_rotated_non_square_board_and_identity():
    case = rectangle_case()
    expanded = [dict(id=index, source_piece_no=index, copy_no=1, piece_instance_id=f"P{index:04}:1")
                for index in (1, 2)]
    snapshot = dict(edge_protection_horizontal_mm=0, edge_protection_vertical_mm=0,
                    max_centerable_edge_gap_cm=0, final_sheet_positioning={"sheets": [dict(dx_mm=0, dy_mm=0)]},
                    industrial_rank=[0, 1], attempts=0,
                    validation={"is_valid": True}, unplaced=[], sheets=[
                        dict(w=7.4, h=9.4, applied_trim_width_cm=.3, applied_trim_length_cm=.3, pieces=[
                            dict(id=1, piece_instance_id="P0001:1", piece_type="Regular",
                                 x=0, y=0, w=4, h=2, rotated=True),
                            dict(id=2, piece_instance_id="P0002:1", piece_type="Regular",
                                 x=0, y=2.5, w=2, h=4, rotated=False)])])
    result = normalize(case, snapshot, expanded)
    assert result["valid"]
    assert result["mapping"][1]["source_idx"] == 15
    a, b = result["sheets"][0]
    assert a == placement("P0001", 1, 300, 300, 2000, 4000, True)
    assert b == placement("P0002", 1, 2800, 300, 4000, 2000, False)
    b["label"] = "P0001"
    assert "inventory_missing_duplicate_or_unknown" in validate(case, result["sheets"])
    snapshot["final_sheet_positioning"]["sheets"][0]["dx_mm"] = 0.1
    assert "positioning_not_proven_disabled" in normalize(case, snapshot, expanded)["issues"]


def test_reference_quantity_numbering_and_kerf():
    case = Case("26-00001", 10000, 8000, 2, (("P0001", 1, 4000, 2000, 4),))
    part = dict(label="P0001", x_cm="0.3", y_cm="0.3", length_cm="4", width_cm="2", rotated=False)
    sheets = reference_sheets([dict(quantity=2, pieces=[part, dict(part, x_cm="4.8")])])
    assert [p["copy"] for s in sheets for p in s] == [1, 2, 3, 4]
    assert validate(case, sheets) == []
    sheets[1][1]["x"] -= 1
    assert any(issue.endswith(":kerf") for issue in validate(case, sheets))
    sheets[0][0]["x"] -= 1
    assert any(issue.endswith(":trim_or_boundary") for issue in validate(case, sheets))


def test_geometric_metrics_and_matching():
    case = rectangle_case()
    a = placement("P0001", 1, 300, 300, 4000, 2000, False)
    b = placement("P0002", 1, 4800, 300, 4000, 2000, False)
    sheet = [a, b]
    assert largest_free(case, sheet)["area"] == 9400*5400
    assert largest_free(case, sheet, kerf_clearance=True)["area"] == 9400*4900
    network = contour_demand([sheet])
    assert (network["length_mm"], network["longest_mm"], network["segments"], network["components"]) == (255, 90, 5, 1)
    assert [(p["cutting"], p["masar"]) for p in match_boards([[a], [b]], [[b], [a]])] == [(1, 2), (2, 1)]
    assert lower_bound(case)["boards"] == 1
    with pytest.raises(ValueError):
        units("NaN")
    with pytest.raises(ValueError):
        units("0.3005")
    assert units(0.30000000000000004, engine=True) == 300


def test_resume_digest_identity_and_no_overwrite(tmp_path):
    p = tmp_path / "checkpoint.json"
    checkpoint = dict(identity={"run": "a"}, status="timeout")
    run.store_once(p, run.envelope(checkpoint))
    run.store_once(p, run.envelope(checkpoint))
    assert run.read_checkpoint(p, checkpoint["identity"]) == checkpoint
    with pytest.raises(FileExistsError):
        run.store_once(p, run.envelope(dict(checkpoint, status="invalid")))
    with pytest.raises(ValueError, match="incompatible"):
        run.read_checkpoint(p, {"run": "b"})
    p.write_text(json.dumps(dict(data=checkpoint, sha256="wrong")), encoding="utf-8")
    with pytest.raises(ValueError, match="checksum"):
        run.checked(p)


def test_isolated_worker_timeout_and_error(monkeypatch, tmp_path):
    real_run = subprocess.run
    task = dict(identity={"order": "test"})

    def test_child(statement):
        def execute(command, **kwargs):
            return real_run([sys.executable, "-E", "-c", statement], **kwargs)
        return execute

    monkeypatch.setattr(run.subprocess, "run", test_child("import time; time.sleep(20)"))
    started = time.monotonic()
    assert run.isolated(task, 0.25)["status"] == "timeout"
    assert time.monotonic() - started < 5
    monkeypatch.setattr(run.subprocess, "run", test_child("raise RuntimeError('test failure')"))
    result = run.isolated(task, 5)
    assert result["status"] == "error"
    assert "test failure" in result["error"]


def test_stage_budgets_are_extra_and_capped():
    contract = Settings(native=2, alignment=4, alns=12, pattern=1).contract()
    assert contract["effective_alignment"] == 2
    assert contract["effective_alns"] == 2
    assert contract["effective_pattern"] == 1
    assert contract["effective_corner"] == 0
    assert contract["warm_seeds"] == 0

def test_higher_rank_precedes_geometry_and_time_ties_are_unresolved():
    from decimal import Decimal
    from scripts.rectangle_lab.geometry import measure

    case = rectangle_case()
    a = placement("P0001", 1, 300, 300, 4000, 2000, False)
    b = placement("P0002", 1, 4800, 300, 4000, 2000, False)

    def geometry(sheets):
        return dict(sheets=sheets, metrics=measure(case, sheets))

    cutting = geometry([[a], [b]])
    masar = dict(status="valid", selected=geometry([[a, b]]))
    decision = evaluate(case, cutting, masar, price=Decimal("10.50"), price_scope="USD")
    assert decision["winner"] == "masar"
    assert decision["deciding_criterion"] == "boards"
    assert decision["criteria"][2]["winner"] == "tie"  # No qualifying remnant fits this toy stock.
    assert decision["economics"]["saved"] == "10.50"
    tied = evaluate(case, cutting, dict(status="valid", selected=cutting))
    assert tied["winner"] == "unknown"
    assert tied["deciding_criterion"] == "computation_time"
    timed = evaluate(case, cutting, dict(status="valid", selected=cutting),
                     timing=dict(comparable=True, cutting_us=100_000, masar_us=90_000))
    assert timed["winner"] == "masar"
    assert timed["deciding_criterion"] == "computation_time"
    assert evaluate(case, cutting, {"status": "invalid"})["deciding_criterion"] == "geometry"
    assert evaluate(case, cutting, {"status": "timeout"})["winner"] == "unknown"


def test_reusable_area_and_certified_release_win_before_cut_length():
    from scripts.rectangle_lab.geometry import measure

    case = Case("26-00001", 100000, 85000, 2, (("P0001", 1, 20000, 20000, 1),))
    edge = [[placement("P0001", 1, 300, 300, 20000, 20000, False)]]
    centered = [[placement("P0001", 1, 40000, 33000, 20000, 20000, False)]]
    cutting = dict(sheets=centered, metrics=measure(case, centered))
    masar = dict(status="valid", selected=dict(sheets=edge, metrics=measure(case, edge)))
    decision = evaluate(case, cutting, masar)
    assert decision["winner"] == "masar"
    assert decision["deciding_criterion"] == "reusable_area"
    assert decision["masar_evidence"]["remnants"][0]["release_centerline"]["length"] > 0
    assert decision["criteria"][4]["winner"] == "tie"

def test_reference_seed_canonicalizes_square_rotation_without_moving_geometry():
    from scripts.rectangle_lab.experiments import as_seed
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter

    case = Case("26-00001", 10000, 8000, 1, (("P0001", 1, 2000, 2000, 1),))
    sheet = [[placement("P0001", 1, 300, 800, 2000, 2000, True)]]
    engine = DomainCuttingEngineAdapter()
    expanded = engine.expand_pieces([
        dict(piece_instance_id="P0001", piece_type="Regular", allow_rotation=True, qty=1,
             length_cm=2, width_cm=2)])
    seed = as_seed(case, sheet, expanded)
    p = seed["sheets"][0]["pieces"][0]
    assert not p["rotated"]
    assert (p["x"], p["y"], p["w"], p["h"]) == (0.5, 0, 2, 2)
    assert not engine.validate(dict(seed, kerf_cm=0.5), expanded, 7.4, 9.4)

def test_failed_geometry_keeps_the_exact_kerf_evidence():
    from scripts.rectangle_lab.evidence import root_cause_entries

    left = placement("P0001", 1, 300, 300, 4000, 2000, False)
    right = placement("P0002", 1, 4600, 300, 4000, 2000, False)
    selected = dict(valid=False, issues=["kerf"], sheets=[[left, right]],
                    snapshot=dict(validation={"is_valid": False}, method_key="test",
                                  smart_search={"packing_trials": 0}))
    result = dict(order="26-00001", masar=dict(status="invalid", selected=selected), masar_boards=None,
                  lower_bound={"boards": 1}, experiments=[])
    entry, = root_cause_entries(result)
    assert entry["category"] == "independent_geometry_failure"
    assert entry["evidence"]["minimum_axis_clearance"]["clearance_units"] == 300
    assert entry["evidence"]["minimum_axis_clearance"]["required_units"] == 500
