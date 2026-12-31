from __future__ import annotations

from typing import Any

import frappe

from almdina_erp.almdina_erp.application.cutting.system_plan_recalculation_job import (
    CANCELLING,
    IN_FLIGHT_STATUSES,
    WAITING_FOR_SAVE,
    JobState,
)
from almdina_erp.almdina_erp.infrastructure.frappe.system_plan_recalculation_job_store import (
    FrappeSystemPlanRecalculationJobStore,
)


def _store() -> FrappeSystemPlanRecalculationJobStore:
    return FrappeSystemPlanRecalculationJobStore()


def _order_name(doc: Any) -> str:
    if getattr(doc, "is_new", lambda: False)():
        return ""
    return str(getattr(doc, "name", "") or "").strip()


def begin_order_save_priority(doc: Any) -> None:
    """Give Door Cutting Order save priority over an in-flight System plan job.

    Cancellation is recorded before the save transaction writes the order row,
    so a worker that still holds no long lock can stop at the next safe point.
    """

    name = _order_name(doc)
    if not name:
        return
    if getattr(getattr(doc, "flags", None), "_almdina_save_priority_bound", False):
        return
    doc.check_permission("write")
    if getattr(doc, "flags", None) is not None:
        doc.flags._almdina_save_priority_bound = True
    store = _store()
    store.mark_save_in_progress(name)
    store.record_diagnostic(name, "save_started")
    from almdina_erp.almdina_erp.services.cutting_plan_preview_search_job_service import (
        cancel_preview_search_for_order,
    )

    cancel_preview_search_for_order(name, reason="order_save", save_priority=True)
    with store.locked(name):
        current = store.get(name)
        if current is None or current.status not in IN_FLIGHT_STATUSES:
            if current is not None:
                store.put(
                    JobState(
                        order_name=name,
                        status=WAITING_FOR_SAVE,
                        generation=int(current.generation or 0),
                        pending_rerun=True,
                        queued_at=current.queued_at,
                        error="",
                        job_id=current.job_id,
                        input_fingerprint=current.input_fingerprint,
                        requested_by=current.requested_by,
                    )
                )
            frappe.db.after_commit.add(lambda: finish_order_save_priority(name, succeeded=True))
            frappe.db.after_rollback.add(lambda: finish_order_save_priority(name, succeeded=False))
            return
        store.request_cancel(
            name,
            generation=int(current.generation or 0),
            job_id=current.job_id,
            fingerprint=current.input_fingerprint,
            reason="save",
        )
        store.record_diagnostic(
            name,
            "cancel_requested",
            generation=int(current.generation or 0),
            job_id=current.job_id,
            fingerprint=current.input_fingerprint,
        )
        cancelling = JobState(
            order_name=name,
            status=CANCELLING,
            generation=int(current.generation or 0),
            pending_rerun=True,
            queued_at=current.queued_at,
            error="",
            job_id=current.job_id,
            input_fingerprint=current.input_fingerprint,
            requested_by=current.requested_by,
        )
        store.put(cancelling)
        store.publish(cancelling)
    frappe.db.after_commit.add(lambda: finish_order_save_priority(name, succeeded=True))
    frappe.db.after_rollback.add(lambda: finish_order_save_priority(name, succeeded=False))


def finish_order_save_priority(order_name: str, *, succeeded: bool) -> None:
    name = str(order_name or "").strip()
    if not name:
        return
    store = _store()
    store.clear_save_in_progress(name)
    store.record_diagnostic(name, "save_finished", succeeded=bool(succeeded))
    from almdina_erp.almdina_erp.services.cutting_plan_preview_search_job_service import (
        clear_preview_search_save_priority,
    )

    clear_preview_search_save_priority(name)
    from almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service import (
        enqueue_system_plan_recalculation_after_save,
    )

    try:
        enqueue_system_plan_recalculation_after_save(
            name,
            reason="save_committed" if succeeded else "save_rolled_back",
        )
    except Exception as exc:
        frappe.log_error(str(exc), "System plan recalculation after save failed")
        store.clear_save_in_progress(name)


__all__ = [
    "begin_order_save_priority",
    "finish_order_save_priority",
]
