from __future__ import annotations

import copy
import unittest
from dataclasses import replace
from typing import Any

from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
    BoardGeometry,
    OptimizeOrderPlanCommand,
    OptimizerOptions,
    _centering_worsens_industrial_quality,
    _physical_board_lower_bound,
    optimize_order_plan,
)
from almdina_erp.almdina_erp.application.cutting.plan_reuse import (
    PlanReuseContext,
    decide_plan_reuse,
    plan_invalidation_state,
)
from almdina_erp.almdina_erp.application.cutting.refresh_plan_metadata import (
    refresh_plan_metadata,
)
from almdina_erp.almdina_erp.domain.cutting.adaptive_trim import (
    AppliedTrim,
    PlanQuality,
    resolve_adaptive_trim,
)


class FakeCuttingEngine:
    def __init__(self, validation_errors: list[str] | None = None) -> None:
        self.validation_errors = validation_errors or []
        self.optimize_call: dict[str, Any] | None = None

    def expand_pieces(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [
            {
                "id": 1,
                "label": "1.1",
                "source_piece_no": 1,
                "copy_no": 1,
                "group_qty": 1,
                "width_cm": rows[0]["width_cm"],
                "length_cm": rows[0]["length_cm"],
                "piece_type": "Special",
                "notes": "old",
                "edge_type": "2cm",
            },
            {
                "id": 2,
                "label": "2.1",
                "source_piece_no": 2,
                "copy_no": 1,
                "group_qty": 1,
                "width_cm": rows[1]["width_cm"],
                "length_cm": rows[1]["length_cm"],
                "piece_type": "Regular",
            },
        ]

    def optimize(
        self,
        pieces: list[dict[str, Any]],
        board_width_cm: float,
        board_length_cm: float,
        kerf_cm: float,
        **kwargs: Any,
    ) -> dict[str, Any]:
        self.optimize_call = {
            "pieces": pieces,
            "board_width_cm": board_width_cm,
            "board_length_cm": board_length_cm,
            "kerf_cm": kerf_cm,
            **kwargs,
        }
        return {
            "method_key": "Test",
            "method_label": "Test Engine",
            "ordering_strategy": "area_desc",
            "optimization_mode": "Auto Pro",
            "score": 10,
            "industrial_metrics": {
                "estimated_cut_count": 4,
                "largest_reusable_free_area_m2": 0.75,
            },
            "industrial_rank": [1, 2, 3],
            "attempts": 7,
            "search_elapsed_sec": 0.25,
            "search_time_limit_sec": 10,
            "solver_status": "HEURISTIC",
            "solver_wall_time_sec": 0,
            "used_area_m2": 3,
            "total_board_area_m2": 4,
            "waste_area_m2": 1,
            "sheets": [
                {
                    "sheet_no": 1,
                    "pieces": [
                        {"id": 1, "label": "1.1", "piece_type": "Special"},
                        {"id": 2, "label": "2.1", "piece_type": "Regular"},
                    ],
                }
            ],
            "unplaced": [],
        }

    def validate(
        self,
        plan: dict[str, Any],
        pieces: list[dict[str, Any]],
        board_width_cm: float,
        board_length_cm: float,
    ) -> list[str]:
        return list(self.validation_errors)


class AdaptiveTrimGeometryEngine:
    """Small deterministic geometry engine used only for Adaptive Trim regressions."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    def expand_pieces(self, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [dict(row) for row in rows]

    def optimize(
        self,
        pieces: list[dict[str, Any]],
        board_width_cm: float,
        board_length_cm: float,
        kerf_cm: float,
        **kwargs: Any,
    ) -> dict[str, Any]:
        self.calls.append(
            {
                "board_width_cm": board_width_cm,
                "board_length_cm": board_length_cm,
                "kerf_cm": kerf_cm,
                "selected_mode": kwargs["selected_mode"],
            }
        )
        max_length = max((float(piece["length_cm"]) for piece in pieces), default=0.0)
        row_width = sum(float(piece["width_cm"]) for piece in pieces)
        if len(pieces) > 1:
            row_width += kerf_cm * (len(pieces) - 1)
        fits = (
            max_length <= board_length_cm + 1e-9
            and row_width <= board_width_cm + 1e-9
        )
        sheets = [{"sheet_no": 1, "pieces": pieces}] if fits and pieces else []
        unplaced = [] if fits else pieces
        source_area = (
            board_width_cm * board_length_cm / 10_000 if sheets else 0.0
        )
        used_area = (
            sum(
                float(piece["width_cm"]) * float(piece["length_cm"])
                for piece in pieces
            )
            / 10_000
            if fits
            else 0.0
        )
        return {
            "method_key": "geometry-test",
            "method_label": "Geometry Test",
            "optimization_mode": kwargs["selected_mode"],
            "industrial_metrics": {},
            "used_area_m2": used_area,
            "total_board_area_m2": source_area,
            "waste_area_m2": max(0.0, source_area - used_area),
            "sheets": sheets,
            "unplaced": unplaced,
        }

    def validate(
        self,
        plan: dict[str, Any],
        pieces: list[dict[str, Any]],
        board_width_cm: float,
        board_length_cm: float,
    ) -> list[str]:
        return []


class TestOptimizeOrderPlan(unittest.TestCase):
    def _command(self) -> OptimizeOrderPlanCommand:
        return OptimizeOrderPlanCommand(
            engine_version="2.1.0-fast-save",
            input_fingerprint="input-hash",
            board=BoardGeometry(
                full_width_cm=122,
                full_length_cm=244,
                trim_cm=1,
                kerf_cm=0.4,
            ),
            optimizer=OptimizerOptions(
                selected_mode="Auto Pro",
                machine_type="Panel Saw",
                time_limit_sec=10,
                exact_piece_limit=40,
                min_remnant_width_cm=15,
                min_remnant_length_cm=30,
                min_remnant_area_m2=0.08,
            ),
            piece_rows=(
                {"width_cm": 60, "length_cm": 80, "qty": 1},
                {"width_cm": 40, "length_cm": 100, "qty": 1},
            ),
        )

    def test_orchestrates_engine_and_builds_persisted_snapshot(self) -> None:
        engine = FakeCuttingEngine()
        outcome = optimize_order_plan(self._command(), engine=engine)

        self.assertIsNotNone(engine.optimize_call)
        assert engine.optimize_call is not None
        self.assertEqual(engine.optimize_call["board_width_cm"], 120)
        self.assertEqual(engine.optimize_call["board_length_cm"], 242)
        self.assertEqual(engine.optimize_call["kerf_cm"], 0.4)
        self.assertEqual(engine.optimize_call["machine_type"], "Panel Saw")
        self.assertEqual(engine.optimize_call["exact_piece_limit"], 40)

        snapshot = outcome.snapshot
        self.assertEqual(snapshot["engine_version"], "2.1.0-fast-save")
        self.assertEqual(snapshot["input_fingerprint"], "input-hash")
        self.assertEqual(snapshot["full_board_width_cm"], 122)
        self.assertEqual(snapshot["usable_board_width_cm"], 120)
        self.assertEqual(snapshot["full_board_length_cm"], 244)
        self.assertEqual(snapshot["usable_board_length_cm"], 242)
        self.assertEqual(snapshot["method_key"], "Test")
        self.assertTrue(snapshot["validation"]["is_valid"])
        self.assertEqual(snapshot["validation"]["errors"], [])
        self.assertEqual(
            snapshot["special_shape_raw_summary"],
            {"requested": 1, "placed": 1, "unplaced": 0, "complete": True},
        )
        self.assertEqual(outcome.required_boards, 1)
        self.assertEqual(
            outcome.packing_score,
            "ألواح: 1 | هدر: 25.0% | قصات تقديرية: 4 | "
            "أكبر بقايا مفيدة: 0.75 م² | محاولات: 7 | الخوارزمية: Test Engine",
        )

    def test_validation_errors_are_persisted_without_being_hidden(self) -> None:
        outcome = optimize_order_plan(
            self._command(),
            engine=FakeCuttingEngine(["Pieces overlap"]),
        )
        self.assertFalse(outcome.snapshot["validation"]["is_valid"])
        self.assertEqual(outcome.snapshot["validation"]["errors"], ["Pieces overlap"])


class TestAdaptiveTrimBusinessRule(unittest.TestCase):
    def test_trim_larger_than_board_capacity_is_not_clamped_to_zero(self) -> None:
        command = self._command((self._piece(1, 1),))
        command = replace(
            command,
            board=BoardGeometry(
                full_width_cm=1,
                full_length_cm=1,
                trim_cm=0.6,
                kerf_cm=0,
            ),
        )
        outcome = optimize_order_plan(command, engine=AdaptiveTrimGeometryEngine())

        self.assertAlmostEqual(outcome.snapshot["usable_board_width_cm"], -0.2)
        self.assertEqual(outcome.snapshot["trim_policy"]["applied_width_trim_mm"], 6)
        self.assertFalse(outcome.snapshot["validation"]["is_valid"])
        self.assertEqual(len(outcome.snapshot["sheets"]), 0)

    def test_positive_trim_does_not_stop_at_a_false_l_piece_area_bound(self) -> None:
        from almdina_erp.almdina_erp.domain.cutting.evaluation import (
            placement_permission_errors, validate_plan,
        )
        from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import (
            domain_cutting_engine,
        )

        rows = (
            {"piece_type": "L-Shaped Corner", "width_cm": 20, "length_cm": 20,
             "qty": 4, "allow_rotation": 1, "clipped_corner_position": "Top Right",
             "clipped_corner_width_cm": 8, "clipped_corner_length_cm": 8},
            {"width_cm": 10, "length_cm": 10, "qty": 1, "allow_rotation": 0},
        )
        pieces = domain_cutting_engine.expand_pieces(list(rows))
        kwargs = dict(selected_mode="Auto Pro", machine_type="CNC Router",
                      time_limit_sec=2, exact_piece_limit=20, min_remnant_width_cm=30,
                      min_remnant_length_cm=30, min_remnant_area_m2=0.09,
                      mirroring_allowed=False)
        # Both plans are produced by the real engine and independently proven.
        preferred = domain_cutting_engine.optimize(pieces, 40.1, 40.8, 0.3, **kwargs)
        relaxed = domain_cutting_engine.optimize(pieces, 40.3, 40.8, 0.3, **kwargs)
        self.assertEqual(2, len(preferred["sheets"]))
        self.assertEqual(1, len(relaxed["sheets"]))
        self.assertFalse(validate_plan(preferred, pieces, 40.1, 40.8, kerf_cm=0.3))
        self.assertFalse(validate_plan(relaxed, pieces, 40.3, 40.8, kerf_cm=0.3))
        command = OptimizeOrderPlanCommand(
            engine_version="p2-area-bound-test", input_fingerprint="p2-area-bound-test",
            board=BoardGeometry(40.3, 41, 0.1, 0.3),
            optimizer=OptimizerOptions("Auto Pro", "CNC Router", 2, 20, 30, 30, 0.09),
            piece_rows=rows,
        )
        result = optimize_order_plan(command, engine=domain_cutting_engine)
        # A fixed 1 mm minimum can require an extra board; the old search
        # silently reduced the width inset to force this into one board.
        self.assertEqual(2, result.required_boards)
        self.assertTrue(result.snapshot["validation"]["is_valid"])
        self.assertEqual(0.1, result.snapshot["applied_trim_width_cm"])
        self.assertEqual(0.1, result.snapshot["applied_trim_length_cm"])
        self.assertFalse(validate_plan(result.snapshot, pieces, 40.3, 40.8, kerf_cm=0.3))
        self.assertFalse(placement_permission_errors(
            result.snapshot, pieces, mirroring_allowed=False,
        ))

    def test_physical_area_bound_preserves_rectangles_and_handles_shapes_conservatively(self) -> None:
        board = BoardGeometry(40.3, 40.3, 0.1, 0.3)
        base = {"width_cm": 20, "length_cm": 20, "clipped_corner_position": "Top Right",
                "clipped_corner_width_cm": 8, "clipped_corner_length_cm": 8}
        regular = {"width_cm": 10, "length_cm": 10, "piece_type": "Regular"}
        for kind, expected in (("Regular", 2), ("L-Shaped Corner", 1), ("Clipped Corner", 1)):
            with self.subTest(kind=kind):
                pieces = [dict(base, piece_type=kind) for _ in range(4)] + [regular]
                self.assertEqual(expected, _physical_board_lower_bound(pieces, board))
        glass = dict(base, piece_type="Glass", glass_margin_mm=20)
        self.assertEqual(1, _physical_board_lower_bound([glass] * 5, board))
        self.assertEqual(1, _physical_board_lower_bound([dict(base, piece_type="Glass")] * 5, board))
        for geometry in (None, "malformed", {"version": 1, "kind": "polygon", "exact": False}):
            with self.subTest(special_geometry=geometry):
                special = dict(base, piece_type="Special", special_shape_geometry_json=geometry)
                self.assertEqual(1, _physical_board_lower_bound([special] * 5, board))
        broken = dict(base, piece_type="L-Shaped Corner", clipped_corner_width_cm=25)
        self.assertEqual(1, _physical_board_lower_bound([broken] * 5, board))
        self.assertEqual(0, _physical_board_lower_bound([], board))
        self.assertEqual(0, _physical_board_lower_bound([dict(regular, width_cm=0)], board))
        large_rectangles = [
            {"width_cm": w, "length_cm": h}
            for w, h, count in ((50, 90, 36), (30, 70, 36), (22, 40, 48))
            for _ in range(count)
        ]
        self.assertEqual(10, _physical_board_lower_bound(
            large_rectangles, BoardGeometry(122, 244, 0, 0.3),
        ))

    @staticmethod
    def _piece(width: float, length: float, piece_id: int = 1) -> dict[str, Any]:
        return {
            "id": piece_id,
            "width_cm": width,
            "length_cm": length,
            "piece_type": "Regular",
        }

    def _command(
        self,
        pieces: tuple[dict[str, Any], ...],
        *,
        mode: str = "maxrects",
        kerf_cm: float = 0.3,
    ) -> OptimizeOrderPlanCommand:
        return OptimizeOrderPlanCommand(
            engine_version="almadina-138-test",
            input_fingerprint="adaptive-trim-contract",
            board=BoardGeometry(
                full_width_cm=122,
                full_length_cm=244,
                trim_cm=0.5,
                kerf_cm=kerf_cm,
            ),
            optimizer=OptimizerOptions(
                selected_mode=mode,
                machine_type="Auto",
                time_limit_sec=10,
                exact_piece_limit=40,
                min_remnant_width_cm=0,
                min_remnant_length_cm=0,
                min_remnant_area_m2=0,
            ),
            piece_rows=pieces,
        )

    def test_preferred_trim_remains_when_it_already_works(self) -> None:
        engine = AdaptiveTrimGeometryEngine()
        outcome = optimize_order_plan(
            self._command((self._piece(30, 100),)),
            engine=engine,
        )

        self.assertEqual(outcome.snapshot["trim_policy"]["mode"], "preferred")
        self.assertEqual(outcome.snapshot["trim_policy"]["relaxed_axes"], [])
        self.assertEqual(outcome.snapshot["trim_policy"]["applied_width_trim_mm"], 5)
        self.assertEqual(outcome.snapshot["trim_policy"]["applied_length_trim_mm"], 5)
        self.assertEqual(len(engine.calls), 1)

    def test_full_length_piece_keeps_mandatory_trim_with_same_mode_and_kerf(self) -> None:
        engine = AdaptiveTrimGeometryEngine()
        outcome = optimize_order_plan(
            self._command((self._piece(30, 244),), mode="maxrects", kerf_cm=0.3),
            engine=engine,
        )

        policy = outcome.snapshot["trim_policy"]
        self.assertEqual(policy["applied_width_trim_mm"], 5)
        self.assertEqual(policy["applied_length_trim_mm"], 5)
        self.assertEqual(policy["relaxed_axes"], [])
        self.assertFalse(outcome.snapshot["validation"]["is_valid"])
        self.assertTrue(engine.calls)
        self.assertTrue(all(call["selected_mode"] == "maxrects" for call in engine.calls))
        self.assertTrue(all(abs(call["kerf_cm"] - 0.3) < 1e-9 for call in engine.calls))

    def test_full_width_piece_keeps_mandatory_trim_on_both_axes(self) -> None:
        outcome = optimize_order_plan(
            self._command((self._piece(122, 30),)),
            engine=AdaptiveTrimGeometryEngine(),
        )
        policy = outcome.snapshot["trim_policy"]
        self.assertEqual(policy["applied_width_trim_mm"], 5)
        self.assertEqual(policy["applied_length_trim_mm"], 5)
        self.assertEqual(policy["relaxed_axes"], [])
        self.assertFalse(outcome.snapshot["validation"]["is_valid"])

    def test_full_board_piece_does_not_relax_mandatory_trim(self) -> None:
        outcome = optimize_order_plan(
            self._command((self._piece(122, 244),)),
            engine=AdaptiveTrimGeometryEngine(),
        )
        policy = outcome.snapshot["trim_policy"]
        self.assertEqual(policy["applied_width_trim_mm"], 5)
        self.assertEqual(policy["applied_length_trim_mm"], 5)
        self.assertEqual(policy["relaxed_axes"], [])
        self.assertFalse(outcome.snapshot["validation"]["is_valid"])

    def test_largest_feasible_three_mm_trim_is_preserved(self) -> None:
        preferred = AppliedTrim(0.5, 0.5)

        def evaluate(trim: AppliedTrim) -> PlanQuality:
            if trim.length_trim_cm <= 0.3 + 1e-9:
                return PlanQuality(0, 1)
            return PlanQuality(1, 0)

        first = resolve_adaptive_trim(
            preferred=preferred,
            preferred_quality=PlanQuality(1, 0),
            evaluate=evaluate,
            has_pieces=True,
            physical_board_lower_bound=1,
        )
        second = resolve_adaptive_trim(
            preferred=preferred,
            preferred_quality=PlanQuality(1, 0),
            evaluate=evaluate,
            has_pieces=True,
            physical_board_lower_bound=1,
        )

        self.assertEqual(first, second)
        self.assertAlmostEqual(first.applied.width_trim_cm, 0.5)
        self.assertAlmostEqual(first.applied.length_trim_cm, 0.3)
        self.assertEqual(first.relaxed_axes, ("length",))

    def test_four_full_length_30cm_pieces_do_not_bypass_mandatory_trim(self) -> None:
        pieces = tuple(
            self._piece(30, 244, piece_id=index)
            for index in range(1, 5)
        )
        outcome = optimize_order_plan(
            self._command(pieces, kerf_cm=0.3),
            engine=AdaptiveTrimGeometryEngine(),
        )

        self.assertEqual(outcome.required_boards, 0)
        self.assertFalse(outcome.snapshot["validation"]["is_valid"])
        self.assertEqual(outcome.snapshot["trim_policy"]["applied_width_trim_mm"], 5)
        self.assertEqual(outcome.snapshot["trim_policy"]["applied_length_trim_mm"], 5)


class TestPlanReusePolicy(unittest.TestCase):
    def test_stored_hash_fast_path(self) -> None:
        self.assertTrue(
            decide_plan_reuse(
                PlanReuseContext(
                    has_plan_json=True,
                    has_snapshot_sheets=False,
                    requested_input_fingerprint="same",
                    stored_input_fingerprint="same",
                )
            ).reuse
        )
        changed = decide_plan_reuse(
            PlanReuseContext(
                has_plan_json=True,
                has_snapshot_sheets=True,
                requested_input_fingerprint="new",
                stored_input_fingerprint="old",
            )
        )
        self.assertFalse(changed.reuse)
        self.assertEqual(changed.reason, "stored_hash_changed")

    def test_snapshot_and_legacy_paths(self) -> None:
        snapshot = decide_plan_reuse(
            PlanReuseContext(
                has_plan_json=True,
                has_snapshot_sheets=True,
                requested_input_fingerprint="same",
                snapshot_input_fingerprint="same",
            )
        )
        self.assertTrue(snapshot.reuse)

        probe = decide_plan_reuse(
            PlanReuseContext(
                has_plan_json=True,
                has_snapshot_sheets=True,
                requested_input_fingerprint="same",
                has_legacy_plan=True,
            )
        )
        self.assertTrue(probe.needs_legacy_fingerprint)

        legacy = decide_plan_reuse(
            PlanReuseContext(
                has_plan_json=True,
                has_snapshot_sheets=True,
                requested_input_fingerprint="same",
                has_legacy_plan=True,
                legacy_input_fingerprint="same",
            )
        )
        self.assertTrue(legacy.reuse)

    def test_missing_sheets_never_reuses_plan(self) -> None:
        decision = decide_plan_reuse(
            PlanReuseContext(
                has_plan_json=True,
                has_snapshot_sheets=False,
                requested_input_fingerprint="hash",
            )
        )
        self.assertFalse(decision.reuse)
        self.assertEqual(decision.reason, "missing_snapshot_sheets")

    def test_invalidation_state_resets_plan_geometry_only(self) -> None:
        state = plan_invalidation_state(engine_version="v-test")
        self.assertEqual(state["plan_needs_recalculation"], 1)
        self.assertEqual(state["cutting_plan_json"], "")
        self.assertEqual(state["calculated_plan_input_hash"], "")
        self.assertEqual(state["calculated_plan_metadata_hash"], "")
        self.assertEqual(state["packing_score"], "خطة القص تحتاج إعادة حساب")
        self.assertEqual(state["engine_version"], "v-test")
        # Invoice continuity: last board/cost totals must survive ordinary saves
        # that only invalidate placement geometry.
        for fieldname in (
            "required_boards",
            "waste_area_m2",
            "waste_percent",
            "mdf_cost_usd",
            "cutting_cost_usd",
            "total_cost_usd",
        ):
            self.assertNotIn(fieldname, state)


class TestPlanMetadataRefresh(unittest.TestCase):
    def test_metadata_refresh_preserves_the_manufactured_l_notch(self) -> None:
        placed = dict(id=1, piece_type="L-Shaped Corner", clipped_corner_position="Bottom Right",
                      clipped_corner_width_cm=48.1, clipped_corner_length_cm=39.1)
        snapshot = dict(sheets=[dict(pieces=[placed])])
        refreshed = refresh_plan_metadata(
            snapshot,
            expanded_pieces=[dict(placed, clipped_corner_width_cm=48, clipped_corner_length_cm=39, notes="new")],
            input_fingerprint="input", metadata_fingerprint="metadata",
        )
        self.assertEqual(refreshed["sheets"][0]["pieces"][0], dict(placed, notes="new"))

    def test_refreshes_metadata_without_mutating_layout_or_source_snapshot(self) -> None:
        original = {
            "input_fingerprint": "old-input",
            "metadata_fingerprint": "old-meta",
            "sheets": [
                {
                    "sheet_no": 1,
                    "pieces": [
                        {
                            "id": 1,
                            "x": 10,
                            "y": 20,
                            "w": 60,
                            "h": 80,
                            "notes": "old",
                            "edge_type": "old-edge",
                        }
                    ],
                }
            ],
        }
        source_copy = copy.deepcopy(original)

        refreshed = refresh_plan_metadata(
            original,
            expanded_pieces=[
                {
                    "id": 1,
                    "label": "1.1",
                    "notes": "new",
                    "edge_type": "2cm",
                    "edge_rate_usd": 0.5,
                    "edge_cost_usd": 1.4,
                }
            ],
            input_fingerprint="new-input",
            metadata_fingerprint="new-meta",
        )

        self.assertEqual(original, source_copy)
        placed = refreshed["sheets"][0]["pieces"][0]
        self.assertEqual((placed["x"], placed["y"], placed["w"], placed["h"]), (10, 20, 60, 80))
        self.assertEqual(placed["notes"], "new")
        self.assertEqual(placed["edge_type"], "2cm")
        self.assertEqual(placed["edge_cost_usd"], 1.4)
        self.assertEqual(refreshed["input_fingerprint"], "new-input")
        self.assertEqual(refreshed["metadata_fingerprint"], "new-meta")


def test_centering_rank_uses_remnant_and_board_priorities_before_cnc_line_estimates():
    before = (0, 1, 0, -2.80722, 2, 300, 0, 0)
    more_estimated_lines = (0, 1, 0, -2.80722, 4, 578, 0, 0)
    less_remnant = (0, 1, 0, -2.7, 2, 300, 0, 0)

    assert not _centering_worsens_industrial_quality(
        before, more_estimated_lines, machine_type="CNC Router"
    )
    assert not _centering_worsens_industrial_quality(
        before, more_estimated_lines, machine_type="Auto"
    )
    assert _centering_worsens_industrial_quality(
        before, more_estimated_lines, machine_type="Panel Saw"
    )
    assert _centering_worsens_industrial_quality(
        before, less_remnant, machine_type="CNC Router"
    )


def test_snapshot_rank_and_remnant_metrics_match_axis_centered_final_geometry():
    import pytest
    from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan
    from almdina_erp.almdina_erp.domain.cutting.optimizer import _largest_reusable_free_area
    from almdina_erp.almdina_erp.domain.cutting.primitives import expand_piece_groups

    class RowEngine:
        def expand_pieces(self, rows):
            return expand_piece_groups(rows)

        def optimize(self, pieces, board_width_cm, board_length_cm, kerf_cm, **kwargs):
            placed = []
            for index, source in enumerate(pieces):
                placed.append({
                    **source, "x": index * 40.5, "y": 0,
                    "w": 40, "h": 13.9, "rotated": False,
                })
            return {
                "method_key": "row-test", "method_label": "Row test",
                "sheets": [{"sheet_no": 1, "w": board_width_cm,
                            "h": board_length_cm, "pieces": placed}],
                "unplaced": [], "waste_area_m2": 0,
            }

        def validate(self, plan, pieces, board_width_cm, board_length_cm):
            return validate_plan(
                plan, pieces, board_width_cm, board_length_cm, kerf_cm=0.5
            )

    outcome = optimize_order_plan(
        OptimizeOrderPlanCommand(
            engine_version="axis-centering-test", input_fingerprint="axis-centering-test",
            board=BoardGeometry(122, 244, 0, 0.5),
            optimizer=OptimizerOptions("Auto Pro", "CNC Router", 1, 40, 30, 30, .09),
            piece_rows=({"width_cm": 40, "length_cm": 13.9, "qty": 3},),
        ),
        engine=RowEngine(),
    )
    snapshot = outcome.snapshot
    sheet = snapshot["sheets"][0]
    assert [piece["x"] for piece in sheet["pieces"]] == pytest.approx([0.5, 41, 81.5])
    assert [piece["y"] for piece in sheet["pieces"]] == [0, 0, 0]
    actual_remnant = _largest_reusable_free_area(
        {"sheets": [sheet]}, 30, 30, .09, machine_type="CNC Router"
    )
    assert snapshot["industrial_metrics"]["largest_reusable_free_area_m2"] == pytest.approx(actual_remnant)
    assert actual_remnant == pytest.approx(2.80722)
    assert snapshot["industrial_rank"][1] == 1
    assert snapshot["validation"]["is_valid"] is True


def test_snapshot_publishes_the_validated_geometry_after_rejected_centering():
    from unittest.mock import patch
    from almdina_erp.almdina_erp.domain.cutting.evaluation import validate_plan
    from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import domain_cutting_engine

    def unsafe_translation(sheets, **kwargs):
        first, second = sheets[0]["pieces"]
        second.update(x=first["x"], y=first["y"])

    with patch("almdina_erp.almdina_erp.application.cutting.optimize_order_plan.realize_sheet_edge_trim",
               side_effect=unsafe_translation):
        outcome = optimize_order_plan(OptimizeOrderPlanCommand(
            engine_version="centering-rollback", input_fingerprint="centering-rollback",
            board=BoardGeometry(122, 244, 0, .5),
            optimizer=OptimizerOptions("Auto", "CNC Router", 1, 40, 30, 30, .09),
            piece_rows=({"width_cm": 40, "length_cm": 13.9, "qty": 2},),
        ), engine=domain_cutting_engine)
    assert outcome.snapshot["validation"]["is_valid"]
    assert not validate_plan(outcome.snapshot, list(outcome.expanded_pieces), 122, 244, kerf_cm=.5)


class TestSmartFallbackProjection(unittest.TestCase):
    """Project every alternative; build the fallback only when it is needed."""

    def setUp(self):
        import importlib
        from almdina_erp.almdina_erp.domain.cutting import optimizer
        from almdina_erp.almdina_erp.domain.cutting.primitives import create_sheet
        from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter

        self.app = importlib.import_module(
            "almdina_erp.almdina_erp.application.cutting.optimize_order_plan"
        )
        self.adapter = DomainCuttingEngineAdapter()
        self.rows = ({"width_cm": 6, "length_cm": 3, "qty": 2,
                      "allow_rotation": 0, "piece_instance_id": "fallback:1"},)
        pieces = self.adapter.expand_pieces(list(self.rows))
        self.packed = optimizer.auto_fast(pieces, 10, 10, .5, "CNC Router")
        self.packed["projection_probe"] = "one-board"
        self.split = copy.deepcopy(self.packed)
        self.split["projection_probe"] = "two-boards"
        self.split["sheets"] = [
            dict(create_sheet(index+1, 10, 10), pieces=[copy.deepcopy(piece)])
            for index, piece in enumerate(self.packed["sheets"][0]["pieces"])
        ]
        self.split["total_board_area_m2"] = .02
        self.split["waste_area_m2"] = .02-self.split["used_area_m2"]
        self.split = optimizer.enrich_plan_metrics(
            self.split, self.split["method_key"], "CNC Router"
        )
        self.invalid = copy.deepcopy(self.packed)
        self.invalid["projection_probe"] = "invalid"
        self.invalid["unplaced"] = [pieces[-1]]
        self.invalid["sheets"][0]["pieces"].pop()

    def run_projection(self, alternatives, *, mode="smart", fallback=None):
        from unittest.mock import patch

        main = copy.deepcopy(self.split if fallback is None else fallback)
        main["projection_probe"] = "fallback"
        adapter = self.adapter

        class Frozen:
            expand_pieces = adapter.expand_pieces
            validate = adapter.validate

            def optimize(self, *args, **kwargs):
                return dict(copy.deepcopy(main), smart_candidates=copy.deepcopy(alternatives))

        calls = []
        original = self.app._snapshot_outcome

        def project(*args, **kwargs):
            # The probe counts search candidate projections; selected snapshots
            # receive a later positioning/validation projection, without packing.
            if not kwargs.get("final_positioning"):
                calls.append(args[2]["projection_probe"])
            return original(*args, **kwargs)

        command = OptimizeOrderPlanCommand(
            "deferred-fallback", "deferred-fallback", BoardGeometry(10, 10, 0, .5),
            OptimizerOptions(mode, "CNC Router", 1, 40, 30, 30, .09), self.rows,
        )
        with patch.object(self.app, "_snapshot_outcome", side_effect=project):
            result = optimize_order_plan(command, engine=Frozen())
        return result, calls

    def test_all_valid_alternatives_are_projected_and_later_better_plan_wins(self):
        before = copy.deepcopy((self.split, self.packed))
        result, calls = self.run_projection([self.split, self.packed])
        self.assertEqual(calls, ["two-boards", "one-board"])
        self.assertTrue(result.snapshot["validation"]["is_valid"])
        self.assertEqual(result.required_boards, 1)
        self.assertEqual([len(snapshot["sheets"]) for snapshot in result.candidate_snapshots], [1, 2])
        self.assertEqual((self.split, self.packed), before)
        self.assertEqual(len(result.expanded_pieces), 2)
        self.assertEqual(len(result.search_seeds), 2)

    def test_invalid_alternative_does_not_stop_validation_of_later_valid_plan(self):
        result, calls = self.run_projection([self.invalid, self.packed])
        self.assertEqual(calls, ["invalid", "one-board"])
        self.assertTrue(result.snapshot["validation"]["is_valid"])
        self.assertEqual(len(result.candidate_snapshots), 1)

    def test_all_invalid_alternatives_still_project_the_valid_fallback(self):
        result, calls = self.run_projection([self.invalid, self.invalid], fallback=self.packed)
        self.assertEqual(calls, ["invalid", "invalid", "fallback"])
        self.assertTrue(result.snapshot["validation"]["is_valid"])
        self.assertEqual(result.required_boards, 1)
        self.assertEqual(result.candidate_snapshots, ())

    def test_missing_portfolio_and_non_smart_modes_keep_the_single_fallback_path(self):
        for mode, alternatives in [("smart", []), ("auto", [self.packed]), ("auto_pro", [self.packed])]:
            with self.subTest(mode=mode):
                result, calls = self.run_projection(alternatives, mode=mode)
                self.assertEqual(calls, ["fallback"])
                self.assertTrue(result.snapshot["validation"]["is_valid"])
                self.assertEqual(result.required_boards, 2)

    def test_invalid_fallback_preserves_the_existing_failure_payload(self):
        result, calls = self.run_projection([self.invalid], fallback=self.invalid)
        self.assertEqual(calls, ["invalid", "fallback"])
        self.assertFalse(result.snapshot["validation"]["is_valid"])
        self.assertTrue(result.snapshot["validation"]["errors"])
        self.assertTrue(result.snapshot["unplaced"])

    def test_unused_invalid_fallback_is_not_required_for_a_valid_alternative(self):
        result, calls = self.run_projection([self.packed], fallback=self.invalid)
        self.assertEqual(calls, ["one-board"])
        self.assertTrue(result.snapshot["validation"]["is_valid"])
        self.assertEqual(result.required_boards, 1)


if __name__ == "__main__":
    unittest.main()
