"""Persistence for the internal Cutting Plan lifecycle audit."""
from __future__ import annotations

from typing import Any

import frappe


def insert_auto_invalidation_version(plan_name: str, data: dict[str, Any]) -> str:
    """Persist the caller's cancellation audit in its existing transaction.

    This adapter is not an RPC and does not write the Cutting Plan itself.
    Only the internal, order-scoped invalidation service calls it.
    """
    from frappe.core.doctype.version.version import Version

    Version.set_impersonator(data)
    version = frappe.new_doc("Version")
    version.ref_doctype = "Cutting Plan"
    version.docname = plan_name
    version.data = frappe.as_json(data, indent=None, separators=(",", ":"))
    version.insert(ignore_permissions=True)
    return str(version.name)
