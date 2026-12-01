"""Phase 3.4 — Order lifecycle & production activity for DCO Timeline."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.application.orders.operations_activity import (
    EVENT_ORDER_DISPATCHED,
    EVENT_STAGE_CANCELLED,
    EVENT_STAGE_FINISHED,
    EVENT_STAGE_HANDED_OFF,
    EVENT_STAGE_READY_FOR_DELIVERY,
    EVENT_STAGE_REVERTED,
    EVENT_STAGE_STARTED,
    EVENT_WORKER_REASSIGNED,
    classify_production_stage_event,
    parse_stage_event_details,
)
from almdina_erp.almdina_erp.application.cutting.plan_lifecycle_activity import (
    EVENT_PLAN_CANCELLED,
    extract_plan_lifecycle_event,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import APPROVED, CANCELLED
from almdina_erp.almdina_erp.infrastructure.frappe.production_event_repository import (
    log_event,
)
from almdina_erp.almdina_erp.infrastructure.frappe.production_stage_repository import (
    create_stage,
)
from almdina_erp.almdina_erp.infrastructure.frappe.shop_floor_command_repository import (
    FrappeShopFloorCommandRepository,
)
from almdina_erp.almdina_erp.services.order_operations_activity_service import (
    build_order_operations_activity,
    get_order_operations_activity,
)
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order

ROOT = Path(__file__).resolve().parents[1]
APPLICATION = ROOT / "almdina_erp" / "application" / "orders" / "operations_activity.py"
SERVICE = ROOT / "almdina_erp" / "services" / "order_operations_activity_service.py"
REPOSITORY = (
    ROOT / "almdina_erp" / "infrastructure" / "frappe" / "shop_floor_command_repository.py"
)
ADAPTER = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_version_timeline_adapter.js"
)
CATALOG = ROOT / "translations" / "ar.csv"


class TestOrderOperationsActivityContracts(FrappeTestCase):
    def test_source_contract_read_only_allowlist_and_no_details_json_leak(self) -> None:
        application = APPLICATION.read_text(encoding="utf-8")
        service = SERVICE.read_text(encoding="utf-8")
        repository = REPOSITORY.read_text(encoding="utf-8")
        adapter = ADAPTER.read_text(encoding="utf-8")
        catalog = CATALOG.read_text(encoding="utf-8")

        self.assertIn("classify_production_stage_event", application)
        self.assertIn("_DETAILS_ALLOWLIST", application)
        self.assertIn("get_order_operations_activity", service)
        self.assertNotIn("ignore_permissions", service)
        self.assertIn("VIEW_SHOP_FLOOR_HISTORY", service)
        self.assertIn('"details_json"', service)
        self.assertNotIn('"details_json":', service)
        self.assertIn("track_order_delivered", repository)
        self.assertIn("order_tracking_repository.record_delivery_comment(order_name)", repository)
        tracking = REPOSITORY.with_name("order_tracking_repository.py").read_text(encoding="utf-8")
        self.assertIn("Order marked as delivered", tracking)
        self.assertIn("OPS_METHOD", adapter)
        self.assertIn("ensureOperationsActivity", adapter)
        self.assertIn("buildOperationsTimelineItems", adapter)
        self.assertIn("dco-version-operations-activity", adapter)
        self.assertIn("before_event_id", service)
        self.assertIn("next_before_event_id", service)
        self.assertIn("ACTIVITY_FILTERS", adapter)
        self.assertIn("Show more events", adapter)
        self.assertIn(
            "Order was sent to production,تم إرسال الطلب إلى الإنتاج",
            catalog,
        )
        self.assertIn("Cutting plan approval ended,انتهى اعتماد خطة القص", catalog)
        self.assertIn(
            "Order marked as delivered by {0} on {1}.,سُجّل تسليم الطلب بواسطة {0} في {1}.",
            catalog,
        )

    def test_classify_production_stage_events(self) -> None:
        self.assertEqual(
            classify_production_stage_event(
                event_type="Created",
                details={"shop_floor_dispatch": True, "path": "A", "assignee": "w1"},
            )["event_type"],
            EVENT_ORDER_DISPATCHED,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Created",
                details={"shop_floor_handoff": True, "assignee": "w2"},
            )["event_type"],
            EVENT_STAGE_HANDED_OFF,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Start",
                details={"assigned_to": "w1", "shop_floor": True},
            )["event_type"],
            EVENT_STAGE_STARTED,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Finish",
                details={"handoff": True, "next_stage_type": "Edge"},
            )["event_type"],
            EVENT_STAGE_FINISHED,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Finish",
                details={"handoff": True},
            )["event_type"],
            EVENT_STAGE_READY_FOR_DELIVERY,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Override",
                details={
                    "shop_floor_reassignment": True,
                    "previous_assignee": "a",
                    "assignee": "b",
                },
            )["event_type"],
            EVENT_WORKER_REASSIGNED,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Override",
                details={"shop_floor_revert": True, "reopened": True},
            )["event_type"],
            EVENT_STAGE_REVERTED,
        )
        self.assertEqual(
            classify_production_stage_event(
                event_type="Cancel",
                details={"reason": "x"},
            )["event_type"],
            EVENT_STAGE_CANCELLED,
        )
        self.assertIsNone(
            classify_production_stage_event(event_type="Unknown", details={})
        )

    def test_parse_details_allowlist_strips_nested_and_unknown(self) -> None:
        raw = json.dumps(
            {
                "path": "Cutting→Edge",
                "assignee": "worker@example.com",
                "secret_cost": 12,
                "nested": {"a": 1},
                "completed_qty": 3,
            }
        )
        parsed = parse_stage_event_details(raw)
        self.assertEqual(
            parsed,
            {
                "path": "Cutting→Edge",
                "assignee": "worker@example.com",
                "completed_qty": 3,
            },
        )
        self.assertNotIn("secret_cost", parsed)
        self.assertNotIn("nested", parsed)

    def test_plan_cancel_without_auto_marker_is_neutral(self) -> None:
        event = extract_plan_lifecycle_event(
            {"changed": [["status", APPROVED, CANCELLED]]}
        )
        self.assertIsNotNone(event)
        self.assertEqual(event["event_type"], EVENT_PLAN_CANCELLED)
        self.assertTrue(event.get("neutral"))


class TestOrderOperationsActivityIntegration(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        self.suffix = f"p34-{uuid4().hex[:8]}"
        self.edge_type = _edge_type(self.suffix)
        self.customer = _customer(self.suffix)
        self.order_name = _order(self.customer, self.edge_type, 1, include_special=False)
        self.other_order = _order(self.customer, self.edge_type, 1, include_special=False)

    def _stage(self, order_name: str, *, stage_type: str = "Cutting", sequence: int = 10):
        return create_stage(
            order_name,
            stage_type,
            "Administrator",
            sequence,
            department_label=stage_type,
        )

    def test_build_reads_pse_scoped_to_order_with_stable_ids(self) -> None:
        stage = self._stage(self.order_name)
        other = self._stage(self.other_order, stage_type="Edge", sequence=20)
        log_event(
            stage,
            "Created",
            {"path": "Cutting", "assignee": "Administrator", "shop_floor_dispatch": True},
        )
        log_event(
            stage,
            "Start",
            {"assigned_to": "Administrator", "shop_floor": True},
        )
        log_event(
            other,
            "Created",
            {"path": "Edge", "assignee": "Administrator", "shop_floor_dispatch": True},
        )

        order = frappe.get_doc("Door Cutting Order", self.order_name)
        payload = build_order_operations_activity(order, user="Administrator", limit=50)
        types = [row["event_type"] for row in payload["events"]]
        self.assertIn(EVENT_ORDER_DISPATCHED, types)
        self.assertIn(EVENT_STAGE_STARTED, types)
        self.assertTrue(all(row["event_id"].startswith("pse:") for row in payload["events"]))
        self.assertTrue(all(row["source"] == "production_stage_event" for row in payload["events"]))
        # Other order's PSE must never appear.
        self.assertTrue(
            all(row["stage_name"] == stage.name for row in payload["events"])
        )
        for row in payload["events"]:
            self.assertNotIn("details_json", row)
            self.assertIsInstance(row.get("details"), dict)

    def test_assignee_hidden_without_history_capability(self) -> None:
        stage = self._stage(self.order_name)
        log_event(
            stage,
            "Override",
            {
                "shop_floor_reassignment": True,
                "previous_assignee": "old@example.com",
                "assignee": "new@example.com",
            },
        )
        order = frappe.get_doc("Door Cutting Order", self.order_name)

        with patch(
            "almdina_erp.almdina_erp.services.order_operations_activity_service.document_has_capability",
            return_value=False,
        ):
            denied = build_order_operations_activity(order, user="guest@example.com")
        self.assertEqual(denied["events"], [])

        with patch(
            "almdina_erp.almdina_erp.services.order_operations_activity_service.document_has_capability",
            return_value=True,
        ), patch(
            "almdina_erp.almdina_erp.services.order_operations_activity_service._can_show_assignees",
            return_value=False,
        ):
            masked = build_order_operations_activity(order, user="viewer@example.com")
        self.assertEqual(len(masked["events"]), 1)
        details = masked["events"][0]["details"]
        self.assertNotIn("assignee", details)
        self.assertNotIn("previous_assignee", details)

    def test_pagination_keeps_newest_first_without_dropping_mixed_types(self) -> None:
        stage = self._stage(self.order_name)
        for index, (kind, details) in enumerate(
            [
                ("Created", {"shop_floor_dispatch": True, "path": "P"}),
                ("Start", {"shop_floor": True}),
                ("Finish", {"handoff": True, "next_stage_type": "Edge"}),
                ("Override", {"shop_floor_reassignment": True, "assignee": "a"}),
                ("Cancel", {"reason": "done"}),
            ]
        ):
            log_event(stage, kind, details)
            # Force distinct event_time ordering for pagination assertions.
            name = frappe.db.get_value(
                "Production Stage Event",
                {"door_cutting_order": self.order_name, "event_type": kind},
                "name",
                order_by="creation desc",
            )
            frappe.db.set_value(
                "Production Stage Event",
                name,
                "event_time",
                f"2026-11-30 10:0{index}:00",
                update_modified=False,
            )

        order = frappe.get_doc("Door Cutting Order", self.order_name)
        page = build_order_operations_activity(order, user="Administrator", limit=2)
        self.assertEqual(len(page["events"]), 2)
        self.assertTrue(page["has_more"])
        self.assertEqual(page["events"][0]["event_type"], EVENT_STAGE_CANCELLED)
        older = build_order_operations_activity(
            order,
            user="Administrator",
            limit=2,
            before=page["next_before"],
        )
        self.assertEqual(len(older["events"]), 2)
        ids = {row["event_id"] for row in page["events"]} | {
            row["event_id"] for row in older["events"]
        }
        self.assertEqual(len(ids), 4)

    def test_whitelist_rejects_missing_order(self) -> None:
        with self.assertRaises(frappe.ValidationError):
            get_order_operations_activity("")
        with self.assertRaises(frappe.ValidationError):
            get_order_operations_activity("DCO-DOES-NOT-EXIST")

    def test_deliver_comment_once_and_noop_when_already_delivered(self) -> None:
        repo = FrappeShopFloorCommandRepository()
        before = frappe.db.count(
            "Comment",
            {
                "reference_doctype": "Door Cutting Order",
                "reference_name": self.order_name,
            },
        )
        repo.track_order_delivered(self.order_name)
        mid = frappe.db.count(
            "Comment",
            {
                "reference_doctype": "Door Cutting Order",
                "reference_name": self.order_name,
            },
        )
        self.assertEqual(mid, before + 1)
        status = frappe.db.get_value("Door Cutting Order", self.order_name, "status")
        self.assertEqual(status, "Delivered")

        comments = frappe.get_all(
            "Comment",
            filters={
                "reference_doctype": "Door Cutting Order",
                "reference_name": self.order_name,
            },
            fields=["content"],
            order_by="creation desc",
            limit=1,
        )
        self.assertTrue(comments)
        self.assertIn("delivered", (comments[0].content or "").lower())

        # Second call is a no-op for audit when already Delivered.
        repo.track_order_delivered(self.order_name)
        after = frappe.db.count(
            "Comment",
            {
                "reference_doctype": "Door Cutting Order",
                "reference_name": self.order_name,
            },
        )
        self.assertEqual(after, mid)

    def test_dedupe_by_event_id_even_if_same_timestamp(self) -> None:
        stage = self._stage(self.order_name)
        log_event(
            stage,
            "Start",
            {"assigned_to": "Administrator", "shop_floor": True},
        )
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        payload = build_order_operations_activity(order, user="Administrator")
        ids = [row["event_id"] for row in payload["events"]]
        self.assertEqual(len(ids), len(set(ids)))

    def test_composite_cursor_does_not_drop_same_timestamp_events(self) -> None:
        stage = self._stage(self.order_name)
        stamp = "2026-11-30 15:00:00"
        for kind, details in (
            ("Created", {"shop_floor_dispatch": True, "path": "P"}),
            ("Start", {"shop_floor": True}),
            ("Finish", {"handoff": True}),
        ):
            log_event(stage, kind, details)
        names = frappe.get_all(
            "Production Stage Event",
            filters={"door_cutting_order": self.order_name},
            pluck="name",
            order_by="name asc",
        )
        self.assertEqual(len(names), 3)
        for name in names:
            frappe.db.set_value(
                "Production Stage Event",
                name,
                "event_time",
                stamp,
                update_modified=False,
            )

        order = frappe.get_doc("Door Cutting Order", self.order_name)
        first = build_order_operations_activity(order, user="Administrator", limit=1)
        self.assertEqual(len(first["events"]), 1)
        self.assertTrue(first["has_more"])
        self.assertTrue(first["next_before_event_id"])
        second = build_order_operations_activity(
            order,
            user="Administrator",
            limit=2,
            before=first["next_before"],
            before_event_id=first["next_before_event_id"],
        )
        ids = {row["event_id"] for row in first["events"]} | {
            row["event_id"] for row in second["events"]
        }
        self.assertEqual(len(ids), 3)
        for row in first["events"] + second["events"]:
            self.assertEqual(row["event_categories"], ["production"])
