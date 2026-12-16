"""Monotonic official-cache revision for Door Cutting Order aggregates."""

from __future__ import annotations

from typing import Any

import frappe


DOCTYPE = "Door Cutting Order"


def bump_order_cache_revision(order_name: str | Any) -> int:
    """Advance the cache revision without changing Frappe's ``modified`` value."""

    name = str(order_name or "").strip()
    if not name:
        return 0
    current = int(frappe.db.get_value(DOCTYPE, name, "cache_revision") or 0)
    revision = current + 1
    frappe.db.set_value(DOCTYPE, name, "cache_revision", revision, update_modified=False)
    frappe.clear_document_cache(DOCTYPE, name)
    return revision


__all__ = ["bump_order_cache_revision"]
