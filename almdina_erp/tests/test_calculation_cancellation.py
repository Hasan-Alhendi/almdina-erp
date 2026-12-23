from __future__ import annotations

import time
import unittest

from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
    CalculationCancelled,
    cancellation_scope,
    check_cancelled,
)
from almdina_erp.almdina_erp.domain.cutting.optimizer import optimize_plan


class _FlagToken:
    def __init__(self) -> None:
        self.cancelled = False
        self.checks = 0

    def is_cancelled(self) -> bool:
        self.checks += 1
        return self.cancelled


class TestCalculationCancellation(unittest.TestCase):
    def _piece(self, piece_id: int, width: float, length: float) -> dict:
        return {
            "id": piece_id,
            "label": f"P{piece_id}",
            "source_piece_no": piece_id,
            "copy_no": 1,
            "group_qty": 1,
            "width_cm": width,
            "length_cm": length,
            "allow_rotation": True,
            "qty": 1,
            "piece_type": "Regular",
            "area_m2": (width * length) / 10000,
        }

    def test_unbound_search_keeps_normal_result(self) -> None:
        pieces = [self._piece(1, 40, 60)]
        plan = optimize_plan(pieces, 122, 244, 0.4, selected_mode="Auto", time_limit_sec=1)
        self.assertTrue(plan.get("sheets"))
        self.assertFalse(plan.get("unplaced"))
        token = _FlagToken()
        with cancellation_scope(token):
            same = optimize_plan(pieces, 122, 244, 0.4, selected_mode="Auto", time_limit_sec=1)
        self.assertEqual(
            [(sheet["sheet_no"], [(p["id"], p["x"], p["y"], p["w"], p["h"]) for p in sheet["pieces"]])
             for sheet in plan["sheets"]],
            [(sheet["sheet_no"], [(p["id"], p["x"], p["y"], p["w"], p["h"]) for p in sheet["pieces"]])
             for sheet in same["sheets"]],
        )

    def test_cooperative_cancel_stops_before_normal_completion(self) -> None:
        token = _FlagToken()
        started = time.monotonic()
        with cancellation_scope(token):
            token.cancelled = True
            with self.assertRaises(CalculationCancelled):
                check_cancelled()
            pieces = [
                self._piece(index, 30 + (index % 5), 50 + (index % 7))
                for index in range(1, 13)
            ]
            with self.assertRaises(CalculationCancelled):
                optimize_plan(
                    pieces,
                    122,
                    244,
                    0.4,
                    selected_mode="Deep Search",
                    time_limit_sec=8,
                )
        elapsed = time.monotonic() - started
        self.assertLess(elapsed, 2.0)
        self.assertGreater(token.checks, 0)


if __name__ == "__main__":
    unittest.main()
