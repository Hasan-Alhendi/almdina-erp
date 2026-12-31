from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping

IDLE = "idle"
QUEUED = "queued"
RUNNING = "running"
CANCELLING = "cancelling"
CANCELLED = "cancelled"
COMPLETED = "completed"
FAILED = "failed"

ENQUEUE = "enqueue"
REUSE = "reuse"
REJECT = "reject"

IN_FLIGHT_STATUSES = frozenset({QUEUED, RUNNING, CANCELLING})
TERMINAL_STATUSES = frozenset({COMPLETED, FAILED, CANCELLED, IDLE})
ACTIVE_STATUSES = IN_FLIGHT_STATUSES

SEARCH_BATCH_LIMIT = 2
MIN_REMAINING_TTL_MARGIN_SEC = 45
MIN_JOB_TIMEOUT_SEC = 300
JOB_TIMEOUT_BUFFER_SEC = 120


def search_job_timeout_sec(search_budget_sec: float | int | None) -> int:
    """Keep the worker alive past the requested search plus validation."""

    budget = max(0.0, float(search_budget_sec or 0))
    return max(MIN_JOB_TIMEOUT_SEC, int(budget) + JOB_TIMEOUT_BUFFER_SEC)


def remaining_ttl_allows_search(
    *,
    remaining_ttl_sec: float,
    search_budget_sec: float,
    margin_sec: float = MIN_REMAINING_TTL_MARGIN_SEC,
) -> bool:
    """Refuse a search that cannot finish before the preview expires."""

    needed = max(0.0, float(search_budget_sec or 0)) + max(0.0, float(margin_sec or 0))
    return float(remaining_ttl_sec or 0) >= needed


@dataclass(frozen=True, slots=True)
class PreviewSearchJobState:
    job_id: str
    order_name: str
    user: str
    preview_id: str
    status: str
    generation: int
    search_round: int = 0
    search_budget_sec: float = 0
    input_fingerprint: str = ""
    settings_fingerprint: str = ""
    source_plan_name: str = ""
    source_plan_modified: str = ""
    source_revision: int = 0
    queued_at: str = ""
    error: str = ""
    result_preview_id: str = ""
    selected_candidate_id: str = ""

    def as_cache_value(self) -> dict[str, Any]:
        return {
            "job_id": str(self.job_id or ""),
            "order_name": str(self.order_name or ""),
            "user": str(self.user or ""),
            "preview_id": str(self.preview_id or ""),
            "status": str(self.status or IDLE),
            "generation": int(self.generation or 0),
            "search_round": int(self.search_round or 0),
            "search_budget_sec": float(self.search_budget_sec or 0),
            "input_fingerprint": str(self.input_fingerprint or ""),
            "settings_fingerprint": str(self.settings_fingerprint or ""),
            "source_plan_name": str(self.source_plan_name or ""),
            "source_plan_modified": str(self.source_plan_modified or ""),
            "source_revision": int(self.source_revision or 0),
            "queued_at": str(self.queued_at or ""),
            "error": str(self.error or ""),
            "result_preview_id": str(self.result_preview_id or ""),
            "selected_candidate_id": str(self.selected_candidate_id or ""),
        }

    @classmethod
    def from_cache_value(cls, value: Mapping[str, Any] | None) -> PreviewSearchJobState | None:
        if not value:
            return None
        order_name = str(value.get("order_name") or "").strip()
        preview_id = str(value.get("preview_id") or "").strip()
        user = str(value.get("user") or "").strip()
        if not order_name or not preview_id or not user:
            return None
        return cls(
            job_id=str(value.get("job_id") or ""),
            order_name=order_name,
            user=user,
            preview_id=preview_id,
            status=str(value.get("status") or IDLE).strip() or IDLE,
            generation=int(value.get("generation") or 0),
            search_round=int(value.get("search_round") or 0),
            search_budget_sec=float(value.get("search_budget_sec") or 0),
            input_fingerprint=str(value.get("input_fingerprint") or ""),
            settings_fingerprint=str(value.get("settings_fingerprint") or ""),
            source_plan_name=str(value.get("source_plan_name") or ""),
            source_plan_modified=str(value.get("source_plan_modified") or ""),
            source_revision=int(value.get("source_revision") or 0),
            queued_at=str(value.get("queued_at") or ""),
            error=str(value.get("error") or ""),
            result_preview_id=str(value.get("result_preview_id") or ""),
            selected_candidate_id=str(value.get("selected_candidate_id") or ""),
        )


@dataclass(frozen=True, slots=True)
class PreviewSearchEnqueueDecision:
    action: str
    reason: str
    next_generation: int = 0


def decide_enqueue_preview_search(
    *,
    search_round: int,
    remaining_ttl_sec: float,
    search_budget_sec: float,
    current: PreviewSearchJobState | None = None,
    preview_id: str = "",
) -> PreviewSearchEnqueueDecision:
    """Start, reuse, or reject one continue-search job for a trusted preview."""

    if int(search_round or 0) >= SEARCH_BATCH_LIMIT:
        return PreviewSearchEnqueueDecision(REJECT, "batch_limit")
    if not remaining_ttl_allows_search(
        remaining_ttl_sec=remaining_ttl_sec,
        search_budget_sec=search_budget_sec,
    ):
        return PreviewSearchEnqueueDecision(REJECT, "preview_expires_too_soon")

    generation = int(current.generation or 0) if current else 0
    status = str(current.status or IDLE) if current else IDLE
    current_preview = str(current.preview_id or "") if current else ""
    requested_preview = str(preview_id or "")

    if current and status in IN_FLIGHT_STATUSES:
        if current_preview and requested_preview and current_preview == requested_preview:
            return PreviewSearchEnqueueDecision(REUSE, "already_running", generation)
        return PreviewSearchEnqueueDecision(REJECT, "conflicting_search", generation)

    return PreviewSearchEnqueueDecision(ENQUEUE, "continue_search", generation + 1)


def job_presentation(state: PreviewSearchJobState | None) -> dict[str, Any]:
    """Safe client overlay: job identity and status only, never plan or cost."""

    if state is None:
        return {
            "job_id": "",
            "order_name": "",
            "preview_id": "",
            "status": IDLE,
            "generation": 0,
            "search_round": 0,
            "result_preview_id": "",
            "error": "",
        }
    status = str(state.status or IDLE)
    presented = RUNNING if status == CANCELLING else status
    return {
        "job_id": str(state.job_id or ""),
        "order_name": str(state.order_name or ""),
        "preview_id": str(state.preview_id or ""),
        "status": presented,
        "generation": int(state.generation or 0),
        "search_round": int(state.search_round or 0),
        "result_preview_id": str(state.result_preview_id or "") if status == COMPLETED else "",
        "error": str(state.error or "") if status == FAILED else "",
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
    "JOB_TIMEOUT_BUFFER_SEC",
    "MIN_JOB_TIMEOUT_SEC",
    "MIN_REMAINING_TTL_MARGIN_SEC",
    "QUEUED",
    "REJECT",
    "REUSE",
    "RUNNING",
    "SEARCH_BATCH_LIMIT",
    "TERMINAL_STATUSES",
    "PreviewSearchEnqueueDecision",
    "PreviewSearchJobState",
    "decide_enqueue_preview_search",
    "job_presentation",
    "remaining_ttl_allows_search",
    "search_job_timeout_sec",
]
