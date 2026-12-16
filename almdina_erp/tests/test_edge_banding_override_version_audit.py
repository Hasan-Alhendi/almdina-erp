"""Phase 3.1.1 — Version audit for drawing-worker edge override RPC."""

from __future__ import annotations

import json
from pathlib import Path
from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.services.edge_banding_lookup_service import (
    save_order_edge_banding_override,
)
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order

ROOT = Path(__file__).resolve().parents[1]
SERVICE = ROOT / "almdina_erp" / "services" / "edge_banding_lookup_service.py"
UX = (
    ROOT
    / "public"
    / "js"
    / "door_cutting_order"
    / "order_entry"
    / "edge_banding"
    / "door_cutting_order_multi_edge_ux.js"
)


def _versions_for(order_name: str) -> list[dict]:
    return frappe.get_all(
        "Version",
        filters={"ref_doctype": "Door Cutting Order", "docname": order_name},
        fields=["name", "owner", "creation", "data"],
        order_by="creation asc",
    )


def _override_versions(order_name: str, override_field: str) -> list[dict]:
    hits = []
    for row in _versions_for(order_name):
        raw = row.get("data") or "{}"
        data = json.loads(raw) if isinstance(raw, str) else raw
        for entry in data.get("row_changed") or []:
            if not (isinstance(entry, (list, tuple)) and len(entry) >= 4):
                continue
            if entry[0] != "pieces":
                continue
            changes = entry[3] or []
            if any(change and change[0] == override_field for change in changes):
                hits.append({"meta": row, "data": data, "entry": entry})
    return hits


def test_source_contract_records_narrow_version_without_doc_save() -> None:
    service = SERVICE.read_text(encoding="utf-8")
    ux = UX.read_text(encoding="utf-8")
    assert "_insert_edge_override_version" in service
    assert "Version.set_impersonator" in service
    assert "version.insert(ignore_permissions=True)" in service
    assert "frappe.db.commit" not in service
    assert "old_override = _normalize_override_value" in service
    assert "unchanged" in service
    assert "reload_docinfo" in ux
    assert 'message.unchanged !== true' in ux
    command = service.split("def save_order_edge_banding_override", 1)[1]
    assert "doc.save(" not in command
    assert service.count("ignore_permissions") == 1


class TestEdgeBandingOverrideVersionAudit(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        suffix = f"edge-ver-{uuid4().hex[:8]}"
        self.edge_type = _edge_type(suffix)
        self.other_edge_type = _edge_type(f"{suffix}-other")
        self.order_name = _order(_customer(suffix), self.edge_type, 1, include_special=False)
        self.order = frappe.get_doc("Door Cutting Order", self.order_name)
        self.piece = self.order.pieces[0]
        self.assertEqual(int(self.piece.edge_long_left or 0), 1)

    def test_explicit_override_creates_one_version_with_frappe_row_changed_shape(self) -> None:
        before = len(_versions_for(self.order_name))
        modified = str(self.order.modified)
        result = save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.other_edge_type,
            expected_modified=modified,
        )
        self.assertFalse(result.get("unchanged"))
        self.assertTrue(result.get("version_name"))
        hits = _override_versions(self.order_name, "edge_long_left_type_override")
        self.assertEqual(len(hits), 1)
        self.assertEqual(len(_versions_for(self.order_name)), before + 1)

        entry = hits[0]["entry"]
        self.assertEqual(entry[0], "pieces")
        self.assertEqual(entry[1], 0)
        self.assertEqual(entry[2], self.piece.name)
        self.assertEqual(entry[3], [["edge_long_left_type_override", "", self.other_edge_type]])
        self.assertEqual(hits[0]["meta"]["owner"], "Administrator")
        self.assertEqual(hits[0]["meta"]["name"], result["version_name"])

        data = hits[0]["data"]
        self.assertEqual(data.get("changed"), [])
        self.assertEqual(data.get("added"), [])
        self.assertEqual(data.get("removed"), [])
        serialized = json.dumps(data)
        self.assertNotIn("_usd", serialized)
        self.assertNotIn("rate_usd", serialized)

    def test_same_value_does_not_create_version_or_bump_modified(self) -> None:
        first = save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.other_edge_type,
            expected_modified=str(frappe.db.get_value("Door Cutting Order", self.order_name, "modified")),
        )
        count_after_first = len(_versions_for(self.order_name))
        modified_after_first = first["order_modified"]

        second = save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.other_edge_type,
            expected_modified=modified_after_first,
        )
        self.assertTrue(second.get("unchanged"))
        self.assertEqual(second.get("version_name"), "")
        self.assertEqual(second["order_modified"], modified_after_first)
        self.assertEqual(len(_versions_for(self.order_name)), count_after_first)
        self.assertEqual(
            len(_override_versions(self.order_name, "edge_long_left_type_override")),
            1,
        )

    def test_explicit_override_equal_to_default_is_still_recorded(self) -> None:
        modified = str(frappe.db.get_value("Door Cutting Order", self.order_name, "modified"))
        result = save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.edge_type,
            expected_modified=modified,
        )
        self.assertFalse(result.get("unchanged"))
        hits = _override_versions(self.order_name, "edge_long_left_type_override")
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["entry"][3][0][1], "")
        self.assertEqual(hits[0]["entry"][3][0][2], self.edge_type)

    def test_reset_to_default_is_recorded(self) -> None:
        modified = str(frappe.db.get_value("Door Cutting Order", self.order_name, "modified"))
        save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.other_edge_type,
            expected_modified=modified,
        )
        modified = str(frappe.db.get_value("Door Cutting Order", self.order_name, "modified"))
        result = save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            "",
            expected_modified=modified,
        )
        self.assertFalse(result.get("unchanged"))
        hits = _override_versions(self.order_name, "edge_long_left_type_override")
        self.assertEqual(len(hits), 2)
        self.assertEqual(hits[-1]["entry"][3][0], ["edge_long_left_type_override", self.other_edge_type, ""])

    def test_later_full_save_without_new_override_change_does_not_duplicate(self) -> None:
        modified = str(frappe.db.get_value("Door Cutting Order", self.order_name, "modified"))
        save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.other_edge_type,
            expected_modified=modified,
        )
        override_count = len(_override_versions(self.order_name, "edge_long_left_type_override"))
        total_before = len(_versions_for(self.order_name))

        doc = frappe.get_doc("Door Cutting Order", self.order_name)
        doc.order_notes = f"{doc.order_notes or ''} audit-note"
        doc.save()

        self.assertEqual(
            len(_override_versions(self.order_name, "edge_long_left_type_override")),
            override_count,
        )
        self.assertGreaterEqual(len(_versions_for(self.order_name)), total_before)

    def test_stale_expected_modified_still_fails_closed(self) -> None:
        stale = str(self.order.modified)
        save_order_edge_banding_override(
            self.order_name,
            self.piece.name,
            "long_left",
            self.other_edge_type,
            expected_modified=stale,
        )
        with self.assertRaises(frappe.TimestampMismatchError):
            save_order_edge_banding_override(
                self.order_name,
                self.piece.name,
                "long_left",
                "",
                expected_modified=stale,
            )
