"""Phase 3.3 — Cutting Plan approval lifecycle activity."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.application.cutting.plan_lifecycle_activity import (
    EVENT_PLAN_APPROVED,
    EVENT_PLAN_AUTO_INVALIDATED,
    EVENT_PLAN_CANCELLED,
    EVENT_PLAN_SETTINGS,
    EVENT_PLAN_SUPERSEDED,
    build_auto_invalidate_version_data,
    extract_plan_lifecycle_event,
    normalize_plan_status,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    APPROVED,
    BOARD_EDITOR,
    CANCELLED,
    DRAFT,
    SUPERSEDED,
    SYSTEM,
    UPLOADED_DXF,
)
from almdina_erp.almdina_erp.domain.cutting.plan_settings import (
    canonical_default_plan_settings,
)
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_command_repository import (
    FrappeCuttingPlanCommandRepository,
)
from almdina_erp.almdina_erp.services.cutting_plan_invalidation_service import (
    _insert_auto_invalidate_plan_version,
    apply_stale_approved_plan_cancellation,
)
from almdina_erp.almdina_erp.services.plan_settings_activity_service import (
    get_order_plan_settings_activity,
)
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order

ROOT = Path(__file__).resolve().parents[1]
APPLICATION = (
    ROOT / "almdina_erp" / "application" / "cutting" / "plan_lifecycle_activity.py"
)
INVALIDATION = (
    ROOT / "almdina_erp" / "services" / "cutting_plan_invalidation_service.py"
)
SERVICE = ROOT / "almdina_erp" / "services" / "plan_settings_activity_service.py"
ADAPTER = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_version_timeline_adapter.js"
)
CATALOG = ROOT / "translations" / "ar.csv"


def _insert_cutting_plan_version(
    plan_name: str,
    changed: list[list],
    *,
    creation: str | None = None,
    extra: dict | None = None,
) -> str:
    payload = {
        "changed": changed,
        "added": [],
        "removed": [],
        "row_changed": [],
    }
    if extra:
        payload.update(extra)
    version = frappe.get_doc(
        {
            "doctype": "Version",
            "ref_doctype": "Cutting Plan",
            "docname": plan_name,
            "data": frappe.as_json(payload),
        }
    )
    version.insert(ignore_permissions=True)
    if creation:
        frappe.db.set_value(
            "Version",
            version.name,
            "creation",
            creation,
            update_modified=False,
        )
    return version.name


class TestPlanLifecycleActivityContracts(FrappeTestCase):
    def test_source_contract(self) -> None:
        application = APPLICATION.read_text(encoding="utf-8")
        invalidation = INVALIDATION.read_text(encoding="utf-8")
        service = SERVICE.read_text(encoding="utf-8")
        adapter = ADAPTER.read_text(encoding="utf-8")
        catalog = CATALOG.read_text(encoding="utf-8")

        self.assertIn("extract_plan_lifecycle_event", application)
        self.assertIn("build_auto_invalidate_version_data", application)
        self.assertIn("_insert_auto_invalidate_plan_version", invalidation)
        self.assertIn("build_auto_invalidate_version_data", invalidation)
        self.assertIn("update_modified=False", invalidation)
        application_helpers = APPLICATION.read_text(encoding="utf-8")
        self.assertIn("almdina_plan_lifecycle", application_helpers)
        self.assertNotIn("db.commit(", invalidation)
        self.assertNotIn("frappe.db.commit", invalidation)
        self.assertIn("extract_plan_lifecycle_event", service)
        self.assertIn("EVENT_PLAN_SETTINGS", service)
        self.assertIn("buildPlanLifecycleActivityHtml", adapter)
        self.assertIn("approved_plan", adapter)
        self.assertIn(
            "Cutting plan was approved,تم اعتماد خطة القص",
            catalog,
        )
        self.assertIn(
            "Cutting plan approval was invalidated,تم إبطال اعتماد خطة القص",
            catalog,
        )
        self.assertIn(
            "Cutting plan approval ended,انتهى اعتماد خطة القص",
            catalog,
        )

    def test_normalize_and_extract_transitions(self) -> None:
        self.assertEqual(normalize_plan_status("مسودة"), DRAFT)
        self.assertEqual(normalize_plan_status("معتمد"), APPROVED)
        self.assertEqual(normalize_plan_status("ملغى"), CANCELLED)
        self.assertEqual(
            normalize_plan_status("تم استبدالها بنسخة أحدث"), SUPERSEDED
        )

        approved = extract_plan_lifecycle_event(
            {
                "changed": [
                    ["status", "مسودة", "معتمد"],
                    ["approved_by", "", "Administrator"],
                ]
            }
        )
        self.assertEqual(approved["event_type"], EVENT_PLAN_APPROVED)
        self.assertEqual(approved["approved_by"], "Administrator")

        cancelled = extract_plan_lifecycle_event(
            {"changed": [["status", APPROVED, CANCELLED]]}
        )
        self.assertEqual(cancelled["event_type"], EVENT_PLAN_CANCELLED)
        self.assertFalse(cancelled["auto"])
        # Without auto_invalidate provenance, stay neutral (order cancel /
        # return-to-draft also write Approved→Cancelled).
        self.assertTrue(cancelled.get("neutral"))

        superseded = extract_plan_lifecycle_event(
            {"changed": [["status", "معتمد", "تم استبدالها بنسخة أحدث"]]}
        )
        self.assertEqual(superseded["event_type"], EVENT_PLAN_SUPERSEDED)

        auto = extract_plan_lifecycle_event(build_auto_invalidate_version_data())
        self.assertEqual(auto["event_type"], EVENT_PLAN_AUTO_INVALIDATED)
        self.assertTrue(auto["auto"])

        self.assertIsNone(
            extract_plan_lifecycle_event({"changed": [["status", DRAFT, DRAFT]]})
        )
        self.assertIsNone(
            extract_plan_lifecycle_event({"changed": [["kerf_mm", "4", "5"]]})
        )


class TestPlanLifecycleActivityIntegration(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        self.suffix = f"p33-{uuid4().hex[:8]}"
        self.edge_type = _edge_type(self.suffix)
        self.order_name = _order(
            _customer(self.suffix), self.edge_type, 1, include_special=False
        )
        self.order = frappe.get_doc("Door Cutting Order", self.order_name)
        self.repo = FrappeCuttingPlanCommandRepository(
            Capability.EDIT_OPTIMIZER_SETTINGS
        )
        self.plan = self.repo.ensure_system_draft(self.order)

    def tearDown(self) -> None:
        frappe.db.rollback()
        frappe.set_user("Administrator")
        super().tearDown()

    def test_approve_cancel_supersede_and_settings_coexist(self) -> None:
        approve_ver = _insert_cutting_plan_version(
            self.plan.name,
            [
                ["status", "مسودة", "معتمد"],
                ["approved_by", "", "Administrator"],
                ["approved_on", None, "2026-11-30 10:00:00"],
            ],
            creation="2026-11-30 10:00:00",
        )
        cancel_ver = _insert_cutting_plan_version(
            self.plan.name,
            [["status", APPROVED, CANCELLED]],
            creation="2026-11-30 11:00:00",
        )
        settings_ver = _insert_cutting_plan_version(
            self.plan.name,
            [["kerf_mm", "4", "5"]],
            creation="2026-11-30 09:00:00",
        )

        uploaded = self.repo.create_draft(
            order_name=self.order_name,
            revision=int(self.plan.revision or 1) + 1,
            status=DRAFT,
            source_type=UPLOADED_DXF,
            based_on_plan=None,
            settings=canonical_default_plan_settings(),
        )
        supersede_ver = _insert_cutting_plan_version(
            uploaded.name,
            [["status", APPROVED, SUPERSEDED]],
            creation="2026-11-30 12:00:00",
        )
        board = self.repo.create_draft(
            order_name=self.order_name,
            revision=int(self.plan.revision or 1) + 2,
            status=DRAFT,
            source_type=BOARD_EDITOR,
            based_on_plan=None,
            settings=canonical_default_plan_settings(),
        )
        board_approve = _insert_cutting_plan_version(
            board.name,
            [["status", DRAFT, APPROVED], ["approved_by", "", "Administrator"]],
            creation="2026-11-30 12:00:01",
        )

        payload = get_order_plan_settings_activity(self.order_name)
        by_type = {}
        for event in payload["events"]:
            by_type.setdefault(event["event_type"], []).append(event)

        self.assertIn(EVENT_PLAN_APPROVED, by_type)
        self.assertIn(EVENT_PLAN_CANCELLED, by_type)
        self.assertIn(EVENT_PLAN_SUPERSEDED, by_type)
        self.assertIn(EVENT_PLAN_SETTINGS, by_type)

        approved_names = {event["version_name"] for event in by_type[EVENT_PLAN_APPROVED]}
        self.assertIn(approve_ver, approved_names)
        self.assertIn(board_approve, approved_names)
        self.assertEqual(
            {event["source_type"] for event in by_type[EVENT_PLAN_APPROVED]},
            {SYSTEM, BOARD_EDITOR},
        )

        cancelled = by_type[EVENT_PLAN_CANCELLED][0]
        self.assertEqual(cancelled["version_name"], cancel_ver)
        self.assertFalse(cancelled["auto"])

        superseded = by_type[EVENT_PLAN_SUPERSEDED][0]
        self.assertEqual(superseded["version_name"], supersede_ver)
        self.assertEqual(superseded["source_type"], UPLOADED_DXF)

        settings = by_type[EVENT_PLAN_SETTINGS][0]
        self.assertEqual(settings["version_name"], settings_ver)

        # No raw Version.data / financial leakage.
        raw = json.dumps(payload)
        self.assertNotIn('"changed"', raw)
        self.assertNotIn("board_rate_usd", raw)
        self.assertNotIn("snapshot_json", raw)

        # Identities are stable and unique.
        ids = [event["event_id"] for event in payload["events"]]
        self.assertEqual(len(ids), len(set(ids)))

        # Historical plan identity, not current approved_plan pointer.
        self.order.approved_plan = board.name
        payload_again = get_order_plan_settings_activity(self.order_name)
        system_approve = next(
            event
            for event in payload_again["events"]
            if event["version_name"] == approve_ver
        )
        self.assertEqual(system_approve["plan_name"], self.plan.name)
        self.assertEqual(system_approve["source_type"], SYSTEM)

    def test_auto_invalidate_version_and_activity(self) -> None:
        before_count = frappe.db.count(
            "Version", {"ref_doctype": "Cutting Plan", "docname": self.plan.name}
        )
        version_name = _insert_auto_invalidate_plan_version(
            self.plan.name, before=APPROVED, after=CANCELLED
        )
        self.assertTrue(version_name)
        self.assertEqual(
            frappe.db.count(
                "Version", {"ref_doctype": "Cutting Plan", "docname": self.plan.name}
            ),
            before_count + 1,
        )
        data = json.loads(frappe.db.get_value("Version", version_name, "data"))
        self.assertEqual(data["almdina_plan_lifecycle"]["kind"], "auto_invalidate")
        self.assertEqual(data["changed"][0][0], "status")

        payload = get_order_plan_settings_activity(self.order_name)
        auto_events = [
            event
            for event in payload["events"]
            if event["event_type"] == EVENT_PLAN_AUTO_INVALIDATED
        ]
        self.assertEqual(len(auto_events), 1)
        self.assertEqual(auto_events[0]["version_name"], version_name)
        self.assertTrue(auto_events[0]["auto"])
        self.assertEqual(auto_events[0]["reason"], "order_inputs_changed")

    def test_auto_invalidate_audit_failure_raises_before_success(self) -> None:
        plan = frappe.get_doc("Cutting Plan", self.plan.name)
        self.order.approved_plan = plan.name

        with patch(
            "almdina_erp.almdina_erp.services.cutting_plan_invalidation_service._expected_fingerprint",
            return_value="expected-fingerprint",
        ), patch(
            "almdina_erp.almdina_erp.services.cutting_plan_invalidation_service.decide_approved_plan_freshness",
        ) as decide, patch(
            "almdina_erp.almdina_erp.services.cutting_plan_invalidation_service.cancel_approval_transition",
            return_value=(APPROVED, CANCELLED),
        ), patch(
            "almdina_erp.almdina_erp.services.cutting_plan_invalidation_service.frappe.db.set_value",
        ) as set_value, patch(
            "almdina_erp.almdina_erp.services.cutting_plan_invalidation_service._insert_auto_invalidate_plan_version",
            side_effect=RuntimeError("audit failed"),
        ):
            decide.return_value = type("D", (), {"should_invalidate": True})()
            with self.assertRaises(RuntimeError):
                apply_stale_approved_plan_cancellation(self.order)
            # Status write happened, then audit failed — caller must roll back.
            set_value.assert_called()
            self.assertEqual(set_value.call_args.args[2], "status")
            self.assertEqual(set_value.call_args.args[3], CANCELLED)

    def test_draft_creation_is_not_an_approval_event(self) -> None:
        _insert_cutting_plan_version(
            self.plan.name,
            [["status", None, DRAFT], ["kerf_mm", None, "4"]],
        )
        payload = get_order_plan_settings_activity(self.order_name)
        self.assertFalse(
            any(event["event_type"] == EVENT_PLAN_APPROVED for event in payload["events"])
        )
