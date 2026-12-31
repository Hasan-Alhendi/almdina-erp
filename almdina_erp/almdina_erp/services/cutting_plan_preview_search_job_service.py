from __future__ import annotations

import time
from datetime import datetime
from typing import Any

import frappe
from frappe import _
from frappe.utils import flt, now_datetime

from almdina_erp.almdina_erp.application.cutting.plan_preview_search_job import (
    CANCELLED,
    CANCELLING,
    COMPLETED,
    ENQUEUE,
    FAILED,
    IN_FLIGHT_STATUSES,
    QUEUED,
    REJECT,
    REUSE,
    RUNNING,
    PreviewSearchJobState,
    decide_enqueue_preview_search,
    job_presentation,
    search_job_timeout_sec,
)
from almdina_erp.almdina_erp.domain.cutting.addon_cutter_rules import AddonCutterRejected
from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
    CalculationCancelled,
    cancellation_scope,
    check_cancelled,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_preview_search_job_store import (
    FrappeCuttingPlanPreviewSearchJobStore,
    PreviewSearchCancellationToken,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_preview_store import (
    FrappeCuttingPlanPreviewStore,
)


def _store() -> FrappeCuttingPlanPreviewSearchJobStore:
    return FrappeCuttingPlanPreviewSearchJobStore()


def _preview_store() -> FrappeCuttingPlanPreviewStore:
    return FrappeCuttingPlanPreviewStore()


def _job_id(order_name: str, generation: int) -> str:
    safe = "".join(ch if ch.isalnum() else "-" for ch in str(order_name or ""))
    return f"almdina-preview-search-{safe}-{int(generation or 0)}"


def _remaining_ttl_sec(expires_at: str) -> float:
    if not expires_at:
        return 15 * 60
    try:
        return max(0.0, (datetime.fromisoformat(expires_at) - now_datetime()).total_seconds())
    except Exception:
        return 0.0


def _persist(state: PreviewSearchJobState, *, notify: bool = True) -> PreviewSearchJobState:
    store = _store()
    store.put(state)
    if notify:
        store.publish(state)
    return state


def _replace(state: PreviewSearchJobState, **changes: Any) -> PreviewSearchJobState:
    payload = state.as_cache_value()
    payload.update(changes)
    updated = PreviewSearchJobState.from_cache_value(payload)
    if updated is None:
        raise RuntimeError("Invalid preview search job state")
    return updated


def _queued_age_seconds(state: PreviewSearchJobState) -> float:
    queued_at = str(state.queued_at or "").strip()
    if not queued_at:
        return 0.0
    try:
        started = frappe.utils.get_datetime(queued_at)
        return max(0.0, (frappe.utils.now_datetime() - started).total_seconds())
    except Exception:
        return 0.0


def _reclaim_abandoned_job(
    order_name: str,
    user: str,
    current: PreviewSearchJobState | None,
) -> PreviewSearchJobState | None:
    if current is None:
        return None
    store = _store()
    status = str(current.status or "")
    if status not in IN_FLIGHT_STATUSES:
        return current
    if store.heartbeat_alive(current.job_id, int(current.generation or 0)):
        return current
    if status == QUEUED and _queued_age_seconds(current) < 90:
        return current
    reclaimed = _replace(
        current,
        status=FAILED,
        error="The background search worker stopped before finishing.",
        result_preview_id="",
    )
    store.clear_cancel(current.job_id)
    store.clear_heartbeat(current.job_id)
    _persist(reclaimed)
    return reclaimed


def overlay_preview_search(order_name: str, user: str | None = None) -> dict[str, Any]:
    owner = str(user or frappe.session.user or "")
    current = _reclaim_abandoned_job(order_name, owner, _store().get(order_name, owner))
    return job_presentation(current)


def cancel_preview_search_for_order(
    order_name: str,
    *,
    user: str | None = None,
    reason: str = "save",
    save_priority: bool = False,
) -> PreviewSearchJobState | None:
    name = str(order_name or "").strip()
    owner = str(user or frappe.session.user or "").strip()
    if not name or not owner:
        return None
    store = _store()
    if save_priority:
        store.mark_save_in_progress(name)
    with store.locked(name, owner):
        current = store.get(name, owner)
        if current is None or current.status not in IN_FLIGHT_STATUSES:
            return current
        store.request_cancel(current, reason=reason)
        cancelling = _replace(current, status=CANCELLING, error="")
        _persist(cancelling)
        return cancelling


def clear_preview_search_save_priority(order_name: str) -> None:
    _store().clear_save_in_progress(str(order_name or "").strip())


def enqueue_preview_search(order: Any, previous: Any, source: Any) -> dict[str, Any]:
    """Register one continue-search job and return immediately."""

    user = str(frappe.session.user or "")
    store = _store()
    remaining = _remaining_ttl_sec(str(previous.expires_at or ""))
    budget = flt(previous.settings.get("optimization_time_limit_sec") or 0)
    with store.locked(order.name, user):
        current = _reclaim_abandoned_job(order.name, user, store.get(order.name, user))
        decision = decide_enqueue_preview_search(
            search_round=int(previous.search_round or 0),
            remaining_ttl_sec=remaining,
            search_budget_sec=budget,
            current=current,
            preview_id=previous.preview_id,
        )
        if decision.action == REJECT:
            if decision.reason == "batch_limit":
                frappe.throw(
                    _("The search batch limit was reached. Create a new preview."),
                    frappe.ValidationError,
                )
            if decision.reason == "preview_expires_too_soon":
                frappe.throw(
                    _("The cutting plan preview expires too soon to continue the search. Create a new preview."),
                    frappe.ValidationError,
                )
            frappe.throw(
                _("A cutting plan search is already running for this preview."),
                frappe.ValidationError,
            )
        if decision.action == REUSE and current is not None:
            return {
                "queued": False,
                "reason": decision.reason,
                **job_presentation(current),
            }

        generation = int(decision.next_generation)
        state = PreviewSearchJobState(
            job_id=_job_id(order.name, generation),
            order_name=order.name,
            user=user,
            preview_id=previous.preview_id,
            status=QUEUED,
            generation=generation,
            search_round=int(previous.search_round or 0),
            search_budget_sec=budget,
            input_fingerprint=str(previous.input_fingerprint or ""),
            settings_fingerprint=str(previous.settings_fingerprint or ""),
            source_plan_name=str(previous.source_plan_name or source.name or ""),
            source_plan_modified=str(previous.source_plan_modified or ""),
            source_revision=int(previous.source_revision or 0),
            queued_at=str(now_datetime()),
            selected_candidate_id="",
        )
        store.clear_cancel(state.job_id)
        _persist(state)
        try:
            frappe.enqueue(
                "almdina_erp.almdina_erp.services.cutting_plan_preview_search_job_service."
                "run_cutting_plan_preview_search_job",
                queue="long",
                timeout=search_job_timeout_sec(budget),
                enqueue_after_commit=True,
                job_id=state.job_id,
                order_name=order.name,
                preview_id=previous.preview_id,
                requested_by=user,
                generation=state.generation,
                job_id_value=state.job_id,
            )
        except Exception as exc:
            failed = _replace(state, status=FAILED, error=str(exc))
            _persist(failed)
            frappe.log_error(str(exc), "Cutting plan preview search enqueue failed")
            return {"queued": False, "reason": "enqueue_failed", **job_presentation(failed)}
        return {"queued": True, "reason": decision.reason, **job_presentation(state)}


def _hold_for_test(order_name: str) -> None:
    hold = _store().test_hold_seconds(order_name)
    if hold <= 0:
        return
    deadline = time.monotonic() + hold
    while time.monotonic() < deadline:
        check_cancelled()
        time.sleep(0.05)
    check_cancelled()


def _release_read_transaction() -> None:
    frappe.db.commit()


def _finish_cancelled(state: PreviewSearchJobState) -> None:
    store = _store()
    latest = store.get_by_job_id(state.job_id) or store.get(state.order_name, state.user) or state
    if int(latest.generation or 0) != int(state.generation or 0):
        return
    cancelled = _replace(latest, status=CANCELLED, error="", result_preview_id="")
    _persist(cancelled)
    store.clear_cancel(state.job_id)
    store.clear_heartbeat(state.job_id)


def _finish_failed(state: PreviewSearchJobState, error: str) -> None:
    store = _store()
    latest = store.get_by_job_id(state.job_id) or store.get(state.order_name, state.user) or state
    if int(latest.generation or 0) != int(state.generation or 0):
        return
    failed = _replace(latest, status=FAILED, error=str(error or ""), result_preview_id="")
    _persist(failed)
    store.clear_heartbeat(state.job_id)


def run_cutting_plan_preview_search_job(
    order_name: str,
    preview_id: str,
    requested_by: str,
    generation: int,
    job_id_value: str = "",
) -> None:
    """RQ worker: continue one trusted preview search without locking the order row."""

    from almdina_erp.almdina_erp.services.cutting_plan_preview_service import (
        _build_session,
        _preview_order,
        _rejected_addon_preview,
        _session,
    )

    name = str(order_name or "").strip()
    user = str(requested_by or "").strip()
    expected_generation = int(generation or 0)
    expected_preview = str(preview_id or "").strip()
    store = _store()
    job_id = str(job_id_value or _job_id(name, expected_generation))

    with store.locked(name, user):
        current = store.get(name, user)
        if current is None or int(current.generation or 0) != expected_generation:
            return
        if current.preview_id != expected_preview or current.job_id != job_id:
            return
        if current.status not in {QUEUED, RUNNING}:
            return
        if store.save_in_progress(name) or store.is_cancelled_for(current):
            _finish_cancelled(current)
            return
        running = _replace(current, status=RUNNING, error="")
        _persist(running)
        store.touch_heartbeat(job_id, expected_generation)

    if user:
        frappe.set_user(user)

    token = PreviewSearchCancellationToken(store, running)
    try:
        order = _preview_order(name)
        previous, source = _session(order, expected_preview)
        if previous.user != user or previous.order_name != name:
            raise frappe.PermissionError(_("معاينة خطة القص لا تخص هذا المستخدم أو الطلب."))
        if previous.input_fingerprint != running.input_fingerprint:
            raise CalculationCancelled()
        if previous.settings_fingerprint != running.settings_fingerprint:
            raise CalculationCancelled()
        _release_read_transaction()

        with cancellation_scope(token):
            check_cancelled()
            _hold_for_test(name)
            order = _preview_order(name)
            previous, source = _session(order, expected_preview)
            session = _build_session(
                order,
                source,
                previous.settings,
                previous=previous,
                update_owner=False,
            )
            check_cancelled()

        _release_read_transaction()
        if token.is_cancelled() or store.save_in_progress(name):
            _preview_store().discard(session.preview_id)
            raise CalculationCancelled()

        latest = store.get_by_job_id(job_id) or store.get(name, user) or running
        if int(latest.generation or 0) != expected_generation:
            _preview_store().discard(session.preview_id)
            return
        if token.is_cancelled() or store.save_in_progress(name):
            _preview_store().discard(session.preview_id)
            raise CalculationCancelled()

        order = _preview_order(name)
        previous, source = _session(order, expected_preview)
        if (
            previous.input_fingerprint != running.input_fingerprint
            or previous.settings_fingerprint != running.settings_fingerprint
            or str(source.modified or "") != running.source_plan_modified
            or int(source.revision or 0) != int(running.source_revision or 0)
        ):
            _preview_store().discard(session.preview_id)
            raise CalculationCancelled()

        _preview_store().bind_owner(user, name, session.preview_id)
        completed = _replace(
            latest,
            status=COMPLETED,
            error="",
            result_preview_id=session.preview_id,
        )
        _persist(completed)
        store.clear_heartbeat(job_id)
        store.clear_cancel(job_id)
    except CalculationCancelled:
        try:
            frappe.db.rollback()
        except Exception:
            pass
        _finish_cancelled(running)
    except AddonCutterRejected as rejected:
        payload = _rejected_addon_preview(frappe._dict(name=name), rejected.findings)
        _finish_failed(running, str(payload.get("addon_cutter_rejections") or "rejected"))
    except Exception as exc:
        latest = store.get_by_job_id(job_id) or store.get(name, user) or running
        if int(latest.generation or 0) != expected_generation:
            return
        if (
            token.is_cancelled()
            or store.save_in_progress(name)
            or str(latest.status or "") in {CANCELLING, CANCELLED}
        ):
            try:
                frappe.db.rollback()
            except Exception:
                pass
            _finish_cancelled(running)
            return
        frappe.log_error(str(exc), "Cutting plan preview search job failed")
        _finish_failed(running, str(exc))


def authorized_job(order_name: str, job_id: str = "", preview_id: str = "") -> PreviewSearchJobState:
    from almdina_erp.almdina_erp.services.cutting_plan_preview_service import _preview_order

    order = _preview_order(order_name)
    user = str(frappe.session.user or "")
    store = _store()
    state = None
    token = str(job_id or "").strip()
    if token:
        state = store.get_by_job_id(token)
    if state is None:
        state = store.get(order.name, user)
    if state is None:
        frappe.throw(_("No cutting plan search job was found."), frappe.ValidationError)
    if state.user != user or state.order_name != order.name:
        frappe.throw(_("معاينة خطة القص لا تخص هذا المستخدم أو الطلب."), frappe.PermissionError)
    requested_preview = str(preview_id or "").strip()
    if requested_preview and requested_preview not in {state.preview_id, state.result_preview_id}:
        frappe.throw(_("معاينة خطة القص لا تخص هذا المستخدم أو الطلب."), frappe.PermissionError)
    return _reclaim_abandoned_job(order.name, user, state) or state


__all__ = [
    "authorized_job",
    "cancel_preview_search_for_order",
    "clear_preview_search_save_priority",
    "enqueue_preview_search",
    "overlay_preview_search",
    "run_cutting_plan_preview_search_job",
]
