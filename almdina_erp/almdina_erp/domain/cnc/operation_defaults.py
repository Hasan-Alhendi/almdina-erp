"""Factory defaults for CNC operational associations.

Defaults are a starting point for a sheet that has never been initialized.
They are not reapplied to a sheet the user has already prepared, even when
that sheet later has no associations.

OUT is inserted by factory rank without reordering the associations that
already exist. When the current order disagrees with the factory order, OUT
is placed immediately after the last present source that the factory order
ranks before OUT. If no such source exists, OUT is placed immediately before
the first present source that the factory order ranks after OUT. Sources that
are not on the sheet are not anchors, and existing associations are not moved.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from almdina_erp.almdina_erp.domain.cnc.artcam_machining import new_machining_id
from almdina_erp.almdina_erp.domain.cnc.operational_file import sheet_perimeter_precedes_milling
from almdina_erp.almdina_erp.domain.cnc.perimeter import (
    PERIMETER_JOIN_CONNECTED,
    PERIMETER_JOIN_SEPARATE,
)


SOURCE_LINER = "liner"
SOURCE_HANDLE = "recessed_handle_cutout"
SOURCE_GROOVE = "back_groove"
SOURCE_CUT = "cut_path"
SOURCE_OUT = "sheet_perimeter"
SOURCE_SELECTED = "selected_vectors"

# Stable keys. Display labels in the factory list are separate from the
# names the machining screen already uses when a default name is blank.
CANONICAL_SOURCES: tuple[str, ...] = (
    SOURCE_LINER,
    SOURCE_HANDLE,
    SOURCE_GROOVE,
    SOURCE_CUT,
    SOURCE_OUT,
    SOURCE_SELECTED,
)
SETTINGS_SOURCE_LABELS = {
    SOURCE_LINER: "Liner",
    SOURCE_HANDLE: "Handle Recess",
    SOURCE_GROOVE: "Rear Groove",
    SOURCE_CUT: "CUT",
    SOURCE_OUT: "OUT",
    SOURCE_SELECTED: "Selected Vectors",
}
OPERATION_NAME_FALLBACK = {
    SOURCE_LINER: "Liner",
    SOURCE_HANDLE: "Handle Recess",
    SOURCE_GROOVE: "Rear Groove",
    SOURCE_CUT: "cut path",
    SOURCE_OUT: "out",
    SOURCE_SELECTED: "Selected Vectors",
}
AUTO_EXCLUDED_SOURCES = frozenset({SOURCE_OUT, SOURCE_SELECTED})
LOCAL_VALUE_KEYS = (
    "profile_id",
    "tool_preset",
    "final_depth_mm",
    "safe_z_mm",
    "home_x_mm",
    "home_y_mm",
    "home_z_mm",
)
_NAME_LIMIT = 140


class OperationDefaultsError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code if not detail else f"{code}:{detail}")
        self.code = code
        self.detail = detail


def should_provision(initialized: bool) -> bool:
    """A sheet is initialized once, including when the user later deletes every association."""

    return not bool(initialized)


def normalize_operation_defaults(
    rows: Sequence[Mapping[str, Any]] | None,
    known_profile_ids: set[str],
) -> list[dict[str, Any]]:
    """Accept one complete ordered list. List order is the execution order."""

    if isinstance(rows, (str, bytes)) or not isinstance(rows, Sequence):
        raise OperationDefaultsError("operation_default_order_invalid")
    seen: set[str] = set()
    normalized: list[dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, Mapping):
            raise OperationDefaultsError("operation_default_source_invalid")
        source = str(row.get("source_key") or "").strip()
        if source not in CANONICAL_SOURCES:
            raise OperationDefaultsError("operation_default_source_invalid", source)
        if source in seen:
            raise OperationDefaultsError("operation_default_source_duplicate", source)
        seen.add(source)
        name = str(row.get("default_name") or "").strip()
        if len(name) > _NAME_LIMIT:
            raise OperationDefaultsError("operation_default_name_invalid", source)
        profile_id = str(row.get("profile_id") or "").strip()
        if profile_id and profile_id not in known_profile_ids:
            raise OperationDefaultsError("operation_default_profile_invalid", profile_id)
        normalized.append(
            {
                "source_key": source,
                "default_name": name,
                "profile_id": profile_id,
            }
        )
    missing = [source for source in CANONICAL_SOURCES if source not in seen]
    if missing:
        raise OperationDefaultsError("operation_default_source_invalid", ",".join(missing))
    for index, row in enumerate(normalized, start=1):
        row["sequence"] = index
    return normalized


def display_operation_defaults(rows: Sequence[Mapping[str, Any]] | None) -> list[dict[str, Any]]:
    """Show every supported source. Stored rows keep their order; missing sources follow."""

    stored: dict[str, Mapping[str, Any]] = {}
    order: list[str] = []
    if isinstance(rows, Sequence) and not isinstance(rows, (str, bytes)):
        for row in rows:
            if not isinstance(row, Mapping):
                continue
            source = str(row.get("source_key") or "").strip()
            if source not in CANONICAL_SOURCES or source in stored:
                continue
            stored[source] = row
            order.append(source)
    for source in CANONICAL_SOURCES:
        if source not in order:
            order.append(source)
    displayed: list[dict[str, Any]] = []
    for index, source in enumerate(order, start=1):
        row = stored.get(source) or {}
        displayed.append(
            {
                "source_key": source,
                "source_label": SETTINGS_SOURCE_LABELS[source],
                "default_name": str(row.get("default_name") or "").strip(),
                "profile_id": str(row.get("profile_id") or "").strip(),
                "sequence": index,
            }
        )
    return displayed


def source_of(association: Mapping[str, Any]) -> str:
    selection = association.get("selection") if isinstance(association.get("selection"), Mapping) else {}
    kind = str(selection.get("kind") or "").strip()
    if kind == "sheet_perimeter":
        return SOURCE_OUT
    if kind in {"selected_vectors", "vectors"}:
        return SOURCE_SELECTED
    if kind == "layer":
        return str(selection.get("operation_key") or "").strip()
    return ""


def copied_local_values(raw: Any) -> dict[str, Any]:
    """Copy machining values so an order or sheet edit cannot change the profile."""

    if not isinstance(raw, Mapping):
        return {}
    values: dict[str, Any] = {}
    for key in LOCAL_VALUE_KEYS:
        if key not in raw or raw.get(key) in (None, ""):
            continue
        values[key] = raw.get(key)
    tool = raw.get("tool_values")
    if isinstance(tool, Mapping):
        copied = {
            str(key): tool[key]
            for key in tool
            if tool[key] not in (None, "")
        }
        if copied:
            values["tool_values"] = copied
    return values


def default_for(defaults: Sequence[Mapping[str, Any]], source: str) -> Mapping[str, Any] | None:
    for row in defaults:
        if isinstance(row, Mapping) and str(row.get("source_key") or "") == source:
            return row
    return None


def operation_name(defaults: Sequence[Mapping[str, Any]], source: str) -> str:
    row = default_for(defaults, source) or {}
    name = str(row.get("default_name") or "").strip()
    return name or OPERATION_NAME_FALLBACK.get(source, source)


def build_initial_associations(
    defaults: Sequence[Mapping[str, Any]],
    available_sources: set[str],
    *,
    new_id=new_machining_id,
) -> list[dict[str, Any]]:
    """Create associations only for sources that exist on the sheet and have a profile.

    OUT and Selected Vectors are never created here. OUT waits for a connected
    perimeter, and Selected Vectors waits for a manual selection.
    """

    drafted: list[dict[str, Any]] = []
    for row in defaults:
        if not isinstance(row, Mapping):
            continue
        source = str(row.get("source_key") or "").strip()
        if source in AUTO_EXCLUDED_SOURCES or source not in available_sources:
            continue
        profile_id = str(row.get("profile_id") or "").strip()
        if not profile_id:
            continue
        name = operation_name(defaults, source)
        drafted.append(
            {
                "association_id": new_id("association"),
                "name": name,
                "profile_id": profile_id,
                "selection": {"kind": "layer", "operation_key": source},
                "local_values": copied_local_values(row.get("local_values")),
                "toolpath_name": name,
            }
        )
    return drafted


def provision_rows(
    existing: Sequence[Mapping[str, Any]] | None,
    drafted: Sequence[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Keep associations that were already stored. Do not add a second set."""

    stored = [dict(row) for row in (existing or ()) if isinstance(row, Mapping)]
    if stored:
        return stored
    return [dict(row) for row in drafted if isinstance(row, Mapping)]


def insert_out_index(current_sources: Sequence[str], factory_sources: Sequence[str]) -> int:
    """Return the insertion index for OUT. Callers must not reorder `current_sources`."""

    factory = [str(item) for item in factory_sources if str(item or "").strip()]
    if SOURCE_OUT not in factory:
        factory.append(SOURCE_OUT)
    rank = {source: index for index, source in enumerate(factory)}
    out_rank = rank[SOURCE_OUT]
    last_predecessor: int | None = None
    first_successor: int | None = None
    for index, source in enumerate(str(item) for item in current_sources):
        if source not in rank or source == SOURCE_OUT:
            continue
        if rank[source] < out_rank:
            last_predecessor = index
        elif rank[source] > out_rank and first_successor is None:
            first_successor = index
    if last_predecessor is not None:
        return last_predecessor + 1
    if first_successor is not None:
        return first_successor
    return len(tuple(current_sources))


def _copy_rows(associations: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    return [dict(row) for row in associations if isinstance(row, Mapping)]


def _find(rows: Sequence[Mapping[str, Any]], source: str) -> dict[str, Any] | None:
    for row in rows:
        if source_of(row) == source:
            return dict(row)
    return None


def _association_id(row: Mapping[str, Any] | None) -> str:
    return "" if row is None else str(row.get("association_id") or "")


class PerimeterTransition:
    def __init__(
        self,
        associations: Sequence[Mapping[str, Any]],
        join_mode: str,
        recalculate_ids: Sequence[str],
        removed_ids: Sequence[str],
    ) -> None:
        self.associations = [dict(row) for row in associations]
        self.join_mode = join_mode
        self.recalculate_ids = [str(item) for item in recalculate_ids if str(item or "").strip()]
        self.removed_ids = [str(item) for item in removed_ids if str(item or "").strip()]


def plan_connect(
    associations: Sequence[Mapping[str, Any]],
    defaults: Sequence[Mapping[str, Any]],
    known_profile_ids: set[str],
    *,
    new_id=new_machining_id,
) -> PerimeterTransition:
    """Connect the perimeter. Create OUT only when a CUT association already exists."""

    rows = _copy_rows(associations)
    cut = _find(rows, SOURCE_CUT)
    existing_out = _find(rows, SOURCE_OUT)
    if existing_out is not None:
        recalculate = [item for item in (_association_id(cut), _association_id(existing_out)) if item]
        return PerimeterTransition(rows, PERIMETER_JOIN_CONNECTED, recalculate, ())
    if cut is None:
        return PerimeterTransition(rows, PERIMETER_JOIN_CONNECTED, (), ())
    default = default_for(defaults, SOURCE_OUT) or {}
    profile_id = str(default.get("profile_id") or "").strip()
    if not profile_id or profile_id not in known_profile_ids:
        raise OperationDefaultsError("out_default_profile_required")
    name = operation_name(defaults, SOURCE_OUT)
    created = {
        "association_id": new_id("association"),
        "name": name,
        "profile_id": profile_id,
        "selection": {"kind": "sheet_perimeter"},
        "local_values": copied_local_values(default.get("local_values")),
        "toolpath_name": name,
    }
    index = insert_out_index(
        [source_of(row) for row in rows],
        [str(row.get("source_key") or "") for row in defaults if isinstance(row, Mapping)],
    )
    rows.insert(index, created)
    return PerimeterTransition(
        rows,
        PERIMETER_JOIN_CONNECTED,
        [_association_id(cut), str(created["association_id"])],
        (),
    )


def plan_disconnect(associations: Sequence[Mapping[str, Any]]) -> PerimeterTransition:
    """Return the perimeter to CUT when CUT exists. Never create CUT."""

    rows = _copy_rows(associations)
    cut = _find(rows, SOURCE_CUT)
    out = _find(rows, SOURCE_OUT)
    removed: list[str] = []
    if out is not None:
        removed.append(_association_id(out))
        rows = [row for row in rows if str(row.get("association_id") or "") != _association_id(out)]
    recalculate = [_association_id(cut)] if cut is not None else []
    return PerimeterTransition(rows, PERIMETER_JOIN_SEPARATE, recalculate, removed)


def plan_delete_out(
    associations: Sequence[Mapping[str, Any]],
    association_id: str,
    join_mode: str,
) -> PerimeterTransition | None:
    """Fold a connected perimeter back into CUT when the deleted row is OUT.

    Deleting OUT without CUT stays an ordinary delete: the join mode is left
    unchanged and CUT is not created. Returns None for that ordinary delete.
    """

    target = str(association_id or "").strip()
    row = next(
        (item for item in associations if str(item.get("association_id") or "") == target),
        None,
    )
    if not isinstance(row, Mapping) or source_of(row) != SOURCE_OUT:
        return None
    if str(join_mode or "") != PERIMETER_JOIN_CONNECTED:
        return None
    if _find(associations, SOURCE_CUT) is None:
        return None
    return plan_disconnect(associations)


def association_perimeter_precedes_milling(associations: Sequence[Mapping[str, Any]]) -> bool:
    """The existing milling warning, applied to association execution order."""

    return sheet_perimeter_precedes_milling([source_of(row) for row in associations])


def selected_vector_conflicts(
    associations: Sequence[Mapping[str, Any]],
    catalog_ids: set[str],
) -> list[str]:
    """Names of Selected Vectors rows whose chosen ids are absent from the new catalog.

    An empty selection is still pending and is not treated as a lost assignment.
    """

    catalog = {str(item) for item in catalog_ids}
    names: list[str] = []
    for row in associations:
        if not isinstance(row, Mapping) or source_of(row) != SOURCE_SELECTED:
            continue
        selection = row.get("selection") if isinstance(row.get("selection"), Mapping) else {}
        raw = selection.get("vector_ids")
        if raw is None:
            raw = row.get("vector_ids") or ()
        if isinstance(raw, (str, bytes)) or not isinstance(raw, Sequence):
            raw = ()
        ids = [str(item) for item in raw if str(item or "").strip()]
        if ids and any(item not in catalog for item in ids):
            names.append(str(row.get("name") or row.get("association_id") or SOURCE_SELECTED))
    return names


def ids_needing_calculation(associations: Sequence[Mapping[str, Any]]) -> list[str]:
    needed: list[str] = []
    for row in associations:
        if not isinstance(row, Mapping):
            continue
        association_id = str(row.get("association_id") or "").strip()
        if not association_id:
            continue
        if row.get("conflict") or str(row.get("calculation_error") or "").strip() or not str(row.get("toolpath_id") or "").strip():
            needed.append(association_id)
    return needed


def nc_export_blockers(
    associations: Sequence[Mapping[str, Any]] | None,
    snapshots: Sequence[Mapping[str, Any]] | None,
) -> list[dict[str, str]]:
    """Associations that must not be posted. An empty association list does not block."""

    by_id = {
        str(row.get("toolpath_id") or ""): row
        for row in (snapshots or ())
        if isinstance(row, Mapping) and row.get("toolpath_id") and not row.get("archived")
    }
    blocked: list[dict[str, str]] = []
    for row in associations or ():
        if not isinstance(row, Mapping):
            continue
        association_id = str(row.get("association_id") or "")
        name = str(row.get("name") or association_id)
        reason = ""
        if row.get("conflict") or row.get("geometry_ready") is False:
            reason = str(row.get("conflict") or "geometry_not_ready")
        elif str(row.get("calculation_error") or "").strip():
            reason = str(row.get("calculation_error") or "")
        else:
            toolpath_id = str(row.get("toolpath_id") or "").strip()
            snapshot = by_id.get(toolpath_id)
            if not toolpath_id or snapshot is None:
                reason = "operation_calculation_incomplete"
            else:
                frozen = {str(item) for item in (snapshot.get("vector_ids") or ())}
                current = {str(item) for item in (row.get("vector_ids") or ())}
                if frozen != current:
                    reason = "stored_toolpath_geometry_mismatch"
        if reason:
            blocked.append(
                {
                    "association_id": association_id,
                    "name": name,
                    "source_key": source_of(row),
                    "code": reason,
                }
            )
    return blocked


__all__ = [
    "AUTO_EXCLUDED_SOURCES",
    "CANONICAL_SOURCES",
    "OPERATION_NAME_FALLBACK",
    "SETTINGS_SOURCE_LABELS",
    "SOURCE_CUT",
    "SOURCE_GROOVE",
    "SOURCE_HANDLE",
    "SOURCE_LINER",
    "SOURCE_OUT",
    "SOURCE_SELECTED",
    "OperationDefaultsError",
    "PerimeterTransition",
    "association_perimeter_precedes_milling",
    "build_initial_associations",
    "copied_local_values",
    "default_for",
    "display_operation_defaults",
    "ids_needing_calculation",
    "insert_out_index",
    "nc_export_blockers",
    "normalize_operation_defaults",
    "operation_name",
    "plan_connect",
    "plan_delete_out",
    "plan_disconnect",
    "provision_rows",
    "selected_vector_conflicts",
    "should_provision",
    "source_of",
]
