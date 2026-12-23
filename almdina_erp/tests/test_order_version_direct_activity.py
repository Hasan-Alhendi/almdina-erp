"""Regression: Door Cutting Order activity Versions store direct edits only."""

from __future__ import annotations

import json
from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase
from frappe.utils import flt

from almdina_erp.almdina_erp.application.orders.order_version_activity import (
    filter_direct_order_version_data,
    sanitize_order_version_data,
)
from almdina_erp.almdina_erp.services.order_operations_activity_service import (
    build_order_operations_activity,
)
from almdina_erp.almdina_erp.services.order_version_activity_service import (
    build_order_version_activity,
)
from almdina_erp.almdina_erp.services.plan_settings_activity_service import (
    build_order_plan_settings_activity,
)
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order

DERIVED_PARENT = {
    "total_area_m2",
    "total_edge_meters",
    "required_boards",
    "waste_area_m2",
    "waste_percent",
    "mdf_cost_usd",
    "cutting_cost_usd",
    "edge_cost_usd",
    "total_cost_usd",
    "extra_addons_total_usd",
    "customer_quote_total_usd",
}
DERIVED_CHILD = {
    "cut_width_cm",
    "cut_length_cm",
    "cut_size_label",
    "area_m2",
    "edge_meters",
    "edge_long_meters",
    "edge_width_meters",
    "edge_rate_usd",
    "edge_cost_usd",
    "extra_liner_unit_price_usd",
    "extra_liner_total_usd",
    "extra_addons_total_usd",
    "clipped_corner_edge_price_usd",
}


def _latest_version(order_name: str) -> dict | None:
    rows = frappe.get_all(
        "Version",
        filters={"ref_doctype": "Door Cutting Order", "docname": order_name},
        fields=["name", "data"],
        order_by="creation desc, name desc",
        limit=1,
    )
    if not rows:
        return None
    return json.loads(rows[0]["data"] or "{}")


def _version_count(order_name: str) -> int:
    return frappe.db.count(
        "Version",
        {"ref_doctype": "Door Cutting Order", "docname": order_name},
    )


def _changed_fields(data: dict | None) -> set[str]:
    if not data:
        return set()
    return {str(entry[0]) for entry in (data.get("changed") or []) if entry}


def _row_fields(data: dict | None) -> set[str]:
    fields: set[str] = set()
    if not data:
        return fields
    for entry in data.get("row_changed") or []:
        for change in entry[3] or []:
            fields.add(str(change[0]))
    return fields


def _liner_specs(width: float, length: float) -> str:
    return json.dumps(
        {
            "width_cm": width,
            "liners": [
                {
                    "id": "liner_1",
                    "side": "edge_long_left",
                    "offset_cm": 2,
                    "start_cm": 0,
                    "length_cm": length,
                }
            ],
        },
        separators=(",", ":"),
    )


def _added_keys(data: dict | None) -> set[str]:
    keys: set[str] = set()
    if not data:
        return keys
    for entry in data.get("added") or []:
        row = entry[1] if isinstance(entry, (list, tuple)) and len(entry) > 1 else {}
        if isinstance(row, dict):
            keys.update(row)
    return keys


class TestDirectOrderVersionFilter(FrappeTestCase):
    def test_filter_drops_derived_and_keeps_direct(self) -> None:
        raw = {
            "changed": [
                ["total_area_m2", 1, 2],
                ["board_rate_usd", 10, 12],
                ["mdf_cost_usd", 3, 4],
            ],
            "row_changed": [
                [
                    "pieces",
                    0,
                    "row-1",
                    [
                        ["length_cm", 70, 80],
                        ["area_m2", 0.7, 0.8],
                        ["edge_meters", 1.4, 1.6],
                    ],
                ]
            ],
            "added": [],
            "removed": [],
        }
        filtered = filter_direct_order_version_data(raw, {"pieces": {}})
        self.assertEqual(_changed_fields(filtered), {"board_rate_usd"})
        self.assertEqual(_row_fields(filtered), {"length_cm"})

    def test_dual_field_requires_submitted_change(self) -> None:
        raw = {
            "changed": [],
            "row_changed": [
                [
                    "pieces",
                    0,
                    "row-1",
                    [["liner_length_cm", 40, 50]],
                ]
            ],
            "added": [],
            "removed": [],
        }
        automatic = filter_direct_order_version_data(
            raw,
            {
                "pieces": {
                    "row-1": {
                        "previous": {"liner_length_cm": 40},
                        "submitted": {"liner_length_cm": 40},
                    }
                }
            },
        )
        self.assertEqual(_row_fields(automatic), set())
        manual = filter_direct_order_version_data(
            raw,
            {
                "pieces": {
                    "row-1": {
                        "previous": {"liner_length_cm": 40},
                        "submitted": {"liner_length_cm": 50},
                    }
                }
            },
        )
        self.assertEqual(_row_fields(manual), {"liner_length_cm"})


class TestDirectOrderVersionSave(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        self.suffix = f"dir-{uuid4().hex[:8]}"
        self.edge_type = _edge_type(self.suffix)
        self.customer = _customer(self.suffix)
        self.order_name = _order(self.customer, self.edge_type, 2, include_special=False)
        settings = frappe.get_single("Almdina ERP Settings")
        if not flt(settings.default_extra_liner_unit_price_usd):
            settings.default_extra_liner_unit_price_usd = 2.5
            settings.flags.ignore_permissions = True
            settings.save(ignore_permissions=True)

    def tearDown(self) -> None:
        frappe.db.rollback()
        frappe.set_user("Administrator")
        super().tearDown()

    def _order(self):
        return frappe.get_doc("Door Cutting Order", self.order_name)

    def _save(self, order) -> dict | None:
        before = _version_count(self.order_name)
        order.save(ignore_permissions=True, ignore_version=False)
        self.assertEqual(_version_count(self.order_name), before + 1)
        return _latest_version(self.order_name)

    def _assert_no_derived(self, data: dict | None) -> None:
        self.assertTrue(DERIVED_PARENT.isdisjoint(_changed_fields(data)))
        self.assertTrue(DERIVED_CHILD.isdisjoint(_row_fields(data)))
        self.assertTrue(DERIVED_CHILD.isdisjoint(_added_keys(data)))

    def test_length_change_logs_direct_edit_only(self) -> None:
        order = self._order()
        piece = order.pieces[0]
        old_length = flt(piece.length_cm)
        old_area = flt(piece.area_m2)
        piece.length_cm = old_length + 10
        data = self._save(order)
        self.assertIn("length_cm", _row_fields(data))
        self._assert_no_derived(data)
        reloaded = self._order()
        self.assertNotEqual(flt(reloaded.pieces[0].area_m2), old_area)
        self.assertGreater(flt(reloaded.total_area_m2), 0)
        self.assertGreater(flt(reloaded.pieces[0].edge_meters), 0)

    def test_width_qty_and_type_changes(self) -> None:
        order = self._order()
        order.pieces[0].width_cm = flt(order.pieces[0].width_cm) + 5
        data = self._save(order)
        self.assertIn("width_cm", _row_fields(data))
        self._assert_no_derived(data)

        order = self._order()
        order.pieces[0].qty = int(order.pieces[0].qty or 1) + 1
        data = self._save(order)
        self.assertIn("qty", _row_fields(data))
        self._assert_no_derived(data)

        order = self._order()
        order.pieces[1].piece_type = "Glass"
        order.pieces[1].glass_margin_mm = 2
        data = self._save(order)
        self.assertIn("piece_type", _row_fields(data))
        self._assert_no_derived(data)

    def test_add_and_remove_piece_without_derived_totals(self) -> None:
        order = self._order()
        order.append(
            "pieces",
            {
                "piece_type": "Regular",
                "width_cm": 45,
                "length_cm": 75,
                "qty": 1,
                "edge_long_left": 1,
            },
        )
        data = self._save(order)
        self.assertTrue(data.get("added"))
        self.assertIn("width_cm", _added_keys(data))
        self._assert_no_derived(data)

        order = self._order()
        removed_name = order.pieces[-1].name
        order.pieces = [row for row in order.pieces if row.name != removed_name]
        data = self._save(order)
        self.assertTrue(data.get("removed"))
        self._assert_no_derived(data)

    def test_manual_addon_and_price_inputs(self) -> None:
        order = self._order()
        piece = order.pieces[0]
        piece.extra_liner = 1
        piece.liner_reference_side = "edge_long_left"
        piece.liner_width_cm = 1.8
        piece.liner_offset_cm = 2
        piece.liner_start_cm = 0
        piece.liner_length_cm = 20
        piece.liner_specs_json = _liner_specs(1.8, 20)
        data = self._save(order)
        fields = _row_fields(data)
        self.assertIn("extra_liner", fields)
        self.assertIn("liner_width_cm", fields)
        self._assert_no_derived(data)

        order = self._order()
        order.pieces[0].liner_width_cm = 2.2
        order.pieces[0].liner_specs_json = _liner_specs(2.2, 20)
        data = self._save(order)
        self.assertIn("liner_width_cm", _row_fields(data))
        self._assert_no_derived(data)

        order = self._order()
        order.board_rate_usd = flt(order.board_rate_usd) + 3
        data = self._save(order)
        self.assertIn("board_rate_usd", _changed_fields(data))
        self._assert_no_derived(data)

        order = self._order()
        order.cutting_cost_per_board_usd = flt(order.cutting_cost_per_board_usd) + 0.5
        data = self._save(order)
        self.assertIn("cutting_cost_per_board_usd", _changed_fields(data))
        self._assert_no_derived(data)
        self.assertNotIn("extra_liner_unit_price_usd", _row_fields(data))

    def test_manual_edge_meter_rate_snapshot_is_not_logged_on_order_save(self) -> None:
        edge = frappe.get_doc("Edge Banding Type", self.edge_type)
        edge.rate_usd_per_meter = flt(edge.rate_usd_per_meter) + 1.5
        edge.save(ignore_permissions=True)
        order = self._order()
        order.order_notes = f"{order.order_notes} rate-refresh"
        data = self._save(order)
        self.assertIn("order_notes", _changed_fields(data))
        self._assert_no_derived(data)
        self.assertNotIn("edge_rate_usd", _row_fields(data))

    def test_multiple_direct_edits_before_one_save(self) -> None:
        order = self._order()
        order.pieces[0].length_cm = flt(order.pieces[0].length_cm) + 4
        order.pieces[0].width_cm = flt(order.pieces[0].width_cm) + 3
        order.cutting_cost_per_board_usd = flt(order.cutting_cost_per_board_usd) + 1
        data = self._save(order)
        self.assertIn("length_cm", _row_fields(data))
        self.assertIn("width_cm", _row_fields(data))
        self.assertIn("cutting_cost_per_board_usd", _changed_fields(data))
        self._assert_no_derived(data)

    def test_automatic_recalculation_without_direct_edit_creates_no_activity_fields(self) -> None:
        order = self._order()
        frappe.db.set_value(
            "Door Cutting Order Detail",
            order.pieces[0].name,
            "area_m2",
            0,
            update_modified=False,
        )
        frappe.db.set_value(
            "Door Cutting Order",
            order.name,
            "total_area_m2",
            0,
            update_modified=False,
        )
        order = self._order()
        before = _version_count(self.order_name)
        order.save(ignore_permissions=True, ignore_version=False)
        data = _latest_version(self.order_name)
        if _version_count(self.order_name) > before:
            self._assert_no_derived(data)
            self.assertFalse(_row_fields(data) & {"length_cm", "width_cm", "qty"})
        reloaded = self._order()
        self.assertGreater(flt(reloaded.pieces[0].area_m2), 0)
        self.assertGreater(flt(reloaded.total_area_m2), 0)

    def test_manual_dual_length_is_logged(self) -> None:
        order = self._order()
        piece = order.pieces[0]
        piece.extra_liner = 1
        piece.liner_reference_side = "edge_long_left"
        piece.liner_width_cm = 1.8
        piece.liner_offset_cm = 2
        piece.liner_start_cm = 0
        piece.liner_length_cm = 20
        piece.liner_specs_json = _liner_specs(1.8, 20)
        self._save(order)

        order = self._order()
        order.pieces[0].liner_length_cm = 25
        order.pieces[0].liner_specs_json = _liner_specs(1.8, 25)
        data = self._save(order)
        self.assertIn("liner_length_cm", _row_fields(data))
        self._assert_no_derived(data)

    def test_restore_then_save_and_failed_save_retry(self) -> None:
        order = self._order()
        restored_length = flt(order.pieces[0].length_cm) + 7
        order.pieces[0].length_cm = restored_length
        data = self._save(order)
        self.assertIn("length_cm", _row_fields(data))
        self._assert_no_derived(data)

        order = self._order()
        before = _version_count(self.order_name)
        order.pieces[0].width_cm = 0
        with self.assertRaises(Exception):
            order.save(ignore_permissions=True, ignore_version=False)
        self.assertEqual(_version_count(self.order_name), before)

        order = self._order()
        order.pieces[0].width_cm = flt(order.pieces[0].width_cm) + 2
        data = self._save(order)
        self.assertIn("width_cm", _row_fields(data))
        self._assert_no_derived(data)

    def test_historical_versions_and_independent_activity_still_work(self) -> None:
        historical = {
            "changed": [["total_area_m2", "1", "2"], ["mdf_cost_usd", "10", "11"]],
            "row_changed": [
                ["pieces", 0, "row-hist", [["area_m2", "0.4", "0.5"], ["length_cm", "70", "80"]]]
            ],
            "added": [],
            "removed": [],
        }
        version = frappe.get_doc(
            {
                "doctype": "Version",
                "ref_doctype": "Door Cutting Order",
                "docname": self.order_name,
                "data": frappe.as_json(historical),
            }
        )
        version.insert(ignore_permissions=True)
        stored = json.loads(frappe.db.get_value("Version", version.name, "data"))
        self.assertIn("total_area_m2", _changed_fields(stored))
        sanitized = sanitize_order_version_data(stored, include_financial=True)
        self.assertIn("total_area_m2", [row[0] for row in sanitized["changed"]])

        order = self._order()
        payload = build_order_version_activity(order, user="Administrator", limit=20)
        historical_events = [
            event for event in payload["events"] if event["version_name"] == version.name
        ]
        self.assertTrue(historical_events)

        comment = frappe.get_doc(
            {
                "doctype": "Comment",
                "comment_type": "Comment",
                "reference_doctype": "Door Cutting Order",
                "reference_name": self.order_name,
                "content": "direct-activity-comment",
            }
        )
        comment.insert(ignore_permissions=True)
        comments = frappe.get_all(
            "Comment",
            filters={
                "reference_doctype": "Door Cutting Order",
                "reference_name": self.order_name,
                "content": "direct-activity-comment",
            },
        )
        self.assertTrue(comments)

        ops = build_order_operations_activity(order, user="Administrator", limit=10)
        self.assertIn("events", ops)
        plans = build_order_plan_settings_activity(order, user="Administrator", limit=10)
        self.assertIn("events", plans)
