"""Real worker + Application acceptance, no Frappe DB and no mocked worker.

Run from the app root with MASAR_NESTING_ENGINE=checkpoint122.
This suite intentionally fails if the engine falls back.
"""
import json
import os
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
    BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan,
)
from almdina_erp.almdina_erp.domain.cutting.plan_settings import EdgeProtectionPolicy
from almdina_erp.almdina_erp.domain.cutting.system_plan_special_outline import (
    collect_system_plan_special_outline_issues,
)
from almdina_erp.almdina_erp.infrastructure.cutting.domain_engine import DomainCuttingEngineAdapter
from almdina_erp.almdina_erp.infrastructure.cutting.guillotine_proof import is_guillotine


def row(name, width, length, qty=1, **kwargs):
    return dict(piece_instance_id=name,piece_type="Regular",width_cm=width,length_cm=length,
                qty=qty,allow_rotation=False) | kwargs


def polygon():
    return json.dumps(dict(version=1,kind="polygon",units="cm",exact=True,
        blank_width_cm=60,blank_length_cm=80,points=[[0,0],[60,0],[45,80],[0,80]]))


class TestCheckpoint122Acceptance(unittest.TestCase):
    def setUp(self):
        if os.environ.get("MASAR_NESTING_ENGINE")!="checkpoint122":
            self.skipTest("Checkpoint122 acceptance is opt-in")
        self.engine=DomainCuttingEngineAdapter()

    def calculate(self, rows, *, kerf=5, trim=0, machine="CNC Router", budget=10, exact=5, alignment=3, center=7, protection=(15,20)):
        opts=OptimizerOptions("smart",machine,budget,exact,30,30,.09,
              max_centerable_edge_gap_cm=center,alignment_search_budget_sec=alignment,
              edge_protection=EdgeProtectionPolicy(*protection))
        cmd=OptimizeOrderPlanCommand("qa-synthetic","qa",BoardGeometry(122,244,trim/10,kerf/10),opts,tuple(rows))
        snapshot=optimize_order_plan(cmd,engine=self.engine).snapshot
        self.assertEqual(snapshot["smart_search"].get("experiment_engine_status"),"accepted",
                         msg=str(snapshot.get("smart_search")))
        self.assertTrue(snapshot["validation"]["is_valid"],msg=str(snapshot["validation"]))
        actual=[p["piece_instance_id"] for s in snapshot["sheets"] for p in s["pieces"]]
        expected=[p["piece_instance_id"] for p in self.engine.expand_pieces(list(rows))]
        self.assertCountEqual(actual,expected)
        return snapshot

    def test_tc01_kerf(self):
        rows=[row("a",61,240,2)]
        for kerf,boards in ((0,1),(5,2),(8,2)):
            with self.subTest(kerf=kerf):
                self.assertEqual(len(self.calculate(rows,kerf=kerf)["sheets"]),boards)

    def test_tc03_trim(self):
        rows=[row("a",60.4,240,2)]
        for trim,boards in ((0,1),(3,1),(10,2)):
            with self.subTest(trim=trim):
                plan=self.calculate(rows,trim=trim)
                self.assertEqual(len(plan["sheets"]),boards)
                self.assertAlmostEqual(plan["applied_trim_width_cm"],trim/10)

    def test_tc04_rotation(self):
        rows=[row("a",100,60,2),row("b",60,100,2)]
        for allow in (False,True):
            with self.subTest(allow=allow):
                plan=self.calculate([dict(p,allow_rotation=allow) for p in rows])
                if not allow:
                    self.assertFalse(any(p["rotated"] for s in plan["sheets"] for p in s["pieces"]))

    def test_tc08_09_10_machine(self):
        for machine in ("Auto","CNC Router","Panel Saw"):
            with self.subTest(machine=machine):
                plan=self.calculate([row("a",40,70,4)],machine=machine)
                self.assertEqual(len(plan["sheets"]),1)
                if machine=="Panel Saw":
                    self.assertTrue(is_guillotine(plan["sheets"],.5))

    def test_tc11_13_time_and_exact_configuration(self):
        rows=[row("a",40,70,4)]
        for budget,limit in ((10,3),(30,4),(45,5),(120,10)):
            with self.subTest(budget=budget,limit=limit):
                plan=self.calculate(rows,budget=budget,exact=limit)
                trace=plan["smart_search"]
                self.assertAlmostEqual(trace["experiment_budget_sec"],budget*.7,delta=.1)
                self.assertEqual(trace["experiment_settings"]["exact_piece_limit"],limit)

    def test_tc17_19_20_mixed(self):
        for kind in ("Regular","Clipped Corner","L-Shaped Corner"):
            with self.subTest(kind=kind):
                rows=[row("a",40,70,2),row("b",60,80,2,piece_type=kind,
                    clipped_corner_position="Top Left",clipped_corner_width_cm=20,
                    clipped_corner_length_cm=30,allow_rotation=True)]
                plan=self.calculate(rows,trim=3)
                self.assertEqual(sum(p["piece_type"]==kind for s in plan["sheets"] for p in s["pieces"]),
                                 4 if kind=="Regular" else 2)

    def test_tc02_edge_deduction_native_dimensions(self):
        from almdina_erp.almdina_erp.domain.orders.cut_dimensions import CutDimensionInput, calculate_cut_dimensions
        for deduct in (False,True):
            dims=calculate_cut_dimensions(CutDimensionInput(60,80,edge_long_left=1,
                long_edge_thickness_mm=1,deduct_edge_thickness=deduct))
            self.assertAlmostEqual(dims.cut_width_cm,59.9 if deduct else 60)
            plan=self.calculate([row("a",dims.cut_width_cm,dims.cut_length_cm)])
            piece=plan["sheets"][0]["pieces"][0]
            self.assertAlmostEqual(piece["original_w"],dims.cut_width_cm)

    def test_tc05_06_07_native_addon_contract(self):
        from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import assess_piece_addons, resolve_exceptional_groove_layout
        from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record
        for prefix,enabled,tool in (("liner","extra_liner","liner_tool_diameter_mm"),
                      ("back_groove","extra_back_groove","rear_groove_tool_diameter_mm"),
                      ("recessed_handle","extra_recessed_handle_cutout","handle_recess_tool_diameter_mm")):
            with self.subTest(tool=tool):
                source=row("a",60,80,2,**{enabled:1,prefix+"_reference_side":"Top",
                         prefix+"_width_cm":.6,prefix+"_offset_cm":1,prefix+"_length_cm":20})
                good=diameters_for_record({"kerf_mm":5,tool:5})
                bad=diameters_for_record({"kerf_mm":5,tool:8})
                self.assertFalse(assess_piece_addons(source,good))
                self.assertTrue(assess_piece_addons(source,bad))
                plan=self.calculate([source])
                self.assertTrue(all(p[enabled] for s in plan["sheets"] for p in s["pieces"]))
                _,issues=resolve_exceptional_groove_layout(plan,good,kerf_cm=.5)
                self.assertFalse(issues)

    def test_tc12_14_15_16_native_final_policy(self):
        from almdina_erp.almdina_erp.domain.cutting import final_sheet_positioning, final_cut_line_alignment
        for alignment,center,protection in ((0,0,(0,0)),(3,7,(15,20)),(5,15,(30,30))):
            with self.subTest(alignment=alignment,center=center,protection=protection):
                with patch.object(final_sheet_positioning,"position_final_sheets",
                          wraps=final_sheet_positioning.position_final_sheets) as position, \
                     patch.object(final_cut_line_alignment,"align_regular_cut_lines",
                          wraps=final_cut_line_alignment.align_regular_cut_lines) as align:
                    plan=self.calculate([row("a",58,80,3)],alignment=alignment,center=center,protection=protection)
                self.assertEqual(position.call_args.kwargs["center_limit"],center)
                self.assertEqual(position.call_args.kwargs["policy"],EdgeProtectionPolicy(*protection))
                self.assertTrue(plan["final_sheet_positioning"]["sheets"])
                align.assert_called()

    def test_tc24_concurrent_real_workers(self):
        # Distinct input/identity sets; calculate() checks all exact identities.
        with ThreadPoolExecutor(max_workers=2) as pool:
            a=pool.submit(self.calculate,[row("order-a",40,60,3)])
            b=pool.submit(self.calculate,[row("order-b",60,80,4)])
            self.assertTrue(a.result()["validation"]["is_valid"])
            self.assertTrue(b.result()["validation"]["is_valid"])

    def test_tc18_combined_addons(self):
        rows=[row("liner",60,80,extra_liner=1,liner_reference_side="Top",
                  liner_width_cm=.6,liner_offset_cm=1,liner_length_cm=20),
              row("handle",60,80,extra_recessed_handle_cutout=1,recessed_handle_reference_side="Top",
                  recessed_handle_width_cm=.6,recessed_handle_offset_cm=1,recessed_handle_length_cm=20),
              row("groove",60,80,extra_back_groove=1,back_groove_reference_side="Top",
                  back_groove_width_cm=.6,back_groove_offset_cm=1,back_groove_length_cm=20)]
        plan=self.calculate(rows)
        pieces=[p for s in plan["sheets"] for p in s["pieces"]]
        for field in ("extra_liner","extra_recessed_handle_cutout","extra_back_groove"):
            self.assertEqual(sum(bool(p.get(field)) for p in pieces),1)

    def test_tc21_glass_mixed_and_margin_modes(self):
        from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import opening_board_rect
        from almdina_erp.almdina_erp.domain.cutting.primitives import rects_have_clearance
        rows=[row("regular",40,70,2),
              row("uniform",60,80,piece_type="Glass",glass_margin_mm=40,allow_rotation=True),
              row("individual",50,70,piece_type="Glass",glass_margin_mode="Individual Sides",
                  glass_margin_top_mm=30,glass_margin_bottom_mm=50,glass_margin_left_mm=20,
                  glass_margin_right_mm=40,allow_rotation=True)]
        for machine in ("Auto","CNC Router"):
            with self.subTest(machine=machine):
                plan=self.calculate(rows,trim=3,machine=machine)
                self.assertEqual(plan["smart_search"]["glass_pieces"],2)
                for sheet in plan["sheets"]:
                    for p in sheet["pieces"]:
                        if p["piece_type"]=="Glass":
                            self.assertIsNotNone(opening_board_rect(p))
                            self.assertTrue(all(rects_have_clearance(p,other,.5)
                                for other in sheet["pieces"] if other is not p))

    def test_special_blank_and_drawn(self):
        rows=[row("a",55,70,2),row("b",60,80,piece_type="Special",allow_rotation=True),
            row("c",60,80,piece_type="Special",special_shape_geometry_json=polygon(),allow_rotation=True)]
        plan=self.calculate(rows,trim=3)
        self.assertEqual(plan["smart_search"]["special_pieces"],2)
        self.assertEqual(len(collect_system_plan_special_outline_issues(plan)),1)


if __name__=="__main__":
    unittest.main(verbosity=2)
