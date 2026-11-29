from __future__ import annotations

from uuid import uuid4

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.services.edge_banding_lookup_service import (
    save_order_edge_banding_override,
)
from almdina_erp.almdina_erp.services.order_lifecycle_permission_service import (
    get_order_lifecycle_context,
)
from almdina_erp.tests.al128_desk_fixture import _customer, _edge_type, _order


class TestEditOrderRecoveryIntegration(FrappeTestCase):
    def setUp(self) -> None:
        super().setUp()
        frappe.set_user("Administrator")
        suffix = f"edit-{uuid4().hex[:8]}"
        self.edge_type = _edge_type(suffix)
        self.other_edge_type = _edge_type(f"{suffix}-other")
        self.order_name = _order(_customer(suffix), self.edge_type, 1, include_special=False)

    def test_stale_native_form_cannot_overwrite_newer_order(self) -> None:
        stale = frappe.get_doc("Door Cutting Order", self.order_name)
        current = frappe.get_doc("Door Cutting Order", self.order_name)
        current.order_notes = "Acknowledged version"
        current.save()

        stale.order_notes = "Recovered local version"
        with self.assertRaises(frappe.TimestampMismatchError):
            stale.save()
        official = frappe.get_doc("Door Cutting Order", self.order_name)
        self.assertEqual(official.order_notes, "Acknowledged version")
        eligibility = get_order_lifecycle_context(self.order_name, include_edit_recovery=True)
        self.assertEqual(str(official.modified), eligibility["modified"])
        self.assertTrue(eligibility["edit_recovery_eligible"])
        self.assertIn("width_cm", eligibility["edit_recovery_write_fields"]["piece"])

    def test_focused_edge_command_compares_parent_version_before_child_write(self) -> None:
        original = frappe.get_doc("Door Cutting Order", self.order_name)
        piece = original.pieces[0].name
        version = str(original.modified)
        result = save_order_edge_banding_override(
            self.order_name, piece, "long_left", self.other_edge_type, expected_modified=version
        )
        self.assertNotEqual(result["order_modified"], version)
        with self.assertRaises(frappe.TimestampMismatchError):
            save_order_edge_banding_override(
                self.order_name, piece, "long_left", "", expected_modified=version
            )
        official = frappe.get_doc("Door Cutting Order", self.order_name)
        self.assertEqual(official.pieces[0].edge_long_left_type_override, self.other_edge_type)
        self.assertEqual(str(official.modified), result["order_modified"])

    def test_active_stage_closes_recovery_and_native_save_without_a_status_label_change(self) -> None:
        stale = frappe.get_doc("Door Cutting Order", self.order_name)
        # Model a legacy record with the dispatch marker and an unchanged Draft label.
        frappe.db.set_value(
            "Door Cutting Order", self.order_name, "current_production_stage",
            "EDIT-RECOVERY-TEST-STAGE", update_modified=False,
        )
        context = get_order_lifecycle_context(self.order_name, include_edit_recovery=True)
        self.assertFalse(context["edit_recovery_eligible"])
        self.assertFalse(context["edit_recovery_pre_dispatch"])
        self.assertEqual(context["edit_recovery_write_fields"], {})
        stale.order_notes = "Local edits after dispatch"
        with self.assertRaises(frappe.ValidationError):
            stale.save()
        official = frappe.get_doc("Door Cutting Order", self.order_name)
        self.assertEqual(official.status, "Draft")
        self.assertNotEqual(official.order_notes, stale.order_notes)
