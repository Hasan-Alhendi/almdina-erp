"""Real Redis/DB/worker coverage for automatic background plan recalculation."""

from __future__ import annotations

import json
import threading
import time
from unittest.mock import patch

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.application.cutting.system_plan_recalculation_job import (
    CANCELLED,
    COMPLETED,
    FAILED,
    QUEUED,
    RUNNING,
    JobState,
)
from almdina_erp.almdina_erp.infrastructure.frappe.system_plan_recalculation_job_store import (
    FrappeSystemPlanRecalculationJobStore,
)
from almdina_erp.almdina_erp.services import cutting_plan_command_service as commands
from almdina_erp.almdina_erp.services import cutting_plan_preview_service as previews
from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import (
    _still_stale,
    enqueue_system_plan_recalculation,
    get_system_plan_recalculation_status,
    run_system_plan_recalculation_job,
)
from almdina_erp.tests import test_smart_cutting_integration as fixtures


class TestAutomaticBackgroundPlanRecalculation(FrappeTestCase):
    _insert = staticmethod(fixtures.TestSmartCuttingIntegration._insert)
    _order = fixtures.TestSmartCuttingIntegration._order
    _plan = fixtures.TestSmartCuttingIntegration._plan

    def setUp(self):
        super().setUp()
        frappe.set_user("Administrator")
        frappe.flags.in_test = True
        self.orders = []
        self.store = FrappeSystemPlanRecalculationJobStore()
        self._enqueue_patch = patch(
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service._enqueue_worker"
        )
        self._enqueue_patch.start()

    def tearDown(self):
        if getattr(self, "_enqueue_patch", None) is not None:
            self._enqueue_patch.stop()
            self._enqueue_patch = None
        frappe.set_user("Administrator")
        for name in getattr(self, "orders", []):
            self.store.clear_cancel(name)
            self.store.clear_save_in_progress(name)
            self.store.clear_heartbeat(name)
            frappe.cache.delete_value(self.store.test_hold_key(name))
            frappe.cache.delete_value(self.store.key(name))
            for plan in frappe.get_all("Cutting Plan", filters={"door_cutting_order": name}, pluck="name"):
                for doctype in ("Cutting Plan Source", "Cutting Plan Piece"):
                    frappe.db.delete(doctype, {"parent": plan})
            frappe.db.delete("Cutting Plan", {"door_cutting_order": name})
            frappe.db.delete("Door Cutting Order Detail", {"parent": name})
            frappe.db.delete("Door Cutting Order", {"name": name})
        for band in getattr(self, "bands", []):
            frappe.db.delete("Edge Banding Type", {"name": band})
        frappe.db.commit()
        super().tearDown()

    def _fresh_order(self):
        order, rows = self._order()
        commands.recalculate_order_plan(order.name)
        return order, rows

    def _run_worker(self, order_name, generation):
        run_system_plan_recalculation_job(order_name, "Administrator", generation)
        frappe.db.commit()

    def _refresh_db(self):
        frappe.db.commit()

    def _await_job(self, order_name, timeout=30):
        deadline = time.monotonic() + timeout
        current = None
        while time.monotonic() < deadline:
            current = self.store.get(order_name)
            if current and current.status in {COMPLETED, FAILED, CANCELLED}:
                self._refresh_db()
                return current
            time.sleep(0.05)
        self.fail(f"background job did not finish: {current}")

    def test_enqueue_with_200_second_budget_returns_without_running_optimizer(self):
        order, _ = self._fresh_order()
        started = time.monotonic()
        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.calculate_system_plan_result",
            side_effect=AssertionError("enqueue must not run the optimizer"),
        ):
            result = enqueue_system_plan_recalculation(
                order.name,
                packing_mode="smart",
                cutting_machine_type="CNC Router",
                kerf_mm=3,
                trim_margin_mm=0,
                optimization_time_limit_sec=200,
                force_recalculate=1,
            )
        elapsed = time.monotonic() - started
        self.assertTrue(result["queued"])
        self.assertEqual(result["status"], QUEUED)
        self.assertLess(elapsed, 2.0)
        current = self.store.get(order.name)
        self.assertEqual(current.status, QUEUED)
        self.assertEqual(float(current.requested_settings["optimization_time_limit_sec"]), 200)

    def test_worker_auto_saves_first_recommended_draft_and_settings(self):
        order, _ = self._fresh_order()
        plan = self._plan(order)
        before = plan.snapshot_json
        before_kerf = plan.kerf_mm
        result = enqueue_system_plan_recalculation(
            order.name,
            packing_mode="smart",
            kerf_mm=4,
            optimization_time_limit_sec=0.4,
            force_recalculate=1,
        )
        self._run_worker(order.name, result["generation"])
        saved = self._plan(order)
        saved.reload()
        self.assertEqual(saved.status, "Draft")
        self.assertEqual(saved.source_type, "System")
        self.assertEqual(float(saved.kerf_mm), 4)
        self.assertEqual(saved.optimization_mode, "smart")
        self.assertNotEqual(saved.snapshot_json, before)
        self.assertNotEqual(float(before_kerf), 4)
        snapshot = json.loads(saved.snapshot_json)
        self.assertTrue(snapshot.get("sheets"))
        status = get_system_plan_recalculation_status(order.name)
        self.assertEqual(status["status"], COMPLETED)
        self.assertEqual(status["plan_name"], saved.name)
        self.assertNotIn("mdf_cost_usd", status)
        self.assertNotIn("total_cost_usd", status)

    def test_failed_calculation_keeps_previous_plan_and_settings(self):
        order, _ = self._fresh_order()
        plan = self._plan(order)
        before_json = plan.snapshot_json
        before_kerf = plan.kerf_mm
        result = enqueue_system_plan_recalculation(
            order.name,
            kerf_mm=5,
            force_recalculate=1,
        )
        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.calculate_system_plan_result",
            side_effect=frappe.ValidationError("forced calculation failure"),
        ):
            self._run_worker(order.name, result["generation"])
        plan.reload()
        self.assertEqual(plan.snapshot_json, before_json)
        self.assertEqual(plan.kerf_mm, before_kerf)
        status = get_system_plan_recalculation_status(order.name)
        self.assertEqual(status["status"], FAILED)
        self.assertTrue(status["error"])

    def test_failed_persist_does_not_replace_saved_plan(self):
        order, _ = self._fresh_order()
        plan = self._plan(order)
        before_json = plan.snapshot_json
        before_kerf = plan.kerf_mm
        result = enqueue_system_plan_recalculation(order.name, kerf_mm=5, force_recalculate=1)
        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.persist_system_plan_result",
            side_effect=RuntimeError("forced persist failure"),
        ):
            self._run_worker(order.name, result["generation"])
        plan.reload()
        self.assertEqual(plan.snapshot_json, before_json)
        self.assertEqual(plan.kerf_mm, before_kerf)
        self.assertEqual(get_system_plan_recalculation_status(order.name)["status"], FAILED)

    def test_repeated_same_settings_enqueue_is_coalesced(self):
        order, _ = self._fresh_order()
        first = enqueue_system_plan_recalculation(order.name, kerf_mm=3, force_recalculate=1)
        second = enqueue_system_plan_recalculation(order.name, kerf_mm=3, force_recalculate=1)
        self.assertTrue(first["queued"])
        self.assertFalse(second["queued"])
        self.assertEqual(second["reason"], "already_active_same_request")
        self.assertEqual(first["generation"], second["generation"])

    def test_stale_generation_cannot_overwrite_a_newer_job(self):
        order, _ = self._fresh_order()
        first = enqueue_system_plan_recalculation(order.name, kerf_mm=3, force_recalculate=1)
        self.store.put(
            JobState(
                order_name=order.name,
                status=QUEUED,
                generation=int(first["generation"]) + 1,
                queued_at=str(frappe.utils.now_datetime()),
                job_id="newer",
                requested_by="Administrator",
                force_recalculate=True,
                requested_settings={"kerf_mm": 4},
            )
        )
        before = self._plan(order).snapshot_json
        self._run_worker(order.name, first["generation"])
        self.assertEqual(self._plan(order).snapshot_json, before)
        self.assertEqual(self.store.get(order.name).generation, int(first["generation"]) + 1)

    def test_abandoned_running_job_is_reclaimed_on_status_read(self):
        order, _ = self._fresh_order()
        self.store.put(
            JobState(
                order_name=order.name,
                status=RUNNING,
                generation=9,
                queued_at=str(frappe.utils.now_datetime()),
                job_id="dead-worker",
                requested_by="Administrator",
            )
        )
        self.store.clear_heartbeat(order.name)
        status = get_system_plan_recalculation_status(order.name)
        self.assertEqual(status["status"], FAILED)
        self.assertTrue(status["error"])
        self.assertNotEqual(status["status"], RUNNING)

    def test_preview_endpoints_are_retired(self):
        order, _ = self._fresh_order()
        before = self._plan(order).snapshot_json
        with self.assertRaises(frappe.ValidationError):
            previews.preview_cutting_plan(order.name, packing_mode="smart")
        with self.assertRaises(frappe.ValidationError):
            previews.continue_cutting_plan_search(order.name, "retired")
        with self.assertRaises(frappe.ValidationError):
            previews.commit_cutting_plan_preview(order.name, "retired", "retired")
        self.assertEqual(self._plan(order).snapshot_json, before)

    def test_uploaded_and_approved_plans_are_not_rewritten_by_system_recalc(self):
        order, _ = self._fresh_order()
        system = self._plan(order)
        uploaded = frappe.get_doc(
            {
                "doctype": "Cutting Plan",
                "door_cutting_order": order.name,
                "plan_kind": "Order",
                "source_type": "Uploaded DXF",
                "status": "Draft",
                "snapshot_json": json.dumps({"sheets": [{"id": "uploaded"}]}),
            }
        )
        uploaded.insert(ignore_permissions=True)
        commands.approve_order_plan(order, "System", plan_name=system.name)
        approved_json = frappe.db.get_value("Cutting Plan", system.name, "snapshot_json")
        uploaded_json = uploaded.snapshot_json
        result = enqueue_system_plan_recalculation(order.name, force_recalculate=1)
        if result.get("queued"):
            self._run_worker(order.name, result["generation"])
        self.assertEqual(
            frappe.db.get_value("Cutting Plan", uploaded.name, "snapshot_json"),
            uploaded_json,
        )
        approved = frappe.get_doc("Cutting Plan", system.name)
        if approved.status == "Approved":
            self.assertEqual(approved.snapshot_json, approved_json)

    def test_worker_completes_without_a_browser_session(self):
        self._enqueue_patch.stop()
        self._enqueue_patch = None
        order, _ = self._fresh_order()
        before = self._plan(order).snapshot_json
        frappe.db.commit()
        result = enqueue_system_plan_recalculation(
            order.name,
            kerf_mm=4,
            optimization_time_limit_sec=0.4,
            force_recalculate=1,
        )
        frappe.db.commit()
        self.assertTrue(result["queued"])
        finished = self._await_job(order.name, timeout=40)
        self.assertEqual(finished.status, COMPLETED)
        saved = self._plan(order)
        saved.reload()
        self.assertEqual(saved.status, "Draft")
        self.assertEqual(float(saved.kerf_mm), 4)
        self.assertNotEqual(saved.snapshot_json, before)
        self.assertTrue(json.loads(saved.snapshot_json).get("sheets"))

    def test_save_during_held_calculation_does_not_wait_for_optimizer(self):
        order, _ = self._fresh_order()
        result = enqueue_system_plan_recalculation(order.name, force_recalculate=1)
        self.store.set_test_hold(order.name, 4)
        site = str(frappe.local.site)
        sites_path = str(frappe.local.sites_path)
        started = threading.Event()

        def _worker():
            frappe.init(site=site, sites_path=sites_path)
            frappe.connect()
            frappe.set_user("Administrator")
            frappe.flags.in_test = True
            try:
                started.set()
                run_system_plan_recalculation_job(order.name, "Administrator", result["generation"])
                frappe.db.commit()
            finally:
                frappe.destroy()

        worker = threading.Thread(target=_worker)
        worker.start()
        self.assertTrue(started.wait(timeout=5))
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            current = self.store.get(order.name)
            if current and current.status == RUNNING:
                break
            time.sleep(0.05)
        save_started = time.monotonic()
        frappe.db.set_value(
            "Door Cutting Order",
            order.name,
            "order_notes",
            "save-during-calculation",
        )
        frappe.db.commit()
        elapsed = time.monotonic() - save_started
        worker.join(timeout=10)
        self.assertLess(elapsed, 2.0)
        self.assertFalse(worker.is_alive())

    def test_optimizer_result_matches_sync_recalculate_for_same_inputs(self):
        order, _ = self._order()
        commands.save_system_plan_settings(
            order,
            dict(
                packing_mode="smart",
                kerf_mm=3,
                trim_margin_mm=0,
                optimization_time_limit_sec=0.4,
            ),
        )
        commands.recalculate_order_plan(order.name)
        sync_snapshot = json.loads(self._plan(order).snapshot_json)
        other, _ = self._fresh_order()
        result = enqueue_system_plan_recalculation(
            other.name,
            packing_mode="smart",
            kerf_mm=3,
            trim_margin_mm=0,
            optimization_time_limit_sec=0.4,
            force_recalculate=1,
        )
        self._run_worker(other.name, result["generation"])
        worker_snapshot = json.loads(self._plan(other).snapshot_json)
        self.assertEqual(len(worker_snapshot.get("sheets") or []), len(sync_snapshot.get("sheets") or []))
        self.assertEqual(
            [sheet.get("sheet_no") for sheet in worker_snapshot.get("sheets") or []],
            [sheet.get("sheet_no") for sheet in sync_snapshot.get("sheets") or []],
        )

    def test_changed_settings_during_active_job_are_kept_for_rerun(self):
        order, _ = self._fresh_order()
        first = enqueue_system_plan_recalculation(order.name, kerf_mm=4, force_recalculate=1)
        second = enqueue_system_plan_recalculation(order.name, kerf_mm=5, force_recalculate=1)
        self.assertTrue(first["queued"])
        self.assertFalse(second["queued"])
        current = self.store.get(order.name)
        self.assertTrue(current.pending_rerun)
        self.assertEqual(float((current.pending_settings or {}).get("kerf_mm")), 5)

    def test_two_status_readers_see_the_same_active_job(self):
        order, _ = self._fresh_order()
        enqueue_system_plan_recalculation(order.name, force_recalculate=1)
        first = get_system_plan_recalculation_status(order.name)
        second = get_system_plan_recalculation_status(order.name)
        self.assertEqual(first["status"], QUEUED)
        self.assertEqual(first["generation"], second["generation"])
        self.assertEqual(first["job_id"], second["job_id"])

    def test_non_geometric_order_edit_does_not_stale_the_saved_plan(self):
        order, _ = self._fresh_order()
        self.assertFalse(_still_stale(order))
        frappe.db.set_value("Door Cutting Order", order.name, "order_notes", "customer label only")
        frappe.db.commit()
        order.reload()
        self.assertFalse(_still_stale(order))

    def _edge_order(self, *, deduct):
        band = "TEST-RECALC-BAND-" + frappe.generate_hash(length=8)
        self._insert("Edge Banding Type", dict(name=band, thickness_mm=2, disabled=0))
        self.bands = getattr(self, "bands", [])
        self.bands.append(band)
        rows = [dict(
            width_cm=40,
            length_cm=30,
            qty=1,
            edge_long_left=1,
            edge_long_right=1,
            edge_width_top=1,
            edge_width_bottom=1,
            edge_long_type=band,
            edge_width_type=band,
            edge_long_left_type_override=band,
            edge_long_right_type_override=band,
            edge_width_top_type_override=band,
            edge_width_bottom_type_override=band,
            cut_width_cm=39.6 if deduct else 40,
            cut_length_cm=29.6 if deduct else 30,
        )]
        order, _ = self._order(80, 60, 0, rows)
        frappe.db.set_value("Door Cutting Order", order.name, "default_edge_type", band)
        commands.save_system_plan_settings(order, dict(
            packing_mode="smart",
            cutting_machine_type="CNC Router",
            kerf_mm=3,
            trim_margin_mm=0,
            optimization_time_limit_sec=0.4,
            deduct_edge_thickness=1 if deduct else 0,
        ))
        commands.recalculate_order_plan(order.name)
        order.reload()
        return order

    def test_deduct_edge_thickness_syncs_cut_dimensions_in_both_directions(self):
        order = self._edge_order(deduct=True)
        piece = order.pieces[0]
        self.assertAlmostEqual(float(piece.cut_width_cm), 39.6, places=3)
        self.assertAlmostEqual(float(piece.cut_length_cm), 29.6, places=3)

        off = enqueue_system_plan_recalculation(
            order.name,
            deduct_edge_thickness=0,
            force_recalculate=1,
        )
        self._run_worker(order.name, off["generation"])
        order.reload()
        plan = self._plan(order)
        plan.reload()
        self.assertEqual(int(plan.deduct_edge_thickness or 0), 0)
        self.assertAlmostEqual(float(order.pieces[0].cut_width_cm), 40.0, places=3)
        self.assertAlmostEqual(float(order.pieces[0].cut_length_cm), 30.0, places=3)
        self.assertFalse(_still_stale(order))

        on = enqueue_system_plan_recalculation(
            order.name,
            deduct_edge_thickness=1,
            force_recalculate=1,
        )
        self._run_worker(order.name, on["generation"])
        order.reload()
        plan = self._plan(order)
        plan.reload()
        self.assertEqual(int(plan.deduct_edge_thickness or 0), 1)
        self.assertAlmostEqual(float(order.pieces[0].cut_width_cm), 39.6, places=3)
        self.assertAlmostEqual(float(order.pieces[0].cut_length_cm), 29.6, places=3)
        self.assertFalse(_still_stale(order))

    def _saved_state(self, order):
        frappe.db.commit()
        plan_name = self._plan(order).name
        plan_row = frappe.db.get_value(
            "Cutting Plan",
            plan_name,
            [
                "snapshot_json",
                "kerf_mm",
                "deduct_edge_thickness",
                "mdf_cost_usd",
                "total_cost_usd",
                "plan_needs_recalculation",
            ],
            as_dict=True,
        )
        piece = frappe.db.get_value(
            "Door Cutting Order Detail",
            {"parent": order.name},
            ["cut_width_cm", "cut_length_cm"],
            as_dict=True,
        )
        return {
            "plan": plan_row,
            "piece": piece,
        }

    def _assert_saved_state_unchanged(self, order, before):
        after = self._saved_state(order)
        self.assertEqual(after["plan"]["snapshot_json"], before["plan"]["snapshot_json"])
        self.assertEqual(float(after["plan"]["kerf_mm"]), float(before["plan"]["kerf_mm"]))
        self.assertEqual(
            int(after["plan"]["deduct_edge_thickness"] or 0),
            int(before["plan"]["deduct_edge_thickness"] or 0),
        )
        self.assertEqual(float(after["plan"]["mdf_cost_usd"] or 0), float(before["plan"]["mdf_cost_usd"] or 0))
        self.assertEqual(float(after["plan"]["total_cost_usd"] or 0), float(before["plan"]["total_cost_usd"] or 0))
        self.assertEqual(float(after["piece"]["cut_width_cm"]), float(before["piece"]["cut_width_cm"]))
        self.assertEqual(float(after["piece"]["cut_length_cm"]), float(before["piece"]["cut_length_cm"]))

    def test_partial_plan_write_rolls_back_the_previous_plan(self):
        order, _ = self._fresh_order()
        before = self._saved_state(order)
        result = enqueue_system_plan_recalculation(order.name, kerf_mm=5, force_recalculate=1)
        original = commands.persist_system_plan_result

        def write_then_fail(*args, **kwargs):
            original(*args, **kwargs)
            raise RuntimeError("failed after writing plan rows")

        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service.persist_system_plan_result",
            side_effect=write_then_fail,
        ):
            self._run_worker(order.name, result["generation"])
        self._assert_saved_state_unchanged(order, before)
        self.assertEqual(get_system_plan_recalculation_status(order.name)["status"], FAILED)

    def test_cost_update_failure_rolls_back_plan_and_cost(self):
        order, _ = self._fresh_order()
        before = self._saved_state(order)
        result = enqueue_system_plan_recalculation(order.name, kerf_mm=5, force_recalculate=1)
        original = commands.refresh_order_commercial_totals

        def write_then_fail(*args, **kwargs):
            original(*args, **kwargs)
            raise RuntimeError("failed during cost update")

        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_command_service.refresh_order_commercial_totals",
            side_effect=write_then_fail,
        ):
            self._run_worker(order.name, result["generation"])
        self._assert_saved_state_unchanged(order, before)
        self.assertEqual(get_system_plan_recalculation_status(order.name)["status"], FAILED)

    def test_cut_dimension_sync_failure_rolls_back_settings_and_sizes(self):
        order = self._edge_order(deduct=True)
        before = self._saved_state(order)
        result = enqueue_system_plan_recalculation(
            order.name,
            deduct_edge_thickness=0,
            force_recalculate=1,
        )
        original = commands._sync_saved_cut_policy

        def write_then_fail(*args, **kwargs):
            original(*args, **kwargs)
            raise RuntimeError("failed during cut-dimension sync")

        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_command_service._sync_saved_cut_policy",
            side_effect=write_then_fail,
        ):
            self._run_worker(order.name, result["generation"])
        self._assert_saved_state_unchanged(order, before)
        self.assertEqual(get_system_plan_recalculation_status(order.name)["status"], FAILED)

    def test_failure_before_final_commit_rolls_back_and_skips_success_event(self):
        order, _ = self._fresh_order()
        before = self._saved_state(order)
        result = enqueue_system_plan_recalculation(order.name, kerf_mm=5, force_recalculate=1)
        published = []
        original_publish = FrappeSystemPlanRecalculationJobStore.publish
        original_commit = frappe.db.commit
        commit_count = {"n": 0}

        def capture_publish(store, state):
            published.append(str(state.status))
            return original_publish(store, state)

        def fail_final_commit(*args, **kwargs):
            commit_count["n"] += 1
            if commit_count["n"] >= 3:
                raise RuntimeError("failed before final commit")
            return original_commit(*args, **kwargs)

        with patch.object(FrappeSystemPlanRecalculationJobStore, "publish", capture_publish), patch.object(
            frappe.db, "commit", side_effect=fail_final_commit
        ):
            run_system_plan_recalculation_job(order.name, "Administrator", result["generation"])
        original_commit()
        self._assert_saved_state_unchanged(order, before)
        self.assertNotIn(COMPLETED, published)
        self.assertEqual(get_system_plan_recalculation_status(order.name)["status"], FAILED)

    def test_queued_job_is_not_failed_while_waiting(self):
        order, _ = self._fresh_order()
        queued = enqueue_system_plan_recalculation(order.name, force_recalculate=1)
        self.store.clear_heartbeat(order.name)
        status = get_system_plan_recalculation_status(order.name)
        self.assertEqual(status["status"], QUEUED)
        self.assertEqual(status["generation"], queued["generation"])

    def test_dead_running_worker_is_failed_without_replacing_the_saved_plan(self):
        order, _ = self._fresh_order()
        before = self._plan(order).snapshot_json
        self.store.put(
            JobState(
                order_name=order.name,
                status=RUNNING,
                generation=4,
                queued_at=str(frappe.utils.now_datetime()),
                job_id="dead-worker-realtime",
                requested_by="Administrator",
            )
        )
        self.store.clear_heartbeat(order.name)
        published = []
        original_publish = FrappeSystemPlanRecalculationJobStore.publish

        def capture_publish(store, state):
            published.append((str(state.status), int(state.generation or 0)))
            return original_publish(store, state)

        with patch.object(FrappeSystemPlanRecalculationJobStore, "publish", capture_publish):
            from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import (
                watch_system_plan_recalculation_job,
            )

            watch_system_plan_recalculation_job(order.name, 4)
        frappe.db.commit()
        status = get_system_plan_recalculation_status(order.name)
        self.assertEqual(status["status"], FAILED)
        self.assertIn((FAILED, 4), published)
        self.assertEqual(self._plan(order).snapshot_json, before)

    def test_old_generation_failure_does_not_replace_a_newer_job(self):
        order, _ = self._fresh_order()
        self.store.put(
            JobState(
                order_name=order.name,
                status=RUNNING,
                generation=8,
                queued_at=str(frappe.utils.now_datetime()),
                job_id="newer-job",
                requested_by="Administrator",
            )
        )
        self.store.touch_heartbeat(order.name, 8)
        from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import (
            on_system_plan_recalculation_job_failure,
        )

        on_system_plan_recalculation_job_failure(
            type("Job", (), {"kwargs": {"kwargs": {"order_name": order.name, "generation": 7}}})()
        )
        current = self.store.get(order.name)
        self.assertEqual(current.status, RUNNING)
        self.assertEqual(current.generation, 8)
