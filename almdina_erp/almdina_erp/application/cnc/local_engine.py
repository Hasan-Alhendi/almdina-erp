"""Serializable CNC operational-file engine.

The browser and the server call the same compile, calculate, and NC functions.
This module does not import Frappe, read documents, or write files.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from typing import Any

from almdina_erp.almdina_erp.application.cnc.nc_export import build_post_processed_nc
from almdina_erp.almdina_erp.application.cnc.operation_defaults import calculate_association_batch
from almdina_erp.almdina_erp.application.cnc.program import compile_sheet_program
from almdina_erp.almdina_erp.application.cnc.simulation_nc import (
    nc_content_sha256,
    nc_download_payload,
    nc_export_filename,
)
from almdina_erp.almdina_erp.application.cnc.workspace import (
    approved_sheet_size_cm,
    resolve_sheet_placement,
)
from almdina_erp.almdina_erp.application.cnc.machining_setup import (
    accept_sheet_machining,
    calculation_preset_injection,
    freeze_calculated_toolpath,
    remember_toolpath_on_association,
    sheet_profiles_with_catalog,
)
from almdina_erp.almdina_erp.domain.cnc.artcam_machining import (
    MachiningSetupError,
    catalog_rows_from_program,
    clear_reversed_direction_conflicts,
    drop_resurrected_associations,
    effective_operational_program,
    toggle_reversed_path,
    unreversed_operational_program,
)
from almdina_erp.almdina_erp.domain.cnc.operation_defaults import (
    OperationDefaultsError,
    build_initial_associations,
    ids_needing_calculation,
    plan_connect,
    plan_delete_out,
    plan_disconnect,
)
from almdina_erp.almdina_erp.domain.cnc.order_operational_settings import factory_restore_settings
from almdina_erp.almdina_erp.domain.cnc.operational_file import OperationalFileError
from almdina_erp.almdina_erp.domain.cnc.perimeter import (
    PERIMETER_JOIN_CONNECTED,
    SHEET_PERIMETER_PATH_KEY,
    normalize_perimeter_join_mode,
)
from almdina_erp.almdina_erp.domain.cnc.placement import PlacementError
from almdina_erp.almdina_erp.domain.cnc.post_processor import PostProcessorError
from almdina_erp.almdina_erp.domain.cnc.post_processors import prepare_ima_wh_program
from almdina_erp.almdina_erp.domain.cnc.tool_preset import ToolPresetError

ENGINE_VERSION = "cnc-local-1"
ENGINE_TECHNOLOGY = "python-shared-source"


def _mapping(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, Mapping) else {}


def _list(value: Any) -> list[Any]:
    return list(value) if isinstance(value, Sequence) and not isinstance(value, (str, bytes)) else []


def input_fingerprint(payload: Mapping[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def compile_local_program(request: Mapping[str, Any]) -> dict[str, Any]:
    """Compile one sheet program from already authorized manufacturing inputs."""

    payload = compile_sheet_program(
        sheet_no=int(request.get("sheet_no") or 0),
        pieces=_list(request.get("pieces")),
        snapshot=_mapping(request.get("snapshot")) or None,
        operation_presets={str(key): value for key, value in _mapping(request.get("operation_presets")).items()},
        path_overrides={str(key): value for key, value in _mapping(request.get("path_overrides")).items()},
        operation_order=[str(item) for item in _list(request.get("operation_order"))],
        known_presets=_mapping(request.get("known_presets")),
        cut_path_early_confirmed=bool(request.get("cut_path_early_confirmed")),
        manufacturing_mode=str(request.get("manufacturing_mode") or "generated"),
        uploaded=_mapping(request.get("uploaded")) or None,
        perimeter_join_mode=str(request.get("perimeter_join_mode") or "separate"),
        cut_path_sequence=None if request.get("cut_path_sequence") is None else [
            str(item) for item in _list(request.get("cut_path_sequence"))
        ],
        perimeter_cut_early_confirmed=bool(request.get("perimeter_cut_early_confirmed")),
    )
    saved = _mapping(request.get("saved"))
    if saved or request.get("associations") is not None:
        payload = effective_operational_program(
            payload,
            snapshots=_list(saved.get("toolpath_snapshots") or request.get("toolpath_snapshots")),
            associations=_list(saved.get("vector_associations") or request.get("associations")),
            reversed_path_keys=_list(saved.get("reversed_path_keys") or request.get("reversed_path_keys")),
        )
    payload = prepare_ima_wh_program(payload)
    payload["engine_version"] = ENGINE_VERSION
    payload["engine_technology"] = ENGINE_TECHNOLOGY
    payload["input_fingerprint"] = input_fingerprint({
        "sheet_no": request.get("sheet_no"),
        "pieces": request.get("pieces"),
        "snapshot": request.get("snapshot"),
        "operation_presets": request.get("operation_presets"),
        "path_overrides": request.get("path_overrides"),
        "operation_order": request.get("operation_order"),
        "perimeter_join_mode": request.get("perimeter_join_mode"),
        "cut_path_sequence": request.get("cut_path_sequence"),
        "associations": request.get("associations") or saved.get("vector_associations"),
        "engine_version": ENGINE_VERSION,
    })
    return payload


def calculate_local_associations(request: Mapping[str, Any]) -> dict[str, Any]:
    """Calculate named associations with the current Calculate Now compiler."""

    associations = [dict(row) for row in _list(request.get("associations")) if isinstance(row, Mapping)]
    snapshots = [dict(row) for row in _list(request.get("toolpath_snapshots")) if isinstance(row, Mapping)]
    known = _mapping(request.get("known_presets"))
    source = compile_local_program({**dict(request), "saved": {}, "associations": None})
    catalog = catalog_rows_from_program(source)

    def compile_program(known_presets: Mapping[str, Mapping[str, Any]], overrides: Mapping[str, str]) -> Mapping[str, Any]:
        merged = dict(request)
        merged["known_presets"] = dict(known_presets)
        merged["path_overrides"] = {
            **_mapping(request.get("path_overrides")),
            **{str(key): value for key, value in dict(overrides).items()},
        }
        merged["saved"] = {}
        merged["associations"] = None
        return compile_local_program(merged)

    current, stored, failures = calculate_association_batch(
        associations=associations,
        snapshots=snapshots,
        catalog=catalog,
        known_presets=known,
        association_ids=[str(item) for item in _list(request.get("association_ids"))],
        compile_program=compile_program,
        atomic=bool(request.get("atomic")),
        errors=(MachiningSetupError, OperationalFileError, ToolPresetError, PlacementError, PostProcessorError),
    )
    program = compile_local_program({
        **dict(request),
        "saved": {
            "toolpath_snapshots": stored,
            "vector_associations": current,
            "reversed_path_keys": request.get("reversed_path_keys") or [],
        },
    })
    return {
        "associations": current,
        "toolpath_snapshots": stored,
        "failures": failures,
        "program": program,
        "engine_version": ENGINE_VERSION,
        "input_fingerprint": program.get("input_fingerprint"),
    }


def generate_local_nc(request: Mapping[str, Any]) -> dict[str, Any]:
    """Build one verified NC file from local manufacturing inputs."""

    program = request.get("program")
    if not isinstance(program, Mapping):
        program = compile_local_program(request)
    machine = _mapping(request.get("machine"))
    snapshot = _mapping(request.get("snapshot"))
    sheet_no = int(request.get("sheet_no") or program.get("sheet_no") or 0)
    sheet_w, sheet_l = approved_sheet_size_cm(snapshot, sheet_no=sheet_no)
    placement = resolve_sheet_placement(
        machine=machine,
        sheet_width_cm=sheet_w,
        sheet_length_cm=sheet_l,
        require_machine=True,
        sheet_stops=_mapping(request.get("sheet_stops")) or None,
    )
    package = build_post_processed_nc(
        program,
        post_processor_id=str(request.get("post_processor") or machine.get("post_processor") or ""),
        sheet_placement=placement,
        sheet_no=sheet_no,
        settings_fingerprint=str(request.get("settings_fingerprint") or program.get("input_fingerprint") or ""),
    )
    text = str(package.get("text") or "")
    filename = nc_export_filename(
        order_name=str(request.get("order_name") or ""),
        cutting_plan=str(request.get("cutting_plan") or ""),
        plan_revision=int(request.get("plan_revision") or 0),
        sheet_no=sheet_no,
        content_sha256=nc_content_sha256(text),
    )
    download = nc_download_payload(
        filename=filename,
        text=text,
        verification=package.get("verification"),
    )
    download.update({
        "text": text,
        "engine_version": ENGINE_VERSION,
        "engine_technology": ENGINE_TECHNOLOGY,
        "input_fingerprint": program.get("input_fingerprint"),
        "program": program,
    })
    return download


def _available_sources(catalog_rows: Sequence[Mapping[str, Any]]) -> set[str]:
    return {
        str(row.get("operation_key") or "")
        for row in catalog_rows
        if str(row.get("operation_key") or "")
        and str(row.get("vector_id") or "") != SHEET_PERIMETER_PATH_KEY
    }


def provision_local_sheet(request: Mapping[str, Any]) -> dict[str, Any]:
    """Create and calculate default operations without writing official settings."""

    join_mode = normalize_perimeter_join_mode(request.get("perimeter_join_mode") or "separate")
    source = compile_local_program({**dict(request), "perimeter_join_mode": join_mode, "saved": {}, "associations": None})
    catalog = catalog_rows_from_program(source)
    defaults = _list(request.get("order_sources") or request.get("operation_defaults"))
    drafted = build_initial_associations(defaults, _available_sources(catalog))
    known_profiles = {
        str(row.get("profile_id") or "")
        for row in _list(request.get("profiles") or request.get("profile_catalog"))
        if isinstance(row, Mapping) and str(row.get("profile_id") or "")
    }
    if join_mode == PERIMETER_JOIN_CONNECTED:
        transition = plan_connect(drafted, defaults, known_profiles)
        drafted = transition.associations
        join_mode = transition.join_mode
        source = compile_local_program({**dict(request), "perimeter_join_mode": join_mode, "saved": {}, "associations": None})
        catalog = catalog_rows_from_program(source)
    profiles, associations = accept_sheet_machining(
        paths=catalog,
        stored_profiles=_list(request.get("stored_profiles")),
        profiles=_list(request.get("profiles") or request.get("profile_catalog")),
        associations=drafted,
        known_tools=_mapping(request.get("known_presets")),
        snapshots=_list(request.get("toolpath_snapshots")),
        stored_associations=_list(request.get("stored_associations")),
    )
    calculated = calculate_local_associations({
        **dict(request),
        "perimeter_join_mode": join_mode,
        "associations": associations,
        "association_ids": ids_needing_calculation(associations),
        "atomic": False,
    })
    calculated["profiles"] = profiles
    calculated["perimeter_join_mode"] = join_mode
    calculated["operation_defaults_initialized"] = True
    return calculated


def restore_local_sheet(request: Mapping[str, Any]) -> dict[str, Any]:
    """Rebuild one sheet from stored order settings without an official save."""

    archived = []
    for snapshot in _list(request.get("toolpath_snapshots")):
        if not isinstance(snapshot, Mapping):
            continue
        row = dict(snapshot)
        row["archived"] = True
        row["superseded_by"] = row.get("superseded_by") or "order-settings-restored"
        archived.append(row)
    restored = dict(request)
    restored["stored_associations"] = []
    restored["stored_profiles"] = _list(request.get("restore_profiles") or request.get("profiles") or request.get("profile_catalog"))
    restored["toolpath_snapshots"] = archived
    result = provision_local_sheet(restored)
    result["restored"] = True
    return result


def calculate_local_one_association(request: Mapping[str, Any]) -> dict[str, Any]:
    """Calculate one association with the current Calculate Now compiler."""

    incoming = drop_resurrected_associations(
        _list(request.get("stored_associations") or request.get("associations")),
        _list(request.get("vector_associations") or request.get("associations")),
        _list(request.get("toolpath_snapshots")),
    )
    target_id = str(request.get("association_id") or "").strip()
    source = compile_local_program({**dict(request), "saved": {}, "associations": None})
    catalog = catalog_rows_from_program(source)
    profiles, associations = accept_sheet_machining(
        paths=catalog,
        stored_profiles=_list(request.get("stored_profiles") or request.get("machining_profiles")),
        profiles=sheet_profiles_with_catalog(
            _list(request.get("machining_profiles")),
            incoming,
            _list(request.get("profile_catalog") or request.get("profiles")),
        ),
        associations=incoming,
        known_tools=_mapping(request.get("known_presets")),
        snapshots=_list(request.get("toolpath_snapshots")),
        stored_associations=_list(request.get("stored_associations")),
    )
    association = next(
        (row for row in associations if str(row.get("association_id") or "") == target_id),
        None,
    )
    if association is None:
        raise MachiningSetupError("association_not_found")
    if association.get("conflict") or not association.get("vector_ids"):
        raise MachiningSetupError(str(association.get("conflict") or "vector_not_machinable"))
    known, overrides = calculation_preset_injection(
        association,
        _mapping(request.get("known_presets")),
        catalog=catalog,
    )
    program = compile_local_program({
        **dict(request),
        "known_presets": known,
        "path_overrides": {**_mapping(request.get("path_overrides")), **overrides},
        "saved": {},
        "associations": None,
    })
    snapshots = freeze_calculated_toolpath(
        association=association,
        toolpath_name=str(request.get("toolpath_name") or association.get("name") or ""),
        program=program,
        snapshots=_list(request.get("toolpath_snapshots")),
        live_association_ids=[str(row.get("association_id") or "") for row in associations],
        request_id=str(request.get("calculation_request_id") or ""),
    )
    stored_associations = remember_toolpath_on_association(associations, snapshots, target_id)
    compiled = compile_local_program({
        **dict(request),
        "saved": {
            "toolpath_snapshots": snapshots,
            "vector_associations": stored_associations,
            "reversed_path_keys": request.get("reversed_path_keys") or [],
        },
    })
    return {
        "associations": stored_associations,
        "profiles": profiles,
        "toolpath_snapshots": snapshots,
        "program": compiled,
        "engine_version": ENGINE_VERSION,
        "input_fingerprint": compiled.get("input_fingerprint"),
        "local_calculation": True,
    }


def delete_local_association(request: Mapping[str, Any]) -> dict[str, Any]:
    """Remove one association locally and keep remaining snapshots."""

    target = str(request.get("association_id") or "").strip()
    current = [dict(row) for row in _list(request.get("associations") or request.get("stored_associations")) if isinstance(row, Mapping)]
    join_mode = normalize_perimeter_join_mode(request.get("perimeter_join_mode") or "separate")
    release = plan_delete_out(current, target, join_mode)
    if release is not None:
        current = [dict(row) for row in release.associations]
        join_mode = release.join_mode
    else:
        current = [row for row in current if str(row.get("association_id") or "") != target]
    snapshots = []
    for snapshot in _list(request.get("toolpath_snapshots")):
        if not isinstance(snapshot, Mapping):
            continue
        row = dict(snapshot)
        if str(row.get("association_id") or "") == target:
            row["archived"] = True
            row["superseded_by"] = row.get("superseded_by") or "association-deleted"
        snapshots.append(row)
    calculated = calculate_local_associations({
        **dict(request),
        "perimeter_join_mode": join_mode,
        "associations": current,
        "association_ids": ids_needing_calculation(current),
        "toolpath_snapshots": snapshots,
        "atomic": False,
    })
    calculated["perimeter_join_mode"] = join_mode
    return calculated


def retry_local_calculations(request: Mapping[str, Any]) -> dict[str, Any]:
    associations = [dict(row) for row in _list(request.get("associations")) if isinstance(row, Mapping)]
    pending = ids_needing_calculation(associations)
    return calculate_local_associations({
        **dict(request),
        "associations": associations,
        "association_ids": pending,
        "atomic": False,
    })


def apply_local_perimeter_join(request: Mapping[str, Any]) -> dict[str, Any]:
    target = normalize_perimeter_join_mode(request.get("target_mode") or request.get("perimeter_join_mode") or "separate")
    associations = [dict(row) for row in _list(request.get("associations")) if isinstance(row, Mapping)]
    defaults = _list(request.get("order_sources") or request.get("operation_defaults"))
    known_profiles = {
        str(row.get("profile_id") or "")
        for row in _list(request.get("profiles") or request.get("profile_catalog"))
        if isinstance(row, Mapping) and str(row.get("profile_id") or "")
    }
    if target == "connected":
        transition = plan_connect(associations, defaults, known_profiles)
    else:
        transition = plan_disconnect(associations)
    calculated = calculate_local_associations({
        **dict(request),
        "perimeter_join_mode": transition.join_mode,
        "associations": transition.associations,
        "association_ids": list(transition.recalculate_ids or ids_needing_calculation(transition.associations)),
        "atomic": False,
    })
    calculated["perimeter_join_mode"] = transition.join_mode
    calculated["removed"] = list(transition.removed_ids or [])
    return calculated


def reverse_local_path(request: Mapping[str, Any]) -> dict[str, Any]:
    program = compile_local_program({**dict(request), "saved": {}, "associations": None})
    snapshots = _list(request.get("toolpath_snapshots"))
    associations = _list(request.get("associations"))
    direction_program = unreversed_operational_program(
        program,
        snapshots=snapshots,
        associations=associations,
    )
    current_records = clear_reversed_direction_conflicts(
        direction_program,
        request.get("reversed_path_keys"),
    )
    records = toggle_reversed_path(
        current_records,
        direction_program,
        str(request.get("path_key") or ""),
        str(request.get("shape_id") or ""),
        clear=bool(request.get("clear_saved")),
    )
    compiled = compile_local_program({
        **dict(request),
        "saved": {
            "toolpath_snapshots": snapshots,
            "vector_associations": associations,
            "reversed_path_keys": records,
        },
    })
    return {
        "reversed_path_keys": records,
        "program": compiled,
        "engine_version": ENGINE_VERSION,
        "input_fingerprint": compiled.get("input_fingerprint"),
    }


def restore_local_factory_settings(request: Mapping[str, Any]) -> dict[str, Any]:
    profiles = {
        str(row.get("profile_id") or ""): dict(row)
        for row in _list(request.get("profiles") or request.get("profile_catalog"))
        if isinstance(row, Mapping) and str(row.get("profile_id") or "")
    }
    present = {str(item) for item in _list(request.get("present_sources")) if str(item)}
    restored = factory_restore_settings(
        _list(request.get("factory_operation_defaults") or request.get("operation_defaults")),
        profiles,
        present,
        machine=str(request.get("factory_machine") or ""),
    )
    restored["settings_revision"] = int(request.get("settings_revision") or 0)
    restored["initialized"] = bool(request.get("initialized"))
    restored["local_restore"] = True
    return restored


def _dxf_pair(code: int, value: Any) -> str:
    return f"{code}\n{value}\n"


def generate_local_dxf(request: Mapping[str, Any]) -> dict[str, Any]:
    """Write one operational DXF from the compiled sheet program."""

    program = request.get("program")
    if not isinstance(program, Mapping):
        program = compile_local_program(request)
    if not program.get("geometry_ready", program.get("ready")):
        raise OperationalFileError("geometry_not_ready")
    chunks = ["0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n"]
    for operation in _list(program.get("operations")):
        if not isinstance(operation, Mapping):
            continue
        for path in _list(operation.get("toolpaths")):
            if not isinstance(path, Mapping):
                continue
            points = [
                point for point in _list(path.get("points"))
                if isinstance(point, Sequence) and not isinstance(point, (str, bytes)) and len(point) >= 2
            ]
            if len(points) < 2:
                continue
            layer = str(path.get("dxf_layer") or operation.get("dxf_layer") or "CUT_PATH")
            closed = bool(path.get("closed"))
            chunks.append("0\nLWPOLYLINE\n")
            chunks.append(_dxf_pair(8, layer))
            chunks.append(_dxf_pair(90, len(points)))
            chunks.append(_dxf_pair(70, 1 if closed else 0))
            for point in points:
                chunks.append(_dxf_pair(10, float(point[0])))
                chunks.append(_dxf_pair(20, float(point[1])))
                if len(point) >= 3 and point[2] not in (None, "", 0, 0.0):
                    chunks.append(_dxf_pair(42, float(point[2])))
    chunks.append("0\nENDSEC\n0\nEOF\n")
    text = "".join(chunks)
    filename = (
        f"{str(request.get('order_name') or 'order')}_"
        f"sheet_{int(request.get('sheet_no') or program.get('sheet_no') or 0)}.dxf"
    )
    encoded = __import__("base64").b64encode(text.encode("utf-8")).decode("ascii")
    return {
        "filename": filename,
        "content_b64": encoded,
        "text": text,
        "verification": {"ok": True},
        "engine_version": ENGINE_VERSION,
        "input_fingerprint": program.get("input_fingerprint"),
        "program": program,
    }


def run_local_engine(action: str, request: Mapping[str, Any] | None = None) -> dict[str, Any]:
    payload = _mapping(request)
    try:
        if action == "compile":
            return {"ok": True, "result": compile_local_program(payload)}
        if action == "calculate":
            return {"ok": True, "result": calculate_local_associations(payload)}
        if action == "nc":
            return {"ok": True, "result": generate_local_nc(payload)}
        if action == "provision":
            return {"ok": True, "result": provision_local_sheet(payload)}
        if action == "restore":
            return {"ok": True, "result": restore_local_sheet(payload)}
        if action == "calculate_one":
            return {"ok": True, "result": calculate_local_one_association(payload)}
        if action == "delete":
            return {"ok": True, "result": delete_local_association(payload)}
        if action == "retry":
            return {"ok": True, "result": retry_local_calculations(payload)}
        if action == "perimeter":
            return {"ok": True, "result": apply_local_perimeter_join(payload)}
        if action == "reverse":
            return {"ok": True, "result": reverse_local_path(payload)}
        if action == "factory_restore":
            return {"ok": True, "result": restore_local_factory_settings(payload)}
        if action == "dxf":
            return {"ok": True, "result": generate_local_dxf(payload)}
        return {"ok": False, "error": "unsupported_action", "code": "unsupported_action"}
    except (
        OperationalFileError,
        ToolPresetError,
        PlacementError,
        MachiningSetupError,
        PostProcessorError,
        OperationDefaultsError,
    ) as exc:
        return {
            "ok": False,
            "error": str(getattr(exc, "code", "") or exc),
            "code": str(getattr(exc, "code", "") or "engine_error"),
        }


__all__ = [
    "ENGINE_TECHNOLOGY",
    "ENGINE_VERSION",
    "calculate_local_associations",
    "compile_local_program",
    "generate_local_nc",
    "input_fingerprint",
    "provision_local_sheet",
    "restore_local_sheet",
    "run_local_engine",
    "calculate_local_one_association",
    "delete_local_association",
    "retry_local_calculations",
    "apply_local_perimeter_join",
    "reverse_local_path",
    "restore_local_factory_settings",
    "generate_local_dxf",
]
