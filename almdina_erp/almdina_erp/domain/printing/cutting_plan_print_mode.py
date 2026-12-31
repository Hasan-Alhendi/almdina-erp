"""Factory cutting-plan print mode preference."""

from __future__ import annotations

PRINT_MODE_COLORED = "colored"
PRINT_MODE_PLAIN = "plain"
DEFAULT_CUTTING_PLAN_PRINT_MODE = PRINT_MODE_PLAIN
VALID_CUTTING_PLAN_PRINT_MODES = frozenset({PRINT_MODE_COLORED, PRINT_MODE_PLAIN})
CUTTING_PLAN_PRINT_MODE_FIELD = "default_cutting_plan_print_mode"


def normalize_cutting_plan_print_mode(value: object) -> str:
    """Return a safe stored/read mode. Missing or invalid values become plain."""

    mode = str(value or "").strip().lower()
    if mode in VALID_CUTTING_PLAN_PRINT_MODES:
        return mode
    return DEFAULT_CUTTING_PLAN_PRINT_MODE


def require_cutting_plan_print_mode(value: object) -> str:
    """Accept only the two allowed modes when saving factory settings."""

    mode = str(value or "").strip().lower()
    if mode not in VALID_CUTTING_PLAN_PRINT_MODES:
        raise ValueError("Cutting plan print mode must be colored or plain.")
    return mode


def resolve_cutting_plan_print_mode(
    explicit_mode: object = None,
    factory_preference: object = None,
) -> str:
    """Explicit one-off choice wins, then the factory preference, then plain."""

    explicit = str(explicit_mode or "").strip().lower()
    if explicit in VALID_CUTTING_PLAN_PRINT_MODES:
        return explicit
    return normalize_cutting_plan_print_mode(factory_preference)
