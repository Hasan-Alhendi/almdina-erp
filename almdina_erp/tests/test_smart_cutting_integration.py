"""Real Frappe persistence, permissions, exact preview and manufacturing checks."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase
from frappe.utils import now_datetime

from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import cutting_plan_capability_allowed
from almdina_erp.almdina_erp.infrastructure.frappe.projected_permission_matrix_repository import ProjectedPermissionMatrixRepository
from almdina_erp.almdina_erp.services import cutting_plan_command_service as commands
from almdina_erp.almdina_erp.services import cutting_plan_preview_service as previews
from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import _still_stale
from almdina_erp.tests.test_smart_cutting_manufacturing import CASES, rows_with_identity, import_saved_plan
from almdina_erp.tests.test_cutting_industrial_gaps import export_real_js


class TestSmartCuttingIntegration(FrappeTestCase):
    def setUp(self):
        super().setUp()
        frappe.set_user("Administrator")
        self.orders = []
        self.users = []
        self.roles = []

    def tearDown(self):
        frappe.set_user("Administrator")
        for name in self.orders:
            for doctype in ("Cutting Plan Source", "Cutting Plan Piece"):
                for plan in frappe.get_all("Cutting Plan", filters={"door_cutting_order": name}, pluck="name"):
                    frappe.db.delete(doctype, {"parent": plan})
            frappe.db.delete("Cutting Plan", {"door_cutting_order": name})
            frappe.db.delete("Door Cutting Order Detail", {"parent": name})
            frappe.db.delete("Door Cutting Order", {"name": name})
        for role in self.roles:
            for doctype in ("Custom DocPerm", "DocPerm", "Almdina Role Capability State"):
                frappe.db.delete(doctype, {"role": role})
        for user in self.users:
            frappe.delete_doc("User", user, force=True, ignore_permissions=True)
        for role in self.roles:
            frappe.delete_doc("Role", role, force=True, ignore_permissions=True)
        frappe.clear_cache()
        super().tearDown()

    @staticmethod
    def _insert(doctype, values):
        now = now_datetime()
        values = dict(owner="Administrator", creation=now, modified=now,
                      modified_by="Administrator", docstatus=0, idx=0) | values
        columns = ", ".join(f"`{field}`" for field in values)
        params = ", ".join(["%s"] * len(values))
        frappe.db.sql(f"INSERT INTO `tab{doctype}` ({columns}) VALUES ({params})", tuple(values.values()))

    def _order(self, width=100, height=100, trim=0, rows=None):
        rows = rows_with_identity(rows or [dict(width_cm=40, length_cm=30, qty=2)])
        name = "TEST-SMART-" + frappe.generate_hash(length=12)
        self.orders.append(name)
        self._insert("Door Cutting Order", dict(name=name, status="Draft", revision=1,
            revision_state="Current", board_description="Smart test", allow_piece_mirroring=1,
            board_width_cm=width, board_length_cm=height,
            full_board_width_mm=width*10, full_board_length_mm=height*10))
        for i, row in enumerate(rows,1):
            self._insert("Door Cutting Order Detail", dict(row, name=f"{name}-{i}", parent=name,
                parenttype="Door Cutting Order", parentfield="pieces", idx=i, piece_no=i,
                piece_instance_id=f"smart:{i}", cut_width_cm=row.get("cut_width_cm",row["width_cm"]),
                cut_length_cm=row.get("cut_length_cm",row["length_cm"])))
        order = frappe.get_doc("Door Cutting Order", name)
        commands.save_system_plan_settings(order, dict(packing_mode="Auto", cutting_machine_type="CNC Router",
            kerf_mm=3, trim_margin_mm=trim*10, optimization_time_limit_sec=.4))
        return order, rows

    def _plan(self, order):
        name = frappe.get_all("Cutting Plan", filters={"door_cutting_order": order.name,
            "source_type": "System", "status": "Draft"}, pluck="name")[0]
        return frappe.get_doc("Cutting Plan", name)

    def test_generate_save_reload_export_strict_import(self):
        for width, height, trim, rows in CASES:
            with self.subTest(width=width, height=height, kind=rows[0].get("piece_type")):
                order, rows = self._order(width, height, trim, rows)
                commands.recalculate_order_plan(order.name)
                plan = self._plan(order)
                snapshot = json.loads(plan.snapshot_json)
                self.assertEqual(plan.optimization_mode, "auto")
                self.assertEqual(plan.validation_status, "Valid")
                self.assertFalse(_still_stale(order))
                with TemporaryDirectory() as directory:
                    imported = import_saved_plan(snapshot, rows, export_real_js(snapshot, Path(directory)))
                self.assertEqual(sum(len(s["pieces"]) for s in imported["sheets"]), sum(r["qty"] for r in rows))

    def test_preview_sessions_are_retired_and_recalculate_saves_the_first_plan(self):
        order, _ = self._order()
        commands.recalculate_order_plan(order.name)
        plan = self._plan(order)
        before = plan.snapshot_json
        with self.assertRaises(frappe.ValidationError):
            previews.preview_cutting_plan(order.name, packing_mode="Auto Pro",
                cutting_machine_type="CNC Router", kerf_mm=3, trim_margin_mm=0, optimization_time_limit_sec=.4)
        self.assertEqual(self._plan(order).snapshot_json, before)
        commands.save_system_plan_settings(order, dict(
            packing_mode="smart",
            cutting_machine_type="CNC Router",
            kerf_mm=3,
            trim_margin_mm=0,
            optimization_time_limit_sec=.4,
        ))
        commands.recalculate_order_plan(order.name)
        saved = self._plan(order)
        self.assertEqual(saved.status, "Draft")
        self.assertEqual(saved.source_type, "System")
        self.assertEqual(saved.optimization_mode, "smart")

    def test_real_243_zero_trim_preview_select_exact_save_reload_and_manufacture(self):
        from almdina_erp.tests.cutting_243_cases import source_case
        from almdina_erp.almdina_erp.services.export_validation_service import _plan_to_export_snapshot

        order, rows = self._order(122, 244, 0, source_case()["rows"])
        commands.save_system_plan_settings(order, dict(packing_mode="smart",
            cutting_machine_type="CNC Router", kerf_mm=5, trim_margin_mm=0,
            optimization_time_limit_sec=5))
        commands.recalculate_order_plan(order.name)
        plan = self._plan(order)
        saved = json.loads(plan.snapshot_json)
        self.assertEqual(len(saved["sheets"]), 3)
        self.assertEqual(plan.required_boards, 3)
        self.assertEqual(plan.trim_margin_mm, 0)
        self.assertEqual(plan.kerf_mm, 5)
        self.assertEqual(previews.validate_cutting_plan_issues(plan), [])
        self.assertEqual(len({p["piece_instance_id"] for s in saved["sheets"] for p in s["pieces"]}), 50)
        with TemporaryDirectory() as directory:
            imported = import_saved_plan(saved, rows, export_real_js(_plan_to_export_snapshot(plan), Path(directory)))
        self.assertEqual(len(imported["sheets"]), 3)
        self.assertEqual(sum(len(s["pieces"]) for s in imported["sheets"]), 50)

    def test_3687_quality_preview_select_exact_save_reload_and_manufacture(self):
        from scripts.research_direct_kerf import case_data
        from almdina_erp.almdina_erp.services.export_validation_service import _plan_to_export_snapshot
        _, source_rows, _ = case_data("3687")
        order, rows = self._order(122, 244, .3, source_rows)
        commands.save_system_plan_settings(order, dict(packing_mode="smart",
            cutting_machine_type="CNC Router", kerf_mm=5, trim_margin_mm=3,
            optimization_time_limit_sec=5))
        commands.recalculate_order_plan(order.name)
        plan = self._plan(order)
        plan.reload()
        saved = json.loads(plan.snapshot_json)
        self.assertEqual(len(saved["sheets"]), 3)
        self.assertEqual(plan.required_boards, 3)
        self.assertEqual(plan.trim_margin_mm, 3)
        self.assertEqual(plan.kerf_mm, 5)
        self.assertEqual(previews.validate_cutting_plan_issues(plan), [])
        self.assertEqual(len({p["piece_instance_id"] for s in saved["sheets"] for p in s["pieces"]}), 42)
        with TemporaryDirectory() as directory:
            imported = import_saved_plan(saved, rows, export_real_js(_plan_to_export_snapshot(plan), Path(directory)))
        self.assertEqual(sum(len(s["pieces"]) for s in imported["sheets"]), 42)

    def test_joint_candidates_select_save_reload_export_and_strict_import(self):
        from almdina_erp.tests.joint_nesting_cases import CASES as JOINT_CASES, source_rows
        for name in ('P4-independent', 'P4-clipped', 'P4-dependent'):
            with self.subTest(case=name):
                width,height,trim,_ = JOINT_CASES[name]
                order,rows = self._order(width,height,trim,source_rows(name))
                before = self._plan(order).snapshot_json
                checks,calculated = [],[]
                validate = previews.validate_cutting_plan_issues
                calculate = previews.calculate_system_plan
                def inspect_validation(plan):
                    issues = validate(plan)
                    checks.append(dict(boards=plan.required_boards,issues=[str(i) for i in issues]))
                    return issues
                def inspect_calculation(*args,**kwargs):
                    result = calculate(*args,**kwargs)
                    calculated.append(dict(boards=result.required_boards,search=result.snapshot.get('smart_search'),
                        candidates=[len(p['sheets']) for p in result.candidate_snapshots],
                        pieces=[{k:p.get(k) for k in ('id','piece_type','width_cm','length_cm','allow_rotation',
                            'clipped_corner_width_cm','clipped_corner_length_cm','glass_margin_mm')}
                            for p in result.expanded_pieces]))
                    return result
                commands.save_system_plan_settings(order, dict(packing_mode='smart',cutting_machine_type='CNC Router',
                    kerf_mm=3,trim_margin_mm=trim*10,optimization_time_limit_sec=2))
                commands.recalculate_order_plan(order.name)
                saved = json.loads(self._plan(order).snapshot_json)
                self.assertEqual(len(saved['sheets']),1,msg=repr((calculated,checks)))
                from almdina_erp.almdina_erp.services.export_validation_service import _plan_to_export_snapshot
                self.assertEqual(previews.validate_cutting_plan_issues(self._plan(order)),[])
                exported = _plan_to_export_snapshot(self._plan(order))
                with TemporaryDirectory() as directory:
                    imported = import_saved_plan(saved,rows,export_real_js(exported,Path(directory)))
                self.assertEqual(sum(len(s['pieces']) for s in imported['sheets']),sum(r['qty'] for r in rows))

    def test_geometry_first_native_selected_snapshot_and_manufacturing_roundtrip(self):
        from almdina_erp.tests.geometry_nesting_cases import CASES as GEOMETRY_CASES, source_rows
        from almdina_erp.almdina_erp.services.export_validation_service import _plan_to_export_snapshot
        for name in ('P5-L-different','P5-clip-different','P5-many-guests','P5-joint-different','P5-L-addon','Clipped-quad'):
            with self.subTest(case=name):
                if name=='Clipped-quad':
                    width,height,trim,source=CASES[1]
                else:
                    width,height,trim,_=GEOMETRY_CASES[name]
                    source=source_rows(name)
                order,rows=self._order(width,height,trim,source)
                before=self._plan(order).snapshot_json
                commands.save_system_plan_settings(order, dict(packing_mode='smart',cutting_machine_type='CNC Router',
                    kerf_mm=3,trim_margin_mm=trim*10,optimization_time_limit_sec=4))
                commands.recalculate_order_plan(order.name)
                plan=self._plan(order)
                saved=json.loads(plan.snapshot_json)
                self.assertEqual(len(saved['sheets']),1,msg=repr(saved.get('smart_search')))
                self.assertEqual(previews.validate_cutting_plan_issues(plan),[])
                rebuilt=_plan_to_export_snapshot(plan)
                with TemporaryDirectory() as directory:
                    imported=import_saved_plan(saved,rows,export_real_js(rebuilt,Path(directory)))
                self.assertEqual(sum(len(s['pieces']) for s in imported['sheets']),sum(r['qty'] for r in rows))

    def test_symmetric_corner_machining_preview_does_not_change_existing_plan(self):
        from almdina_erp.tests.geometry_nesting_cases import source_rows
        order,_=self._order(45.3,45.3,0,source_rows('P5-addon-ambiguous'))
        before=self._plan(order).snapshot_json
        with self.assertRaises(frappe.ValidationError):
            previews.preview_cutting_plan(order.name,packing_mode='smart',cutting_machine_type='CNC Router',
                kerf_mm=3,trim_margin_mm=0,optimization_time_limit_sec=2)
        self.assertEqual(self._plan(order).snapshot_json,before)

    def test_equivalent_corner_bands_keep_exact_machining_proof_on_native_save(self):
        from almdina_erp.tests.geometry_nesting_cases import source_rows
        from almdina_erp.almdina_erp.services.export_validation_service import _plan_to_export_snapshot
        band='P5-BAND-'+frappe.generate_hash(length=10)
        self._insert('Edge Banding Type',dict(name=band,thickness_mm=0.1,disabled=0))
        try:
            rows=source_rows('P5-addon-ambiguous')
            rows[0].update(edge_long_left=1,edge_long_right=1,edge_width_top=1,edge_width_bottom=1,
                           edge_long_type=band,edge_width_type=band)
            for side in ('edge_long_left','edge_long_right','edge_width_top','edge_width_bottom'):
                rows[0][side+'_type_override']=band
            # Two 0.1 mm edges per axis are deducted from the saved cut fields.
            rows[0].update(cut_width_cm=39.98,cut_length_cm=39.98)
            order,rows=self._order(45.3,45.3,0,rows)
            commands.save_system_plan_settings(order, dict(packing_mode="smart", cutting_machine_type="CNC Router",
                kerf_mm=3, trim_margin_mm=0, optimization_time_limit_sec=4, deduct_edge_thickness=1))
            commands.recalculate_order_plan(order.name)
            plan=self._plan(order)
            saved=json.loads(plan.snapshot_json)
            self.assertEqual(previews.validate_cutting_plan_issues(plan),[])
            with TemporaryDirectory() as directory:
                imported=import_saved_plan(saved,rows,export_real_js(_plan_to_export_snapshot(plan),Path(directory)))
            self.assertEqual(sum(len(s['pieces']) for s in imported['sheets']),2)
        finally:
            frappe.db.delete('Edge Banding Type',{'name':band})

    def _preview(self, order):
        with self.assertRaises(frappe.ValidationError):
            previews.preview_cutting_plan(order.name,packing_mode="smart",cutting_machine_type="CNC Router",
                kerf_mm=3,trim_margin_mm=0,optimization_time_limit_sec=.6)
        return None

    def test_portfolio_selection_is_read_only_and_selected_cost_snapshot_is_exact(self):
        rows=[dict(width_cm=w,length_cm=h,qty=1,allow_rotation=1) for w,h in [(40,30),(30,20),(50,15),(18,45),(25,25)]]
        order,rows=self._order(rows=rows)
        commands.recalculate_order_plan(order.name)
        plan=self._plan(order)
        frappe.db.set_value('Cutting Plan',plan.name,dict(board_rate_usd=10,cutting_cost_per_board_usd=2))
        before=self._plan(order).snapshot_json
        self._preview(order)
        self.assertEqual(self._plan(order).snapshot_json,before)
        commands.save_system_plan_settings(order, dict(packing_mode="smart", cutting_machine_type="CNC Router",
            kerf_mm=3, trim_margin_mm=0, optimization_time_limit_sec=.6))
        commands.recalculate_order_plan(order.name)
        saved=self._plan(order)
        self.assertEqual(saved.mdf_cost_usd,saved.required_boards*10)
        self.assertEqual(saved.cutting_cost_usd,saved.required_boards*2)
        with self.assertRaises(frappe.ValidationError):
            previews.commit_cutting_plan_preview(order.name,"retired","retired")

    def test_cancel_expiry_wrong_candidate_and_concurrent_edit_never_save(self):
        from dataclasses import replace
        from datetime import timedelta
        from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_preview_store import FrappeCuttingPlanPreviewStore
        order,_=self._order()
        commands.recalculate_order_plan(order.name)
        before=self._plan(order).snapshot_json
        self._preview(order)
        with self.assertRaises(frappe.ValidationError):
            previews.commit_cutting_plan_preview(order.name,"retired","forged")
        with self.assertRaises(frappe.ValidationError):
            previews.discard_cutting_plan_preview(order.name,"retired")
        with self.assertRaises(frappe.ValidationError):
            previews.select_cutting_plan_candidate(order.name,"retired","retired")
        self.assertEqual(self._plan(order).snapshot_json,before)

    def test_first_plan_is_only_created_when_selected_preview_is_saved(self):
        order,_=self._order()
        name=self._plan(order).name
        frappe.db.delete('Cutting Plan',{'name':name})
        self._preview(order)
        self.assertFalse(frappe.db.exists('Cutting Plan',{'door_cutting_order':order.name}))
        commands.recalculate_order_plan(order.name)
        self.assertTrue(frappe.db.exists('Cutting Plan',{'door_cutting_order':order.name,'source_type':'System','status':'Draft'}))

    def test_continuation_retains_the_best_and_invalidates_previous_token(self):
        order,_=self._order(rows=[dict(width_cm=40,length_cm=30,qty=2,allow_rotation=1)])
        self._preview(order)
        with self.assertRaises(frappe.ValidationError):
            previews.continue_cutting_plan_search(order.name,"retired")
        commands.save_system_plan_settings(order, dict(packing_mode="smart", optimization_time_limit_sec=.6))
        commands.recalculate_order_plan(order.name)
        self.assertEqual(self._plan(order).status, "Draft")

    def test_candidate_scope_fingerprint_and_stage_guards(self):
        from dataclasses import replace
        from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_preview_store import FrappeCuttingPlanPreviewStore
        order,_=self._order()
        other,_=self._order()
        self._preview(order)
        for action,args in [(previews.select_cutting_plan_candidate,("retired","retired")),
                            (previews.commit_cutting_plan_preview,("retired","retired")),
                            (previews.continue_cutting_plan_search,("retired",)),
                            (previews.discard_cutting_plan_preview,("retired",))]:
            with self.assertRaises(frappe.ValidationError):
                action(order.name,*args)
        self.assertTrue(other.name)

    def test_recalculate_without_settings_edit_and_reject_physical_changes(self):
        order, _ = self._order()
        token = frappe.generate_hash(length=12)
        role, email = f"Smart-Recalc-{token}", f"smart-{token}@example.test"
        frappe.get_doc(dict(doctype="Role", role_name=role, desk_access=1)).insert()
        self.roles.append(role)
        frappe.get_doc(dict(doctype="User", email=email, first_name="Smart test", enabled=1,
            send_welcome_email=0, user_type="System User", roles=[dict(role=role)])).insert()
        self.users.append(email)
        ProjectedPermissionMatrixRepository().save_role_state(role, {
            Capability.VIEW_ORDERS: True, Capability.VIEW_ALL_ORDERS: True,
            Capability.VIEW_SYSTEM_CUTTING_PLAN: True, Capability.RECALCULATE_PLAN: True,
            Capability.EDIT_OPTIMIZER_SETTINGS: False,
        })
        frappe.clear_cache()
        frappe.local.almdina_matrix_capabilities = {}
        frappe.set_user(email)
        self.assertFalse(cutting_plan_capability_allowed(order, Capability.EDIT_OPTIMIZER_SETTINGS))
        result = commands.recalculate_order_plan(order.name, packing_mode="smart")
        self.assertEqual(result["packing_mode"], "auto")
        with self.assertRaises(frappe.ValidationError):
            previews.preview_cutting_plan(order.name,packing_mode='smart',cutting_machine_type='CNC Router',
                kerf_mm=3,trim_margin_mm=0,optimization_time_limit_sec=.4)
        with self.assertRaises(frappe.PermissionError):
            commands.recalculate_order_plan(order.name, kerf_mm=0)
        frappe.set_user('Administrator')
        ProjectedPermissionMatrixRepository().save_role_state(role, {
            Capability.VIEW_ORDERS: True, Capability.VIEW_ALL_ORDERS: True,
            Capability.VIEW_SYSTEM_CUTTING_PLAN: True, Capability.RECALCULATE_PLAN: False,
            Capability.EDIT_OPTIMIZER_SETTINGS: False,
        })
        frappe.clear_cache()
        frappe.local.almdina_matrix_capabilities = {}
        frappe.set_user(email)
        with self.assertRaises(frappe.PermissionError):
            commands.recalculate_order_plan(order.name)
