from __future__ import annotations

import frappe
from frappe.tests.utils import FrappeTestCase

from almdina_erp.almdina_erp.services.order_cache_revision import (
    bump_order_cache_revision,
)
from almdina_erp.almdina_erp.infrastructure.frappe.final_price_approval_gateway import (
    FrappeFinalPriceApprovalGateway,
)
class TestOrderCacheRevisionIntegration(FrappeTestCase):
    """Database-backed regression coverage for the server-owned counter."""

    def _new_order(self) -> str:
        name = frappe.db.get_value("Door Cutting Order", {}, "name")
        if not name:
            self.skipTest("site1.local has no persisted Door Cutting Order fixture")
        return str(name)

    def test_two_atomic_increments_and_savepoint_rollback(self) -> None:
        name = self._new_order()
        before = int(frappe.db.get_value("Door Cutting Order", name, "cache_revision") or 0)
        first = bump_order_cache_revision(name)
        second = bump_order_cache_revision(name)
        self.assertEqual((first, second), (before + 1, before + 2))
        self.assertEqual(
            int(frappe.db.get_value("Door Cutting Order", name, "cache_revision") or 0),
            before + 2,
        )

        frappe.db.savepoint("dco_cache_revision_rollback")
        bump_order_cache_revision(name)
        frappe.db.rollback(save_point="dco_cache_revision_rollback")
        self.assertEqual(
            int(frappe.db.get_value("Door Cutting Order", name, "cache_revision") or 0),
            before + 2,
        )

    def test_stale_document_cannot_lower_or_supply_the_counter(self) -> None:
        name = self._new_order()
        stale = frappe.get_doc("Door Cutting Order", name)
        original_modified = stale.modified
        latest = bump_order_cache_revision(name)
        latest = bump_order_cache_revision(name)

        stale.cache_revision = 0
        # Exercise the actual controller persistence boundary independently of
        # unrelated mandatory fields on synthetic integration fixtures.
        stale.order_notes = "stale form write"
        stale.db_update()

        self.assertEqual(stale.modified, original_modified)
        persisted = int(frappe.db.get_value("Door Cutting Order", name, "cache_revision") or 0)
        self.assertGreaterEqual(persisted, latest)
        self.assertNotEqual(persisted, 0)
        self.assertEqual(frappe.db.get_value("Door Cutting Order", name, "order_notes"), "stale form write")

        stale.cache_revision = 999999
        stale.db_update()
        self.assertEqual(stale.modified, original_modified)
        persisted_after_client_value = int(
            frappe.db.get_value("Door Cutting Order", name, "cache_revision") or 0
        )
        self.assertLess(persisted_after_client_value, 999999)
        self.assertGreaterEqual(persisted_after_client_value, persisted)

    def test_price_approval_and_cancellation_bump_without_modified_change(self) -> None:
        name = self._new_order()
        before = frappe.db.get_value(
            "Door Cutting Order", name, ["modified", "cache_revision"], as_dict=True
        )
        gateway = FrappeFinalPriceApprovalGateway()

        gateway.update_order_price_approval(
            name, status="Approved", approval_name="TEST-APPROVAL"
        )
        approved = frappe.db.get_value(
            "Door Cutting Order", name, ["modified", "cache_revision"], as_dict=True
        )
        self.assertEqual(approved.modified, before.modified)
        self.assertEqual(int(approved.cache_revision), int(before.cache_revision or 0) + 1)

        gateway.update_order_price_approval(
            name, status="Unapproved", approval_name=None
        )
        cancelled = frappe.db.get_value(
            "Door Cutting Order", name, ["modified", "cache_revision"], as_dict=True
        )
        self.assertEqual(cancelled.modified, before.modified)
        self.assertEqual(int(cancelled.cache_revision), int(approved.cache_revision) + 1)
