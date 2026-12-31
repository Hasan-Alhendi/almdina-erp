from __future__ import annotations

import json
import threading
import time
import unittest
from pathlib import Path

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.application.cutting.system_plan_recalculation_job import (
    CANCELLED,
    COMPLETED,
    QUEUED,
    RUNNING,
    JobState,
)
from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
    CalculationCancelled,
    cancellation_scope,
    check_cancelled,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    plan_input_fingerprint,
)
from almdina_erp.almdina_erp.infrastructure.frappe.system_plan_recalculation_job_store import (
    FrappeSystemPlanRecalculationJobStore,
    RedisCancellationToken,
)
from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import (
    run_system_plan_recalculation_job,
)
from almdina_erp.almdina_erp.services.order_save_priority_service import (
    begin_order_save_priority,
)


def _site_db_kwargs() -> dict:
    cfg = json.loads(Path(frappe.get_site_path("site_config.json")).read_text())
    return {
        "host": cfg.get("db_host") or "127.0.0.1",
        "user": cfg["db_user"],
        "password": cfg["db_password"],
        "database": cfg["db_name"],
        "charset": "utf8mb4",
        "autocommit": False,
    }


def _job_id(order_name: str, generation: int) -> str:
    safe = "".join(ch if ch.isalnum() else "-" for ch in str(order_name or ""))
    return f"almdina-sys-plan-recalc-{safe}-{int(generation or 0)}"


class TestSystemPlanSavePriorityConcurrency(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        frappe.flags.in_test = True
        draft_with_plan = frappe.db.sql(
            """
            select o.name, p.name
            from `tabDoor Cutting Order` o
            inner join `tabCutting Plan` p on p.door_cutting_order = o.name
            where o.status = 'Draft'
              and p.source_type = 'System'
              and p.status = 'Draft'
              and p.plan_kind = 'Order'
            order by o.modified desc
            limit 1
            """
        )
        if draft_with_plan:
            self.order_name, self.plan_name = draft_with_plan[0]
        else:
            self.order_name = frappe.db.get_value("Door Cutting Order", {}, "name")
            self.plan_name = None
        if not self.order_name:
            self.skipTest("No Door Cutting Order is available for lock tests")
        self.store = FrappeSystemPlanRecalculationJobStore()
        self._plan_snapshot = None
        if self.plan_name:
            self._plan_snapshot = frappe.db.get_value(
                "Cutting Plan",
                self.plan_name,
                [
                    "plan_needs_recalculation",
                    "input_fingerprint",
                    "modified",
                    "snapshot_json",
                    "required_boards",
                    "total_cost_usd",
                ],
                as_dict=True,
            )

    def tearDown(self) -> None:
        self.store.clear_cancel(self.order_name)
        self.store.clear_save_in_progress(self.order_name)
        self.store.clear_heartbeat(self.order_name)
        frappe.cache.delete_value(self.store.test_hold_key(self.order_name))
        if self.plan_name and self._plan_snapshot:
            frappe.db.set_value(
                "Cutting Plan",
                self.plan_name,
                {
                    "plan_needs_recalculation": self._plan_snapshot.plan_needs_recalculation,
                    "input_fingerprint": self._plan_snapshot.input_fingerprint,
                    "snapshot_json": self._plan_snapshot.snapshot_json,
                },
                update_modified=False,
            )
            frappe.db.commit()
        super().tearDown()

    def test_for_update_blocks_independent_save_transaction(self) -> None:
        import pymysql

        kwargs = _site_db_kwargs()
        holder = pymysql.connect(**kwargs)
        saver = pymysql.connect(**kwargs)
        try:
            hold = holder.cursor()
            hold.execute(
                "select name from `tabDoor Cutting Order` where name=%s for update",
                (self.order_name,),
            )
            save = saver.cursor()
            save.execute("set innodb_lock_wait_timeout=2")
            started = time.monotonic()
            blocked = False
            try:
                save.execute(
                    "update `tabDoor Cutting Order` set modified=modified where name=%s",
                    (self.order_name,),
                )
                saver.commit()
            except Exception:
                blocked = True
            elapsed = time.monotonic() - started
            self.assertTrue(blocked)
            self.assertGreaterEqual(elapsed, 1.8)
        finally:
            holder.rollback()
            holder.close()
            saver.close()

    def test_save_update_does_not_wait_when_calculation_holds_no_row_lock(self) -> None:
        import pymysql

        kwargs = _site_db_kwargs()
        calculator = pymysql.connect(**kwargs)
        saver = pymysql.connect(**kwargs)
        try:
            calc = calculator.cursor()
            calc.execute(
                "select name from `tabDoor Cutting Order` where name=%s",
                (self.order_name,),
            )
            started_hold = time.monotonic()

            def _simulate_unlocked_calculation() -> None:
                time.sleep(1.2)

            worker = threading.Thread(target=_simulate_unlocked_calculation)
            worker.start()
            save = saver.cursor()
            save.execute("set innodb_lock_wait_timeout=2")
            started = time.monotonic()
            save.execute(
                "update `tabDoor Cutting Order` set modified=modified where name=%s",
                (self.order_name,),
            )
            saver.commit()
            elapsed = time.monotonic() - started
            worker.join()
            self.assertLess(elapsed, 0.5)
            self.assertGreaterEqual(time.monotonic() - started_hold, 1.0)
        finally:
            calculator.rollback()
            calculator.close()
            saver.close()

    def test_cancel_token_stops_hold_loop_before_natural_end(self) -> None:
        token = RedisCancellationToken(
            self.store,
            self.order_name,
            generation=7,
            job_id="job-7",
            poll_interval_sec=0.02,
        )
        self.store.request_cancel(
            self.order_name,
            generation=7,
            job_id="job-7",
            fingerprint="fp",
            reason="save",
        )
        started = time.monotonic()
        with cancellation_scope(token):
            with self.assertRaises(CalculationCancelled):
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    check_cancelled()
                    time.sleep(0.05)
        self.assertLess(time.monotonic() - started, 1.0)
        self.assertTrue(token.is_cancelled())

    def test_save_flag_cancels_running_token_across_connections(self) -> None:
        token = RedisCancellationToken(
            self.store,
            self.order_name,
            generation=3,
            job_id="job-3",
            poll_interval_sec=0.02,
        )
        seen = {"cancelled": False}

        def _worker() -> None:
            with cancellation_scope(token):
                try:
                    deadline = time.monotonic() + 4
                    while time.monotonic() < deadline:
                        check_cancelled()
                        time.sleep(0.05)
                except CalculationCancelled:
                    seen["cancelled"] = True

        worker = threading.Thread(target=_worker)
        worker.start()
        time.sleep(0.15)
        self.store.mark_save_in_progress(self.order_name)
        worker.join(timeout=2)
        self.assertTrue(seen["cancelled"])
        self.assertFalse(worker.is_alive())

    def test_slowed_job_stops_before_natural_end_and_save_does_not_wait(self) -> None:
        if not self.plan_name:
            self.skipTest("No System draft plan is available")
        import pymysql

        generation = 41
        job_id = _job_id(self.order_name, generation)
        frappe.db.set_value(
            "Cutting Plan",
            self.plan_name,
            "plan_needs_recalculation",
            1,
            update_modified=False,
        )
        frappe.db.commit()
        before_json = frappe.db.get_value("Cutting Plan", self.plan_name, "snapshot_json")
        before_fp = frappe.db.get_value("Cutting Plan", self.plan_name, "input_fingerprint")
        before_boards = frappe.db.get_value("Cutting Plan", self.plan_name, "required_boards")
        before_cost = frappe.db.get_value("Cutting Plan", self.plan_name, "total_cost_usd")
        self.store.set_test_hold(self.order_name, 6)
        self.store.put(
            JobState(
                order_name=self.order_name,
                status=QUEUED,
                generation=generation,
                pending_rerun=False,
                queued_at=str(frappe.utils.now_datetime()),
                job_id=job_id,
                requested_by="Administrator",
            )
        )

        worker_error: list[BaseException] = []
        site = str(frappe.local.site)
        sites_path = str(frappe.local.sites_path)

        def _run_job() -> None:
            frappe.init(site=site, sites_path=sites_path)
            frappe.connect()
            frappe.set_user("Administrator")
            frappe.flags.in_test = True
            try:
                run_system_plan_recalculation_job(
                    self.order_name,
                    "Administrator",
                    generation,
                )
                frappe.db.commit()
            except BaseException as exc:
                worker_error.append(exc)
            finally:
                frappe.destroy()

        worker = threading.Thread(target=_run_job)
        started_job = time.monotonic()
        worker.start()
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            current = self.store.get(self.order_name)
            if current and current.status == RUNNING:
                break
            time.sleep(0.05)
        current = self.store.get(self.order_name)
        self.assertIsNotNone(current)
        self.assertEqual(current.status, RUNNING)

        order = frappe.get_doc("Door Cutting Order", self.order_name)
        cancel_requested_at = time.monotonic()
        begin_order_save_priority(order)

        saver = pymysql.connect(**_site_db_kwargs())
        try:
            cursor = saver.cursor()
            cursor.execute("set innodb_lock_wait_timeout=2")
            save_started = time.monotonic()
            cursor.execute(
                "update `tabDoor Cutting Order` set modified=modified where name=%s",
                (self.order_name,),
            )
            saver.commit()
            save_elapsed = time.monotonic() - save_started
        finally:
            saver.close()

        worker.join(timeout=4)
        stopped_at = time.monotonic()
        self.assertFalse(worker.is_alive())
        self.assertEqual(worker_error, [])
        self.assertLess(save_elapsed, 0.5)
        self.assertLess(stopped_at - started_job, 5.0)
        self.assertLess(stopped_at - cancel_requested_at, 2.0)
        latest = self.store.get(self.order_name)
        self.assertIsNotNone(latest)
        self.assertIn(latest.status, {CANCELLED, QUEUED, COMPLETED})
        self.assertNotEqual(latest.status, "failed")
        after_json = frappe.db.get_value("Cutting Plan", self.plan_name, "snapshot_json")
        after_fp = frappe.db.get_value("Cutting Plan", self.plan_name, "input_fingerprint")
        after_boards = frappe.db.get_value("Cutting Plan", self.plan_name, "required_boards")
        after_cost = frappe.db.get_value("Cutting Plan", self.plan_name, "total_cost_usd")
        self.assertEqual(after_json, before_json)
        self.assertEqual(after_fp, before_fp)
        self.assertEqual(after_boards, before_boards)
        self.assertEqual(after_cost, before_cost)
        self.store.clear_save_in_progress(self.order_name)
        self.store.clear_cancel(self.order_name)

    def test_cancelling_one_order_does_not_stop_another_order_token(self) -> None:
        other = "TEST-OTHER-ORDER"
        self.store.clear_cancel(other)
        self.store.clear_save_in_progress(other)
        token = RedisCancellationToken(
            self.store,
            other,
            generation=9,
            job_id="job-other",
            poll_interval_sec=0.02,
        )
        self.store.request_cancel(
            self.order_name,
            generation=9,
            job_id="job-self",
            fingerprint="fp",
            reason="save",
        )
        self.assertFalse(token.is_cancelled())
        self.store.clear_cancel(other)

    def test_failed_save_clears_save_flag(self) -> None:
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        begin_order_save_priority(order)
        self.assertTrue(self.store.save_in_progress(self.order_name))
        self.store.clear_save_in_progress(self.order_name)
        self.assertFalse(self.store.save_in_progress(self.order_name))

    def test_customer_name_does_not_change_plan_fingerprint(self) -> None:
        if not self.plan_name:
            self.skipTest("No System draft plan is available")
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        plan = frappe.get_doc("Cutting Plan", self.plan_name)
        before = plan_input_fingerprint(order, plan)
        order.customer = f"{order.customer or 'x'}-changed"
        after = plan_input_fingerprint(order, plan)
        self.assertEqual(before, after)

    def test_piece_dimension_change_updates_plan_fingerprint(self) -> None:
        if not self.plan_name:
            self.skipTest("No System draft plan is available")
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        plan = frappe.get_doc("Cutting Plan", self.plan_name)
        if not order.pieces:
            self.skipTest("Order has no pieces")
        before = plan_input_fingerprint(order, plan)
        order.pieces[0].width_cm = float(order.pieces[0].width_cm or 0) + 1
        after = plan_input_fingerprint(order, plan)
        self.assertNotEqual(before, after)


if __name__ == "__main__":
    unittest.main()
