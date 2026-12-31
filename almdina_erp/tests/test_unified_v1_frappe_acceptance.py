"""Run only on an explicitly enabled, isolated Unified V1 test database.

Uses the actual preview/continuation/exact save/approval/export APIs. It is not
an offline test; failure to run this module is not evidence of QA parity.
"""
import base64
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pytest
frappe = pytest.importorskip('frappe')
pytest.importorskip('frappe.tests.utils')
from frappe.tests.utils import FrappeTestCase
from almdina_erp.tests import test_smart_cutting_integration as fixtures
from almdina_erp.tests.test_smart_cutting_manufacturing import CASES, import_saved_plan
from almdina_erp.tests.test_cutting_industrial_gaps import export_real_js
from almdina_erp.almdina_erp.infrastructure.frappe.v1_qa_engine import unified_v1_enabled_for_site
from almdina_erp.almdina_erp.services import (
    cutting_plan_command_service as commands,
    cutting_plan_preview_search_job_service as preview_search,
    cutting_plan_preview_service as previews,
    dxf_export_service as export,
    masar_inspector as inspector,
)


class TestUnifiedV1FrappeAcceptance(FrappeTestCase):
    _insert = staticmethod(fixtures.TestSmartCuttingIntegration._insert)
    _order = fixtures.TestSmartCuttingIntegration._order
    _plan = fixtures.TestSmartCuttingIntegration._plan

    def setUp(self):
        self.ready=False
        site=str(frappe.local.site or '')
        if not unified_v1_enabled_for_site(site):
            self.skipTest("Requires an explicitly pinned Unified V1 test site")
        super().setUp()
        frappe.set_user('Administrator')
        self.orders=[]
        self.ready=True

    def tearDown(self):
        if not self.ready:return
        frappe.set_user('Administrator')
        for name in self.orders:
            for plan in frappe.get_all('Cutting Plan',filters={'door_cutting_order':name},pluck='name'):
                for doctype in ('Cutting Plan Source','Cutting Plan Piece'):
                    frappe.db.delete(doctype,{'parent':plan})
            frappe.db.delete('Cutting Plan',{'door_cutting_order':name})
            frappe.db.delete('Door Cutting Order Detail',{'parent':name})
            frappe.db.delete('Door Cutting Order',{'name':name})
        frappe.clear_cache()
        super().tearDown()

    def test_recalculate_and_inspector_use_unified_v1(self):
        order, _ = self._order()
        commands.recalculate_order_plan(order.name, optimization_time_limit_sec=3)
        before = self._plan(order).snapshot_json
        self.assertEqual(json.loads(before)["smart_search"]["experiment_engine"], "unified_v1")
        with patch.dict(os.environ, {"MASAR_INSPECTOR": "1"}):
            result = inspector.run(order.name)
            _, store = inspector._access(order.name)
            report = store.get(result["run_id"])
            self.assertEqual(report["summary"]["settings"]["engine"], "V1DomainCuttingEngineAdapter")
            self.assertTrue(report["summary"]["published"])
            self.assertEqual(self._plan(order).snapshot_json, before)

    def test_undrawn_special_preview_and_exact_save_preserve_approval_gate(self):
        order, _ = self._order(rows=[
            dict(piece_type="Special", width_cm=30, length_cm=40, qty=1, allow_rotation=1),
            dict(piece_type="Regular", width_cm=25, length_cm=30, qty=2),
        ])
        preview = previews.preview_cutting_plan(order.name, packing_mode="smart",
            cutting_machine_type="CNC Router", kerf_mm=3, trim_margin_mm=0,
            optimization_time_limit_sec=5)
        self.assertEqual(preview["plan"]["smart_search"]["experiment_engine"], "unified_v1")
        self.assertTrue(preview["plan"]["validation"]["is_valid"])
        previews.commit_cutting_plan_preview(order.name, preview["preview_id"], preview["candidate_id"])
        plan = self._plan(order)
        saved = json.loads(plan.snapshot_json)
        raw = next(piece for sheet in saved["sheets"] for piece in sheet["pieces"]
                   if piece["piece_type"] == "Special")
        self.assertFalse(raw.get("special_shape_geometry_json"))
        self.assertFalse(raw.get("geometry"))
        with self.assertRaises(frappe.ValidationError):
            commands.approve_order_plan(order, "System", plan_name=plan.name)
        plan.reload()
        self.assertEqual(plan.status, "Draft")

    def test_preview_continue_exact_save_approve_dxf(self):
        import ezdxf
        for width,height,trim,rows in CASES:
            with self.subTest(width=width,height=height,kind=rows[0].get('piece_type')):
                order,rows=self._order(width,height,trim,rows)
                before=self._plan(order).snapshot_json
                first=previews.preview_cutting_plan(order.name,packing_mode='smart',
                    cutting_machine_type='CNC Router',kerf_mm=3,trim_margin_mm=trim*10,
                    optimization_time_limit_sec=10)
                self.assertEqual(first['plan']['smart_search']['experiment_engine'],'unified_v1')
                self.assertTrue(first['plan']['validation']['is_valid'])
                self.assertEqual(self._plan(order).snapshot_json,before)
                started=previews.continue_cutting_plan_search(order.name,first['preview_id'])
                preview_search.run_cutting_plan_preview_search_job(
                    order.name, first['preview_id'], frappe.session.user,
                    started['generation'], started['job_id'],
                )
                second=previews.get_cutting_plan_search_result(order.name, started['job_id'])
                previews.acknowledge_cutting_plan_search_result(
                    order.name, started['job_id'], second['preview_id']
                )
                self.assertLessEqual(tuple(second['plan']['industrial_rank']),tuple(first['plan']['industrial_rank']))
                self.assertEqual(second['search_round'],1)
                self.assertEqual(second['plan']['smart_search']['experiment_engine'], 'unified_v1')
                self.assertEqual(self._plan(order).snapshot_json,before)
                with patch.object(previews,'calculate_system_plan',side_effect=AssertionError('optimizer called during exact commit')):
                    selected=previews.select_cutting_plan_candidate(order.name,second['preview_id'],second['candidate_id'])
                    receipt=previews.commit_cutting_plan_preview(order.name,second['preview_id'],selected['candidate_id'])
                self.assertTrue(receipt['exact_preview_commit'])
                plan=self._plan(order)
                saved=json.loads(plan.snapshot_json)
                self.assertEqual(saved,selected['plan'])
                receipt=commands.approve_order_plan(order,'System',plan_name=plan.name)
                self.assertEqual(receipt['cutting_plan'],plan.name)
                plan.reload(); order.reload()
                self.assertEqual(plan.status,'Approved')
                self.assertEqual(order.approved_plan,plan.name)
                sealed=json.loads(plan.snapshot_json)
                self.assertEqual(sealed['sheets'],saved['sheets'])
                self.assertEqual(sealed['approved_cut_paths']['disposition'],'sealed')
                payload=export.get_validated_dxf_plan(order_name=order.name,plan_source='approved')
                self.assertEqual(payload['cut_path_source'],'approved')
                with TemporaryDirectory() as tmp:
                    file=export_real_js(payload['plan'],Path(tmp))
                    normalized=export.normalize_dxf_for_autocad(base64.b64encode(file.read_bytes()).decode('ascii'),order_name=order.name)
                    file.write_bytes(base64.b64decode(normalized['content_b64'],validate=True))
                    self.assertFalse(ezdxf.readfile(file).audit().errors)
                    imported=import_saved_plan(saved,rows,file)
                    ids=lambda p:{r['piece_instance_id'] for s in p['sheets'] for r in s['pieces']}
                    self.assertEqual(ids(saved),ids(imported))
