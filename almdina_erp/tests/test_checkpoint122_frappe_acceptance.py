"""Database acceptance with genuine approval/sealed path/export APIs.

Never run against a shared site. The guard deliberately fails closed before
creating any fixtures. Existing SmartCutting fixture helpers are reused.
"""
import base64
import json
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.tests import test_smart_cutting_integration as fixtures
from almdina_erp.tests.test_cutting_industrial_gaps import export_real_js
from almdina_erp.almdina_erp.services import (
    cutting_plan_command_service as commands,
    cutting_plan_preview_service as previews,
    dxf_export_service as export,
)


class TestCheckpoint122FrappeAcceptance(FrappeTestCase):
    _insert = staticmethod(fixtures.TestSmartCuttingIntegration._insert)
    _order = fixtures.TestSmartCuttingIntegration._order
    _plan = fixtures.TestSmartCuttingIntegration._plan

    def setUp(self):
        self.ready = False
        site = str(frappe.local.site or "")
        if (not re.fullmatch(r"masar-qa(?:[.-][a-zA-Z0-9.-]+)?", site)
                or os.environ.get("MASAR_ACCEPTANCE_SITE") != site
                or os.environ.get("MASAR_NESTING_ENGINE") != "checkpoint122"):
            self.skipTest("Requires isolated masar-qa site, explicit site match and checkpoint122 enabled.")
        super().setUp()
        frappe.set_user("Administrator")
        self.orders, self.roles, self.users = [], [], []
        self.ready = True

    def tearDown(self):
        if not self.ready:
            return
        # The established fixture deletes only its own synthetic records.
        # Its super() cannot be called on an unrelated class, so cleanup here
        # uses the same doctype-scoped ownership filters.
        frappe.set_user("Administrator")
        for name in self.orders:
            for plan in frappe.get_all("Cutting Plan",filters={"door_cutting_order":name},pluck="name"):
                for doctype in ("Cutting Plan Source","Cutting Plan Piece"):
                    frappe.db.delete(doctype,{"parent":plan})
            frappe.db.delete("Cutting Plan",{"door_cutting_order":name})
            frappe.db.delete("Door Cutting Order Detail",{"parent":name})
            frappe.db.delete("Door Cutting Order",{"name":name})
        frappe.clear_cache()
        super().tearDown()

    def _preview_save(self, rows):
        order, _ = self._order(122,244,.3,rows)
        # Existing Smart fixture permits mirroring; checkpoint does not.
        # Only mutate the fixture's synthetic order.
        frappe.db.set_value("Door Cutting Order",order.name,"allow_piece_mirroring",0,update_modified=False)
        order.reload()
        before = self._plan(order).snapshot_json
        preview = previews.preview_cutting_plan(order.name,packing_mode="smart",
            cutting_machine_type="CNC Router",kerf_mm=5,trim_margin_mm=3,
            optimization_time_limit_sec=10)
        self.assertEqual(preview["plan"]["smart_search"].get("experiment_engine_status"),"accepted")
        self.assertTrue(preview["plan"]["validation"]["is_valid"])
        self.assertEqual(self._plan(order).snapshot_json,before)
        previews.commit_cutting_plan_preview(order.name,preview["preview_id"],preview["candidate_id"])
        plan=self._plan(order)
        saved=json.loads(plan.snapshot_json)
        self.assertEqual(saved,preview["plan"])
        return order, plan, saved

    def test_tc22_23_approved_cut_paths_and_dxf(self):
        import ezdxf
        rows=[dict(width_cm=40,length_cm=70,qty=2,allow_rotation=1)]
        for kind in ("Regular","Clipped Corner","L-Shaped Corner","Glass"):
            with self.subTest(kind=kind):
                row=dict(width_cm=60,length_cm=80,qty=1,piece_type=kind,allow_rotation=1)
                if kind=="Glass":
                    row.update(glass_margin_mm=40)
                elif kind!="Regular":
                    row.update(clipped_corner_position="Top Left",clipped_corner_width_cm=20,
                               clipped_corner_length_cm=30)
                order,plan,saved=self._preview_save(rows+[row])
                receipt=commands.approve_order_plan(order,"System",plan_name=plan.name)
                self.assertEqual(receipt["cutting_plan"],plan.name)
                plan.reload()
                order.reload()
                self.assertEqual(plan.status,"Approved")
                self.assertEqual(order.approved_plan,plan.name)
                sealed=json.loads(plan.snapshot_json)
                self.assertEqual(sealed["sheets"],saved["sheets"])
                self.assertEqual(sealed["approved_cut_paths"]["disposition"],"sealed")
                payload=export.get_validated_dxf_plan(order_name=order.name,plan_source="approved")
                self.assertEqual(payload["cutting_plan"],plan.name)
                self.assertEqual(payload["cut_path_source"],"approved")
                self.assertTrue(payload["include_saw_centers"])
                by_sheet={s["sheet_no"]:s for s in sealed["approved_cut_paths"]["sheets"]}
                for sheet in payload["plan"]["sheets"]:
                    loops=sheet["cutter_manufacturing"]
                    paths=by_sheet[sheet["sheet_no"]]["paths"]
                    self.assertEqual([l["segments"] for l in loops],[p["segments"] for p in paths])
                    self.assertTrue(loops)
                with TemporaryDirectory() as tmp:
                    file=export_real_js(payload["plan"],Path(tmp))
                    normalized=export.normalize_dxf_for_autocad(
                        base64.b64encode(file.read_bytes()).decode("ascii"),order_name=order.name)
                    file.write_bytes(base64.b64decode(normalized["content_b64"],validate=True))
                    dxf=ezdxf.readfile(file)
                    self.assertTrue(dxf.modelspace().query('*[layer=="CUT_PATH"]'))
                    self.assertFalse(dxf.audit().errors)

    def test_tc21_glass_new_engine_required(self):
        # The assertion must fail rather than mark fallback as successful.
        self._preview_save([dict(width_cm=60,length_cm=80,qty=1,
                                 piece_type="Glass",glass_margin_mm=40)])

    def test_special_blank_cannot_be_approved(self):
        order,plan,_=self._preview_save([dict(width_cm=60,length_cm=80,qty=1,piece_type="Special")])
        with self.assertRaises(frappe.ValidationError):
            commands.approve_order_plan(order,"System",plan_name=plan.name)
        plan.reload()
        self.assertEqual(plan.status,"Draft")
        self.assertNotEqual(frappe.db.get_value("Door Cutting Order",order.name,"approved_plan"),plan.name)


    def test_tc25_factory_defaults_seed_new_plan(self):
        from almdina_erp.almdina_erp.services.production_settings_service import (
            get_production_settings, update_production_settings,
        )
        fields={
            "default_kerf_mm":("kerf_mm",6),
            "default_trim_margin_mm":("trim_margin_mm",3),
            "default_optimization_time_limit_sec":("optimization_time_limit_sec",45),
            "default_cutting_machine_type":("machine_type","CNC Router"),
            "default_liner_tool_diameter_mm":("liner_tool_diameter_mm",5),
            "default_handle_recess_tool_diameter_mm":("handle_recess_tool_diameter_mm",6),
            "default_rear_groove_tool_diameter_mm":("rear_groove_tool_diameter_mm",7),
        }
        current=get_production_settings()
        original={k:current[k] for k in fields}
        try:
            update_production_settings({k:v for k,(_,v) in fields.items()})
            name="TEST-SMART-"+frappe.generate_hash(length=12)
            self.orders.append(name)
            self._insert("Door Cutting Order",dict(name=name,status="Draft",revision=1,
                revision_state="Current",board_description="QA factory defaults",
                allow_piece_mirroring=0,board_width_cm=122,board_length_cm=244,
                full_board_width_mm=1220,full_board_length_mm=2440))
            order=frappe.get_doc("Door Cutting Order",name)
            commands.save_system_plan_settings(order,{})
            plan=self._plan(order)
            for key,(field,value) in fields.items():
                self.assertEqual(plan.get(field),value,msg=key)
        finally:
            update_production_settings(original)
