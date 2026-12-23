"""Offline tests of the opt-in native engine boundary (no Frappe required)."""
import os
import json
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

    def test_ineligible_special_or_unknown_machine(self):
        for kind, machine in (("Glass","CNC Router"), ("Regular","Unknown")):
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

    def test_corner_envelope_preserves_contours_and_rotation(self):
        from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import material_outline_cm
        from almdina_erp.almdina_erp.domain.cutting.dxf_geometry import polygon_area
        for kind, count, area in (("Clipped Corner",5,197),("L-Shaped Corner",6,194)):
            for position in ("Top Left","Top Right","Bottom Left","Bottom Right"):
                for rotated in (False, True):
                    with self.subTest(kind=kind,position=position,rotated=rotated):
                        corner=dict(self.pieces[0],piece_type=kind, allow_rotation=True,
                                    clipped_corner_position=position, clipped_corner_width_cm=3,
                                    clipped_corner_length_cm=2,edge_break_only=1)
                        pieces=[corner,self.pieces[1]]
                        result=dict(self.result,sheets=[[dict(self.result["sheets"][0][0],
                            w=10 if rotated else 20,h=20 if rotated else 10),
                            self.result["sheets"][0][1]]])
                        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE":"checkpoint122"}), \
                             patch.object(ce,"_invoke",return_value=result) as invoke:
                            plan=self.engine.optimize(pieces,50,60,.3,**self.options)
                        invoke.assert_called_once()
                        self.assertEqual(plan["smart_search"]["experiment_engine_status"],"accepted")
                        self.assertEqual(plan["smart_search"]["corner_pieces"],1)
                        p=next(p for p in plan["sheets"][0]["pieces"] if p["id"]==corner["id"])
                        self.assertEqual(p["piece_type"],kind)
                        self.assertEqual(p["rotated"],rotated)
                        self.assertEqual(p["clipped_corner_position"],position)
                        self.assertEqual(p["edge_break_only"],1)
                        outline=material_outline_cm(p)
                        self.assertEqual(len(outline),count)
                        self.assertAlmostEqual(abs(polygon_area(outline)),area)
                        self.assertFalse(self.engine.validate(plan,pieces,50,60))
                        # A corrupted final plan must not pass even if its
                        # rectangular bounding box remains unchanged.
                        p["piece_type"]="Regular"
                        self.assertTrue(self.engine.validate(plan,pieces,50,60))

    def test_corner_unsupported_machine_and_invalid_geometry(self):
        corner=dict(self.pieces[0],piece_type="Clipped Corner",clipped_corner_position="Top Left",
                    clipped_corner_width_cm=3,clipped_corner_length_cm=2)
        self.assertTrue(ce.eligible([corner],"CNC Router","Smart Search",10,False,(),0,None))
        self.assertTrue(ce.eligible([corner],"Auto","Smart Search",10,False,(),0,None))
        self.assertFalse(ce.eligible([corner],"Panel Saw","Smart Search",10,False,(),0,None))
        for change in ({"clipped_corner_width_cm":10},{"clipped_corner_length_cm":0},
                       {"clipped_corner_position":"Unknown"},{"special_shape_geometry_json":"{}"}):
            self.assertFalse(ce.eligible([dict(corner,**change)],"CNC Router","Smart Search",10,False,(),0,None))

    def test_corner_envelope_overlap_rejected(self):
        corner=dict(self.pieces[0],piece_type="L-Shaped Corner",clipped_corner_position="Bottom Right",
                    clipped_corner_width_cm=8,clipped_corner_length_cm=18)
        self.result["sheets"][0][1].update(x=19)
        with self.assertRaisesRegex(ValueError,"envelope clearance"):
            ce._materialize(self.result,[corner,self.pieces[1]],50,60,.3,(30,30,.09))

    def test_special_blank_calculates_but_native_approval_blocks(self):
        from almdina_erp.almdina_erp.domain.cutting.system_plan_special_outline import collect_system_plan_special_outline_issues
        pieces=[dict(self.pieces[0],piece_type="Special"),self.pieces[1]]
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE":"checkpoint122"}), \
             patch.object(ce,"_invoke",return_value=self.result):
            plan=self.engine.optimize(pieces,50,60,.3,**self.options)
        self.assertEqual(plan["smart_search"]["experiment_engine_status"],"accepted")
        self.assertEqual(plan["smart_search"]["special_pieces"],1)
        self.assertFalse(self.engine.validate(plan,pieces,50,60))
        self.assertEqual(len(collect_system_plan_special_outline_issues(plan)),1)
        placed=next(p for p in plan["sheets"][0]["pieces"] if p["id"]==pieces[0]["id"])
        placed["geometry"]={"outer":[[0,0],[100,0],[100,200]]}
        self.assertTrue(self.engine.validate(plan,pieces,50,60))

    def test_proven_special_polygon_retains_shape_and_offset(self):
        from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import material_outline_cm
        from almdina_erp.almdina_erp.domain.cutting.system_plan_special_outline import collect_system_plan_special_outline_issues
        for rotated in (False,True):
            for interior in (False,True):
                points=[[0,0],[10,0],[8,20],[0,20]] if not interior else [[1,2],[9,2],[7,18],[1,18]]
                payload=dict(version=1,kind="polygon",units="cm",exact=True,
                             blank_width_cm=10,blank_length_cm=20,points=points,
                             reservation="blank" if interior else "")
                source=dict(self.pieces[0],piece_type="Special",allow_rotation=True,
                            special_shape_geometry_json=json.dumps(payload))
                pieces=[source,self.pieces[1]]
                result=dict(self.result,sheets=[[dict(self.result["sheets"][0][0],
                        w=10 if rotated else 20,h=20 if rotated else 10), self.result["sheets"][0][1]]])
                with patch.dict(os.environ, {"MASAR_NESTING_ENGINE":"checkpoint122"}), \
                     patch.object(ce,"_invoke",return_value=result):
                    plan=self.engine.optimize(pieces,50,60,.3,**self.options)
                self.assertEqual(plan["smart_search"]["experiment_engine_status"],"accepted")
                p=next(p for p in plan["sheets"][0]["pieces"] if p["id"]==source["id"])
                self.assertEqual(p["piece_type"],"Special")
                self.assertEqual(p["special_shape_geometry_json"],source["special_shape_geometry_json"])
                self.assertEqual(p["rotated"],rotated)
                outline=material_outline_cm(p)
                self.assertEqual(len(outline),4)
                self.assertFalse(self.engine.validate(plan,pieces,50,60))
                self.assertFalse(collect_system_plan_special_outline_issues(plan))
                p["special_shape_geometry_json"]=""
                self.assertTrue(self.engine.validate(plan,pieces,50,60))

    def test_bad_special_payload_and_saw_rejected(self):
        source=dict(self.pieces[0],piece_type="Special")
        self.assertTrue(ce.eligible([source],"Auto","Smart Search",10,False,(),0,None))
        self.assertFalse(ce.eligible([source],"Panel Saw","Smart Search",10,False,(),0,None))
        payload=dict(version=1,kind="polygon",units="cm",exact=True,
                     blank_width_cm=10,blank_length_cm=20,points=[[0,0],[10,0],[8,20],[0,20]])
        for invalid in ("{}", "broken", json.dumps(dict(payload,exact=False)),
                        json.dumps(dict(payload,points=[[0,0],[11,0],[8,20],[0,20]])),
                        json.dumps(dict(payload,points=[[0,0],[10,0],[0,20],[10,20]])),
                        json.dumps(dict(payload,points=[[0,0],[10,0],[float("nan"),20],[0,20]]))):
            self.assertFalse(ce.eligible([dict(source,special_shape_geometry_json=invalid)],
                                        "CNC Router","Smart Search",10,False,(),0,None))

    def test_glass_opening_margins_rotation_and_deduction(self):
        from almdina_erp.almdina_erp.domain.cutting.glass_opening_nesting import opening_board_rect
        for rotated in (False,True):
            for deduct in (False,True):
                for individual in (False,True):
                    with self.subTest(rotated=rotated,deduct=deduct,individual=individual):
                        fields=dict(glass_margin_mm=20)
                        if individual:
                            fields=dict(glass_margin_mode="Individual Sides",glass_margin_top_mm=10,
                                glass_margin_bottom_mm=20,glass_margin_left_mm=30,glass_margin_right_mm=40)
                        source=dict(self.pieces[0],piece_type="Glass",allow_rotation=True,
                            edge_long_left=1,edge_long_thickness_mm=1,deduct_edge_thickness=deduct,**fields)
                        pieces=[source,self.pieces[1]]
                        result=dict(self.result,sheets=[[dict(self.result["sheets"][0][0],
                                w=10 if rotated else 20,h=20 if rotated else 10),self.result["sheets"][0][1]]])
                        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE":"checkpoint122"}), \
                             patch.object(ce,"_invoke",return_value=result):
                            plan=self.engine.optimize(pieces,50,60,.3,**self.options)
                        self.assertEqual(plan["smart_search"]["experiment_engine_status"],"accepted")
                        p=next(p for p in plan["sheets"][0]["pieces"] if p["id"]==source["id"])
                        hole=opening_board_rect(p)
                        self.assertIsNotNone(hole)
                        left,right,top,bottom=(30,40,10,20) if individual else (20,20,20,20)
                        left-=1 if deduct else 0
                        dx,dy=(bottom,left) if rotated else (left,top)
                        width=(200-top-bottom if rotated else 100-left-right)/10
                        height=(100-left-right if rotated else 200-top-bottom)/10
                        self.assertAlmostEqual(hole["x"]-p["x"],dx/10)
                        self.assertAlmostEqual(hole["y"]-p["y"],dy/10)
                        self.assertAlmostEqual(hole["w"],width)
                        self.assertAlmostEqual(hole["h"],height)
                        self.assertFalse(self.engine.validate(plan,pieces,50,60))
                        p["glass_hole_local_mm"][0][0]+=.1
                        self.assertTrue(self.engine.validate(plan,pieces,50,60))

    def test_glass_invalid_margin_and_saw_excluded(self):
        source=dict(self.pieces[0],piece_type="Glass",glass_margin_mm=20)
        self.assertTrue(ce.eligible([source],"Auto","Smart Search",10,False,(),0,None))
        self.assertFalse(ce.eligible([source],"Panel Saw","Smart Search",10,False,(),0,None))
        for fields in ({"glass_margin_mm":0},{"glass_margin_mm":51},{"glass_margin_mm":-1},
                {"glass_margin_mm":float("nan")},{"glass_margin_mm":1,"edge_long_left":1,
                 "edge_long_thickness_mm":1},{"glass_margin_mode":"Individual Sides",
                   "glass_margin_top_mm":20,"glass_margin_bottom_mm":20,"glass_margin_left_mm":0,
                   "glass_margin_right_mm":20}):
            self.assertFalse(ce.eligible([dict(source,**fields)],"CNC Router","Smart Search",10,False,(),0,None))

    def test_glass_hole_reserved_no_unapproved_nesting(self):
        source=dict(self.pieces[0],piece_type="Glass",glass_margin_mm=10)
        guest=dict(self.pieces[1],width_cm=2,length_cm=3)
        result=dict(self.result,sheets=[[self.result["sheets"][0][0],
                   dict(self.result["sheets"][0][1],x=2,y=2,w=3,h=2)]])
        with self.assertRaisesRegex(ValueError,"envelope clearance"):
            ce._materialize(result,[source,guest],50,60,.3,(30,30,.09))

    def test_factory_auto_and_time_and_exact_limit(self):
        self.options.update(machine_type="Auto", time_limit_sec=120, exact_piece_limit=5)
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE":"checkpoint122"}), \
             patch.object(ce,"_invoke",return_value=self.result) as invoke:
            plan=self.engine.optimize(self.pieces,50,60,.3,**self.options)
        _,budget,machine,limit=invoke.call_args.args
        self.assertAlmostEqual(budget,84)
        self.assertEqual((machine,limit),("Auto",5))
        self.assertEqual(plan["smart_search"]["experiment_engine_status"],"accepted")

    def test_panel_saw_materialization_and_guillotine_proof(self):
        from almdina_erp.almdina_erp.infrastructure.cutting.guillotine_proof import is_guillotine
        self.options.update(machine_type="Panel Saw")
        with patch.dict(os.environ, {"MASAR_NESTING_ENGINE":"checkpoint122"}), \
             patch.object(ce,"_invoke",return_value=self.result):
            plan=self.engine.optimize(self.pieces,50,60,.3,**self.options)
        self.assertTrue(plan["method_key"].startswith("Guillotine"))
        self.assertTrue(is_guillotine(plan["sheets"],.3))
        # Pinwheel (five rectangles) has no full straight separating cut.
        pinwheel=[dict(x=x,y=y,w=w,h=h) for x,y,w,h in
                  ((0,0,2,1),(2,0,1,2),(1,2,2,1),(0,1,1,2),(1,1,1,1))]
        self.assertFalse(is_guillotine([{"pieces":pinwheel}],0))

    def test_native_addon_tools_and_metadata(self):
        from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import assess_piece_addons, resolve_exceptional_groove_layout
        from almdina_erp.almdina_erp.domain.cutting.tool_diameters import diameters_for_record
        for prefix, enabled, tool in (("liner","extra_liner","liner_tool_diameter_mm"),
                 ("back_groove","extra_back_groove","rear_groove_tool_diameter_mm"),
                 ("recessed_handle","extra_recessed_handle_cutout","handle_recess_tool_diameter_mm")):
            with self.subTest(tool=tool):
                source=dict(self.pieces[0],**{enabled:1,prefix+"_reference_side":"Top",
                         prefix+"_width_cm":.6,prefix+"_offset_cm":1})
                pieces=[source,self.pieces[1]]
                with patch.dict(os.environ,{"MASAR_NESTING_ENGINE":"checkpoint122"}), \
                     patch.object(ce,"_invoke",return_value=self.result):
                    plan=self.engine.optimize(pieces,50,60,.3,**self.options)
                self.assertEqual(plan["method_label"],"MASAR Checkpoint 122")
                piece=next(p for p in plan["sheets"][0]["pieces"] if p["id"]==source["id"])
                self.assertEqual(piece[enabled],1)
                safe=diameters_for_record({"kerf_mm":3,tool:5})
                bad=diameters_for_record({"kerf_mm":3,tool:8})
                self.assertFalse(assess_piece_addons(source,safe))
                self.assertTrue(assess_piece_addons(source,bad))
                _,issues=resolve_exceptional_groove_layout(plan,safe,kerf_cm=.3)
                self.assertFalse(issues)

    def test_application_settings_roundtrip(self):
        from almdina_erp.almdina_erp.application.cutting.optimize_order_plan import (
            BoardGeometry, OptimizeOrderPlanCommand, OptimizerOptions, optimize_order_plan)
        from almdina_erp.almdina_erp.domain.cutting.plan_settings import EdgeProtectionPolicy
        from almdina_erp.almdina_erp.domain.orders.cut_dimensions import CutDimensionInput, calculate_cut_dimensions
        from almdina_erp.almdina_erp.domain.cutting import final_sheet_positioning, final_cut_line_alignment
        for deduct in (False,True):
            dims=calculate_cut_dimensions(CutDimensionInput(10,20,edge_long_left=1,
                                               long_edge_thickness_mm=1,deduct_edge_thickness=deduct))
            result=dict(self.result,sheets=[[dict(self.result["sheets"][0][0],h=dims.cut_width_cm),
                                            dict(self.result["sheets"][0][1],h=dims.cut_width_cm)]])
            opts=OptimizerOptions("smart","Auto",120,5,30,30,.09, max_centerable_edge_gap_cm=7,
                          alignment_search_budget_sec=3,edge_protection=EdgeProtectionPolicy(15,20))
            command=OptimizeOrderPlanCommand("test","test",BoardGeometry(50.6,60.6,.3,.3),opts,
                (dict(piece_instance_id="row",width_cm=dims.cut_width_cm,length_cm=20,
                      qty=2,allow_rotation=False,piece_type="Regular",deduct_edge_thickness=deduct),))
            with patch.dict(os.environ,{"MASAR_NESTING_ENGINE":"checkpoint122"}), \
                 patch.object(ce,"_invoke",return_value=result) as invoke, \
                 patch.object(final_sheet_positioning,"position_final_sheets",wraps=final_sheet_positioning.position_final_sheets) as position, \
                 patch.object(final_cut_line_alignment,"align_regular_cut_lines",wraps=final_cut_line_alignment.align_regular_cut_lines) as align:
                outcome=optimize_order_plan(command,engine=self.engine)
            case=invoke.call_args.args[0]
            self.assertEqual(float(case["board"]["width_cm"]),50)
            self.assertEqual(float(case["board"]["length_cm"]),60)
            self.assertEqual(float(case["board"]["kerf_mm"]),3)
            self.assertEqual(float(case["board"]["trim_mm_each_side"]),0)
            self.assertEqual(float(case["pieces"][0]["width_cm"]),dims.cut_width_cm)
            self.assertEqual(outcome.snapshot["applied_trim_width_cm"],.3)
            self.assertEqual(outcome.snapshot["kerf_cm"],.3)
            self.assertTrue(outcome.snapshot["validation"]["is_valid"])
            self.assertEqual(position.call_args.kwargs["policy"],EdgeProtectionPolicy(15,20))
            self.assertEqual(position.call_args.kwargs["center_limit"],7)
            align.assert_called()

    def test_factory_cutter_defaults_and_lineage(self):
        from almdina_erp.almdina_erp.domain.cutting.tool_diameters import initial_diameters, diameters_for_record
        fields={"default_liner_tool_diameter_mm":5,"default_handle_recess_tool_diameter_mm":6,
                "default_rear_groove_tool_diameter_mm":7}
        first=initial_diameters(kerf_mm=4,factory=fields)
        self.assertEqual(tuple(first.values()),(5,6,7))
        next_plan=initial_diameters(kerf_mm=4,lineage=first,factory={k:9 for k in fields})
        self.assertEqual(first,next_plan)
        self.assertEqual(diameters_for_record(dict(first,kerf_mm=4))["kerf_mm"],4)
