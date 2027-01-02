from __future__ import annotations

import pickle
import threading
from contextlib import contextmanager
from typing import Any, Iterator

import frappe

from almdina_erp.almdina_erp.application.cutting.system_plan_recalculation_job import (
    JobState,
)


CACHE_PREFIX = "almdina:system-plan-recalc"
CANCEL_PREFIX = "almdina:system-plan-recalc-cancel"
SAVE_PREFIX = "almdina:system-plan-recalc-save"
LOCK_PREFIX = "almdina:system-plan-recalc-lock"
DIAG_PREFIX = "almdina:system-plan-recalc-diag"
TEST_HOLD_PREFIX = "almdina:system-plan-recalc-test-hold"
HEARTBEAT_PREFIX = "almdina:system-plan-recalc-heartbeat"
ACTIVE_INDEX_KEY = "almdina:system-plan-recalc-active"
ACTIVE_INDEX_STATUSES = frozenset({"queued", "running", "cancelling", "waiting_for_save"})
DEFAULT_TTL_SECONDS = 30 * 60
SAVE_TTL_SECONDS = 120
HEARTBEAT_TTL_SECONDS = 20
REALTIME_EVENT = "almdina_system_plan_recalculation"


class FrappeSystemPlanRecalculationJobStore:
    """Redis/cache adapter for one in-flight System plan recalculation per order."""

    def __init__(self, *, ttl_seconds: int = DEFAULT_TTL_SECONDS) -> None:
        self.ttl_seconds = max(60, int(ttl_seconds or DEFAULT_TTL_SECONDS))
        try:
            self._db_name = str(frappe.local.conf.get("db_name") or "")
        except Exception:
            self._db_name = ""
        self._owner_thread = threading.get_ident()

    @staticmethod
    def key(order_name: str) -> str:
        return f"{CACHE_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def cancel_key(order_name: str) -> str:
        return f"{CANCEL_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def save_key(order_name: str) -> str:
        return f"{SAVE_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def lock_key(order_name: str) -> str:
        return f"{LOCK_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def diag_key(order_name: str) -> str:
        return f"{DIAG_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def test_hold_key(order_name: str) -> str:
        return f"{TEST_HOLD_PREFIX}:{str(order_name or '').strip()}"

    @staticmethod
    def heartbeat_key(order_name: str) -> str:
        return f"{HEARTBEAT_PREFIX}:{str(order_name or '').strip()}"

    @contextmanager
    def locked(self, order_name: str) -> Iterator[None]:
        name = str(order_name or "").strip()
        lock = frappe.cache.lock(self.lock_key(name), timeout=15, blocking_timeout=10)
        acquired = lock.acquire()
        if not acquired:
            raise RuntimeError("Could not lock system plan recalculation state")
        try:
            yield
        finally:
            try:
                lock.release()
            except Exception:
                pass

    def get(self, order_name: str) -> JobState | None:
        name = str(order_name or "").strip()
        if not name:
            return None
        raw: Any = self._raw_cache_get(self.key(name))
        if not raw or not isinstance(raw, dict):
            return None
        return JobState.from_cache_value(raw)

    def put(self, state: JobState) -> None:
        frappe.cache.set_value(
            self.key(state.order_name),
            state.as_cache_value(),
            expires_in_sec=self.ttl_seconds,
        )
        self._sync_active_index(state)

    def _active_index(self) -> dict[str, int]:
        raw: Any = self._raw_cache_get(ACTIVE_INDEX_KEY)
        if not isinstance(raw, dict):
            return {}
        index: dict[str, int] = {}
        for order_name, generation in raw.items():
            name = str(order_name or "").strip()
            if not name:
                continue
            try:
                index[name] = int(generation or 0)
            except (TypeError, ValueError):
                continue
        return index

    def _sync_active_index(self, state: JobState) -> None:
        name = str(state.order_name or "").strip()
        if not name:
            return
        index = self._active_index()
        if str(state.status or "") in ACTIVE_INDEX_STATUSES:
            index[name] = int(state.generation or 0)
        else:
            index.pop(name, None)
        frappe.cache.set_value(
            ACTIVE_INDEX_KEY,
            index,
            expires_in_sec=self.ttl_seconds,
        )

    def list_active_orders(self) -> tuple[str, ...]:
        return tuple(self._active_index())

    def publish(self, state: JobState) -> None:
        frappe.publish_realtime(
            REALTIME_EVENT,
            {
                "order_name": state.order_name,
                "status": state.status,
                "generation": int(state.generation or 0),
                "job_id": str(state.job_id or ""),
                "plan_name": str(state.plan_name or ""),
                "plan_revision": int(state.plan_revision or 0),
            },
            doctype="Door Cutting Order",
            docname=state.order_name,
            after_commit=True,
        )

    def request_cancel(
        self,
        order_name: str,
        *,
        generation: int,
        job_id: str = "",
        fingerprint: str = "",
        reason: str = "save",
    ) -> dict[str, Any]:
        payload = {
            "order_name": str(order_name or "").strip(),
            "generation": int(generation or 0),
            "job_id": str(job_id or ""),
            "input_fingerprint": str(fingerprint or ""),
            "reason": str(reason or "save"),
            "site": str(getattr(frappe.local, "site", "") or ""),
            "requested_at": str(frappe.utils.now_datetime()),
        }
        frappe.cache.set_value(
            self.cancel_key(order_name),
            payload,
            expires_in_sec=self.ttl_seconds,
        )
        return payload

    def cancel_request(self, order_name: str) -> dict[str, Any] | None:
        raw: Any = self._raw_cache_get(self.cancel_key(order_name))
        return raw if isinstance(raw, dict) else None

    def clear_cancel(self, order_name: str) -> None:
        frappe.cache.delete_value(self.cancel_key(order_name))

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

    def _raw_cache_get(self, key: str) -> Any:
        """Read Redis without requiring Frappe thread-local state.

        CP-SAT cancellation watchers run off the request/job thread, where
        ``frappe.local`` is unavailable. The Redis key prefix is captured on
        the owner thread when the store is constructed.
        """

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

    def save_in_progress(self, order_name: str) -> bool:
        raw: Any = self._raw_cache_get(self.save_key(order_name))
        return bool(raw)

    def clear_save_in_progress(self, order_name: str) -> None:
        frappe.cache.delete_value(self.save_key(order_name))

    def is_cancelled_for(
        self,
        order_name: str,
        *,
        generation: int,
        job_id: str = "",
    ) -> bool:
        if self.save_in_progress(order_name):
            return True
        request = self.cancel_request(order_name)
        if not request:
            current = self.get(order_name)
            if current is None:
                return False
            if int(current.generation or 0) != int(generation or 0):
                return True
            return str(current.status or "") in {"cancelling", "cancelled"}
        requested_generation = int(request.get("generation") or 0)
        if requested_generation and requested_generation != int(generation or 0):
            return False
        requested_job = str(request.get("job_id") or "")
        if requested_job and job_id and requested_job != str(job_id):
            return False
        return True

    def diagnostics_enabled(self) -> bool:
        conf = getattr(frappe, "conf", None) or {}
        return bool(
            conf.get("almdina_plan_recalc_diagnostics")
            or frappe.cache.get_value("almdina:system-plan-recalc-diag-enabled")
        )

    def record_diagnostic(self, order_name: str, event: str, **fields: Any) -> None:
        if not self.diagnostics_enabled():
            return
        safe = {
            "event": str(event or ""),
            "order_name": str(order_name or ""),
            "site": str(getattr(frappe.local, "site", "") or ""),
        }
        for key, value in fields.items():
            if key in {
                "customer",
                "customer_name",
                "pieces",
                "payload",
                "snapshot",
                "doc",
            }:
                continue
            safe[str(key)] = value
        current = frappe.cache.get_value(self.diag_key(order_name))
        rows = list(current) if isinstance(current, list) else []
        rows.append(safe)
        frappe.cache.set_value(
            self.diag_key(order_name),
            rows[-80:],
            expires_in_sec=self.ttl_seconds,
        )
        frappe.logger("almdina_plan_recalc").info(safe)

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

    def touch_heartbeat(self, order_name: str, generation: int) -> None:
        frappe.cache.set_value(
            self.heartbeat_key(order_name),
            {
                "order_name": str(order_name or "").strip(),
                "generation": int(generation or 0),
                "site": str(getattr(frappe.local, "site", "") or ""),
            },
            expires_in_sec=HEARTBEAT_TTL_SECONDS,
        )

    def heartbeat_alive(self, order_name: str, generation: int) -> bool:
        raw: Any = self._raw_cache_get(self.heartbeat_key(order_name))
        if not isinstance(raw, dict):
            return False
        return int(raw.get("generation") or 0) == int(generation or 0)

    def clear_heartbeat(self, order_name: str) -> None:
        frappe.cache.delete_value(self.heartbeat_key(order_name))


class SavePriorityCancellationToken:
    """Cancel a synchronous calculation when the same order starts saving."""

    def __init__(
        self,
        store: FrappeSystemPlanRecalculationJobStore,
        order_name: str,
        *,
        poll_interval_sec: float = 0.05,
    ) -> None:
        self.store = store
        self.order_name = str(order_name or "").strip()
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
        cancelled = self.store.save_in_progress(self.order_name)
        if cancelled:
            self._cached = True
            self.cancelled_at = now
        return cancelled


class RedisCancellationToken:
    """Poll Redis for a cooperative cancel request without treating Redis as the stop itself."""

    def __init__(
        self,
        store: FrappeSystemPlanRecalculationJobStore,
        order_name: str,
        generation: int,
        job_id: str = "",
        *,
        poll_interval_sec: float = 0.05,
    ) -> None:
        self.store = store
        self.order_name = str(order_name or "").strip()
        self.generation = int(generation or 0)
        self.job_id = str(job_id or "")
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
        cancelled = self.store.is_cancelled_for(
            self.order_name,
            generation=self.generation,
            job_id=self.job_id,
        )
        try:
            self.store.touch_heartbeat(self.order_name, self.generation)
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
    "DIAG_PREFIX",
    "FrappeSystemPlanRecalculationJobStore",
    "ACTIVE_INDEX_KEY",
    "HEARTBEAT_PREFIX",
    "HEARTBEAT_TTL_SECONDS",
    "LOCK_PREFIX",
    "REALTIME_EVENT",
    "RedisCancellationToken",
    "SavePriorityCancellationToken",
    "SAVE_PREFIX",
    "TEST_HOLD_PREFIX",
]
