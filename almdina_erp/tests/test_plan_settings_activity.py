"""Phase 3.2 — Cutting Plan settings activity for Door Cutting Order Timeline."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase
from almdina_erp.almdina_erp.application.cutting.plan_settings_activity import (
    extract_plan_settings_changes,
    is_sensitive_plan_field,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import (
    BOARD_EDITOR,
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
from almdina_erp.almdina_erp.services.cutting_plan_command_service import (
    recalculate_system_plan,
)
from almdina_erp.almdina_erp.services.plan_settings_activity_service import (
    build_order_plan_settings_activity,
    get_order_plan_settings_activity,
)
from almdina_erp.almdina_erp.services.plan_settings_edit_service import save_plan_settings
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT / "almdina_erp" / "services" / "plan_settings_activity_service.py"
APPLICATION = (
    ROOT / "almdina_erp" / "application" / "cutting" / "plan_settings_activity.py"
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


def test_source_contract_read_only_allowlist_and_no_dco_version_write() -> None:
    service = SERVICE.read_text(encoding="utf-8")
    application = APPLICATION.read_text(encoding="utf-8")
    adapter = ADAPTER.read_text(encoding="utf-8")
    catalog = CATALOG.read_text(encoding="utf-8")

    assert "get_order_plan_settings_activity" in service
    assert "ignore_permissions" not in service
    assert "Version(" not in service
    assert "version.insert" not in service
    assert "door_cutting_order" in service
    assert "VIEW_CUTTING_PLAN" in service
    assert "VIEW_SYSTEM_CUTTING_PLAN" in service
    assert "VIEW_UPLOADED_CUTTING_PLAN" in service
    assert "extract_plan_settings_changes" in application
    assert "kerf_mm" in application
    assert "board_rate_usd" not in application
    assert "PLAN_SETTINGS_METHOD" in adapter
    assert "ensurePlanSettingsActivity" in adapter
    assert "buildPlanSettingsTimelineItems" in adapter
    assert "dco-version-plan-settings-activity" in adapter
    assert "Cutting plan settings were updated,تم تعديل إعدادات خطة القص" in catalog
    assert "Saw blade thickness,سماكة الشفرة" in catalog
    assert "Not enabled,غير مفعّل" in catalog


def test_extract_settings_changes_allowlist_and_order() -> None:
    data = {
        "changed": [
            ["waste_percent", "1", "2"],
            ["optimization_mode", "auto", "auto_pro"],
            ["kerf_mm", "4", "5"],
            ["board_rate_usd", "1", "2"],
            ["trim_margin_mm", "5", "10"],
            ["plan_needs_recalculation", 0, 1],
            ["deduct_edge_thickness", 0, 1],
        ]
    }
    changes = extract_plan_settings_changes(data)
    assert [row["fieldname"] for row in changes] == [
        "kerf_mm",
        "trim_margin_mm",
        "deduct_edge_thickness",
        "optimization_mode",
    ]
    assert changes[0]["old_value"] == "4"
    assert changes[0]["new_value"] == "5"
    assert extract_plan_settings_changes({"changed": [["waste_percent", "1", "2"]]}) == []
    assert is_sensitive_plan_field("mdf_cost_usd")
    assert not is_sensitive_plan_field("kerf_mm")


def test_extract_respects_readable_field_intersection() -> None:
    data = {
        "changed": [
            ["kerf_mm", "4", "5"],
            ["trim_margin_mm", "5", "6"],
        ]
    }
    changes = extract_plan_settings_changes(
        data, readable_fields=frozenset({"kerf_mm"})
    )
    assert [row["fieldname"] for row in changes] == ["kerf_mm"]


class TestPlanSettingsActivityContracts(FrappeTestCase):
    def test_source_contract_read_only_allowlist_and_no_dco_version_write(self) -> None:
        test_source_contract_read_only_allowlist_and_no_dco_version_write()

    def test_extract_settings_changes_allowlist_and_order(self) -> None:
        test_extract_settings_changes_allowlist_and_order()

    def test_extract_respects_readable_field_intersection(self) -> None:
        test_extract_respects_readable_field_intersection()


def _insert_cutting_plan_version(
    plan_name: str,
    changed: list[list],
    *,
    creation: str | None = None,
) -> str:
    """Insert a Version with the real Frappe shape (tests disable auto-versioning)."""

    version = frappe.get_doc(
        {
            "doctype": "Version",
            "ref_doctype": "Cutting Plan",
            "docname": plan_name,
            "data": frappe.as_json(
                {
                    "changed": changed,
                    "added": [],
                    "removed": [],
                    "row_changed": [],
                }
            ),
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


class TestPlanSettingsActivityIntegration(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        self.suffix = f"p32-{uuid4().hex[:8]}"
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

    def test_track_changes_save_creates_version_when_not_ignored(self) -> None:
        """FrappeTestCase sets ignore_version; production save() does not."""

        plan = frappe.get_doc("Cutting Plan", self.plan.name)
        before = frappe.db.count(
            "Version", {"ref_doctype": "Cutting Plan", "docname": plan.name}
        )
        plan.kerf_mm = float(plan.kerf_mm or 4) + 1
        plan.trim_margin_mm = float(plan.trim_margin_mm or 5) + 1
        plan.save(ignore_version=False)
        versions = frappe.get_all(
            "Version",
            filters={"ref_doctype": "Cutting Plan", "docname": plan.name},
            fields=["name", "data"],
            order_by="creation desc",
            limit=1,
        )
        self.assertEqual(len(versions), before + 1)
        data = json.loads(versions[0]["data"])
        fields = {entry[0] for entry in (data.get("changed") or [])}
        self.assertTrue({"kerf_mm", "trim_margin_mm"}.issubset(fields))

    def test_kerf_and_trim_activity_event_from_version(self) -> None:
        # save_plan_settings mutates the plan; Version is inserted explicitly
        # because FrappeTestCase defaults ignore_version=True on Document.save.
        result = save_plan_settings(
            self.order_name,
            kerf_mm=float(self.plan.kerf_mm or 4) + 1,
            trim_margin_mm=float(self.plan.trim_margin_mm or 5) + 1,
        )
        self.assertIn("kerf_mm", result["changed_fields"])
        self.assertIn("trim_margin_mm", result["changed_fields"])
        _insert_cutting_plan_version(
            self.plan.name,
            [
                ["kerf_mm", "4", "5"],
                ["trim_margin_mm", "5", "6"],
                ["plan_needs_recalculation", 0, 1],
                ["waste_percent", "1", "2"],
            ],
        )

        payload = get_order_plan_settings_activity(self.order_name)
        self.assertEqual(payload["order_name"], self.order_name)
        self.assertEqual(len(payload["events"]), 1)
        event = payload["events"][0]
        self.assertEqual(event["event_type"], "plan_settings")
        self.assertTrue(str(event.get("event_id") or "").endswith(":plan_settings"))
        self.assertEqual(event["plan_name"], self.plan.name)
        self.assertEqual(event["source_type"], SYSTEM)
        self.assertEqual(
            {row["fieldname"] for row in event["changes"]},
            {"kerf_mm", "trim_margin_mm"},
        )
        raw = json.dumps(payload)
        self.assertNotIn("board_rate_usd", raw)
        self.assertNotIn("snapshot_json", raw)
        self.assertNotIn('"changed"', raw)
        self.assertNotIn("waste_percent", raw)

    def test_tool_diameters_check_machine_and_mode_fields(self) -> None:
        _insert_cutting_plan_version(
            self.plan.name,
            [
                ["liner_tool_diameter_mm", "4", "6.5"],
                ["handle_recess_tool_diameter_mm", "4", "7.5"],
                ["rear_groove_tool_diameter_mm", "4", "8.5"],
                ["deduct_edge_thickness", 0, 1],
                ["machine_type", "Auto", "CNC Router"],
                ["optimization_mode", "auto", "auto_pro"],
                ["optimization_time_limit_sec", "10", "120"],
            ],
        )
        payload = get_order_plan_settings_activity(self.order_name)
        fields = {
            change["fieldname"]
            for event in payload["events"]
            for change in event["changes"]
        }
        self.assertEqual(
            fields,
            {
                "liner_tool_diameter_mm",
                "handle_recess_tool_diameter_mm",
                "rear_groove_tool_diameter_mm",
                "deduct_edge_thickness",
                "machine_type",
                "optimization_mode",
                "optimization_time_limit_sec",
            },
        )

    def test_unchanged_save_and_recalculate_without_settings_event(self) -> None:
        plan = frappe.get_doc("Cutting Plan", self.plan.name)
        same = save_plan_settings(
            self.order_name,
            kerf_mm=float(plan.kerf_mm or 4),
            trim_margin_mm=float(plan.trim_margin_mm or 5),
        )
        self.assertEqual(same.get("changed_fields") or [], [])

        # Recalc Version without settings fields must not surface as settings activity.
        _insert_cutting_plan_version(
            plan.name,
            [
                ["waste_percent", "1", "2"],
                ["required_boards", 1, 2],
                ["plan_needs_recalculation", 1, 0],
                ["solver_status", "running", "ok"],
            ],
        )
        # Also exercise recalculate path (may or may not version under in_test).
        recalculate_system_plan(self.order, {})
        payload = get_order_plan_settings_activity(self.order_name)
        self.assertEqual(payload["events"], [])

    def test_multi_plan_and_cross_order_isolation(self) -> None:
        defaults = canonical_default_plan_settings()
        uploaded = self.repo.create_draft(
            order_name=self.order_name,
            revision=int(self.plan.revision or 1) + 1,
            status="Draft",
            source_type=UPLOADED_DXF,
            based_on_plan=None,
            settings=defaults,
        )
        board = self.repo.create_draft(
            order_name=self.order_name,
            revision=int(self.plan.revision or 1) + 2,
            status="Draft",
            source_type=BOARD_EDITOR,
            based_on_plan=None,
            settings=defaults,
        )

        other_order_name = _order(
            _customer(f"{self.suffix}-b"), self.edge_type, 1, include_special=False
        )
        other = frappe.get_doc("Door Cutting Order", other_order_name)
        other_plan = self.repo.ensure_system_draft(other)

        _insert_cutting_plan_version(self.plan.name, [["kerf_mm", "4", "5"]])
        _insert_cutting_plan_version(uploaded.name, [["kerf_mm", "4", "9"]])
        _insert_cutting_plan_version(board.name, [["trim_margin_mm", "5", "12"]])
        _insert_cutting_plan_version(other_plan.name, [["kerf_mm", "4", "8"]])

        payload = get_order_plan_settings_activity(self.order_name)
        plan_names = {event["plan_name"] for event in payload["events"]}
        self.assertEqual(plan_names, {self.plan.name, uploaded.name, board.name})
        self.assertNotIn(other_plan.name, plan_names)

        other_payload = get_order_plan_settings_activity(other_order_name)
        self.assertEqual(
            {event["plan_name"] for event in other_payload["events"]},
            {other_plan.name},
        )

        sources = {event["source_type"] for event in payload["events"]}
        self.assertEqual(sources, {SYSTEM, UPLOADED_DXF, BOARD_EDITOR})

    def test_chronologically_sorted_and_deduped_by_version_name(self) -> None:
        older = _insert_cutting_plan_version(
            self.plan.name,
            [["trim_margin_mm", "5", "6"]],
            creation="2026-01-01 10:00:00",
        )
        newer = _insert_cutting_plan_version(
            self.plan.name,
            [["kerf_mm", "4", "5"]],
            creation="2026-01-02 10:00:00",
        )
        payload = get_order_plan_settings_activity(self.order_name)
        names = [event["version_name"] for event in payload["events"]]
        self.assertEqual(names, [newer, older])
        self.assertEqual(len(names), len(set(names)))

    def test_permission_denied_without_view_cutting_plan(self) -> None:
        _insert_cutting_plan_version(self.plan.name, [["kerf_mm", "4", "5"]])
        with patch(
            "almdina_erp.almdina_erp.services.plan_settings_activity_service.require_cutting_plan_capability",
            side_effect=frappe.PermissionError("denied"),
        ):
            with self.assertRaises(frappe.PermissionError):
                build_order_plan_settings_activity(self.order, user="Administrator")

    def test_source_capability_filters_plans(self) -> None:
        _insert_cutting_plan_version(self.plan.name, [["kerf_mm", "4", "5"]])

        def allowed(order, capability, user=None, allow_new_order=False):
            if capability == Capability.VIEW_CUTTING_PLAN:
                return True
            return False

        with patch(
            "almdina_erp.almdina_erp.services.plan_settings_activity_service.cutting_plan_capability_allowed",
            side_effect=allowed,
        ), patch(
            "almdina_erp.almdina_erp.services.plan_settings_activity_service.require_cutting_plan_capability",
            return_value=None,
        ):
            payload = build_order_plan_settings_activity(self.order, user="Administrator")
        self.assertEqual(payload["events"], [])

    def test_same_value_change_entries_are_skipped(self) -> None:
        _insert_cutting_plan_version(
            self.plan.name,
            [["kerf_mm", "4", "4"], ["trim_margin_mm", "5", "6"]],
        )
        payload = get_order_plan_settings_activity(self.order_name)
        self.assertEqual(len(payload["events"]), 1)
        self.assertEqual(
            [row["fieldname"] for row in payload["events"][0]["changes"]],
            ["trim_margin_mm"],
        )
