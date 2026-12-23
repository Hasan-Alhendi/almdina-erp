from __future__ import annotations

import frappe

from almdina_erp.almdina_erp.application.orders.process_order_save import process_order_save
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_costing_workspace import (
    refresh_order_commercial_totals,
)
from almdina_erp.almdina_erp.infrastructure.frappe.orders import FrappeDoorCuttingOrderSaveGateway
from almdina_erp.almdina_erp.services.cutting_plan_invalidation_service import (
    apply_stale_approved_plan_cancellation,
    invalidate_stale_draft_plans,
)
from almdina_erp.almdina_erp.services import new_order_recovery_service
from almdina_erp.almdina_erp.services.order_cache_revision import bump_order_cache_revision

from .door_cutting_order import DoorCuttingOrder


class DoorCuttingOrderController(DoorCuttingOrder):
    """Thin Frappe override controller for Door Cutting Order lifecycle."""

    def _gateway(self) -> FrappeDoorCuttingOrderSaveGateway:
        gateway = self.flags.get("_order_save_gateway")
        if gateway is None:
            gateway = FrappeDoorCuttingOrderSaveGateway(self)
            self.flags._order_save_gateway = gateway
        return gateway

    def validate(self) -> None:
        from almdina_erp.almdina_erp.services.order_save_priority_service import (
            begin_order_save_priority,
        )

        begin_order_save_priority(self)
        new_order_recovery_service.enforce_creation_identity_immutability(self)
        process_order_save(self._gateway())
        apply_stale_approved_plan_cancellation(self)

    def before_insert(self) -> None:
        # cache_revision is server-owned; client-provided values are ignored.
        self.cache_revision = 0
        new_order_recovery_service.apply_new_order_creation_identity(self)

    def db_update(self, *args, **kwargs):
        """Preserve the authoritative counter during ordinary Document.save().

        Locking before the base update prevents a stale open form from writing
        an older or client-supplied cache_revision.  The normal ``modified``
        optimistic-concurrency check remains owned by Frappe's implementation.
        """
        if not self.is_new() and self.name:
            rows = frappe.db.sql(
                """
                SELECT cache_revision
                  FROM `tabDoor Cutting Order`
                 WHERE name = %s
                 FOR UPDATE
                """,
                (self.name,),
                as_dict=True,
            )
            if rows:
                self.cache_revision = int(rows[0].get("cache_revision") or 0)
        return super().db_update(*args, **kwargs)

    def on_update(self) -> None:
        invalidate_stale_draft_plans(self)
        # Door add-ons are order-owned commercial inputs. Refresh the quote after
        # persistence without creating, recalculating, or mutating Cutting Plan.
        refresh_order_commercial_totals(self)
        # Price-approval validity only: never starts plan recalculation/optimizer.
        # Must run inside the same Document.save transaction and must not catch
        # failures: a raised error rolls back the measurement/pricing write with
        # the failed invalidation (Approved must not survive a committed change).
        from almdina_erp.almdina_erp.services.final_price_approval_service import (
            maybe_invalidate_final_price_after_order_save,
        )

        maybe_invalidate_final_price_after_order_save(self)
        bump_order_cache_revision(self.name)

    def ensure_special_shapes_documented(self) -> None:
        self._gateway().ensure_special_shapes_documented()

    def ensure_special_prices_approved(self) -> None:
        self._gateway().ensure_special_prices_approved()


__all__ = ["DoorCuttingOrderController"]
