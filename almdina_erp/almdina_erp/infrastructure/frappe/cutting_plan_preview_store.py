from __future__ import annotations

from typing import Any

import frappe

from almdina_erp.almdina_erp.application.cutting.plan_preview_session import (
    CuttingPlanPreviewSession,
)


DEFAULT_PREVIEW_TTL_SECONDS = 15 * 60
_CACHE_PREFIX = "almdina:cutting-plan-preview"
_OWNER_PREFIX = "almdina:cutting-plan-preview-owner"


class FrappeCuttingPlanPreviewStore:
    """Short-lived persistence adapter for trusted optimizer previews.

    Preview sessions deliberately live outside MariaDB: they are disposable UI
    experiments, not Cutting Plan revisions. A successful or rejected commit
    consumes the token, making it single-use and preventing replay.
    """

    def __init__(self, *, ttl_seconds: int = DEFAULT_PREVIEW_TTL_SECONDS):
        self.ttl_seconds = max(60, int(ttl_seconds or DEFAULT_PREVIEW_TTL_SECONDS))

    @staticmethod
    def _key(preview_id: str) -> str:
        return f"{_CACHE_PREFIX}:{str(preview_id or '').strip()}"

    @staticmethod
    def _owner_key(user: str, order_name: str) -> str:
        return f"{_OWNER_PREFIX}:{str(user or '').strip()}:{str(order_name or '').strip()}"

    def put(self, session: CuttingPlanPreviewSession, *, update_owner: bool = True) -> None:
        frappe.cache.set_value(
            self._key(session.preview_id),
            session.as_cache_value(),
            expires_in_sec=self.ttl_seconds,
        )
        if update_owner:
            self.bind_owner(session.user, session.order_name, session.preview_id)

    def bind_owner(self, user: str, order_name: str, preview_id: str) -> None:
        frappe.cache.set_value(
            self._owner_key(user, order_name),
            str(preview_id or "").strip(),
            expires_in_sec=self.ttl_seconds,
        )

    def owner_preview_id(self, user: str, order_name: str) -> str:
        raw: Any = frappe.cache.get_value(self._owner_key(user, order_name))
        return str(raw or "").strip()

    def get(self, preview_id: str) -> CuttingPlanPreviewSession | None:
        raw: Any = frappe.cache.get_value(self._key(preview_id))
        if not raw or not isinstance(raw, dict):
            return None
        return CuttingPlanPreviewSession.from_cache_value(raw)

    def consume(self, preview_id: str) -> CuttingPlanPreviewSession | None:
        key = self._key(preview_id)
        raw: Any = frappe.cache.get_value(key)
        # Delete before committing. Even a stale or rejected token must not be
        # replayable; the operator can always generate a fresh preview.
        frappe.cache.delete_value(key)
        if not raw or not isinstance(raw, dict):
            return None
        session = CuttingPlanPreviewSession.from_cache_value(raw)
        self._clear_owner_if_matches(session)
        return session

    def discard(self, preview_id: str) -> None:
        session = self.get(preview_id)
        frappe.cache.delete_value(self._key(preview_id))
        if session:
            self._clear_owner_if_matches(session)

    def _clear_owner_if_matches(self, session: CuttingPlanPreviewSession) -> None:
        owner_key = self._owner_key(session.user, session.order_name)
        current = str(frappe.cache.get_value(owner_key) or "").strip()
        if current == str(session.preview_id or "").strip():
            frappe.cache.delete_value(owner_key)


__all__ = [
    "DEFAULT_PREVIEW_TTL_SECONDS",
    "FrappeCuttingPlanPreviewStore",
]
