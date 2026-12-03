"""Batch resolve User.full_name labels for activity / system Comment presentation.

Read-only. Never grants access by itself — callers must already be authorized to
see the related Door Cutting Order events. Returns only ``{user_id: label}``.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

import frappe
from frappe import _

from almdina_erp.almdina_erp.application.orders.user_display_names import (
    choose_user_display_name,
    collect_unique_user_ids,
    looks_like_email as looks_like_email,
)


def unknown_user_label() -> str:
    return _("Unknown user")


def resolve_user_display_names(user_ids: Iterable[Any] | None) -> dict[str, str]:
    """Map User.name → display label for the given identities only."""

    ids = collect_unique_user_ids(user_ids or [])
    if not ids:
        return {}

    rows = frappe.get_all(
        "User",
        filters={"name": ["in", ids]},
        fields=["name", "full_name"],
    )
    by_name = {
        str(row.name): str(row.full_name or "").strip()
        for row in rows
        if row and row.name
    }
    unknown = unknown_user_label()
    return {
        uid: choose_user_display_name(uid, by_name.get(uid), unknown=unknown)
        for uid in ids
    }


def actor_display_name(user_id: str | None = None) -> str:
    """Display label for the acting user (default: session user)."""

    uid = str(user_id or frappe.session.user or "").strip()
    if not uid:
        return unknown_user_label()
    return resolve_user_display_names([uid]).get(uid) or unknown_user_label()


def user_ids_from_activity_events(events: list[dict[str, Any]] | None) -> list[str]:
    """Collect actor-like fields from sanitized activity payloads."""

    ids: list[str] = []
    for event in events or []:
        if not isinstance(event, dict):
            continue
        ids.append(str(event.get("owner") or ""))
        ids.append(str(event.get("approved_by") or ""))
        details = event.get("details")
        if isinstance(details, dict):
            for key in (
                "assignee",
                "assigned_to",
                "previous_assignee",
                "reassigned_by",
            ):
                ids.append(str(details.get(key) or ""))
    return collect_unique_user_ids(ids)


def attach_user_labels(
    payload: dict[str, Any],
    events: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Add ``user_labels`` for users referenced by the returned events only."""

    source_events = events if events is not None else payload.get("events")
    if not isinstance(source_events, list):
        source_events = []
    payload["user_labels"] = resolve_user_display_names(
        user_ids_from_activity_events(source_events)
    )
    return payload


__all__ = [
    "actor_display_name",
    "attach_user_labels",
    "looks_like_email",
    "resolve_user_display_names",
    "unknown_user_label",
    "user_ids_from_activity_events",
]
