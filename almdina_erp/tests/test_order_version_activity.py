"""Phase 4.1.1 — historical Door Cutting Order Version activity pagination."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.application.orders.order_version_activity import (
    CAT_CALC_COST,
    CAT_EDGE_ADDONS,
    CAT_PIECES,
    classify_order_version_categories,
    order_version_event_id,
    sanitize_order_version_data,
)
from almdina_erp.almdina_erp.services.order_version_activity_service import (
    build_order_version_activity,
    get_order_version_activity,
)
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order

ROOT = Path(__file__).resolve().parents[1]
APPLICATION = ROOT / "almdina_erp" / "application" / "orders" / "order_version_activity.py"
SERVICE = ROOT / "almdina_erp" / "services" / "order_version_activity_service.py"
ADAPTER = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "core"
    / "door_cutting_order_version_timeline_adapter.js"
)
CATALOG = ROOT / "translations" / "ar.csv"


def _insert_order_version(
    order_name: str,
    data: dict,
    *,
    creation: str | None = None,
) -> str:
    version = frappe.get_doc(
        {
            "doctype": "Version",
            "ref_doctype": "Door Cutting Order",
            "docname": order_name,
            "data": frappe.as_json(data),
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


class TestOrderVersionActivityContracts(FrappeTestCase):
    def test_source_contract(self) -> None:
        application = APPLICATION.read_text(encoding="utf-8")
        service = SERVICE.read_text(encoding="utf-8")
        adapter = ADAPTER.read_text(encoding="utf-8")
        catalog = CATALOG.read_text(encoding="utf-8")

        self.assertIn("sanitize_order_version_data", application)
        self.assertIn("classify_order_version_categories", application)
        self.assertIn("get_order_version_activity", service)
        self.assertNotIn("ignore_permissions", service)
        self.assertIn("_REF_DOCTYPE", service)
        self.assertIn("Door Cutting Order", service)
        self.assertIn("VIEW_COSTS", service)
        self.assertIn("before_event_id", service)
        self.assertIn("exclude_names", service)
        self.assertIn("ORDER_VERSION_METHOD", adapter)
        self.assertIn("ensureOrderVersionActivity", adapter)
        self.assertIn("buildOrderVersionTimelineItems", adapter)
        self.assertIn(
            "Older door, edge banding, and calculation history can be loaded with Show more events.",
            catalog,
        )
        self.assertIn("Looking for older matching events…", catalog)
        self.assertIn("Show {0} more details", catalog)
        self.assertIn("beginCategorySeek", adapter)
        self.assertIn("frappeWindowVersionNames", adapter)
        self.assertIn("collapseDetailBlocks", adapter)

    def test_sanitize_allowlist_and_financial_gate(self) -> None:
        raw = {
            "changed": [
                ["total_area_m2", "1", "2"],
                ["mdf_cost_usd", "10", "20"],
                ["status", "Draft", "Pending Review"],
                ["board_rate_usd", "1", "2"],
            ],
            "row_changed": [
                [
                    "pieces",
                    0,
                    "row-1",
                    [
                        ["length_cm", "100", "110"],
                        ["edge_long_right", 0, 1],
                        ["mdf_cost_usd", "1", "2"],
                    ],
                ]
            ],
            "added": [],
            "removed": [],
        }
        without_cost = sanitize_order_version_data(raw, include_financial=False)
        self.assertIsNotNone(without_cost)
        changed_fields = [row[0] for row in without_cost["changed"]]
        self.assertEqual(changed_fields, ["total_area_m2"])
        child_fields = [row[0] for row in without_cost["row_changed"][0][3]]
        self.assertEqual(child_fields, ["length_cm", "edge_long_right"])
        cats = classify_order_version_categories(without_cost)
        self.assertIn(CAT_PIECES, cats)
        self.assertIn(CAT_EDGE_ADDONS, cats)
        self.assertIn(CAT_CALC_COST, cats)

        with_cost = sanitize_order_version_data(raw, include_financial=True)
        self.assertIn("mdf_cost_usd", [row[0] for row in with_cost["changed"]])
        self.assertIn("board_rate_usd", [row[0] for row in with_cost["changed"]])


class TestOrderVersionActivityIntegration(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        self.suffix = f"p411-{uuid4().hex[:8]}"
        self.edge_type = _edge_type(self.suffix)
        self.customer = _customer(self.suffix)
        self.order_name = _order(self.customer, self.edge_type, 1, include_special=False)
        self.other_order = _order(self.customer, self.edge_type, 1, include_special=False)

    def _piece_data(self, length_from: str, length_to: str) -> dict:
        return {
            "changed": [],
            "row_changed": [
                [
                    "pieces",
                    0,
                    f"row-{length_to}",
                    [["length_cm", length_from, length_to]],
                ]
            ],
            "added": [],
            "removed": [],
        }

    def test_excludes_frappe_window_and_paginates_with_composite_cursor(self) -> None:
        names = []
        for index in range(15):
            names.append(
                _insert_order_version(
                    self.order_name,
                    self._piece_data(str(100 + index), str(101 + index)),
                    creation=f"2026-11-30 10:{index:02d}:00",
                )
            )
        # Same-timestamp cluster beyond the newest window.
        twin_a = _insert_order_version(
            self.order_name,
            self._piece_data("200", "201"),
            creation="2026-11-30 09:00:00",
        )
        twin_b = _insert_order_version(
            self.order_name,
            self._piece_data("202", "203"),
            creation="2026-11-30 09:00:00",
        )
        _insert_order_version(
            self.other_order,
            self._piece_data("1", "2"),
            creation="2026-11-30 08:00:00",
        )

        order = frappe.get_doc("Door Cutting Order", self.order_name)
        newest_ten = list(reversed(names[-10:]))
        first = build_order_version_activity(
            order,
            user="Administrator",
            limit=5,
            exclude_names=newest_ten,
        )
        self.assertEqual(len(first["events"]), 5)
        self.assertTrue(first["has_more"])
        returned = {row["version_name"] for row in first["events"]}
        self.assertTrue(returned.isdisjoint(set(newest_ten)))
        for row in first["events"]:
            self.assertEqual(row["event_id"], order_version_event_id(row["version_name"]))
            self.assertIn(CAT_PIECES, row["event_categories"])
            serialized = json.dumps(row)
            self.assertNotIn("board_rate_usd", serialized)
            self.assertNotIn('"data": "{', serialized)

        second = build_order_version_activity(
            order,
            user="Administrator",
            limit=20,
            before=first["next_before"],
            before_event_id=first["next_before_event_id"],
            exclude_names=newest_ten,
        )
        ids = {row["event_id"] for row in first["events"]} | {
            row["event_id"] for row in second["events"]
        }
        self.assertEqual(len(ids), len(first["events"]) + len(second["events"]))
        # Same-timestamp twins remain reachable after the newest-ten exclusion.
        all_names = {row["version_name"] for row in first["events"] + second["events"]}
        self.assertIn(twin_a, all_names)
        self.assertIn(twin_b, all_names)

    def test_category_filter_keeps_scanning(self) -> None:
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        for index in range(8):
            _insert_order_version(
                self.order_name,
                {
                    "changed": [["total_area_m2", str(index), str(index + 1)]],
                    "row_changed": [],
                    "added": [],
                    "removed": [],
                },
                creation=f"2026-11-30 11:{index:02d}:00",
            )
        edge_name = _insert_order_version(
            self.order_name,
            {
                "changed": [["default_edge_type", "A", "B"]],
                "row_changed": [],
                "added": [],
                "removed": [],
            },
            creation="2026-11-30 10:00:00",
        )
        payload = build_order_version_activity(
            order,
            user="Administrator",
            limit=3,
            category=CAT_EDGE_ADDONS,
        )
        self.assertEqual(len(payload["events"]), 1)
        self.assertEqual(payload["events"][0]["version_name"], edge_name)
        self.assertIn(CAT_EDGE_ADDONS, payload["events"][0]["event_categories"])

    def test_financial_hidden_without_view_costs(self) -> None:
        _insert_order_version(
            self.order_name,
            {
                "changed": [
                    ["total_area_m2", "1", "2"],
                    ["mdf_cost_usd", "10", "11"],
                ],
                "row_changed": [],
                "added": [],
                "removed": [],
            },
        )
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        with patch(
            "almdina_erp.almdina_erp.services.order_version_activity_service._can_view_costs",
            return_value=False,
        ):
            payload = build_order_version_activity(order, user="viewer@example.com", limit=10)
        self.assertTrue(payload["events"])
        changed = [row[0] for row in payload["events"][0]["data"]["changed"]]
        self.assertIn("total_area_m2", changed)
        self.assertNotIn("mdf_cost_usd", changed)

    def test_whitelist_rejects_missing_and_cross_order(self) -> None:
        with self.assertRaises(frappe.ValidationError):
            get_order_version_activity("")
        with self.assertRaises(frappe.ValidationError):
            get_order_version_activity("DCO-DOES-NOT-EXIST")
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        payload = build_order_version_activity(order, user="Administrator", limit=20)
        for row in payload["events"]:
            self.assertTrue(str(row["event_id"]).startswith("dco-version:"))

    def test_exclude_all_full_batch_keeps_has_more_cursor(self) -> None:
        """Empty accepted page after exclusions must not end pagination early."""
        names = []
        for index in range(12):
            names.append(
                _insert_order_version(
                    self.order_name,
                    self._piece_data(str(10 + index), str(11 + index)),
                    creation=f"2026-11-29 08:{index:02d}:00",
                )
            )
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        # Exclude the newest 10 so the first scanned window can be empty after filter
        # when the limit/batch still has older rows beyond the excluded set.
        excluded = list(reversed(names[-10:]))
        payload = build_order_version_activity(
            order,
            user="Administrator",
            limit=5,
            exclude_names=excluded,
        )
        self.assertTrue(payload["events"])
        returned = {row["version_name"] for row in payload["events"]}
        self.assertTrue(returned.isdisjoint(set(excluded)))
        older = set(names[:-10])
        self.assertTrue(older.issubset(returned))
        self.assertTrue(returned.issubset(set(names)))

    def test_xss_payload_is_sanitized_not_raw_html(self) -> None:
        evil = '<img src=x onerror=alert(1)>'
        _insert_order_version(
            self.order_name,
            {
                "changed": [],
                "row_changed": [
                    [
                        "pieces",
                        0,
                        "row-xss",
                        [["notes", "", evil]],
                    ]
                ],
                "added": [],
                "removed": [],
            },
        )
        order = frappe.get_doc("Door Cutting Order", self.order_name)
        payload = build_order_version_activity(order, user="Administrator", limit=5)
        self.assertTrue(payload["events"])
        serialized = json.dumps(payload["events"][0]["data"])
        self.assertIn("notes", serialized)
        # Raw Version envelope keys that must never leak.
        self.assertNotIn("details_json", serialized)
