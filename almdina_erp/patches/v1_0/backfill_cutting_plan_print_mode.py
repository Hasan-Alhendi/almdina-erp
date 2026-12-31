from __future__ import annotations

import frappe

from almdina_erp.almdina_erp.domain.printing.cutting_plan_print_mode import (
    DEFAULT_CUTTING_PLAN_PRINT_MODE,
    VALID_CUTTING_PLAN_PRINT_MODES,
)


def execute() -> None:
    """Give existing factories the historical uncolored print default.

    A second migrate changes nothing. Valid stored values stay as they are.
    """

    if not frappe.db.exists("DocType", "Almdina ERP Settings"):
        return
    current = str(
        frappe.db.get_single_value(
            "Almdina ERP Settings",
            "default_cutting_plan_print_mode",
        )
        or ""
    ).strip().lower()
    if current in VALID_CUTTING_PLAN_PRINT_MODES:
        return
    frappe.db.set_single_value(
        "Almdina ERP Settings",
        "default_cutting_plan_print_mode",
        DEFAULT_CUTTING_PLAN_PRINT_MODE,
    )
