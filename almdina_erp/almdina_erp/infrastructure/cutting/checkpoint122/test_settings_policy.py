"""Run worker tests in a dedicated process, including under Frappe discovery."""
import subprocess
import sys
import unittest
from unittest.mock import patch
from pathlib import Path


class SettingsPolicyTest(unittest.TestCase):
    def test_isolated_worker_settings(self):
        result = subprocess.run(
            [sys.executable, str(Path(__file__).resolve()), "--worker"],
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    if "--worker" in sys.argv:
        sys.argv.remove("--worker")
        from settings_policy import optimize_with_settings
        from engine import parse, Rect
        from deep_experiments import serialize
        from solver_runtime120 import ensure_single_thread
        class WorkerSettingsPolicyTest(unittest.TestCase):
            case={"board":{"width_cm":50,"length_cm":60,"kerf_mm":5,
                           "trim_mm_each_side":0,"stock_quantity":2},
                  "pieces":[{"label":"a","width_cm":10,"length_cm":20,"qty":2,
                             "allow_rotation":False}]}
        
            def test_exact_threshold_controls_whole_order_solver(self):
                _,_,_,_,_,parts=parse(self.case)
                baseline=serialize(([[ (p,Rect(0,0,p.w,p.h))] for p in parts],[]),len(parts))
                ensure_single_thread()
                with patch("settings_policy.optimize",return_value=(baseline,{})):
                    below=optimize_with_settings(self.case,5,"Auto",1)
                    allowed=optimize_with_settings(self.case,5,"Auto",2)
                self.assertEqual(below["boards"],2)
                self.assertEqual(below["settings_trace"]["whole_order_exact_status"],"above_configured_limit")
                self.assertEqual(allowed["boards"],1)
                self.assertEqual(allowed["settings_trace"]["whole_order_exact_status"],"feasible_validated")
        
            def test_panel_does_not_enter_unrestricted_portfolio(self):
                with patch("settings_policy.optimize",side_effect=AssertionError("unrestricted search")):
                    result=optimize_with_settings(self.case,3,"Panel Saw",5)
                self.assertEqual(result["boards"],1)
                self.assertEqual(result["settings_trace"]["whole_order_exact_status"],"not_applicable_panel_saw")
        
        del SettingsPolicyTest
    unittest.main()
