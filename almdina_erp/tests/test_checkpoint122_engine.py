"""Offline tests of the opt-in native engine boundary (no Frappe required)."""
import os
import unittest
from unittest.mock import patch

from almdina_erp.almdina_erp.infrastructure.cutting import checkpoint_engine as ce
from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter


class CheckpointEngineTest(unittest.TestCase):
    def setUp(self):
        self.engine = DomainCuttingEngineAdapter()
        self.pieces = self.engine.expand_pieces([
            dict(piece_instance_id="row", width_cm=10, length_cm=20,
                 qty=2, allow_rotation=False, piece_type="Regular")
        ])
        self.options = dict(selected_mode="smart", machine_type="CNC Router",
                            time_limit_sec=10, exact_piece_limit=40,
                            min_remnant_width_cm=30, min_remnant_length_cm=30,
                            min_remnant_area_m2=.09)
        self.result = dict(requested=2, unplaced=0, boards=1, sheets=[[
            dict(id="0:0:1", x=0, y=0, w=20, h=10),
            dict(id="1:1:1", x=20.3, y=0, w=20, h=10),
        ]])

    def test_candidate_uses_native_metadata(self):
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE": "checkpoint122"}), \
             patch.object(ce, "_invoke", return_value=self.result):
            plan = self.engine.optimize(self.pieces, 50, 60, .3, **self.options)
        self.assertEqual(plan["method_label"], "MASAR Checkpoint 122")
        self.assertEqual({p["piece_instance_id"] for p in plan["sheets"][0]["pieces"]}, {"row:1", "row:2"})
        self.assertEqual(self.engine.validate(plan, self.pieces, 50, 60), [])

    def test_invalid_kerf_rejected(self):
        self.result["sheets"][0][1]["x"] = 20.1
        with self.assertRaises(ValueError):
            ce._materialize(self.result, self.pieces, 50, 60, .3, (30,30,.09))

    def test_forbidden_rotation_rejected(self):
        self.result["sheets"][0][0].update(w=10,h=20)
        with self.assertRaises(ValueError):
            ce._materialize(self.result, self.pieces, 50, 60, .3, (30,30,.09))

    def test_duplicate_identity_rejected(self):
        self.result["sheets"][0][1]["id"] = "0:0:1"
        with self.assertRaises(KeyError):
            ce._materialize(self.result, self.pieces, 50, 60, .3, (30,30,.09))

    def test_disabled_keeps_native(self):
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE": ""}), \
             patch.object(ce, "try_optimize") as candidate, \
             patch("almdina_erp.almdina_erp.infrastructure.cutting.domain_engine.optimize_plan", return_value={}) as native:
            self.engine.optimize(self.pieces, 50, 60, .3, **self.options)
        candidate.assert_not_called()
        native.assert_called_once()

    def test_failure_keeps_native(self):
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE": "checkpoint122"}), \
             patch.object(ce, "_invoke", side_effect=RuntimeError("worker unavailable")), \
             patch("almdina_erp.almdina_erp.infrastructure.cutting.domain_engine.optimize_plan", return_value={}) as native:
            plan = self.engine.optimize(self.pieces, 50, 60, .3, **self.options)
        native.assert_called_once()
        self.assertEqual(plan["smart_search"]["experiment_engine_status"], "fallback")
        self.assertLessEqual(native.call_args.kwargs["time_limit_sec"], 10)

    def test_ineligible_special_or_saw(self):
        for kind, machine in (("Glass","CNC Router"), ("Regular","Panel Saw")):
            self.pieces[0]["piece_type"] = kind
            self.assertFalse(ce.eligible(self.pieces,machine,"Smart Search",10,False,(),0,None))

    def test_regular_accepts_saved_corner_defaults_and_stale_dimensions(self):
        for piece, position in zip(self.pieces, ("Top Right", "Bottom Left")):
            piece.update(clipped_corner_position=position, clipped_corner_width_cm=3,
                         clipped_corner_length_cm=2.6)
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE": "checkpoint122"}), \
             patch.object(ce, "_invoke", return_value=self.result) as invoke:
            plan = self.engine.optimize(self.pieces, 50, 60, .3, **self.options)
        invoke.assert_called_once()
        self.assertEqual(plan["smart_search"]["experiment_engine_status"], "accepted")
        self.assertEqual(self.engine.validate(plan, self.pieces, 50, 60), [])

    def test_real_corner_still_skips_even_with_empty_corner_metadata(self):
        self.pieces[0]["piece_type"] = "Clipped Corner"
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE": "checkpoint122"}), \
             patch.object(ce, "_invoke") as invoke, \
             patch("almdina_erp.almdina_erp.infrastructure.cutting.domain_engine.optimize_plan", return_value={}) as native:
            plan = self.engine.optimize(self.pieces, 50, 60, .3, **self.options)
        invoke.assert_not_called()
        native.assert_called_once()
        self.assertEqual(plan["smart_search"]["experiment_engine_status"], "skipped_ineligible")
