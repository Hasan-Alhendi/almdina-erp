"""Approved cutter-center geometry stored with one cutting-plan snapshot.

The coordinate system is ``usable_sheet_mm``: origin at the usable sheet's
top-left, x to the right, y downward, millimetres. CNC applies the existing
sheet-frame transform. DXF export applies the existing placement transform.
Neither transform offsets the cutter center again.

This module does not generate offsets and does not import Frappe.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from typing import Any


APPROVED_CUT_PATHS_KEY = "approved_cut_paths"
SCHEMA_VERSION = 1
COORDINATE_SYSTEM = "usable_sheet_mm"
UNITS = "mm"
DISPOSITION_SEALED = "sealed"
DISPOSITION_LEGACY = "legacy_unverified"
DISPOSITION_UNVERIFIED = "unverified"
_SEALED_DISPOSITIONS = frozenset({DISPOSITION_SEALED, DISPOSITION_LEGACY, DISPOSITION_UNVERIFIED})


class ApprovedCutPathsError(ValueError):
    """The approved cut-path document cannot be sealed or consumed."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _round_number(value: Any) -> Any:
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, (int, float)):
        return round(float(value), 4)
    return value


def _canonical(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {str(key): _canonical(item) for key, item in sorted(value.items(), key=lambda item: str(item[0]))}
    if isinstance(value, (str, bytes)) or not isinstance(value, Sequence):
        return _round_number(value)
    return [_canonical(item) for item in value]


def fingerprint_for(material: Mapping[str, Any]) -> str:
    """Stable identity of the geometry and kerf that produced the cut paths."""

    payload = json.dumps(_canonical(dict(material)), ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def document(
    *,
    fingerprint: str,
    kerf_mm: float,
    disposition: str,
    sheets: Sequence[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    if disposition not in _SEALED_DISPOSITIONS:
        raise ApprovedCutPathsError("approved_cut_paths_incomplete")
    if disposition == DISPOSITION_SEALED and not sheets:
        raise ApprovedCutPathsError("approved_cut_paths_incomplete")
    return {
        "schema_version": SCHEMA_VERSION,
        "units": UNITS,
        "coordinate_system": COORDINATE_SYSTEM,
        "disposition": disposition,
        "kerf_mm": round(float(kerf_mm), 4),
        "geometry_fingerprint": str(fingerprint),
        "sheets": [dict(sheet) for sheet in (sheets or ())],
    }


def require_consumable(stored: Mapping[str, Any] | None, *, fingerprint: str, kerf_mm: float) -> str:
    """Return the disposition, or raise when a stored document must not be cut.

    ``absent`` means a plan approved before this document existed.
    A present document that does not match the current geometry is refused.
    Callers must not regenerate offsets after this raise.
    """

    if not isinstance(stored, Mapping) or not stored:
        return "absent"
    if int(stored.get("schema_version") or 0) != SCHEMA_VERSION:
        raise ApprovedCutPathsError("approved_cut_paths_mismatch")
    if str(stored.get("coordinate_system") or "") != COORDINATE_SYSTEM:
        raise ApprovedCutPathsError("approved_cut_paths_mismatch")
    if str(stored.get("units") or "") != UNITS:
        raise ApprovedCutPathsError("approved_cut_paths_mismatch")
    disposition = str(stored.get("disposition") or "")
    if disposition not in _SEALED_DISPOSITIONS:
        raise ApprovedCutPathsError("approved_cut_paths_mismatch")
    if str(stored.get("geometry_fingerprint") or "") != str(fingerprint):
        raise ApprovedCutPathsError("approved_cut_paths_mismatch")
    try:
        stored_kerf = float(stored.get("kerf_mm"))
    except (TypeError, ValueError):
        raise ApprovedCutPathsError("approved_cut_paths_mismatch") from None
    if abs(stored_kerf - float(kerf_mm)) > 0.001:
        raise ApprovedCutPathsError("approved_cut_paths_mismatch")
    if disposition == DISPOSITION_SEALED:
        sheets = stored.get("sheets")
        if isinstance(sheets, (str, bytes)) or not isinstance(sheets, Sequence) or not sheets:
            raise ApprovedCutPathsError("approved_cut_paths_incomplete")
    return disposition


__all__ = [
    "APPROVED_CUT_PATHS_KEY",
    "COORDINATE_SYSTEM",
    "DISPOSITION_LEGACY",
    "DISPOSITION_SEALED",
    "DISPOSITION_UNVERIFIED",
    "SCHEMA_VERSION",
    "ApprovedCutPathsError",
    "document",
    "fingerprint_for",
    "require_consumable",
]
