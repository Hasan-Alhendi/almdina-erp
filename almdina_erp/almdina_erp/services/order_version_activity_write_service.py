"""Capture pre-calculation order values and filter new activity Versions.

Door Cutting Order validate recalculates derived sizes, meters, prices, and
totals before Frappe writes a Version. This module snapshots the submitted
document before that calculation, then rewrites only newly created Door Cutting
Order Version payloads so stored activity keeps direct edits.
"""

from __future__ import annotations

import json
from typing import Any

import frappe

from almdina_erp.almdina_erp.application.orders.order_version_activity import (
    CHILD_DUAL_FIELDS,
    filter_direct_order_version_data,
    parse_version_data,
)

_SNAPSHOT_ATTR = "almdina_dco_activity_snapshots"
_ORDER_DOCTYPE = "Door Cutting Order"
_PIECES = "pieces"
_DUAL_CAPTURE_FIELDS = tuple(sorted(CHILD_DUAL_FIELDS))


def _snapshot_store() -> dict[str, Any]:
    store = getattr(frappe.local, _SNAPSHOT_ATTR, None)
    if not isinstance(store, dict):
        store = {}
        setattr(frappe.local, _SNAPSHOT_ATTR, store)
    return store


def _row_values(row: Any, fields: tuple[str, ...]) -> dict[str, Any]:
    return {fieldname: getattr(row, fieldname, None) for fieldname in fields}


def capture_order_activity_snapshot(doc: Any, method: str | None = None) -> None:
    """Store previous and submitted dual-field values before order calculation."""

    del method
    if not doc or str(getattr(doc, "doctype", "") or "") != _ORDER_DOCTYPE:
        return
    order_name = str(getattr(doc, "name", "") or "").strip()
    if not order_name:
        return

    previous_doc = None
    getter = getattr(doc, "get_doc_before_save", None)
    if callable(getter):
        previous_doc = getter()

    previous_rows = {
        str(getattr(row, "name", "") or ""): row
        for row in (getattr(previous_doc, "pieces", None) or [])
        if str(getattr(row, "name", "") or "")
    }
    pieces: dict[str, dict[str, dict[str, Any]]] = {}
    for row in getattr(doc, "pieces", None) or []:
        row_name = str(getattr(row, "name", "") or "").strip()
        if not row_name:
            continue
        previous_row = previous_rows.get(row_name)
        pieces[row_name] = {
            "previous": _row_values(previous_row, _DUAL_CAPTURE_FIELDS)
            if previous_row is not None
            else {},
            "submitted": _row_values(row, _DUAL_CAPTURE_FIELDS),
        }

    _snapshot_store()[order_name] = {"pieces": pieces}


def filter_door_cutting_order_version(doc: Any, method: str | None = None) -> None:
    """Rewrite a newly created Door Cutting Order Version to direct edits only."""

    del method
    if not doc or str(getattr(doc, "ref_doctype", "") or "") != _ORDER_DOCTYPE:
        return
    order_name = str(getattr(doc, "docname", "") or "").strip()
    if not order_name:
        return
    currently_saving = getattr(frappe.flags, "currently_saving", ()) or ()
    if (_ORDER_DOCTYPE, order_name) not in currently_saving:
        # Direct Version inserts and historical rows are left unchanged.
        return
    snapshot = _snapshot_store().get(order_name)
    if not snapshot:
        return

    parsed = parse_version_data(getattr(doc, "data", None))
    if not parsed:
        return
    filtered = filter_direct_order_version_data(parsed, snapshot)
    if filtered is None:
        return
    doc.data = json.dumps(filtered, ensure_ascii=False, separators=(",", ":"))
    _snapshot_store().pop(order_name, None)


__all__ = [
    "capture_order_activity_snapshot",
    "filter_door_cutting_order_version",
]
