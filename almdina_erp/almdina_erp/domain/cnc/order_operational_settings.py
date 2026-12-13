"""Order operational settings sit between factory defaults and a prepared sheet.

Inheritance happens only when an order is first initialized or when a sheet
is explicitly restored. Reading a saved sheet never replaces it from the
order, and reading order settings never writes them again.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    CANONICAL_SOURCES,
    SOURCE_CUT,
    SOURCE_OUT,
    SOURCE_SELECTED,
    OperationDefaultsError,
    copied_local_values,
    display_operation_defaults,
    insert_out_index,
)
from almdina_erp.almdina_erp.domain.cnc.perimeter import (
    PERIMETER_JOIN_CONNECTED,
    PERIMETER_JOIN_SEPARATE,
    normalize_perimeter_join_mode,
)


class OrderSettingsError(ValueError):
    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(code if not detail else f"{code}:{detail}")
        self.code = code
        self.detail = detail


def visible_source_keys(present: set[str] | Sequence[str]) -> list[str]:
    """Sources that exist on the order, plus OUT when CUT exists and Selected Vectors always."""

    found = {str(item or "").strip() for item in present}
    visible: list[str] = []
    for source in CANONICAL_SOURCES:
        if source == SOURCE_SELECTED:
            visible.append(source)
        elif source == SOURCE_OUT:
            if SOURCE_CUT in found:
                visible.append(source)
        elif source in found:
            visible.append(source)
    return visible


def local_values_from_profile(profile: Mapping[str, Any] | None) -> dict[str, Any]:
    if not isinstance(profile, Mapping):
        return {}
    tool = profile.get("tool_values") if isinstance(profile.get("tool_values"), Mapping) else {}
    return copied_local_values(
        {
            "profile_id": profile.get("profile_id"),
            "tool_preset": profile.get("tool_preset"),
            "tool_values": dict(tool),
            "final_depth_mm": profile.get("final_depth_mm"),
            "safe_z_mm": profile.get("safe_z_mm"),
            "home_x_mm": profile.get("home_x_mm"),
            "home_y_mm": profile.get("home_y_mm"),
            "home_z_mm": profile.get("home_z_mm"),
        }
    )


def _seed_source(factory_row: Mapping[str, Any], profiles_by_id: Mapping[str, Mapping[str, Any]]) -> dict[str, Any]:
    profile_id = str(factory_row.get("profile_id") or "").strip()
    profile = profiles_by_id.get(profile_id) if profile_id else None
    local = local_values_from_profile(profile)
    if profile_id:
        local["profile_id"] = profile_id
    return {
        "source_key": str(factory_row.get("source_key") or ""),
        "default_name": str(factory_row.get("default_name") or "").strip(),
        "profile_id": profile_id,
        "local_values": local,
        "hidden": False,
    }


def seed_order_settings(
    factory_rows: Sequence[Mapping[str, Any]] | None,
    profiles_by_id: Mapping[str, Mapping[str, Any]],
    *,
    machine: str = "",
) -> dict[str, Any]:
    displayed = display_operation_defaults(factory_rows)
    return {
        "cnc_machine": str(machine or "").strip(),
        "perimeter_join_mode": PERIMETER_JOIN_SEPARATE,
        "settings_revision": 0,
        "initialized": False,
        "sources": [_seed_source(row, profiles_by_id) for row in displayed],
    }


def _copy_source(row: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "source_key": str(row.get("source_key") or ""),
        "default_name": str(row.get("default_name") or "").strip(),
        "profile_id": str(row.get("profile_id") or "").strip(),
        "local_values": copied_local_values(row.get("local_values")),
        "hidden": bool(row.get("hidden")),
    }


def _insert_index(current: Sequence[str], factory: Sequence[str], source: str) -> int:
    """Place one new source by factory rank without moving the sources already stored."""

    if source == SOURCE_OUT:
        return insert_out_index(current, factory)
    factory_order = [str(item) for item in factory]
    if source not in factory_order:
        factory_order.append(source)
    rank = {item: index for index, item in enumerate(factory_order)}
    source_rank = rank[source]
    last_predecessor: int | None = None
    first_successor: int | None = None
    for index, item in enumerate(str(value) for value in current):
        if item not in rank or item == source:
            continue
        if rank[item] < source_rank:
            last_predecessor = index
        elif rank[item] > source_rank and first_successor is None:
            first_successor = index
    if last_predecessor is not None:
        return last_predecessor + 1
    if first_successor is not None:
        return first_successor
    return len(tuple(current))


def reconcile_order_sources(
    stored: Sequence[Mapping[str, Any]] | None,
    present: set[str] | Sequence[str],
    factory_rows: Sequence[Mapping[str, Any]] | None,
    profiles_by_id: Mapping[str, Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Show sources that exist now. Keep hidden customizations and add only missing sources."""

    visible = set(visible_source_keys(present))
    factory = display_operation_defaults(factory_rows)
    factory_keys = [str(row.get("source_key") or "") for row in factory]
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in stored or ():
        if not isinstance(row, Mapping):
            continue
        source = str(row.get("source_key") or "").strip()
        if source not in CANONICAL_SOURCES or source in seen:
            continue
        item = _copy_source(row)
        item["hidden"] = source not in visible
        result.append(item)
        seen.add(source)
    for factory_row in factory:
        source = str(factory_row.get("source_key") or "")
        if source in seen or source not in visible:
            continue
        item = _seed_source(factory_row, profiles_by_id)
        item["hidden"] = False
        index = _insert_index([row["source_key"] for row in result], factory_keys, source)
        result.insert(index, item)
        seen.add(source)
    return result


def effective_order_settings(
    stored: Mapping[str, Any] | None,
    present: set[str] | Sequence[str],
    factory_rows: Sequence[Mapping[str, Any]] | None,
    profiles_by_id: Mapping[str, Mapping[str, Any]],
    *,
    factory_machine: str = "",
) -> dict[str, Any]:
    """Resolve the order copy. A missing document is seeded in memory and is not marked initialized."""

    if not stored:
        seeded = seed_order_settings(factory_rows, profiles_by_id, machine=factory_machine)
        seeded["sources"] = reconcile_order_sources(
            seeded["sources"],
            present,
            factory_rows,
            profiles_by_id,
        )
        return seeded
    mode = str(stored.get("perimeter_join_mode") or PERIMETER_JOIN_SEPARATE)
    try:
        mode = normalize_perimeter_join_mode(mode)
    except Exception:
        mode = PERIMETER_JOIN_SEPARATE
    return {
        "cnc_machine": str(stored.get("cnc_machine") or "").strip(),
        "perimeter_join_mode": mode,
        "settings_revision": int(stored.get("settings_revision") or 0),
        "initialized": bool(stored.get("initialized")),
        "sources": reconcile_order_sources(
            stored.get("sources") if isinstance(stored.get("sources"), Sequence) else [],
            present,
            factory_rows,
            profiles_by_id,
        ),
    }


def visible_order_sources(settings: Mapping[str, Any]) -> list[dict[str, Any]]:
    sources = settings.get("sources") if isinstance(settings.get("sources"), Sequence) else []
    return [dict(row) for row in sources if isinstance(row, Mapping) and not row.get("hidden")]


def factory_restore_settings(
    factory_rows: Sequence[Mapping[str, Any]] | None,
    profiles_by_id: Mapping[str, Mapping[str, Any]],
    present: set[str] | Sequence[str],
    *,
    machine: str = "",
) -> dict[str, Any]:
    """Replace order customizations with the current factory defaults. The caller saves later."""

    restored = seed_order_settings(factory_rows, profiles_by_id, machine=machine)
    restored["sources"] = reconcile_order_sources(
        restored["sources"],
        present,
        factory_rows,
        profiles_by_id,
    )
    restored["perimeter_join_mode"] = PERIMETER_JOIN_SEPARATE
    return restored


def _validated_source(
    row: Mapping[str, Any],
    known_profile_ids: set[str],
) -> dict[str, Any]:
    source = str(row.get("source_key") or "").strip()
    if source not in CANONICAL_SOURCES:
        raise OrderSettingsError("operation_default_source_invalid", source)
    name = str(row.get("default_name") or "").strip()
    if len(name) > 140:
        raise OrderSettingsError("operation_default_name_invalid", source)
    profile_id = str(row.get("profile_id") or "").strip()
    if profile_id and profile_id not in known_profile_ids:
        raise OrderSettingsError("operation_default_profile_invalid", profile_id)
    local = copied_local_values(row.get("local_values"))
    if profile_id:
        local["profile_id"] = profile_id
    elif "profile_id" in local and str(local.get("profile_id") or "") not in known_profile_ids:
        local.pop("profile_id", None)
    return {
        "source_key": source,
        "default_name": name,
        "profile_id": profile_id,
        "local_values": local,
        "hidden": bool(row.get("hidden")),
    }


def apply_order_settings_save(
    stored: Mapping[str, Any] | None,
    submitted: Mapping[str, Any],
    present: set[str] | Sequence[str],
    known_profile_ids: set[str],
    *,
    expected_revision: int,
) -> dict[str, Any]:
    """Save every submitted source at once. Hidden customizations that were not submitted stay."""

    current_revision = int((stored or {}).get("settings_revision") or 0)
    if current_revision != int(expected_revision):
        raise OrderSettingsError("order_settings_revision_conflict")
    try:
        mode = normalize_perimeter_join_mode(submitted.get("perimeter_join_mode"))
    except Exception as exc:
        raise OrderSettingsError("perimeter_join_invalid") from exc
    visible = set(visible_source_keys(present))
    submitted_rows = submitted.get("sources")
    if isinstance(submitted_rows, (str, bytes)) or not isinstance(submitted_rows, Sequence):
        raise OrderSettingsError("operation_default_order_invalid")
    incoming: dict[str, dict[str, Any]] = {}
    order: list[str] = []
    for row in submitted_rows:
        if not isinstance(row, Mapping):
            raise OrderSettingsError("operation_default_source_invalid")
        item = _validated_source(row, known_profile_ids)
        source = item["source_key"]
        if source in incoming:
            raise OperationDefaultsError("operation_default_source_duplicate", source)
        if source not in visible:
            item["hidden"] = True
        incoming[source] = item
        order.append(source)
    missing = [source for source in visible if source not in incoming]
    if missing:
        raise OrderSettingsError("operation_default_source_invalid", ",".join(missing))
    stored_sources = (stored or {}).get("sources") if isinstance((stored or {}).get("sources"), Sequence) else []
    stored_keys: list[str] = []
    for row in stored_sources:
        if not isinstance(row, Mapping):
            continue
        source = str(row.get("source_key") or "").strip()
        if source not in CANONICAL_SOURCES or source in stored_keys:
            continue
        stored_keys.append(source)
        if source not in incoming:
            kept = _copy_source(row)
            kept["hidden"] = True
            incoming[source] = kept
    visible_order = [source for source in order if source in visible]
    result_keys = list(visible_order)
    for source in stored_keys:
        if source in visible_order or source not in incoming:
            continue
        old_index = stored_keys.index(source)
        result_keys.insert(min(old_index, len(result_keys)), source)
    sources = []
    for index, source in enumerate(result_keys, start=1):
        item = incoming[source]
        item["hidden"] = source not in visible
        item["sequence"] = index
        sources.append(item)
    return {
        "cnc_machine": str(submitted.get("cnc_machine") or "").strip(),
        "perimeter_join_mode": mode if mode == PERIMETER_JOIN_CONNECTED else PERIMETER_JOIN_SEPARATE,
        "settings_revision": current_revision + 1,
        "initialized": True,
        "sources": sources,
    }


def accepted_sheet_machine(requested: str, *, enabled: bool | None, fits: bool) -> tuple[str, str]:
    """Use the requested machine only when it is enabled and the sheet fits. Never substitute another."""

    name = str(requested or "").strip()
    if not name:
        return "", ""
    if enabled is not True:
        return "", "cnc_machine_unavailable"
    if not fits:
        return "", "cnc_machine_does_not_fit_sheet"
    return name, ""


__all__ = [
    "OrderSettingsError",
    "accepted_sheet_machine",
    "apply_order_settings_save",
    "effective_order_settings",
    "factory_restore_settings",
    "local_values_from_profile",
    "reconcile_order_sources",
    "seed_order_settings",
    "visible_order_sources",
    "visible_source_keys",
]
