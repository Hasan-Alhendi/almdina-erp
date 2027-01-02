from __future__ import annotations

import time
from dataclasses import replace
from typing import Any

import frappe
from frappe import _
from frappe.utils import cint, flt, now_datetime

from almdina_erp.almdina_erp.application.cutting.system_plan_recalculation_job import (
    CANCELLED,
    CANCELLING,
    COMPLETED,
    ENQUEUE,
    FAILED,
    IN_FLIGHT_STATUSES,
    MARK_PENDING_RERUN,
    QUEUED,
    RUNNING,
    WAIT_FOR_SAVE,
    WAITING_FOR_SAVE,
    RecalculationFacts,
    SKIP,
    decide_after_system_plan_recalculation_job,
    decide_enqueue_system_plan_recalculation,
    has_cuttable_pieces,
    job_presentation,
    settings_fingerprint,
    system_draft_is_stale,
    JobState,
)
from almdina_erp.almdina_erp.domain.cutting.calculation_control import (
    CalculationCancelled,
    cancellation_scope,
    check_cancelled,
)
from almdina_erp.almdina_erp.domain.cutting.plan_lifecycle import DRAFT, SYSTEM
from almdina_erp.almdina_erp.domain.security.authorization import Capability
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_authorization import (
    cutting_plan_capability_allowed,
    require_cutting_plan_capability,
)
from almdina_erp.almdina_erp.infrastructure.frappe.cutting_plan_workspace import (
    freshness_expected_fingerprint,
    plan_input_fingerprint,
)
from almdina_erp.almdina_erp.infrastructure.frappe.system_plan_recalculation_job_store import (
    FrappeSystemPlanRecalculationJobStore,
    RedisCancellationToken,
)
from almdina_erp.almdina_erp.services.cutting_plan_command_service import (
    apply_requested_plan_settings_in_memory,
    calculate_system_plan_result,
    persist_requested_plan_settings,
    persist_system_plan_result,
    prepare_system_plan_recalculation,
    recalculation_is_allowed,
)
from almdina_erp.almdina_erp.services.plan_settings_edit_service import (
    normalize_plan_settings_updates,
)


_MIN_JOB_TIMEOUT_SEC = 300
_JOB_TIMEOUT_MULTIPLIER = 6
_JOB_TIMEOUT_BUFFER_SEC = 60


def _store() -> FrappeSystemPlanRecalculationJobStore:
    return FrappeSystemPlanRecalculationJobStore()


def _authorized_order(order_name: str) -> Any:
    name = str(order_name or "").strip()
    if not name:
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    if not frappe.db.exists("Door Cutting Order", name):
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    order = frappe.get_doc("Door Cutting Order", name)
    order.check_permission("read")
    return order


def _authorized_status_order(order_name: str) -> Any:
    """Authorize status polling without loading the full order document."""

    name = str(order_name or "").strip()
    if not name or not frappe.db.exists("Door Cutting Order", name):
        frappe.throw(_("يجب تحديد طلب القص."), frappe.ValidationError)
    if not frappe.has_permission("Door Cutting Order", ptype="read", doc=name):
        frappe.throw(
            _("لا تملك صلاحية متابعة حساب خطة القص لهذا الطلب."),
            frappe.PermissionError,
        )
    status = str(frappe.db.get_value("Door Cutting Order", name, "status") or "")
    order = frappe._dict(
        {
            "doctype": "Door Cutting Order",
            "name": name,
            "status": status,
        }
    )
    order.is_new = lambda: False
    return order


def _job_id(order_name: str, generation: int) -> str:
    safe = "".join(ch if ch.isalnum() else "-" for ch in str(order_name or ""))
    return f"almdina-sys-plan-recalc-{safe}-{int(generation or 0)}"


def _latest_system_draft(order_name: str) -> Any | None:
    names = frappe.get_all(
        "Cutting Plan",
        filters={
            "door_cutting_order": order_name,
            "plan_kind": "Order",
            "source_type": SYSTEM,
            "status": DRAFT,
        },
        pluck="name",
        order_by="revision desc, modified desc",
        limit=1,
    )
    if not names:
        return None
    return frappe.get_doc("Cutting Plan", names[0])


def _normalized_requested_settings(values: dict[str, Any] | None) -> dict[str, Any]:
    provided = {
        key: value
        for key, value in dict(values or {}).items()
        if value is not None and str(value) != ""
    }
    if not provided:
        return {}
    return normalize_plan_settings_updates(provided)


def _facts_for(
    order: Any,
    *,
    force_recalculate: bool = False,
    requested_settings: dict[str, Any] | None = None,
) -> RecalculationFacts:
    plan = _latest_system_draft(order.name)
    expected = (
        freshness_expected_fingerprint(
            order,
            plan,
            str(getattr(plan, "input_fingerprint", None) or ""),
        )
        if plan
        else ""
    )
    fingerprint = plan_input_fingerprint(order, plan) if plan else ""
    store = _store()
    return RecalculationFacts(
        has_recalculate_capability=cutting_plan_capability_allowed(
            order,
            Capability.RECALCULATE_PLAN,
        ),
        lifecycle_allows=recalculation_is_allowed(order),
        has_cuttable_pieces=has_cuttable_pieces(getattr(order, "pieces", None)),
        has_system_draft=plan is not None,
        system_draft_is_stale=system_draft_is_stale(
            has_system_draft=plan is not None,
            needs_recalculation=bool(cint(getattr(plan, "plan_needs_recalculation", 0))),
            stored_fingerprint=str(getattr(plan, "input_fingerprint", None) or ""),
            expected_fingerprint=expected,
        ),
        save_in_progress=store.save_in_progress(order.name),
        input_fingerprint=fingerprint,
        force_recalculate=bool(force_recalculate),
        settings_fingerprint=settings_fingerprint(requested_settings or {}),
    )


def _still_stale(order: Any) -> bool:
    facts = _facts_for(order)
    return (not facts.has_system_draft) or facts.system_draft_is_stale


def _job_timeout_sec(order: Any, requested_settings: dict[str, Any] | None = None) -> int:
    plan = _latest_system_draft(order.name)
    requested_limit = flt((requested_settings or {}).get("optimization_time_limit_sec") or 0)
    time_limit = requested_limit or flt(getattr(plan, "optimization_time_limit_sec", 0) or 0)
    if time_limit <= 0:
        settings = frappe.get_cached_doc("Almdina ERP Settings")
        time_limit = flt(getattr(settings, "default_optimization_time_limit_sec", 0) or 10)
    return max(
        _MIN_JOB_TIMEOUT_SEC,
        int(time_limit * _JOB_TIMEOUT_MULTIPLIER) + _JOB_TIMEOUT_BUFFER_SEC,
    )


def _persist(state: JobState, *, notify: bool = True) -> JobState:
    store = _store()
    store.put(state)
    if notify:
        store.publish(state)
    return state


def _enqueue_worker(
    order: Any,
    requested_by: str,
    generation: int,
    requested_settings: dict[str, Any] | None = None,
) -> None:
    frappe.enqueue(
        "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service."
        "run_system_plan_recalculation_job",
        queue="long",
        timeout=_job_timeout_sec(order, requested_settings),
        enqueue_after_commit=True,
        job_id=_job_id(order.name, generation),
        on_failure=(
            "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service."
            "on_system_plan_recalculation_job_failure"
        ),
        order_name=order.name,
        requested_by=requested_by,
        generation=int(generation),
    )
    _schedule_job_watchdog(order.name, generation)


def _rollback_quietly() -> None:
    try:
        frappe.db.rollback()
    except Exception:
        pass


def _rq_job_status(job_id: str) -> str:
    name = str(job_id or "").strip()
    if not name:
        return ""
    try:
        from frappe.utils.background_jobs import get_job_status

        status = get_job_status(name)
    except Exception:
        return ""
    return str(getattr(status, "value", status) or "").strip().lower()


def _rq_job_is_alive(job_id: str) -> bool:
    return _rq_job_status(job_id) in {"queued", "started", "deferred", "scheduled"}


def _schedule_job_watchdog(order_name: str, generation: int) -> None:
    name = str(order_name or "").strip()
    if not name:
        return
    try:
        from datetime import timedelta

        from frappe.utils.background_jobs import execute_job, get_queue

        get_queue("short").enqueue_in(
            timedelta(seconds=25),
            execute_job,
            site=frappe.local.site,
            method=(
                "almdina_erp.almdina_erp.services.cutting_plan_recalculation_job_service."
                "watch_system_plan_recalculation_job"
            ),
            event=None,
            job_name="watch-system-plan-recalculation",
            kwargs={"order_name": name, "generation": int(generation or 0)},
            user=frappe.session.user,
            is_async=True,
            timeout=60,
        )
    except Exception:
        frappe.logger("almdina_plan_recalc").debug(
            "Could not schedule system plan recalculation watchdog",
            exc_info=True,
        )


def overlay_background_recalculation(order_name: str) -> dict[str, Any]:
    """Progress overlay for the plan workspace. Contains no cost scalars."""

    name = str(order_name or "").strip()
    store = _store()
    current = _reclaim_abandoned_job(name, store.get(name))
    return job_presentation(current)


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


def _lock_order_row(order_name: str) -> None:
    started = time.monotonic()
    frappe.db.sql(
        "select name from `tabDoor Cutting Order` where name = %s for update",
        (order_name,),
    )
    _store().record_diagnostic(
        order_name,
        "persist_lock_acquired",
        lock_wait_sec=round(time.monotonic() - started, 4),
    )


@frappe.whitelist()
def get_system_plan_recalculation_status(order_name: str) -> dict[str, Any]:
    order = _authorized_status_order(order_name)
    if not (
        cutting_plan_capability_allowed(order, Capability.VIEW_CUTTING_PLAN)
        or cutting_plan_capability_allowed(order, Capability.RECALCULATE_PLAN)
        or cutting_plan_capability_allowed(order, Capability.VIEW_COSTS)
    ):
        frappe.throw(
            _("لا تملك صلاحية متابعة حساب خطة القص لهذا الطلب."),
            frappe.PermissionError,
        )
    store = _store()
    store.record_diagnostic(order.name, "status_polled")
    return overlay_background_recalculation(order.name)


def _queued_age_seconds(state: JobState) -> float:
    queued_at = str(state.queued_at or "").strip()
    if not queued_at:
        return 0.0
    try:
        started = frappe.utils.get_datetime(queued_at)
        now = frappe.utils.now_datetime()
        return max(0.0, (now - started).total_seconds())
    except Exception:
        return 0.0


def _fail_abandoned_job(
    order_name: str,
    current: JobState,
    *,
    error: str,
) -> JobState:
    store = _store()
    latest = store.get(order_name) or current
    if int(latest.generation or 0) != int(current.generation or 0):
        return latest
    if str(latest.status or "") not in IN_FLIGHT_STATUSES:
        return latest
    store.record_diagnostic(
        order_name,
        "abandoned_job_reclaimed",
        generation=int(latest.generation or 0),
        job_id=latest.job_id,
        status=latest.status,
    )
    failed = replace(
        latest,
        status=FAILED,
        pending_rerun=False,
        error=error,
    )
    store.clear_cancel(order_name)
    store.clear_heartbeat(order_name)
    return _persist(failed, notify=True)


def _reclaim_abandoned_job(order_name: str, current: JobState | None) -> JobState | None:
    """Fail an in-flight slot only after the worker is confirmed gone."""

    if current is None:
        return None
    store = _store()
    latest = store.get(order_name) or current
    if int(latest.generation or 0) != int(current.generation or 0):
        return latest
    if store.save_in_progress(order_name):
        return latest
    status = str(latest.status or "")
    if status == WAITING_FOR_SAVE:
        return latest
    if status not in IN_FLIGHT_STATUSES:
        return latest
    if store.heartbeat_alive(order_name, int(latest.generation or 0)):
        return latest
    if status == QUEUED:
        rq_status = _rq_job_status(latest.job_id)
        if rq_status in {"failed", "stopped", "canceled", "cancelled"}:
            return _fail_abandoned_job(
                order_name,
                latest,
                error=_("The cutting plan calculation stopped before it finished."),
            )
        return latest
    return _fail_abandoned_job(
        order_name,
        latest,
        error=_("The cutting plan calculation stopped before it finished."),
    )


def watch_system_plan_recalculation_job(order_name: str, generation: int = 0) -> None:
    name = str(order_name or "").strip()
    expected = int(generation or 0)
    if not name:
        return
    current = _store().get(name)
    if current is None or int(current.generation or 0) != expected:
        return
    current = _reclaim_abandoned_job(name, current)
    if current and str(current.status or "") in {
        QUEUED,
        RUNNING,
        CANCELLING,
        WAITING_FOR_SAVE,
    }:
        _schedule_job_watchdog(name, expected)


def on_system_plan_recalculation_job_failure(job, *args, **kwargs) -> None:
    payload: dict[str, Any] = {}
    try:
        raw = getattr(job, "kwargs", None) or {}
        nested = raw.get("kwargs") if isinstance(raw, dict) else None
        payload = dict(nested or raw or {})
    except Exception:
        payload = {}
    name = str(payload.get("order_name") or "").strip()
    generation = int(payload.get("generation") or 0)
    if not name:
        return
    current = _store().get(name)
    if current is None or int(current.generation or 0) != generation:
        return
    if str(current.status or "") not in IN_FLIGHT_STATUSES:
        return
    _fail_abandoned_job(
        name,
        current,
        error=_("The cutting plan calculation stopped before it finished."),
    )


def reclaim_abandoned_system_plan_recalculation_jobs() -> None:
    store = _store()
    for name in store.list_active_orders():
        _reclaim_abandoned_job(name, store.get(name))


def _enqueue_decision_locked(
    order: Any,
    requested_by: str,
    *,
    force_recalculate: bool = False,
    requested_settings: dict[str, Any] | None = None,
) -> dict[str, Any]:
    store = _store()
    current = _reclaim_abandoned_job(order.name, store.get(order.name))
    settings = dict(requested_settings or {})
    facts = _facts_for(
        order,
        force_recalculate=force_recalculate,
        requested_settings=settings,
    )
    decision = decide_enqueue_system_plan_recalculation(facts, current)
    store.record_diagnostic(
        order.name,
        "enqueue_decision",
        reason=decision.reason,
        action=decision.action,
        fingerprint=facts.input_fingerprint,
        generation=int(current.generation or 0) if current else 0,
    )
    if decision.action == WAIT_FOR_SAVE:
        state = JobState(
            order_name=order.name,
            status=WAITING_FOR_SAVE,
            generation=int(current.generation or 0) if current else 0,
            pending_rerun=True,
            queued_at=str(now_datetime()),
            error="",
            job_id=current.job_id if current else "",
            input_fingerprint=facts.input_fingerprint,
            requested_by=requested_by,
            force_recalculate=bool(force_recalculate or (current.force_recalculate if current else False)),
            requested_settings=settings or (dict(current.requested_settings or {}) if current else {}),
            pending_settings=settings or (dict(current.pending_settings or {}) if current else {}),
            settings_fingerprint=facts.settings_fingerprint or (current.settings_fingerprint if current else ""),
        )
        _persist(state, notify=False)
        return {"queued": False, "reason": decision.reason, **job_presentation(state)}

    if decision.action == MARK_PENDING_RERUN:
        if current is None:
            return {
                "queued": False,
                "reason": decision.reason,
                **job_presentation(current),
            }
        fingerprint_changed = (
            facts.input_fingerprint
            and current.input_fingerprint
            and facts.input_fingerprint != current.input_fingerprint
        )
        settings_changed = (
            facts.settings_fingerprint
            and current.settings_fingerprint
            and facts.settings_fingerprint != current.settings_fingerprint
        )
        if (fingerprint_changed or settings_changed) and current.status in {QUEUED, RUNNING, CANCELLING}:
            store.request_cancel(
                order.name,
                generation=int(current.generation or 0),
                job_id=current.job_id,
                fingerprint=current.input_fingerprint,
                reason="inputs_changed",
            )
            state = JobState(
                order_name=current.order_name,
                status=CANCELLING,
                generation=current.generation,
                pending_rerun=True,
                queued_at=current.queued_at,
                error="",
                job_id=current.job_id,
                input_fingerprint=current.input_fingerprint,
                requested_by=current.requested_by,
                force_recalculate=bool(force_recalculate or current.force_recalculate),
                requested_settings=dict(current.requested_settings or {}),
                pending_settings=settings or dict(current.pending_settings or {}),
                settings_fingerprint=current.settings_fingerprint,
            )
            _persist(state)
            return {"queued": False, "reason": "cancelling_stale_job", **job_presentation(state)}
        state = JobState(
            order_name=current.order_name,
            status=current.status,
            generation=current.generation,
            pending_rerun=True,
            queued_at=current.queued_at,
            error=current.error,
            job_id=current.job_id,
            input_fingerprint=current.input_fingerprint,
            requested_by=current.requested_by,
            force_recalculate=bool(force_recalculate or current.force_recalculate),
            requested_settings=dict(current.requested_settings or {}),
            pending_settings=settings or dict(current.pending_settings or {}),
            settings_fingerprint=current.settings_fingerprint,
        )
        _persist(state, notify=False)
        return {"queued": False, "reason": decision.reason, **job_presentation(state)}

    if decision.action != ENQUEUE:
        if decision.reason == "already_active_same_request":
            return {
                "queued": False,
                "reason": decision.reason,
                **job_presentation(current),
            }
        if decision.reason == "fresh" and current is not None:
            settled = JobState(
                order_name=order.name,
                status=COMPLETED,
                generation=int(current.generation or 0),
                pending_rerun=False,
                queued_at=current.queued_at,
                error="",
                job_id=current.job_id,
                input_fingerprint=facts.input_fingerprint or current.input_fingerprint,
                requested_by=current.requested_by,
            )
            _persist(settled, notify=False)
            current = settled
        return {
            "queued": False,
            "reason": decision.reason,
            **job_presentation(current),
        }

    generation = int(decision.next_generation)
    state = JobState(
        order_name=order.name,
        status=QUEUED,
        generation=generation,
        pending_rerun=False,
        queued_at=str(now_datetime()),
        error="",
        job_id=_job_id(order.name, generation),
        input_fingerprint=facts.input_fingerprint,
        requested_by=requested_by,
        force_recalculate=bool(force_recalculate),
        requested_settings=settings,
        pending_settings={},
        settings_fingerprint=facts.settings_fingerprint,
    )
    store.clear_cancel(order.name)
    _persist(state)
    try:
        _enqueue_worker(order, requested_by, state.generation, settings)
    except Exception as exc:
        failed = JobState(
            order_name=order.name,
            status=FAILED,
            generation=state.generation,
            pending_rerun=False,
            queued_at=state.queued_at,
            error=str(exc),
            job_id=state.job_id,
            input_fingerprint=state.input_fingerprint,
            requested_by=requested_by,
        )
        _persist(failed)
        frappe.log_error(str(exc), "System plan recalculation enqueue failed")
        return {"queued": False, "reason": "enqueue_failed", **job_presentation(failed)}

    return {"queued": True, "reason": decision.reason, **job_presentation(state)}


@frappe.whitelist()
def enqueue_system_plan_recalculation(
    order_name: str,
    packing_mode: str | None = None,
    cutting_machine_type: str | None = None,
    kerf_mm: float | None = None,
    trim_margin_mm: float | None = None,
    optimization_time_limit_sec: float | None = None,
    deduct_edge_thickness: int | str | bool | None = None,
    liner_tool_diameter_mm: float | None = None,
    handle_recess_tool_diameter_mm: float | None = None,
    rear_groove_tool_diameter_mm: float | None = None,
    force_recalculate: int | str | bool | None = None,
) -> dict[str, Any]:
    """Queue a System plan + cost recalculation without running the optimizer."""

    order = _authorized_order(order_name)
    require_cutting_plan_capability(
        order,
        Capability.RECALCULATE_PLAN,
        message=_("لا تملك صلاحية إعادة حساب خطة القص لهذا الطلب."),
    )
    requested_settings = _normalized_requested_settings(
        {
            "packing_mode": packing_mode,
            "cutting_machine_type": cutting_machine_type,
            "kerf_mm": kerf_mm,
            "trim_margin_mm": trim_margin_mm,
            "optimization_time_limit_sec": optimization_time_limit_sec,
            "deduct_edge_thickness": deduct_edge_thickness,
            "liner_tool_diameter_mm": liner_tool_diameter_mm,
            "handle_recess_tool_diameter_mm": handle_recess_tool_diameter_mm,
            "rear_groove_tool_diameter_mm": rear_groove_tool_diameter_mm,
        }
    )
    explicit = bool(cint(force_recalculate) or requested_settings)
    if explicit:
        from almdina_erp.almdina_erp.services.cutting_plan_command_service import (
            _assert_recalculation_state,
        )
        from almdina_erp.almdina_erp.services.plan_settings_edit_service import (
            assert_plan_settings_edit_lifecycle,
        )

        _assert_recalculation_state(order)
        if requested_settings:
            assert_plan_settings_edit_lifecycle(order)
    store = _store()
    with store.locked(order.name):
        return _enqueue_decision_locked(
            order,
            frappe.session.user,
            force_recalculate=explicit,
            requested_settings=requested_settings,
        )


def enqueue_system_plan_recalculation_after_save(order_name: str, *, reason: str) -> dict[str, Any]:
    """Server-side follow-up after save commit or rollback. Never starts from unsaved edits."""

    name = str(order_name or "").strip()
    if not name or not frappe.db.exists("Door Cutting Order", name):
        return {"queued": False, "reason": "missing_order"}
    order = frappe.get_doc("Door Cutting Order", name)
    store = _store()
    store.record_diagnostic(name, "after_save_enqueue", reason=reason)
    with store.locked(name):
        current = _reclaim_abandoned_job(name, store.get(name))
        if current is not None and current.status in {CANCELLING, RUNNING, QUEUED}:
            # The cancelled worker still owns the in-flight slot until it stops.
            pending = replace(
                current,
                pending_rerun=True,
                error="",
                requested_by=current.requested_by or frappe.session.user,
            )
            _persist(pending, notify=False)
            return {"queued": False, "reason": "waiting_for_cancel", **job_presentation(pending)}
        requested_by = (
            (current.requested_by if current else "")
            or frappe.session.user
        )
        if not cutting_plan_capability_allowed(order, Capability.RECALCULATE_PLAN):
            return {"queued": False, "reason": "no_capability", **job_presentation(current)}
        follow_settings = dict(
            (current.pending_settings or current.requested_settings or {}) if current else {}
        )
        return _enqueue_decision_locked(
            order,
            requested_by,
            force_recalculate=bool(
                follow_settings or (current.force_recalculate if current else False)
            ),
            requested_settings=follow_settings,
        )


def _finish_cancelled_job(
    name: str,
    running: JobState,
    user: str,
    *,
    stopped_at: float,
    requested_at: float | None,
) -> None:
    store = _store()
    latest = store.get(name) or running
    if int(latest.generation or 0) != int(running.generation or 0):
        return
    follow_settings = dict(latest.pending_settings or latest.requested_settings or {})
    cancelled = replace(
        latest,
        status=CANCELLED,
        pending_rerun=bool(latest.pending_rerun),
        error="",
        job_id=running.job_id,
        requested_by=running.requested_by or user,
    )
    _persist(cancelled)
    store.record_diagnostic(
        name,
        "calculation_cancelled",
        generation=running.generation,
        job_id=running.job_id,
        cancel_latency_sec=(
            round(stopped_at - requested_at, 4) if requested_at is not None else None
        ),
    )
    store.clear_cancel(name)
    store.clear_heartbeat(name)
    if store.save_in_progress(name):
        return
    try:
        order = frappe.get_doc("Door Cutting Order", name)
        still_stale = _still_stale(order)
    except Exception:
        still_stale = False
    next_action = decide_after_system_plan_recalculation_job(
        succeeded=False,
        pending_rerun=True,
        still_stale=still_stale,
        cancelled=True,
        force_recalculate=bool(follow_settings or latest.force_recalculate),
    )
    if next_action == ENQUEUE:
        follow = JobState(
            order_name=name,
            status=QUEUED,
            generation=running.generation + 1,
            pending_rerun=False,
            queued_at=str(now_datetime()),
            error="",
            job_id=_job_id(name, running.generation + 1),
            input_fingerprint="",
            requested_by=user or frappe.session.user,
            force_recalculate=bool(follow_settings),
            requested_settings=follow_settings,
            settings_fingerprint=settings_fingerprint(follow_settings),
        )
        _persist(follow)
        order = frappe.get_doc("Door Cutting Order", name)
        follow = replace(
            follow,
            input_fingerprint=_facts_for(order).input_fingerprint,
        )
        _persist(follow)
        _enqueue_worker(
            order,
            user or frappe.session.user,
            follow.generation,
            follow_settings,
        )


def run_system_plan_recalculation_job(
    order_name: str,
    requested_by: str,
    generation: int,
) -> None:
    """RQ worker: persist a fresh System plan and its operational costs."""

    name = str(order_name or "").strip()
    user = str(requested_by or "").strip()
    expected_generation = int(generation or 0)
    store = _store()
    job_id = _job_id(name, expected_generation)
    started = time.monotonic()
    with store.locked(name):
        current = store.get(name)
        if current is None or int(current.generation or 0) != expected_generation:
            return
        if current.status not in {QUEUED, RUNNING}:
            return
        if store.save_in_progress(name):
            waiting = replace(
                current,
                status=WAITING_FOR_SAVE,
                pending_rerun=True,
                error="",
                job_id=job_id,
                requested_by=user or current.requested_by,
            )
            _persist(waiting)
            return
        running = replace(
            current,
            status=RUNNING,
            generation=expected_generation,
            error="",
            job_id=job_id,
            requested_by=user or current.requested_by,
        )
        _persist(running)
        store.touch_heartbeat(name, expected_generation)

    if user:
        frappe.set_user(user)

    token = RedisCancellationToken(store, name, expected_generation, job_id)
    store.record_diagnostic(
        name,
        "calculation_started",
        generation=expected_generation,
        job_id=job_id,
        fingerprint=running.input_fingerprint,
    )

    try:
        order = frappe.get_doc("Door Cutting Order", name)
        order.check_permission("read")
        require_cutting_plan_capability(
            order,
            Capability.RECALCULATE_PLAN,
            message=_("لا تملك صلاحية إعادة حساب خطة القص لهذا الطلب."),
        )
        if not recalculation_is_allowed(order):
            raise frappe.ValidationError(
                _("لا يمكن إعادة حساب خطة القص في الحالة الحالية للطلب.")
            )
        if not has_cuttable_pieces(getattr(order, "pieces", None)):
            raise frappe.ValidationError(_("لا توجد قطع صالحة لحساب خطة القص."))

        requested_settings = dict(running.requested_settings or {})
        force_recalculate = bool(running.force_recalculate or requested_settings)
        if not force_recalculate and not _still_stale(order):
            latest = store.get(name) or running
            if int(latest.generation or 0) != expected_generation:
                return
            _persist(
                replace(
                    latest,
                    status=COMPLETED,
                    pending_rerun=False,
                    error="",
                    job_id=job_id,
                    input_fingerprint=running.input_fingerprint,
                )
            )
            return

        prepared = prepare_system_plan_recalculation(
            order,
            requested_settings or None,
            persist_settings=not bool(requested_settings),
        )
        running = replace(
            running,
            pending_rerun=running.pending_rerun,
            input_fingerprint=prepared["fingerprint"],
            requested_settings=requested_settings,
            force_recalculate=force_recalculate,
            settings_fingerprint=settings_fingerprint(requested_settings),
        )
        _persist(running, notify=False)
        _release_read_transaction()

        with cancellation_scope(token):
            check_cancelled()
            _hold_for_test(name)
            order = frappe.get_doc("Door Cutting Order", name)
            plan = frappe.get_doc("Cutting Plan", prepared["plan_name"])
            if requested_settings:
                apply_requested_plan_settings_in_memory(plan, requested_settings)
            outcome = calculate_system_plan_result(order, plan)
            check_cancelled()

        _release_read_transaction()
        if token.is_cancelled() or store.save_in_progress(name):
            raise CalculationCancelled()

        _lock_order_row(name)
        latest = store.get(name) or running
        if int(latest.generation or 0) != expected_generation:
            frappe.db.rollback()
            return
        if token.is_cancelled() or store.save_in_progress(name):
            frappe.db.rollback()
            raise CalculationCancelled()
        order = frappe.get_doc("Door Cutting Order", name)
        plan = frappe.get_doc("Cutting Plan", prepared["plan_name"])
        if str(getattr(plan, "status", "") or "") != DRAFT:
            frappe.db.rollback()
            raise CalculationCancelled()
        if not recalculation_is_allowed(order):
            frappe.db.rollback()
            raise CalculationCancelled()
        require_cutting_plan_capability(
            order,
            Capability.RECALCULATE_PLAN,
            message=_("لا تملك صلاحية إعادة حساب خطة القص لهذا الطلب."),
        )
        previous_deduct = getattr(plan, "deduct_edge_thickness", None)
        if requested_settings:
            apply_requested_plan_settings_in_memory(plan, requested_settings)
        live_fingerprint = plan_input_fingerprint(order, plan)
        if str(live_fingerprint or "") != str(prepared["fingerprint"] or ""):
            _rollback_quietly()
            raise CalculationCancelled()
        store.touch_heartbeat(name, expected_generation)
        persist_fingerprint = prepared["fingerprint"]
        if requested_settings:
            persist_requested_plan_settings(
                order,
                plan,
                requested_settings,
                previous_deduct_edge_thickness=previous_deduct,
            )
            order = frappe.get_doc("Door Cutting Order", name)
            plan = frappe.get_doc("Cutting Plan", prepared["plan_name"])
            if requested_settings:
                apply_requested_plan_settings_in_memory(plan, requested_settings)
            persist_fingerprint = plan_input_fingerprint(order, plan)
        persist_system_plan_result(
            order,
            plan,
            outcome,
            fingerprint=persist_fingerprint,
            changed_fields=prepared["changed_fields"],
        )
        latest = store.get(name) or running
        if int(latest.generation or 0) != expected_generation:
            _rollback_quietly()
            return
        if token.is_cancelled() or store.save_in_progress(name):
            _rollback_quietly()
            raise CalculationCancelled()
        frappe.db.commit()

        latest = store.get(name) or running
        if int(latest.generation or 0) != expected_generation:
            return
        pending = bool(latest.pending_rerun)
        follow_settings = dict(latest.pending_settings or {})
        order = frappe.get_doc("Door Cutting Order", name)
        plan = frappe.get_doc("Cutting Plan", prepared["plan_name"])
        next_action = decide_after_system_plan_recalculation_job(
            succeeded=True,
            pending_rerun=pending,
            still_stale=_still_stale(order),
            force_recalculate=bool(follow_settings),
        )
        store.record_diagnostic(
            name,
            "calculation_completed",
            generation=expected_generation,
            job_id=job_id,
            elapsed_sec=round(time.monotonic() - started, 4),
        )
        store.clear_heartbeat(name)
        if next_action == ENQUEUE:
            follow = JobState(
                order_name=name,
                status=QUEUED,
                generation=expected_generation + 1,
                pending_rerun=False,
                queued_at=str(now_datetime()),
                error="",
                job_id=_job_id(name, expected_generation + 1),
                input_fingerprint=_facts_for(order).input_fingerprint,
                requested_by=user or frappe.session.user,
                force_recalculate=bool(follow_settings or latest.force_recalculate),
                requested_settings=follow_settings,
                settings_fingerprint=settings_fingerprint(follow_settings),
            )
            _persist(follow)
            _enqueue_worker(
                order,
                user or frappe.session.user,
                follow.generation,
                follow_settings,
            )
            return
        _persist(
            JobState(
                order_name=name,
                status=COMPLETED,
                generation=expected_generation,
                pending_rerun=False,
                queued_at=latest.queued_at,
                error="",
                job_id=job_id,
                input_fingerprint=prepared["fingerprint"],
                requested_by=running.requested_by,
                force_recalculate=False,
                requested_settings={},
                pending_settings={},
                settings_fingerprint="",
                plan_name=str(getattr(plan, "name", "") or ""),
                plan_revision=int(getattr(plan, "revision", 0) or 0),
            )
        )
    except CalculationCancelled:
        try:
            frappe.db.rollback()
        except Exception:
            pass
        _finish_cancelled_job(
            name,
            running,
            user,
            stopped_at=time.monotonic(),
            requested_at=token.cancelled_at,
        )
    except Exception as exc:
        _rollback_quietly()
        latest = store.get(name) or running
        if int(latest.generation or 0) != expected_generation:
            return
        if token.is_cancelled() or store.save_in_progress(name):
            _finish_cancelled_job(
                name,
                running,
                user,
                stopped_at=time.monotonic(),
                requested_at=token.cancelled_at,
            )
            return
        message = str(exc)
        frappe.log_error(message, "System plan recalculation job failed")
        pending = bool(latest.pending_rerun)
        follow_settings = dict(latest.pending_settings or {})
        retry = pending
        if retry:
            try:
                order = frappe.get_doc("Door Cutting Order", name)
                retry = _still_stale(order) or bool(follow_settings)
            except Exception:
                retry = False
        next_action = decide_after_system_plan_recalculation_job(
            succeeded=False,
            pending_rerun=retry,
            still_stale=retry,
            force_recalculate=bool(follow_settings),
        )
        store.clear_heartbeat(name)
        if next_action == ENQUEUE:
            order = frappe.get_doc("Door Cutting Order", name)
            follow = JobState(
                order_name=name,
                status=QUEUED,
                generation=expected_generation + 1,
                pending_rerun=False,
                queued_at=str(now_datetime()),
                error="",
                job_id=_job_id(name, expected_generation + 1),
                input_fingerprint=_facts_for(order).input_fingerprint,
                requested_by=user or frappe.session.user,
                force_recalculate=bool(follow_settings or latest.force_recalculate),
                requested_settings=follow_settings or dict(latest.requested_settings or {}),
                settings_fingerprint=settings_fingerprint(
                    follow_settings or dict(latest.requested_settings or {})
                ),
            )
            _persist(follow)
            _enqueue_worker(
                order,
                user or frappe.session.user,
                follow.generation,
                dict(follow.requested_settings or {}),
            )
            return
        _persist(
            replace(
                latest,
                status=FAILED,
                pending_rerun=False,
                error=message,
                job_id=job_id,
            )
        )


__all__ = [
    "enqueue_system_plan_recalculation",
    "enqueue_system_plan_recalculation_after_save",
    "get_system_plan_recalculation_status",
    "overlay_background_recalculation",
    "run_system_plan_recalculation_job",
    "watch_system_plan_recalculation_job",
    "on_system_plan_recalculation_job_failure",
    "reclaim_abandoned_system_plan_recalculation_jobs",
]
