"""Mark operational files that already exist as initialized.

A sheet created after this patch keeps the default flag, so opening it can
still receive the factory operation defaults once. Running the patch again
does not mark those later sheets.

``Almdina ERP Settings`` is a Single DocType. Its values live in ``tabSingles``
and it has no table, so column checks against that DocType raise
``ProgrammingError``. Field presence comes from DocType meta. The completion
flag is written only after every selected file has been marked.
"""

from __future__ import annotations

import frappe
from frappe.utils import cint


_SETTINGS = "Almdina ERP Settings"
_FLAG = "cnc_operation_defaults_backfill_done"
_FILE = "CNC Operational File"
_COLUMN = "operation_defaults_initialized"


class OperationDefaultsBackfillError(RuntimeError):
    """The backfill cannot be recorded as finished."""


def execute() -> None:
    _require_schema()
    if _flag_is_set():
        return
    targets = _pending_names()
    if targets:
        _mark(targets)
        if set(_marked_names(targets)) != set(targets):
            raise OperationDefaultsBackfillError(
                "Existing operational files were not all marked initialized"
            )
    _set_flag()


def _require_schema() -> None:
    if not frappe.db.table_exists(_FILE):
        raise OperationDefaultsBackfillError(f"{_FILE} is not available for backfill")
    if not frappe.db.has_column(_FILE, _COLUMN):
        raise OperationDefaultsBackfillError(f"{_FILE}.{_COLUMN} is not available for backfill")
    if not frappe.get_meta(_SETTINGS, cached=False).has_field(_FLAG):
        raise OperationDefaultsBackfillError(f"{_SETTINGS}.{_FLAG} is not available for backfill")


def _flag_is_set() -> bool:
    return bool(cint(frappe.db.get_single_value(_SETTINGS, _FLAG, cache=False)))


def _pending_names() -> list[str]:
    return list(
        frappe.db.sql(
            f"""
            select name
              from `tab{_FILE}`
             where ifnull({_COLUMN}, 0) = 0
            """,
            pluck=True,
        )
    )


def _mark(names: list[str]) -> None:
    frappe.db.sql(
        f"""
        update `tab{_FILE}`
           set {_COLUMN} = 1
         where name in %(names)s
           and ifnull({_COLUMN}, 0) = 0
        """,
        {"names": names},
    )


def _marked_names(names: list[str]) -> list[str]:
    return list(
        frappe.db.sql(
            f"""
            select name
              from `tab{_FILE}`
             where name in %(names)s
               and ifnull({_COLUMN}, 0) = 1
            """,
            {"names": names},
            pluck=True,
        )
    )


def _set_flag() -> None:
    frappe.db.set_single_value(_SETTINGS, _FLAG, 1, update_modified=False)
    frappe.clear_document_cache(_SETTINGS, _SETTINGS)
    cache = getattr(frappe.db, "value_cache", None)
    if isinstance(cache, dict):
        cache.pop(_SETTINGS, None)
