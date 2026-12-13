"""Calculate existing association toolpaths without a second machining algorithm.

The compiler and snapshot freeze used by Calculate Now stay the authority.
This module only decides which associations to calculate and how a failure is
recorded. It does not import Frappe.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from almdina_erp.almdina_erp.application.cnc.machining_setup import (
    calculation_preset_injection,
    freeze_calculated_toolpath,
    remember_toolpath_on_association,
)
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import MachiningSetupError
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import source_of


CompileProgram = Callable[[Mapping[str, Any], Mapping[str, str]], Mapping[str, Any]]


def _failure(row: Mapping[str, Any], code: str) -> dict[str, str]:
    return {
        "association_id": str(row.get("association_id") or ""),
        "name": str(row.get("name") or ""),
        "source_key": source_of(row),
        "code": code,
    }


def _mark_failed(rows: list[dict[str, Any]], association_id: str, code: str) -> None:
    for row in rows:
        if str(row.get("association_id") or "") != association_id:
            continue
        row["calculation_error"] = code
        row["toolpath_id"] = ""
        row["toolpath_name"] = ""
        row["geometry_ready"] = False


def _clear_failure(rows: list[dict[str, Any]], association_id: str) -> None:
    for row in rows:
        if str(row.get("association_id") or "") == association_id:
            row.pop("calculation_error", None)
            if row.get("geometry_ready") is False and not row.get("conflict"):
                row["geometry_ready"] = True


def calculate_association_batch(
    *,
    associations: Sequence[Mapping[str, Any]],
    snapshots: Sequence[Mapping[str, Any]],
    catalog: Sequence[Mapping[str, Any]],
    known_presets: Mapping[str, Mapping[str, Any]],
    association_ids: Sequence[str],
    compile_program: CompileProgram,
    atomic: bool,
    errors: tuple[type[BaseException], ...] = (MachiningSetupError,),
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, str]]]:
    """Calculate the named associations with the current Calculate Now path.

    ``atomic`` keeps the caller's previous snapshots by raising before a
    partial result is returned. A non-atomic batch keeps successful snapshots
    and marks only the failed association as not ready.
    """

    current = [dict(row) for row in associations if isinstance(row, Mapping)]
    stored = [dict(row) for row in snapshots if isinstance(row, Mapping)]
    failures: list[dict[str, str]] = []
    live_ids = [str(row.get("association_id") or "") for row in current]
    for association_id in [str(item or "").strip() for item in association_ids if str(item or "").strip()]:
        association = next(
            (row for row in current if str(row.get("association_id") or "") == association_id),
            None,
        )
        if association is None:
            continue
        if association.get("conflict") or not association.get("vector_ids"):
            code = str(association.get("conflict") or "vector_not_machinable")
            if atomic:
                raise MachiningSetupError(code)
            _mark_failed(current, association_id, code)
            failures.append(_failure(association, code))
            continue
        try:
            known, overrides = calculation_preset_injection(
                association,
                known_presets,
                catalog=catalog,
            )
            program = compile_program(known, overrides)
            stored = freeze_calculated_toolpath(
                association=association,
                toolpath_name=str(association.get("name") or association.get("toolpath_name") or ""),
                program=program,
                snapshots=stored,
                live_association_ids=live_ids,
            )
            current = remember_toolpath_on_association(current, stored, association_id)
            _clear_failure(current, association_id)
        except errors as exc:
            if atomic:
                raise
            code = str(getattr(exc, "code", "") or "geometry_not_ready")
            _mark_failed(current, association_id, code)
            failed = next(row for row in current if str(row.get("association_id") or "") == association_id)
            failures.append(_failure(failed, code))
    return current, stored, failures


__all__ = ["calculate_association_batch"]
