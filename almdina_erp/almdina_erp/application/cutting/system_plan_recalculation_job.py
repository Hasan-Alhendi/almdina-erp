from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any, Mapping

IDLE = "idle"
QUEUED = "queued"
RUNNING = "running"
CANCELLING = "cancelling"
CANCELLED = "cancelled"
WAITING_FOR_SAVE = "waiting_for_save"
COMPLETED = "completed"
FAILED = "failed"

ENQUEUE = "enqueue"
MARK_PENDING_RERUN = "mark_pending_rerun"
WAIT_FOR_SAVE = "wait_for_save"
SKIP = "skip"

ACTIVE_STATUSES = frozenset({QUEUED, RUNNING, CANCELLING, WAITING_FOR_SAVE})
TERMINAL_STATUSES = frozenset({COMPLETED, FAILED, CANCELLED, IDLE})
IN_FLIGHT_STATUSES = frozenset({QUEUED, RUNNING, CANCELLING})


def _row_value(row: Any, fieldname: str) -> Any:
    if isinstance(row, Mapping):
        return row.get(fieldname)
    return getattr(row, fieldname, None)


def has_cuttable_pieces(rows: list[Any] | tuple[Any, ...] | None) -> bool:
    """True when at least one persisted piece can enter the optimizer."""

    for row in rows or ():
        try:
            qty = float(_row_value(row, "qty") or 0)
            width = float(_row_value(row, "width_cm") or 0)
            length = float(_row_value(row, "length_cm") or 0)
        except (TypeError, ValueError):
            continue
        if qty > 0 and width > 0 and length > 0:
            return True
    return False


def _settings_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, Mapping):
        return {str(key): value[key] for key in value}
    return {}


def settings_fingerprint(settings: Mapping[str, Any] | None) -> str:
    payload = {
        str(key): settings[key]
        for key in sorted((settings or {}), key=lambda item: str(item))
    }
    return json.dumps(payload, sort_keys=True, default=str, separators=(",", ":"))


def system_draft_is_stale(
    *,
    has_system_draft: bool,
    needs_recalculation: bool,
    stored_fingerprint: str | None,
    expected_fingerprint: str | None,
) -> bool:
    """Decide whether an existing System draft no longer matches order inputs."""

    if not has_system_draft:
        return False
    if needs_recalculation:
        return True
    stored = str(stored_fingerprint or "").strip()
    expected = str(expected_fingerprint or "").strip()
    if stored and stored == expected:
        return False
    return True


@dataclass(frozen=True, slots=True)
class RecalculationFacts:
    has_recalculate_capability: bool
    lifecycle_allows: bool
    has_cuttable_pieces: bool
    has_system_draft: bool
    system_draft_is_stale: bool
    save_in_progress: bool = False
    input_fingerprint: str = ""
    force_recalculate: bool = False
    settings_fingerprint: str = ""


@dataclass(frozen=True, slots=True)
class JobState:
    order_name: str
    status: str
    generation: int
    pending_rerun: bool = False
    queued_at: str = ""
    error: str = ""
    job_id: str = ""
    input_fingerprint: str = ""
    requested_by: str = ""
    force_recalculate: bool = False
    requested_settings: dict[str, Any] = field(default_factory=dict)
    pending_settings: dict[str, Any] = field(default_factory=dict)
    settings_fingerprint: str = ""
    plan_name: str = ""
    plan_revision: int = 0

    def as_cache_value(self) -> dict[str, Any]:
        return {
            "order_name": self.order_name,
            "status": self.status,
            "generation": int(self.generation or 0),
            "pending_rerun": bool(self.pending_rerun),
            "queued_at": str(self.queued_at or ""),
            "error": str(self.error or ""),
            "job_id": str(self.job_id or ""),
            "input_fingerprint": str(self.input_fingerprint or ""),
            "requested_by": str(self.requested_by or ""),
            "force_recalculate": bool(self.force_recalculate),
            "requested_settings": dict(self.requested_settings or {}),
            "pending_settings": dict(self.pending_settings or {}),
            "settings_fingerprint": str(self.settings_fingerprint or ""),
            "plan_name": str(self.plan_name or ""),
            "plan_revision": int(self.plan_revision or 0),
        }

    @classmethod
    def from_cache_value(cls, value: Mapping[str, Any] | None) -> JobState | None:
        if not value:
            return None
        order_name = str(value.get("order_name") or "").strip()
        status = str(value.get("status") or IDLE).strip() or IDLE
        if not order_name:
            return None
        return cls(
            order_name=order_name,
            status=status,
            generation=int(value.get("generation") or 0),
            pending_rerun=bool(value.get("pending_rerun")),
            queued_at=str(value.get("queued_at") or ""),
            error=str(value.get("error") or ""),
            job_id=str(value.get("job_id") or ""),
            input_fingerprint=str(value.get("input_fingerprint") or ""),
            requested_by=str(value.get("requested_by") or ""),
            force_recalculate=bool(value.get("force_recalculate")),
            requested_settings=_settings_dict(value.get("requested_settings")),
            pending_settings=_settings_dict(value.get("pending_settings")),
            settings_fingerprint=str(value.get("settings_fingerprint") or ""),
            plan_name=str(value.get("plan_name") or ""),
            plan_revision=int(value.get("plan_revision") or 0),
        )


@dataclass(frozen=True, slots=True)
class EnqueueDecision:
    action: str
    reason: str
    next_generation: int = 0


def decide_enqueue_system_plan_recalculation(
    facts: RecalculationFacts,
    current: JobState | None = None,
) -> EnqueueDecision:
    """Decide whether Save should start, coalesce, wait, or skip a background recalc."""

    if not facts.has_recalculate_capability:
        return EnqueueDecision(SKIP, "no_capability")
    if not facts.lifecycle_allows:
        return EnqueueDecision(SKIP, "lifecycle_blocked")
    if not facts.has_cuttable_pieces:
        return EnqueueDecision(SKIP, "no_pieces")

    needs_work = (
        facts.force_recalculate
        or (not facts.has_system_draft)
        or facts.system_draft_is_stale
    )
    if not needs_work:
        return EnqueueDecision(SKIP, "fresh")

    generation = int(current.generation or 0) if current else 0
    current_status = str(current.status or IDLE) if current else IDLE
    current_fingerprint = str(current.input_fingerprint or "") if current else ""
    requested_fingerprint = str(facts.input_fingerprint or "")
    current_settings = str(current.settings_fingerprint or "") if current else ""
    requested_settings = str(facts.settings_fingerprint or "")

    if facts.save_in_progress:
        return EnqueueDecision(WAIT_FOR_SAVE, "save_in_progress", generation)

    if current_status in IN_FLIGHT_STATUSES:
        same_settings = (
            not requested_settings
            or not current_settings
            or requested_settings == current_settings
        )
        if (
            facts.force_recalculate
            and same_settings
            and current_status != CANCELLING
        ):
            return EnqueueDecision(SKIP, "already_active_same_request", generation)
        if (
            requested_fingerprint
            and current_fingerprint
            and requested_fingerprint == current_fingerprint
            and same_settings
            and current_status != CANCELLING
        ):
            return EnqueueDecision(MARK_PENDING_RERUN, "same_fingerprint", generation)
        return EnqueueDecision(MARK_PENDING_RERUN, "already_active", generation)

    if current_status == WAITING_FOR_SAVE:
        if facts.force_recalculate:
            reason = "explicit_recalculate"
        elif facts.has_system_draft:
            reason = "stale"
        else:
            reason = "missing_system_draft"
        return EnqueueDecision(ENQUEUE, reason, generation + 1)

    if facts.force_recalculate:
        reason = "explicit_recalculate"
    elif facts.has_system_draft:
        reason = "stale"
    else:
        reason = "missing_system_draft"
    return EnqueueDecision(ENQUEUE, reason, generation + 1)


def decide_after_system_plan_recalculation_job(
    *,
    succeeded: bool,
    pending_rerun: bool,
    still_stale: bool,
    cancelled: bool = False,
    force_recalculate: bool = False,
) -> str:
    """Choose the next job status after one optimizer run finishes or stops."""

    needs_follow_up = pending_rerun and (still_stale or force_recalculate)
    if cancelled:
        if needs_follow_up:
            return ENQUEUE
        return CANCELLED
    if needs_follow_up:
        return ENQUEUE
    if succeeded:
        return COMPLETED
    return FAILED


def job_presentation(state: JobState | None) -> dict[str, Any]:
    """Safe workspace overlay: progress only, never cost scalars."""

    if state is None:
        return {
            "status": IDLE,
            "generation": 0,
            "pending_rerun": False,
            "error": "",
        }
    status = str(state.status or IDLE)
    error = str(state.error or "") if status == FAILED else ""
    presented = IDLE if status == CANCELLED else status
    if presented == CANCELLING:
        presented = RUNNING
    if presented == WAITING_FOR_SAVE:
        presented = QUEUED
    return {
        "status": presented,
        "generation": int(state.generation or 0),
        "pending_rerun": bool(state.pending_rerun),
        "error": error,
        "job_id": str(state.job_id or ""),
        "plan_name": str(state.plan_name or ""),
        "plan_revision": int(state.plan_revision or 0),
        "force_recalculate": bool(state.force_recalculate),
    }


__all__ = [
    "ACTIVE_STATUSES",
    "CANCELLED",
    "CANCELLING",
    "COMPLETED",
    "ENQUEUE",
    "FAILED",
    "IDLE",
    "IN_FLIGHT_STATUSES",
    "MARK_PENDING_RERUN",
    "QUEUED",
    "RUNNING",
    "SKIP",
    "TERMINAL_STATUSES",
    "WAITING_FOR_SAVE",
    "WAIT_FOR_SAVE",
    "EnqueueDecision",
    "JobState",
    "RecalculationFacts",
    "decide_after_system_plan_recalculation_job",
    "decide_enqueue_system_plan_recalculation",
    "has_cuttable_pieces",
    "job_presentation",
    "settings_fingerprint",
    "system_draft_is_stale",
]
