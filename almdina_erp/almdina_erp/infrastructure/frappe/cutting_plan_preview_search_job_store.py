from __future__ import annotations

import pickle
import threading
from contextlib import contextmanager
from typing import Any, Iterator

import frappe

from almdina_erp.almdina_erp.application.cutting.plan_preview_search_job import (
    PreviewSearchJobState,
)


CACHE_PREFIX = "almdina:cutting-plan-preview-search"
JOB_PREFIX = "almdina:cutting-plan-preview-search-job"
CANCEL_PREFIX = "almdina:cutting-plan-preview-search-cancel"
LOCK_PREFIX = "almdina:cutting-plan-preview-search-lock"
HEARTBEAT_PREFIX = "almdina:cutting-plan-preview-search-heartbeat"
SAVE_PREFIX = "almdina:cutting-plan-preview-search-save"
TEST_HOLD_PREFIX = "almdina:cutting-plan-preview-search-test-hold"
DEFAULT_TTL_SECONDS = 30 * 60
HEARTBEAT_TTL_SECONDS = 20
SAVE_TTL_SECONDS = 120
REALTIME_EVENT = "almdina_cutting_plan_preview_search"


class FrappeCuttingPlanPreviewSearchJobStore:
    """Redis adapter for one in-flight continue-search job per user and order."""

    def __init__(self, *, ttl_seconds: int = DEFAULT_TTL_SECONDS) -> None:
        self.ttl_seconds = max(60, int(ttl_seconds or DEFAULT_TTL_SECONDS))
        try:
            self._db_name = str(frappe.local.conf.get("db_name") or "")
        except Exception:
            self._db_name = ""
        self._owner_thread = threading.get_ident()

    @staticmethod
    def owner_key(order_name: str, user: str) -> str:
        return f"{CACHE_PREFIX}:{str(user or '').strip()}:{str(order_name or '').strip()}"

    @staticmethod
    def job_key(job_id: str) -> str:
        return f"{JOB_PREFIX}:{str(job_id or '').strip()}"

    @staticmethod
    def cancel_key(job_id: str) -> str:
        return f"{CANCEL_PREFIX}:{str(job_id or '').strip()}"

    @staticmethod
    def lock_key(order_name: str, user: str) -> str:
        return f"{LOCK_PREFIX}:{str(user or '').strip()}:{str(order_name or '').strip()}"

    @staticmethod
    def heartbeat_key(job_id: str) -> str:
        return f"{HEARTBEAT_PREFIX}:{str(job_id or '').strip()}"

    @staticmethod
    def save_key(order_name: str) -> str:
        return f"{SAVE_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def test_hold_key(order_name: str) -> str:
        return f"{TEST_HOLD_PREFIX}:{str(order_name or '').strip()}"

    @contextmanager
    def locked(self, order_name: str, user: str) -> Iterator[None]:
        lock = frappe.cache.lock(
            self.lock_key(order_name, user),
            timeout=15,
            blocking_timeout=10,
        )
        acquired = lock.acquire()
        if not acquired:
            raise RuntimeError("Could not lock cutting plan preview search state")
        try:
            yield
        finally:
            try:
                lock.release()
            except Exception:
                pass

    def get(self, order_name: str, user: str) -> PreviewSearchJobState | None:
        raw: Any = self._raw_cache_get(self.owner_key(order_name, user))
        if not raw or not isinstance(raw, dict):
            return None
        return PreviewSearchJobState.from_cache_value(raw)

    def get_by_job_id(self, job_id: str) -> PreviewSearchJobState | None:
        raw: Any = self._raw_cache_get(self.job_key(job_id))
        if not raw or not isinstance(raw, dict):
            return None
        return PreviewSearchJobState.from_cache_value(raw)

    def put(self, state: PreviewSearchJobState) -> None:
        payload = state.as_cache_value()
        frappe.cache.set_value(
            self.owner_key(state.order_name, state.user),
            payload,
            expires_in_sec=self.ttl_seconds,
        )
        if state.job_id:
            frappe.cache.set_value(
                self.job_key(state.job_id),
                payload,
                expires_in_sec=self.ttl_seconds,
            )

    def publish(self, state: PreviewSearchJobState) -> None:
        frappe.publish_realtime(
            REALTIME_EVENT,
            {
                "job_id": state.job_id,
                "order_name": state.order_name,
                "preview_id": state.preview_id,
                "status": state.status,
                "generation": int(state.generation or 0),
                "result_preview_id": state.result_preview_id if state.status == "completed" else "",
            },
            user=state.user,
            after_commit=True,
        )

    def request_cancel(
        self,
        state: PreviewSearchJobState,
        *,
        reason: str = "save",
    ) -> dict[str, Any]:
        payload = {
            "job_id": str(state.job_id or ""),
            "order_name": str(state.order_name or ""),
            "preview_id": str(state.preview_id or ""),
            "generation": int(state.generation or 0),
            "reason": str(reason or "save"),
            "site": str(getattr(frappe.local, "site", "") or ""),
            "requested_at": str(frappe.utils.now_datetime()),
        }
        frappe.cache.set_value(
            self.cancel_key(state.job_id),
            payload,
            expires_in_sec=self.ttl_seconds,
        )
        return payload

    def cancel_request(self, job_id: str) -> dict[str, Any] | None:
        raw: Any = self._raw_cache_get(self.cancel_key(job_id))
        return raw if isinstance(raw, dict) else None

    def clear_cancel(self, job_id: str) -> None:
        frappe.cache.delete_value(self.cancel_key(job_id))

    def mark_save_in_progress(self, order_name: str) -> None:
        frappe.cache.set_value(
            self.save_key(order_name),
            {
                "order_name": str(order_name or "").strip(),
                "site": str(getattr(frappe.local, "site", "") or ""),
                "started_at": str(frappe.utils.now_datetime()),
            },
            expires_in_sec=SAVE_TTL_SECONDS,
        )

    def save_in_progress(self, order_name: str) -> bool:
        raw: Any = self._raw_cache_get(self.save_key(order_name))
        return bool(raw)

    def clear_save_in_progress(self, order_name: str) -> None:
        frappe.cache.delete_value(self.save_key(order_name))

    def is_cancelled_for(self, state: PreviewSearchJobState) -> bool:
        if self.save_in_progress(state.order_name):
            return True
        request = self.cancel_request(state.job_id)
        if request:
            requested_generation = int(request.get("generation") or 0)
            if requested_generation and requested_generation != int(state.generation or 0):
                return False
            return True
        current = self.get_by_job_id(state.job_id) or self.get(state.order_name, state.user)
        if current is None:
            return False
        if int(current.generation or 0) != int(state.generation or 0):
            return True
        return str(current.status or "") in {"cancelling", "cancelled"}

    def touch_heartbeat(self, job_id: str, generation: int) -> None:
        frappe.cache.set_value(
            self.heartbeat_key(job_id),
            {
                "job_id": str(job_id or "").strip(),
                "generation": int(generation or 0),
                "site": str(getattr(frappe.local, "site", "") or ""),
            },
            expires_in_sec=HEARTBEAT_TTL_SECONDS,
        )

    def heartbeat_alive(self, job_id: str, generation: int) -> bool:
        raw: Any = self._raw_cache_get(self.heartbeat_key(job_id))
        if not isinstance(raw, dict):
            return False
        return int(raw.get("generation") or 0) == int(generation or 0)

    def clear_heartbeat(self, job_id: str) -> None:
        frappe.cache.delete_value(self.heartbeat_key(job_id))

    def test_hold_seconds(self, order_name: str) -> float:
        if not (
            getattr(frappe.flags, "in_test", False)
            or (getattr(frappe, "conf", None) or {}).get("allow_tests")
        ):
            return 0.0
        raw = frappe.cache.get_value(self.test_hold_key(order_name))
        try:
            return max(0.0, float(raw or 0))
        except (TypeError, ValueError):
            return 0.0

    def set_test_hold(self, order_name: str, seconds: float) -> None:
        if not (
            getattr(frappe.flags, "in_test", False)
            or (getattr(frappe, "conf", None) or {}).get("allow_tests")
        ):
            return
        frappe.cache.set_value(
            self.test_hold_key(order_name),
            max(0.0, float(seconds or 0)),
            expires_in_sec=120,
        )

    def _raw_cache_get(self, key: str) -> Any:
        cache = frappe.cache
        try:
            return cache.get_value(key, use_local_cache=False)
        except Exception:
            prefix = getattr(self, "_db_name", "") or ""
            if not prefix:
                return None
            raw = cache.get(f"{prefix}|{key}".encode())
            if raw is None:
                return None
            return pickle.loads(raw)


class PreviewSearchCancellationToken:
    """Poll Redis for cooperative cancel without treating Redis as the stop itself."""

    def __init__(
        self,
        store: FrappeCuttingPlanPreviewSearchJobStore,
        state: PreviewSearchJobState,
        *,
        poll_interval_sec: float = 0.05,
    ) -> None:
        self.store = store
        self.state = state
        self.poll_interval_sec = max(0.02, float(poll_interval_sec))
        self._last_check = 0.0
        self._cached = False
        self.cancelled_at: float | None = None

    def is_cancelled(self) -> bool:
        import time

        now = time.monotonic()
        if self._cached:
            return True
        if self._last_check and (now - self._last_check) < self.poll_interval_sec:
            return False
        self._last_check = now
        cancelled = self.store.is_cancelled_for(self.state)
        try:
            self.store.touch_heartbeat(self.state.job_id, self.state.generation)
        except Exception:
            pass
        if cancelled:
            self._cached = True
            self.cancelled_at = now
        return cancelled


__all__ = [
    "CACHE_PREFIX",
    "CANCEL_PREFIX",
    "DEFAULT_TTL_SECONDS",
    "FrappeCuttingPlanPreviewSearchJobStore",
    "HEARTBEAT_PREFIX",
    "HEARTBEAT_TTL_SECONDS",
    "JOB_PREFIX",
    "LOCK_PREFIX",
    "PreviewSearchCancellationToken",
    "REALTIME_EVENT",
    "SAVE_PREFIX",
    "TEST_HOLD_PREFIX",
]
