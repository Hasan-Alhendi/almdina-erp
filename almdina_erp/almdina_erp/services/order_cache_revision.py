"""Monotonic official-cache revision for Door Cutting Order aggregates."""

from __future__ import annotations

from typing import Any

import frappe


DOCTYPE = "Door Cutting Order"


def bump_order_cache_revision(order_name: str | Any) -> int:
    """Atomically advance the revision in the caller's current transaction.

    The SQL UPDATE takes the row lock and therefore composes with other writes
    and with rollback.  There is deliberately no commit here: the mutation is
    part of the business operation that caused the cache invalidation.
    """

    name = str(order_name or "").strip()
    if not name:
        return 0
    frappe.db.sql(
        """
        UPDATE `tabDoor Cutting Order`
           SET cache_revision = COALESCE(cache_revision, 0) + 1
         WHERE name = %s
        """,
        (name,),
    )
    revision = int(frappe.db.get_value(DOCTYPE, name, "cache_revision") or 0)
    frappe.clear_document_cache(DOCTYPE, name)
    return revision


def preserve_order_cache_revision(order) -> None:
    """Lock and preserve the authoritative revision before a document update."""
    if not order.is_new() and order.name:
        rows = frappe.db.sql(
            """
            SELECT cache_revision
              FROM `tabDoor Cutting Order`
             WHERE name = %s
             FOR UPDATE
            """,
            (order.name,),
            as_dict=True,
        )
        if rows:
            order.cache_revision = int(rows[0].get("cache_revision") or 0)


__all__ = ["bump_order_cache_revision", "preserve_order_cache_revision"]
